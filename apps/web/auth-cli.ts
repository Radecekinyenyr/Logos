import { loadEnvConfig } from '@next/env';
import { Pool } from 'pg';
import { createAuth } from './src/lib/auth-config';

// CLI tooling runs outside Next, so it must not import the server-only runtime.
loadEnvConfig(process.cwd());
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
export const auth = createAuth({
  pool: new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5_000 }),
  baseURL: process.env.BETTER_AUTH_URL ?? '',
  secret: process.env.BETTER_AUTH_SECRET ?? '',
});
