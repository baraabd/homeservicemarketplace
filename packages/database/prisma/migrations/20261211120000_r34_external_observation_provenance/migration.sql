-- R34 adds an explicit subject for independently observed provider facts.
-- Preserve the original financial guards and migrations; no rows or grants are
-- created, and no existing evidence is rewritten by this forward migration.
BEGIN;

ALTER TABLE "MoneyReconciliationException"
  DROP CONSTRAINT "MoneyReconciliationException_subject_type",
  ADD CONSTRAINT "MoneyReconciliationException_subject_type" CHECK (
    "subjectType" IN (
      'PaymentConfirmation', 'LedgerTransaction', 'Refund', 'SubscriptionPeriod',
      'ExternalObservation'
    )
  );

CREATE FUNCTION r34_external_observation_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."subjectType" = 'ExternalObservation' THEN
    PERFORM 1 FROM "MoneyReconciliationObservation"
      WHERE "id" = NEW."subjectId" FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'External observation exceptions require durable source evidence'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER r34_external_observation_reference_guard
  BEFORE INSERT OR UPDATE OF "subjectType", "subjectId" ON "MoneyReconciliationException"
  FOR EACH ROW EXECUTE FUNCTION r34_external_observation_reference();

CREATE FUNCTION r34_external_observation_case_provenance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "MoneyReconciliationException"
    WHERE "id" = NEW."exceptionId" AND "subjectType" = 'ExternalObservation'
  ) AND NOT EXISTS (
    SELECT 1 FROM "MoneyReconciliationException" e
    JOIN "MoneyReconciliationObservation" o ON o."id" = e."subjectId"
    JOIN "MoneyReconciliationWindow" w ON w."id" = NEW."windowId"
    WHERE e."id" = NEW."exceptionId"
      AND (o."adapterId", o."mode", o."accountReference", o."currency") =
          (w."adapterId", w."mode", w."accountReference", w."currency")
      AND o."payloadDigest" = NEW."originalEvidenceDigest"
      AND o."observedAt" >= w."startsAt" AND o."observedAt" < w."endsAt"
  ) THEN
    RAISE EXCEPTION 'External observation cases must retain source scope, digest and time bounds'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER r34_external_observation_case_provenance_guard
  BEFORE INSERT OR UPDATE OF "exceptionId", "windowId", "originalEvidenceDigest" ON "MoneyReconciliationCase"
  FOR EACH ROW EXECUTE FUNCTION r34_external_observation_case_provenance();

-- An observation is globally deduplicated across overlapping windows. Its
-- first window ID need not equal the case window ID, but the immutable source
-- scope, fact digest and membership of the chosen half-open window must match.
-- Fail closed on pre-existing drift instead of silently repairing history.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "MoneyReconciliationException" e
    LEFT JOIN "MoneyReconciliationObservation" o ON o."id" = e."subjectId"
    WHERE e."subjectType" = 'ExternalObservation' AND o."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Existing external observation exception lacks durable source evidence'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "MoneyReconciliationCase" c
    JOIN "MoneyReconciliationException" e ON e."id" = c."exceptionId"
    JOIN "MoneyReconciliationObservation" o ON o."id" = e."subjectId"
    JOIN "MoneyReconciliationWindow" w ON w."id" = c."windowId"
    WHERE e."subjectType" = 'ExternalObservation' AND (
      (o."adapterId", o."mode", o."accountReference", o."currency") IS DISTINCT FROM
      (w."adapterId", w."mode", w."accountReference", w."currency")
      OR o."payloadDigest" IS DISTINCT FROM c."originalEvidenceDigest"
      OR o."observedAt" < w."startsAt" OR o."observedAt" >= w."endsAt"
    )
  ) THEN
    RAISE EXCEPTION 'Existing external observation case has inconsistent source provenance'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

COMMIT;
