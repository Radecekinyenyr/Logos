import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { TaskError, type Task, type TaskCreatedEvent, type TaskStore } from '@logos/core';

type TaskRow = Omit<Task, 'createdAt'> & { createdAt: Date; inputHash: string };
const columns = '"id", "title", to_char("dueDate", \'YYYY-MM-DD\') AS "dueDate", "createdAt", "inputHash"';
function task(row: TaskRow): Task {
  return { id: row.id, title: row.title, dueDate: row.dueDate, createdAt: row.createdAt.toISOString() };
}

/** Internal adapter; all callers must pass through the authenticated service. */
export function postgresTaskStore(pool: Pool): TaskStore {
  return {
    async create(ownerId, input) {
      const inputHash = createHash('sha256')
        .update(JSON.stringify(['tasks.create', 1, input.title, input.dueDate])).digest('hex');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const inserted = await client.query<TaskRow>(
          `INSERT INTO "task" ("id", "ownerId", "title", "dueDate", "idempotencyKey", "inputHash")
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT ("ownerId", "idempotencyKey") DO NOTHING RETURNING ${columns}`,
          [randomUUID(), ownerId, input.title, input.dueDate, input.idempotencyKey, inputHash],
        );
        let row = inserted.rows[0];
        if (row) {
          await client.query(
            `INSERT INTO "taskAuditEvent" ("id", "correlationId", "actorId", "taskId", "eventType", "operation", "status", "authorizationBasis")
             VALUES ($1, $2, $3, $4, 'task.created', 'tasks.create', 'succeeded', 'direct_user_command')`,
            [randomUUID(), randomUUID(), ownerId, row.id],
          );
        } else {
          // A separate READ COMMITTED statement sees a concurrent winner after
          // the unique constraint has waited for its transaction to commit.
          const existing = await client.query<TaskRow>(
            `SELECT ${columns} FROM "task" WHERE "ownerId" = $1 AND "idempotencyKey" = $2`,
            [ownerId, input.idempotencyKey],
          );
          row = existing.rows[0];
          if (!row || row.inputHash !== inputHash) throw new TaskError('idempotency_conflict');
        }
        await client.query('COMMIT');
        return task(row);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async list(ownerId) {
      const rows = await pool.query<TaskRow>(
        `SELECT ${columns} FROM "task" WHERE "ownerId" = $1 ORDER BY "createdAt" DESC, "id" DESC LIMIT 100`, [ownerId],
      );
      return rows.rows.map(task);
    },
    async listAudit(ownerId) {
      const rows = await pool.query<Omit<TaskCreatedEvent, 'createdAt' | 'sourceRefs'> & { createdAt: Date }>(
        `SELECT "id", "correlationId", "actorId", "taskId", "actionRequestId", "eventType", "operation", "status", "authorizationBasis", "createdAt"
         FROM "taskAuditEvent" WHERE "actorId" = $1 ORDER BY "createdAt" DESC, "taskId" DESC LIMIT 100`, [ownerId],
      );
      return rows.rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), sourceRefs: [] }));
    },
  };
}
