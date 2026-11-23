import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { applyMigrations } from '../src/lib/auth-migrations';
import { createAuthDatabase } from './helpers/auth-database';
import { postgresTaskStore } from '../src/adapters/postgres-tasks';

async function seedSyntheticUser(pool: Pool) {
  const id = randomUUID();
  await pool.query(
    'INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, false)',
    [id, 'Synthetic migration user', `migration-${id}@example.invalid`],
  );
  return (await pool.query('SELECT * FROM "user" WHERE id = $1', [id])).rows;
}

test('concurrent first migrations serialize and record each migration exactly once', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());

  const results = await Promise.all([
    applyMigrations(database.pool),
    applyMigrations(database.pool),
    applyMigrations(database.pool),
  ]);

  assert.deepEqual(results.flat(), ['0001-auth.sql', '0002-tasks.sql', '0003-approvals.sql', '0004-school-task-execution.sql', '0005-runtime.sql', '0006-school-runtime-write-guards.sql']);
  assert.equal(results.filter(applied => applied.length > 0).length, 1);
  const history = await database.pool.query('SELECT name, checksum FROM "logosAuthMigration" ORDER BY name');
  assert.equal(history.rowCount, 6);
  assert.equal(history.rows[0].name, '0001-auth.sql');
  assert.match(history.rows[0].checksum, /^[a-f0-9]{64}$/);
  const tables = await database.pool.query(
    'SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()',
  );
  assert.deepEqual(tables.rows.map(row => row.table_name).sort(),
    ['account', 'authorityAuditEvent', 'logosAuthMigration', 'rateLimit', 'runtimeAttempt', 'runtimeAuditEvent', 'runtimePrincipal', 'runtimeRun', 'runtimeSlot', 'schoolTaskExecution', 'schoolTaskGrant', 'schoolTaskIntent', 'schoolTaskProposal', 'schoolTaskRequest', 'schoolTaskRunBinding', 'schoolTaskSource', 'session', 'task', 'taskAuditEvent', 'user', 'verification']);
});

