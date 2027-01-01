-- Keep immutable historical decisions. Future approvals always require a
-- different user, even if the statement recorder has administrator privileges.
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE OR REPLACE FUNCTION r30_decision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "MoneyManualReceiptVersion" r
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    JOIN "MoneyManualReceiptInspection" x ON x.id=NEW."inspectionId"
    WHERE r.id=NEW."receiptId" AND r."paymentIntentId"=NEW."paymentIntentId"
      AND x."receiptId"=r.id AND x."reviewerUserId"=NEW."reviewerUserId" AND x.sha256=a.sha256
      AND a."ownerUserId" <> NEW."reviewerUserId"
  ) THEN
    RAISE EXCEPTION 'Manual decision requires this actor inspected the bound receipt' USING ERRCODE='check_violation';
  END IF;

  IF NEW.action IN ('PENDING_APPROVAL','APPROVED') THEN
    IF NOT EXISTS (
      SELECT 1 FROM "MoneyManualSettlement" s
      JOIN "MoneyPaymentIntent" i ON i.id=NEW."paymentIntentId"
      JOIN "MoneyIntentBinding" b ON b."paymentIntentId"=i.id
      JOIN "ProviderProfile" p ON p.id=i."providerProfileId"
      WHERE s.id=NEW."settlementId" AND s."amountMinor"=i."totalMinor" AND s.currency=i.currency
        AND s."adapterId"=b."adapterId" AND s.mode=b.mode AND s."accountReference"=b."accountReference"
        AND s."recordedByUserId" <> p."userId" AND s."recordedByUserId" <> NEW."reviewerUserId"
    ) THEN
      RAISE EXCEPTION 'Manual approval requires independently recorded matching settlement' USING ERRCODE='check_violation';
    END IF;

    -- Retain the rendered-image and statement checks for manual ShamCash.
    -- Other rails and previously scanned images keep their normal review flow.
    IF EXISTS (
      SELECT 1 FROM "ShamCashPaymentSubmission" proof
      JOIN "MoneyManualReceiptVersion" r ON r."paymentIntentId"=proof.id
      JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
      WHERE proof.id=NEW."paymentIntentId" AND proof."methodId"='shamcash'
        AND r.id=NEW."receiptId" AND a."scanState" <> 'CLEAN'
    ) THEN
      IF NOT EXISTS (
        SELECT 1 FROM "ShamCashPaymentSubmission" proof
        JOIN "MoneyPaymentIntent" i ON i.id=proof.id
        JOIN "MoneyIntentBinding" b ON b."paymentIntentId"=i.id
        JOIN "MoneyManualSettlement" s ON s.id=proof."settlementId"
        WHERE proof.id=NEW."paymentIntentId" AND proof."settlementId"=NEW."settlementId"
          AND proof.status='pending_review' AND i.status='PROCESSING' AND proof."countryCode"='SY'
          AND s."evidenceSource"='SHAMCASH_STATEMENT_MATCH' AND s."policyVersion"=b."configVersion"
          AND s."occurredAt" <= timezone('UTC', now()) AND s."occurredAt" <= proof."createdAt"
          AND proof."transactionRef"=s."referenceCanonical"
          AND annual_rendered_shamcash_receipt(i.id, NEW."receiptId", proof."gatewayVersion", proof."receiptDigest")
      ) THEN
        RAISE EXCEPTION 'Manual ShamCash statement does not match the bound proof' USING ERRCODE='check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

COMMIT;
