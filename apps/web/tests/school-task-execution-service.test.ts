import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ApprovalError, type SchoolTaskExecutionStore } from '@logos/core';
import { syntheticExecutor } from './helpers/synthetic-executor';

test('internal identity is required and command cannot change its binding', async () => {
  const requestId = randomUUID();
  const actor = { executorId: 'synthetic-test-harness', ownerId: 'owner', grantId: randomUUID(), requestId,
    purpose: 'create_private_school_task' as const };
  const calls: unknown[] = [];
  const store: SchoolTaskExecutionStore = { async execute(who, command) {
    calls.push({ who, command });
    return { outcome: 'created', requestId, taskId: randomUUID(), executionId: randomUUID(), completedAt: new Date().toISOString() };
  } };
  const f = syntheticExecutor(store, actor);
  const command = { requestId, intentHash: 'a'.repeat(64) };
  for (const fake of [null, {}, { ...actor }, { trusted: true }, new Headers({ cookie: 'forged' })]) {
    await assert.rejects(f.service.execute(fake, command), (e: unknown) => e instanceof ApprovalError && e.code === 'forbidden');
  }
  await assert.rejects(f.service.execute(f.handle, { ...command, requestId: randomUUID() }), ApprovalError);
  await assert.rejects(f.service.execute(f.handle, { ...command, approved: true }), ApprovalError);
  assert.equal(calls.length, 0);
  await f.service.execute(f.handle, command);
  assert.deepEqual(calls, [{ who: actor, command }]);
});
test('ambiguous storage errors expose no payload and make no claim of rollback', async t => {
  const privateMarker = randomUUID();
  const requestId = randomUUID();
  const f = syntheticExecutor({ async execute() { throw new Error(privateMarker); } }, {
    executorId: 'synthetic-test-harness', ownerId: 'owner', grantId: randomUUID(), requestId, purpose: 'create_private_school_task',
  });
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(f.service.execute(f.handle, { requestId, intentHash: 'a'.repeat(64) }),
    (e: unknown) => e instanceof ApprovalError && e.message === 'unavailable');
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [['[school-task-execution] operation_failed']]);
});
