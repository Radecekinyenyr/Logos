import type { Pool } from 'pg';
import { ApprovalError, terminalRun } from '@logos/core';
import type { RuntimeControlStore, RunSummary } from '../application/runtime-controls';
import { finishRuntime, lockRuntime, runtimeTransaction } from './postgres-runtime-transaction';

export function postgresRuntimeControls(pool:Pool):RuntimeControlStore {
  return {
    async list(ownerId) {
      const rows=await pool.query<Omit<RunSummary,'deadlineAt'>&{deadlineAt:Date}>(`SELECT id,state,"stateVersion","stepKey","deadlineAt","lastReason" FROM "runtimeRun"
        WHERE "ownerId"=$1 AND (state NOT IN ('succeeded','failed','cancelled') OR id IN
        (SELECT id FROM "runtimeRun" WHERE "ownerId"=$1 AND state IN ('succeeded','failed','cancelled') ORDER BY "acceptedAt" DESC,id DESC LIMIT 100))
        ORDER BY "acceptedAt" DESC,id DESC`,[ownerId]);
      return rows.rows.map(r=>({...r,deadlineAt:r.deadlineAt.toISOString()}));
    },
    async control(actor,id,action) {
      return runtimeTransaction(pool,async client=> {
        if ((await client.query('SELECT logos_lock_owner($1,false) AS status',[actor.ownerId])).rows[0].status!=='active') throw new ApprovalError('forbidden');
        if (!(await client.query(`SELECT id FROM "session" WHERE id=$1 AND "userId"=$2 AND "expiresAt">clock_timestamp() FOR SHARE`,[actor.sessionId,actor.ownerId])).rowCount) throw new ApprovalError('forbidden');
        const exists=await client.query('SELECT id FROM "runtimeRun" WHERE id=$1 AND "ownerId"=$2',[id,actor.ownerId]);
        if (!exists.rowCount) throw new ApprovalError('forbidden');
        const locked=await lockRuntime(client,id);
        if (!locked?.active) throw new ApprovalError('forbidden');
        const r=locked.run;
        if (r.state==='succeeded') return 'already_completed';
        if (terminalRun(r.state)) return 'unchanged';
        if (action==='cancel') await finishRuntime(client,r,'cancelled','cancel',{invalidate:true});
        else if (action==='pause') {
          if (r.state==='paused') return 'unchanged';
          await finishRuntime(client,r,'paused','pause',{invalidate:true});
        } else {
          if (r.state!=='paused') return 'unchanged';
          const expired=(await client.query('SELECT "deadlineAt"<=clock_timestamp() AS expired FROM "runtimeRun" WHERE id=$1',[id])).rows[0].expired;
          if (expired) await finishRuntime(client,r,'failed','deadline');
          else {
            const paused=(await client.query('SELECT "resumeState","resumeWaitReason" FROM "runtimeRun" WHERE id=$1',[id])).rows[0];
            await finishRuntime(client,r,paused.resumeState??'queued','resume',{waitReason:paused.resumeWaitReason??undefined});
          }
        }
        return 'changed';
      });
    },
  };
}
