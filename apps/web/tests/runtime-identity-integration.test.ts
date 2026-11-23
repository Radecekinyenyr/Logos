import { Pool } from 'pg';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createRuntimeDatabase } from './helpers/runtime-database';
import { requireRuntimePrincipal, verifyRuntimePrivileges } from '../src/adapters/postgres-runtime-identity';
import { postgresSchoolTaskPreparation, postgresApprovalStore } from '../src/adapters/postgres-approvals';
import { postgresSchoolTaskRun } from '../src/adapters/postgres-school-task-run';
import { postgresRuntime } from '../src/adapters/postgres-runtime';
import { fakeSchoolTaskModel } from '../src/adapters/fake-school-task-model';
import { createSchoolTaskExecution } from '../src/application/school-task-execution';
import { postgresSchoolTaskExecution } from '../src/adapters/postgres-school-task-execution';

const privilege = (e:unknown)=>(e as {code?:string}).code==='42501';
test('real SCRAM worker login, narrow owner lock and atomic approved effect',async()=> {
  const db=await createRuntimeDatabase();
  try {
    await requireRuntimePrincipal(db.worker,db.workerLogin);
    await verifyRuntimePrivileges(db.worker,db.workerLogin);
    const forgedURL=new URL(process.env.TEST_DATABASE_URL!);
    forgedURL.username=db.webLogin;forgedURL.password=db.workerConfig.password;
    const forged=new Pool({connectionString:forgedURL.toString(),max:1});
    try{await assert.rejects(forged.query('SELECT 1'),e=>(e as {code?:string}).code==='28P01');}
    finally{await forged.end();}
    await assert.rejects(requireRuntimePrincipal(db.pool,db.workerLogin));
    await assert.rejects(requireRuntimePrincipal(db.web,db.workerLogin));
    for (const sql of ['SELECT * FROM "session"','SELECT password FROM account',
      'UPDATE "user" SET role=\'admin\'','UPDATE "schoolTaskGrant" SET "revokedAt"=clock_timestamp()',
      'UPDATE "schoolTaskRequest" SET decision=\'approved\'', 'CREATE TABLE forbidden(id int)', 'CREATE TEMP TABLE forbidden_temp(id int)',
      'ALTER TABLE "authorityAuditEvent" DISABLE TRIGGER ALL','SET session_replication_role=replica',
      `SET ROLE "${db.webLogin}"`, `SET ROLE "${db.lockOwner}"`]) await assert.rejects(db.worker.query(sql),privilege);
    const ownerId=randomUUID(), sessionId=randomUUID();
    await db.web.query(`INSERT INTO "user"(id,name,email,"emailVerified",role) VALUES ($1,'Synthetic',$2,false,'admin')`,[ownerId,ownerId+'@example.invalid']);
    await db.web.query(`INSERT INTO "session"(id,token,"userId","expiresAt","updatedAt") VALUES ($1,$2,$3,clock_timestamp()+interval '1 day',clock_timestamp())`,[sessionId,randomUUID(),ownerId]);
    const sources=postgresSchoolTaskPreparation(db.web);
    const sourceId=await sources.registerSource(ownerId,{ref:randomUUID(),version:'1',body:JSON.stringify({fixture:'school_task_v1',title:'Syntetický úkol',dueDate:'2026-12-01'}),readable:true,draftAllowed:true,createAllowed:true});
    const approvals=postgresApprovalStore(db.web);
    const grantId=await approvals.grant({ownerId,sessionId},{sourceId,idempotencyKey:randomUUID()});
    // Valid subject and owner, fresh IDs: denial must come from principal guard, not a FK/UNIQUE accident.
    for (const [event,subject] of [['source.registered',sourceId],['source.revoked',sourceId],['grant.issued',grantId],['grant.revoked',grantId]]) {
      for (const actorKind of ['application','user']) for (const reason of ['explicit_user_command','synthetic_preparation']) {
        await assert.rejects(db.worker.query(`INSERT INTO "authorityAuditEvent"(id,"ownerId","actorId","actorKind","eventType","subjectId","correlationId",reason)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[randomUUID(),ownerId,actorKind==='user'?ownerId:null,actorKind,event,subject,randomUUID(),reason]),privilege);
      }
    }
    const runs=postgresSchoolTaskRun(db.worker,db.workerLogin), queue=postgresRuntime(db.worker,db.workerLogin);
    const accepted=await runs.enqueue(ownerId,sourceId,grantId);
    assert.equal(accepted.outcome,'accepted');
    assert.equal((await runs.enqueue(ownerId,sourceId,grantId)).outcome,'duplicate');
    const first=await queue.claim(randomUUID()); assert.ok(first);
    assert.equal(await runs.authenticateInvocation({executorId:db.workerLogin}),null);
    await runs.prepare(first.claim,fakeSchoolTaskModel,new AbortController().signal);
    const b=(await db.pool.query('SELECT * FROM "schoolTaskRunBinding" WHERE "runId"=$1',[first.run.id])).rows[0];
    for (const event of ['request.approved','request.rejected','request.withdrawn','request.denied']) {
      await assert.rejects(db.worker.query(`INSERT INTO "authorityAuditEvent"(id,"ownerId","actorId","actorKind","eventType","subjectId","correlationId",reason)
        VALUES ($1,$2,NULL,'application',$3,$4,$5,'explicit_user_command')`,[randomUUID(),ownerId,event,b.requestId,randomUUID()]),privilege);
    }
    await approvals.decide({ownerId,sessionId},{requestId:b.requestId,intentHash:b.intentHash,choice:'approve'});
    // Waits use a real persisted timestamp; polling is not a model attempt.
    await new Promise(resolve=>setTimeout(resolve,5100));
    await runs.poll();
    const execute=await queue.claim(randomUUID()); assert.ok(execute);
    const service=createSchoolTaskExecution({store:postgresSchoolTaskExecution(db.worker,db.workerLogin),authenticateInvocation:runs.authenticateInvocation});
    const receipt=await service.execute(execute.claim,await runs.command(execute.claim));
    assert.equal(receipt.outcome,'created');
    assert.deepEqual(await runs.receipt(first.run.id),{...receipt,outcome:'replayed'});
    assert.equal((await db.pool.query('SELECT state FROM "runtimeRun" WHERE id=$1',[first.run.id])).rows[0].state,'succeeded');
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "runtimeAttempt" WHERE "runId"=$1',[first.run.id])).rows[0].n,2);
    await approvals.revoke({ownerId,sessionId},'source',sourceId);
    assert.deepEqual(await runs.receipt(first.run.id),{...receipt,outcome:'replayed'});
  } finally {await db.close();}
});

test('worker audit allowlist rejects forged decisions, reasons, subjects and direct task defaults',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const {seedRuntime}=await import('./helpers/runtime-fixtures');
    const f=await seedRuntime(db),c=await f.queue.claim(randomUUID());assert.ok(c);
    await f.runs.prepare(c.claim,fakeSchoolTaskModel,new AbortController().signal);
    const b=(await db.pool.query('SELECT * FROM "schoolTaskRunBinding" WHERE "runId"=$1',[f.runId])).rows[0];
    const otherOwner=randomUUID();
    await db.pool.query(`INSERT INTO "user"(id,name,email,"emailVerified",role) VALUES ($1,'Synthetic',$2,false,'admin')`,[otherOwner,otherOwner+'@example.invalid']);
    const forbidden=['grant.issued','grant.revoked','request.approved','request.rejected','request.withdrawn','request.denied','source.revoked','source.registered'];
    for(const event of forbidden)for(const actorId of [null,f.ownerId,otherOwner])for(const reason of ['explicit_user_command','synthetic_preparation','approved_effect','conflict']) {
      const subject=event.startsWith('grant.')?f.grantId:event.startsWith('source.')?f.sourceId:b.requestId;
      await assert.rejects(db.worker.query(`INSERT INTO "authorityAuditEvent"(id,"ownerId","actorKind","actorId","eventType","subjectId","correlationId",reason)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[randomUUID(),f.ownerId,actorId?'user':'application',actorId,event,subject,randomUUID(),reason]),privilege);
    }
    for(const [event,reason] of [['intent.proposed','conflict'],['request.cancelled','synthetic_preparation'],['execution.succeeded','authority_expired'],['execution.denied','approved_effect']]) {
      await assert.rejects(db.worker.query(`INSERT INTO "authorityAuditEvent"(id,"ownerId","actorKind","actorId","eventType","subjectId","correlationId",reason)
        VALUES ($1,$2,'application',NULL,$3,$4,$5,$6)`,[randomUUID(),f.ownerId,event,b.requestId,randomUUID(),reason]),privilege);
    }
    // Allowed name and reason still require a matching domain checkpoint.
    await assert.rejects(db.worker.query(`INSERT INTO "authorityAuditEvent"(id,"ownerId","actorKind","eventType","subjectId","correlationId",reason)
      VALUES ($1,$2,'application','execution.denied',$3,$4,'conflict')`,[randomUUID(),f.ownerId,f.sourceId,randomUUID()]),privilege);
    await assert.rejects(db.worker.query(`INSERT INTO "schoolTaskRequest"(id,"ownerId","expiresAt",decision,"decidedAt") VALUES ($1,$2,clock_timestamp()+interval '1 hour','approved',clock_timestamp())`,[randomUUID(),f.ownerId]),privilege);
    await assert.rejects(db.worker.query(`INSERT INTO task(id,"ownerId",title,"idempotencyKey","inputHash") VALUES ($1,$2,'Synthetic',$3,$4)`,[randomUUID(),f.ownerId,randomUUID(),'a'.repeat(64)]),privilege);
    const direct=(await db.web.query(`INSERT INTO task(id,"ownerId",title,"idempotencyKey","inputHash") VALUES ($1,$2,'Synthetic direct',$3,$4) RETURNING id`,[randomUUID(),f.ownerId,randomUUID(),'a'.repeat(64)])).rows[0].id;
    for(const extra of [false,true]) {
      await assert.rejects(db.worker.query(`INSERT INTO "taskAuditEvent"(id,"correlationId","actorId","taskId","eventType",operation,status,"authorizationBasis"${extra?',"actorKind","actionRequestId","executionId"':''})
        VALUES ($1,$2,$3,$4,'task.created','tasks.create','succeeded','direct_user_command'${extra?",'application',NULL,NULL":''})`,[randomUUID(),randomUUID(),f.ownerId,direct]),privilege);
    }
    await assert.rejects(db.worker.query(`INSERT INTO "runtimeAuditEvent"("runId","ownerId","stateVersion",state,reason,"actorKind","actorId",generation,"correlationId")
      VALUES ($1,$2,999,'paused','pause','user',$2,999,$1)`,[f.runId,f.ownerId]),privilege);
    assert.equal((await db.pool.query(`SELECT count(*)::int AS n FROM "authorityAuditEvent" WHERE "subjectId"=$1 AND "eventType" IN ('request.approved','request.rejected','request.withdrawn','request.denied')`,[b.requestId])).rows[0].n,0);
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "taskAuditEvent" WHERE "taskId"=$1',[direct])).rows[0].n,0);
  }finally{await db.close();}
});

test('worker legitimately supersedes a pending revision and records conflict denial atomically',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const {seedRuntime}=await import('./helpers/runtime-fixtures');
    const {createSchoolTaskPreparation}=await import('../src/application/school-task-preparation');
    const f=await seedRuntime(db);
    const old=await createSchoolTaskPreparation(postgresSchoolTaskPreparation(db.pool)).prepare(f.ownerId,f.grantId,async()=>({title:'Původní syntetická verze',dueDate:'2026-12-01'}));
    const c=await f.queue.claim(randomUUID());assert.ok(c);
    await f.runs.prepare(c.claim,fakeSchoolTaskModel,new AbortController().signal);
    const events=(await db.pool.query(`SELECT "eventType" FROM "authorityAuditEvent" WHERE "subjectId"=$1`,[old])).rows;
    assert.ok(events.some(e=>e.eventType==='request.cancelled'));
    const b=(await db.pool.query('SELECT * FROM "schoolTaskRunBinding" WHERE "runId"=$1',[f.runId])).rows[0];
    await f.approvals.decide(f.actor,{requestId:b.requestId,intentHash:b.intentHash,choice:'approve'});
    await new Promise(r=>setTimeout(r,5100));await f.runs.poll();
    const execute=await f.queue.claim(randomUUID());assert.ok(execute);
    const service=createSchoolTaskExecution({store:postgresSchoolTaskExecution(db.worker,db.workerLogin),authenticateInvocation:f.runs.authenticateInvocation});
    await assert.rejects(service.execute(execute.claim,{requestId:b.requestId,intentHash:'0'.repeat(64)}));
    assert.equal((await db.pool.query(`SELECT count(*)::int AS n FROM "authorityAuditEvent" WHERE "subjectId"=$1 AND "eventType"='execution.denied' AND reason='conflict'`,[b.requestId])).rows[0].n,1);
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "schoolTaskExecution"')).rows[0].n,0);
  }finally{await db.close();}
});

test('accidental PUBLIC grants fail worker startup and SET ROLE never authenticates the login',async()=> {
  const db=await createRuntimeDatabase();
  try {
    await db.pool.query('GRANT SELECT ON "session" TO PUBLIC');
    await assert.rejects(verifyRuntimePrivileges(db.worker,db.workerLogin));
    await db.pool.query('REVOKE SELECT ON "session" FROM PUBLIC');
    await verifyRuntimePrivileges(db.worker,db.workerLogin);
    await db.pool.query(`CREATE FUNCTION accidentally_privileged() RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$`);
    await assert.rejects(verifyRuntimePrivileges(db.worker,db.workerLogin));
    await db.pool.query('DROP FUNCTION accidentally_privileged()');
    await verifyRuntimePrivileges(db.worker,db.workerLogin);
    const client=await db.pool.connect();
    try {
      await client.query(`SET ROLE "${db.workerLogin}"`);
      await assert.rejects(requireRuntimePrincipal(client,db.workerLogin));
    }finally{await client.query('RESET ROLE');client.release();}
  }finally{await db.close();}
});
