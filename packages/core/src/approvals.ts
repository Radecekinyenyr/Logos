import { parseTaskDraft, type TaskDraft } from './tasks.js';
import type { ActionIntent } from './policy.js';
import type { ActionRequest } from './contracts.js';

export class ApprovalError extends Error {
  constructor(public readonly code: 'invalid_input' | 'forbidden' | 'conflict' | 'authority_expired' | 'already_executed' | 'unavailable') {
    super(code);
    this.name = 'ApprovalError';
  }
}

export const schoolTaskEffect = {
  purpose: 'create_private_school_task', capability: 'tasks.create', operation: 'create',
  destination: 'local.tasks', audience: 'owner', version: 1,
} as const;

/** A persisted version, not a bearer capability or evidence of permission. */
export type SchoolTaskCreateIntent = ActionIntent & {
  capability: 'tasks.create'; operation: 'create'; resourceRef: 'local.tasks'; initiatedBy: 'assistant';
  ownerId: string;
  proposalId: string;
  revision: number;
  grantId: string;
  sourceId: string;
  sourceRef: string;
  sourceVersion: string;
  purpose: typeof schoolTaskEffect.purpose;
  parameters: TaskDraft;
};

export type ApprovalChoice = 'approve' | 'reject' | 'withdraw';
export type ApprovalCommand = { requestId: string; intentHash: string; choice: ApprovalChoice };
export type GrantCommand = { sourceId: string; idempotencyKey: string };

export function exactFields(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !fields.includes(key))) throw new ApprovalError('invalid_input');
  return value as Record<string, unknown>;
}
export function approvalId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value)) {
    throw new ApprovalError('invalid_input');
  }
  return value.toLowerCase();
}
export function parseGrantCommand(value: unknown): GrantCommand {
  const input = exactFields(value, ['sourceId', 'idempotencyKey']);
  return { sourceId: approvalId(input.sourceId), idempotencyKey: approvalId(input.idempotencyKey) };
}
export function parseApprovalCommand(value: unknown): ApprovalCommand {
  const input = exactFields(value, ['requestId', 'intentHash', 'choice']);
  if (typeof input.intentHash !== 'string' || !/^[a-f\d]{64}$/.test(input.intentHash) ||
      typeof input.choice !== 'string' || !['approve', 'reject', 'withdraw'].includes(input.choice)) throw new ApprovalError('invalid_input');
  return { requestId: approvalId(input.requestId), intentHash: input.intentHash, choice: input.choice as ApprovalChoice };
}

/** Fixed, versioned encoding; node:crypto belongs in the infrastructure adapter. */
export function schoolTaskIntentEncoding(intent: SchoolTaskCreateIntent): string {
  const parameters = parseTaskDraft(intent.parameters);
  return JSON.stringify(['school-task-intent', 1, intent.id, intent.ownerId, intent.proposalId, intent.revision,
    intent.grantId, intent.sourceId, intent.sourceRef, intent.sourceVersion,
    schoolTaskEffect, parameters.title, parameters.dueDate]);
}

export type ApprovalFacts = {
  sourceRevoked: boolean; readable: boolean; draftAllowed: boolean; createAllowed: boolean;
  grantRevoked: boolean; grantExpiresAtMs: number; requestExpiresAtMs: number;
};
export function schoolTaskApprovalAllowed(facts: ApprovalFacts, nowMs: number): boolean {
  return facts.sourceRevoked === false && facts.grantRevoked === false &&
    facts.readable === true && facts.draftAllowed === true && facts.createAllowed === true &&
    Number.isFinite(nowMs) && Number.isFinite(facts.grantExpiresAtMs) && Number.isFinite(facts.requestExpiresAtMs) &&
    nowMs < facts.grantExpiresAtMs && nowMs < facts.requestExpiresAtMs;
}

export type ApprovalView = ActionRequest & {
  title: string; dueDate: string | null;
  sourceRef: string; sourceVersion: string; revision: number; grantId: string;
  eligible: boolean;
  execution: { id: string; taskId: string; completedAt: string } | null;
};
export type SourceView = { id: string; ref: string; version: string; body: string | null; revoked: boolean; usable: boolean };
export type GrantView = { id: string; sourceId: string; expiresAt: string; revoked: boolean };
export type AuthorityEvent = { id: string; eventType: string; subjectId: string; reason: string; createdAt: string };
/** Session ID is verified through Better Auth first; it is never taken from form data. */
export type ApprovalActor = { ownerId: string; sessionId: string };
export interface ApprovalStore {
  list(ownerId: string): Promise<{ sources: SourceView[]; grants: GrantView[]; requests: ApprovalView[]; audit: AuthorityEvent[] }>;
  grant(actor: ApprovalActor, input: GrantCommand): Promise<string>;
  revoke(actor: ApprovalActor, kind: 'source' | 'grant', id: string): Promise<void>;
  decide(actor: ApprovalActor, input: ApprovalCommand): Promise<void>;
}
