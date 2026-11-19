import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { parseApprovalCommand, parseGrantCommand, schoolTaskApprovalAllowed, ApprovalError } from '../dist/index.js';

test('approval boundary rejects authority fields, missing and inherited values', () => {
  const command = { requestId: randomUUID(), intentHash: 'a'.repeat(64), choice: 'approve' };
  assert.deepEqual(parseApprovalCommand(command), command);
  for (const field of ['ownerId', 'approved', 'grantId', 'title', 'operation', 'authorizationBasis']) {
    assert.throws(() => parseApprovalCommand({ ...command, [field]: 'forged' }), ApprovalError);
  }
  for (const value of [null, [], { ...command, choice: 'execute' }, { ...command, intentHash: 'x' }, Object.create(command)]) {
    assert.throws(() => parseApprovalCommand(value), ApprovalError);
  }
  assert.throws(() => parseGrantCommand({ sourceId: randomUUID(), idempotencyKey: randomUUID(), approved: true }), ApprovalError);
});
test('current source rights, both scopes, revocation and exact deadline are required', () => {
  const facts = { sourceRevoked: false, readable: true, draftAllowed: true, createAllowed: true,
    grantRevoked: false, grantExpiresAtMs: 100, requestExpiresAtMs: 90 };
  assert.equal(schoolTaskApprovalAllowed(facts, 89), true);
  for (const change of [{ sourceRevoked: true }, { grantRevoked: true }, { readable: false },
    { draftAllowed: false }, { createAllowed: false }, { createAllowed: 'true' },
    { grantExpiresAtMs: NaN }, { requestExpiresAtMs: Infinity }]) {
    assert.equal(schoolTaskApprovalAllowed({ ...facts, ...change }, 89), false);
  }
  for (const time of [90, 100, Infinity, NaN]) assert.equal(schoolTaskApprovalAllowed(facts, time), false);
});
