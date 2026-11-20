-- One synthetic source version -> one logical private-school-task proposal.
-- No task writes, execution state, generic policy language or background identity.
CREATE TABLE "schoolTaskSource" (
  "id" uuid PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  "ref" text NOT NULL CHECK (length("ref") BETWEEN 1 AND 200),
  "version" text NOT NULL CHECK (length("version") BETWEEN 1 AND 100),
  "body" text NOT NULL CHECK (length("body") BETWEEN 1 AND 10000),
  "readable" boolean NOT NULL,
  "draftAllowed" boolean NOT NULL,
  "createAllowed" boolean NOT NULL,
  "revokedAt" timestamptz,
  UNIQUE ("ownerId", "ref", "version"), UNIQUE (id, "ownerId")
);
CREATE TABLE "schoolTaskGrant" (
  id uuid PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  "sourceId" uuid NOT NULL,
  "idempotencyKey" uuid NOT NULL,
  "purpose" text NOT NULL DEFAULT 'create_private_school_task' CHECK (purpose = 'create_private_school_task'),
  "draftCapability" text NOT NULL DEFAULT 'tasks.draft' CHECK ("draftCapability" = 'tasks.draft'),
  "effectCapability" text NOT NULL DEFAULT 'tasks.create' CHECK ("effectCapability" = 'tasks.create'),
  "approvalRequired" boolean NOT NULL DEFAULT true CHECK ("approvalRequired"),
  "maxEffects" integer NOT NULL DEFAULT 1 CHECK ("maxEffects" = 1),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  "expiresAt" timestamptz NOT NULL CHECK ("expiresAt" > "createdAt"),
  "revokedAt" timestamptz,
  FOREIGN KEY ("sourceId", "ownerId") REFERENCES "schoolTaskSource" (id, "ownerId"),
  UNIQUE ("ownerId", "idempotencyKey"), UNIQUE (id, "ownerId", "sourceId")
);
CREATE TABLE "schoolTaskProposal" (
  id uuid PRIMARY KEY,
  "ownerId" text NOT NULL,
  "sourceId" uuid NOT NULL,
  purpose text NOT NULL DEFAULT 'create_private_school_task' CHECK (purpose = 'create_private_school_task'),
  FOREIGN KEY ("sourceId", "ownerId") REFERENCES "schoolTaskSource" (id, "ownerId"),
  UNIQUE ("ownerId", "sourceId", purpose), UNIQUE (id, "ownerId", "sourceId")
);
CREATE TABLE "schoolTaskIntent" (
  id uuid PRIMARY KEY,
  "ownerId" text NOT NULL,
  "sourceId" uuid NOT NULL,
  "proposalId" uuid NOT NULL,
  "grantId" uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  "dueDate" date CHECK ("dueDate" BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  "intentHash" text NOT NULL CHECK ("intentHash" ~ '^[a-f0-9]{64}$'),
  "operationVersion" integer NOT NULL DEFAULT 1 CHECK ("operationVersion" = 1),
  operation text NOT NULL DEFAULT 'tasks.create' CHECK (operation = 'tasks.create'),
  destination text NOT NULL DEFAULT 'local.tasks' CHECK (destination = 'local.tasks'),
  audience text NOT NULL DEFAULT 'owner' CHECK (audience = 'owner'),
  "initiatedBy" text NOT NULL DEFAULT 'assistant' CHECK ("initiatedBy" = 'assistant'),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("proposalId", "ownerId", "sourceId") REFERENCES "schoolTaskProposal" (id, "ownerId", "sourceId"),
  FOREIGN KEY ("grantId", "ownerId", "sourceId") REFERENCES "schoolTaskGrant" (id, "ownerId", "sourceId"),
  UNIQUE ("proposalId", revision), UNIQUE (id, "ownerId")
);
CREATE TABLE "schoolTaskRequest" (
  -- Request ID is also the exact immutable intent version ID.
  id uuid PRIMARY KEY,
  "ownerId" text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  decision text CHECK (decision IN ('approved', 'rejected')),
  "decidedAt" timestamptz,
  "withdrawnAt" timestamptz,
  "cancelledAt" timestamptz,
  FOREIGN KEY (id, "ownerId") REFERENCES "schoolTaskIntent" (id, "ownerId"),
  CHECK ((decision IS NULL) = ("decidedAt" IS NULL)),
  CHECK ("withdrawnAt" IS NULL OR decision IS NOT DISTINCT FROM 'approved'),
  CHECK ("cancelledAt" IS NULL OR decision IS NULL)
);
CREATE TABLE "authorityAuditEvent" (
  id uuid PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  "actorId" text REFERENCES "user" (id) ON DELETE RESTRICT,
  "actorKind" text NOT NULL CHECK ("actorKind" IN ('user', 'application')),
  "eventType" text NOT NULL CHECK ("eventType" IN ('source.registered', 'source.revoked', 'grant.issued', 'grant.revoked',
    'intent.proposed', 'request.cancelled', 'request.approved', 'request.rejected', 'request.withdrawn', 'request.denied')),
  "subjectId" uuid NOT NULL,
  "correlationId" uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('explicit_user_command', 'synthetic_preparation', 'superseded', 'conflict', 'authority_expired')),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (("actorKind" = 'user' AND "actorId" IS NOT NULL AND "actorId" = "ownerId") OR ("actorKind" = 'application' AND "actorId" IS NULL))
);
CREATE INDEX "schoolTaskRequest_owner_idx" ON "schoolTaskRequest" ("ownerId", "expiresAt", id);
CREATE INDEX "schoolTaskGrant_owner_idx" ON "schoolTaskGrant" ("ownerId", "createdAt", id);
CREATE INDEX "authorityAuditEvent_owner_idx" ON "authorityAuditEvent" ("ownerId", "createdAt", id);

