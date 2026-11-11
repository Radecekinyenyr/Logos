import { betterAuth } from 'better-auth';
import { admin } from 'better-auth/plugins';
import { Pool } from 'pg';
import { hashPassword, verifyPassword } from './password';

const databaseUrl = process.env.DATABASE_URL;
const secret = process.env.BETTER_AUTH_SECRET;
const baseURL = process.env.BETTER_AUTH_URL;

if (!databaseUrl) throw new Error('DATABASE_URL must be configured before starting Logos.');
if (!secret || secret.length < 32 || secret.includes('replace-with')) {
  throw new Error('BETTER_AUTH_SECRET must be a randomly generated secret of at least 32 characters.');
}
if (!baseURL) throw new Error('BETTER_AUTH_URL must be configured before starting Logos.');

const pool = new Pool({ connectionString: databaseUrl, max: 5 });

export const auth = betterAuth({
  appName: 'LOGOS',
  baseURL,
  secret,
  database: pool,
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 14,
    maxPasswordLength: 128,
    password: { hash: hashPassword, verify: verifyPassword },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: false },
  },
  rateLimit: {
    enabled: true,
    storage: 'database',
    window: 60,
    max: 100,
    customRules: { '/sign-in/email': { window: 60, max: 5 } },
  },
  trustedOrigins: [baseURL],
  advanced: {
    useSecureCookies: process.env.NODE_ENV === 'production',
  },
  // Trusted CLI seeds the initial account; no public sign-up.
  // Admin API endpoints are guarded by the provider's admin permissions.
  plugins: [admin()],
});
