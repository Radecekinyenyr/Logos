import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ApprovalError, parseTaskDraft, schoolTaskEffect, schoolTaskExecutionAllowed, schoolTaskIntentEncoding,
  taskInputEncoding, type SchoolTaskExecutionStore, type SchoolTaskExecutionFacts } from '@logos/core';
import { fence, fenceTime, finishRuntime, runtimeTransaction } from './postgres-runtime-transaction';
import { parseRuntimeClaim } from './postgres-runtime-identity';

type Row = {
  id: string; ownerId: string; sourceId: string; proposalId: string; grantId: string; revision: number;
  title: string; dueDate: string | null; intentHash: string; sourceRef: string; sourceVersion: string;
} & SchoolTaskExecutionFacts;
type Execution = { id: string; requestId: string; taskId: string; completedAt: Date };
async function deadlines(client: PoolClient, requestId: string): Promise<boolean> {
  const result = await client.query<{ valid: boolean }>(`SELECT
    r."expiresAt" > clock_timestamp() AND g."expiresAt" > clock_timestamp() AS valid
    FROM "schoolTaskRequest" r JOIN "schoolTaskIntent" i ON i.id = r.id
    JOIN "schoolTaskGrant" g ON g.id = i."grantId" WHERE r.id = $1`, [requestId]);
  return result.rows[0]?.valid === true;
}

