-- __LOGOS_SCHEMA__ is replaced by the migration runner with a quoted, validated
-- target schema. Checksums cover this source. Provision LOGINs separately.
CREATE TABLE "runtimePrincipal" (
  login name PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('worker','web','maintenance','fixture'))
);
REVOKE ALL ON "runtimePrincipal" FROM PUBLIC;

CREATE FUNCTION logos_runtime_principal() RETURNS text LANGUAGE sql STABLE
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
  SELECT kind FROM __LOGOS_SCHEMA__."runtimePrincipal" WHERE login = session_user;
$$;
REVOKE ALL ON FUNCTION logos_runtime_principal() FROM PUBLIC;

-- Provisioning transfers ONLY this function to a dedicated NOLOGIN lock owner.
-- The helper locks even a banned account; only maintenance may then stop its run.
CREATE FUNCTION logos_lock_owner(owner_id text, skip_busy boolean DEFAULT false) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE account record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM __LOGOS_SCHEMA__."runtimePrincipal" WHERE login = session_user) THEN
    RAISE EXCEPTION 'Unregistered principal' USING ERRCODE = '42501';
  END IF;
  IF skip_busy THEN
    SELECT role, banned INTO account FROM __LOGOS_SCHEMA__."user" WHERE id = owner_id FOR UPDATE SKIP LOCKED;
  ELSE
    SELECT role, banned INTO account FROM __LOGOS_SCHEMA__."user" WHERE id = owner_id FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF account.role = 'admin' AND account.banned IS NOT TRUE THEN RETURN 'active'; END IF;
  RETURN 'blocked';
END;
$$;
REVOKE ALL ON FUNCTION logos_lock_owner(text,boolean) FROM PUBLIC;

