import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';

/** Explicit operator command. Creates no accounts/passwords and never runs at app startup. */
async function main() {
  const connectionString=process.env.LOGOS_MIGRATION_DATABASE_URL;
  const worker=process.env.LOGOS_WORKER_PRINCIPAL,web=process.env.LOGOS_WEB_PRINCIPAL,lock=process.env.LOGOS_LOCK_OWNER;
  const schema=process.env.LOGOS_WORKER_SCHEMA??'public';
  const valid=(v:string|undefined):v is string=>!!v&&/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(v);
  if(!connectionString||!valid(worker)||!valid(web)||!valid(lock)||!valid(schema)||new Set([worker,web,lock]).size!==3)throw new Error('invalid_configuration');
  const quote=(v:string)=>'"'+v.replaceAll('"','""')+'"';
  const pool=new Pool({connectionString,max:1,options:`-c search_path="${schema}"`,connectionTimeoutMillis:5000});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const roles=(await client.query<{rolname:string;safe:boolean;rolcanlogin:boolean}>(`SELECT r.rolname,r.rolcanlogin,
      NOT(r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls OR r.rolinherit)
      AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid) AS safe
      FROM pg_roles r WHERE rolname=ANY($1::text[])`,[[worker,web,lock]])).rows;
    if(roles.length!==3||roles.some(r=>!r.safe||r.rolcanlogin===(r.rolname===lock)))throw new Error('unsafe_role');
    const passwords=(await client.query<{safe:boolean}>(`SELECT bool_and(rolpassword LIKE 'SCRAM-SHA-256$%') IS TRUE AS safe FROM pg_authid WHERE rolname=ANY($1::text[])`,[[worker,web]])).rows[0];
    if(!passwords.safe)throw new Error('scram_required');
    if((await client.query(`SELECT 1 FROM pg_namespace n JOIN pg_roles r ON r.oid=n.nspowner WHERE n.nspname=$1 AND r.rolname=ANY($2::text[])
      UNION ALL SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname=$1 AND r.rolname=ANY($2::text[])`,[schema,[worker,web,lock]])).rowCount)throw new Error('unsafe_ownership');
    for(const [login,kind] of [[worker,'worker'],[web,'web']]) {
      await client.query('INSERT INTO "runtimePrincipal"(login,kind) VALUES ($1,$2) ON CONFLICT DO NOTHING',[login,kind]);
      if((await client.query('SELECT kind FROM "runtimePrincipal" WHERE login=$1',[login])).rows[0]?.kind!==kind)throw new Error('principal_kind_conflict');
    }
    const db=(await client.query<{name:string}>('SELECT current_database() AS name')).rows[0].name;
    const sql=(await readFile(new URL('./runtime-role.sql',import.meta.url),'utf8'))
      .replaceAll('DATABASE_NAME',quote(db)).replaceAll('SCHEMA_NAME',quote(schema))
      .replaceAll('WORKER_LOGIN',quote(worker)).replaceAll('WEB_LOGIN',quote(web)).replaceAll('LOCK_OWNER',quote(lock));
    await client.query(sql);
    await client.query('COMMIT');console.info('[runtime-provision] completed');
  } catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
  finally{client.release();await pool.end();}
}
void main().catch(()=>{console.error('[runtime-provision] failed');process.exitCode=1;});
