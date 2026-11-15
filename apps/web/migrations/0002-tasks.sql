-- Local private tasks only; no external actions, proposals or approval queue.
CREATE TABLE "task" (
  "id" uuid PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "title" text NOT NULL CHECK (char_length("title") BETWEEN 1 AND 200),
  "dueDate" date CHECK ("dueDate" BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  "idempotencyKey" uuid NOT NULL,
  "inputHash" text NOT NULL CHECK ("inputHash" ~ '^[a-f0-9]{64}$'),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("ownerId", "idempotencyKey"),
  UNIQUE ("id", "ownerId")
);
CREATE INDEX "task_owner_created_idx" ON "task" ("ownerId", "createdAt" DESC, "id" DESC);

-- Deliberately task-specific: general audit event schemas are future work.
CREATE TABLE "taskAuditEvent" (
  "id" uuid PRIMARY KEY,
  "correlationId" uuid NOT NULL UNIQUE,
  "actorId" text NOT NULL REFERENCES "user" ("id") ON DELETE RESTRICT,
  "taskId" uuid NOT NULL UNIQUE,
  "actionRequestId" text CHECK ("actionRequestId" IS NULL),
  "eventType" text NOT NULL CHECK ("eventType" = 'task.created'),
  "operation" text NOT NULL CHECK ("operation" = 'tasks.create'),
  "status" text NOT NULL CHECK ("status" = 'succeeded'),
  "authorizationBasis" text NOT NULL CHECK ("authorizationBasis" = 'direct_user_command'),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("taskId", "actorId") REFERENCES "task" ("id", "ownerId") ON DELETE RESTRICT
);
CREATE INDEX "taskAuditEvent_actor_created_idx" ON "taskAuditEvent" ("actorId", "createdAt" DESC, "id" DESC);

CREATE FUNCTION logos_reject_task_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Task audit events are append-only';
END;
$$;
CREATE TRIGGER "taskAuditEvent_immutable"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "taskAuditEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_reject_task_audit_change();
