BEGIN;
SET LOCAL lock_timeout = '10s';

-- Publish a new, whole-pound catalogue. Old subscription versions, payments,
-- ledger entries, approvals and audit snapshots retain their original units.
-- Bump revisions so an old checkout must reload. Preserve each last
-- administrative edit timestamp, as the operator did not make this change.
ALTER TABLE "AnnualPlan" DROP CONSTRAINT "AnnualPlan_invariants";
UPDATE "AnnualPlan"
SET version = version + 1,
    value = (value - 'annualPriceUsd') || jsonb_build_object(
      'version', version + 1,
      'annualPriceSyp', CASE code
        WHEN 'basic' THEN 0
        WHEN 'pro' THEN 1000000
        WHEN 'pro_plus' THEN 1500000
        WHEN 'business' THEN 1800000
      END,
      -- Materialize the resolver's factory capacity before leaving revision 1.
      -- A later one-slot override made by an administrator must stay in effect.
      'maxConcurrentActiveJobs', CASE
        WHEN version = 1 AND code IN ('pro', 'pro_plus') AND value->'maxConcurrentActiveJobs' = '1'::jsonb
          THEN '3'::jsonb
        ELSE value->'maxConcurrentActiveJobs' END
    );

ALTER TABLE "AnnualPlan" ADD CONSTRAINT "AnnualPlan_invariants" CHECK ((
  version > 0 AND version = (value->>'version')::integer AND code = value->>'code'
  AND code IN ('basic','pro','pro_plus','business')
  AND value->'serviceCommissionSyp' = '0'::jsonb
  AND (value->>'maxConcurrentActiveJobs')::integer >= 1
  AND (value->>'mapDelayMinutes')::integer >= 0
  AND (value->>'maxScheduledJobs')::integer >= 0
  AND NOT (value ? 'annualPriceUsd')
  AND jsonb_typeof(value->'annualPriceSyp') = 'number'
  AND (value->>'annualPriceSyp')::numeric = trunc((value->>'annualPriceSyp')::numeric)
  AND CASE WHEN code = 'basic' THEN value->'annualPriceSyp' = '0'::jsonb AND value->'isActive' = 'true'::jsonb
           ELSE (value->>'annualPriceSyp')::numeric BETWEEN 1 AND 1000000000 END
) IS TRUE);

-- Do not send a seven-digit SYP amount to a URL that used to expect dollars.
-- Pause ambiguous destinations for review. Keep recipient, QR, and other
-- destination details intact. Existing audit records contain the old links.
-- The deployment role only has CREATE on the application schema. This
-- uniquely named helper is created and dropped within the same transaction.
CREATE FUNCTION migrate_20270102030000_syp_destination(config jsonb, revision integer)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  next_config jsonb := (config - 'sypPerUsd') || jsonb_build_object('version', revision);
  field text;
BEGIN
  FOREACH field IN ARRAY ARRAY['instructionsAr', 'instructionsEn', 'checkoutUrl'] LOOP
    IF config->>field ~* '(دولار|\$|\mUSD\M|\mdollars?\M)' OR
       (field = 'checkoutUrl' AND config->>field LIKE '%{amount}%') THEN
      next_config := next_config || jsonb_build_object(field, '', 'enabled', false);
    END IF;
  END LOOP;
  RETURN next_config;
END $$;

UPDATE "ShamCashGatewayConfig"
SET version = version + 1,
    value = migrate_20270102030000_syp_destination(value, version + 1);
UPDATE "AnnualPaymentMethod"
SET version = version + 1,
    value = migrate_20270102030000_syp_destination(value, version + 1),
    enabled = (migrate_20270102030000_syp_destination(value, version + 1)->>'enabled')::boolean;
DROP FUNCTION migrate_20270102030000_syp_destination(jsonb, integer);

ALTER TABLE "ShamCashGatewayConfig" ADD CONSTRAINT "ShamCashGatewayConfig_no_rate"
  CHECK (NOT (value ? 'sypPerUsd'));
ALTER TABLE "AnnualPaymentMethod" ADD CONSTRAINT "AnnualPaymentMethod_no_rate"
  CHECK (NOT (value ? 'sypPerUsd') AND coalesce(value->>'checkoutUrl','') NOT LIKE '%{amount}%');

-- Preserve private receipt checks for old evidence. Only an inspected rejection
-- may close a pre-migration proof. Neither insertion nor settlement nor approval
-- may use that exception. The two existing adapter functions call this predicate.
CREATE OR REPLACE FUNCTION annual_rendered_receipt(
  intent_id text, receipt_id text, gateway_version integer, expected_digest text, adapter text
) RETURNS boolean LANGUAGE sql STABLE STRICT AS $$
  SELECT EXISTS (
    SELECT 1 FROM "MoneyPaymentIntent" i
    JOIN "ProviderProfile" p ON p.id=i."providerProfileId"
    JOIN "MoneyIntentBinding" b ON b."paymentIntentId"=i.id
    JOIN "SubscriptionPlanVersion" v ON v.id=i."planVersionId"
    JOIN "MoneyManualReceiptVersion" r ON r."paymentIntentId"=i.id AND r.id=receipt_id
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    WHERE i.id=intent_id AND i.currency=v.currency AND i.currency IN ('SYP','USD')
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
      AND ((i.currency='SYP' AND i."totalMinor" % 100 = 0 AND NEW."indicativeSypShown" IS NULL)
        OR (TG_OP='UPDATE' AND NEW.status='rejected' AND i.currency='USD'
          AND NEW."settlementId" IS NOT DISTINCT FROM OLD."settlementId"))
      AND i."totalMinor">0 AND a.sha256=NEW."receiptDigest"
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

COMMIT;
