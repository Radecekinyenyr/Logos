import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { TaskError } from '@logos/core';
import { createAuth } from '../src/lib/auth-config';
import { getOperatorSessionForAuth } from '../src/lib/operator-session';
import { createTaskService } from '../src/application/tasks';
import { postgresTaskStore } from '../src/adapters/postgres-tasks';
import { createAuthDatabase } from './helpers/auth-database';

describe('local tasks against isolated PostgreSQL', { concurrency: false }, () => {
  const origin = 'http://localhost:3100';
  const password = randomBytes(32).toString('base64url');
  let database: Awaited<ReturnType<typeof createAuthDatabase>>;
  let auth: ReturnType<typeof createAuth>;
  let service: ReturnType<typeof createTaskService>;
  let ownerId: string;

  before(async () => {
    database = await createAuthDatabase();
    auth = createAuth({ pool: database.pool, baseURL: origin, secret: randomBytes(48).toString('base64url') });
    for (const [email, role] of [['owner@example.invalid', 'admin'], ['other@example.invalid', 'admin'], ['member@example.invalid', 'user']] as const) {
      const result = await auth.api.createUser({ body: { email, role, password, name: 'Synthetic task user' } });
      if (email === 'owner@example.invalid') ownerId = result.user.id;
    }
    service = createTaskService({ store: postgresTaskStore(database.pool), trustedOrigin: origin,
      getOperator: headers => getOperatorSessionForAuth(auth, headers) });
  });
  beforeEach(async () => {
    await database.pool.query('DELETE FROM "session"');
    await database.pool.query('DELETE FROM "rateLimit"');
    await database.pool.query('UPDATE "user" SET role = \'admin\', banned = false WHERE id = $1', [ownerId]);
  });
  after(async () => { await database?.close(); });

  async function login(email = 'owner@example.invalid') {
    const response = await auth.handler(new Request(`${origin}/api/auth/sign-in/email`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
    }));
    assert.equal(response.status, 200);
    return new Headers({ origin, cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') });
  }
  const input = () => ({ title: `Synthetic ${randomUUID()}`, dueDate: '2028-02-29', idempotencyKey: randomUUID() });
  async function counts() {
    return (await database.pool.query('SELECT (SELECT count(*)::int FROM "task") AS tasks, (SELECT count(*)::int FROM "taskAuditEvent") AS audit')).rows[0];
  }
  async function denied(headers: Headers) {
    const previous = await counts();
    for (const operation of [() => service.createTask(headers, input()), () => service.listTasks(headers), () => service.listTaskAudit(headers)]) {
      await assert.rejects(operation, error => error instanceof TaskError && error.code === 'forbidden');
    }
    assert.deepEqual(await counts(), previous);
  }

  test('creates a persisted task and one truthful audit without approval', async () => {
    const headers = await login();
    const value = input();
    const task = await service.createTask(headers, { ...value, title: `  ${value.title}  ` });
    assert.equal(task.title, value.title);
    assert.equal(task.dueDate, value.dueDate);
    assert.ok((await service.listTasks(headers)).some(item => item.id === task.id));
    const audit = (await service.listTaskAudit(headers)).filter(item => item.taskId === task.id);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actorId, ownerId);
    assert.equal(audit[0].authorizationBasis, 'direct_user_command');
    assert.equal(audit[0].actionRequestId, null);
    assert.equal(audit[0].status, 'succeeded');
    assert.equal(audit[0].operation, 'tasks.create');
    assert.deepEqual(audit[0].sourceRefs, []);
    assert.ok(!JSON.stringify(audit).includes(value.title));
    const restarted = createTaskService({ store: postgresTaskStore(database.pool), trustedOrigin: origin,
      getOperator: h => getOperatorSessionForAuth(auth, h) });
    assert.deepEqual((await restarted.listTasks(headers)).find(item => item.id === task.id), task);
  });
  test('parallel requests and replay after a lost response create exactly one task and audit', async () => {
    const headers = await login();
    const value = input();
    const previous = await counts();
    const results = await Promise.all(Array.from({ length: 8 }, () => service.createTask(headers, value)));
    assert.equal(new Set(results.map(item => item.id)).size, 1);
    assert.deepEqual(await service.createTask(headers, { ...value, title: ` ${value.title} ` }), results[0]);
    assert.deepEqual(await counts(), { tasks: previous.tasks + 1, audit: previous.audit + 1 });
  });
  test('same key with changed parameters conflicts; independent keys may have identical titles', async () => {
    const headers = await login();
    const value = input();
    const first = await service.createTask(headers, value);
    for (const change of [{ title: 'Changed' }, { dueDate: null }]) {
      await assert.rejects(service.createTask(headers, { ...value, ...change }), error => error instanceof TaskError && error.code === 'idempotency_conflict');
    }
    assert.notEqual((await service.createTask(headers, { ...value, idempotencyKey: randomUUID() })).id, first.id);
  });
  test('concurrent conflicting payloads have one winner and one conflict', async () => {
    const headers = await login();
    const value = input();
    const previous = await counts();
    const results = await Promise.allSettled([service.createTask(headers, value), service.createTask(headers, { ...value, title: 'Different title' })]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = results.find(result => result.status === 'rejected');
    assert.ok(rejected?.status === 'rejected' && rejected.reason instanceof TaskError && rejected.reason.code === 'idempotency_conflict');
    assert.deepEqual(await counts(), { tasks: previous.tasks + 1, audit: previous.audit + 1 });
  });
  test('owners cannot read each other’s tasks/audit and keys are owner-scoped', async () => {
    const owner = await login();
    const other = await login('other@example.invalid');
    const value = input();
    const first = await service.createTask(owner, value);
    assert.ok(!(await service.listTasks(other)).some(item => item.id === first.id));
    assert.ok(!(await service.listTaskAudit(other)).some(item => item.taskId === first.id));
    const second = await service.createTask(other, value);
    assert.notEqual(first.id, second.id);
    assert.ok(!(await service.listTasks(owner)).some(item => item.id === second.id));
  });
  test('anonymous, forged and ordinary sessions cannot access tasks or audit', async () => {
    await denied(new Headers({ origin }));
    await denied(new Headers({ origin, cookie: `better-auth.session_token=${randomBytes(32).toString('hex')}` }));
    await denied(await login('member@example.invalid'));
  });
  test('ban, demotion, expiry and revocation take effect on each data operation', async () => {
    const headers = await login();
    await database.pool.query('UPDATE "user" SET banned = true WHERE id = $1', [ownerId]);
    await denied(headers);
    await database.pool.query('UPDATE "user" SET banned = false, role = \'user\' WHERE id = $1', [ownerId]);
    await denied(headers);
    await database.pool.query('UPDATE "user" SET role = \'admin\' WHERE id = $1', [ownerId]);
    await database.pool.query('UPDATE "session" SET "expiresAt" = CURRENT_TIMESTAMP - interval \'1 second\'');
    await denied(headers);
    const renewed = await login();
    await database.pool.query('DELETE FROM "session"');
    await denied(renewed);
  });
  test('origin spoofing, unauthorized fields and malformed dates never persist', async () => {
    const headers = await login();
    const previous = await counts();
    for (const supplied of [null, 'null', 'https://attacker.example.invalid']) {
      const forged = new Headers(headers);
      if (supplied === null) forged.delete('origin'); else forged.set('origin', supplied);
      forged.set('x-forwarded-host', 'localhost:3100');
      await assert.rejects(service.createTask(forged, input()), TaskError);
    }
    for (const extra of [{ ownerId: 'other' }, { initiatedBy: 'user' }, { approved: true }, { operation: 'send' }, { dueDate: '2026-02-30' }]) {
      await assert.rejects(service.createTask(headers, { ...input(), ...extra }), TaskError);
    }
    assert.deepEqual(await counts(), previous);
  });
  test('failed audit insertion rolls back the task and permits safe retry', async () => {
    const headers = await login();
    const value = input();
    const previous = await counts();
    await database.pool.query('ALTER TABLE "taskAuditEvent" RENAME TO "temporarilyUnavailableAudit"');
    try {
      await assert.rejects(service.createTask(headers, value), error => error instanceof TaskError && error.code === 'unavailable');
      assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "task"')).rows[0].count, previous.tasks);
    } finally {
      await database.pool.query('ALTER TABLE "temporarilyUnavailableAudit" RENAME TO "taskAuditEvent"');
    }
    await service.createTask(headers, value);
    assert.deepEqual(await counts(), { tasks: previous.tasks + 1, audit: previous.audit + 1 });
  });
  test('unavailable session storage cannot expose existing tasks or claim a write succeeded', async () => {
    const headers = await login();
    const previous = await counts();
    await database.pool.query('ALTER TABLE "session" RENAME TO "temporarilyUnavailableSession"');
    try {
      for (const operation of [() => service.createTask(headers, input()), () => service.listTasks(headers), () => service.listTaskAudit(headers)]) {
        await assert.rejects(operation, error => error instanceof TaskError && error.code === 'unavailable');
      }
    } finally {
      await database.pool.query('ALTER TABLE "temporarilyUnavailableSession" RENAME TO "session"');
    }
    assert.deepEqual(await counts(), previous);
  });
  test('audit resists update/delete/truncate and account deletion cannot cascade', async () => {
    const headers = await login();
    const task = await service.createTask(headers, input());
    for (const sql of ['UPDATE "taskAuditEvent" SET "status" = \'succeeded\'', 'DELETE FROM "taskAuditEvent"', 'TRUNCATE TABLE "taskAuditEvent"']) {
      await assert.rejects(database.pool.query(sql), /append-only/);
    }
    await assert.rejects(database.pool.query('DELETE FROM "user" WHERE id = $1', [ownerId]), /foreign key/);
    await assert.rejects(database.pool.query('DELETE FROM "task" WHERE id = $1', [task.id]), /foreign key/);
    assert.ok((await service.listTaskAudit(headers)).some(item => item.taskId === task.id));
  });
});
