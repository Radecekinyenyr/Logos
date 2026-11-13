import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { hashPassword, verifyPassword } from '../src/lib/password';

test('passwords use independently salted Argon2id hashes and verify exactly', async () => {
  const password = randomBytes(32).toString('base64url');
  const first = await hashPassword(password);
  const second = await hashPassword(password);

  assert.match(first, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword({ password, hash: first }), true);
  assert.equal(await verifyPassword({ password: `${password}!`, hash: first }), false);
  assert.equal(await verifyPassword({ password: '', hash: first }), false);
});

test('password hashing preserves Unicode and whitespace', async () => {
  const password = ` ${randomBytes(24).toString('base64url')} žluťoučký 🔒 `;
  const hash = await hashPassword(password);
  assert.equal(await verifyPassword({ password, hash }), true);
  assert.equal(await verifyPassword({ password: password.trim(), hash }), false);
});

test('malformed stored password hashes fail closed', async () => {
  assert.equal(await verifyPassword({ password: randomBytes(24).toString('hex'), hash: 'invalid-hash' }), false);
});
