import { randomUUID } from 'node:crypto';
import { ApprovalError, evaluateSchoolTaskDraft, type SchoolTaskContext,
  type SchoolTaskDraftIntent, type SchoolTaskPreparation } from '@logos/core';

export interface SchoolTaskPreparationStore {
  readContext(ownerId: string, grantId: string, intentId: string): Promise<{ context: SchoolTaskContext; body: string }>;
  persist(draft: SchoolTaskDraftIntent): Promise<string>;
}

/** Trusted internal producer, only composed in synthetic tests in PR 1B.
 * This is not an HTTP entry or a background identity bypass. A future runtime
 * must authenticate its invocation before calling this use case.
 */
export function createSchoolTaskPreparation(store: SchoolTaskPreparationStore) {
  return {
    async prepare(ownerId: string, grantId: string, prepare: (binding: SchoolTaskPreparation, body: string) => Promise<unknown>) {
      const intentId = randomUUID();
      let body = '';
      const result = await evaluateSchoolTaskDraft(intentId, {
        nowMs: () => Date.now(),
        async readCurrentContext() {
          const loaded = await store.readContext(ownerId, grantId, intentId);
          body = loaded.body;
          return loaded.context;
        },
        // The immutable body and its metadata were loaded together. Only this one
        // source version is exposed. The adapter response is strict model JSON.
        prepare: binding => prepare(binding, body),
      });
      if (result.result !== 'allow') throw new ApprovalError('forbidden');
      // Persist rechecks current authority inside its transaction, after the owner lock.
      return store.persist(result.intent);
    },
  };
}
