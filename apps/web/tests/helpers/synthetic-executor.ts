import type { SchoolTaskExecutor, SchoolTaskExecutionStore } from '@logos/core';
import { createSchoolTaskExecution } from '../../src/application/school-task-execution';

/** Test-only identity registry. No credentials, HTTP entry, or production composition. */
export function syntheticExecutor(store: SchoolTaskExecutionStore, actor: SchoolTaskExecutor) {
  const handle = Object.freeze({});
  const registry = new WeakMap<object, SchoolTaskExecutor>([[handle, Object.freeze({ ...actor })]]);
  return { handle, service: createSchoolTaskExecution({ store, async authenticateInvocation(value) {
    return value !== null && typeof value === 'object' ? registry.get(value) ?? null : null;
  } }) };
}
