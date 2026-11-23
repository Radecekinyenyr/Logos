import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { ApprovalError, approvalId, terminalRun, type RuntimeClaim, type SchoolTaskExecutor } from '@logos/core';
import { createSchoolTaskPreparation } from '../application/school-task-preparation';
import { persistSchoolTaskDraft, postgresSchoolTaskPreparation } from './postgres-approvals';
import { parseRuntimeClaim, requireRuntimePrincipal } from './postgres-runtime-identity';
import { fence, fenceTime, finishRuntime, lockRuntime, runtimeTransaction, runView } from './postgres-runtime-transaction';

type Binding = {runId:string; ownerId:string; sourceId:string; grantId:string; preparationId:string; requestId:string|null; intentHash:string|null; executionId:string|null};
export function postgresSchoolTaskRun(pool: Pool, principal: string) {
  const sourceStore=postgresSchoolTaskPreparation(pool);
  return {
    /** Internal authenticated ingress only. Stable source identity determines deduplication. */
    async enqueue(ownerId: string, sourceId: string, grantId: string) {
      grantId=approvalId(grantId);
      return runtimeTransaction(pool,async client => {
        await requireRuntimePrincipal(client,principal);
        if ((await client.query('SELECT logos_lock_owner($1,false) AS status',[ownerId])).rows[0].status!=='active') throw new ApprovalError('forbidden');
        const existing=(await client.query('SELECT "runId","grantId" FROM "schoolTaskRunBinding" WHERE "ownerId"=$1 AND "sourceId"=$2',[ownerId,sourceId])).rows[0];
        if (existing) {
          if(existing.grantId!==grantId)throw new ApprovalError('conflict');
          return {outcome:'duplicate' as const,runId:existing.runId as string};
        }
        const effect=(await client.query('SELECT id FROM "schoolTaskExecution" WHERE "ownerId"=$1 AND "sourceId"=$2',[ownerId,sourceId])).rows[0];
        if (effect) return {outcome:'already_executed' as const,executionId:effect.id as string};
        const authority=(await client.query<{expiresAt:Date; bytes:number}>(`SELECT g."expiresAt",octet_length(s.body) AS bytes FROM "schoolTaskGrant" g
          JOIN "schoolTaskSource" s ON s.id=g."sourceId" AND s."ownerId"=g."ownerId"
          WHERE g.id=$1 AND g."ownerId"=$2 AND s.id=$3 AND g."revokedAt" IS NULL AND g."expiresAt">clock_timestamp()
          AND s."revokedAt" IS NULL AND s.readable AND s."draftAllowed" AND s."createAllowed"`,[grantId,ownerId,sourceId])).rows[0];
        if (!authority) throw new ApprovalError('authority_expired');
        if (authority.bytes>40*1024) throw new ApprovalError('invalid_input');
        const counts=(await client.query<{daily:number;open:number}>(`SELECT count(*) FILTER(WHERE "acceptedAt">=date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')::int AS daily,
          count(*) FILTER(WHERE state NOT IN ('succeeded','failed','cancelled'))::int AS open FROM "runtimeRun" WHERE "ownerId"=$1`,[ownerId])).rows[0];
        if (counts.daily>=100 || counts.open>=20) throw new ApprovalError('conflict');
        const runId=randomUUID();
        await client.query(`INSERT INTO "runtimeRun"(id,"ownerId","scenarioKey","scenarioVersion",purpose,"eventNamespace","eventKey","stepKey","deadlineAt",
          "maxSteps","maxAttemptsPerStep","attemptMs","maxReservedMs","leaseMs","maxModelCalls","maxDailyModelCalls","maxInputBytes","maxOutputBytes",
          "modelCallsPerAttempt","inputBytesPerAttempt","outputBytesPerAttempt")
          VALUES ($1,$2,'school_task_v1',1,'create_private_school_task','synthetic_school_source',$3,'prepare',LEAST($4,clock_timestamp()+interval '1 hour'),
          3,3,5000,30000,30000,3,30,122880,3072,1,$5,1024)`,[runId,ownerId,sourceId,authority.expiresAt,authority.bytes]);
        await client.query('INSERT INTO "schoolTaskRunBinding"("runId","ownerId","sourceId","grantId","preparationId") VALUES ($1,$2,$3,$4,$5)',[runId,ownerId,sourceId,grantId,randomUUID()]);
        return {outcome:'accepted' as const,runId};
      });
    },
    async checkpoint(input: RuntimeClaim) {
      const claim=parseRuntimeClaim(input);
      return runtimeTransaction(pool,async client=>runView(await fence(client,principal,claim)));
    },
    async authenticateInvocation(input: unknown): Promise<SchoolTaskExecutor|null> {
      try {
        const claim=parseRuntimeClaim(input);
        return await runtimeTransaction(pool,async client=> {
          const r=await fence(client,principal,claim,'execute');
          const b=(await client.query<Binding>('SELECT * FROM "schoolTaskRunBinding" WHERE "runId"=$1',[r.id])).rows[0];
          if (!b?.requestId) return null;
          return {executorId:principal,ownerId:r.ownerId,grantId:b.grantId,requestId:b.requestId,purpose:'create_private_school_task',runtime:claim};
        });
      } catch (error) { if (error instanceof ApprovalError) return null; throw error; }
    },
    async command(claim: RuntimeClaim) {
      return runtimeTransaction(pool,async client=> {
        const r=await fence(client,principal,parseRuntimeClaim(claim),'execute');
        const b=(await client.query<Binding>('SELECT * FROM "schoolTaskRunBinding" WHERE "runId"=$1',[r.id])).rows[0];
        if (!b.requestId || !b.intentHash) throw new ApprovalError('conflict');
        return {requestId:b.requestId,intentHash:b.intentHash};
      });
    },
    async prepare(input: RuntimeClaim, model: (body:string,signal:AbortSignal)=>Promise<unknown>, signal:AbortSignal) {
      const claim=parseRuntimeClaim(input);
      const binding=await runtimeTransaction(pool,async client=> {
        const r=await fence(client,principal,claim,'prepare');
        return (await client.query<Binding>('SELECT * FROM "schoolTaskRunBinding" WHERE "runId"=$1',[r.id])).rows[0];
      });
      const prepare=createSchoolTaskPreparation({
        async readContext(ownerId,grantId,intentId) {
          await runtimeTransaction(pool,async client=>{await fence(client,principal,claim,'prepare');});
          return sourceStore.readContext(ownerId,grantId,intentId);
        },
        async persist(draft) {
          signal.throwIfAborted();
          return runtimeTransaction(pool,async client=> {
            const r=await fence(client,principal,claim,'prepare');
            const requestId=await persistSchoolTaskDraft(client,draft);
            await client.query(`UPDATE "schoolTaskRunBinding" SET "requestId"=$2,"intentHash"=(SELECT "intentHash" FROM "schoolTaskIntent" WHERE id=$2)
              WHERE "runId"=$1`,[r.id,requestId]);
            await finishRuntime(client,r,'waiting','prepared',{stepKey:'execute',waitReason:'approval',delayMs:5000});
            await client.query('SET CONSTRAINTS ALL IMMEDIATE');
            const authority=(await client.query(`SELECT 1 FROM "schoolTaskGrant" g JOIN "schoolTaskRequest" q ON q.id=$2
              WHERE g.id=$1 AND g."expiresAt">clock_timestamp() AND q."expiresAt">clock_timestamp()`,[binding.grantId,requestId])).rowCount;
            if (!authority || !await fenceTime(client,r)) throw new ApprovalError('authority_expired');
            return requestId;
          });
        },
      });
      return prepare.prepare(binding.ownerId,binding.grantId,(_binding,body)=>model(body,signal),binding.preparationId);
    },
    async poll() {
      await requireRuntimePrincipal(pool,principal);
      const rows=(await pool.query<{id:string}>(`SELECT id FROM "runtimeRun" WHERE "scenarioKey"='school_task_v1' AND "scenarioVersion"=1
        AND state='waiting' AND "availableAt"<=clock_timestamp() ORDER BY "availableAt" LIMIT 100`)).rows;
      for (const {id} of rows) await runtimeTransaction(pool,async client=> {
        await requireRuntimePrincipal(client,principal);
        const locked=await lockRuntime(client,id,true);
        if (!locked || locked.run.state!=='waiting') return;
        const r=locked.run;
        if (!locked.active) {await finishRuntime(client,r,'failed','authority'); return;}
        const b=(await client.query<{valid:boolean; decision:string|null}>(`SELECT q.decision,
          g."revokedAt" IS NULL AND g."expiresAt">clock_timestamp() AND s."revokedAt" IS NULL AND s.readable AND s."draftAllowed" AND s."createAllowed"
          AND q."withdrawnAt" IS NULL AND q."cancelledAt" IS NULL AND q."expiresAt">clock_timestamp() AND q.decision IS DISTINCT FROM 'rejected'
          AND NOT EXISTS (SELECT 1 FROM "schoolTaskIntent" newer WHERE newer."proposalId"=i."proposalId" AND newer.revision>i.revision)
          AND r."deadlineAt">clock_timestamp() AS valid
          FROM "schoolTaskRunBinding" b JOIN "runtimeRun" r ON r.id=b."runId" JOIN "schoolTaskRequest" q ON q.id=b."requestId"
          JOIN "schoolTaskIntent" i ON i.id=q.id JOIN "schoolTaskGrant" g ON g.id=b."grantId" JOIN "schoolTaskSource" s ON s.id=b."sourceId" WHERE b."runId"=$1`,[id])).rows[0];
        if (!b?.valid) await finishRuntime(client,r,'failed','authority');
        else if (b.decision==='approved') await finishRuntime(client,r,'queued','approved',{advanceStep:true});
        else await finishRuntime(client,r,'waiting','approval',{waitReason:'approval',delayMs:5000});
      });
    },
    async stop(claim: RuntimeClaim, reason:'authority'|'conflict') {
      await runtimeTransaction(pool,async client=> {
        const r=await fence(client,principal,parseRuntimeClaim(claim));
        await finishRuntime(client,r,'failed',reason);
      });
    },
    /** Receipt after restart does not resurrect an expired lease or spend budget. */
    async receipt(runId:string) {
      return runtimeTransaction(pool,async client=> {
        await requireRuntimePrincipal(client,principal);
        const locked=await lockRuntime(client,runId);
        if (!locked?.active) throw new ApprovalError('forbidden');
        if (!terminalRun(locked.run.state) || locked.run.state!=='succeeded') return null;
        const result=(await client.query<{executionId:string;requestId:string;taskId:string;completedAt:Date}>(`SELECT e.id AS "executionId",e."requestId",e."taskId",e."completedAt"
          FROM "schoolTaskRunBinding" b JOIN "schoolTaskExecution" e ON e.id=b."executionId" AND e."runId"=b."runId" AND e."ownerId"=b."ownerId" AND e."requestId"=b."requestId"
          WHERE b."runId"=$1`,[runId])).rows[0];
        if (!result) throw new ApprovalError('conflict');
        return {...result,completedAt:result.completedAt.toISOString(),outcome:'replayed' as const};
      });
    },
  };
}