test('upgrade from the original auth migration retains users, sessions and original checksum', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  const original = await readFile(new URL('../migrations/0001-auth.sql', import.meta.url), 'utf8');
  const checksum = createHash('sha256').update(original).digest('hex');
  await database.pool.query(original);
  await database.pool.query(`CREATE TABLE "logosAuthMigration" (
    "name" text PRIMARY KEY, "checksum" text NOT NULL, "appliedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await database.pool.query('INSERT INTO "logosAuthMigration" (name, checksum) VALUES ($1, $2)', ['0001-auth.sql', checksum]);
  const users = await seedSyntheticUser(database.pool);
  await database.pool.query(`INSERT INTO "session" (id, token, "userId", "expiresAt", "updatedAt")
    VALUES ($1, $2, $3, CURRENT_TIMESTAMP + interval '1 day', CURRENT_TIMESTAMP)`,
    [randomUUID(), randomBytes(32).toString('hex'), users[0].id]);
  const sessions = (await database.pool.query('SELECT * FROM "session"')).rows;
  const history = (await database.pool.query('SELECT * FROM "logosAuthMigration"')).rows;

  assert.deepEqual(await applyMigrations(database.pool), ['0002-tasks.sql', '0003-approvals.sql', '0004-school-task-execution.sql', '0005-runtime.sql', '0006-school-runtime-write-guards.sql']);
  assert.deepEqual(await applyMigrations(database.pool), []);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.ok(JSON.stringify((await database.pool.query('SELECT * FROM "session"')).rows) === JSON.stringify(sessions), 'upgrade must preserve sessions without printing credentials');
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" WHERE name = $1', ['0001-auth.sql'])).rows, history);
  assert.equal((await database.pool.query('SELECT count(*)::int AS count FROM "taskAuditEvent"')).rows[0].count, 0);
});

test('reapplying versioned migrations preserves user rows and migration history', async t => {
  const database = await createAuthDatabase();
  t.after(() => database.close());
  const users = await seedSyntheticUser(database.pool);
  const history = await database.pool.query('SELECT * FROM "logosAuthMigration"');

  assert.deepEqual(await applyMigrations(database.pool), []);
  assert.deepEqual(await applyMigrations(database.pool), []);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration"')).rows, history.rows);
});

test('execution upgrade preserves historical tasks, audit values, authority and checksums', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  await database.pool.query(`CREATE TABLE "logosAuthMigration" (name text PRIMARY KEY, checksum text NOT NULL,
    "appliedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  for (const name of ['0001-auth.sql', '0002-tasks.sql', '0003-approvals.sql']) {
    const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
    await database.pool.query(sql);
    await database.pool.query('INSERT INTO "logosAuthMigration" (name, checksum) VALUES ($1,$2)', [name, createHash('sha256').update(sql).digest('hex')]);
  }
  const users = await seedSyntheticUser(database.pool);
  const ownerId = users[0].id;
  const input = { title: 'Synthetic migration task', dueDate: null, idempotencyKey: randomUUID() };
  const taskId = randomUUID();
  const hash = createHash('sha256').update(JSON.stringify(['tasks.create', 1, input.title, null])).digest('hex');
  // Historical fixture uses historical SQL, never a current adapter against an old schema.
  await database.pool.query(`INSERT INTO task (id,"ownerId",title,"idempotencyKey","inputHash") VALUES ($1,$2,$3,$4,$5)`,
    [taskId, ownerId, input.title, input.idempotencyKey, hash]);
  await database.pool.query(`INSERT INTO "taskAuditEvent" (id,"correlationId","actorId","taskId","eventType",operation,status,"authorizationBasis")
    VALUES ($1,$2,$3,$4,'task.created','tasks.create','succeeded','direct_user_command')`, [randomUUID(), randomUUID(), ownerId, taskId]);
  const taskRows = (await database.pool.query('SELECT * FROM task')).rows;
  const auditRows = (await database.pool.query('SELECT * FROM "taskAuditEvent"')).rows;
  const history = (await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows;
  const sourceId = randomUUID(), grantId = randomUUID(), proposalId = randomUUID();
  await database.pool.query(`INSERT INTO "schoolTaskSource" (id,"ownerId",ref,version,body,readable,"draftAllowed","createAllowed")
    VALUES ($1,$2,'synthetic/migration','v1','synthetic',true,true,true)`, [sourceId, ownerId]);
  await database.pool.query(`INSERT INTO "schoolTaskGrant" (id,"ownerId","sourceId","idempotencyKey","expiresAt")
    VALUES ($1,$2,$3,$4,clock_timestamp()+interval '1 day')`, [grantId, ownerId, sourceId, randomUUID()]);
  await database.pool.query(`INSERT INTO "schoolTaskProposal" (id,"ownerId","sourceId") VALUES ($1,$2,$3)`, [proposalId, ownerId, sourceId]);
  for (const [index, state] of ['pending', 'approved', 'rejected', 'withdrawn', 'cancelled', 'expired'].entries()) {
    const id = randomUUID();
    const decision = state === 'withdrawn' ? 'approved' : ['approved','rejected'].includes(state) ? state : null;
    await database.pool.query(`INSERT INTO "schoolTaskIntent" (id,"ownerId","sourceId","proposalId","grantId",revision,title,"intentHash")
      VALUES ($1,$2,$3,$4,$5,$6,'synthetic',$7)`, [id, ownerId, sourceId, proposalId, grantId, index+1, 'a'.repeat(64)]);
    await database.pool.query(`INSERT INTO "schoolTaskRequest" (id,"ownerId","expiresAt",decision,"decidedAt")
      VALUES ($1,$2,clock_timestamp()+$4::interval,$3,CASE WHEN $3::text IS NULL THEN NULL ELSE clock_timestamp() END)`, [id, ownerId, decision, state === 'expired' ? '-1 second' : '1 hour']);
    if (state === 'withdrawn') await database.pool.query('UPDATE "schoolTaskRequest" SET "withdrawnAt"=clock_timestamp() WHERE id=$1', [id]);
    if (state === 'cancelled') await database.pool.query('UPDATE "schoolTaskRequest" SET "cancelledAt"=clock_timestamp() WHERE id=$1', [id]);
  }
  await database.pool.query('UPDATE "schoolTaskSource" SET "revokedAt"=clock_timestamp() WHERE id=$1', [sourceId]);
  await database.pool.query('UPDATE "schoolTaskGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1', [grantId]);
  const tables = ['schoolTaskSource','schoolTaskGrant','schoolTaskProposal','schoolTaskIntent','schoolTaskRequest'];
  const snapshots = await Promise.all(tables.map(name => database.pool.query(`SELECT * FROM "${name}" ORDER BY id`)));
  assert.deepEqual(await applyMigrations(database.pool), ['0004-school-task-execution.sql', '0005-runtime.sql', '0006-school-runtime-write-guards.sql']);
  assert.deepEqual(await applyMigrations(database.pool), []);
  assert.deepEqual((await database.pool.query('SELECT * FROM task')).rows.map(({ idempotencyScope, ...row }) => {
    assert.equal(idempotencyScope, 'direct_user_command'); return row;
  }), taskRows);
  assert.deepEqual((await database.pool.query('SELECT * FROM "taskAuditEvent"')).rows.map(({ actorKind, executionId, ...row }) => {
    assert.equal(actorKind, 'user'); assert.equal(executionId, null); return row;
  }), auditRows);
  for (const [i,name] of tables.entries()) assert.deepEqual((await database.pool.query(`SELECT * FROM "${name}" ORDER BY id`)).rows, snapshots[i].rows);
  await database.pool.query(`INSERT INTO "runtimePrincipal"(login,kind) VALUES (session_user,'fixture') ON CONFLICT DO NOTHING`);
  const store = postgresTaskStore(database.pool);
  assert.equal((await store.create(ownerId, input)).id, taskId);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" WHERE name <> ALL($1::text[]) ORDER BY name', [['0004-school-task-execution.sql', '0005-runtime.sql', '0006-school-runtime-write-guards.sql']])).rows, history);
  await assert.rejects(database.pool.query('UPDATE "taskAuditEvent" SET status = \'succeeded\''), /append-only/);
});

test('a changed migration checksum is rejected without modifying users or history', async t => {
  const database = await createAuthDatabase();
  t.after(() => database.close());
  const users = await seedSyntheticUser(database.pool);
  await database.pool.query('UPDATE "logosAuthMigration" SET checksum = $1', ['0'.repeat(64)]);
  const history = await database.pool.query('SELECT * FROM "logosAuthMigration"');

  await assert.rejects(applyMigrations(database.pool), /migration history does not match/);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration"')).rows, history.rows);
});

test('an unknown migration history entry rejects an older checkout without data loss', async t => {
  const database = await createAuthDatabase();
  t.after(() => database.close());
  const users = await seedSyntheticUser(database.pool);
  await database.pool.query(
    'INSERT INTO "logosAuthMigration" (name, checksum) VALUES ($1, $2)',
    ['9999-unknown.sql', '0'.repeat(64)],
  );
  const history = await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name');

  await assert.rejects(applyMigrations(database.pool), /migration history does not match/);
  assert.deepEqual((await database.pool.query('SELECT * FROM "user"')).rows, users);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows, history.rows);
});

