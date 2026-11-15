import 'server-only';
import { Pool } from 'pg';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL must be configured before starting Logos.');

// Shared across auth and task adapters; reuse the existing development pool.
const globalDatabase = globalThis as typeof globalThis & { logosAuthPool?: Pool };
export const pool = globalDatabase.logosAuthPool ?? new Pool({
  connectionString: databaseUrl,
  max: 5,
  connectionTimeoutMillis: 5_000,
});
if (!globalDatabase.logosAuthPool) pool.on('error', () => console.error('[database] connection_failed'));
if (process.env.NODE_ENV !== 'production') globalDatabase.logosAuthPool = pool;
