-- One local, approved effect. No worker or production synthetic executor.
ALTER TABLE "task" ADD COLUMN "idempotencyScope" text NOT NULL DEFAULT 'direct_user_command'
  CHECK ("idempotencyScope" IN ('direct_user_command', 'school_task_proposal'));
ALTER TABLE "task" DROP CONSTRAINT "task_ownerId_idempotencyKey_key";
ALTER TABLE "task" ADD UNIQUE ("ownerId", "idempotencyScope", "idempotencyKey");
ALTER TABLE "schoolTaskIntent" ADD UNIQUE (id, "ownerId", "sourceId", "proposalId", "grantId");
ALTER TABLE "schoolTaskRequest" ADD UNIQUE (id, "ownerId");

CREATE TABLE "schoolTaskExecution" (
  id uuid PRIMARY KEY,
  "ownerId" text NOT NULL,
  "sourceId" uuid NOT NULL,
  "proposalId" uuid NOT NULL UNIQUE,
  "grantId" uuid NOT NULL UNIQUE,
  "requestId" uuid NOT NULL UNIQUE,
  "taskId" uuid NOT NULL UNIQUE,
  "executorId" text NOT NULL CHECK (length("executorId") BETWEEN 1 AND 200),
  "completedAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("requestId", "ownerId", "sourceId", "proposalId", "grantId")
    REFERENCES "schoolTaskIntent" (id, "ownerId", "sourceId", "proposalId", "grantId"),
  FOREIGN KEY ("requestId", "ownerId") REFERENCES "schoolTaskRequest" (id, "ownerId"),
  FOREIGN KEY ("taskId", "ownerId") REFERENCES "task" (id, "ownerId"),
  UNIQUE (id, "taskId", "requestId")
);
CREATE TRIGGER "schoolTaskExecution_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "schoolTaskExecution"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();

ALTER TABLE "taskAuditEvent" DROP CONSTRAINT "taskAuditEvent_actionRequestId_check";
ALTER TABLE "taskAuditEvent" DROP CONSTRAINT "taskAuditEvent_authorizationBasis_check";
ALTER TABLE "taskAuditEvent" ALTER COLUMN "actionRequestId" TYPE uuid USING "actionRequestId"::uuid;
ALTER TABLE "taskAuditEvent" ALTER COLUMN "actorId" DROP NOT NULL;
ALTER TABLE "taskAuditEvent" ADD COLUMN "actorKind" text NOT NULL DEFAULT 'user';
ALTER TABLE "taskAuditEvent" ADD COLUMN "executionId" uuid UNIQUE;
ALTER TABLE "taskAuditEvent" ADD CONSTRAINT "taskAuditEvent_authority_check" CHECK (
  ("authorizationBasis" = 'direct_user_command' AND "actorKind" = 'user' AND "actorId" IS NOT NULL
    AND "actionRequestId" IS NULL AND "executionId" IS NULL)
  OR ("authorizationBasis" = 'delegated_grant' AND "actorKind" = 'application' AND "actorId" IS NULL
    AND "actionRequestId" IS NOT NULL AND "executionId" IS NOT NULL)
);
ALTER TABLE "taskAuditEvent" ADD FOREIGN KEY ("executionId", "taskId", "actionRequestId")
  REFERENCES "schoolTaskExecution" (id, "taskId", "requestId");

ALTER TABLE "authorityAuditEvent" DROP CONSTRAINT "authorityAuditEvent_eventType_check";
ALTER TABLE "authorityAuditEvent" ADD CHECK ("eventType" IN ('source.registered', 'source.revoked', 'grant.issued', 'grant.revoked',
  'intent.proposed', 'request.cancelled', 'request.approved', 'request.rejected', 'request.withdrawn', 'request.denied',
  'execution.succeeded', 'execution.denied'));
ALTER TABLE "authorityAuditEvent" DROP CONSTRAINT "authorityAuditEvent_reason_check";
ALTER TABLE "authorityAuditEvent" ADD CHECK (reason IN ('explicit_user_command', 'synthetic_preparation', 'superseded',
  'conflict', 'authority_expired', 'already_executed', 'approved_effect'));
