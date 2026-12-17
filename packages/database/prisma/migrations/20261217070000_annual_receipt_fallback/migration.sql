BEGIN;

-- A re-rendered receipt stays PENDING. Both adapters require the same immutable
-- first revision, owner, paid annual plan and private image. The separate entry
-- points keep the ShamCash statement exception exclusive to its original rail.
CREATE FUNCTION annual_rendered_receipt(
  intent_id text, receipt_id text, gateway_version integer, expected_digest text, adapter text
) RETURNS boolean LANGUAGE sql STABLE STRICT AS $$
  SELECT EXISTS (
    SELECT 1 FROM "MoneyPaymentIntent" i
    JOIN "ProviderProfile" p ON p.id=i."providerProfileId"
    JOIN "MoneyIntentBinding" b ON b."paymentIntentId"=i.id
    JOIN "SubscriptionPlanVersion" v ON v.id=i."planVersionId"
    JOIN "MoneyManualReceiptVersion" r ON r."paymentIntentId"=i.id AND r.id=receipt_id
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    WHERE i.id=intent_id AND i.currency='USD'
      AND b."adapterId"=adapter AND b."configVersion"='annual-' || gateway_version
      AND ((adapter='hsm.shamcash.annual' AND i.method='SHAM_CASH')
        OR (adapter='hsm.manual.annual' AND i.method IN ('SYRIATEL_CASH','CASH_OFFICE','MANUAL_EXTERNAL')))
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

-- SQL-standard bodies bind the shared predicate at migration time.
CREATE OR REPLACE FUNCTION annual_rendered_shamcash_receipt(
  intent_id text, receipt_id text, gateway_version integer, expected_digest text
) RETURNS boolean LANGUAGE sql STABLE STRICT
RETURN annual_rendered_receipt(intent_id, receipt_id, gateway_version, expected_digest, 'hsm.shamcash.annual');

CREATE FUNCTION annual_rendered_country_receipt(
  intent_id text, receipt_id text, gateway_version integer, expected_digest text
) RETURNS boolean LANGUAGE sql STABLE STRICT
RETURN annual_rendered_receipt(intent_id, receipt_id, gateway_version, expected_digest, 'hsm.manual.annual');

CREATE OR REPLACE FUNCTION shamcash_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE evidence record;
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

  SELECT r.id, a."scanState", i.method INTO evidence
    FROM "MoneyPaymentIntent" i
    JOIN "MoneyManualReceiptVersion" r ON r."paymentIntentId"=i.id AND r."submittedAt" IS NOT NULL
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    WHERE i.id=NEW.id AND i."providerProfileId"=NEW."providerProfileId"
      AND ((NEW."methodId"='shamcash' AND i.method='SHAM_CASH')
        OR (NEW."methodId"<>'shamcash' AND i.method IN ('SYRIATEL_CASH','CASH_OFFICE','MANUAL_EXTERNAL')))
      AND i.currency='USD' AND i."totalMinor">0 AND a.sha256=NEW."receiptDigest"
      AND a."uploadCompletedAt" IS NOT NULL
      AND (a."scanState"='CLEAN' OR (a."scanState"='PENDING' AND r.revision=1))
      AND ((NEW.status='pending_review' AND i.status='PROCESSING')
        OR (NEW.status='rejected' AND i.status='FAILED' AND EXISTS (
          SELECT 1 FROM "MoneyManualReviewDecision" d WHERE d."receiptId"=r.id AND d.action='REJECTED'))
        OR (NEW.status='approved' AND i.status='SUCCEEDED' AND EXISTS (
          SELECT 1 FROM "MoneyManualSettlementClaim" c
          JOIN "MoneyPaymentConfirmation" p ON p."paymentIntentId"=c."paymentIntentId"
          JOIN "SubscriptionPeriod" sp ON sp."paymentConfirmationId"=p.id
          WHERE c."paymentIntentId"=i.id AND c."settlementId"=NEW."settlementId" AND p."receiptMediaAssetId"=a.id)))
    ORDER BY (a."scanState"='CLEAN') DESC LIMIT 1;

  -- Keep healthy scans independent from the manual-review predicates. Once
  -- submitted, a change to the live destination cannot strand a pending proof.
  IF FOUND THEN
    IF evidence."scanState"='CLEAN' THEN RETURN NEW; END IF;
    IF NEW."methodId"='shamcash' THEN
      IF NEW."countryCode"='SY'
        AND annual_rendered_shamcash_receipt(NEW.id, evidence.id, NEW."gatewayVersion", NEW."receiptDigest")
        AND (TG_OP<>'INSERT' OR EXISTS (
          SELECT 1 FROM "ShamCashGatewayConfig" g WHERE g.id='shamcash'
            AND g.version=NEW."gatewayVersion" AND g.value->'enabled'='true'::jsonb
            AND g.value->>'recipientLabel'=NEW.recipient
        )) THEN RETURN NEW; END IF;
    ELSIF annual_rendered_country_receipt(NEW.id, evidence.id, NEW."gatewayVersion", NEW."receiptDigest")
      AND (TG_OP<>'INSERT' OR EXISTS (
        SELECT 1 FROM "AnnualPaymentMethod" m
        JOIN "MoneyIntentBinding" b ON b."paymentIntentId"=NEW.id
        WHERE m.id=NEW."methodId" AND evidence.method::text=CASE
          WHEN m.value->>'kind'='OFFICE' THEN 'CASH_OFFICE'
          ELSE coalesce(m.value->>'rail','MANUAL_EXTERNAL') END
          -- Match the immutable SHA-256 of JSON.stringify([methodId, recipient]).
          AND b."accountReference"=encode(sha256(convert_to(
            '[' || to_json(m.id)::text || ',' || to_json(NEW.recipient)::text || ']', 'UTF8')), 'hex')
      )) THEN RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Annual proof lacks matching receipt, payment or decision' USING ERRCODE='check_violation';
END $$;

-- r30_decision_guard still requires inspection by the deciding reviewer and
-- independently recorded settlement for every non-ShamCash method.
COMMIT;
