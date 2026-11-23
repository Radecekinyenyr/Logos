import { createRuntimeDatabase } from './runtime-database';
import { postgresSchoolTaskPreparation, postgresApprovalStore } from '../../src/adapters/postgres-approvals';
import { postgresRuntimeControls } from '../../src/adapters/postgres-runtime-controls';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { ApprovalError, parseSchoolTaskExecutionCommand, type RuntimeClaim, type SchoolTaskExecutor, type SchoolTaskExecutionStore } from '@logos/core';
import { postgresRuntime } from '../../src/adapters/postgres-runtime';
import { postgresSchoolTaskRun } from '../../src/adapters/postgres-school-task-run';
import { createSchoolTaskExecution } from '../../src/application/school-task-execution';
import { runtimeTransaction } from '../../src/adapters/postgres-runtime-transaction';

export type RuntimeTestDB={pool:Pool;worker:Pool;workerLogin:string};
/** A synthetic producer can attach existing PR 1B requests to test the effect
 * boundary independently of the model. It creates real bindings, reservations and
 * claims; all new effects use the genuine limited LOGIN and production verifier. */
export async function attachRequest(db:RuntimeTestDB,requestId:string,deadlineMs=3600000):Promise<string> {
  return runtimeTransaction(db.worker,async client=> {
    const i=(await client.query('SELECT * FROM "schoolTaskIntent" WHERE id=$1',[requestId])).rows[0];
    const existing=(await client.query('SELECT "runId" FROM "schoolTaskRunBinding" WHERE "requestId"=$1',[requestId])).rows[0];
    if(existing)return existing.runId;
    await client.query('SELECT logos_lock_owner($1,false)',[i.ownerId]);
    const runId=randomUUID();
    await client.query(`INSERT INTO "runtimeRun"(id,"ownerId","scenarioKey","scenarioVersion",purpose,"eventNamespace","eventKey","stepKey","deadlineAt",
      "maxSteps","maxAttemptsPerStep","attemptMs","maxReservedMs","leaseMs","maxModelCalls","maxDailyModelCalls","maxInputBytes","maxOutputBytes",
      "modelCallsPerAttempt","inputBytesPerAttempt","outputBytesPerAttempt") VALUES ($1,$2,'school_task_v1',1,'create_private_school_task','synthetic_school_source',$3,
      'execute',clock_timestamp()+$4*interval '1 millisecond',3,3,5000,30000,30000,3,30,122880,3072,0,0,0)`,[runId,i.ownerId,i.sourceId,deadlineMs]);
    await client.query(`INSERT INTO "schoolTaskRunBinding"("runId","ownerId","sourceId","grantId","preparationId","requestId","intentHash") VALUES ($1,$2,$3,$4,$5,$6,$7)`,[runId,i.ownerId,i.sourceId,i.grantId,randomUUID(),requestId,i.intentHash]);
    return runId;
  });
}
export function authenticatedExecutor(store:SchoolTaskExecutionStore,actor:SchoolTaskExecutor & {runId?:string},db:RuntimeTestDB) {
  const runs=postgresSchoolTaskRun(db.worker,db.workerLogin);
  const queue=postgresRuntime(db.worker,db.workerLogin);
  const service=createSchoolTaskExecution({store,authenticateInvocation:runs.authenticateInvocation});
  let claiming:Promise<RuntimeClaim>|undefined;
  const handle=Object.freeze({});
  async function claim() {
    if(actor.runtime)return actor.runtime;
    if(!claiming)claiming=(async()=> {
      const runId=actor.runId??await attachRequest(db,actor.requestId);
      for(let i=0;i<100;i++){
        const work=await queue.claim(randomUUID(),runId);
        if(work){actor.runtime=work.claim;return work.claim;}
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      throw new ApprovalError('forbidden');
    })();
    return claiming;
  }
  return {handle,claim,service:{async execute(input:unknown,command:unknown) {
    if(input!==handle)throw new ApprovalError('forbidden');
    const cmd=parseSchoolTaskExecutionCommand(command);
    const record=(await db.worker.query(`SELECT i."ownerId",i."grantId",i."intentHash",b."runId" FROM "schoolTaskIntent" i LEFT JOIN "schoolTaskRunBinding" b ON b."requestId"=i.id WHERE i.id=$1`,[cmd.requestId])).rows[0];
    if(!record || record.ownerId!==actor.ownerId || record.grantId!==actor.grantId || cmd.requestId!==actor.requestId)throw new ApprovalError('forbidden');
    if(record.intentHash!==cmd.intentHash)throw new ApprovalError('conflict');
    if(record.runId) {const receipt=await runs.receipt(record.runId); if(receipt)return receipt;}
    try {return await service.execute(await claim(),cmd);}
    catch(error) {
      if(error instanceof ApprovalError && error.code==='forbidden') {
        const c=await claim(); const receipt=await runs.receipt(c.runId);if(receipt)return receipt;
      }
      throw error;
    }
  }}};
}

export async function runtimeFixture(db:RuntimeTestDB) {
  const ownerId=randomUUID(),sessionId=randomUUID();
  await db.pool.query(`INSERT INTO "user"(id,name,email,"emailVerified",role) VALUES ($1,'Synthetic',$2,false,'admin')`,[ownerId,ownerId+'@example.invalid']);
  await db.pool.query(`INSERT INTO "session"(id,token,"userId","expiresAt","updatedAt") VALUES ($1,$2,$3,clock_timestamp()+interval '1 day',clock_timestamp())`,[sessionId,randomUUID(),ownerId]);
  return {ownerId,sessionId};
}

export async function seedRuntime(db:Awaited<ReturnType<typeof createRuntimeDatabase>>) {
  const actor=await runtimeFixture(db);
  const source=postgresSchoolTaskPreparation(db.pool),approvals=postgresApprovalStore(db.web);
  const sourceId=await source.registerSource(actor.ownerId,{ref:randomUUID(),version:'1',body:JSON.stringify({fixture:'school_task_v1',title:'Syntetická povinnost',dueDate:'2026-12-01'}),readable:true,draftAllowed:true,createAllowed:true});
  const grantId=await approvals.grant(actor,{sourceId,idempotencyKey:randomUUID()});
  const runs=postgresSchoolTaskRun(db.worker,db.workerLogin),queue=postgresRuntime(db.worker,db.workerLogin),controls=postgresRuntimeControls(db.web);
  const accepted=await runs.enqueue(actor.ownerId,sourceId,grantId);
  if(!accepted.runId)throw new Error('expected run');
  return {...actor,actor,sourceId,grantId,runId:accepted.runId,runs,queue,controls,approvals};
}