CREATE TABLE "runtimeRun" (
  id uuid PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES "user"(id),
  "scenarioKey" text NOT NULL CHECK (length("scenarioKey") BETWEEN 1 AND 100),
  "scenarioVersion" integer NOT NULL CHECK ("scenarioVersion" > 0),
  purpose text NOT NULL CHECK (length(purpose) BETWEEN 1 AND 100),
  "eventNamespace" text NOT NULL CHECK (length("eventNamespace") BETWEEN 1 AND 100),
  "eventKey" text NOT NULL CHECK (length("eventKey") BETWEEN 1 AND 200),
  "acceptedAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','waiting','paused','succeeded','failed','cancelled')),
  "stateVersion" integer NOT NULL DEFAULT 1 CHECK ("stateVersion" > 0),
  "stepKey" text NOT NULL CHECK (length("stepKey") BETWEEN 1 AND 100),
  "stepNumber" integer NOT NULL DEFAULT 1 CHECK ("stepNumber" > 0),
  "waitReason" text CHECK ("waitReason" IN ('approval','timer')),
  "resumeState" text CHECK ("resumeState" IN ('queued','waiting')),
  "resumeWaitReason" text CHECK ("resumeWaitReason" IN ('approval','timer')),
  "availableAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  "deadlineAt" timestamptz NOT NULL,
  "maxSteps" integer NOT NULL CHECK ("maxSteps" > 0),
  "maxAttemptsPerStep" integer NOT NULL CHECK ("maxAttemptsPerStep" > 0),
  "attemptMs" integer NOT NULL CHECK ("attemptMs" > 0),
  "maxReservedMs" integer NOT NULL CHECK ("maxReservedMs" > 0),
  "leaseMs" integer NOT NULL CHECK ("leaseMs" > 0),
  "maxModelCalls" integer NOT NULL CHECK ("maxModelCalls" > 0),
  "maxDailyModelCalls" integer NOT NULL CHECK ("maxDailyModelCalls" > 0),
  "maxInputBytes" integer NOT NULL CHECK ("maxInputBytes" > 0),
  "maxOutputBytes" integer NOT NULL CHECK ("maxOutputBytes" > 0),
  "reservedMs" integer NOT NULL DEFAULT 0 CHECK ("reservedMs" >= 0),
  "modelCalls" integer NOT NULL DEFAULT 0 CHECK ("modelCalls" >= 0),
  "inputBytes" integer NOT NULL DEFAULT 0 CHECK ("inputBytes" >= 0),
  "outputBytes" integer NOT NULL DEFAULT 0 CHECK ("outputBytes" >= 0),
  "modelCallsPerAttempt" integer NOT NULL CHECK ("modelCallsPerAttempt" IN (0,1)),
  "inputBytesPerAttempt" integer NOT NULL CHECK ("inputBytesPerAttempt" >= 0),
  "outputBytesPerAttempt" integer NOT NULL CHECK ("outputBytesPerAttempt" >= 0),
  "leaseUntil" timestamptz,
  "attemptDeadlineAt" timestamptz,
  "instanceId" uuid,
  generation integer NOT NULL DEFAULT 0 CHECK (generation >= 0),
  "claimHash" text CHECK ("claimHash" ~ '^[a-f0-9]{64}$'),
  "lastReason" text NOT NULL DEFAULT 'accepted' CHECK ("lastReason" IN ('accepted','claimed','prepared','approval','approved','completed','retry','abandoned','authority','conflict','budget','deadline','unsupported','pause','resume','cancel','renewed','restored')),
  CHECK ("deadlineAt" > "acceptedAt" AND "attemptMs" <= "maxReservedMs"),
  CHECK ("stepNumber" <= "maxSteps" AND "reservedMs" <= "maxReservedMs" AND "modelCalls" <= "maxModelCalls"
    AND "inputBytes" <= "maxInputBytes" AND "outputBytes" <= "maxOutputBytes"),
  CHECK ((state = 'running' AND "leaseUntil" IS NOT NULL AND "attemptDeadlineAt" IS NOT NULL AND "instanceId" IS NOT NULL AND "claimHash" IS NOT NULL)
    OR (state <> 'running' AND "leaseUntil" IS NULL AND "attemptDeadlineAt" IS NULL AND "instanceId" IS NULL AND "claimHash" IS NULL)),
  CHECK ((state = 'waiting') = ("waitReason" IS NOT NULL)),
  CHECK ("leaseUntil" <= "attemptDeadlineAt" AND "attemptDeadlineAt" <= "deadlineAt"),
  UNIQUE ("ownerId","scenarioKey","eventNamespace","eventKey"),
  UNIQUE (id,"ownerId"), UNIQUE (id,"ownerId","scenarioKey","scenarioVersion",purpose)
);
CREATE TABLE "runtimeAttempt" (
  id uuid PRIMARY KEY, "runId" uuid NOT NULL, "ownerId" text NOT NULL,
  "stepKey" text NOT NULL, "attemptNumber" integer NOT NULL CHECK ("attemptNumber" > 0),
  generation integer NOT NULL CHECK (generation > 0),
  "reservedMs" integer NOT NULL CHECK ("reservedMs" > 0),
  "modelCalls" integer NOT NULL CHECK ("modelCalls" IN (0,1)),
  "inputBytes" integer NOT NULL CHECK ("inputBytes" >= 0), "outputBytes" integer NOT NULL CHECK ("outputBytes" >= 0),
  "startedAt" timestamptz NOT NULL DEFAULT clock_timestamp(), "finishedAt" timestamptz,
  outcome text CHECK (outcome IN ('completed','retry','abandoned','stopped')),
  FOREIGN KEY ("runId","ownerId") REFERENCES "runtimeRun"(id,"ownerId"),
  UNIQUE ("runId","stepKey","attemptNumber"), UNIQUE ("runId",generation),
  CHECK ((outcome IS NULL) = ("finishedAt" IS NULL))
);
CREATE TABLE "runtimeAuditEvent" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "runId" uuid NOT NULL, "ownerId" text NOT NULL,
  "stateVersion" integer NOT NULL, state text NOT NULL, reason text NOT NULL,
  "actorKind" text NOT NULL CHECK ("actorKind" IN ('user','application','maintenance')),
  "actorId" text, principal name NOT NULL DEFAULT session_user,
  generation integer NOT NULL, "attemptId" uuid REFERENCES "runtimeAttempt"(id),
  "correlationId" uuid NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("runId","ownerId") REFERENCES "runtimeRun"(id,"ownerId"),
  UNIQUE ("runId","stateVersion"),
  CHECK (("actorKind" = 'user' AND "actorId" IS NOT NULL AND "actorId" = "ownerId") OR
    ("actorKind" <> 'user' AND "actorId" IS NULL))
);
CREATE TABLE "runtimeSlot" (
  id integer PRIMARY KEY CHECK (id = 1), "runId" uuid REFERENCES "runtimeRun"(id),
  generation integer, "leaseUntil" timestamptz,
  CHECK (("runId" IS NULL AND generation IS NULL AND "leaseUntil" IS NULL) OR
    ("runId" IS NOT NULL AND generation IS NOT NULL AND "leaseUntil" IS NOT NULL))
);
INSERT INTO "runtimeSlot"(id) VALUES (1);