test('unversioned auth tables are preserved and migration bookkeeping is rolled back', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  await database.pool.query('CREATE TABLE "user" (id text PRIMARY KEY)');
  const id = randomUUID();
  await database.pool.query('INSERT INTO "user" (id) VALUES ($1)', [id]);

  await assert.rejects(applyMigrations(database.pool), /Unversioned auth tables already exist/);
  assert.deepEqual((await database.pool.query('SELECT id FROM "user"')).rows, [{ id }]);
  const tables = await database.pool.query(
    'SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()',
  );
  assert.deepEqual(tables.rows, [{ table_name: 'user' }]);
});


test('failed execution migration rolls back preceding DDL and leaves historical schema intact', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  await database.pool.query(`CREATE TABLE "logosAuthMigration" (name text PRIMARY KEY, checksum text NOT NULL,
    "appliedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  for (const name of ['0001-auth.sql','0002-tasks.sql','0003-approvals.sql']) {
    const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
    await database.pool.query(sql);
    await database.pool.query('INSERT INTO "logosAuthMigration" (name,checksum) VALUES ($1,$2)', [name,createHash('sha256').update(sql).digest('hex')]);
  }
  // Deliberately incompatible synthetic schema; the runner must not partially upgrade it.
  await database.pool.query('CREATE TABLE "schoolTaskExecution" (id text)');
  await assert.rejects(applyMigrations(database.pool), /already exists/);
  assert.equal((await database.pool.query(`SELECT count(*)::int n FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='task' AND column_name='idempotencyScope'`)).rows[0].n, 0);
  assert.equal((await database.pool.query('SELECT count(*)::int n FROM "logosAuthMigration"')).rows[0].n, 3);
});

test('task-era upgrade still preserves pre-approval tasks and direct idempotence', async t => {
  const database = await createAuthDatabase({ migrate: false });
  t.after(() => database.close());
  await database.pool.query(`CREATE TABLE "logosAuthMigration" (name text PRIMARY KEY, checksum text NOT NULL,
    "appliedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  for (const name of ['0001-auth.sql', '0002-tasks.sql']) {
    const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
    await database.pool.query(sql);
    await database.pool.query('INSERT INTO "logosAuthMigration" (name,checksum) VALUES ($1,$2)', [name, createHash('sha256').update(sql).digest('hex')]);
  }
  const [user] = await seedSyntheticUser(database.pool);
  const input = { title: 'Synthetic pre-approval task', dueDate: null, idempotencyKey: randomUUID() };
  const taskId = randomUUID();
  const hash = createHash('sha256').update(JSON.stringify(['tasks.create', 1, input.title, null])).digest('hex');
  await database.pool.query(`INSERT INTO task (id,"ownerId",title,"idempotencyKey","inputHash") VALUES ($1,$2,$3,$4,$5)`, [taskId,user.id,input.title,input.idempotencyKey,hash]);
  await database.pool.query(`INSERT INTO "taskAuditEvent" (id,"correlationId","actorId","taskId","eventType",operation,status,"authorizationBasis")
    VALUES ($1,$2,$3,$4,'task.created','tasks.create','succeeded','direct_user_command')`, [randomUUID(),randomUUID(),user.id,taskId]);
  const audit = (await database.pool.query('SELECT * FROM "taskAuditEvent"')).rows;
  const history = (await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows;
  assert.deepEqual(await applyMigrations(database.pool), ['0003-approvals.sql','0004-school-task-execution.sql', '0005-runtime.sql', '0006-school-runtime-write-guards.sql']);
  assert.deepEqual((await database.pool.query('SELECT * FROM "taskAuditEvent"')).rows.map(row => {
    const original = { ...row }; delete original.actorKind; delete original.executionId; return original;
  }), audit);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" WHERE name=ANY($1::text[]) ORDER BY name', [['0001-auth.sql','0002-tasks.sql']])).rows, history);
  await database.pool.query(`INSERT INTO "runtimePrincipal"(login,kind) VALUES (session_user,'fixture') ON CONFLICT DO NOTHING`);
  const store = postgresTaskStore(database.pool);
  assert.equal((await store.create(user.id,input)).id, taskId);
  assert.equal((await store.listAudit(user.id))[0].authorizationBasis, 'direct_user_command');
  await assert.rejects(database.pool.query('UPDATE "taskAuditEvent" SET status=\'succeeded\''), /append-only/);
});

test('0005 failure rolls back runtime DDL without changing 0004 or its history',async t=> {
  const database=await createAuthDatabase({migrate:false});t.after(()=>database.close());
  await database.pool.query('CREATE TABLE "logosAuthMigration"(name text PRIMARY KEY,checksum text NOT NULL,"appliedAt" timestamptz NOT NULL DEFAULT clock_timestamp())');
  for(const name of ['0001-auth.sql','0002-tasks.sql','0003-approvals.sql','0004-school-task-execution.sql']) {
    const sql=await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8');await database.pool.query(sql);
    await database.pool.query('INSERT INTO "logosAuthMigration"(name,checksum) VALUES ($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
  }
  await database.pool.query('CREATE TABLE "runtimeSlot"(id integer)');
  const history=(await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows;
  await assert.rejects(applyMigrations(database.pool),/already exists/);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows,history);
  assert.equal((await database.pool.query(`SELECT to_regclass('"runtimeRun"') AS relation`)).rows[0].relation,null);
  assert.equal((await database.pool.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='schoolTaskExecution' AND column_name='runId'`)).rows[0].n,0);
});

test('0004 completed effects and both audits survive 0005 byte-for-byte without invented runtime history',async t=> {
  const database=await createAuthDatabase({migrate:false});t.after(()=>database.close());
  await database.pool.query('CREATE TABLE "logosAuthMigration"(name text PRIMARY KEY,checksum text NOT NULL,"appliedAt" timestamptz NOT NULL DEFAULT clock_timestamp())');
  for(const name of ['0001-auth.sql','0002-tasks.sql','0003-approvals.sql','0004-school-task-execution.sql']) {
    const sql=await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8');await database.pool.query(sql);
    await database.pool.query('INSERT INTO "logosAuthMigration"(name,checksum) VALUES ($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
  }
  const owner=randomUUID(),source=randomUUID(),grant=randomUUID(),proposal=randomUUID(),request=randomUUID(),task=randomUUID(),effect=randomUUID();
  const client=await database.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO "user"(id,name,email,"emailVerified",role) VALUES ($1,'Synthetic','historic@example.invalid',false,'admin')`,[owner]);
    await client.query(`INSERT INTO "schoolTaskSource"(id,"ownerId",ref,version,body,readable,"draftAllowed","createAllowed") VALUES ($1,$2,'synthetic/historic','1','synthetic',true,true,true)`,[source,owner]);
    await client.query(`INSERT INTO "schoolTaskGrant"(id,"ownerId","sourceId","idempotencyKey","expiresAt") VALUES ($1,$2,$3,$4,clock_timestamp()+interval '1 hour')`,[grant,owner,source,randomUUID()]);
    await client.query('INSERT INTO "schoolTaskProposal"(id,"ownerId","sourceId") VALUES ($1,$2,$3)',[proposal,owner,source]);
    await client.query(`INSERT INTO "schoolTaskIntent"(id,"ownerId","sourceId","proposalId","grantId",revision,title,"intentHash") VALUES ($1,$2,$3,$4,$5,1,'Historic synthetic',$6)`,[request,owner,source,proposal,grant,'a'.repeat(64)]);
    await client.query(`INSERT INTO "schoolTaskRequest"(id,"ownerId","expiresAt",decision,"decidedAt") VALUES ($1,$2,clock_timestamp()+interval '1 hour','approved',clock_timestamp())`,[request,owner]);
    await client.query(`INSERT INTO task(id,"ownerId",title,"idempotencyScope","idempotencyKey","inputHash") VALUES ($1,$2,'Historic synthetic','school_task_proposal',$3,$4)`,[task,owner,proposal,'a'.repeat(64)]);
    await client.query(`INSERT INTO "schoolTaskExecution"(id,"ownerId","sourceId","proposalId","grantId","requestId","taskId","executorId") VALUES ($1,$2,$3,$4,$5,$6,$7,'historical-test')`,[effect,owner,source,proposal,grant,request,task]);
    await client.query(`INSERT INTO "taskAuditEvent"(id,"correlationId","actorId","actorKind","taskId","actionRequestId","executionId","eventType",operation,status,"authorizationBasis") VALUES ($1,$2,NULL,'application',$3,$4,$2,'task.created','tasks.create','succeeded','delegated_grant')`,[randomUUID(),effect,task,request]);
    await client.query(`INSERT INTO "authorityAuditEvent"(id,"ownerId","actorKind","eventType","subjectId","correlationId",reason,"executionId") VALUES ($1,$2,'application','execution.succeeded',$3,$4,'approved_effect',$4)`,[randomUUID(),owner,request,effect]);
    await client.query('COMMIT');
  }finally{await client.query('ROLLBACK');client.release();}
  const tables=['task','taskAuditEvent','authorityAuditEvent','schoolTaskExecution'];
  const before=await Promise.all(tables.map(table=>database.pool.query(`SELECT * FROM "${table}"`)));
  const history=(await database.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows;
  assert.deepEqual(await applyMigrations(database.pool),['0005-runtime.sql', '0006-school-runtime-write-guards.sql']);
  for(const [index,table] of tables.entries()) {
    const rows=(await database.pool.query(`SELECT * FROM "${table}"`)).rows.map(row=> {
      if(table==='schoolTaskExecution'){assert.equal(row.runId,null);assert.equal(row.generation,null);delete row.runId;delete row.generation;}
      return row;
    });
    assert.deepEqual(rows,before[index].rows);
  }
  assert.equal((await database.pool.query('SELECT count(*)::int AS n FROM "runtimeRun"')).rows[0].n,0);
  assert.deepEqual((await database.pool.query('SELECT * FROM "logosAuthMigration" WHERE name NOT IN (\'0005-runtime.sql\',\'0006-school-runtime-write-guards.sql\') ORDER BY name')).rows,history);
});


test('0005 to 0006 upgrade is atomic, repeatable and retains existing history',async t=> {
  const db=await createAuthDatabase({migrate:false});t.after(()=>db.close());
  await db.pool.query('CREATE TABLE "logosAuthMigration"(name text PRIMARY KEY,checksum text NOT NULL,"appliedAt" timestamptz NOT NULL DEFAULT clock_timestamp())');
  for(const name of ['0001-auth.sql','0002-tasks.sql','0003-approvals.sql','0004-school-task-execution.sql','0005-runtime.sql']) {
    const sql=await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8');
    await db.pool.query(sql.replaceAll('__LOGOS_SCHEMA__','"'+db.schema+'"'));
    await db.pool.query('INSERT INTO "logosAuthMigration"(name,checksum) VALUES ($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
  }
  const history=(await db.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows;
  await db.pool.query(`CREATE TRIGGER "schoolTaskIntent_runtime_write" BEFORE INSERT ON "schoolTaskIntent" FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record()`);
  await assert.rejects(applyMigrations(db.pool),/already exists/);
  assert.equal((await db.pool.query("SELECT to_regprocedure('logos_worker_preparation_complete()') AS fn")).rows[0].fn,null);
  assert.deepEqual((await db.pool.query('SELECT * FROM "logosAuthMigration" ORDER BY name')).rows,history);
  await db.pool.query('DROP TRIGGER "schoolTaskIntent_runtime_write" ON "schoolTaskIntent"');
  assert.deepEqual(await applyMigrations(db.pool),['0006-school-runtime-write-guards.sql']);
  assert.deepEqual(await applyMigrations(db.pool),[]);
  assert.deepEqual((await db.pool.query(`SELECT * FROM "logosAuthMigration" WHERE name<>'0006-school-runtime-write-guards.sql' ORDER BY name`)).rows,history);
});
