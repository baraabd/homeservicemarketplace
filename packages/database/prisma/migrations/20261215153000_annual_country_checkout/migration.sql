-- Existing review, inspection, posting and subscription constraints remain authoritative.
ALTER TYPE "MoneyPaymentMethod" ADD VALUE IF NOT EXISTS 'MANUAL_EXTERNAL';
ALTER TABLE "ProviderProfile" ADD COLUMN "annualEnrolled" BOOLEAN NOT NULL DEFAULT false;

-- Keep enrollment when an approved subscriber later moves to a different market.
-- Membership dates and payment validity are still resolved independently.
UPDATE "ProviderProfile" p SET "annualEnrolled"=true
WHERE EXISTS (
  SELECT 1 FROM "ShamCashPaymentSubmission" s
  WHERE s."providerProfileId"=p.id AND s.status='approved'
);

CREATE TABLE "AnnualPaymentMethod" (
  "id" TEXT PRIMARY KEY,
  "countryCode" CHAR(2) NOT NULL,
  "version" INTEGER NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "value" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnnualPaymentMethod_identity" CHECK ((
    "countryCode" ~ '^[A-Z]{2}$' AND "version" >= 1 AND id <> 'shamcash'
    AND "value"->>'id'=id AND "value"->>'countryCode'="countryCode"
    AND "value"->'version'=to_jsonb("version") AND "value"->'enabled'=to_jsonb(enabled)
    AND "value"->>'kind' IN ('QR','TRANSFER','LINK','OFFICE')
  ) IS TRUE)
);
CREATE INDEX "AnnualPaymentMethod_countryCode_enabled_idx" ON "AnnualPaymentMethod"("countryCode", "enabled");

-- The first revision of a newly created destination has no predecessor.
ALTER TABLE "AnnualPlanAudit" DROP CONSTRAINT "AnnualPlanAudit_revision",
  ADD CONSTRAINT "AnnualPlanAudit_revision" CHECK ((
    (CASE WHEN "previous"='null'::jsonb THEN
      "version"=1 AND key='method:' || ("next"->>'id')
    ELSE "version"=("previous"->>'version')::integer+1 END)
    AND "version"=("next"->>'version')::integer
    AND length(trim("reason")) BETWEEN 3 AND 500 AND length("changedByAdminId") > 0
  ) IS TRUE);

-- Backfill old proofs in place. Never mutate the original recipient or receipt.
ALTER TABLE "ShamCashPaymentSubmission"
  ADD COLUMN "methodId" TEXT NOT NULL DEFAULT 'shamcash',
  ADD COLUMN "methodNameAr" TEXT NOT NULL DEFAULT 'شام كاش',
  ADD COLUMN "methodNameEn" TEXT NOT NULL DEFAULT 'ShamCash',
  ADD COLUMN "countryCode" CHAR(2) NOT NULL DEFAULT 'SY',
  ADD CONSTRAINT "annual_method_snapshot" CHECK (
    "countryCode" ~ '^[A-Z]{2}$' AND length("methodNameAr") BETWEEN 1 AND 64
    AND length("methodNameEn") BETWEEN 1 AND 64 AND ("methodId"<>'shamcash' OR "countryCode"='SY')
  );
-- Different payment systems issue overlapping reference numbers. The global receipt
-- hash and one-open-request indexes still apply across all methods.
CREATE UNIQUE INDEX "annual_transfer_once" ON "ShamCashPaymentSubmission"("methodId",upper("transactionRef")) WHERE "status"<>'rejected';
-- One account may be offered under several display methods or replaced by a
-- new configuration. A second photograph cannot make a transfer spendable twice.
CREATE UNIQUE INDEX "annual_recipient_transfer_once" ON "ShamCashPaymentSubmission"
  ("countryCode", upper(btrim("recipient")), upper("transactionRef")) WHERE "status"<>'rejected';
DROP INDEX "shamcash_transfer_once";

CREATE OR REPLACE FUNCTION shamcash_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND (
    OLD.status <> 'pending_review'
    OR (OLD."settlementId" IS NOT NULL AND NEW."settlementId" IS DISTINCT FROM OLD."settlementId")
    OR (to_jsonb(NEW)-'status'-'settlementId') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'settlementId'))) THEN
    RAISE EXCEPTION 'Immutable ShamCash evidence or annual proof' USING ERRCODE='restrict_violation';
  END IF;
  IF TG_OP='INSERT' AND NEW."methodId"<>'shamcash' AND NOT EXISTS (
    SELECT 1 FROM "AnnualPaymentMethod" m WHERE m.id=NEW."methodId"
      AND m.enabled AND m.version=NEW."gatewayVersion" AND m."countryCode"=NEW."countryCode"
      AND m.value->>'recipientLabel'=NEW.recipient
      AND m.value->>'nameAr'=NEW."methodNameAr" AND m.value->>'nameEn'=NEW."methodNameEn"
  ) THEN
    RAISE EXCEPTION 'Stale annual destination' USING ERRCODE='check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "MoneyPaymentIntent" i
    JOIN "MoneyManualReceiptVersion" r ON r."paymentIntentId"=i.id AND r."submittedAt" IS NOT NULL
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    WHERE i.id=NEW.id AND i."providerProfileId"=NEW."providerProfileId"
      AND ((NEW."methodId"='shamcash' AND i.method='SHAM_CASH')
        OR (NEW."methodId"<>'shamcash' AND i.method::text IN ('SYRIATEL_CASH','CASH_OFFICE','MANUAL_EXTERNAL')))
      AND i.currency='USD' AND i."totalMinor">0 AND a.sha256=NEW."receiptDigest"
      AND a."scanState"='CLEAN' AND a."uploadCompletedAt" IS NOT NULL
      AND ((NEW.status='pending_review' AND i.status='PROCESSING')
        OR (NEW.status='rejected' AND i.status='FAILED' AND EXISTS (
          SELECT 1 FROM "MoneyManualReviewDecision" d WHERE d."receiptId"=r.id AND d.action='REJECTED'))
        OR (NEW.status='approved' AND i.status='SUCCEEDED' AND EXISTS (
          SELECT 1 FROM "MoneyManualSettlementClaim" c
          JOIN "MoneyPaymentConfirmation" p ON p."paymentIntentId"=c."paymentIntentId"
          JOIN "SubscriptionPeriod" sp ON sp."paymentConfirmationId"=p.id
          WHERE c."paymentIntentId"=i.id AND c."settlementId"=NEW."settlementId" AND p."receiptMediaAssetId"=a.id)))) THEN
    RAISE EXCEPTION 'Annual proof lacks matching receipt, payment or decision' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