ALTER TABLE "schoolTaskIntent" ADD UNIQUE (id,"ownerId","sourceId","grantId","intentHash");
CREATE TABLE "schoolTaskRunBinding" (
  "runId" uuid PRIMARY KEY, "ownerId" text NOT NULL,
  "scenarioKey" text NOT NULL DEFAULT 'school_task_v1' CHECK ("scenarioKey" = 'school_task_v1'),
  "scenarioVersion" integer NOT NULL DEFAULT 1 CHECK ("scenarioVersion" = 1),
  purpose text NOT NULL DEFAULT 'create_private_school_task' CHECK (purpose = 'create_private_school_task'),
  "sourceId" uuid NOT NULL, "grantId" uuid NOT NULL, "preparationId" uuid NOT NULL UNIQUE,
  "requestId" uuid UNIQUE, "intentHash" text, "executionId" uuid UNIQUE,
  FOREIGN KEY ("runId","ownerId","scenarioKey","scenarioVersion",purpose)
    REFERENCES "runtimeRun"(id,"ownerId","scenarioKey","scenarioVersion",purpose),
  FOREIGN KEY ("grantId","ownerId","sourceId") REFERENCES "schoolTaskGrant"(id,"ownerId","sourceId"),
  FOREIGN KEY ("requestId","ownerId","sourceId","grantId","intentHash")
    REFERENCES "schoolTaskIntent"(id,"ownerId","sourceId","grantId","intentHash") MATCH SIMPLE,
  FOREIGN KEY ("requestId","ownerId") REFERENCES "schoolTaskRequest"(id,"ownerId"),
  FOREIGN KEY ("executionId","ownerId","requestId") REFERENCES "schoolTaskExecution"(id,"ownerId","requestId"),
  CHECK (("requestId" IS NULL) = ("intentHash" IS NULL)),
  CHECK ("executionId" IS NULL OR "requestId" IS NOT NULL),
  UNIQUE ("ownerId","sourceId",purpose), UNIQUE ("runId","ownerId","sourceId","grantId","requestId")
);
ALTER TABLE "schoolTaskExecution" ADD COLUMN "runId" uuid;
ALTER TABLE "schoolTaskExecution" ADD COLUMN generation integer;
ALTER TABLE "schoolTaskExecution" ADD CHECK (("runId" IS NULL) = (generation IS NULL));
ALTER TABLE "schoolTaskExecution" ADD FOREIGN KEY ("runId","ownerId","sourceId","grantId","requestId")
  REFERENCES "schoolTaskRunBinding"("runId","ownerId","sourceId","grantId","requestId");
CREATE INDEX "runtimeRun_queue" ON "runtimeRun"("availableAt",id) WHERE state = 'queued';
CREATE INDEX "runtimeRun_leases" ON "runtimeRun"("leaseUntil",id) WHERE state = 'running';
CREATE INDEX "runtimeRun_waits" ON "runtimeRun"("availableAt",id) WHERE state = 'waiting';
CREATE INDEX "runtimeRun_owner_state" ON "runtimeRun"("ownerId",state);
CREATE INDEX "runtimeRun_owner_day" ON "runtimeRun"("ownerId","acceptedAt");
CREATE INDEX "runtimeAttempt_owner_day" ON "runtimeAttempt"("ownerId","startedAt");
CREATE INDEX "runtimeAuditEvent_history" ON "runtimeAuditEvent"("runId","createdAt");

