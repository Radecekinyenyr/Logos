import { ApprovalError, parseSchoolTaskExecutionCommand,
  type SchoolTaskExecutor, type SchoolTaskExecutionStore } from '@logos/core';

/** No production composition in PR 1C. The verifier is mandatory; a typed object is not authentication. */
export function createSchoolTaskExecution(dependencies: {
  store: SchoolTaskExecutionStore;
  authenticateInvocation(invocation: unknown): Promise<SchoolTaskExecutor | null>;
}) {
  return {
    async execute(invocation: unknown, input: unknown) {
      try {
        const actor = await dependencies.authenticateInvocation(invocation);
        if (!actor?.executorId || !actor.ownerId || !actor.grantId || !actor.requestId ||
            actor.purpose !== 'create_private_school_task') throw new ApprovalError('forbidden');
        const command = parseSchoolTaskExecutionCommand(input);
        if (actor.requestId !== command.requestId) throw new ApprovalError('forbidden');
        return await dependencies.store.execute({ ...actor }, command);
      } catch (error) {
        if (error instanceof ApprovalError) throw error;
        console.error('[school-task-execution] operation_failed');
        // Includes an ambiguous COMMIT: never claim that the effect did not happen.
        throw new ApprovalError('unavailable');
      }
    },
  };
}
