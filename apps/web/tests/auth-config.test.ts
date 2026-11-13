import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { validateAuthConfig } from '../src/lib/auth-config';
import { validateTestDatabaseURL } from './helpers/auth-database';

const secret = randomBytes(48).toString('base64url');

test('auth configuration accepts HTTPS and explicit loopback development origins', () => {
  for (const origin of ['https://logos.example.invalid', 'http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
    assert.equal(validateAuthConfig(origin, secret).origin, origin);
  }
});

test('auth configuration rejects insecure remote origins', () => {
  for (const origin of ['http://logos.example.invalid', 'http://192.0.2.10', 'http://localhost.attacker.example.invalid']) {
    assert.throws(() => validateAuthConfig(origin, secret), /HTTPS/);
  }
});

test('auth origins cannot contain credentials, paths, query parameters or fragments', () => {
  for (const origin of [
    'https://operator:private@logos.example.invalid',
    'https://logos.example.invalid/api/auth',
    'https://logos.example.invalid?secret=private',
    'https://logos.example.invalid#private',
    'file:///tmp/logos',
    'javascript:alert(1)',
    'not-an-origin',
  ]) {
    assert.throws(() => validateAuthConfig(origin, secret), error => {
      assert.ok(error instanceof Error);
      assert.ok(!error.message.includes(origin), 'validation errors must not echo sensitive input');
      return true;
    });
  }
});

test('missing, short and placeholder auth secrets are rejected without echoing input', () => {
  for (const candidate of ['', 'short', 'replace-with-a-random-generated-value', 'ci-only-placeholder-not-for-real-sessions-000000000000']) {
    assert.throws(() => validateAuthConfig('http://localhost:3000', candidate), /BETTER_AUTH_SECRET must be/);
  }
});

test('test database safety rejects nonlocal targets and connection option overrides', () => {
  assert.equal(validateTestDatabaseURL('postgresql://localhost:55432/logos_auth_test'), 'postgresql://localhost:55432/logos_auth_test');
  for (const candidate of [
    undefined,
    'postgresql://database.example.invalid/logos_auth_test',
    'postgresql://localhost/logos_production',
    'postgresql://localhost/logos_auth_test?host=database.example.invalid',
    'postgresql://localhost/logos_auth_test?options=-c%20search_path=public',
    'postgresql://localhost/logos_auth_test#ignored',
    'https://localhost/logos_auth_test',
  ]) {
    assert.throws(() => validateTestDatabaseURL(candidate));
  }
});