CREATE FUNCTION logos_immutable_approval_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Approval records are append-only'; END;
$$;
CREATE TRIGGER "schoolTaskIntent_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "schoolTaskIntent"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();
CREATE TRIGGER "schoolTaskProposal_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "schoolTaskProposal"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();
CREATE TRIGGER "authorityAuditEvent_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "authorityAuditEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();

CREATE FUNCTION logos_revoke_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'revokedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'revokedAt')
     OR OLD."revokedAt" IS NOT NULL OR NEW."revokedAt" IS NULL THEN
    RAISE EXCEPTION 'Only irreversible revocation is allowed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "schoolTaskSource_revoke" BEFORE UPDATE ON "schoolTaskSource"
  FOR EACH ROW EXECUTE FUNCTION logos_revoke_only();
CREATE TRIGGER "schoolTaskGrant_revoke" BEFORE UPDATE ON "schoolTaskGrant"
  FOR EACH ROW EXECUTE FUNCTION logos_revoke_only();
CREATE TRIGGER "schoolTaskSource_keep" BEFORE DELETE OR TRUNCATE ON "schoolTaskSource"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();
CREATE TRIGGER "schoolTaskGrant_keep" BEFORE DELETE OR TRUNCATE ON "schoolTaskGrant"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();

CREATE FUNCTION logos_request_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['decision','decidedAt','withdrawnAt','cancelledAt']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['decision','decidedAt','withdrawnAt','cancelledAt']) THEN
    RAISE EXCEPTION 'Request identity is immutable';
  END IF;
  IF OLD.decision IS NULL AND OLD."cancelledAt" IS NULL AND NEW."withdrawnAt" IS NULL AND
     ((NEW.decision IS NOT NULL AND NEW."decidedAt" IS NOT NULL AND NEW."cancelledAt" IS NULL) OR
      (NEW.decision IS NULL AND NEW."decidedAt" IS NULL AND NEW."cancelledAt" IS NOT NULL)) THEN RETURN NEW; END IF;
  IF OLD.decision = 'approved' AND OLD."withdrawnAt" IS NULL AND NEW.decision = OLD.decision AND
     NEW."decidedAt" = OLD."decidedAt" AND NEW."cancelledAt" IS NULL AND NEW."withdrawnAt" IS NOT NULL THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Invalid request transition';
END;
$$;
CREATE TRIGGER "schoolTaskRequest_transition" BEFORE UPDATE ON "schoolTaskRequest"
  FOR EACH ROW EXECUTE FUNCTION logos_request_transition();
CREATE TRIGGER "schoolTaskRequest_keep" BEFORE DELETE OR TRUNCATE ON "schoolTaskRequest"
  FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();
