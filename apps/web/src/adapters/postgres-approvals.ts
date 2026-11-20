import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  ApprovalError, parseTaskDraft, schoolTaskApprovalAllowed, schoolTaskEffect,
  schoolTaskIntentEncoding, type ApprovalStore, type ApprovalView, type AuthorityEvent,
  type SchoolTaskCreateIntent, type SchoolTaskDraftIntent, type SchoolTaskContext,
} from '@logos/core';

type SourceRow = { id: string; ownerId: string; ref: string; version: string; body: string;
  readable: boolean; draftAllowed: boolean; createAllowed: boolean; revokedAt: Date | null };
type GrantRow = { id: string; ownerId: string; sourceId: string; expiresAt: Date; revokedAt: Date | null };
type RequestRow = { id: string; intentHash: string; proposalId: string; revision: number; grantId: string; sourceId: string;
  title: string; dueDate: string | null; decision: 'approved' | 'rejected' | null; decidedAt: Date | null;
  withdrawnAt: Date | null; cancelledAt: Date | null; expiresAt: Date };
const requestColumns = `i.id, i."intentHash", i."proposalId", i.revision, i."grantId", i."sourceId", i.title,
  to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate", r.decision, r."decidedAt", r."withdrawnAt", r."cancelledAt", r."expiresAt"`;

/** Every authority mutation locks the same owner row, then reads current facts.
 * Deliberately coarse for this small local scenario. PR 1C must use this lock too.
 * No transaction is held over preparation or other external work.
 */