CREATE FUNCTION logos_runtime_transition() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
DECLARE k text := logos_runtime_principal(); ok boolean := false;
BEGIN
  IF k IS NULL THEN RAISE EXCEPTION 'Unregistered runtime principal' USING ERRCODE='42501'; END IF;
  IF NEW."lastReason" IN ('pause','resume','cancel') AND k NOT IN ('web','fixture') THEN
    RAISE EXCEPTION 'Worker cannot impersonate user control' USING ERRCODE='42501';
  END IF;
  IF NEW."lastReason"='restored' AND k NOT IN ('maintenance','fixture') THEN RAISE EXCEPTION 'Restore requires maintenance principal' USING ERRCODE='42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW."stateVersion" <> 1 OR NEW.generation <> 0 OR NEW."lastReason" <> 'accepted'
      OR NEW."reservedMs" <> 0 OR NEW."modelCalls" <> 0 OR NEW."inputBytes" <> 0 OR NEW."outputBytes" <> 0 THEN
      RAISE EXCEPTION 'Invalid initial runtime state'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.state IN ('succeeded','failed','cancelled') THEN RAISE EXCEPTION 'Terminal run is immutable'; END IF;
  IF (to_jsonb(NEW) - ARRAY['resumeState','resumeWaitReason','state','stateVersion','stepKey','stepNumber','waitReason','availableAt','reservedMs','modelCalls','inputBytes','outputBytes','modelCallsPerAttempt','inputBytesPerAttempt','outputBytesPerAttempt','leaseUntil','attemptDeadlineAt','instanceId','generation','claimHash','lastReason'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['resumeState','resumeWaitReason','state','stateVersion','stepKey','stepNumber','waitReason','availableAt','reservedMs','modelCalls','inputBytes','outputBytes','modelCallsPerAttempt','inputBytesPerAttempt','outputBytesPerAttempt','leaseUntil','attemptDeadlineAt','instanceId','generation','claimHash','lastReason'])
    OR NEW."stateVersion" <> OLD."stateVersion" + 1 OR NEW.generation < OLD.generation
    OR NEW."stepNumber" < OLD."stepNumber" OR NEW."reservedMs" < OLD."reservedMs" OR NEW."modelCalls" < OLD."modelCalls"
    OR NEW."inputBytes" < OLD."inputBytes" OR NEW."outputBytes" < OLD."outputBytes" THEN RAISE EXCEPTION 'Invalid runtime identity or counters'; END IF;
  IF NEW.generation > OLD.generation+1 THEN RAISE EXCEPTION 'Invalid fencing generation'; END IF;
  IF NEW."lastReason"='claimed' THEN
    IF (NEW."reservedMs",NEW."modelCalls",NEW."inputBytes",NEW."outputBytes") IS DISTINCT FROM
      (OLD."reservedMs"+OLD."attemptMs",OLD."modelCalls"+OLD."modelCallsPerAttempt",OLD."inputBytes"+OLD."inputBytesPerAttempt",OLD."outputBytes"+OLD."outputBytesPerAttempt") THEN
      RAISE EXCEPTION 'Invalid runtime reservation transition'; END IF;
  ELSIF (NEW."reservedMs",NEW."modelCalls",NEW."inputBytes",NEW."outputBytes") IS DISTINCT FROM
    (OLD."reservedMs",OLD."modelCalls",OLD."inputBytes",OLD."outputBytes") THEN RAISE EXCEPTION 'Invalid runtime reservation transition'; END IF;
  IF NEW."lastReason" NOT IN ('prepared','approved') AND (NEW."stepKey",NEW."stepNumber",NEW."modelCallsPerAttempt",NEW."inputBytesPerAttempt",NEW."outputBytesPerAttempt")
    IS DISTINCT FROM (OLD."stepKey",OLD."stepNumber",OLD."modelCallsPerAttempt",OLD."inputBytesPerAttempt",OLD."outputBytesPerAttempt") THEN
    RAISE EXCEPTION 'Invalid step checkpoint change'; END IF;
  IF NEW."lastReason"='renewed' AND
    (to_jsonb(NEW)-ARRAY['leaseUntil','stateVersion','lastReason']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['leaseUntil','stateVersion','lastReason']) THEN RAISE EXCEPTION 'Renew cannot replace ownership'; END IF;
  ok := CASE NEW."lastReason"
    WHEN 'claimed' THEN OLD.state='queued' AND NEW.state='running' AND NEW.generation=OLD.generation+1
    WHEN 'renewed' THEN OLD.state='running' AND NEW.state='running' AND NEW.generation=OLD.generation
      AND OLD."leaseUntil">clock_timestamp() AND NEW."leaseUntil">=OLD."leaseUntil"
    WHEN 'prepared' THEN OLD.state='running' AND NEW.state='waiting'
    WHEN 'approval' THEN OLD.state='waiting' AND NEW.state='waiting'
    WHEN 'approved' THEN OLD.state='waiting' AND NEW.state='queued'
    WHEN 'completed' THEN OLD.state='running' AND NEW.state='succeeded'
    WHEN 'pause' THEN OLD.state<>'paused' AND NEW.state='paused' AND NEW.generation=OLD.generation+1
    WHEN 'unsupported' THEN OLD.state<>'paused' AND NEW.state='paused' AND NEW.generation=OLD.generation+1
    WHEN 'resume' THEN OLD.state='paused' AND NEW.state=COALESCE(OLD."resumeState",'queued')
    WHEN 'cancel' THEN NEW.state='cancelled' AND NEW.generation=OLD.generation+1
    WHEN 'retry' THEN OLD.state='running' AND NEW.state='queued'
    WHEN 'abandoned' THEN OLD.state='running' AND NEW.state='queued' AND NEW.generation=OLD.generation+1
    WHEN 'restored' THEN OLD.state='running' AND NEW.state='queued' AND NEW.generation=OLD.generation+1
    ELSE NEW."lastReason" IN ('authority','conflict','budget','deadline') AND NEW.state='failed' END;
  IF NOT ok THEN RAISE EXCEPTION 'Invalid runtime transition'; END IF;
  IF NEW."lastReason" IN ('pause','unsupported') THEN
    NEW."resumeState" := CASE WHEN OLD.state='waiting' THEN 'waiting' ELSE 'queued' END;
    NEW."resumeWaitReason" := OLD."waitReason";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "runtimeRun_transition" BEFORE INSERT OR UPDATE ON "runtimeRun" FOR EACH ROW EXECUTE FUNCTION logos_runtime_transition();
CREATE FUNCTION logos_runtime_audit() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
BEGIN
  INSERT INTO "runtimeAuditEvent"("runId","ownerId","stateVersion",state,reason,"actorKind","actorId",generation,"attemptId","correlationId")
    VALUES (NEW.id,NEW."ownerId",NEW."stateVersion",NEW.state,NEW."lastReason",
      CASE WHEN NEW."lastReason"='restored' THEN 'maintenance' WHEN NEW."lastReason" IN ('pause','resume','cancel') THEN 'user' ELSE 'application' END,
      CASE WHEN NEW."lastReason" IN ('pause','resume','cancel') THEN NEW."ownerId" ELSE NULL END,
      NEW.generation,(SELECT id FROM "runtimeAttempt" WHERE "runId"=NEW.id AND generation=NEW.generation),NEW.id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER "runtimeRun_audit" AFTER INSERT OR UPDATE ON "runtimeRun" FOR EACH ROW EXECUTE FUNCTION logos_runtime_audit();
CREATE FUNCTION logos_runtime_audit_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
BEGIN
  IF NEW.principal <> session_user OR logos_runtime_principal() IS NULL OR
    (logos_runtime_principal()='worker' AND (NEW."actorKind"<>'application' OR NEW."actorId" IS NOT NULL OR NEW.reason IN ('pause','resume','cancel')))
    OR NOT EXISTS (SELECT 1 FROM "runtimeRun" WHERE id=NEW."runId" AND "ownerId"=NEW."ownerId"
      AND "stateVersion"=NEW."stateVersion" AND state=NEW.state AND "lastReason"=NEW.reason AND generation=NEW.generation) THEN
    RAISE EXCEPTION 'Invalid runtime audit' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "runtimeAuditEvent_guard" BEFORE INSERT ON "runtimeAuditEvent" FOR EACH ROW EXECUTE FUNCTION logos_runtime_audit_guard();
CREATE TRIGGER "runtimeAuditEvent_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "runtimeAuditEvent" FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();
CREATE TRIGGER "runtimeRun_keep" BEFORE DELETE OR TRUNCATE ON "runtimeRun" FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();
CREATE TRIGGER "runtimeAttempt_keep" BEFORE DELETE OR TRUNCATE ON "runtimeAttempt" FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();
CREATE FUNCTION logos_attempt_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.outcome IS NOT NULL OR NEW.outcome IS NULL OR NEW."finishedAt" IS NULL OR
    (to_jsonb(OLD)-ARRAY['outcome','finishedAt']) IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['outcome','finishedAt']) THEN
    RAISE EXCEPTION 'Attempt reservation is immutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "runtimeAttempt_transition" BEFORE UPDATE ON "runtimeAttempt" FOR EACH ROW EXECUTE FUNCTION logos_attempt_transition();
CREATE FUNCTION logos_binding_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(OLD)-ARRAY['requestId','intentHash','executionId']) IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['requestId','intentHash','executionId'])
    OR (OLD."requestId" IS NOT NULL AND (OLD."requestId",OLD."intentHash") IS DISTINCT FROM (NEW."requestId",NEW."intentHash"))
    OR OLD."executionId" IS NOT NULL THEN RAISE EXCEPTION 'Runtime binding is immutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "schoolTaskRunBinding_transition" BEFORE UPDATE ON "schoolTaskRunBinding" FOR EACH ROW EXECUTE FUNCTION logos_binding_transition();
