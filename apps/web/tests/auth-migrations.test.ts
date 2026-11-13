import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { applyMigrations } from '../src/lib/auth-migrations';
import { createAuthDatabase } from './helpers/auth-database';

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

  assert.deepEqual(results.flat(), ['0001-auth.sql']);
  assert.equal(results.filter(applied => applied.length > 0).length, 1);
  const history = await database.pool.query('SELECT name, checksum FROM "logosAuthMigration"');
  assert.equal(history.rowCount, 1);
  assert.equal(history.rows[0].name, '0001-auth.sql');
  assert.match(history.rows[0].checksum, /^[a-f0-9]{64}$/);
  const tables = await database.pool.query(
    'SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()',
  );
  assert.deepEqual(tables.rows.map(row => row.table_name).sort(),
    ['account', 'logosAuthMigration', 'rateLimit', 'session', 'user', 'verification']);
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
