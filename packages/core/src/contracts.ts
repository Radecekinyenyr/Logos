/** Data contracts; persistence and trust verification are intentionally future work. */
export type ApprovalState = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
export type ActionRequest = {
  id: string;
  intentHash: string;
  actorId: string;
  operation: string;
  resourceRefs: readonly string[];
  sourceRefs: readonly string[];
  explanation: string;
  expectedEffects: readonly string[];
  risks: readonly string[];
  reversible: boolean;
  createdAt: string;
  expiresAt: string;
  state: ApprovalState;
};
export type AuditEvent = {
  id: string;
  correlationId: string;
  actorId: string;
  actionRequestId: string | null;
  eventType: string;
  status: 'proposed' | 'denied' | 'approved' | 'started' | 'succeeded' | 'failed';
  createdAt: string;
  sourceRefs: readonly string[];
};
