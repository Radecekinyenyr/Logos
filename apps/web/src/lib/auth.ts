import 'server-only';
import { Pool } from 'pg';
import { createAuth } from './auth-config';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be configured before starting Logos.');

// Next development reloads must not create an unbounded number of pools.
const globalAuth = globalThis as typeof globalThis & { logosAuthPool?: Pool };
const pool = globalAuth.logosAuthPool ?? new Pool({
  connectionString: databaseUrl,
  max: 5,
  connectionTimeoutMillis: 5_000,
});
if (!globalAuth.logosAuthPool) {
  pool.on('error', () => console.error('[auth] database_connection_failed'));
}
if (process.env.NODE_ENV !== 'production') globalAuth.logosAuthPool = pool;

export const auth = createAuth({
  pool,
  secret: process.env.BETTER_AUTH_SECRET ?? '',
  baseURL: process.env.BETTER_AUTH_URL ?? '',
});
