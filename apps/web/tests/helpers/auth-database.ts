import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { applyMigrations } from '../../src/lib/auth-migrations';

export function validateTestDatabaseURL(connectionString: string | undefined): string {
  if (!connectionString) {
    throw new Error('Set TEST_DATABASE_URL to an isolated local PostgreSQL database ending in _test.');
  }
  let url: URL;
  try { url = new URL(connectionString); } catch {
    throw new Error('TEST_DATABASE_URL must be a valid PostgreSQL connection URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || !/\/[a-zA-Z0-9_]+_test$/.test(url.pathname)
    // node-postgres accepts host/options query overrides. Never let a URL
    // override the validated host or the isolated schema's search_path.
    || url.search || url.hash) {
    throw new Error('Auth tests require a loopback PostgreSQL TEST_DATABASE_URL with a database name ending in _test.');
  }
  return connectionString;
}

/** All destructive operations are restricted to a new schema in an explicit local test DB. */
export async function createAuthDatabase({ migrate = true }: { migrate?: boolean } = {}) {
  const connectionString = validateTestDatabaseURL(process.env.TEST_DATABASE_URL);

  const schema = `auth_test_${randomUUID().replaceAll('-', '')}`;
  const administration = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5_000 });
  const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 8, connectionTimeoutMillis: 5_000 });
  try {
    await administration.query(`CREATE SCHEMA "${schema}"`);
    if (migrate) {
      await applyMigrations(pool);
      await pool.query(`INSERT INTO "runtimePrincipal"(login,kind) VALUES (session_user,'fixture') ON CONFLICT DO NOTHING`);
    }
  } catch (error) {
    await pool.end();
    await administration.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await administration.end();
    throw error;
  }

  return {
    pool,
    schema,
    async close() {
      await pool.end();
      await administration.query(`DROP SCHEMA "${schema}" CASCADE`);
      await administration.end();
    },
  };
}
