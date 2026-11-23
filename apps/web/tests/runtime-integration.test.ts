import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createRuntimeDatabase } from './helpers/runtime-database';
import { seedRuntime } from './helpers/runtime-fixtures';
import { runtimeFixture } from './helpers/runtime-fixtures';
import { fakeSchoolTaskModel } from '../src/adapters/fake-school-task-model';
import { fence, finishRuntime, runtimeTransaction } from '../src/adapters/postgres-runtime-transaction';

test('concurrent redelivery and claims reserve exactly one attempt and reject forged proofs',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const f=await seedRuntime(db);
    const accepted=await Promise.all(Array.from({length:8},()=>f.runs.enqueue(f.ownerId,f.sourceId,f.grantId)));
    assert.ok(accepted.every(a=>'runId' in a && a.runId===f.runId));
    const claims=await Promise.all(Array.from({length:8},()=>f.queue.claim(randomUUID())));
    assert.equal(claims.filter(Boolean).length,1);
    const c=claims.find(Boolean)!;
    for(const change of [{token:'0'.repeat(64)},{generation:c.claim.generation+1},{instanceId:randomUUID()},{runId:randomUUID()}]) {
      await assert.rejects(f.runs.checkpoint({...c.claim,...change}));
    }
    await assert.rejects(db.worker.query(`UPDATE "runtimeRun" SET "claimHash"=$2,"stateVersion"="stateVersion"+1,"lastReason"='renewed' WHERE id=$1`,[f.runId,'a'.repeat(64)]),/Renew cannot replace ownership/);
    await f.queue.renew(c.claim);
    const row=(await db.pool.query('SELECT "reservedMs","modelCalls" FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0];
    assert.deepEqual(row,{reservedMs:5000,modelCalls:1});
    await assert.rejects(db.worker.query('UPDATE "runtimeRun" SET "reservedMs"=0,"stateVersion"="stateVersion"+1 WHERE id=$1',[f.runId]));
    await assert.rejects(db.worker.query('DELETE FROM "runtimeAuditEvent"'));
  } finally {await db.close();}
});
test('pause during model work fences stale output, resume preserves budget, cancel is terminal',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const f=await seedRuntime(db),c=await f.queue.claim(randomUUID());assert.ok(c);
    let release!:()=>void,entered!:()=>void;
    const reached=new Promise<void>(r=>{entered=r;}),barrier=new Promise<void>(r=>{release=r;});
    const preparation=f.runs.prepare(c.claim,async(body,signal)=>{entered();await barrier;return fakeSchoolTaskModel(body,signal);},new AbortController().signal);
    const rejected=assert.rejects(preparation);
    await reached;
    await f.controls.control(f.actor,f.runId,'pause');
    release();await rejected;
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "schoolTaskRequest"')).rows[0].n,0);
    await f.controls.control(f.actor,f.runId,'resume');
    const next=await f.queue.claim(randomUUID());assert.ok(next);
    assert.ok(next.claim.generation>c.claim.generation);
    await assert.rejects(f.queue.renew(c.claim));
    await f.controls.control(f.actor,f.runId,'cancel');
    assert.equal(await f.controls.control(f.actor,f.runId,'resume'),'unchanged');
    assert.equal((await f.controls.list(f.ownerId))[0].state,'cancelled');
    const usage=(await db.pool.query('SELECT "modelCalls","reservedMs" FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0];
    assert.deepEqual(usage,{modelCalls:2,reservedMs:10000});
  } finally {await db.close();}
});
test('waiting pause/resume retains approval without another model call; session revocation blocks controls',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const f=await seedRuntime(db),c=await f.queue.claim(randomUUID());assert.ok(c);
    await f.runs.prepare(c.claim,fakeSchoolTaskModel,new AbortController().signal);
    await f.controls.control(f.actor,f.runId,'pause');await f.controls.control(f.actor,f.runId,'resume');
    assert.equal((await f.controls.list(f.ownerId))[0].state,'waiting');
    assert.equal(await f.queue.claim(randomUUID()),null);
    const other=await runtimeFixture(db);
    await assert.rejects(f.controls.control(other,f.runId,'cancel'));
    await db.web.query('DELETE FROM "session" WHERE id=$1',[f.sessionId]);
    await assert.rejects(f.controls.control(f.actor,f.runId,'cancel'));
    assert.equal((await db.pool.query('SELECT "modelCalls" FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0].modelCalls,1);
    // Logout alone leaves the autonomous run alive.
    assert.equal((await f.controls.list(f.ownerId))[0].state,'waiting');
  } finally {await db.close();}
});
test('expired attempts are abandoned without refund and stale renew/preparation cannot write',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const f=await seedRuntime(db),c=await f.queue.claim(randomUUID());assert.ok(c);
    await new Promise(r=>setTimeout(r,5100));
    await assert.rejects(f.queue.renew(c.claim));
    await f.queue.recover();
    assert.equal((await db.pool.query('SELECT outcome FROM "runtimeAttempt" WHERE "runId"=$1',[f.runId])).rows[0].outcome,'abandoned');
    await assert.rejects(f.runs.prepare(c.claim,fakeSchoolTaskModel,new AbortController().signal));
    await new Promise(r=>setTimeout(r,1050));
    const next=await f.queue.claim(randomUUID());assert.ok(next);
    assert.equal((await db.pool.query('SELECT "modelCalls" FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0].modelCalls,2);
  } finally {await db.close();}
});
test('maintenance stops banned accounts without reading source content',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const f=await seedRuntime(db);
    await db.web.query('UPDATE "user" SET banned=true WHERE id=$1',[f.ownerId]);
    await f.queue.recover();
    assert.equal((await db.pool.query('SELECT state,"lastReason" FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0].lastReason,'authority');
    await assert.rejects(f.runs.receipt(f.runId));
  } finally {await db.close();}
});

test('retry reservations are never refunded and the third attempt exhausts the step budget',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const f=await seedRuntime(db);
    for(let n=1;n<=3;n++) {
      const c=await f.queue.claim(randomUUID(),f.runId);assert.ok(c);
      await f.queue.retry(c.claim);
      if(n<3)await new Promise(r=>setTimeout(r,n===1?1050:5050));
    }
    assert.equal(await f.queue.claim(randomUUID(),f.runId),null);
    const row=(await db.pool.query('SELECT state,"lastReason","reservedMs","modelCalls" FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0];
    assert.deepEqual(row,{state:'failed',lastReason:'budget',reservedMs:15000,modelCalls:3});
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "runtimeAttempt" WHERE "runId"=$1',[f.runId])).rows[0].n,3);
  }finally{await db.close();}
});

test('owner daily reservations, accepted-run cap and open-run cap serialize before more work', {timeout:30000},async()=> {
  const db=await createRuntimeDatabase();
  try {
    const {postgresSchoolTaskPreparation,postgresApprovalStore}=await import('../src/adapters/postgres-approvals');
    const {postgresSchoolTaskRun}=await import('../src/adapters/postgres-school-task-run');
    const {postgresRuntime}=await import('../src/adapters/postgres-runtime');
    const {postgresRuntimeControls}=await import('../src/adapters/postgres-runtime-controls');
    const actor=await runtimeFixture(db),sources=postgresSchoolTaskPreparation(db.pool),approvals=postgresApprovalStore(db.web);
    const runs=postgresSchoolTaskRun(db.worker,db.workerLogin),queue=postgresRuntime(db.worker,db.workerLogin),controls=postgresRuntimeControls(db.web);
    async function accept(who=actor) {
      const sourceId=await sources.registerSource(who.ownerId,{ref:randomUUID(),version:'1',body:'synthetic',readable:true,draftAllowed:true,createAllowed:true});
      const grantId=await approvals.grant(who,{sourceId,idempotencyKey:randomUUID()});
      const result=await runs.enqueue(who.ownerId,sourceId,grantId);
      if(!result.runId)throw new Error('run expected');
      return {id:result.runId,sourceId,grantId};
    }
    for(let i=0;i<100;i++) {
      const f=await accept();
      if(i<31) {
        const claim=await queue.claim(randomUUID(),f.id);
        if(i<30)assert.ok(claim);else assert.equal(claim,null);
      }
      await controls.control(actor,f.id,'cancel');
      if(i===99)assert.equal((await runs.enqueue(actor.ownerId,f.sourceId,f.grantId)).outcome,'duplicate');
    }
    await assert.rejects(accept());
    assert.equal((await db.pool.query('SELECT sum("modelCalls")::int AS n FROM "runtimeAttempt" WHERE "ownerId"=$1',[actor.ownerId])).rows[0].n,30);
    const other=await runtimeFixture(db);
    for(let i=0;i<20;i++)await accept(other);
    await assert.rejects(accept(other));
  }finally{await db.close();}
});

test('SQL rejects missing bindings, false success, missing reservations and NULL runtime for new effects',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const f=await seedRuntime(db);
    const columns=(await db.pool.query(`SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='runtimeRun' ORDER BY ordinal_position`)).rows.map(r=>r.column_name as string);
    const quoted=columns.map(c=>'"'+c+'"').join(',');
    const projection=columns.map(c=>c==='id'?'$1::uuid':c==='eventKey'?'$1::text':'"'+c+'"').join(',');
    await assert.rejects(db.worker.query(`INSERT INTO "runtimeRun"(${quoted}) SELECT ${projection} FROM "runtimeRun" WHERE id=$2`,[randomUUID(),f.runId]),/Missing scenario binding/);
    const unknown=columns.map(c=>c==='scenarioKey'?"'unknown_scenario'":c==='id'?'$1::uuid':c==='eventKey'?'$1::text':'"'+c+'"').join(',');
    await assert.rejects(db.worker.query(`INSERT INTO "runtimeRun"(${quoted}) SELECT ${unknown} FROM "runtimeRun" WHERE id=$2`,[randomUUID(),f.runId]),/Unknown scenario/);
    await assert.rejects(db.worker.query(`UPDATE "runtimeRun" SET state='succeeded',"lastReason"='completed',"stateVersion"="stateVersion"+1 WHERE id=$1`,[f.runId]),/Invalid runtime transition/);
    await assert.rejects(db.worker.query(`INSERT INTO "schoolTaskExecution"(id,"ownerId","sourceId","proposalId","grantId","requestId","taskId","executorId")
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[randomUUID(),f.ownerId,f.sourceId,randomUUID(),f.grantId,randomUUID(),randomUUID(),db.workerLogin]),/no live runtime fence/);
    const c=await f.queue.claim(randomUUID());assert.ok(c);
    await assert.rejects(runtimeTransaction(db.worker,async client=> {
      const run=await fence(client,db.workerLogin,c.claim);
      await finishRuntime(client,run,'succeeded','completed');
    }),/Runtime success requires its own committed effect/);
    await assert.rejects(db.worker.query(`UPDATE "runtimeRun" SET "reservedMs"="reservedMs"+1,"stateVersion"="stateVersion"+1,"lastReason"='renewed' WHERE id=$1`,[f.runId]),/Invalid runtime reservation transition/);
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "runtimeRun"')).rows[0].n,1);
  }finally{await db.close();}
});

test('every preparation/checkpoint/audit failure rolls back the request and stable retry succeeds',async()=> {
  const db=await createRuntimeDatabase();
  try {
    for(const [table,event] of [['schoolTaskProposal','INSERT'],['schoolTaskIntent','INSERT'],['schoolTaskRequest','INSERT'],['schoolTaskRunBinding','UPDATE'],['runtimeAttempt','UPDATE'],['runtimeRun','UPDATE'],['runtimeAuditEvent','INSERT'],['authorityAuditEvent','INSERT']]) {
      const f=await seedRuntime(db),claim=await f.queue.claim(randomUUID(),f.runId);assert.ok(claim);
      await db.pool.query(`CREATE OR REPLACE FUNCTION fail_preparation_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END; $$`);
      await db.pool.query(`CREATE TRIGGER fail_preparation_test BEFORE ${event} ON "${table}" FOR EACH ROW EXECUTE FUNCTION fail_preparation_test()`);
      try{await assert.rejects(f.runs.prepare(claim.claim,fakeSchoolTaskModel,new AbortController().signal));}
      finally{await db.pool.query(`DROP TRIGGER fail_preparation_test ON "${table}"`);}
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "schoolTaskRequest" WHERE "ownerId"=$1',[f.ownerId])).rows[0].n,0);
      assert.equal((await db.pool.query('SELECT "requestId" FROM "schoolTaskRunBinding" WHERE "runId"=$1',[f.runId])).rows[0].requestId,null);
      const request=await f.runs.prepare(claim.claim,fakeSchoolTaskModel,new AbortController().signal);
      const b=(await db.pool.query('SELECT "preparationId","requestId" FROM "schoolTaskRunBinding" WHERE "runId"=$1',[f.runId])).rows[0];
      assert.equal(b.preparationId,request);assert.equal(b.requestId,request);
    }
  }finally{await db.close();}
});

test('each claim write fails atomically without a free attempt or a stranded slot',async()=> {
  const db=await createRuntimeDatabase();
  try {
    for(const [table,event] of [['runtimeAttempt','INSERT'],['runtimeRun','UPDATE'],['runtimeSlot','UPDATE'],['runtimeAuditEvent','INSERT']]) {
      const f=await seedRuntime(db);
      await db.pool.query(`CREATE OR REPLACE FUNCTION fail_claim_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END; $$`);
      await db.pool.query(`CREATE TRIGGER fail_claim_test BEFORE ${event} ON "${table}" FOR EACH ROW EXECUTE FUNCTION fail_claim_test()`);
      try{await assert.rejects(f.queue.claim(randomUUID(),f.runId));}
      finally{await db.pool.query(`DROP TRIGGER fail_claim_test ON "${table}"`);}
      assert.deepEqual((await db.pool.query('SELECT state,generation,"reservedMs","modelCalls" FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0],
        {state:'queued',generation:0,reservedMs:0,modelCalls:0});
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "runtimeAttempt" WHERE "runId"=$1',[f.runId])).rows[0].n,0);
      assert.equal((await db.pool.query('SELECT "runId" FROM "runtimeSlot"')).rows[0].runId,null);
      assert.ok(await f.queue.claim(randomUUID(),f.runId));
      await f.controls.control(f.actor,f.runId,'cancel');
    }
  }finally{await db.close();}
});

test('independent time, model, input and output limits stop before a second reservation',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const {postgresSchoolTaskPreparation}=await import('../src/adapters/postgres-approvals');
    for(const budget of ['time','model','input','output']) {
      const f=await seedRuntime(db);
      await f.controls.control(f.actor,f.runId,'cancel');
      const sourceId=await postgresSchoolTaskPreparation(db.pool).registerSource(f.ownerId,{ref:randomUUID(),version:'1',body:'synthetic',readable:true,draftAllowed:true,createAllowed:true});
      const grantId=await f.approvals.grant(f.actor,{sourceId,idempotencyKey:randomUUID()}),runId=randomUUID();
      // Explicit test producer supplies a smaller immutable snapshot; production
      // enqueue has no override, and every reservation still uses the real LOGIN.
      await runtimeTransaction(db.worker,async client=> {
        await client.query('SELECT logos_lock_owner($1,false)',[f.ownerId]);
        await client.query(`INSERT INTO "runtimeRun"(id,"ownerId","scenarioKey","scenarioVersion",purpose,"eventNamespace","eventKey","stepKey","deadlineAt",
          "maxSteps","maxAttemptsPerStep","attemptMs","maxReservedMs","leaseMs","maxModelCalls","maxDailyModelCalls","maxInputBytes","maxOutputBytes",
          "modelCallsPerAttempt","inputBytesPerAttempt","outputBytesPerAttempt")
          VALUES ($1,$2,'school_task_v1',1,'create_private_school_task','synthetic_school_source',$3,'prepare',clock_timestamp()+interval '1 hour',
          3,3,5000,$4,30000,$5,30,$6,$7,1,9,1024)`,[runId,f.ownerId,sourceId,budget==='time'?5000:30000,budget==='model'?1:3,budget==='input'?9:27,budget==='output'?1024:3072]);
        await client.query('INSERT INTO "schoolTaskRunBinding"("runId","ownerId","sourceId","grantId","preparationId") VALUES ($1,$2,$3,$4,$5)',[runId,f.ownerId,sourceId,grantId,randomUUID()]);
      });
      const first=await f.queue.claim(randomUUID(),runId);assert.ok(first);
      await f.queue.retry(first.claim);
      await new Promise(r=>setTimeout(r,1050));
      assert.equal(await f.queue.claim(randomUUID(),runId),null,budget);
      assert.deepEqual((await db.pool.query('SELECT state,"lastReason","reservedMs","modelCalls","inputBytes","outputBytes" FROM "runtimeRun" WHERE id=$1',[runId])).rows[0],
        {state:'failed',lastReason:'budget',reservedMs:5000,modelCalls:1,inputBytes:9,outputBytes:1024});
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "runtimeAttempt" WHERE "runId"=$1',[runId])).rows[0].n,1);
    }
  }finally{await db.close();}
});

test('wall-clock run deadline survives pause and prevents renewal independently of grant expiry',async()=> {
  const db=await createRuntimeDatabase();
  try {
    const {attachRequest}=await import('./helpers/runtime-fixtures');
    const {postgresSchoolTaskPreparation,postgresApprovalStore}=await import('../src/adapters/postgres-approvals');
    const {createSchoolTaskPreparation}=await import('../src/application/school-task-preparation');
    const {postgresRuntime}=await import('../src/adapters/postgres-runtime');
    const {postgresRuntimeControls}=await import('../src/adapters/postgres-runtime-controls');
    for(const running of [false,true]) {
      const actor=await runtimeFixture(db),sources=postgresSchoolTaskPreparation(db.pool),approvals=postgresApprovalStore(db.web);
      const sourceId=await sources.registerSource(actor.ownerId,{ref:randomUUID(),version:'1',body:'synthetic',readable:true,draftAllowed:true,createAllowed:true});
      const grantId=await approvals.grant(actor,{sourceId,idempotencyKey:randomUUID()});
      const request=await createSchoolTaskPreparation(sources).prepare(actor.ownerId,grantId,async()=>({title:'Syntetický test deadline'}));
      const runId=await attachRequest(db,request,350),queue=postgresRuntime(db.worker,db.workerLogin),controls=postgresRuntimeControls(db.web);
      const claim=running?await queue.claim(randomUUID(),runId):null;
      if(!running)await controls.control(actor,runId,'pause');else assert.ok(claim);
      await new Promise(r=>setTimeout(r,400));
      if(running){await assert.rejects(queue.renew(claim!.claim));await queue.recover();}
      else await controls.control(actor,runId,'resume');
      assert.deepEqual((await db.pool.query('SELECT state,"lastReason" FROM "runtimeRun" WHERE id=$1',[runId])).rows[0],{state:'failed',lastReason:'deadline'});
      assert.equal((await db.pool.query('SELECT "expiresAt">clock_timestamp() AS valid FROM "schoolTaskGrant" WHERE id=$1',[grantId])).rows[0].valid,true);
    }
  }finally{await db.close();}
});