async function transaction<T>(pool: Pool, ownerId: string, sessionId: string | null,
  work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owner = await client.query('SELECT id FROM "user" WHERE id = $1 AND role = \'admin\' AND banned IS NOT TRUE FOR UPDATE', [ownerId]);
    if (!owner.rowCount) throw new ApprovalError('forbidden');
    if (sessionId !== null) {
      const session = await client.query(`SELECT id FROM "session" WHERE id = $1 AND "userId" = $2
        AND "expiresAt" > clock_timestamp() FOR SHARE`, [sessionId, ownerId]);
      if (!session.rowCount) throw new ApprovalError('forbidden');
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); }
}
async function now(client: PoolClient): Promise<number> {
  return (await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
}
async function audit(client: PoolClient, ownerId: string, subjectId: string, eventType: string,
  reason = 'explicit_user_command', application = false) {
  await client.query(`INSERT INTO "authorityAuditEvent"
    (id, "ownerId", "actorId", "actorKind", "subjectId", "eventType", reason, "correlationId")
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
  [randomUUID(), ownerId, application ? null : ownerId, application ? 'application' : 'user', subjectId, eventType, reason, randomUUID()]);
}
async function source(client: Pool | PoolClient, ownerId: string, id: string): Promise<SourceRow> {
  const row = (await client.query<SourceRow>('SELECT * FROM "schoolTaskSource" WHERE id = $1 AND "ownerId" = $2', [id, ownerId])).rows[0];
  if (!row) throw new ApprovalError('forbidden');
  return row;
}
async function grant(client: Pool | PoolClient, ownerId: string, id: string): Promise<GrantRow> {
  const row = (await client.query<GrantRow>('SELECT * FROM "schoolTaskGrant" WHERE id = $1 AND "ownerId" = $2', [id, ownerId])).rows[0];
  if (!row) throw new ApprovalError('forbidden');
  return row;
}
function allowed(s: SourceRow, g: GrantRow, expires: Date, time: number) {
  return schoolTaskApprovalAllowed({ sourceRevoked: s.revokedAt !== null, readable: s.readable,
    draftAllowed: s.draftAllowed, createAllowed: s.createAllowed, grantRevoked: g.revokedAt !== null,
    grantExpiresAtMs: g.expiresAt.getTime(), requestExpiresAtMs: expires.getTime() }, time);
}

/** Internal adapter. Interactive callers must use createApprovalService. */
export function postgresApprovalStore(pool: Pool): ApprovalStore {
  return {
    async grant(actor, input) {
      return transaction(pool, actor.ownerId, actor.sessionId, async client => {
        const previous = (await client.query<GrantRow>('SELECT * FROM "schoolTaskGrant" WHERE "ownerId" = $1 AND "idempotencyKey" = $2',
          [actor.ownerId, input.idempotencyKey])).rows[0];
        if (previous) {
          if (previous.sourceId !== input.sourceId) throw new ApprovalError('conflict');
          return previous.id;
        }
        const s = await source(client, actor.ownerId, input.sourceId);
        if (s.revokedAt || !s.readable || !s.draftAllowed || !s.createAllowed) throw new ApprovalError('forbidden');
        const id = randomUUID();
        await client.query(`INSERT INTO "schoolTaskGrant" (id, "ownerId", "sourceId", "idempotencyKey", "expiresAt")
          VALUES ($1,$2,$3,$4,clock_timestamp() + interval '24 hours')`, [id, actor.ownerId, s.id, input.idempotencyKey]);
        await audit(client, actor.ownerId, id, 'grant.issued');
        return id;
      });
    },
    async revoke(actor, kind, id) {
      await transaction(pool, actor.ownerId, actor.sessionId, async client => {
        const row = kind === 'source' ? await source(client, actor.ownerId, id) : await grant(client, actor.ownerId, id);
        if (row.revokedAt) return;
        const table = kind === 'source' ? 'schoolTaskSource' : 'schoolTaskGrant';
        await client.query(`UPDATE "${table}" SET "revokedAt" = clock_timestamp() WHERE id = $1 AND "ownerId" = $2`, [id, actor.ownerId]);
        await audit(client, actor.ownerId, id, `${kind}.revoked`);
      });
    },
    async decide(actor, input) {
      const result = await transaction(pool, actor.ownerId, actor.sessionId, async client => {
        const r = (await client.query<RequestRow>(`SELECT ${requestColumns} FROM "schoolTaskRequest" r
          JOIN "schoolTaskIntent" i ON i.id = r.id WHERE r.id = $1 AND r."ownerId" = $2`, [input.requestId, actor.ownerId])).rows[0];
        if (!r) throw new ApprovalError('forbidden');
        const deny = async (code: 'conflict' | 'authority_expired') => {
          await audit(client, actor.ownerId, r.id, 'request.denied', code);
          return new ApprovalError(code); // Commit the denial, then report it outside the transaction.
        };
        if (r.intentHash !== input.intentHash) return deny('conflict');
        if (input.choice === 'withdraw') {
          if (r.decision !== 'approved') return deny('conflict');
          if (r.withdrawnAt) return;
          await client.query('UPDATE "schoolTaskRequest" SET "withdrawnAt" = clock_timestamp() WHERE id = $1', [r.id]);
          await audit(client, actor.ownerId, r.id, 'request.withdrawn');
          return;
        }
        const decision = input.choice === 'approve' ? 'approved' : 'rejected';
        // A retry returns the historical decision, never a new authorization to execute.
        if (r.decision === decision && !r.withdrawnAt) return;
        if (r.decision || r.cancelledAt) return deny('conflict');
        const s = await source(client, actor.ownerId, r.sourceId);
        const g = await grant(client, actor.ownerId, r.grantId);
        if (!allowed(s, g, r.expiresAt, await now(client))) return deny('authority_expired');
        await client.query('UPDATE "schoolTaskRequest" SET decision = $2, "decidedAt" = clock_timestamp() WHERE id = $1', [r.id, decision]);
        await audit(client, actor.ownerId, r.id, `request.${decision}`);
      });
      if (result instanceof ApprovalError) throw result;
    },
    async list(ownerId) {
      // Only closed history is bounded. Expiry or a revoked parent must not hide
      // an unrevoked grant or a consent that the owner can still withdraw.
      const grants = await pool.query<GrantRow>(`SELECT * FROM "schoolTaskGrant" WHERE "ownerId" = $1
        AND ("revokedAt" IS NULL OR id IN (
          SELECT id FROM "schoolTaskGrant" WHERE "ownerId" = $1 AND "revokedAt" IS NOT NULL
          ORDER BY "createdAt" DESC, id DESC LIMIT 100))
        ORDER BY "createdAt" DESC, id DESC`, [ownerId]);
      const rows = await pool.query<RequestRow & { ref: string; version: string; eligible: boolean; visible: boolean }>(`
        SELECT ${requestColumns}, s.ref, s.version,
          (s."revokedAt" IS NULL AND s.readable) AS visible,
          (s."revokedAt" IS NULL AND s.readable AND s."draftAllowed" AND s."createAllowed" AND
           g."revokedAt" IS NULL AND g."expiresAt" > clock_timestamp() AND r."expiresAt" > clock_timestamp() AND
           r."cancelledAt" IS NULL AND r."withdrawnAt" IS NULL AND r.decision IS DISTINCT FROM 'rejected') AS eligible
        FROM "schoolTaskRequest" r JOIN "schoolTaskIntent" i ON i.id = r.id
        JOIN "schoolTaskSource" s ON s.id = i."sourceId" JOIN "schoolTaskGrant" g ON g.id = i."grantId"
        WHERE r."ownerId" = $1 AND (
          (r."cancelledAt" IS NULL AND r."withdrawnAt" IS NULL AND r.decision IS DISTINCT FROM 'rejected')
          OR r.id IN (
            SELECT h.id FROM "schoolTaskRequest" h JOIN "schoolTaskIntent" hi ON hi.id = h.id
            WHERE h."ownerId" = $1 AND (h."cancelledAt" IS NOT NULL OR h."withdrawnAt" IS NOT NULL OR h.decision = 'rejected')
            ORDER BY hi."createdAt" DESC, hi.id DESC LIMIT 100))
        ORDER BY i."createdAt" DESC, i.id DESC`, [ownerId]);
      // Grants are rendered inside their source card. Include parents of every
      // selected grant/request even if those sources are outside revoked history.
      const sourceIds = [...new Set([...grants.rows, ...rows.rows].map(row => row.sourceId))];
      const sources = await pool.query<SourceRow>(`SELECT * FROM "schoolTaskSource" WHERE "ownerId" = $1
        AND ("revokedAt" IS NULL OR id = ANY($2::uuid[]) OR id IN (
          SELECT id FROM "schoolTaskSource" WHERE "ownerId" = $1 AND "revokedAt" IS NOT NULL
          ORDER BY "revokedAt" DESC, id DESC LIMIT 100))
        ORDER BY ref, version, id`, [ownerId, sourceIds]);
      const events = await pool.query<AuthorityEvent & { createdAt: Date }>(`SELECT id, "eventType", "subjectId", reason, "createdAt"
        FROM "authorityAuditEvent" WHERE "ownerId" = $1 ORDER BY "createdAt" DESC, id DESC LIMIT 100`, [ownerId]);
      const requests: ApprovalView[] = rows.rows.map(r => ({ id: r.id, intentId: r.id, ownerId, intentHash: r.intentHash,
        title: r.visible ? r.title : 'Obsah zdroje byl odvolán', dueDate: r.visible ? r.dueDate : null,
        sourceRef: r.ref, sourceVersion: r.version, revision: r.revision, grantId: r.grantId,
        decision: r.decision, decidedAt: r.decidedAt?.toISOString() ?? null,
        withdrawnAt: r.withdrawnAt?.toISOString() ?? null, cancelledAt: r.cancelledAt?.toISOString() ?? null,
        expiresAt: r.expiresAt.toISOString(), eligible: r.eligible }));
      return { sources: sources.rows.map(s => ({ id: s.id, ref: s.ref, version: s.version, body: s.readable && !s.revokedAt ? s.body : null, revoked: !!s.revokedAt,
        usable: !s.revokedAt && s.readable && s.draftAllowed && s.createAllowed })),
      grants: grants.rows.map(g => ({ id: g.id, sourceId: g.sourceId, expiresAt: g.expiresAt.toISOString(), revoked: !!g.revokedAt })),
      requests, audit: events.rows.map(e => ({ ...e, createdAt: e.createdAt.toISOString() })) };
    },
  };
}

/** Trusted synthetic ingestion only: no HTTP export, no user/model permission fields.
 * Production ingestion and runtime identity are explicitly outside PR 1B.
 */
export function postgresSchoolTaskPreparation(pool: Pool) {
  return {
    async registerSource(ownerId: string, input: { ref: string; version: string; body: string;
      readable: boolean; draftAllowed: boolean; createAllowed: boolean }) {
      return transaction(pool, ownerId, null, async client => {
        const prior = (await client.query<SourceRow>('SELECT * FROM "schoolTaskSource" WHERE "ownerId" = $1 AND ref = $2 AND version = $3',
          [ownerId, input.ref, input.version])).rows[0];
        if (prior) {
          if (['body', 'readable', 'draftAllowed', 'createAllowed'].some(key => prior[key as keyof SourceRow] !== input[key as keyof typeof input])) {
            throw new ApprovalError('conflict');
          }
          return prior.id;
        }
        const id = randomUUID();
        await client.query(`INSERT INTO "schoolTaskSource" (id, "ownerId", ref, version, body, readable, "draftAllowed", "createAllowed")
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, ownerId, input.ref, input.version, input.body, input.readable, input.draftAllowed, input.createAllowed]);
        await audit(client, ownerId, id, 'source.registered', 'synthetic_preparation', true);
        return id;
      });
    },
    async readContext(ownerId: string, grantId: string, intentId: string): Promise<{ context: SchoolTaskContext; body: string }> {
      const owner = await pool.query('SELECT id FROM "user" WHERE id = $1 AND role = \'admin\' AND banned IS NOT TRUE', [ownerId]);
      if (!owner.rowCount) throw new ApprovalError('forbidden');
      const g = await grant(pool, ownerId, grantId);
      const s = await source(pool, ownerId, g.sourceId);
      const version = { ref: s.ref, version: s.version };
      return { body: s.body, context: { intentId, ownerId, purpose: 'prepare_school_task_draft', grantId,
        grant: { id: g.id, ownerId, purpose: 'prepare_school_task_draft', capability: 'tasks.draft',
          destination: 'local.tasks', audience: 'owner', source: version,
          status: g.revokedAt ? 'revoked' : 'active', expiresAtMs: g.expiresAt.getTime() },
        inputs: [{ ...version, ownerId, kind: 'synthetic_school_message', readable: s.readable && !s.revokedAt,
          privateSchoolTaskDraftAllowed: s.draftAllowed && !s.revokedAt }] } };
    },
    async persist(draft: SchoolTaskDraftIntent) {
      const { ownerId, grantId, id: intentId } = draft;
      return transaction(pool, ownerId, null, async client => {
        const g = await grant(client, ownerId, grantId);
        const s = await source(client, ownerId, g.sourceId);
        const time = await now(client);
        if (!allowed(s, g, g.expiresAt, time)) throw new ApprovalError('authority_expired');
        if (draft.capability !== 'tasks.draft' || draft.operation !== 'draft' || draft.purpose !== 'prepare_school_task_draft' ||
            draft.resourceRef !== 'local.tasks' || draft.audience !== 'owner' || draft.initiatedBy !== 'assistant' ||
            draft.authorizationBasis !== 'delegated_grant' || draft.source.ref !== s.ref || draft.source.version !== s.version) {
          throw new ApprovalError('forbidden');
        }
        const parameters = parseTaskDraft(draft.parameters);
        await client.query(`INSERT INTO "schoolTaskProposal" (id, "ownerId", "sourceId") VALUES ($1,$2,$3)
          ON CONFLICT ("ownerId", "sourceId", purpose) DO NOTHING`, [randomUUID(), ownerId, s.id]);
        const proposal = (await client.query<{ id: string }>('SELECT id FROM "schoolTaskProposal" WHERE "ownerId" = $1 AND "sourceId" = $2', [ownerId, s.id])).rows[0];
        const previous = (await client.query<RequestRow>(`SELECT ${requestColumns} FROM "schoolTaskIntent" i
          JOIN "schoolTaskRequest" r ON r.id = i.id WHERE i."proposalId" = $1 ORDER BY i.revision DESC LIMIT 1`, [proposal.id])).rows[0];
        if (previous) {
          if (previous.title === parameters.title && previous.dueDate === parameters.dueDate && previous.grantId === grantId) return previous.id;
          if (previous.decision || previous.withdrawnAt || previous.cancelledAt || previous.expiresAt.getTime() <= time) throw new ApprovalError('conflict');
          await client.query('UPDATE "schoolTaskRequest" SET "cancelledAt" = clock_timestamp() WHERE id = $1', [previous.id]);
          await audit(client, ownerId, previous.id, 'request.cancelled', 'superseded', true);
        }
        const intent: SchoolTaskCreateIntent = { id: intentId, ownerId, proposalId: proposal.id, revision: (previous?.revision ?? 0) + 1,
          grantId, sourceId: s.id, sourceRef: s.ref, sourceVersion: s.version, purpose: schoolTaskEffect.purpose,
          capability: 'tasks.create', operation: 'create', resourceRef: 'local.tasks', initiatedBy: 'assistant', parameters };
        const hash = createHash('sha256').update(schoolTaskIntentEncoding(intent)).digest('hex');
        await client.query(`INSERT INTO "schoolTaskIntent" (id, "ownerId", "sourceId", "proposalId", "grantId", revision, title, "dueDate", "intentHash")
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [intentId, ownerId, s.id, proposal.id, grantId, intent.revision, parameters.title, parameters.dueDate, hash]);
        await client.query('INSERT INTO "schoolTaskRequest" (id, "ownerId", "expiresAt") VALUES ($1,$2,$3)',
          [intentId, ownerId, new Date(Math.min(g.expiresAt.getTime(), time + 60 * 60 * 1000))]);
        await audit(client, ownerId, intentId, 'intent.proposed', 'synthetic_preparation', true);
        return intentId;
      });
    },
  };
}
