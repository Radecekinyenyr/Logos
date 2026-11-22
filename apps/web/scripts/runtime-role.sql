-- Reviewed provisioning template. Run only as the migration administrator after
-- 0005; replace identifiers using a PostgreSQL identifier escaper, never values
-- from a queue or request. Provision new SCRAM LOGINs out of band (psql \password).
-- No passwords belong in this file or in command arguments.
-- WORKER_LOGIN and WEB_LOGIN must be distinct non-owner, non-superuser LOGINs,
-- with NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS and no memberships.
-- LOCK_OWNER must be a dedicated NOLOGIN, with no members.
REVOKE CREATE ON SCHEMA SCHEMA_NAME FROM PUBLIC;
REVOKE TEMPORARY ON DATABASE DATABASE_NAME FROM PUBLIC;
GRANT USAGE ON SCHEMA SCHEMA_NAME TO WORKER_LOGIN, WEB_LOGIN, LOCK_OWNER;
GRANT SELECT ON SCHEMA_NAME."runtimePrincipal" TO WORKER_LOGIN, WEB_LOGIN, LOCK_OWNER;
GRANT SELECT (id, role, banned), UPDATE (id) ON SCHEMA_NAME."user" TO LOCK_OWNER;
ALTER FUNCTION SCHEMA_NAME.logos_lock_owner(text,boolean) OWNER TO LOCK_OWNER;
REVOKE ALL ON FUNCTION SCHEMA_NAME.logos_lock_owner(text,boolean), SCHEMA_NAME.logos_runtime_principal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION SCHEMA_NAME.logos_lock_owner(text,boolean), SCHEMA_NAME.logos_runtime_principal() TO WORKER_LOGIN, WEB_LOGIN;
GRANT SELECT (id, role, banned) ON SCHEMA_NAME."user" TO WORKER_LOGIN;
GRANT SELECT ON SCHEMA_NAME."runtimeRun", SCHEMA_NAME."runtimeAttempt", SCHEMA_NAME."runtimeSlot", SCHEMA_NAME."runtimeAuditEvent",
  SCHEMA_NAME."schoolTaskRunBinding", SCHEMA_NAME."schoolTaskSource", SCHEMA_NAME."schoolTaskGrant", SCHEMA_NAME."schoolTaskProposal",
  SCHEMA_NAME."schoolTaskIntent", SCHEMA_NAME."schoolTaskRequest", SCHEMA_NAME."schoolTaskExecution", SCHEMA_NAME.task,
  SCHEMA_NAME."taskAuditEvent", SCHEMA_NAME."authorityAuditEvent" TO WORKER_LOGIN;
GRANT INSERT ON SCHEMA_NAME."runtimeRun", SCHEMA_NAME."runtimeAttempt", SCHEMA_NAME."schoolTaskRunBinding",
  SCHEMA_NAME."schoolTaskProposal", SCHEMA_NAME."schoolTaskIntent", SCHEMA_NAME."schoolTaskExecution", SCHEMA_NAME.task TO WORKER_LOGIN;
GRANT INSERT (id,"ownerId","expiresAt") ON SCHEMA_NAME."schoolTaskRequest" TO WORKER_LOGIN;
GRANT UPDATE ("cancelledAt") ON SCHEMA_NAME."schoolTaskRequest" TO WORKER_LOGIN;
GRANT INSERT (id,"ownerId","actorId","actorKind","eventType","subjectId","correlationId",reason,"createdAt","executionId")
  ON SCHEMA_NAME."authorityAuditEvent" TO WORKER_LOGIN;
GRANT INSERT (id,"correlationId","actorId","actorKind","taskId","actionRequestId","executionId","eventType",operation,status,"authorizationBasis","createdAt")
  ON SCHEMA_NAME."taskAuditEvent" TO WORKER_LOGIN;
GRANT INSERT ("runId","ownerId","stateVersion",state,reason,"actorKind","actorId",generation,"attemptId","correlationId")
  ON SCHEMA_NAME."runtimeAuditEvent" TO WORKER_LOGIN, WEB_LOGIN;
GRANT UPDATE (state,"stateVersion","stepKey","stepNumber","waitReason","availableAt","reservedMs","modelCalls","inputBytes","outputBytes",
  "modelCallsPerAttempt","inputBytesPerAttempt","outputBytesPerAttempt","leaseUntil","attemptDeadlineAt","instanceId",generation,"claimHash","lastReason")
  ON SCHEMA_NAME."runtimeRun" TO WORKER_LOGIN, WEB_LOGIN;
GRANT UPDATE (outcome,"finishedAt") ON SCHEMA_NAME."runtimeAttempt" TO WORKER_LOGIN, WEB_LOGIN;
GRANT UPDATE ("runId",generation,"leaseUntil") ON SCHEMA_NAME."runtimeSlot" TO WORKER_LOGIN, WEB_LOGIN;
GRANT UPDATE ("requestId","intentHash","executionId") ON SCHEMA_NAME."schoolTaskRunBinding" TO WORKER_LOGIN;
GRANT SELECT ON SCHEMA_NAME."runtimeRun", SCHEMA_NAME."runtimeAttempt", SCHEMA_NAME."runtimeSlot", SCHEMA_NAME."runtimeAuditEvent", SCHEMA_NAME."schoolTaskRunBinding", SCHEMA_NAME."schoolTaskExecution" TO WEB_LOGIN;
-- Register logins BEFORE giving them INSERT access in the same provisioning
-- transaction. The caller executes this template in one transaction and inserts
-- the two runtimePrincipal rows using parameterized values. Rotation uses the same
-- template and checks; never grant a login access without its restrictive kind.
