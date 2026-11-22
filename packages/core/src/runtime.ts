/** Shared lifecycle only. Scenario authority and evidence belong to adapters. */
export type RunState = 'queued' | 'running' | 'waiting' | 'paused' | 'succeeded' | 'failed' | 'cancelled';
export type RunReason = 'accepted' | 'claimed' | 'prepared' | 'approval' | 'approved' | 'completed' |
  'retry' | 'abandoned' | 'authority' | 'conflict' | 'budget' | 'deadline' | 'unsupported' |
  'pause' | 'resume' | 'cancel' | 'renewed' | 'restored';
export type RuntimeClaim = Readonly<{ runId: string; instanceId: string; generation: number; token: string }>;
export type RuntimeLimits = Readonly<{
  maxSteps: number; maxAttemptsPerStep: number; attemptMs: number; reservedMs: number;
  leaseMs: number; maxModelCalls: number; inputBytes: number; outputBytes: number;
}>;
export type RuntimeRun = Readonly<{
  id: string; ownerId: string; scenarioKey: string; scenarioVersion: number; purpose: string;
  state: RunState; stateVersion: number; stepKey: string; waitReason: string | null;
  deadlineAt: string; attemptDeadlineAt: string | null; generation: number;
}>;
export type StepResult =
  | { kind: 'next'; stepKey: string }
  | { kind: 'wait'; reason: 'approval' | 'timer' }
  | { kind: 'complete' }
  | { kind: 'stop'; reason: 'authority' | 'conflict' | 'budget' | 'deadline' | 'unsupported' };
/** The handler commits domain evidence and the checkpoint in the same transaction.
 * A returned `complete` is informational, never permission for a generic success write. */
export interface RunHandler {
  readonly scenarioKey: string;
  readonly scenarioVersion: number;
  checkpoint(claim: RuntimeClaim): Promise<RuntimeRun>;
  step(claim: RuntimeClaim, signal: AbortSignal): Promise<StepResult>;
}
export interface RuntimeStore {
  claim(instanceId: string, runId?: string): Promise<{ claim: RuntimeClaim; run: RuntimeRun } | null>;
  renew(claim: RuntimeClaim): Promise<void>;
  recover(): Promise<void>;
  retry(claim: RuntimeClaim): Promise<void>;
  stop(claim: RuntimeClaim, reason: 'authority' | 'conflict' | 'budget' | 'deadline'): Promise<void>;
  unsupported(claim: RuntimeClaim): Promise<void>;
}

export function terminalRun(state: RunState): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled';
}
/** Also enforced by PostgreSQL. Self transitions are only renew/poll, not new work. */
export function runtimeTransition(from: RunState, to: RunState, reason: RunReason): boolean {
  if (terminalRun(from)) return false;
  if (reason === 'pause' || reason === 'unsupported') return to === 'paused' && from !== 'paused';
  if (reason === 'cancel') return to === 'cancelled';
  if (reason === 'resume') return from === 'paused' && (to === 'queued' || to === 'waiting');
  if (['authority', 'conflict', 'budget', 'deadline'].includes(reason)) return to === 'failed';
  if (reason === 'claimed') return from === 'queued' && to === 'running';
  if (reason === 'renewed') return from === 'running' && to === 'running';
  if (reason === 'prepared') return from === 'running' && to === 'waiting';
  if (reason === 'approval') return from === 'waiting' && to === 'waiting';
  if (reason === 'approved') return from === 'waiting' && to === 'queued';
  if (reason === 'completed') return from === 'running' && to === 'succeeded';
  return ['retry', 'abandoned', 'restored'].includes(reason) && from === 'running' && to === 'queued';
}

export function validRuntimeLimits(limits: RuntimeLimits): boolean {
  return Object.values(limits).every(n => Number.isSafeInteger(n) && n > 0) &&
    limits.attemptMs <= limits.reservedMs;
}