/** Internal SQL adapter. Only the authenticated application use case may call this. */
export function postgresSchoolTaskExecution(pool: Pool, principal: string): SchoolTaskExecutionStore {
  return {
    async execute(actor, command) {
      const claim = parseRuntimeClaim(actor.runtime);
      const result = await runtimeTransaction(pool, async client => {
        const run = await fence(client, principal, claim, 'execute');
        if (run.ownerId !== actor.ownerId) throw new ApprovalError('forbidden');
        const binding = (await client.query('SELECT * FROM "schoolTaskRunBinding" WHERE "runId"=$1',[run.id])).rows[0];
        if (binding.requestId !== command.requestId || binding.grantId !== actor.grantId) throw new ApprovalError('forbidden');
        const rows = await client.query<Row>(`SELECT i.*, to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate",
          s.ref AS "sourceRef", s.version AS "sourceVersion", g.purpose, g."draftCapability", g."effectCapability",
          g."approvalRequired", g."maxEffects", s.readable, s."draftAllowed", s."createAllowed",
          s."revokedAt" IS NOT NULL AS "sourceRevoked", g."revokedAt" IS NOT NULL AS "grantRevoked",
          r.decision, r."withdrawnAt" IS NOT NULL AS withdrawn, r."cancelledAt" IS NOT NULL AS cancelled,
          (i."ownerId" = r."ownerId" AND i."ownerId" = s."ownerId" AND i."ownerId" = g."ownerId" AND i."ownerId" = p."ownerId") AS "ownerMatches",
          (i."sourceId" = g."sourceId" AND i."sourceId" = p."sourceId") AS "sourceMatches",
          NOT EXISTS (SELECT 1 FROM "schoolTaskIntent" newer WHERE newer."proposalId" = i."proposalId" AND newer.revision > i.revision) AS "currentRevision"
          FROM "schoolTaskIntent" i JOIN "schoolTaskRequest" r ON r.id = i.id
          JOIN "schoolTaskSource" s ON s.id = i."sourceId" JOIN "schoolTaskGrant" g ON g.id = i."grantId"
          JOIN "schoolTaskProposal" p ON p.id = i."proposalId"
          WHERE i.id = $1 AND i."ownerId" = $2`, [command.requestId, actor.ownerId]);
        const r = rows.rows[0];
        if (!r || actor.requestId !== r.id || actor.grantId !== r.grantId || actor.purpose !== schoolTaskEffect.purpose) {
          throw new ApprovalError('forbidden');
        }
        const deny = async (code: 'conflict' | 'authority_expired') => {
          await client.query(`INSERT INTO "authorityAuditEvent"
            (id, "ownerId", "actorId", "actorKind", "subjectId", "eventType", reason, "correlationId")
            VALUES ($1,$2,NULL,'application',$3,'execution.denied',$4,$5)`,
          [randomUUID(), actor.ownerId, r.id, code, randomUUID()]);
          await finishRuntime(client,run,'failed',code === 'conflict' ? 'conflict' : 'authority');
          return new ApprovalError(code);
        };
        const parameters = parseTaskDraft({ title: r.title, dueDate: r.dueDate });
        const hash = createHash('sha256').update(schoolTaskIntentEncoding({
          id: r.id, ownerId: r.ownerId, proposalId: r.proposalId, revision: r.revision, grantId: r.grantId,
          sourceId: r.sourceId, sourceRef: r.sourceRef, sourceVersion: r.sourceVersion,
          purpose: schoolTaskEffect.purpose, capability: 'tasks.create', operation: 'create',
          resourceRef: 'local.tasks', initiatedBy: 'assistant', parameters,
        })).digest('hex');
        if (hash !== r.intentHash || hash !== command.intentHash || parameters.title !== r.title || parameters.dueDate !== r.dueDate ||
            r.operation !== 'tasks.create' || r.operationVersion !== 1 || r.destination !== 'local.tasks' ||
            r.audience !== 'owner' || r.initiatedBy !== 'assistant' || !r.ownerMatches || !r.sourceMatches) return deny('conflict');
        const previous = (await client.query<Execution>('SELECT * FROM "schoolTaskExecution" WHERE "proposalId" = $1', [r.proposalId])).rows[0];
        if (previous) {
          if (previous.requestId !== r.id) return deny('conflict');
          return { outcome: 'replayed' as const, executionId: previous.id, requestId: r.id,
            taskId: previous.taskId, completedAt: previous.completedAt.toISOString() };
        }
        if (!schoolTaskExecutionAllowed({ ...r, grantMatches: true, deadlinesValid: await deadlines(client, r.id) })) {
          return deny('authority_expired');
        }
        if ((await client.query('SELECT id FROM "schoolTaskExecution" WHERE "grantId" = $1', [r.grantId])).rowCount) return deny('conflict');
        await client.query('SAVEPOINT local_effect');
        const taskId = randomUUID();
        const executionId = randomUUID();
        const inputHash = createHash('sha256').update(taskInputEncoding(parameters)).digest('hex');
        await client.query(`INSERT INTO "task" (id, "ownerId", title, "dueDate", "idempotencyScope", "idempotencyKey", "inputHash", "createdAt")
          VALUES ($1,$2,$3,$4,'school_task_proposal',$5,$6,clock_timestamp())`,
        [taskId, actor.ownerId, parameters.title, parameters.dueDate, r.proposalId, inputHash]);
        // Check after a potentially blocked task insert, before the DB authority guard.
        if (!await deadlines(client, r.id) || !await fenceTime(client,run)) {
          await client.query('ROLLBACK TO SAVEPOINT local_effect');
          return deny('authority_expired');
        }
        const execution = (await client.query<Execution>(`INSERT INTO "schoolTaskExecution"
          (id, "ownerId", "sourceId", "proposalId", "grantId", "requestId", "taskId", "executorId", "runId", generation)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [executionId, actor.ownerId, r.sourceId, r.proposalId, r.grantId, r.id, taskId, actor.executorId, run.id, run.generation])).rows[0];
        await client.query(`INSERT INTO "taskAuditEvent"
          (id, "correlationId", "actorId", "actorKind", "taskId", "actionRequestId", "executionId", "eventType", operation, status, "authorizationBasis", "createdAt")
          VALUES ($1,$2,NULL,'application',$3,$4,$2,'task.created','tasks.create','succeeded','delegated_grant',$5)`,
        [randomUUID(), executionId, taskId, r.id, execution.completedAt]);
        await client.query(`INSERT INTO "authorityAuditEvent"
          (id, "ownerId", "actorId", "actorKind", "subjectId", "eventType", reason, "correlationId", "executionId", "createdAt")
          VALUES ($1,$2,NULL,'application',$3,'execution.succeeded','approved_effect',$4,$4,$5)`,
        [randomUUID(), actor.ownerId, r.id, executionId, execution.completedAt]);
        await client.query('UPDATE "schoolTaskRunBinding" SET "executionId"=$2 WHERE "runId"=$1',[run.id,executionId]);
        await finishRuntime(client,run,'succeeded','completed');
        // Force deferred integrity checks before the final deadline gate.
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        if (!await deadlines(client, r.id) || !await fenceTime(client,run)) {
          await client.query('ROLLBACK TO SAVEPOINT local_effect');
          return deny('authority_expired');
        }
        return { outcome: 'created' as const, executionId, requestId: r.id, taskId, completedAt: execution.completedAt.toISOString() };
      });
      if (result instanceof ApprovalError) throw result;
      return result;
    },
  };
}
