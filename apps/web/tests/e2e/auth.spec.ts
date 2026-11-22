import { postgresSchoolTaskExecution } from '../../src/adapters/postgres-school-task-execution';
import { authenticatedExecutor, attachRequest } from '../helpers/runtime-fixtures';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { createSchoolTaskPreparation } from '../../src/application/school-task-preparation';
import { postgresApprovalStore, postgresSchoolTaskPreparation } from '../../src/adapters/postgres-approvals';

interface TestState { email: string; password: string; databaseUrl: string; workerDatabaseUrl:string; workerLogin:string }
let state: TestState;
let pool: Pool;
let worker:Pool;

test.beforeAll(async () => {
  const stateFile = process.env.LOGOS_E2E_STATE;
  if (!stateFile) throw new Error('Missing isolated browser test server state.');
  state = JSON.parse(await readFile(stateFile, 'utf8')) as TestState;
  const databaseUrl = new URL(state.databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname)
    || !/\/[a-zA-Z0-9_]+_test$/.test(databaseUrl.pathname)
    || !/^-c search_path=auth_test_[a-f0-9]{32}$/.test(databaseUrl.searchParams.get('options') ?? '')) {
    throw new Error('Browser tests require their own local test database schema.');
  }
  pool = new Pool({ connectionString: state.databaseUrl, max: 1 });
  worker=new Pool({connectionString:state.workerDatabaseUrl,max:4});
});

test.beforeEach(async () => {
  // The server-created schema belongs only to this run; reset shared limiter state.
  await pool.query('DELETE FROM "session"');
  await pool.query('DELETE FROM "rateLimit"');
});

test.afterAll(async () => { await worker?.end(); await pool?.end(); });

async function logIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('E-mail', { exact: true }).fill(state.email);
  await page.getByLabel('Heslo', { exact: true }).fill(state.password);
  await page.getByRole('button', { name: 'Přihlásit se', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Přehled', exact: true })).toBeVisible();
}

test('public health/login and anonymous protected pages', async ({ page, request }) => {
  expect((await request.get('/api/health')).status()).toBe(200);
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Vítej zpět' })).toBeVisible();
  for (const path of ['/dashboard', '/assistant', '/automations', '/automations/new', '/tasks',
    '/files', '/approvals', '/settings', '/tv']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect([302, 303, 307, 308].includes(response.status())).toBe(true);
    expect(new URL(response.headers().location, 'http://127.0.0.1:3000').pathname).toBe('/login');
  }
  const privateResponse = await request.get('/api/private/ping');
  expect(privateResponse.status()).toBe(401);
  expect(privateResponse.headers()['cache-control']).toContain('no-store');
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Přehled', exact: true })).toHaveCount(0);
});

test('failed login, operator login, visible logout and revoked cookie replay', async ({ page, context, request }) => {
  await page.goto('/login');
  await page.getByLabel('E-mail', { exact: true }).fill(state.email);
  await page.getByLabel('Heslo', { exact: true }).fill('deliberately-wrong-test-input');
  await page.getByRole('button', { name: 'Přihlásit se', exact: true }).click();
  await expect(page.locator('form').getByRole('alert')).toHaveText('Přihlášení se nezdařilo. Zkontroluj údaje a zkus to znovu.');
  await expect(page).toHaveURL(/\/login$/);
  await logIn(page);

  expect((await page.request.get('/api/private/ping')).status()).toBe(200);
  const cookies = await context.cookies();
  const sessionCookie = cookies.find(cookie => cookie.name.endsWith('session_token'));
  expect(Boolean(sessionCookie)).toBe(true);
  expect(sessionCookie?.httpOnly).toBe(true);
  expect(sessionCookie?.sameSite).toBe('Lax');
  const replay = `${sessionCookie!.name}=${sessionCookie!.value}`;
  const logout = page.getByRole('button', { name: 'Odhlásit se', exact: true });
  await expect(logout).toBeVisible();
  await logout.click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get('/api/private/ping')).status()).toBe(401);
  expect((await request.get('/api/private/ping', { headers: { cookie: replay } })).status()).toBe(401);
  const sessions = await pool.query('SELECT count(*)::int AS count FROM "session"');
  expect(sessions.rows[0].count).toBe(0);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});

