import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { parseSchoolTaskExecutionCommand, schoolTaskExecutionAllowed, ApprovalError } from '../dist/index.js';

test('execution accepts only the exact request identity and hash', () => {
  const input = { requestId: randomUUID(), intentHash: 'a'.repeat(64) };
  assert.deepEqual(parseSchoolTaskExecutionCommand(input), input);
  for (const value of [null, [], {}, Object.create(input), { ...input, requestId: 'no' }, { ...input, intentHash: 'x' },
    ...['ownerId', 'grantId', 'approved', 'title', 'idempotencyKey', 'authorizationBasis', 'now'].map(k => ({ ...input, [k]: true }))]) {
    assert.throws(() => parseSchoolTaskExecutionCommand(value), ApprovalError);
  }
});
test('every current execution fact is required, independently of approval', () => {
  const facts = { ownerMatches: true, sourceMatches: true, grantMatches: true, currentRevision: true,
    purpose: 'create_private_school_task', draftCapability: 'tasks.draft', effectCapability: 'tasks.create',
    approvalRequired: true, maxEffects: 1, operation: 'tasks.create', operationVersion: 1,
    destination: 'local.tasks', audience: 'owner', initiatedBy: 'assistant', readable: true, draftAllowed: true,
    createAllowed: true, sourceRevoked: false, grantRevoked: false, decision: 'approved', withdrawn: false,
    cancelled: false, deadlinesValid: true };
  assert.equal(schoolTaskExecutionAllowed(facts), true);
  for (const [key, value] of Object.entries(facts)) {
    for (const invalid of [undefined, null, typeof value === 'boolean' ? !value : typeof value === 'number' ? value + 1 : 'forged']) {
      assert.equal(schoolTaskExecutionAllowed({ ...facts, [key]: invalid }), false, key);
    }
  }
});
