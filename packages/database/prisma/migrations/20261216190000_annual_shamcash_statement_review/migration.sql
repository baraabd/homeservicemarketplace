BEGIN;

-- Manual annual ShamCash uses a private, re-encoded image, never a CLEAN
-- verdict. The immutable upload and owner guards still apply. The namespace
-- alone grants nothing: check the whole receipt, plan and payment binding.
CREATE FUNCTION annual_rendered_shamcash_receipt(intent_id text, receipt_id text, gateway_version integer, expected_digest text)
RETURNS boolean LANGUAGE sql STABLE STRICT AS $$
  SELECT EXISTS (
    SELECT 1 FROM "MoneyPaymentIntent" i
    JOIN "ProviderProfile" p ON p.id=i."providerProfileId"
    JOIN "MoneyIntentBinding" b ON b."paymentIntentId"=i.id
    JOIN "SubscriptionPlanVersion" v ON v.id=i."planVersionId"
    JOIN "MoneyManualReceiptVersion" r ON r."paymentIntentId"=i.id AND r.id=receipt_id
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    WHERE i.id=intent_id AND i.method='SHAM_CASH' AND i.currency='USD'
      AND b."adapterId"='hsm.shamcash.annual' AND b."configVersion"='annual-' || gateway_version
      AND v."billingInterval"='ANNUAL' AND v."priceMinor"=i."totalMinor"
      AND v."planKey" IN ('annual-pro','annual-pro-plus','annual-business')
      AND r.revision=1 AND r."submittedAt" IS NOT NULL AND a.sha256=expected_digest
      AND a."ownerUserId"=p."userId" AND a.purpose='FINANCIAL_RECEIPT' AND a.visibility='RESTRICTED'
      AND a."scanState"='PENDING' AND a."scannedAt" IS NULL AND a."scanSignature" IS NULL
      AND a."uploadCompletedAt" IS NOT NULL AND a."deletedAt" IS NULL AND a."erasureStartedAt" IS NULL
      AND a."sizeBytes" BETWEEN 1 AND 5242880 AND a."declaredMimeType"=a."detectedMimeType"
      AND a."storageKey"='financial-receipts/annual-rendered/' || a.id ||
        CASE a."detectedMimeType" WHEN 'image/png' THEN '.png' WHEN 'image/jpeg' THEN '.jpg' END
  )
$$;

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
      AND a."uploadCompletedAt" IS NOT NULL
      AND (a."scanState"='CLEAN' OR (
        NEW."methodId"='shamcash' AND NEW."countryCode"='SY'
        AND annual_rendered_shamcash_receipt(i.id, r.id, NEW."gatewayVersion", NEW."receiptDigest")
        AND (TG_OP<>'INSERT' OR EXISTS (
          SELECT 1 FROM "ShamCashGatewayConfig" g WHERE g.id='shamcash'
            AND g.version=NEW."gatewayVersion" AND g.value->'enabled'='true'::jsonb
            AND g.value->>'recipientLabel'=NEW.recipient
        ))
      ))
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

-- Preserve independent settlement on every other rail, historical ShamCash
-- upload and pending approval. Inspection by the actual reviewer is mandatory.
CREATE OR REPLACE FUNCTION r30_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "MoneyManualReceiptVersion" r
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    JOIN "MoneyManualReceiptInspection" x ON x.id=NEW."inspectionId"
    WHERE r.id=NEW."receiptId" AND r."paymentIntentId"=NEW."paymentIntentId"
      AND x."receiptId"=r.id AND x."reviewerUserId"=NEW."reviewerUserId" AND x.sha256=a.sha256
      AND a."ownerUserId" <> NEW."reviewerUserId") THEN
    RAISE EXCEPTION 'Manual decision requires this actor inspected the bound receipt' USING ERRCODE='check_violation';
  END IF;
  IF NEW.action IN ('PENDING_APPROVAL','APPROVED') AND NOT EXISTS (
    SELECT 1 FROM "MoneyManualSettlement" s JOIN "MoneyPaymentIntent" i ON i.id=NEW."paymentIntentId"
    JOIN "MoneyIntentBinding" b ON b."paymentIntentId"=i.id
    JOIN "ProviderProfile" p ON p.id=i."providerProfileId"
    WHERE s.id=NEW."settlementId" AND s."amountMinor"=i."totalMinor" AND s.currency=i.currency
      AND s."adapterId"=b."adapterId" AND s.mode=b.mode AND s."accountReference"=b."accountReference"
      AND s."recordedByUserId" <> p."userId"
      AND (s."recordedByUserId" <> NEW."reviewerUserId" OR (
        NEW.action='APPROVED' AND i.status='PROCESSING'
        AND s."evidenceSource"='SHAMCASH_STATEMENT_MATCH'
        AND s."policyVersion"=b."configVersion"
        AND s."occurredAt" <= timezone('UTC', now())
        AND EXISTS (
          SELECT 1 FROM "ShamCashPaymentSubmission" proof
          WHERE proof.id=i.id AND proof.status='pending_review' AND proof."settlementId"=s.id
            AND proof."methodId"='shamcash' AND proof."countryCode"='SY'
            AND proof."transactionRef"=s."referenceCanonical" AND s."occurredAt" <= proof."createdAt"
            AND annual_rendered_shamcash_receipt(i.id, NEW."receiptId", proof."gatewayVersion", proof."receiptDigest")
        )
        AND EXISTS (
          SELECT 1 FROM "UserRole" ur
          JOIN "Role" role ON role.id=ur."roleId" AND role.name='admin' AND role."deletedAt" IS NULL
          JOIN "User" u ON u.id=ur."userId" AND u."isActive" AND u.status='ACTIVE' AND u."deletedAt" IS NULL
          WHERE ur."userId"=NEW."reviewerUserId"
        )
      ))) THEN
    RAISE EXCEPTION 'Manual approval requires independently recorded matching settlement' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;

COMMIT;