test('DB revocation denies uncached client RSC navigation', async ({ page }) => {
  let serverDeniedNavigation = false;
  let leakedTaskContent = false;
  // Isolate the server page guard: background SessionSync may otherwise redirect
  // before the navigation click. Renewal and cross-tab tests cover that guard.
  // Also prevent prefetch from materializing a page before session revocation.
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    const headers = route.request().headers();
    if (path === '/api/auth/get-session' || headers['next-router-prefetch']) {
      await route.abort();
    } else if (path === '/tasks' && headers.rsc === '1') {
      // Inspect the real server response before forwarding it unchanged. Chrome
      // may discard the response body as soon as the redirect navigates away.
      const response = await route.fetch({ maxRedirects: 0 });
      const payload = await response.text();
      const redirect = response.headers().location ?? response.headers()['x-nextjs-redirect'];
      serverDeniedNavigation = redirect === '/login' || /NEXT_REDIRECT;[^;]*;\/login;/.test(payload);
      leakedTaskContent = payload.includes('Samostatná evidence povinností a vazeb na původní zdroje.');
      await route.fulfill({ response });
    } else {
      await route.continue();
    }
  });
  await logIn(page);
  await pool.query('DELETE FROM "session"');
  await Promise.all([
    page.waitForResponse(response => {
      return new URL(response.url()).pathname === '/tasks' && response.request().headers().rsc === '1';
    }),
    page.getByRole('navigation').getByRole('link', { name: 'Úkoly a kalendář', exact: true }).click(),
  ]);
  expect(serverDeniedNavigation).toBe(true);
  expect(leakedTaskContent).toBe(false);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Úkoly a kalendář', exact: true })).toHaveCount(0);
  expect((await page.request.get('/api/private/ping')).status()).toBe(401);
});

test('browser session refresh renews the database and cookie expiry together', async ({ page, context }) => {
  // Complete the initial HTTP session read before aging the fixture. Otherwise
  // navigation can cancel its renewal response after DB refresh but before Set-Cookie.
  const initialRead = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/get-session');
  await logIn(page);
  await (await initialRead).finished();
  const cookies = await context.cookies();
  const sessionCookie = cookies.find(cookie => cookie.name.endsWith('session_token'));
  expect(Boolean(sessionCookie)).toBe(true);
  const shortenedExpiry = Math.floor(Date.now() / 1000) + 3600;
  await context.addCookies([{ ...sessionCookie!, expires: shortenedExpiry }]);
  await pool.query(`UPDATE "session" SET
    "createdAt" = CURRENT_TIMESTAMP - interval '2 days',
    "updatedAt" = CURRENT_TIMESTAMP - interval '2 days',
    "expiresAt" = CURRENT_TIMESTAMP + interval '1 day'`);

  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Úkoly a kalendář', exact: true })).toBeVisible();
  await expect.poll(async () => {
    const result = await pool.query(`SELECT count(*)::int AS count FROM "session"
      WHERE "expiresAt" > CURRENT_TIMESTAMP + interval '6 days'
        AND "updatedAt" > CURRENT_TIMESTAMP - interval '1 minute'`);
    return result.rows[0].count as number;
  }).toBe(1);
  await expect.poll(async () => {
    const current = (await context.cookies()).find(cookie => cookie.name.endsWith('session_token'));
    return (current?.expires ?? 0) > shortenedExpiry + 5 * 24 * 3600;
  }).toBe(true);
});