-- A successful authority event must identify the same execution, owner and exact request.
ALTER TABLE "schoolTaskExecution" ADD UNIQUE (id, "ownerId", "requestId");
ALTER TABLE "authorityAuditEvent" ADD COLUMN "executionId" uuid UNIQUE;
ALTER TABLE "authorityAuditEvent" ADD CHECK (
  ("eventType" = 'execution.succeeded' AND "executionId" IS NOT NULL AND "actorKind" = 'application'
    AND reason = 'approved_effect' AND "correlationId" = "executionId")
  OR ("eventType" <> 'execution.succeeded' AND "executionId" IS NULL)
);
ALTER TABLE "authorityAuditEvent" ADD FOREIGN KEY ("executionId", "ownerId", "subjectId")
  REFERENCES "schoolTaskExecution" (id, "ownerId", "requestId");

-- Deferred completeness: no committed delegated task/result without both truthful audits.
CREATE FUNCTION logos_check_school_task_effect() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tid uuid; scope text;
BEGIN
  IF TG_TABLE_NAME = 'task' THEN tid := NEW.id; ELSE tid := NEW."taskId"; END IF;
  SELECT "idempotencyScope" INTO scope FROM "task" WHERE id = tid;
  IF scope = 'school_task_proposal' THEN
    IF NOT EXISTS (
      SELECT 1 FROM "task" t JOIN "schoolTaskExecution" e ON e."taskId" = t.id
      JOIN "schoolTaskIntent" i ON i.id = e."requestId"
      JOIN "taskAuditEvent" a ON a."executionId" = e.id AND a."taskId" = t.id AND a."actionRequestId" = i.id
      JOIN "authorityAuditEvent" h ON h."executionId" = e.id
      WHERE t.id = tid AND t."ownerId" = e."ownerId" AND t."idempotencyKey" = e."proposalId"
        AND t.title = i.title AND t."dueDate" IS NOT DISTINCT FROM i."dueDate"
        AND a."authorizationBasis" = 'delegated_grant' AND a."correlationId" = e.id
    ) THEN RAISE EXCEPTION 'Incomplete delegated task effect'; END IF;
  ELSIF TG_TABLE_NAME = 'schoolTaskExecution' OR EXISTS (SELECT 1 FROM "schoolTaskExecution" WHERE "taskId" = tid) THEN
    RAISE EXCEPTION 'Execution requires a delegated task';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "schoolTaskExecution_complete" AFTER INSERT ON "schoolTaskExecution"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_check_school_task_effect();
CREATE CONSTRAINT TRIGGER "task_delegated_complete" AFTER INSERT OR UPDATE ON "task"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_check_school_task_effect();

-- DB guard complements application policy; owner locking serializes this with withdrawal.
CREATE FUNCTION logos_guard_school_task_execution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id = NEW."ownerId" AND role = 'admin' AND banned IS NOT TRUE FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Execution owner is not authorized'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "schoolTaskRequest" r JOIN "schoolTaskIntent" i ON i.id = r.id
    JOIN "schoolTaskGrant" g ON g.id = i."grantId" JOIN "schoolTaskSource" s ON s.id = i."sourceId"
    WHERE r.id = NEW."requestId" AND r."ownerId" = NEW."ownerId" AND r.decision = 'approved'
      AND r."withdrawnAt" IS NULL AND r."cancelledAt" IS NULL AND r."expiresAt" > clock_timestamp()
      AND g."revokedAt" IS NULL AND g."expiresAt" > clock_timestamp()
      AND s."revokedAt" IS NULL AND s.readable AND s."draftAllowed" AND s."createAllowed"
      AND NOT EXISTS (SELECT 1 FROM "schoolTaskIntent" newer WHERE newer."proposalId" = i."proposalId" AND newer.revision > i.revision)
  ) THEN RAISE EXCEPTION 'Execution authority is not valid'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "schoolTaskExecution_authority" BEFORE INSERT ON "schoolTaskExecution"
  FOR EACH ROW EXECUTE FUNCTION logos_guard_school_task_execution();

-- Preserve the existing PR 1B transition function; add only the new effect boundary.
CREATE FUNCTION logos_guard_school_task_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."withdrawnAt" IS NULL AND NEW."withdrawnAt" IS NOT NULL THEN
    PERFORM id FROM "user" WHERE id = NEW."ownerId" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "schoolTaskExecution" WHERE "requestId" = NEW.id) THEN
      RAISE EXCEPTION 'Task effect is already executed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "schoolTaskRequest_effect_boundary" BEFORE UPDATE ON "schoolTaskRequest"
  FOR EACH ROW EXECUTE FUNCTION logos_guard_school_task_withdrawal();
