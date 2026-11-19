import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { applyMigrations } from '../src/lib/auth-migrations';
import { createAuthDatabase } from './helpers/auth-database';
import { postgresTaskStore } from '../src/adapters/postgres-tasks';

async function seedSyntheticUser(pool: Pool) {
  const id = randomUUID();
  await pool.query(
    'INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, false)',
    [id, 'Synthetic migration user', `migration-${id}@example.invalid`],
  );
  return (await pool.query('SELECT * FROM "user" WHERE id = $1', [id])).rows;
}

test('concurrent first migrations serialize and record each migration exactly once', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());

  const results = await Promise.all([
    applyMigrations(database.pool),
    applyMigrations(database.pool),
    applyMigrations(database.pool),
  ]);

  assert.deepEqual(results.flat(), ['0001-auth.sql', '0002-tasks.sql', '0003-approvals.sql']);
  assert.equal(results.filter(applied => applied.length > 0).length, 1);
  const history = await database.pool.query('SELECT name, checksum FROM "logosAuthMigration" ORDER BY name');
  assert.equal(history.rowCount, 3);
  assert.equal(history.rows[0].name, '0001-auth.sql');
  assert.match(history.rows[0].checksum, /^[a-f0-9]{64}$/);
  const tables = await database.pool.query(
    'SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()',
  );
  assert.deepEqual(tables.rows.map(row => row.table_name).sort(),
    ['account', 'authorityAuditEvent', 'logosAuthMigration', 'rateLimit', 'schoolTaskGrant', 'schoolTaskIntent', 'schoolTaskProposal', 'schoolTaskRequest', 'schoolTaskSource', 'session', 'task', 'taskAuditEvent', 'user', 'verification']);
});

test('upgrade from the original auth migration retains users, sessions and original checksum', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  const original = await readFile(new URL('../migrations/0001-auth.sql', import.meta.url), 'utf8');
  const checksum = createHash('sha256').update(original).digest('hex');
  await database.pool.query(original);
  await database.pool.query(`CREATE TABLE "logosAuthMigration" (
    "name" text PRIMARY KEY, "checksum" text NOT NULL, "appliedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await database.pool.query('INSERT INTO "logosAuthMigration" (name, checksum) VALUES ($1, $2)', ['0001-auth.sql', checksum]);
  const users = await seedSyntheticUser(database.pool);
  await database.pool.query(`INSERT INTO "session" (id, token, "userId", "expiresAt", "updatedAt")
    VALUES ($1, $2, $3, CURRENT_TIMESTAMP + interval '1 day', CURRENT_TIMESTAMP)`,
    [randomUUID(), randomBytes(32).toString('hex'), users[0].id]);
  const sessions = (await database.pool.query('SELECT * FROM "session"')).rows;
  const history = (await database.pool.query('SELECT * FROM "logosAuthMigration"')).rows;

  assert.deepEqual(await applyMigrations(database.pool), ['0002-tasks.sql', '0003-approvals.sql']);
  assert.deepEqual(await applyMigrations(database.pool), []);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.ok(JSON.stringify((await database.pool.query('SELECT * FROM "session"')).rows) === JSON.stringify(sessions), 'upgrade must preserve sessions without printing credentials');
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" WHERE name = $1', ['0001-auth.sql'])).rows, history);
  assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "taskAuditEvent"')).rows[0].count, 0);
});

test('reapplying versioned migrations preserves user rows and migration history', async t => {
  const database = await createAuthDatabase();
  t.after(() => database.close());
  const users = await seedSyntheticUser(database.pool);
  const history = await database.pool.query('SELECT * FROM "logosAuthMigration"');

  assert.deepEqual(await applyMigrations(database.pool), []);
  assert.deepEqual(await applyMigrations(database.pool), []);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration"')).rows, history.rows);
});

test('approval migration upgrades task-era data without changing prior checksums, tasks or audit', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  await database.pool.query(`CREATE TABLE "logosAuthMigration" (name text PRIMARY KEY, checksum text NOT NULL,
    "appliedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  for (const name of ['0001-auth.sql', '0002-tasks.sql']) {
    const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
    await database.pool.query(sql);
    await database.pool.query('INSERT INTO "logosAuthMigration" (name, checksum) VALUES ($1,$2)', [name, createHash('sha256').update(sql).digest('hex')]);
  }
  const users = await seedSyntheticUser(database.pool);
  const store = postgresTaskStore(database.pool);
  const input = { title: 'Synthetic migration task', dueDate: null, idempotencyKey: randomUUID() };
  const task = await store.create(users[0].id, input);
  const audit = await store.listAudit(users[0].id);
  const history = (await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows;
  assert.deepEqual(await applyMigrations(database.pool), ['0003-approvals.sql']);
  assert.deepEqual(await store.list(users[0].id), [task]);
  assert.deepEqual(await store.listAudit(users[0].id), audit);
  assert.deepEqual(await store.create(users[0].id, input), task);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" WHERE name <> $1 ORDER BY name', ['0003-approvals.sql'])).rows, history);
  await assert.rejects(database.pool.query('UPDATE "taskAuditEvent" SET status = \'succeeded\''), /append-only/);
});

test('a changed migration checksum is rejected without modifying users or history', async t => {
  const database = await createAuthDatabase();
  t.after(() => database.close());
  const users = await seedSyntheticUser(database.pool);
  await database.pool.query('UPDATE "logosAuthMigration" SET checksum = $1', ['0'.repeat(64)]);
  const history = await database.pool.query('SELECT * FROM "logosAuthMigration"');

  await assert.rejects(applyMigrations(database.pool), /migration history does not match/);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration"')).rows, history.rows);
});

test('an unknown migration history entry rejects an older checkout without data loss', async t => {
  const database = await createAuthDatabase();
  t.after(() => database.close());
  const users = await seedSyntheticUser(database.pool);
  await database.pool.query(
    'INSERT INTO "logosAuthMigration" (name, checksum) VALUES ($1, $2)',
    ['9999-unknown.sql', '0'.repeat(64)],
  );
  const history = await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name');

  await assert.rejects(applyMigrations(database.pool), /migration history does not match/);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows, history.rows);
});

test('unversioned auth tables are preserved and migration bookkeeping is rolled back', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  await database.pool.query('CREATE TABLE "user" (id text PRIMARY KEY)');
  const id = randomUUID();
  await database.pool.query('INSERT INTO "user" (id) VALUES ($1)', [id]);

  await assert.rejects(applyMigrations(database.pool), /Unversioned auth tables already exist/);
  assert.deepEqual((await database.pool.query('SELECT id FROM "user"')).rows, [{ id }]);
  const tables = await database.pool.query(
    'SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()',
  );
  assert.deepEqual(tables.rows, [{ table_name: 'user' }]);
});
