import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';

const migrationFiles = ['0001-auth.sql', '0002-tasks.sql', '0003-approvals.sql', '0004-school-task-execution.sql', '0005-runtime.sql', '0006-school-runtime-write-guards.sql'] as const;
const authTables = ['user', 'session', 'account', 'verification', 'rateLimit'];

/**
 * Apply reviewed, versioned SQL on one connection and in one transaction.
 * The caller owns the pool and its PostgreSQL search_path. No automatic schema
 * generation, table adoption or destructive rollback is performed at runtime.
 */
export async function applyMigrations(pool: Pool): Promise<string[]> {
  const migrations = await Promise.all(migrationFiles.map(async name => {
    const sql = await readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serializes migration runners for this database/schema, including the first run.
    await client.query(`SELECT pg_advisory_xact_lock(
      hashtext(current_database()), hashtext(current_schema() || ':logos-auth-migrations')
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS "logosAuthMigration" (
      "name" text PRIMARY KEY,
      "checksum" text NOT NULL,
      "appliedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    const history = await client.query<{ name: string; checksum: string }>(
      'SELECT "name", "checksum" FROM "logosAuthMigration" ORDER BY "name"',
    );
    for (const row of history.rows) {
      const migration = migrations.find(item => item.name === row.name);
      if (!migration || migration.checksum !== row.checksum) {
        throw new Error('Auth migration history does not match this checkout; manual review is required.');
      }
    }
    if (history.rowCount === 0) {
      const existing = await client.query(
        `SELECT 1 FROM information_schema.tables
         WHERE table_schema = current_schema() AND table_name = ANY($1::text[]) LIMIT 1`,
        [authTables],
      );
      if (existing.rowCount) {
        throw new Error('Unversioned auth tables already exist; back up and review an explicit import before migrating.');
      }
    }
    const applied: string[] = [];
    for (const migration of migrations) {
      if (history.rows.some(row => row.name === migration.name)) continue;
      const schema = (await client.query<{ schema: string }>('SELECT current_schema() AS schema')).rows[0].schema;
      const quotedSchema = '"' + schema.replaceAll('"', '""') + '"';
      await client.query(migration.sql.replaceAll('__LOGOS_SCHEMA__', quotedSchema));
      await client.query('INSERT INTO "logosAuthMigration" ("name", "checksum") VALUES ($1, $2)',
        [migration.name, migration.checksum]);
      applied.push(migration.name);
    }
    await client.query('COMMIT');
    return applied;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