CREATE TRIGGER "schoolTaskRunBinding_keep" BEFORE DELETE OR TRUNCATE ON "schoolTaskRunBinding" FOR EACH STATEMENT EXECUTE FUNCTION logos_immutable_approval_record();

-- This explicit scenario boundary is deliberately separate from generic runtime tables.
CREATE FUNCTION logos_school_run_complete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
DECLARE rid uuid; r record; b record;
BEGIN
  IF TG_TABLE_NAME='runtimeRun' THEN rid:=NEW.id; ELSE rid:=NEW."runId"; END IF;
  SELECT * INTO r FROM "runtimeRun" WHERE id=rid;
  IF r."scenarioKey" <> 'school_task_v1' OR r."scenarioVersion" <> 1 THEN RAISE EXCEPTION 'Unknown scenario'; END IF;
  SELECT * INTO b FROM "schoolTaskRunBinding" WHERE "runId"=rid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing scenario binding'; END IF;
  IF (r.state='succeeded') <> (b."executionId" IS NOT NULL) OR
    (b."executionId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "schoolTaskExecution" e WHERE e.id=b."executionId" AND e."runId"=rid AND e.generation=r.generation)) THEN
    RAISE EXCEPTION 'Runtime success requires its own committed effect'; END IF;
  IF r.state='waiting' AND b."requestId" IS NULL THEN RAISE EXCEPTION 'Missing approval checkpoint'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "runtimeAuditEvent" WHERE "runId"=rid AND "stateVersion"=r."stateVersion") THEN RAISE EXCEPTION 'Missing runtime audit'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "runtimeRun_binding" AFTER INSERT OR UPDATE ON "runtimeRun" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_school_run_complete();
