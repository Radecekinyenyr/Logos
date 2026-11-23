import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { createAuthDatabase, validateTestDatabaseURL } from './auth-database';

const ident = (name: string) => '"' + name.replaceAll('"', '""') + '"';
/** Cluster roles: use ONLY the dedicated disposable PostgreSQL described in RUNTIME.md. */
export async function createRuntimeDatabase(existing?: Awaited<ReturnType<typeof createAuthDatabase>>, testURL=process.env.TEST_DATABASE_URL) {
  const db = existing ?? await createAuthDatabase();
  const stem = 'logos_rt_' + randomUUID().replaceAll('-', '');
  const workerLogin = stem + '_w';
  const webLogin = stem + '_web';
  const lockOwner = stem + '_lock';
  const workerPassword = randomBytes(32).toString('hex');
  const webPassword = randomBytes(32).toString('hex');
  const passwordFor = (login: string) => login === workerLogin ? workerPassword : webPassword;
  const connection = new URL(validateTestDatabaseURL(testURL));
  const connect = (user: string) => {
    const url = new URL(connection); url.username = user; url.password = passwordFor(user);
    return new Pool({ connectionString: url.toString(), options: `-c search_path=${db.schema}`, max: 8, connectionTimeoutMillis: 5000 });
  };
  const worker = connect(workerLogin);
  const web = connect(webLogin);
  try {
    // Hex-only generated credentials are never logged or passed to child argv.
    for (const role of [workerLogin, webLogin]) await db.pool.query(`CREATE ROLE ${ident(role)} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${passwordFor(role)}'`);
    await db.pool.query(`CREATE ROLE ${ident(lockOwner)} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
    const sql = (await readFile(new URL('../../scripts/runtime-role.sql', import.meta.url), 'utf8'))
      .replaceAll('DATABASE_NAME', ident(connection.pathname.slice(1))).replaceAll('SCHEMA_NAME', ident(db.schema)).replaceAll('WORKER_LOGIN', ident(workerLogin))
      .replaceAll('WEB_LOGIN', ident(webLogin)).replaceAll('LOCK_OWNER', ident(lockOwner));
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO "runtimePrincipal"(login,kind) VALUES ($1,\'worker\'),($2,\'web\')', [workerLogin, webLogin]);
      await client.query(sql);
      // Explicit interactive fixture role: real services, no runtime mutation bypass.
      await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON "user","session","account","verification","rateLimit" TO ${ident(webLogin)}`);
      await client.query(`GRANT SELECT,INSERT ON "schoolTaskSource","schoolTaskGrant","authorityAuditEvent",task,"taskAuditEvent","schoolTaskIntent","schoolTaskProposal","schoolTaskRequest","schoolTaskExecution" TO ${ident(webLogin)}`);
      await client.query(`GRANT UPDATE ("revokedAt") ON "schoolTaskSource","schoolTaskGrant" TO ${ident(webLogin)}`);
      await client.query(`GRANT UPDATE (decision,"decidedAt","withdrawnAt") ON "schoolTaskRequest" TO ${ident(webLogin)}`);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  } catch (error) {
    await worker.end(); await web.end();
    for (const role of [workerLogin, webLogin, lockOwner]) {
      if ((await db.pool.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount) {
        await db.pool.query(`DROP OWNED BY ${ident(role)} CASCADE`);
        await db.pool.query(`DROP ROLE ${ident(role)}`);
      }
    }
    await db.close();
    throw error;
  }
  return { ...db, worker, web, workerLogin, webLogin, lockOwner,
    workerConfig: { user: workerLogin, password: workerPassword, schema: db.schema },
    webConfig: { user: webLogin, password: webPassword, schema: db.schema },
    async close() {
      await worker.end(); await web.end();
      for (const role of [workerLogin, webLogin, lockOwner]) await db.pool.query(`DROP OWNED BY ${ident(role)} CASCADE`);
      for (const role of [workerLogin, webLogin, lockOwner]) await db.pool.query(`DROP ROLE ${ident(role)}`);
      await db.close();
    },
  };
}
