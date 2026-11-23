import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createRuntimeDatabase } from './helpers/runtime-database';
import { seedRuntime } from './helpers/runtime-fixtures';
import { postgresSchoolTaskPreparation } from '../src/adapters/postgres-approvals';
import { createSchoolTaskPreparation } from '../src/application/school-task-preparation';
import { runtimeTransaction } from '../src/adapters/postgres-runtime-transaction';

const denied=(error:unknown)=>(error as {code?:string}).code==='42501';
test('worker cannot cancel an unrelated pending request without supersession',async()=> {
 const db=await createRuntimeDatabase();
 try {
  const f=await seedRuntime(db);
  const id=await createSchoolTaskPreparation(postgresSchoolTaskPreparation(db.pool)).prepare(f.ownerId,f.grantId,async()=>({title:'Synthetic prior request'}));
  await assert.rejects(db.worker.query('UPDATE "schoolTaskRequest" SET "cancelledAt"=clock_timestamp() WHERE id=$1',[id]),denied);
  assert.equal((await db.pool.query('SELECT "cancelledAt" FROM "schoolTaskRequest" WHERE id=$1',[id])).rows[0].cancelledAt,null);
 }finally{await db.close();}
});
test('worker cannot commit proposal, intent and pending request without runtime checkpoint and audit',async()=> {
 const db=await createRuntimeDatabase();
 try {
  const f=await seedRuntime(db),proposal=randomUUID(),request=randomUUID();
  await assert.rejects(runtimeTransaction(db.worker,async c=> {
   await c.query('INSERT INTO "schoolTaskProposal"(id,"ownerId","sourceId") VALUES ($1,$2,$3)',[proposal,f.ownerId,f.sourceId]);
   await c.query(`INSERT INTO "schoolTaskIntent"(id,"ownerId","sourceId","proposalId","grantId",revision,title,"intentHash") VALUES ($1,$2,$3,$4,$5,1,'Synthetic',$6)`,[request,f.ownerId,f.sourceId,proposal,f.grantId,'a'.repeat(64)]);
   await c.query(`INSERT INTO "schoolTaskRequest"(id,"ownerId","expiresAt") VALUES ($1,$2,clock_timestamp()+interval '1 hour')`,[request,f.ownerId]);
  }),denied);
  assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "schoolTaskProposal" WHERE id=$1',[proposal])).rows[0].n,0);
  const proposalSQL='INSERT INTO "schoolTaskProposal"(id,"ownerId","sourceId") VALUES ($1,$2,$3)';
  const intentSQL=`INSERT INTO "schoolTaskIntent"(id,"ownerId","sourceId","proposalId","grantId",revision,title,"intentHash") VALUES ($1,$2,$3,$4,$5,1,'Synthetic',$6)`;
  const requestSQL=`INSERT INTO "schoolTaskRequest"(id,"ownerId","expiresAt") VALUES ($1,$2,clock_timestamp()+interval '1 hour')`;
  await assert.rejects(db.worker.query(proposalSQL,[proposal,f.ownerId,f.sourceId]),denied);
  await db.pool.query(proposalSQL,[proposal,f.ownerId,f.sourceId]);
  const intentArgs=[request,f.ownerId,f.sourceId,proposal,f.grantId,'a'.repeat(64)];
  await assert.rejects(db.worker.query(intentSQL,intentArgs),denied);
  await db.pool.query(intentSQL,intentArgs);
  await assert.rejects(db.worker.query(requestSQL,[request,f.ownerId]),denied);

 }finally{await db.close();}
});
test('enqueue duplicate requires the original immutable grant binding',async()=> {
 const db=await createRuntimeDatabase();
 try {
  const f=await seedRuntime(db);
  const other=await f.approvals.grant(f.actor,{sourceId:f.sourceId,idempotencyKey:randomUUID()});
  for(const grant of [other,randomUUID(),'invalid'])await assert.rejects(f.runs.enqueue(f.ownerId,f.sourceId,grant));
  assert.equal((await f.runs.enqueue(f.ownerId,f.sourceId,f.grantId)).outcome,'duplicate');
 }finally{await db.close();}
});