CREATE CONSTRAINT TRIGGER "schoolTaskRunBinding_complete" AFTER INSERT OR UPDATE ON "schoolTaskRunBinding" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_school_run_complete();
CREATE CONSTRAINT TRIGGER "schoolTaskExecution_runtime_complete" AFTER INSERT ON "schoolTaskExecution" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_school_run_complete();

CREATE FUNCTION logos_worker_insert_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
DECLARE k text := logos_runtime_principal();
BEGIN
  IF k IS NULL THEN RAISE EXCEPTION 'Unregistered writing principal' USING ERRCODE='42501'; END IF;
  IF k <> 'worker' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='schoolTaskRequest' THEN
    IF NEW.decision IS NOT NULL OR NEW."decidedAt" IS NOT NULL OR NEW."withdrawnAt" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Worker cannot insert consent' USING ERRCODE='42501'; END IF;
  ELSIF TG_TABLE_NAME='task' THEN
    IF NEW."idempotencyScope" <> 'school_task_proposal' THEN RAISE EXCEPTION 'Worker cannot issue direct commands' USING ERRCODE='42501'; END IF;
  ELSIF TG_TABLE_NAME='taskAuditEvent' THEN
    IF NOT (NEW."eventType"='task.created' AND NEW.operation='tasks.create' AND NEW.status='succeeded'
      AND NEW."authorizationBasis"='delegated_grant' AND NEW."actorKind"='application' AND NEW."actorId" IS NULL
      AND NEW."actionRequestId" IS NOT NULL AND NEW."executionId" IS NOT NULL) THEN
      RAISE EXCEPTION 'Worker task audit denied' USING ERRCODE='42501'; END IF;
  ELSE
    IF NEW."actorKind" IS DISTINCT FROM 'application' OR NEW."actorId" IS NOT NULL OR NOT (
      (NEW."eventType"='intent.proposed' AND NEW.reason='synthetic_preparation') OR
      (NEW."eventType"='request.cancelled' AND NEW.reason='superseded') OR
      (NEW."eventType"='execution.succeeded' AND NEW.reason='approved_effect') OR
      (NEW."eventType"='execution.denied' AND NEW.reason IN ('conflict','authority_expired'))
    ) THEN RAISE EXCEPTION 'Worker authority audit denied' USING ERRCODE='42501'; END IF;
    IF NEW."eventType"='execution.denied' AND NEW."executionId" IS NOT NULL THEN RAISE EXCEPTION 'Denial is not evidence'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "authorityAuditEvent_principal" BEFORE INSERT ON "authorityAuditEvent" FOR EACH ROW EXECUTE FUNCTION logos_worker_insert_guard();
