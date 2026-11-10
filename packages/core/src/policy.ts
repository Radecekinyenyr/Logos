/** First-step conservative classification, not a production authorization service. */
export type Operation = 'read' | 'list' | 'draft' | 'create' | 'update' | 'send' | 'delete' | 'share' | 'export';
export type ActionIntent = {
  id: string;
  capability: string; // e.g. gmail.read, tasks.create
  operation: Operation;
  resourceRef: string;
  initiatedBy: 'user' | 'automation' | 'assistant';
};
const knownOperations = new Set<Operation>(['read', 'list', 'draft', 'create', 'update', 'send', 'delete', 'share', 'export']);
export type PolicyDecision = {
  result: 'deny' | 'allow' | 'needs_approval';
  reason: string;
};

/** Fail closed: possession of an intent is never evidence of approval. */
export function classifyAction(intent: ActionIntent, grantedCapabilities: ReadonlySet<string>): PolicyDecision {
  if (!intent.id || !intent.capability || !intent.resourceRef) return { result: 'deny', reason: 'Missing action identity, capability or resource' };
  if (!knownOperations.has(intent.operation)) return { result: 'deny', reason: 'Unknown operation' };
  if (!grantedCapabilities.has(intent.capability)) return { result: 'deny', reason: 'Capability not granted' };
  if (intent.operation === 'read' || intent.operation === 'list') return { result: 'allow', reason: 'Read-only operation within granted capability' };
  return { result: 'needs_approval', reason: 'An explicit server-side approval is required for mutations or export' };
}
