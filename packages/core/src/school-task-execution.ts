import type { RuntimeClaim } from './runtime.js';
import { ApprovalError, approvalId, exactFields } from './approvals.js';

export type SchoolTaskExecutionCommand = { requestId: string; intentHash: string };
/** Verified by application composition, never deserialized from the command. */
export type SchoolTaskExecutor = {
  executorId: string; ownerId: string; grantId: string; requestId: string;
  purpose: 'create_private_school_task';
  runtime?: RuntimeClaim;
};
export type SchoolTaskExecutionReceipt = {
  outcome: 'created' | 'replayed'; executionId: string; requestId: string; taskId: string; completedAt: string;
};
export interface SchoolTaskExecutionStore {
  execute(actor: SchoolTaskExecutor, command: SchoolTaskExecutionCommand): Promise<SchoolTaskExecutionReceipt>;
}
export function parseSchoolTaskExecutionCommand(value: unknown): SchoolTaskExecutionCommand {
  const input = exactFields(value, ['requestId', 'intentHash']);
  if (typeof input.intentHash !== 'string' || !/^[a-f0-9]{64}$/.test(input.intentHash)) throw new ApprovalError('invalid_input');
  return { requestId: approvalId(input.requestId), intentHash: input.intentHash };
}

/** Facts loaded under the owner lock. Time comparisons are performed precisely in PostgreSQL. */
export type SchoolTaskExecutionFacts = {
  ownerMatches: boolean; sourceMatches: boolean; grantMatches: boolean; currentRevision: boolean;
  purpose: string; draftCapability: string; effectCapability: string; approvalRequired: boolean; maxEffects: number;
  operation: string; operationVersion: number; destination: string; audience: string; initiatedBy: string;
  readable: boolean; draftAllowed: boolean; createAllowed: boolean; sourceRevoked: boolean; grantRevoked: boolean;
  decision: string | null; withdrawn: boolean; cancelled: boolean; deadlinesValid: boolean;
};
export function schoolTaskExecutionAllowed(f: SchoolTaskExecutionFacts): boolean {
  return f.ownerMatches === true && f.sourceMatches === true && f.grantMatches === true && f.currentRevision === true &&
    f.purpose === 'create_private_school_task' && f.draftCapability === 'tasks.draft' && f.effectCapability === 'tasks.create' &&
    f.approvalRequired === true && f.maxEffects === 1 && f.operation === 'tasks.create' && f.operationVersion === 1 &&
    f.destination === 'local.tasks' && f.audience === 'owner' && f.initiatedBy === 'assistant' &&
    f.readable === true && f.draftAllowed === true && f.createAllowed === true &&
    f.sourceRevoked === false && f.grantRevoked === false && f.decision === 'approved' &&
    f.withdrawn === false && f.cancelled === false && f.deadlinesValid === true;
}
