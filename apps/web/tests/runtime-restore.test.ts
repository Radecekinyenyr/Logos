import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import { createRuntimeDatabase } from './helpers/runtime-database';
import { seedRuntime } from './helpers/runtime-fixtures';
import { validateTestDatabaseURL } from './helpers/auth-database';
import { fakeSchoolTaskModel } from '../src/adapters/fake-school-task-model';
import { applyMigrations } from '../src/lib/auth-migrations';
import { invalidateRestoredClaims, postgresRuntime } from '../src/adapters/postgres-runtime';
import { postgresSchoolTaskRun } from '../src/adapters/postgres-school-task-run';

async function pgTool(program:string,args:string[],url:URL,input?:Buffer):Promise<Buffer> {
  const container=process.env.LOGOS_TEST_PG_CONTAINER;
  const env={...process.env,PGHOST:container?'127.0.0.1':url.hostname,PGPORT:container?'5432':url.port,
    PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:url.pathname.slice(1)};
  const command=container?'docker':program;
  const argv=container?['exec','-i',...['PGHOST','PGPORT','PGUSER','PGPASSWORD','PGDATABASE'].flatMap(key=>['-e',key]),container,program,...args]:args;
  return new Promise((resolve,reject)=> {
    const child=spawn(command,argv,{env,stdio:['pipe','pipe','pipe']});
    const chunks:Buffer[]=[];
    child.stdout.on('data',b=>chunks.push(b));child.stderr.on('data',()=>{});
    child.once('error',()=>reject(new Error('PostgreSQL client unavailable; configure LOGOS_TEST_PG_CONTAINER or PG17 clients')));
    child.once('exit',code=>code===0?resolve(Buffer.concat(chunks)):reject(new Error(`${program} failed with code ${code}`)));
    child.stdin.end(input);
  });
}
test('custom dump/restore preserves waiting, queue, history and constraints; fresh credentials fence restored claims', {timeout:30000},async()=> {
  const db=await createRuntimeDatabase();
  const original=new URL(validateTestDatabaseURL(process.env.TEST_DATABASE_URL));
  const name='logos_restore_'+randomUUID().replaceAll('-','')+'_test';
  const target=new URL(original);target.pathname='/'+name;
  const admin=new Pool({connectionString:original.toString(),max:1});
  let restored:Awaited<ReturnType<typeof createRuntimeDatabase>>|undefined;
  let created=false;
  try {
    const completed=await seedRuntime(db);
    const {createSchoolTaskExecution}=await import('../src/application/school-task-execution');
    const {postgresSchoolTaskExecution}=await import('../src/adapters/postgres-school-task-execution');
    const prep=await completed.queue.claim(randomUUID(),completed.runId);assert.ok(prep);
    await completed.runs.prepare(prep.claim,fakeSchoolTaskModel,new AbortController().signal);
    const binding=(await db.pool.query('SELECT "requestId","intentHash" FROM "schoolTaskRunBinding" WHERE "runId"=$1',[completed.runId])).rows[0];
    await completed.approvals.decide(completed.actor,{...binding,choice:'approve'});
    await new Promise(r=>setTimeout(r,5100));await completed.runs.poll();
    const exec=await completed.queue.claim(randomUUID(),completed.runId);assert.ok(exec);
    const execution=createSchoolTaskExecution({store:postgresSchoolTaskExecution(db.worker,db.workerLogin),authenticateInvocation:completed.runs.authenticateInvocation});
    const receipt=await execution.execute(exec.claim,await completed.runs.command(exec.claim));
    const waiting=await seedRuntime(db);const c=await waiting.queue.claim(randomUUID(),waiting.runId);assert.ok(c);
    await waiting.runs.prepare(c.claim,fakeSchoolTaskModel,new AbortController().signal);
    const active=await seedRuntime(db);const old=await active.queue.claim(randomUUID(),active.runId);assert.ok(old);
    const before=(await db.pool.query('SELECT count(*)::int AS n FROM "runtimeAuditEvent"')).rows[0].n;
    const dump=await pgTool('pg_dump',['-Fc','--no-acl','--schema',db.schema],original);
    await admin.query(`CREATE DATABASE "${name}"`);created=true;
    await pgTool('pg_restore',['--exit-on-error','--no-owner','--no-acl','-d',name],target,dump);
    const pool=new Pool({connectionString:target.toString(),options:`-c search_path=${db.schema}`,max:8});
    await pool.query('DELETE FROM "runtimePrincipal"');
    await pool.query(`INSERT INTO "runtimePrincipal"(login,kind) VALUES (session_user,'fixture')`);
    // Provision different LOGINs/passwords after restore; dump ACLs are not authority.
    restored=await createRuntimeDatabase({pool,schema:db.schema,async close(){await pool.end();}},target.toString());
    assert.deepEqual(await applyMigrations(pool),[]);
    assert.equal((await pool.query('SELECT state FROM "runtimeRun" WHERE id=$1',[waiting.runId])).rows[0].state,'waiting');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM "runtimeAuditEvent"')).rows[0].n,before);
    await invalidateRestoredClaims(pool);
    const runs=postgresSchoolTaskRun(restored.worker,restored.workerLogin);
    await assert.rejects(runs.checkpoint(old.claim));
    assert.deepEqual(await runs.receipt(completed.runId),{...receipt,outcome:'replayed'});
    await assert.rejects(pool.query('UPDATE "schoolTaskExecution" SET "executorId"=\'forged\''),/append-only/);
    assert.equal((await pool.query('SELECT generation FROM "runtimeRun" WHERE id=$1',[active.runId])).rows[0].generation,old.claim.generation+1);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM "runtimeAuditEvent" WHERE reason='restored'`)).rows[0].n,1);
    await assert.rejects(pool.query('UPDATE "runtimeAuditEvent" SET reason=\'forged\''),/append-only/);
    const claim=await postgresRuntime(restored.worker,restored.workerLogin).claim(randomUUID(),active.runId);assert.ok(claim);
    await runs.prepare(claim.claim,fakeSchoolTaskModel,new AbortController().signal);
    assert.equal((await pool.query('SELECT "modelCalls" FROM "runtimeRun" WHERE id=$1',[active.runId])).rows[0].modelCalls,2);
  } finally {
    await restored?.close();
    if(created)await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();await db.close();
  }
});
