import { auth } from './auth';

/**
 * Check a real DB-backed session and operator role on every protected surface.
 * This is not yet resource-level authorization for tools and data sources.
 */
export async function getOperatorSession(requestHeaders: Headers) {
  const session = await auth.api.getSession({ headers: requestHeaders });
  return session?.user.role === 'admin' ? session : null;
}
