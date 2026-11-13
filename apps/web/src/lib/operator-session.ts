import type { LogosAuth } from './auth-config';
import { APIError } from 'better-auth/api';

/** A fresh database read is required on every protected page and operation. */
export async function getOperatorSessionForAuth(auth: LogosAuth, headers: Headers) {
  try {
    const session = await auth.api.getSession({
      headers,
      // Server component reads cannot deliver Set-Cookie to the browser.
      query: { disableRefresh: true },
    });
    return session?.user.role === 'admin' && session.user.banned !== true ? session : null;
  } catch (error) {
    if (error instanceof APIError && error.status === 'UNAUTHORIZED') return null;
    throw error;
  }
}
