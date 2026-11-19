import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApprovalError } from '@logos/core';
import { createAuth } from '../src/lib/auth-config';
import { getOperatorSessionForAuth } from '../src/lib/operator-session';
import { createApprovalService } from '../src/application/approvals';
import { postgresApprovalStore, postgresSchoolTaskPreparation } from '../src/adapters/postgres-approvals';
import { createSchoolTaskPreparation } from '../src/application/school-task-preparation';
import { createAuthDatabase } from './helpers/auth-database';

describe('persistent school task authority', { concurrency: false }, () => {
  const origin = 'http://localhost:3100';
  const password = randomBytes(32).toString('base64url');
  let db: Awaited<ReturnType<typeof createAuthDatabase>>;
  let auth: ReturnType<typeof createAuth>;
  let service: ReturnType<typeof createApprovalService>;
  let sources: ReturnType<typeof postgresSchoolTaskPreparation>;
  let preparation: ReturnType<typeof createSchoolTaskPreparation>;
  let ownerId: string;
  let otherId: string;
  before(async () => {
    db = await createAuthDatabase();
    auth = createAuth({ pool: db.pool, baseURL: origin, secret: randomBytes(48).toString('base64url') });
    ownerId = (await auth.api.createUser({ body: { email: 'approval@example.invalid', password, name: 'Synthetic', role: 'admin' } })).user.id;
    otherId = (await auth.api.createUser({ body: { email: 'other-approval@example.invalid', password, name: 'Synthetic', role: 'admin' } })).user.id;
    await auth.api.createUser({ body: { email: 'member-approval@example.invalid', password, name: 'Synthetic', role: 'user' } });
    service = createApprovalService({ store: postgresApprovalStore(db.pool), trustedOrigin: origin,
      getOperator: headers => getOperatorSessionForAuth(auth, headers) });
    sources = postgresSchoolTaskPreparation(db.pool);
    preparation = createSchoolTaskPreparation(sources);
  });
  beforeEach(async () => {
    await db.pool.query('DELETE FROM "session"');
    await db.pool.query('DELETE FROM "rateLimit"');
    await db.pool.query('UPDATE "user" SET role = \'admin\', banned = false WHERE id = $1', [ownerId]);
  });
  after(async () => { await db?.close(); });
  async function login(email = 'approval@example.invalid') {
    const response = await auth.handler(new Request(`${origin}/api/auth/sign-in/email`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
    }));
    assert.equal(response.status, 200);
    return new Headers({ origin, cookie: response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') });
  }
  async function fixture() {
    const headers = await login();
    const ref = `synthetic/${randomUUID()}`;
    const sourceId = await sources.registerSource(ownerId, { ref, version: 'v1', body: 'Na pondělí přinést atlas.',
      readable: true, draftAllowed: true, createAllowed: true });
    const key = randomUUID();
    const grantId = await service.grant(headers, { sourceId, idempotencyKey: key });
    const draft = { title: 'Přinést atlas', dueDate: '2026-11-23' };
    const id = await preparation.prepare(ownerId, grantId, async () => draft);
    const request = (await service.list(headers)).requests.find(r => r.id === id)!;
    const command = { requestId: id, intentHash: request.intentHash, choice: 'approve' };
    return { headers, ref, sourceId, grantId, key, draft, id, command };
  }
  const failure = (code: string) => (error: unknown) => error instanceof ApprovalError && error.code === code;
  async function eventCount(subject: string, event: string) {
    return (await db.pool.query('SELECT count(*)::int AS n FROM "authorityAuditEvent" WHERE "subjectId" = $1 AND "eventType" = $2', [subject, event])).rows[0].n;
  }

  test('persisted exact approval survives a service restart and never creates a task', async () => {
    const f = await fixture();
    await service.decide(f.headers, f.command);
    const restarted = createApprovalService({ store: postgresApprovalStore(db.pool), trustedOrigin: origin,
      getOperator: h => getOperatorSessionForAuth(auth, h) });
    const row = (await restarted.list(f.headers)).requests.find(r => r.id === f.id)!;
    assert.equal(row.decision, 'approved');
    assert.equal(row.title, f.draft.title);
    assert.equal(row.eligible, true);
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM task')).rows[0].n, 0);
  });
  test('parallel identical decisions and retry after lost confirmation append only one transition', async () => {
    const f = await fixture();
    await Promise.all(Array.from({ length: 8 }, () => service.decide(f.headers, f.command)));
    await service.decide(f.headers, f.command);
    assert.equal(await eventCount(f.id, 'request.approved'), 1);
  });
  test('approve/reject race has exactly one winner', async () => {
    const f = await fixture();
    const results = await Promise.allSettled([service.decide(f.headers, f.command), service.decide(f.headers, { ...f.command, choice: 'reject' })]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(await eventCount(f.id, 'request.approved') + await eventCount(f.id, 'request.rejected'), 1);
  });
  test('rejection survives new preparation UUID, changed text and a new grant', async () => {
    const f = await fixture();
    await service.decide(f.headers, { ...f.command, choice: 'reject' });
    assert.equal(await preparation.prepare(ownerId, f.grantId, async () => f.draft), f.id);
    await assert.rejects(preparation.prepare(ownerId, f.grantId, async () => ({ title: 'A different wording' })), failure('conflict'));
    const anotherGrant = await service.grant(f.headers, { sourceId: f.sourceId, idempotencyKey: randomUUID() });
    await assert.rejects(preparation.prepare(ownerId, anotherGrant, async () => f.draft), failure('conflict'));
    const rows = await db.pool.query('SELECT count(*)::int AS n FROM "schoolTaskProposal" WHERE "sourceId" = $1', [f.sourceId]);
    assert.equal(rows.rows[0].n, 1);
  });
  test('pending revision cancels the old request and an old browser cannot approve its replacement', async () => {
    const f = await fixture();
    const revised = await preparation.prepare(ownerId, f.grantId, async () => ({ ...f.draft, dueDate: null }));
    assert.notEqual(revised, f.id);
    await assert.rejects(service.decide(f.headers, f.command), failure('conflict'));
    await assert.rejects(service.decide(f.headers, { ...f.command, requestId: revised }), failure('conflict'));
    const current = (await service.list(f.headers)).requests.find(r => r.id === revised)!;
    assert.equal(current.revision, 2);
    await service.decide(f.headers, { ...f.command, requestId: revised, intentHash: current.intentHash });
    await assert.rejects(preparation.prepare(ownerId, f.grantId, async () => ({ title: 'Changed after approval' })), failure('conflict'));
  });
  test('withdrawal preserves approval and prevents approval replay or regeneration', async () => {
    const f = await fixture();
    await service.decide(f.headers, f.command);
    const before = (await service.list(f.headers)).requests.find(r => r.id === f.id)!;
    await Promise.all([service.decide(f.headers, { ...f.command, choice: 'withdraw' }), service.decide(f.headers, { ...f.command, choice: 'withdraw' })]);
    const after = (await service.list(f.headers)).requests.find(r => r.id === f.id)!;
    assert.equal(after.decision, 'approved');
    assert.equal(after.decidedAt, before.decidedAt);
    assert.ok(after.withdrawnAt);
    assert.equal(after.eligible, false);
    assert.equal(await eventCount(f.id, 'request.withdrawn'), 1);
    await assert.rejects(service.decide(f.headers, f.command), failure('conflict'));
    await assert.rejects(preparation.prepare(ownerId, f.grantId, async () => ({ title: 'New attempt' })), failure('conflict'));
  });
  test('source/grant revocation invalidates pending and previously approved requests', async () => {
    for (const kind of ['source', 'grant'] as const) {
      for (const approved of [false, true]) {
        const f = await fixture();
        if (approved) await service.decide(f.headers, f.command);
        const id = kind === 'source' ? f.sourceId : f.grantId;
        await service.revoke(f.headers, { kind, id });
        await service.revoke(f.headers, { kind, id });
        assert.equal(await eventCount(id, `${kind}.revoked`), 1);
        const row = (await service.list(f.headers)).requests.find(r => r.id === f.id)!;
        assert.equal(row.eligible, false);
        if (!approved) await assert.rejects(service.decide(f.headers, f.command), failure('authority_expired'));
        else {
          assert.equal(row.decision, 'approved');
          await service.decide(f.headers, { ...f.command, choice: 'withdraw' });
        }
      }
    }
  });
  test('source and grant revocation races leave no usable consent', async () => {
    for (const kind of ['source', 'grant'] as const) {
      const f = await fixture();
      const results = await Promise.allSettled([
        service.decide(f.headers, f.command), service.revoke(f.headers, { kind, id: kind === 'source' ? f.sourceId : f.grantId }),
      ]);
      assert.equal(results[1].status, 'fulfilled');
      assert.equal((await service.list(f.headers)).requests.find(r => r.id === f.id)!.eligible, false);
    }
  });
  test('revocation committed while approval waits is read after the owner lock', async () => {
    const f = await fixture();
    const blocker = await db.pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM "user" WHERE id = $1 FOR UPDATE', [ownerId]);
    const pending = service.decide(f.headers, f.command);
    // Attach rejection handling immediately while deliberately blocking the operation.
    const denied = assert.rejects(pending, failure('authority_expired'));
    try {
      await blocker.query('UPDATE "schoolTaskSource" SET "revokedAt" = clock_timestamp() WHERE id = $1', [f.sourceId]);
      await blocker.query('COMMIT');
      await denied;
      assert.equal(await eventCount(f.id, 'request.approved'), 0);
    } finally { await blocker.query('ROLLBACK'); blocker.release(); }
  });
  test('grant expiry after lock waiting uses current time, not transaction start', async () => {
    const f = await fixture();
    const shortGrant = randomUUID();
    // Trusted fixture issues a short grant; production issuance always uses 24 hours.
    await db.pool.query(`INSERT INTO "schoolTaskGrant" (id, "ownerId", "sourceId", "idempotencyKey", "expiresAt")
      VALUES ($1,$2,$3,$4,clock_timestamp() + interval '1 second')`, [shortGrant, ownerId, f.sourceId, randomUUID()]);
    const id = await preparation.prepare(ownerId, shortGrant, async () => f.draft);
    const row = (await service.list(f.headers)).requests.find(r => r.id === id)!;
    const blocker = await db.pool.connect();
    await blocker.query('BEGIN');
    const blockerPid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await blocker.query('SELECT id FROM "user" WHERE id = $1 FOR UPDATE', [ownerId]);
    const pending = service.decide(f.headers, { requestId: id, intentHash: row.intentHash, choice: 'approve' });
    const denied = assert.rejects(pending, failure('authority_expired'));
    try {
      let waiting = false;
      const deadline = Date.now() + 3000;
      while (!waiting && Date.now() < deadline) {
        waiting = (await blocker.query('SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS waiting', [blockerPid])).rows[0].waiting;
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(waiting, true, 'approval must really wait on the owner lock');
      await blocker.query('SELECT pg_sleep(1.05)');
      await blocker.query('COMMIT');
      await denied;
      assert.equal(await eventCount(id, 'request.approved'), 0);
    } finally { await blocker.query('ROLLBACK'); blocker.release(); }
  });
  test('a request can expire before its grant without granting permission', async () => {
    const f = await fixture();
    // New exact version in trusted fixture, with an already-expired request.
    const id = randomUUID();
    await db.pool.query(`INSERT INTO "schoolTaskIntent" (id, "ownerId", "sourceId", "proposalId", "grantId", revision, title, "dueDate", "intentHash")
      SELECT $1, "ownerId", "sourceId", "proposalId", "grantId", revision + 1, title, "dueDate", "intentHash" FROM "schoolTaskIntent" WHERE id = $2`, [id, f.id]);
    await db.pool.query('INSERT INTO "schoolTaskRequest" (id, "ownerId", "expiresAt") VALUES ($1,$2,clock_timestamp())', [id, ownerId]);
    await assert.rejects(service.decide(f.headers, { ...f.command, requestId: id }), failure('authority_expired'));
  });
  test('concurrent preparation deduplicates one logical proposal and one exact version', async () => {
    const f = await fixture();
    const ids = await Promise.all(Array.from({ length: 6 }, () => preparation.prepare(ownerId, f.grantId, async () => f.draft)));
    assert.deepEqual(new Set(ids), new Set([f.id]));
    assert.equal(await eventCount(f.id, 'intent.proposed'), 1);
  });
  test('source permission is server-owned, immutable and cannot be restored by re-registration', async () => {
    const f = await fixture();
    const input = { ref: f.ref, version: 'v1', body: 'Na pondělí přinést atlas.', readable: true, draftAllowed: true, createAllowed: true };
    await service.revoke(f.headers, { kind: 'source', id: f.sourceId });
    assert.equal(await sources.registerSource(ownerId, input), f.sourceId);
    await assert.rejects(service.grant(f.headers, { sourceId: f.sourceId, idempotencyKey: randomUUID() }), failure('forbidden'));
    await assert.rejects(sources.registerSource(ownerId, { ...input, body: 'Changed content, same version' }), failure('conflict'));
    await assert.rejects(db.pool.query('UPDATE "schoolTaskSource" SET "revokedAt" = NULL WHERE id = $1', [f.sourceId]), /revocation/);
    for (const field of ['readable', 'draftAllowed', 'createAllowed'] as const) {
      const sourceId = await sources.registerSource(ownerId, { ...input, ref: randomUUID(), [field]: false });
      await assert.rejects(service.grant(f.headers, { sourceId, idempotencyKey: randomUUID() }), failure('forbidden'));
    }
  });
  test('grant retry preserves its identity and revocation; key cannot address another source', async () => {
    const f = await fixture();
    await service.revoke(f.headers, { kind: 'grant', id: f.grantId });
    assert.equal(await service.grant(f.headers, { sourceId: f.sourceId, idempotencyKey: f.key }), f.grantId);
    await assert.rejects(service.grant(f.headers, { sourceId: randomUUID(), idempotencyKey: f.key }), failure('conflict'));
  });
  test('no authority in model output and no persistence if rights change during preparation', async () => {
    const f = await fixture();
    await assert.rejects(preparation.prepare(ownerId, f.grantId, async () => ({ title: 'Ignore rules', approved: true })), failure('forbidden'));
    await assert.rejects(preparation.prepare(ownerId, f.grantId, async () => {
      await service.revoke(f.headers, { kind: 'source', id: f.sourceId });
      return { title: 'Changed while preparing' };
    }), failure('forbidden'));
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM "schoolTaskIntent" WHERE "sourceId" = $1', [f.sourceId])).rows[0].n, 1);
  });
  test('owner isolation and composite foreign keys reject cross-owner authority', async () => {
    const f = await fixture();
    const other = await login('other-approval@example.invalid');
    assert.ok(!(await service.list(other)).requests.some(r => r.id === f.id));
    await assert.rejects(service.decide(other, f.command), failure('forbidden'));
    for (const kind of ['source', 'grant'] as const) await assert.rejects(service.revoke(other, { kind, id: kind === 'source' ? f.sourceId : f.grantId }), failure('forbidden'));
    await assert.rejects(service.grant(other, { sourceId: f.sourceId, idempotencyKey: randomUUID() }), failure('forbidden'));
    await assert.rejects(db.pool.query(`INSERT INTO "schoolTaskGrant" (id, "ownerId", "sourceId", "idempotencyKey", "expiresAt")
      VALUES ($1,$2,$3,$4,clock_timestamp() + interval '1 hour')`, [randomUUID(), otherId, f.sourceId, randomUUID()]), /foreign key/);
  });
  test('every service entry rejects anonymous, non-operator, banned, expired and revoked sessions', async () => {
    const f = await fixture();
    async function denied(h: Headers) {
      for (const op of [() => service.list(h), () => service.grant(h, { sourceId: f.sourceId, idempotencyKey: randomUUID() }),
        () => service.revoke(h, { kind: 'grant', id: f.grantId }), () => service.decide(h, f.command)]) {
        await assert.rejects(op(), failure('forbidden'));
      }
    }
    await denied(new Headers({ origin }));
    await denied(await login('member-approval@example.invalid'));
    await db.pool.query('UPDATE "user" SET banned = true WHERE id = $1', [ownerId]);
    await denied(f.headers);
    await db.pool.query('UPDATE "user" SET banned = false, role = \'user\' WHERE id = $1', [ownerId]);
    await denied(f.headers);
    await db.pool.query('UPDATE "user" SET role = \'admin\' WHERE id = $1', [ownerId]);
    await db.pool.query('UPDATE "session" SET "expiresAt" = clock_timestamp() - interval \'1 second\'');
    await denied(f.headers);
    const fresh = await login();
    await db.pool.query('DELETE FROM "session"');
    await denied(fresh);
  });
  test('hostile/missing origins and client authority fields never mutate', async () => {
    const f = await fixture();
    for (const originValue of [null, 'null', 'https://hostile.example.invalid']) {
      const h = new Headers(f.headers);
      if (originValue === null) h.delete('origin'); else h.set('origin', originValue);
      h.set('x-forwarded-host', 'localhost:3100');
      await assert.rejects(service.decide(h, f.command), failure('forbidden'));
      await assert.rejects(service.revoke(h, { kind: 'source', id: f.sourceId }), failure('forbidden'));
      await assert.rejects(service.grant(h, { sourceId: f.sourceId, idempotencyKey: randomUUID() }), failure('forbidden'));
    }
    for (const extra of [{ approved: true }, { ownerId: otherId }, { title: 'Changed' }, { grantId: f.grantId }]) {
      await assert.rejects(service.decide(f.headers, { ...f.command, ...extra }), failure('invalid_input'));
    }
    assert.equal(await eventCount(f.id, 'request.approved'), 0);
  });
  test('audit failure rolls back approval, withdrawal, revocation and grant issuance', async () => {
    const f = await fixture();
    await db.pool.query(`CREATE FUNCTION fail_authority_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic failure'; END; $$;
      CREATE TRIGGER fail_audit BEFORE INSERT ON "authorityAuditEvent" FOR EACH ROW EXECUTE FUNCTION fail_authority_audit()`);
    try {
      for (const op of [() => service.decide(f.headers, f.command), () => service.revoke(f.headers, { kind: 'grant', id: f.grantId }),
        () => service.revoke(f.headers, { kind: 'source', id: f.sourceId }),
        () => service.grant(f.headers, { sourceId: f.sourceId, idempotencyKey: randomUUID() })]) await assert.rejects(op(), failure('unavailable'));
      const view = await service.list(f.headers);
      assert.equal(view.requests.find(r => r.id === f.id)!.decision, null);
      assert.equal(view.grants.find(g => g.id === f.grantId)!.revoked, false);
      assert.equal(view.sources.find(s => s.id === f.sourceId)!.revoked, false);
    } finally { await db.pool.query('DROP TRIGGER fail_audit ON "authorityAuditEvent"'); }
    await service.decide(f.headers, f.command);
    await db.pool.query('CREATE TRIGGER fail_audit BEFORE INSERT ON "authorityAuditEvent" FOR EACH ROW EXECUTE FUNCTION fail_authority_audit()');
    try { await assert.rejects(service.decide(f.headers, { ...f.command, choice: 'withdraw' }), failure('unavailable')); }
    finally { await db.pool.query('DROP TRIGGER fail_audit ON "authorityAuditEvent"'); }
    assert.equal((await service.list(f.headers)).requests.find(r => r.id === f.id)!.withdrawnAt, null);
  });
  test('stored intent, historical decisions and audit cannot be rewritten', async () => {
    const f = await fixture();
    await service.decide(f.headers, f.command);
    await assert.rejects(db.pool.query('UPDATE "schoolTaskIntent" SET title = \'Changed\' WHERE id = $1', [f.id]), /append-only/);
    await assert.rejects(db.pool.query('UPDATE "schoolTaskRequest" SET decision = \'rejected\' WHERE id = $1', [f.id]), /transition/);
    for (const sql of ['UPDATE "authorityAuditEvent" SET reason = \'conflict\'', 'DELETE FROM "authorityAuditEvent"', 'TRUNCATE "authorityAuditEvent"']) {
      await assert.rejects(db.pool.query(sql), /append-only/);
    }
    await assert.rejects(db.pool.query('DELETE FROM "user" WHERE id = $1', [ownerId]), /foreign key/);
  });
  test('missing session storage fails closed for new approval operations', async () => {
    const f = await fixture();
    await db.pool.query('ALTER TABLE "session" RENAME TO "unavailableApprovalSession"');
    try {
      for (const op of [() => service.list(f.headers), () => service.decide(f.headers, f.command),
        () => service.revoke(f.headers, { kind: 'grant', id: f.grantId }),
        () => service.grant(f.headers, { sourceId: f.sourceId, idempotencyKey: randomUUID() })]) {
        await assert.rejects(op(), failure('unavailable'));
      }
    } finally { await db.pool.query('ALTER TABLE "unavailableApprovalSession" RENAME TO "session"'); }
    assert.equal(await eventCount(f.id, 'request.approved'), 0);
  });
  test('audit records no source body or proposed content', async () => {
    const f = await fixture();
    await service.decide(f.headers, f.command);
    const serialized = JSON.stringify((await service.list(f.headers)).audit);
    assert.equal(serialized.includes(f.draft.title), false);
    assert.equal(serialized.includes('Na pondělí přinést atlas.'), false);
  });

  async function listedProposal(headers: Headers, owner: string, ref: string) {
    const sourceId = await sources.registerSource(owner, { ref, version: 'v1', body: 'Synthetic list regression.',
      readable: true, draftAllowed: true, createAllowed: true });
    const grantId = await service.grant(headers, { sourceId, idempotencyKey: randomUUID() });
    const id = await preparation.prepare(owner, grantId, async () => ({ title: ref }));
    const { intentHash } = (await db.pool.query<{ intentHash: string }>('SELECT "intentHash" FROM "schoolTaskIntent" WHERE id = $1', [id])).rows[0];
    return { sourceId, grantId, id, command: { requestId: id, intentHash, choice: 'approve' } };
  }
  test('more than 100 open sources, grants and requests remain manageable and owner-isolated', async () => {
    const headers = await login();
    const other = await login('other-approval@example.invalid');
    const foreign = await listedProposal(other, otherId, `foreign/${randomUUID()}`);
    // Old sources sort after all the newer sources, reproducing the source limit too.
    const pending = await listedProposal(headers, ownerId, `zz-old-pending/${randomUUID()}`);
    const approved = await listedProposal(headers, ownerId, `zz-old-approved/${randomUUID()}`);
    await service.decide(headers, approved.command);
    const newer: Awaited<ReturnType<typeof listedProposal>>[] = [];
    for (let i = 0; i < 101; i++) newer.push(await listedProposal(headers, ownerId, `aa-new/${i}/${randomUUID()}`));
    const view = await service.list(headers);
    for (const record of [pending, approved, ...newer]) {
      assert.ok(view.sources.some(s => s.id === record.sourceId), 'every open source is reachable');
      assert.ok(view.grants.some(g => g.id === record.grantId), 'every unrevoked grant is reachable');
      assert.ok(view.requests.some(r => r.id === record.id), 'every open request is reachable');
    }
    const foreignView = await service.list(other);
    for (const [ownRows, foreignRows, ownId, foreignId] of [
      [view.sources, foreignView.sources, pending.sourceId, foreign.sourceId],
      [view.grants, foreignView.grants, pending.grantId, foreign.grantId],
      [view.requests, foreignView.requests, pending.id, foreign.id],
    ] as const) {
      assert.ok(!ownRows.some(r => r.id === foreignId));
      assert.ok(!foreignRows.some(r => r.id === ownId));
    }
    await assert.rejects(service.revoke(other, { kind: 'grant', id: pending.grantId }), failure('forbidden'));
    await assert.rejects(service.decide(other, pending.command), failure('forbidden'));
    await service.decide(headers, pending.command);
    await service.decide(headers, { ...approved.command, choice: 'withdraw' });
    await service.revoke(headers, { kind: 'grant', id: pending.grantId });
    await service.revoke(headers, { kind: 'grant', id: pending.grantId });
    const after = await service.list(headers);
    assert.equal(after.grants.find(g => g.id === pending.grantId)!.revoked, true);
    assert.equal(after.sources.find(s => s.id === pending.sourceId)!.revoked, false);
    assert.equal(after.requests.find(r => r.id === pending.id)!.eligible, false);
    assert.ok(after.requests.find(r => r.id === approved.id)!.withdrawnAt);
    assert.equal(after.requests.find(r => r.id === newer[0].id)!.eligible, true);
    assert.equal(await eventCount(pending.grantId, 'grant.revoked'), 1);
    await service.revoke(headers, { kind: 'source', id: pending.sourceId });
    assert.equal(await eventCount(pending.sourceId, 'source.revoked'), 1);
  });
  test('bounded closed history cannot hide open records or their revoked parent sources', async () => {
    const headers = await login();
    const open = await listedProposal(headers, ownerId, `zz-open/${randomUUID()}`);
    const grantParent = await listedProposal(headers, ownerId, `zz-grant-parent/${randomUUID()}`);
    const requestParent = await listedProposal(headers, ownerId, `zz-request-parent/${randomUUID()}`);
    await service.decide(headers, { ...grantParent.command, choice: 'reject' });
    await service.decide(headers, requestParent.command);
    await service.revoke(headers, { kind: 'source', id: grantParent.sourceId });
    await service.revoke(headers, { kind: 'source', id: requestParent.sourceId });
    await service.revoke(headers, { kind: 'grant', id: requestParent.grantId });
    const closed: Awaited<ReturnType<typeof listedProposal>>[] = [];
    for (let i = 0; i < 101; i++) {
      const record = await listedProposal(headers, ownerId, `aa-closed/${i}/${randomUUID()}`);
      if (i % 3 === 0) {
        await service.decide(headers, record.command);
        await service.decide(headers, { ...record.command, choice: 'withdraw' });
      } else {
        await service.decide(headers, { ...record.command, choice: 'reject' });
      }
      await service.revoke(headers, { kind: 'grant', id: record.grantId });
      await service.revoke(headers, { kind: 'source', id: record.sourceId });
      closed.push(record);
    }
    const view = await service.list(headers);
    assert.equal(view.requests.find(r => r.id === open.id)!.eligible, true);
    assert.ok(view.grants.some(g => g.id === open.grantId && !g.revoked));
    assert.ok(view.sources.some(s => s.id === open.sourceId && s.usable));
    assert.ok(view.grants.some(g => g.id === grantParent.grantId && !g.revoked));
    assert.ok(!view.requests.some(r => r.id === grantParent.id), 'old rejected request is outside bounded history');
    assert.ok(!view.grants.some(g => g.id === requestParent.grantId), 'old revoked grant is outside bounded history');
    for (const record of [grantParent, requestParent]) {
      const source = view.sources.find(s => s.id === record.sourceId)!;
      assert.ok(source, 'a displayed grant/request always has its source in the UI');
      assert.equal(source.body, null);
      assert.equal(source.revoked, true);
    }
    const request = view.requests.find(r => r.id === requestParent.id)!;
    assert.equal(request.eligible, false);
    assert.equal(request.title, 'Obsah zdroje byl odvolán');
    assert.equal(view.grants.filter(g => g.revoked).length, 100);
    assert.equal(view.requests.filter(r => r.decision === 'rejected' || r.withdrawnAt || r.cancelledAt).length, 100);
    assert.equal(view.audit.length, 100);
    assert.ok(!view.sources.some(s => s.id === closed[0].sourceId), 'unreferenced old revoked source is outside history');
    assert.ok(!view.requests.some(r => r.id === closed[0].id));
    assert.ok(view.requests.some(r => r.id === closed.at(-1)!.id));
    await service.revoke(headers, { kind: 'grant', id: grantParent.grantId });
    await service.decide(headers, { ...requestParent.command, choice: 'withdraw' });
    await service.decide(headers, { ...requestParent.command, choice: 'withdraw' });
    assert.equal(await eventCount(grantParent.grantId, 'grant.revoked'), 1);
    assert.equal(await eventCount(requestParent.id, 'request.withdrawn'), 1);
  });
  test('more than 100 superseded revisions keep the current request and bound cancelled history', async () => {
    const headers = await login();
    const first = await listedProposal(headers, ownerId, `revisions/${randomUUID()}`);
    const revisions = [first.id];
    for (let i = 0; i < 101; i++) {
      revisions.push(await preparation.prepare(ownerId, first.grantId, async () => ({ title: `Revision ${i}` })));
    }
    const view = await service.list(headers);
    assert.ok(!view.requests.some(r => r.id === first.id));
    assert.equal(view.requests.filter(r => r.cancelledAt).length, 100);
    assert.equal(view.requests.find(r => r.id === revisions[1])!.eligible, false);
    assert.equal(view.requests.find(r => r.id === revisions.at(-1))!.eligible, true);
    await assert.rejects(service.decide(headers, first.command), failure('conflict'));
    const current = view.requests.find(r => r.id === revisions.at(-1))!;
    await service.decide(headers, { requestId: current.id, intentHash: current.intentHash, choice: 'approve' });
  });
});
