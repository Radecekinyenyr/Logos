import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtimeTransition, terminalRun, validRuntimeLimits } from '../dist/index.js';

test('terminal states never restart or change their evidence', () => {
  for (const from of ['succeeded', 'failed', 'cancelled']) {
    assert.ok(terminalRun(from));
    for (const to of ['queued', 'running', 'waiting', 'paused', 'succeeded', 'failed', 'cancelled']) {
      for (const reason of ['resume', 'claimed', 'completed', 'cancel', 'retry', 'pause']) {
        assert.equal(runtimeTransition(from, to, reason), false);
      }
    }
  }
});
test('lifecycle does not imply authority or allow skipped phases', () => {
  assert.equal(runtimeTransition('queued', 'succeeded', 'completed'), false);
  assert.equal(runtimeTransition('paused', 'running', 'claimed'), false);
  assert.equal(runtimeTransition('waiting', 'running', 'approved'), false);
  assert.equal(runtimeTransition('waiting', 'queued', 'approved'), true);
  assert.equal(runtimeTransition('running', 'waiting', 'prepared'), true);
  assert.equal(runtimeTransition('running', 'queued', 'abandoned'), true);
  assert.equal(runtimeTransition('running', 'running', 'renewed'), true);
  assert.equal(runtimeTransition('paused', 'queued', 'resume'), true);
});
test('resource limits reject zero, fractional, infinite and inconsistent reservations', () => {
  const limits = { maxSteps: 4, maxAttemptsPerStep: 2, attemptMs: 10000, reservedMs: 20000,
    leaseMs: 3000, maxModelCalls: 2, inputBytes: 16, outputBytes: 16 };
  assert.ok(validRuntimeLimits(limits)); // No assumption of a five-second model.
  for (const key of Object.keys(limits)) for (const n of [0, -1, 1.5, Infinity, NaN]) {
    assert.equal(validRuntimeLimits({ ...limits, [key]: n }), false);
  }
  assert.equal(validRuntimeLimits({ ...limits, reservedMs: 1 }), false);
});
