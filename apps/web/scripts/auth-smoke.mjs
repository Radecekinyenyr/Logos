/**
 * Run while npm run dev is listening on BETTER_AUTH_URL after DB migration.
 * Checks only anonymous access. A separate browser test must verify login/logout.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const base = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000';
const target = new URL(base);
assert.ok(['http:', 'https:'].includes(target.protocol)
  && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
  && !target.username && !target.password && target.pathname === '/' && !target.search && !target.hash,
  'Smoke checks are restricted to an explicit loopback origin');

for (const path of ['/dashboard', '/assistant', '/automations', '/automations/new', '/tasks', '/files', '/approvals', '/settings', '/tv']) {
  const response = await fetch(new URL(path, base), { redirect: 'manual' });
  assert.ok([302, 303, 307, 308].includes(response.status), path + ' must redirect when anonymous');
  assert.equal(new URL(response.headers.get('location') ?? '/', base).pathname, '/login', path);
  console.log('PASS anonymous redirect', path);
}
const privateRoute = await fetch(new URL('/api/private/ping', base));
assert.equal(privateRoute.status, 401);
console.log('PASS protected API returns 401');

const signup = await fetch(new URL('/api/auth/sign-up/email', base), {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: base },
  body: JSON.stringify({
    name: 'Test',
    email: 'test-' + Date.now() + '@example.invalid',
    password: randomBytes(32).toString('base64url'),
  }),
});
assert.ok(signup.status >= 400 && signup.status < 500, 'public signup must be rejected');
console.log('PASS public signup denied');
console.log('Anonymous auth smoke checks passed.');