CREATE TRIGGER "taskAuditEvent_principal" BEFORE INSERT ON "taskAuditEvent" FOR EACH ROW EXECUTE FUNCTION logos_worker_insert_guard();
CREATE TRIGGER "task_principal" BEFORE INSERT ON "task" FOR EACH ROW EXECUTE FUNCTION logos_worker_insert_guard();
CREATE TRIGGER "schoolTaskRequest_principal" BEFORE INSERT ON "schoolTaskRequest" FOR EACH ROW EXECUTE FUNCTION logos_worker_insert_guard();

CREATE FUNCTION logos_worker_authority_binding() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
BEGIN
  IF logos_runtime_principal()<>'worker' THEN RETURN NULL; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "schoolTaskIntent" i JOIN "schoolTaskRunBinding" b
      ON b."ownerId"=i."ownerId" AND b."sourceId"=i."sourceId"
    JOIN "runtimeRun" r ON r.id=b."runId"
    WHERE i.id=NEW."subjectId" AND i."ownerId"=NEW."ownerId" AND (
      (NEW."eventType" IN ('intent.proposed','execution.succeeded','execution.denied') AND b."requestId"=i.id AND b."grantId"=i."grantId"
        AND (NEW."eventType"<>'intent.proposed' OR (r.state='waiting' AND r."lastReason"='prepared'))
        AND (NEW."eventType"<>'execution.succeeded' OR b."executionId"=NEW."executionId")) OR
      (NEW."eventType"='request.cancelled' AND EXISTS (
        SELECT 1 FROM "schoolTaskRequest" prior_request JOIN "schoolTaskIntent" newer ON newer.id=b."requestId"
        WHERE prior_request.id=i.id AND prior_request.decision IS NULL AND prior_request."cancelledAt" IS NOT NULL
          AND newer."proposalId"=i."proposalId" AND newer.revision=i.revision+1
          AND r.state='waiting' AND r."lastReason"='prepared'))
    )
  ) THEN RAISE EXCEPTION 'Worker audit has no matching domain checkpoint' USING ERRCODE='42501'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "authorityAuditEvent_runtime_binding" AFTER INSERT ON "authorityAuditEvent"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_worker_authority_binding();

