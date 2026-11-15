import 'server-only';
import { createAuth } from './auth-config';
import { pool } from './database';

export const auth = createAuth({
  pool,
  secret: process.env.BETTER_AUTH_SECRET ?? '',
  baseURL: process.env.BETTER_AUTH_URL ?? '',
});
