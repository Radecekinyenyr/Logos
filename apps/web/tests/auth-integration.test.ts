import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { getMigrations } from 'better-auth/db/migration';
import { createAuth } from '../src/lib/auth-config';
import { applyMigrations } from '../src/lib/auth-migrations';
import { getOperatorSessionForAuth } from '../src/lib/operator-session';
import { createAuthDatabase } from './helpers/auth-database';

describe('authentication against isolated PostgreSQL', { concurrency: false }, () => {
  const baseURL = 'http://localhost:3100';
  const secret = randomBytes(48).toString('base64url');
  const password = randomBytes(32).toString('base64url');
  const adminEmail = 'operator@example.invalid';
  const userEmail = 'member@example.invalid';
  let database: Awaited<ReturnType<typeof createAuthDatabase>>;
  let auth: ReturnType<typeof createAuth>;
  let adminId: string;

  before(async () => {
    database = await createAuthDatabase();
    auth = createAuth({ pool: database.pool, baseURL, secret });
    const created = await auth.api.createUser({
      body: { email: adminEmail, password, name: 'Synthetic operator', role: 'admin' },
    });
    adminId = created.user.id;
    await auth.api.createUser({
      body: { email: userEmail, password, name: 'Synthetic member', role: 'user' },
    });
  });

  beforeEach(async () => {
    await database.pool.query('TRUNCATE TABLE "session", "rateLimit"');
    await database.pool.query('UPDATE "user" SET role = $1, banned = false, "banExpires" = NULL WHERE id = $2', ['admin', adminId]);
  });

  after(async () => { await database?.close(); });

  function request(path: string, options: { body?: unknown; cookie?: string; headers?: HeadersInit; origin?: string | null; instance?: typeof auth; url?: string } = {}) {
    const origin = options.origin === undefined ? baseURL : options.origin;
    const headers = new Headers(options.headers);
    if (origin !== null) headers.set('origin', origin);
    if (options.cookie) headers.set('cookie', options.cookie);
    if (options.body !== undefined) headers.set('content-type', 'application/json');
    return (options.instance ?? auth).handler(new Request(`${options.url ?? baseURL}/api/auth${path}`, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }));
  }

  async function login(email = adminEmail) {
    const response = await request('/sign-in/email', { body: { email, password } });
    assert.equal(response.status, 200, 'synthetic fixture must be able to authenticate');
    const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.ok(cookie.includes('session_token='));
    return { response, cookie };
  }

  async function session(cookie?: string) {
    return getOperatorSessionForAuth(auth, new Headers(cookie ? { cookie } : {}));
  }

  test('versioned migrations are idempotent, retain accounts and match the installed auth schema', async () => {
    assert.deepEqual(await applyMigrations(database.pool), []);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "user"')).rows[0].count, 2);
    const plan = await getMigrations(auth.options);
    assert.deepEqual(plan.toBeCreated, []);
    assert.deepEqual(plan.toBeAdded, []);
    assert.deepEqual(plan.toBeAddedIndexes, []);
    assert.deepEqual(plan.unsafeChanges, []);
    assert.deepEqual(plan.schemaProblems, []);
    await login();
  });

  test('login creates a persisted session and secure host-only HTTP-only cookie policy', async () => {
    const { response, cookie } = await login();
    const sessionCookie = response.headers.getSetCookie().find(value => value.includes('session_token='));
    assert.ok(sessionCookie);
    assert.match(sessionCookie, /;\s*HttpOnly(?:;|$)/i);
    assert.match(sessionCookie, /;\s*SameSite=Lax(?:;|$)/i);
    assert.match(sessionCookie, /;\s*Path=\/(?:;|$)/i);
    assert.doesNotMatch(sessionCookie, /;\s*Domain=/i);
    assert.equal((await session(cookie))?.user.id, adminId);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "session"')).rows[0].count, 1);
  });

  test('HTTPS production login sets Secure session cookies', async () => {
    const httpsURL = 'https://logos.example.invalid';
    const production = createAuth({ pool: database.pool, baseURL: httpsURL, secret });
    const response = await request('/sign-in/email', {
      body: { email: adminEmail, password }, instance: production, url: httpsURL, origin: httpsURL,
    });
    assert.equal(response.status, 200);
    const cookie = response.headers.getSetCookie().find(value => value.includes('session_token='));
    assert.ok(cookie);
    assert.match(cookie, /^__Secure-/);
    assert.match(cookie, /;\s*Secure(?:;|$)/i);
    assert.match(cookie, /;\s*HttpOnly(?:;|$)/i);
  });

  test('wrong passwords and unknown accounts have the same public failure and create no sessions', async () => {
    const wrong = await request('/sign-in/email', { body: { email: adminEmail, password: randomBytes(24).toString('hex') } });
    const unknown = await request('/sign-in/email', { body: { email: 'missing@example.invalid', password } });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(await wrong.json(), await unknown.json());
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "session"')).rows[0].count, 0);
  });

  test('a malformed stored credential is denied without a distinct public login response', async () => {
    const original = (await database.pool.query('SELECT password FROM "account" WHERE "userId" = $1', [adminId])).rows[0].password;
    try {
      await database.pool.query('UPDATE "account" SET password = $1 WHERE "userId" = $2', ['invalid-hash', adminId]);
      const corrupt = await request('/sign-in/email', { body: { email: adminEmail, password } });
      const unknown = await request('/sign-in/email', { body: { email: 'missing@example.invalid', password } });
      assert.equal(corrupt.status, 401);
      assert.deepEqual(await corrupt.json(), await unknown.json());
    } finally {
      await database.pool.query('UPDATE "account" SET password = $1 WHERE "userId" = $2', [original, adminId]);
    }
  });

  test('malformed login data and oversized passwords are rejected', async () => {
    for (const body of [{ email: 'invalid', password }, { email: adminEmail }, { email: adminEmail, password: 'x'.repeat(129) }]) {
      const response = await request('/sign-in/email', { body });
      assert.equal(response.status, 400);
    }
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "session"')).rows[0].count, 0);
  });

  test('anonymous and forged sessions cannot acquire operator access', async () => {
    assert.equal(await session(), null);
    assert.equal(await session(`better-auth.session_token=${randomBytes(48).toString('base64url')}`), null);
    const response = await request('/get-session');
    assert.equal(response.status, 200);
    assert.equal(await response.json(), null);
  });

  test('ordinary users can authenticate but cannot acquire the operator role', async () => {
    const { cookie } = await login(userEmail);
    assert.equal(await session(cookie), null);
    const response = await request('/admin/set-role', { cookie, body: { userId: adminId, role: 'admin' } });
    assert.equal(response.status, 403);
  });

  test('profile updates cannot promote an ordinary user to operator', async () => {
    const { cookie } = await login(userEmail);
    const response = await request('/update-user', { cookie, body: { role: 'admin', banned: false } });
    assert.ok([200, 400].includes(response.status));
    assert.equal((await database.pool.query('SELECT role FROM "user" WHERE email = $1', [userEmail])).rows[0].role, 'user');
    assert.equal(await session(cookie), null);
  });

  test('role demotion takes effect for an already-issued session', async () => {
    const { cookie } = await login();
    assert.ok(await session(cookie));
    await database.pool.query('UPDATE "user" SET role = $1 WHERE id = $2', ['user', adminId]);
    assert.equal(await session(cookie), null);
  });

  test('banning an operator denies existing sessions and provider APIs but still permits signout', async () => {
    const { cookie } = await login();
    await database.pool.query('UPDATE "user" SET banned = true WHERE id = $1', [adminId]);
    assert.equal(await session(cookie), null);
    assert.equal((await request('/get-session', { cookie })).status, 401);
    assert.equal((await request('/admin/list-users', { cookie })).status, 401);
    assert.equal((await request('/update-user', { cookie, body: { name: 'Attempted change' } })).status, 401);
    assert.equal((await database.pool.query('SELECT name FROM "user" WHERE id = $1', [adminId])).rows[0].name, 'Synthetic operator');
    assert.equal((await request('/sign-out', { cookie, body: {} })).status, 200);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "session"')).rows[0].count, 0);
    const response = await request('/sign-in/email', { body: { email: adminEmail, password } });
    assert.equal(response.status, 403);
  });

  test('expired and database-revoked sessions are denied immediately', async () => {
    const first = await login();
    await database.pool.query('UPDATE "session" SET "expiresAt" = CURRENT_TIMESTAMP - INTERVAL \'1 second\'');
    assert.equal(await session(first.cookie), null);
    const second = await login();
    await database.pool.query('DELETE FROM "session"');
    assert.equal(await session(second.cookie), null);
  });

  test('unavailable session storage never grants operator access', async () => {
    const { cookie } = await login();
    await database.pool.query('ALTER TABLE "session" RENAME TO "unavailable_session"');
    try {
      await assert.rejects(session(cookie));
      const response = await request('/get-session', { cookie });
      assert.equal(response.status, 500);
    } finally {
      await database.pool.query('ALTER TABLE "unavailable_session" RENAME TO "session"');
    }
  });

  test('server component session reads do not refresh cookies; browser session reads can refresh', async () => {
    const { cookie } = await login();
    await database.pool.query('UPDATE "session" SET "expiresAt" = CURRENT_TIMESTAMP + INTERVAL \'1 day\'');
    const before = (await database.pool.query('SELECT "expiresAt" FROM "session"')).rows[0].expiresAt.getTime();
    assert.ok(await session(cookie));
    const afterServerRead = (await database.pool.query('SELECT "expiresAt" FROM "session"')).rows[0].expiresAt.getTime();
    assert.equal(afterServerRead, before);
    const browserRead = await request('/get-session', { cookie });
    assert.equal(browserRead.status, 200);
    assert.ok(browserRead.headers.getSetCookie().some(value => value.includes('session_token=')));
    const afterBrowserRead = (await database.pool.query('SELECT "expiresAt" FROM "session"')).rows[0].expiresAt.getTime();
    assert.ok(afterBrowserRead > before);
  });

  test('signout revokes the database session, clears the cookie and prevents replay', async () => {
    const { cookie } = await login();
    const response = await request('/sign-out', { cookie, body: {} });
    assert.equal(response.status, 200);
    assert.ok(response.headers.getSetCookie().some(value => /session_token=;.*Max-Age=0/i.test(value)));
    assert.equal(await session(cookie), null);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "session"')).rows[0].count, 0);
  });

  test('signout revokes only the current session', async () => {
    const first = await login();
    const second = await login();
    await request('/sign-out', { cookie: first.cookie, body: {} });
    assert.equal(await session(first.cookie), null);
    assert.ok(await session(second.cookie));
  });

  test('public signup and unauthenticated admin creation are rejected', async () => {
    const body = { email: 'uninvited@example.invalid', password, name: 'Synthetic visitor', role: 'admin' };
    const signup = await request('/sign-up/email', { body });
    assert.equal(signup.status, 400);
    const admin = await request('/admin/create-user', { body });
    assert.equal(admin.status, 401);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "user"')).rows[0].count, 2);
  });

  test('cross-origin login and callback redirects are rejected', async () => {
    const hostile = 'https://attacker.example.invalid';
    const origin = await request('/sign-in/email', { origin: hostile, body: { email: adminEmail, password } });
    assert.equal(origin.status, 403);
    const callback = await request('/sign-in/email', { body: { email: adminEmail, password, callbackURL: `${hostile}/steal` } });
    assert.equal(callback.status, 403);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "session"')).rows[0].count, 0);
  });

  test('provider error logs do not expose untrusted request data or credentials', async context => {
    const warning = context.mock.method(console, 'warn', () => {});
    const error = context.mock.method(console, 'error', () => {});
    const marker = randomBytes(24).toString('hex');
    const response = await request('/sign-in/email', {
      origin: `https://${marker}.example.invalid`, body: { email: adminEmail, password },
    });
    assert.equal(response.status, 403);
    const calls = [...warning.mock.calls, ...error.mock.calls];
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.arguments.length, 1);
      assert.match(String(call.arguments[0]), /^\[auth\] (provider_[a-z]+|request_failed)$/);
      for (const sensitive of [marker, adminEmail, password, secret]) {
        assert.ok(!String(call.arguments[0]).includes(sensitive));
      }
    }
  });

  test('cross-site form navigation cannot log a visitor into an attacker-controlled account', async () => {
    const response = await request('/sign-in/email', {
      body: { email: adminEmail, password },
      headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    });
    assert.equal(response.status, 403);
  });

  test('hostile, missing and null origins cannot revoke an authenticated session', async () => {
    const { cookie } = await login();
    for (const origin of ['https://attacker.example.invalid', null, 'null']) {
      const response = await request('/sign-out', { cookie, body: {}, origin });
      assert.equal(response.status, 403);
      assert.ok(await session(cookie));
    }
  });

  test('GET requests cannot sign out or create an account', async () => {
    const { cookie } = await login();
    for (const path of ['/sign-out', '/sign-up/email', '/admin/create-user']) {
      const response = await request(path, { cookie });
      assert.ok([404, 405].includes(response.status));
    }
    assert.ok(await session(cookie));
  });

  test('sixth login is limited without IP headers and forwarded-IP spoofing cannot bypass it', async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await request('/sign-in/email', {
        body: { email: adminEmail, password: randomBytes(24).toString('hex') },
        headers: attempt === 0 ? {} : { 'x-forwarded-for': `192.0.2.${attempt}`, 'x-real-ip': `198.51.100.${attempt}` },
      });
      assert.equal(response.status, 401);
    }
    const response = await request('/sign-in/email', {
      body: { email: adminEmail, password }, headers: { 'x-forwarded-for': '203.0.113.42' },
    });
    assert.equal(response.status, 429);
    const retry = Number(response.headers.get('retry-after') ?? response.headers.get('x-retry-after'));
    assert.ok(retry > 0 && retry <= 60);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "session"')).rows[0].count, 0);
  });

  test('concurrent requests across auth instances share an atomic database rate limit', async () => {
    const anotherInstance = createAuth({ pool: database.pool, baseURL, secret });
    const responses = await Promise.all(Array.from({ length: 12 }, (_, index) => request('/sign-in/email', {
      body: { email: adminEmail, password: randomBytes(24).toString('hex') },
      instance: index % 2 ? anotherInstance : auth,
    })));
    assert.equal(responses.filter(response => response.status === 401).length, 5);
    assert.equal(responses.filter(response => response.status === 429).length, 7);
    assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "rateLimit"')).rows[0].count, 1);
  });

  test('rate limits survive an auth restart and expire after their window', async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      await request('/sign-in/email', { body: { email: adminEmail, password: randomBytes(24).toString('hex') } });
    }
    const restarted = createAuth({ pool: database.pool, baseURL, secret });
    const blocked = await request('/sign-in/email', { body: { email: adminEmail, password }, instance: restarted });
    assert.equal(blocked.status, 429);
    await database.pool.query('UPDATE "rateLimit" SET "lastRequest" = $1', [Date.now() - 61_000]);
    const allowed = await request('/sign-in/email', { body: { email: adminEmail, password }, instance: restarted });
    assert.equal(allowed.status, 200);
  });
});
