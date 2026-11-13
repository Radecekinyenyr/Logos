import { loadEnvConfig } from '@next/env';
import { Pool } from 'pg';
import { applyMigrations } from '../src/lib/auth-migrations';

loadEnvConfig(process.cwd());

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    const applied = await applyMigrations(pool);
    console.log(applied.length ? `Applied auth migrations: ${applied.join(', ')}` : 'Auth migrations are current.');
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  // Driver errors can contain connection details. Keep operational output private.
  console.error('Auth migration failed. Verify database access and migration history; unversioned auth tables require a reviewed import.');
  process.exitCode = 1;
});
