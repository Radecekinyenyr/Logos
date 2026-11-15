import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { TaskError, type TaskStore } from '@logos/core';
import { createTaskService } from '../src/application/tasks';

const origin = 'https://logos.example.invalid';
const input = () => ({ title: 'Synthetic task', idempotencyKey: randomUUID() });
function fixture() {
  const calls: string[] = [];
  let authenticated = true;
  const store: TaskStore = {
    async create(owner, value) { calls.push(`create:${owner}`); return { id: randomUUID(), title: value.title, dueDate: value.dueDate, createdAt: new Date().toISOString() }; },
    async list(owner) { calls.push(`list:${owner}`); return []; },
    async listAudit(owner) { calls.push(`audit:${owner}`); return []; },
  };
  const service = createTaskService({ store, trustedOrigin: origin, async getOperator() {
    calls.push('authenticate');
    return authenticated ? { user: { id: 'verified-operator' } } : null;
  } });
  return { service, store, calls, revoke() { authenticated = false; } };
}
test('create/list/audit independently authenticate and use only the verified owner', async () => {
  const f = fixture();
  await f.service.createTask(new Headers({ origin }), input());
  await f.service.listTasks(new Headers());
  await f.service.listTaskAudit(new Headers());
  assert.deepEqual(f.calls, ['authenticate', 'create:verified-operator', 'authenticate', 'list:verified-operator', 'authenticate', 'audit:verified-operator']);
  f.revoke();
  for (const operation of [() => f.service.createTask(new Headers({ origin }), input()),
    () => f.service.listTasks(new Headers()), () => f.service.listTaskAudit(new Headers())]) {
    await assert.rejects(operation, error => error instanceof TaskError && error.code === 'forbidden');
  }
  assert.equal(f.calls.filter(call => call !== 'authenticate').length, 3);
});
test('missing, null, hostile origins and forwarding spoofing cannot write', async () => {
  const f = fixture();
  for (const supplied of [undefined, 'null', 'https://attacker.example.invalid', `${origin}/path`]) {
    const headers = new Headers({ 'x-forwarded-host': 'logos.example.invalid' });
    if (supplied !== undefined) headers.set('origin', supplied);
    await assert.rejects(f.service.createTask(headers, input()), TaskError);
  }
  assert.ok(f.calls.every(call => call === 'authenticate'));
});
test('spoofed authority is rejected before the storage adapter', async () => {
  const f = fixture();
  for (const key of ['ownerId', 'initiatedBy', 'approved', 'capability']) {
    await assert.rejects(f.service.createTask(new Headers({ origin }), { ...input(), [key]: 'forged' }), TaskError);
  }
  assert.ok(f.calls.every(call => call === 'authenticate'));
});
test('storage failures expose only fixed errors and log markers', async context => {
  const f = fixture();
  const privateMarker = randomUUID();
  f.store.create = async () => { throw new Error(privateMarker); };
  f.store.list = async () => { throw new Error(privateMarker); };
  f.store.listAudit = async () => { throw new Error(privateMarker); };
  const log = context.mock.method(console, 'error', () => {});
  for (const operation of [() => f.service.createTask(new Headers({ origin }), input()),
    () => f.service.listTasks(new Headers()), () => f.service.listTaskAudit(new Headers())]) {
    await assert.rejects(operation, error => error instanceof TaskError && error.message === 'unavailable');
  }
  assert.deepEqual(log.mock.calls.map(call => call.arguments), Array(3).fill(['[tasks] operation_failed']));
});
