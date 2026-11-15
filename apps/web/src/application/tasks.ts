import { canDirectlyCreateOwnTask, parseCreateTaskInput, TaskError, type TaskStore } from '@logos/core';

export type OperatorReader = (headers: Headers) => Promise<{ user: { id: string } } | null>;

/** Composed only on the server. This is a direct-command entry, not an AI tool. */
export function createTaskService(dependencies: {
  store: TaskStore;
  getOperator: OperatorReader;
  trustedOrigin: string;
}) {
  async function safely<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof TaskError) throw error;
      console.error('[tasks] operation_failed');
      throw new TaskError('unavailable');
    }
  }
  async function operator(headers: Headers) {
    const session = await dependencies.getOperator(headers);
    if (!session?.user.id) throw new TaskError('forbidden');
    return session.user.id;
  }

  return {
    async createTask(headers: Headers, input: unknown) {
      return safely(async () => {
        const ownerId = await operator(headers);
        // Reject absent/null origins too. Forwarding headers are not authority.
        if (headers.get('origin') !== dependencies.trustedOrigin) throw new TaskError('forbidden');
        if (!canDirectlyCreateOwnTask({ actorId: ownerId, ownerId, canCreateTasks: true, invocation: 'direct_user_command' })) {
          throw new TaskError('forbidden');
        }
        return dependencies.store.create(ownerId, parseCreateTaskInput(input));
      });
    },
    async listTasks(headers: Headers) {
      return safely(async () => dependencies.store.list(await operator(headers)));
    },
    async listTaskAudit(headers: Headers) {
      return safely(async () => dependencies.store.listAudit(await operator(headers)));
    },
  };
}
