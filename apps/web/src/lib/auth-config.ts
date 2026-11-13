import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { admin } from 'better-auth/plugins';
import type { Pool } from 'pg';
import { hashPassword, verifyPassword } from './password';

export interface AuthConfig {
  pool: Pool;
  baseURL: string;
  secret: string;
}

export function validateAuthConfig(baseURL: string, secret: string) {
  if (!secret || secret.length < 32 || /replace[-_ ]|placeholder/i.test(secret)) {
    throw new Error('BETTER_AUTH_SECRET must be randomly generated and at least 32 characters.');
  }
  let url: URL;
  try { url = new URL(baseURL); } catch {
    throw new Error('BETTER_AUTH_URL must be an absolute HTTP(S) origin.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('BETTER_AUTH_URL must be an HTTP(S) origin without credentials, path, query or fragment.');
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('BETTER_AUTH_URL requires HTTPS outside loopback development.');
  }
  return url;
}

/** Shared by the runtime, migration tooling and tests. */
export function createAuth({ pool, baseURL, secret }: AuthConfig) {
  const url = validateAuthConfig(baseURL, secret);
  return betterAuth({
    appName: 'LOGOS',
    baseURL: url.origin,
    secret,
    database: pool,
    telemetry: { enabled: false },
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
    trustedOrigins: [url.origin],
    hooks: {
      before: createAuthMiddleware(async ctx => {
        // A ban must also invalidate already-issued sessions for provider APIs.
        // Allow sign-out/re-authentication even if a stale banned cookie remains.
        if (!ctx.headers?.has('cookie') || ctx.path === '/sign-out' || ctx.path === '/sign-in/email') return;
        const session = await getSessionFromCtx(ctx, { disableRefresh: true, disableCookieCache: true });
        if (session?.user.banned === true) {
          throw new APIError('UNAUTHORIZED', { message: 'Access denied', code: 'ACCESS_DENIED' });
        }
      }),
    },
    advanced: {
      useSecureCookies: url.protocol === 'https:',
      // Without a trusted ingress contract, use a shared per-path bucket for
      // this single-operator app. Forged forwarding headers cannot reset it.
      ipAddress: { ipAddressHeaders: [] },
    },
    // Provider messages may contain untrusted URLs or raw DB errors. Retain a
    // fixed operational signal without logging messages or their arguments.
    logger: { log(level) { console.warn(`[auth] provider_${level}`); } },
    onAPIError: { onError() { console.error('[auth] request_failed'); } },
    plugins: [admin()],
  });
}

export type LogosAuth = ReturnType<typeof createAuth>;