-- Replace only the function introduced by 0004, retaining all authority predicates.
CREATE OR REPLACE FUNCTION logos_guard_school_task_execution() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
BEGIN
  IF logos_runtime_principal() IS DISTINCT FROM 'worker' OR NEW."executorId" IS DISTINCT FROM session_user::text THEN
    RAISE EXCEPTION 'Execution requires the authenticated worker' USING ERRCODE='42501'; END IF;
  IF logos_lock_owner(NEW."ownerId",false) IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Execution owner is not authorized'; END IF;
  IF NEW."runId" IS NULL OR NEW.generation IS NULL OR NOT EXISTS (
    SELECT 1 FROM "runtimeRun" r JOIN "runtimeSlot" s ON s."runId"=r.id AND s.generation=r.generation
    JOIN "schoolTaskRunBinding" b ON b."runId"=r.id
    WHERE r.id=NEW."runId" AND r."ownerId"=NEW."ownerId" AND r.generation=NEW.generation
      AND r.state='running' AND r."stepKey"='execute' AND r."leaseUntil">clock_timestamp()
      AND s."leaseUntil">clock_timestamp() AND r."attemptDeadlineAt">clock_timestamp() AND r."deadlineAt">clock_timestamp()
      AND b."requestId"=NEW."requestId" AND b."grantId"=NEW."grantId" AND b."sourceId"=NEW."sourceId"
  ) THEN RAISE EXCEPTION 'Execution has no live runtime fence'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "schoolTaskRequest" r JOIN "schoolTaskIntent" i ON i.id=r.id
    JOIN "schoolTaskGrant" g ON g.id=i."grantId" JOIN "schoolTaskSource" s ON s.id=i."sourceId"
    WHERE r.id=NEW."requestId" AND r."ownerId"=NEW."ownerId" AND r.decision='approved'
      AND r."withdrawnAt" IS NULL AND r."cancelledAt" IS NULL AND r."expiresAt">clock_timestamp()
      AND g."revokedAt" IS NULL AND g."expiresAt">clock_timestamp()
      AND s."revokedAt" IS NULL AND s.readable AND s."draftAllowed" AND s."createAllowed"
      AND NOT EXISTS (SELECT 1 FROM "schoolTaskIntent" newer WHERE newer."proposalId"=i."proposalId" AND newer.revision>i.revision)
  ) THEN RAISE EXCEPTION 'Execution authority is not valid'; END IF;
  RETURN NEW;
END;
$$;

-- Existing invoker triggers must resolve real tables even with a hostile
-- caller search_path or a temporary table of the same name.
ALTER FUNCTION logos_check_school_task_effect() SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp;
ALTER FUNCTION logos_guard_school_task_withdrawal() SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp;

CREATE FUNCTION logos_runtime_reservations() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
DECLARE rid uuid; r record; totals record;
BEGIN
  IF TG_TABLE_NAME='runtimeRun' THEN rid:=NEW.id; ELSE rid:=NEW."runId"; END IF;
  SELECT * INTO r FROM "runtimeRun" WHERE id=rid;
  SELECT COALESCE(sum("reservedMs"),0) AS ms, COALESCE(sum("modelCalls"),0) AS calls,
    COALESCE(sum("inputBytes"),0) AS input, COALESCE(sum("outputBytes"),0) AS output INTO totals FROM "runtimeAttempt" WHERE "runId"=rid;
  IF (r."reservedMs",r."modelCalls",r."inputBytes",r."outputBytes") IS DISTINCT FROM (totals.ms,totals.calls,totals.input,totals.output) THEN
    RAISE EXCEPTION 'Runtime reservation mismatch'; END IF;
  IF EXISTS (SELECT 1 FROM "runtimeAttempt" WHERE "runId"=rid AND ("attemptNumber">r."maxAttemptsPerStep" OR "reservedMs"<>r."attemptMs")) THEN
    RAISE EXCEPTION 'Attempt limit exceeded'; END IF;
  IF r.state='running' AND NOT EXISTS (SELECT 1 FROM "runtimeAttempt" a WHERE a."runId"=rid AND a.generation=r.generation
    AND a."stepKey"=r."stepKey" AND a.outcome IS NULL) THEN RAISE EXCEPTION 'Missing active attempt'; END IF;
  IF r.state<>'running' AND EXISTS (SELECT 1 FROM "runtimeAttempt" WHERE "runId"=rid AND outcome IS NULL) THEN RAISE EXCEPTION 'Unfinished attempt'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "runtimeRun_reservations" AFTER INSERT OR UPDATE ON "runtimeRun" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_runtime_reservations();
CREATE CONSTRAINT TRIGGER "runtimeAttempt_reservations" AFTER INSERT OR UPDATE ON "runtimeAttempt" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_runtime_reservations();
