import { createHash, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ApprovalError, approvalId, exactFields, type RuntimeClaim } from '@logos/core';

export function parseRuntimeClaim(input: unknown): RuntimeClaim {
  const v = exactFields(input, ['runId','instanceId','generation','token']);
  if (!Number.isSafeInteger(v.generation) || (v.generation as number) < 1 ||
      typeof v.token !== 'string' || !/^[a-f0-9]{64}$/.test(v.token)) throw new ApprovalError('forbidden');
  return { runId: approvalId(v.runId), instanceId: approvalId(v.instanceId), generation: v.generation as number, token: v.token };
}
export const claimHash = (token: string) => createHash('sha256').update(token).digest('hex');
export function matchesClaim(token: string, hash: string | null): boolean {
  return !!hash && /^[a-f0-9]{64}$/.test(hash) && timingSafeEqual(Buffer.from(claimHash(token), 'hex'), Buffer.from(hash, 'hex'));
}
/** session_user survives SET ROLE and SECURITY DEFINER. Expected login is trusted
 * process configuration, never a queue/model/request field. */
export async function requireRuntimePrincipal(client: Pool | PoolClient, expectedLogin: string): Promise<void> {
  const row = (await client.query<{ valid: boolean }>(`SELECT session_user=$1 AND current_user=session_user
    AND logos_runtime_principal()='worker' AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid) AS valid
    FROM pg_roles r WHERE r.rolname=session_user`, [expectedLogin])).rows[0];
  if (row?.valid !== true) throw new ApprovalError('forbidden');
}

/** Provisioning mistakes fail startup, including privileges inherited from PUBLIC.
 * The SQL guards still enforce event/authority boundaries on every insert. */
export async function verifyRuntimePrivileges(pool:Pool,expectedLogin:string):Promise<void> {
  await requireRuntimePrincipal(pool,expectedLogin);
  const result=(await pool.query<{unsafe:boolean}>(`SELECT
    has_schema_privilege(session_user,current_schema(),'CREATE') OR has_database_privilege(session_user,current_database(),'TEMP') OR
    has_any_column_privilege(session_user,'"user"','UPDATE') OR
    has_any_column_privilege(session_user,'"session"','SELECT') OR
    has_any_column_privilege(session_user,'"account"','SELECT') OR
    has_any_column_privilege(session_user,'"runtimePrincipal"','INSERT,UPDATE') OR
    has_any_column_privilege(session_user,'"schoolTaskGrant"','INSERT,UPDATE') OR
    has_column_privilege(session_user,'"schoolTaskRequest"','decision','INSERT,UPDATE') OR
    has_column_privilege(session_user,'"schoolTaskRequest"','decidedAt','INSERT,UPDATE') OR
    has_column_privilege(session_user,'"schoolTaskRequest"','withdrawnAt','INSERT,UPDATE') OR
    has_table_privilege(session_user,'"authorityAuditEvent"','UPDATE,DELETE,TRUNCATE') OR
    has_table_privilege(session_user,'"taskAuditEvent"','UPDATE,DELETE,TRUNCATE') OR
    EXISTS (SELECT 1 FROM pg_namespace n JOIN pg_roles r ON r.oid=n.nspowner WHERE n.nspname=current_schema() AND r.rolname=session_user) OR
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner
      WHERE n.nspname=current_schema() AND r.rolname=session_user) OR
    EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE r.rolname=session_user) OR
    EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid='logos_lock_owner(text,boolean)'::regprocedure
      AND (r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls OR
        EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid))) OR
    EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND p.prosecdef AND p.oid<>'logos_lock_owner(text,boolean)'::regprocedure
      AND has_schema_privilege(session_user,n.oid,'USAGE') AND has_function_privilege(session_user,p.oid,'EXECUTE')) AS unsafe`)).rows[0];
  if(result.unsafe)throw new ApprovalError('forbidden');
}
