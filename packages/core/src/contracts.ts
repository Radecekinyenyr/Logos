/** Exact persisted request. Expiry/authority validity are evaluated separately. */
export type ActionRequest = {
  id: string;
  intentId: string;
  ownerId: string;
  intentHash: string;
  expiresAt: string;
  decision: 'approved' | 'rejected' | null;
  decidedAt: string | null;
  withdrawnAt: string | null;
  cancelledAt: string | null;
};
export type AuditEvent = {
  id: string;
  correlationId: string;
  actionRequestId: string | null;
  eventType: string;
  status: 'proposed' | 'denied' | 'approved' | 'started' | 'succeeded' | 'failed';
  createdAt: string;
  sourceRefs: readonly string[];
} & ({ actorKind: 'user'; actorId: string } | { actorKind: 'application'; actorId: null });
