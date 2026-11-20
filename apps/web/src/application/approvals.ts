import { ApprovalError, approvalId, exactFields, parseApprovalCommand, parseGrantCommand,
  type ApprovalStore } from '@logos/core';

export function createApprovalService(dependencies: {
  store: ApprovalStore; trustedOrigin: string;
  getOperator(headers: Headers): Promise<{ user: { id: string }; session: { id: string } } | null>;
}) {
  async function safely<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (error) {
      if (error instanceof ApprovalError) throw error;
      console.error('[approvals] operation_failed');
      throw new ApprovalError('unavailable');
    }
  }
  async function actor(headers: Headers, mutation = true) {
    const session = await dependencies.getOperator(headers);
    if (!session?.user.id || !session.session.id || (mutation && headers.get('origin') !== dependencies.trustedOrigin)) {
      throw new ApprovalError('forbidden');
    }
    return { ownerId: session.user.id, sessionId: session.session.id };
  }
  return {
    list(headers: Headers) { return safely(async () => dependencies.store.list((await actor(headers, false)).ownerId)); },
    grant(headers: Headers, input: unknown) {
      return safely(async () => dependencies.store.grant(await actor(headers), parseGrantCommand(input)));
    },
    revoke(headers: Headers, input: unknown) {
      return safely(async () => {
        const who = await actor(headers);
        const value = exactFields(input, ['kind', 'id']);
        if (value.kind !== 'source' && value.kind !== 'grant') throw new ApprovalError('invalid_input');
        return dependencies.store.revoke(who, value.kind, approvalId(value.id));
      });
    },
    decide(headers: Headers, input: unknown) {
      return safely(async () => dependencies.store.decide(await actor(headers), parseApprovalCommand(input)));
    },
  };
}
