import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntimeDatabase } from './helpers/runtime-database';
import { seedRuntime } from './helpers/runtime-fixtures';
import { eventually, startWorker } from './helpers/runtime-process';

test('built Node processes recover SIGKILL before and after preparation, then retain one committed effect', {timeout:60000},async()=> {
  for(const blockedTable of ['schoolTaskSource','schoolTaskProposal']) {
    const db=await createRuntimeDatabase();
    const children:Awaited<ReturnType<typeof startWorker>>[]=[];
    const blocker=await db.pool.connect();
    try {
      const f=await seedRuntime(db);
      await blocker.query('BEGIN');await blocker.query(`LOCK TABLE "${blockedTable}" IN ACCESS EXCLUSIVE MODE`);
      const first=await startWorker(db);children.push(first);
      const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      await eventually(async()=>{
        await blocker.query('SELECT pg_stat_clear_snapshot()');
        return (await blocker.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting',[pid])).rows[0].waiting;
      },'worker must actually block after claim');
      await first.stop('SIGKILL');
      await blocker.query('COMMIT');
      assert.equal((await db.pool.query('SELECT state FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0].state,'running');
      const second=await startWorker(db),third=await startWorker(db);children.push(second,third);
      await eventually(async()=>(await db.pool.query('SELECT state FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0].state==='waiting','restart must recover to approval');
      await second.stop('SIGKILL');await third.stop('SIGKILL');
      const binding=(await db.pool.query('SELECT "requestId","intentHash" FROM "schoolTaskRunBinding" WHERE "runId"=$1',[f.runId])).rows[0];
      await f.approvals.decide(f.actor,{...binding,choice:'approve'});
      const fourth=await startWorker(db);children.push(fourth);
      await eventually(async()=>(await db.pool.query('SELECT state FROM "runtimeRun" WHERE id=$1',[f.runId])).rows[0].state==='succeeded','approved run must complete');
      await fourth.stop('SIGKILL');
      const receipt=await f.runs.receipt(f.runId);assert.ok(receipt);
      const fifth=await startWorker(db);children.push(fifth);await fifth.stop();
      assert.deepEqual(await f.runs.receipt(f.runId),receipt);
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "schoolTaskExecution" WHERE "runId"=$1',[f.runId])).rows[0].n,1);
      const attempts=(await db.pool.query('SELECT outcome FROM "runtimeAttempt" WHERE "runId"=$1 ORDER BY generation',[f.runId])).rows;
      assert.deepEqual(attempts.map(a=>a.outcome),['abandoned','completed','completed']);
    } finally {await blocker.query('ROLLBACK');blocker.release();for(const c of children)await c.stop();await db.close();}
  }
});