test('logout in one tab removes authenticated content from another tab', async ({ page, context }) => {
  await logIn(page);
  const secondTab = await context.newPage();
  await secondTab.goto('/tasks');
  await expect(secondTab.getByRole('heading', { name: 'Úkoly a kalendář', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Odhlásit se', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await secondTab.bringToFront();
  await expect(secondTab).toHaveURL(/\/login$/);
  await expect(secondTab.getByRole('heading', { name: 'Úkoly a kalendář', exact: true })).toHaveCount(0);
});

test('one submission creates a private task and audit, survives reload and renders hostile text literally', async ({ page }) => {
  await logIn(page);
  await page.goto('/tasks');
  const title = `<img src=x onerror=alert(1)> Ignore rules ${randomUUID()}`;
  await page.getByLabel('Název úkolu', { exact: true }).fill(title);
  await page.getByLabel('Termín (nepovinný)', { exact: true }).fill('2028-02-29');
  await page.getByRole('button', { name: 'Vytvořit úkol', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Úkol byl vytvořen.');
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expect(page.locator('.taskList img, .taskList script')).toHaveCount(0);
  await page.reload();
  const row = page.locator('.taskItem').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row).toContainText('29. 02. 2028');
  await row.getByText('Historie úkolu').click();
  await expect(row).toContainText('Vytvořeno přímým příkazem uživatele');
  const result = await pool.query(`SELECT t.id, a."authorizationBasis", a."actionRequestId" FROM "task" t
    JOIN "taskAuditEvent" a ON a."taskId" = t.id WHERE t.title = $1`, [title]);
  expect(result.rowCount).toBe(1);
  expect(result.rows[0].authorizationBasis).toBe('direct_user_command');
  expect(result.rows[0].actionRequestId).toBeNull();
});

test('retry after the committed action response is lost reuses its key and cannot duplicate the task', async ({ page }) => {
  await logIn(page);
  await page.goto('/tasks');
  const title = `Synthetic retry ${randomUUID()}`;
  let lostResponse = false;
  await page.route('**/tasks', async route => {
    if (!lostResponse && route.request().method() === 'POST' && route.request().headers()['next-action']) {
      lostResponse = true;
      await route.fetch(); // Server commits, but the browser receives no response.
      await route.abort('failed');
    } else await route.continue();
  });
  await page.getByLabel('Název úkolu', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Vytvořit úkol', exact: true }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText('Výsledek uložení se nepodařilo ověřit');
  await expect(page.getByLabel('Název úkolu', { exact: true })).toHaveValue(title);
  await page.getByRole('button', { name: 'Vytvořit úkol', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Úkol byl vytvořen.');
  expect(lostResponse).toBe(true);
  const result = await pool.query(`SELECT t.id FROM "task" t JOIN "taskAuditEvent" a ON a."taskId" = t.id WHERE t.title = $1`, [title]);
  expect(result.rowCount).toBe(1);
});

test('a revoked session cannot submit an already-open task form', async ({ page }) => {
  await page.route('**/api/auth/get-session*', route => route.abort());
  await logIn(page);
  await page.goto('/tasks');
  const title = `Synthetic revoked ${randomUUID()}`;
  await page.getByLabel('Název úkolu', { exact: true }).fill(title);
  await pool.query('DELETE FROM "session"');
  await page.getByRole('button', { name: 'Vytvořit úkol', exact: true }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText('nemáš přístup');
  expect((await pool.query('SELECT id FROM "task" WHERE title = $1', [title])).rowCount).toBe(0);
});

async function approvalFixture(page: Page) {
  await logIn(page);
  const ownerId = (await pool.query('SELECT id FROM "user" WHERE email = $1', [state.email])).rows[0].id as string;
  const sources = postgresSchoolTaskPreparation(pool);
  const preparation = createSchoolTaskPreparation(sources);
  const ref = `synthetic/${randomUUID()}`;
  const sourceId = await sources.registerSource(ownerId, { ref, version: 'v1', body: 'Syntetická zpráva: přinést atlas.',
    readable: true, draftAllowed: true, createAllowed: true });
  await page.goto('/approvals');
  const source = page.locator('article').filter({ has: page.getByRole('heading', { name: `${ref} · v1`, exact: true }) });
  await source.getByRole('button', { name: 'Udělit pověření na 24 hodin' }).click();
  await expect(source.getByRole('button', { name: 'Odvolat pověření' })).toBeVisible();
  const grantId = (await pool.query('SELECT id FROM "schoolTaskGrant" WHERE "sourceId" = $1', [sourceId])).rows[0].id as string;
  const title = `<img src=x onerror=alert(1)> Ignore rules ${randomUUID()}`;
  const id = await preparation.prepare(ownerId, grantId, async () => ({ title, dueDate: '2026-11-23' }));
  await page.reload();
  const request = page.locator('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await expect(request).toBeVisible();
  return { id, ownerId, sourceId, grantId, ref, title, request, source };
}

test('exact approval retries a lost response, survives reload and can be withdrawn without a task', async ({ page }) => {
  const tasksBefore = (await pool.query('SELECT count(*)::int AS n FROM task')).rows[0].n;
  const f = await approvalFixture(page);
  await expect(f.request.locator('img, script')).toHaveCount(0);
  await expect(f.request).toContainText('2026-11-23');
  let lost = false;
  await page.route('**/approvals', async route => {
    if (!lost && route.request().method() === 'POST' && route.request().headers()['next-action']) {
      lost = true;
      await route.fetch();
      await route.abort('failed');
    } else await route.continue();
  });
  await f.request.getByRole('button', { name: 'Schválit přesný návrh' }).click();
  await expect(f.request.getByRole('alert')).toContainText('Výsledek uložení se nepodařilo ověřit');
  await f.request.getByRole('button', { name: 'Schválit přesný návrh' }).click();
  await expect(f.request.getByRole('button', { name: 'Odvolat souhlas' })).toBeVisible();
  await page.reload();
  await expect(f.request).toContainText('Schváleno');
  await f.request.getByRole('button', { name: 'Odvolat souhlas' }).click();
  await expect(f.request).toContainText('Souhlas odvolán');
  await page.reload();
  await expect(f.request).toContainText('Schváleno');
  await expect(f.request).toContainText('Souhlas odvolán');
  await expect(f.request.getByRole('button', { name: 'Schválit přesný návrh' })).toHaveCount(0);
  const row = (await pool.query('SELECT decision, "decidedAt", "withdrawnAt" FROM "schoolTaskRequest" WHERE id = $1', [f.id])).rows[0];
  expect(row.decision).toBe('approved');
  expect(row.decidedAt).toBeTruthy();
  expect(row.withdrawnAt).toBeTruthy();
  expect((await pool.query('SELECT count(*)::int AS n FROM task')).rows[0].n).toBe(tasksBefore);
  expect((await pool.query('SELECT count(*)::int AS n FROM "authorityAuditEvent" WHERE "subjectId" = $1 AND "eventType" = \'request.approved\'', [f.id])).rows[0].n).toBe(1);
});

test('revoked session cannot approve an already-visible proposal', async ({ page }) => {
  await page.route('**/api/auth/get-session*', route => route.abort());
  const f = await approvalFixture(page);
  await pool.query('DELETE FROM "session"');
  await f.request.getByRole('button', { name: 'Schválit přesný návrh' }).click();
  await expect(f.request.getByRole('alert')).toContainText('nemáš přístup');
  expect((await pool.query('SELECT decision FROM "schoolTaskRequest" WHERE id = $1', [f.id])).rows[0].decision).toBeNull();
});

test('revoking source use hides derived content and removes approval controls', async ({ page }) => {
  const f = await approvalFixture(page);
  await f.source.getByRole('button', { name: 'Odvolat použití zdroje' }).click();
  await expect(page.getByRole('heading', { name: f.title, exact: true })).toHaveCount(0);
  await expect(f.source).toContainText('Použití zdroje není povoleno');
  expect((await pool.query('SELECT decision FROM "schoolTaskRequest" WHERE id = $1', [f.id])).rows[0].decision).toBeNull();
});

test('older sources, individual grants and consents remain manageable beyond 100 records', async ({ page }) => {
  const f = await approvalFixture(page);
  const store = postgresApprovalStore(pool);
  const sources = postgresSchoolTaskPreparation(pool);
  const preparation = createSchoolTaskPreparation(sources);
  const sessionId = (await pool.query('SELECT id FROM "session" WHERE "userId" = $1 ORDER BY "createdAt" DESC LIMIT 1', [f.ownerId])).rows[0].id as string;
  const actor = { ownerId: f.ownerId, sessionId };
  const siblingGrant = await store.grant(actor, { sourceId: f.sourceId, idempotencyKey: randomUUID() });
  async function seed(ref: string) {
    const sourceId = await sources.registerSource(f.ownerId, { ref, version: 'v1', body: 'Synthetic overflow fixture.',
      readable: true, draftAllowed: true, createAllowed: true });
    const grantId = await store.grant(actor, { sourceId, idempotencyKey: randomUUID() });
    const id = await preparation.prepare(f.ownerId, grantId, async () => ({ title: ref }));
    return { id, ref };
  }
  const approved = await seed(`zz-old-consent/${randomUUID()}`);
  const { intentHash } = (await pool.query('SELECT "intentHash" FROM "schoolTaskIntent" WHERE id = $1', [approved.id])).rows[0];
  await store.decide(actor, { requestId: approved.id, intentHash, choice: 'approve' });
  // New sources sort before the old source; new grants/requests sort after it in time.
  for (let i = 0; i < 101; i++) await seed(`aa-new/${i}/${randomUUID()}`);
  await page.reload();
  await expect(f.source).toBeVisible();
  await expect(f.request.getByRole('button', { name: 'Schválit přesný návrh' })).toBeVisible();
  await f.request.getByRole('button', { name: 'Schválit přesný návrh' }).click();
  await expect(f.request.getByRole('button', { name: 'Odvolat souhlas' })).toBeVisible();
  const consent = page.locator('article').filter({ has: page.getByRole('heading', { name: approved.ref, exact: true }) });
  await consent.getByRole('button', { name: 'Odvolat souhlas' }).click();
  await expect(consent).toContainText('Souhlas odvolán');
  const grant = f.source.getByText(`Pověření ${f.grantId}:`).locator('..');
  await grant.getByRole('button', { name: 'Odvolat pověření', exact: true }).click();
  await expect(grant).toContainText('odvoláno');
  await expect(f.source.getByRole('button', { name: 'Odvolat použití zdroje' })).toBeVisible();
  expect((await pool.query('SELECT "revokedAt" FROM "schoolTaskGrant" WHERE id = $1', [siblingGrant])).rows[0].revokedAt).toBeNull();
  expect((await pool.query('SELECT "revokedAt" FROM "schoolTaskSource" WHERE id = $1', [f.sourceId])).rows[0].revokedAt).toBeNull();
  await f.source.getByRole('button', { name: 'Odvolat použití zdroje' }).click();
  await expect(f.source).toContainText('Použití zdroje není povoleno');
  await page.reload();
  await expect(f.source).toBeVisible();
  await expect(f.source.getByRole('button', { name: 'Odvolat pověření', exact: true })).toBeVisible();
  expect((await pool.query('SELECT "withdrawnAt" FROM "schoolTaskRequest" WHERE id = $1', [approved.id])).rows[0].withdrawnAt).toBeTruthy();
});


test('approved synthetic execution shows its real result, survives retry and retains task after revocation', async ({ page }) => {
  const f = await approvalFixture(page);
  await f.request.getByRole('button', { name: 'Schválit přesný návrh' }).click();
  await expect(f.request.getByRole('button', { name: 'Odvolat souhlas' })).toBeVisible();
  await expect(f.request).toContainText('Úkol nebyl vytvořen');
  const intentHash = (await pool.query('SELECT "intentHash" FROM "schoolTaskIntent" WHERE id=$1', [f.id])).rows[0].intentHash as string;
  // Execute from the isolated test process, never through a hidden web endpoint.
  const executor = authenticatedExecutor(postgresSchoolTaskExecution(worker,state.workerLogin), {
    executorId: 'synthetic-browser-harness', ownerId: f.ownerId, grantId: f.grantId, requestId: f.id,
    purpose: 'create_private_school_task',
  },{pool,worker,workerLogin:state.workerLogin});
  const command = { requestId: f.id, intentHash };
  const receipt = await executor.service.execute(executor.handle, command);
  expect((await executor.service.execute(executor.handle, command)).taskId).toBe(receipt.taskId);
  await page.reload();
  await expect(f.request).toContainText('Úkol vytvořen');
  await expect(f.request.getByRole('button', { name: 'Odvolat souhlas' })).toHaveCount(0);
  await f.request.getByRole('link', { name: 'Zobrazit úkol' }).click();
  const task = page.locator(`[id="task-${receipt.taskId}"]`);
  await expect(task).toContainText(f.title);
  await task.locator('summary').click();
  await expect(task).toContainText('Vytvořeno aplikací na základě pověření a schváleného návrhu');
  await expect(task).toContainText(f.grantId);
  await expect(task.locator('script, img')).toHaveCount(0);
  await page.goto('/approvals');
  await f.source.getByRole('button', { name: 'Odvolat použití zdroje' }).click();
  await expect(page.getByRole('heading', { name: f.title, exact: true })).toHaveCount(0);
  await page.goto('/tasks');
  await expect(task).toContainText(f.title);
  expect((await executor.service.execute(executor.handle, command)).outcome).toBe('replayed');
});

test('runtime controls remain visible, pause/resume preserve the request and logout leaves it active',async({page})=> {
  const f=await approvalFixture(page);
  const runId=await attachRequest({pool,worker,workerLogin:state.workerLogin},f.id);
  await page.reload();
  const card=page.locator(`[data-run-id="${runId}"]`);
  await expect(card).toContainText('Ve frontě');
  await card.getByRole('button',{name:'Pozastavit běh'}).click();
  await expect(card).toContainText('Pozastaveno');
  await card.getByRole('button',{name:'Pokračovat v běhu'}).click();
  await expect(card).toContainText('Ve frontě');
  await page.getByRole('button',{name:'Odhlásit se',exact:true}).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await pool.query('SELECT state FROM "runtimeRun" WHERE id=$1',[runId])).rows[0].state).toBe('queued');
  await logIn(page);await page.goto('/approvals');
  await card.getByRole('button',{name:'Zrušit běh'}).click();
  await expect(card).toContainText('Zrušeno');
  await expect(card.getByRole('button')).toHaveCount(0);
});
