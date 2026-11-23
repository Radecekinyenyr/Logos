-- Protect domain writes themselves, not only the audits that callers may omit.
-- Deferred checks preserve PR 1A preparation order, including supersession.
CREATE FUNCTION logos_worker_preparation_complete() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, __LOGOS_SCHEMA__, pg_temp AS $$
DECLARE cancelling boolean := TG_OP='UPDATE'; valid boolean;
BEGIN
  IF logos_runtime_principal() IS DISTINCT FROM 'worker' THEN RETURN NULL; END IF;
  IF cancelling THEN
    IF NEW."cancelledAt" IS NOT DISTINCT FROM OLD."cancelledAt" THEN RETURN NULL; END IF;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM "schoolTaskRunBinding" b
    JOIN "runtimeRun" r ON r.id=b."runId"
    JOIN "schoolTaskIntent" i ON i.id=b."requestId"
    JOIN "schoolTaskRequest" q ON q.id=i.id
    JOIN "runtimeAttempt" a ON a."runId"=r.id AND a.generation=r.generation
    JOIN "authorityAuditEvent" audit ON audit."subjectId"=i.id AND audit."ownerId"=i."ownerId"
      AND audit."eventType"='intent.proposed' AND audit.reason='synthetic_preparation'
    WHERE b."ownerId"=NEW."ownerId" AND r.state='waiting' AND r."lastReason"='prepared'
      AND r."waitReason"='approval' AND q.decision IS NULL AND q."cancelledAt" IS NULL
      AND a."stepKey"='prepare' AND a.outcome='completed'
      -- Require this transaction's checkpoint, not a historical preparation.
      AND r.xmin=pg_current_xact_id()::xid AND audit.xmin=pg_current_xact_id()::xid
      AND CASE WHEN cancelling THEN EXISTS (
        SELECT 1 FROM "schoolTaskIntent" prior
        JOIN "authorityAuditEvent" cancelled ON cancelled."subjectId"=prior.id AND cancelled."ownerId"=prior."ownerId"
          AND cancelled."eventType"='request.cancelled' AND cancelled.reason='superseded'
        WHERE prior.id=NEW.id AND prior."proposalId"=i."proposalId" AND prior.revision+1=i.revision
          AND cancelled.xmin=pg_current_xact_id()::xid
      ) WHEN TG_TABLE_NAME='schoolTaskProposal' THEN i."proposalId"=NEW.id
        ELSE i.id=NEW.id END
  ) INTO valid;
  IF NOT valid THEN RAISE EXCEPTION 'Worker preparation requires atomic runtime checkpoint and audit' USING ERRCODE='42501'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "schoolTaskProposal_runtime_write" AFTER INSERT ON "schoolTaskProposal"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_worker_preparation_complete();
CREATE CONSTRAINT TRIGGER "schoolTaskIntent_runtime_write" AFTER INSERT ON "schoolTaskIntent"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_worker_preparation_complete();
CREATE CONSTRAINT TRIGGER "schoolTaskRequest_runtime_write" AFTER INSERT OR UPDATE ON "schoolTaskRequest"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION logos_worker_preparation_complete();
