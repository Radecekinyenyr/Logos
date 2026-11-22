import type { Pool, PoolClient } from 'pg';
import { ApprovalError, type RuntimeClaim, type RuntimeRun, type RunReason, type RunState } from '@logos/core';
import { matchesClaim, requireRuntimePrincipal } from './postgres-runtime-identity';

export type RunRow = Omit<RuntimeRun, 'deadlineAt' | 'attemptDeadlineAt'> & {
  deadlineAt: Date; attemptDeadlineAt: Date | null; leaseUntil: Date | null;
  instanceId: string | null; claimHash: string | null; stepNumber: number;
  maxSteps: number; maxAttemptsPerStep: number; attemptMs: number; maxReservedMs: number;
  leaseMs: number; maxModelCalls: number; maxDailyModelCalls: number; maxInputBytes: number; maxOutputBytes: number;
  reservedMs: number; modelCalls: number; inputBytes: number; outputBytes: number;
  modelCallsPerAttempt: number; inputBytesPerAttempt: number; outputBytesPerAttempt: number;
};
export const runView = (r: RunRow): RuntimeRun => ({ id:r.id, ownerId:r.ownerId, scenarioKey:r.scenarioKey,
  scenarioVersion:r.scenarioVersion, purpose:r.purpose, state:r.state, stateVersion:r.stateVersion,
  stepKey:r.stepKey, waitReason:r.waitReason, deadlineAt:r.deadlineAt.toISOString(),
  attemptDeadlineAt:r.attemptDeadlineAt?.toISOString() ?? null, generation:r.generation });

export async function runtimeTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query("SET LOCAL statement_timeout='4s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout='5s'");
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK').catch(() => undefined); throw error; }
  finally { client.release(); }
}
export async function lockRuntime(client: PoolClient, id: string, skipBusy = false): Promise<{ run: RunRow; active: boolean } | null> {
  const candidate = (await client.query<{ ownerId: string }>('SELECT "ownerId" FROM "runtimeRun" WHERE id=$1',[id])).rows[0];
  if (!candidate) return null;
  const owner = (await client.query<{ status: string | null }>('SELECT logos_lock_owner($1,$2) AS status',[candidate.ownerId,skipBusy])).rows[0].status;
  if (!owner) return null;
  await client.query('SELECT id FROM "runtimeSlot" WHERE id=1 FOR UPDATE');
  const run = (await client.query<RunRow>('SELECT * FROM "runtimeRun" WHERE id=$1 FOR UPDATE',[id])).rows[0];
  return { run, active:owner==='active' };
}
export async function fence(client: PoolClient, expectedLogin: string, claim: RuntimeClaim, stepKey?: string): Promise<RunRow> {
  await requireRuntimePrincipal(client,expectedLogin);
  const locked = await lockRuntime(client,claim.runId);
  const r = locked?.run;
  if (!locked?.active || !r || r.state!=='running' || r.instanceId!==claim.instanceId || r.generation!==claim.generation ||
      !matchesClaim(claim.token,r.claimHash) || (stepKey && r.stepKey!==stepKey)) throw new ApprovalError('forbidden');
  const valid = (await client.query<{ valid:boolean }>(`SELECT EXISTS (SELECT 1 FROM "runtimeSlot" WHERE id=1 AND "runId"=$1 AND generation=$2
    AND "leaseUntil">clock_timestamp()) AND $3::timestamptz>clock_timestamp() AND $4::timestamptz>clock_timestamp()
    AND $5::timestamptz>clock_timestamp() AS valid`,[r.id,r.generation,r.leaseUntil,r.attemptDeadlineAt,r.deadlineAt])).rows[0].valid;
  if (!valid) throw new ApprovalError('authority_expired');
  return r;
}
/** Used after releasing the slot inside the same locked transaction. */
export async function fenceTime(client: PoolClient, r: RunRow): Promise<boolean> {
  return (await client.query<{valid:boolean}>(`SELECT $1::timestamptz>clock_timestamp() AND $2::timestamptz>clock_timestamp()
    AND $3::timestamptz>clock_timestamp() AS valid`,[r.leaseUntil,r.attemptDeadlineAt,r.deadlineAt])).rows[0].valid;
}
export async function finishRuntime(client: PoolClient, r: RunRow, state: RunState, reason: RunReason,
  options: { stepKey?: string; waitReason?: string; delayMs?: number; invalidate?: boolean; advanceStep?: boolean; outcome?: 'completed'|'retry'|'abandoned'|'stopped' } = {}) {
  await client.query(`UPDATE "runtimeAttempt" SET outcome=$3,"finishedAt"=clock_timestamp()
    WHERE "runId"=$1 AND generation=$2 AND outcome IS NULL`,[r.id,r.generation,options.outcome ?? (state==='succeeded'||state==='waiting'?'completed':'stopped')]);
  await client.query(`UPDATE "runtimeSlot" SET "runId"=NULL,generation=NULL,"leaseUntil"=NULL WHERE id=1 AND "runId"=$1 AND generation=$2`,[r.id,r.generation]);
  await client.query(`UPDATE "runtimeRun" SET state=$2,"lastReason"=$3,"stateVersion"="stateVersion"+1,
    generation=generation+$4,"leaseUntil"=NULL,"attemptDeadlineAt"=NULL,"instanceId"=NULL,"claimHash"=NULL,
    "waitReason"=$5,"availableAt"=clock_timestamp()+$6*interval '1 millisecond',
    "stepKey"=COALESCE($7,"stepKey"),"stepNumber"="stepNumber"+CASE WHEN $8::boolean OR ($7::text IS NOT NULL AND $7<>"stepKey") THEN 1 ELSE 0 END,
    "modelCallsPerAttempt"=CASE WHEN $7::text IS NULL THEN "modelCallsPerAttempt" ELSE 0 END,
    "inputBytesPerAttempt"=CASE WHEN $7::text IS NULL THEN "inputBytesPerAttempt" ELSE 0 END,
    "outputBytesPerAttempt"=CASE WHEN $7::text IS NULL THEN "outputBytesPerAttempt" ELSE 0 END WHERE id=$1`,
  [r.id,state,reason,options.invalidate?1:0,options.waitReason??null,options.delayMs??0,options.stepKey??null,options.advanceStep??false]);
}
