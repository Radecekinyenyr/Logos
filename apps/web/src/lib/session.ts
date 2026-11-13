import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth } from './auth';
import { getOperatorSessionForAuth } from './operator-session';

/**
 * Check a real DB-backed session and operator role on every protected surface.
 * This is not yet resource-level authorization for tools and data sources.
 */
export async function getOperatorSession(requestHeaders: Headers) {
  return getOperatorSessionForAuth(auth, requestHeaders);
}

export async function requireOperatorSession() {
  const session = await getOperatorSession(await headers());
  if (!session) redirect('/login');
  return session;
}
