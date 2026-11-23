import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { terminalRun, type RuntimeClaim, type RuntimeStore } from '@logos/core';
import { claimHash, parseRuntimeClaim, requireRuntimePrincipal } from './postgres-runtime-identity';
import { fence, finishRuntime, lockRuntime, runtimeTransaction, runView, type RunRow } from './postgres-runtime-transaction';

/** Queue mechanics have no scenario imports, source IDs or authority decisions. */
export function postgresRuntime(pool: Pool, principal: string): RuntimeStore {
  return {
    async claim(instanceId,runId) {
      await requireRuntimePrincipal(pool,principal);
      const candidates = (await pool.query<{id:string}>(`SELECT id FROM "runtimeRun" WHERE state='queued'
        AND "availableAt"<=clock_timestamp() AND ($1::uuid IS NULL OR id=$1) ORDER BY "availableAt",id LIMIT 50`,[runId??null])).rows;
      for (const candidate of candidates) {
        const result = await runtimeTransaction(pool,async client => {
          await requireRuntimePrincipal(client,principal);
          const locked = await lockRuntime(client,candidate.id,true);
          if (!locked || locked.run.state!=='queued') return null;
          const r = locked.run;
          if (!locked.active) { await finishRuntime(client,r,'failed','authority'); return null; }
          const time = (await client.query<{valid:boolean; ready:boolean}>(`SELECT $1::timestamptz>clock_timestamp() AS valid,
            "availableAt"<=clock_timestamp() AS ready FROM "runtimeRun" WHERE id=$2`,[r.deadlineAt,r.id])).rows[0];
          if (!time.valid) { await finishRuntime(client,r,'failed','deadline'); return null; }
          if (!time.ready) return null;
          if ((await client.query(`SELECT 1 FROM "runtimeSlot" WHERE id=1 AND "runId" IS NOT NULL AND "leaseUntil">clock_timestamp()`)).rowCount) return null;
          const attemptNumber = (await client.query<{n:number}>('SELECT count(*)::int+1 AS n FROM "runtimeAttempt" WHERE "runId"=$1 AND "stepKey"=$2',[r.id,r.stepKey])).rows[0].n;
          const daily = (await client.query<{n:number}>(`SELECT COALESCE(sum("modelCalls"),0)::int AS n FROM "runtimeAttempt"
            WHERE "ownerId"=$1 AND "startedAt">=date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,[r.ownerId])).rows[0].n;
          if (attemptNumber>r.maxAttemptsPerStep || r.reservedMs+r.attemptMs>r.maxReservedMs ||
              r.modelCalls+r.modelCallsPerAttempt>r.maxModelCalls || daily+r.modelCallsPerAttempt>r.maxDailyModelCalls ||
              r.inputBytes+r.inputBytesPerAttempt>r.maxInputBytes || r.outputBytes+r.outputBytesPerAttempt>r.maxOutputBytes) {
            await finishRuntime(client,r,'failed','budget'); return null;
          }
          const token = randomBytes(32).toString('hex');
          const generation = r.generation+1;
          await client.query(`INSERT INTO "runtimeAttempt"(id,"runId","ownerId","stepKey","attemptNumber",generation,"reservedMs","modelCalls","inputBytes","outputBytes")
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[randomUUID(),r.id,r.ownerId,r.stepKey,attemptNumber,generation,r.attemptMs,r.modelCallsPerAttempt,r.inputBytesPerAttempt,r.outputBytesPerAttempt]);
          const updated = (await client.query<RunRow>(`UPDATE "runtimeRun" SET state='running',"lastReason"='claimed',"stateVersion"="stateVersion"+1,
            generation=$2,"instanceId"=$3,"claimHash"=$4,"leaseUntil"=LEAST("deadlineAt",clock_timestamp()+LEAST("leaseMs","attemptMs")*interval '1 millisecond'),
            "attemptDeadlineAt"=LEAST("deadlineAt",clock_timestamp()+"attemptMs"*interval '1 millisecond'),
            "reservedMs"="reservedMs"+"attemptMs","modelCalls"="modelCalls"+"modelCallsPerAttempt",
            "inputBytes"="inputBytes"+"inputBytesPerAttempt","outputBytes"="outputBytes"+"outputBytesPerAttempt"
            WHERE id=$1 RETURNING *`,[r.id,generation,instanceId,claimHash(token)])).rows[0];
          // Taking an expired slot never updates its old owner's run. Recovery does that separately.
          await client.query('UPDATE "runtimeSlot" SET "runId"=$1,generation=$2,"leaseUntil"=$3 WHERE id=1',[r.id,generation,updated.leaseUntil]);
          return {claim:{runId:r.id,instanceId,generation,token},run:runView(updated)};
        });
        if (result) return result;
      }
      return null;
    },
    async renew(input) {
      const claim = parseRuntimeClaim(input);
      await runtimeTransaction(pool,async client => {
        const r = await fence(client,principal,claim);
        const renewed = (await client.query<RunRow>(`UPDATE "runtimeRun" SET "leaseUntil"=LEAST("deadlineAt","attemptDeadlineAt",clock_timestamp()+"leaseMs"*interval '1 millisecond'),
          "lastReason"='renewed',"stateVersion"="stateVersion"+1 WHERE id=$1 RETURNING *`,[r.id])).rows[0];
        await client.query('UPDATE "runtimeSlot" SET "leaseUntil"=$1 WHERE id=1',[renewed.leaseUntil]);
      });
    },
    async recover() {
      await requireRuntimePrincipal(pool,principal);
      const candidates = (await pool.query<{id:string}>(`SELECT id FROM "runtimeRun" WHERE state NOT IN ('succeeded','failed','cancelled')
        AND ("deadlineAt"<=clock_timestamp() OR state='running' OR EXISTS (SELECT 1 FROM "user" u WHERE u.id="ownerId" AND (u.role<>'admin' OR u.banned IS TRUE))) LIMIT 100`)).rows;
      for (const {id} of candidates) await runtimeTransaction(pool,async client => {
        await requireRuntimePrincipal(client,principal);
        const locked = await lockRuntime(client,id,true);
        if (!locked || terminalRun(locked.run.state)) return;
        const r = locked.run;
        if (!locked.active) { await finishRuntime(client,r,'failed','authority',{invalidate:true}); return; }
        const current = (await client.query<{expired:boolean; lost:boolean}>(`SELECT $1::timestamptz<=clock_timestamp() AS expired,
          ($2::timestamptz<=clock_timestamp() OR $3::timestamptz<=clock_timestamp() OR NOT EXISTS
          (SELECT 1 FROM "runtimeSlot" WHERE "runId"=$4 AND generation=$5)) AS lost`,[r.deadlineAt,r.leaseUntil,r.attemptDeadlineAt,r.id,r.generation])).rows[0];
        if (current.expired) await finishRuntime(client,r,'failed','deadline',{invalidate:true,outcome:'abandoned'});
        else if (r.state==='running' && current.lost) await finishRuntime(client,r,'queued','abandoned',{invalidate:true,outcome:'abandoned',delayMs:1000});
      });
    },
    async retry(input: RuntimeClaim) {
      const claim = parseRuntimeClaim(input);
      await runtimeTransaction(pool,async client => {
        const r = await fence(client,principal,claim);
        const n = (await client.query<{n:number}>('SELECT count(*)::int AS n FROM "runtimeAttempt" WHERE "runId"=$1 AND "stepKey"=$2',[r.id,r.stepKey])).rows[0].n;
        await finishRuntime(client,r,n>=r.maxAttemptsPerStep?'failed':'queued',n>=r.maxAttemptsPerStep?'budget':'retry',
          {outcome:'retry',delayMs:n===1?1000:5000});
      });
    },
    async stop(input,reason) {
      const claim=parseRuntimeClaim(input);
      await runtimeTransaction(pool,async client=> {
        const r=await fence(client,principal,claim);
        await finishRuntime(client,r,'failed',reason);
      });
    },
    async unsupported(input) {
      const claim = parseRuntimeClaim(input);
      await runtimeTransaction(pool,async client => {
        const r = await fence(client,principal,claim);
        await finishRuntime(client,r,'paused','unsupported',{invalidate:true});
      });
    },
  };
}

/** Offline restore procedure only; no running old processes. Uses explicit
 * maintenance identity, keeps attempts/history, and invalidates every old proof. */
export async function invalidateRestoredClaims(pool:Pool) {
  const kind=(await pool.query('SELECT logos_runtime_principal() AS kind')).rows[0].kind;
  if(!['maintenance','fixture'].includes(kind))throw new Error('restore_principal_required');
  const rows=(await pool.query<{id:string}>(`SELECT id FROM "runtimeRun" WHERE state='running'`)).rows;
  for(const {id} of rows)await runtimeTransaction(pool,async client=> {
    const locked=await lockRuntime(client,id);
    if(locked?.run.state==='running')await finishRuntime(client,locked.run,'queued','restored',{invalidate:true,outcome:'abandoned'});
  });
}
