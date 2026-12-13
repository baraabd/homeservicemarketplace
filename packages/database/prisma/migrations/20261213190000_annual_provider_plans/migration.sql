BEGIN;
-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'BOOKING_CASH_CONFIRMATION';

-- AlterTable
ALTER TABLE "Bid" ADD COLUMN     "isPriorityRanked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ProviderProfile" ADD COLUMN     "directoryHandle" UUID NOT NULL DEFAULT gen_random_uuid();

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN     "targetProviderId" TEXT;

-- CreateTable
CREATE TABLE "AnnualPlan" (
    "code" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnualPlan_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "ShamCashGatewayConfig" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShamCashGatewayConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnualPlanAudit" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "changedByAdminId" TEXT NOT NULL,
    "previous" JSONB NOT NULL,
    "next" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnualPlanAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpecialtyReview" (
    "applicationId" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "planVersion" INTEGER NOT NULL,
    "approvalMode" TEXT NOT NULL,
    "queuePriority" TEXT NOT NULL,
    "replacesCategoryId" TEXT,
    "aiConfidence" DOUBLE PRECISION,
    "aiRationale" TEXT,
    "reviewedByAdminId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SpecialtyReview_pkey" PRIMARY KEY ("applicationId")
);

-- CreateTable
CREATE TABLE "JobExecution" (
    "bookingId" TEXT NOT NULL,
    "queued" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "markedFinishedAt" TIMESTAMP(3),
    "autoCloseAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "autoClosed" BOOLEAN NOT NULL DEFAULT false,
    "commissionAmountSyp" INTEGER NOT NULL DEFAULT 0,
    "paymentMethod" TEXT NOT NULL DEFAULT 'CASH',

    CONSTRAINT "JobExecution_pkey" PRIMARY KEY ("bookingId")
);

-- CreateIndex
CREATE INDEX "AnnualPlanAudit_createdAt_id_idx" ON "AnnualPlanAudit"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AnnualPlanAudit_key_version_key" ON "AnnualPlanAudit"("key", "version");

-- CreateIndex
CREATE INDEX "SpecialtyReview_queuePriority_createdAt_idx" ON "SpecialtyReview"("queuePriority", "createdAt");

-- CreateIndex
CREATE INDEX "JobExecution_completedAt_autoCloseAt_idx" ON "JobExecution"("completedAt", "autoCloseAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderProfile_directoryHandle_key" ON "ProviderProfile"("directoryHandle");

-- CreateIndex
CREATE INDEX "ServiceRequest_targetProviderId_status_deletedAt_idx" ON "ServiceRequest"("targetProviderId", "status", "deletedAt");

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_targetProviderId_fkey" FOREIGN KEY ("targetProviderId") REFERENCES "ProviderProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpecialtyReview" ADD CONSTRAINT "SpecialtyReview_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "ProviderCategoryApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobExecution" ADD CONSTRAINT "JobExecution_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ShamCashPaymentSubmission" (
    "id" TEXT NOT NULL,
    "providerProfileId" TEXT NOT NULL,
    "transactionRef" TEXT NOT NULL,
    "receiptDigest" CHAR(64) NOT NULL,
    "gatewayVersion" INTEGER NOT NULL,
    "recipient" TEXT NOT NULL,
    "indicativeSypShown" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'pending_review',
    "settlementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShamCashPaymentSubmission_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShamCashPaymentSubmission_evidence" CHECK (
      "gatewayVersion" >= 1 AND "transactionRef" ~ '^[A-Za-z0-9_./-]{3,100}$'
      AND "receiptDigest" ~ '^[0-9a-f]{64}$' AND length("recipient") > 0
      AND ("indicativeSypShown" IS NULL OR "indicativeSypShown" >= 0)
      AND "status" IN ('pending_review', 'approved', 'rejected')
      AND ("status" <> 'approved' OR "settlementId" IS NOT NULL))
);
CREATE INDEX "ShamCashPaymentSubmission_settlementId_idx" ON "ShamCashPaymentSubmission"("settlementId");
CREATE INDEX "ShamCashPaymentSubmission_providerProfileId_createdAt_idx" ON "ShamCashPaymentSubmission"("providerProfileId","createdAt");
CREATE INDEX "ShamCashPaymentSubmission_status_createdAt_idx" ON "ShamCashPaymentSubmission"("status","createdAt");
CREATE UNIQUE INDEX "shamcash_pending_profile" ON "ShamCashPaymentSubmission"("providerProfileId") WHERE "status"='pending_review';
CREATE UNIQUE INDEX "shamcash_transfer_once" ON "ShamCashPaymentSubmission"(upper("transactionRef")) WHERE "status"<>'rejected';
CREATE UNIQUE INDEX "shamcash_receipt_once" ON "ShamCashPaymentSubmission"("receiptDigest") WHERE "status"<>'rejected';
ALTER TABLE "ShamCashPaymentSubmission" ADD CONSTRAINT "ShamCashPaymentSubmission_id_fkey" FOREIGN KEY ("id") REFERENCES "MoneyPaymentIntent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShamCashPaymentSubmission" ADD CONSTRAINT "ShamCashPaymentSubmission_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "MoneyManualSettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION shamcash_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND (
    OLD.status <> 'pending_review'
    OR (OLD."settlementId" IS NOT NULL AND NEW."settlementId" IS DISTINCT FROM OLD."settlementId")
    OR (to_jsonb(NEW)-'status'-'settlementId') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'settlementId'))) THEN
    RAISE EXCEPTION 'Immutable ShamCash evidence' USING ERRCODE='restrict_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "MoneyPaymentIntent" i
    JOIN "MoneyManualReceiptVersion" r ON r."paymentIntentId"=i.id AND r."submittedAt" IS NOT NULL
    JOIN "MediaAsset" a ON a.id=r."mediaAssetId"
    WHERE i.id=NEW.id AND i.method='SHAM_CASH' AND i."providerProfileId"=NEW."providerProfileId"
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
    RAISE EXCEPTION 'ShamCash proof lacks matching receipt, payment or decision' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "shamcash_evidence_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ShamCashPaymentSubmission"
  FOR EACH ROW EXECUTE FUNCTION shamcash_evidence_guard();

ALTER TABLE "JobExecution" ADD CONSTRAINT "JobExecution_cash_only"
  CHECK ("commissionAmountSyp" = 0 AND "paymentMethod" = 'CASH');
ALTER TABLE "SpecialtyReview" ADD CONSTRAINT "SpecialtyReview_route"
  CHECK ("planVersion" > 0 AND "approvalMode" IN ('admin_low_priority','ai_auto')
    AND "queuePriority" IN ('low','normal','high') AND ("aiConfidence" IS NULL OR "aiConfidence" BETWEEN 0 AND 1));
ALTER TABLE "AnnualPlan" ADD CONSTRAINT "AnnualPlan_invariants" CHECK ((
  "version" > 0 AND "version" = ("value"->>'version')::integer AND "code" = "value"->>'code'
  AND "code" IN ('basic','pro','pro_plus','business')
  AND "value"->'serviceCommissionSyp' = '0'::jsonb
  AND ("value"->>'maxConcurrentActiveJobs')::integer >= 1
  AND ("value"->>'mapDelayMinutes')::integer >= 0
  AND ("value"->>'maxScheduledJobs')::integer >= 0
  AND CASE WHEN "code"='basic' THEN "value"->'annualPriceUsd' = '0'::jsonb AND "value"->'isActive' = 'true'::jsonb
           ELSE ("value"->>'annualPriceUsd')::numeric > 0 END
) IS TRUE);
ALTER TABLE "ShamCashGatewayConfig" ADD CONSTRAINT "ShamCashGatewayConfig_singleton"
  CHECK (("id"='shamcash' AND "version" > 0 AND "version" = ("value"->>'version')::integer) IS TRUE);
ALTER TABLE "AnnualPlanAudit" ADD CONSTRAINT "AnnualPlanAudit_revision" CHECK ((
  "version" = ("previous"->>'version')::integer + 1 AND "version" = ("next"->>'version')::integer
  AND length(trim("reason")) BETWEEN 3 AND 500 AND length("changedByAdminId") > 0
) IS TRUE);

CREATE FUNCTION annual_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Annual plan revisions are append only' USING ERRCODE='restrict_violation';
END $$;
CREATE TRIGGER "AnnualPlanAudit_immutable" BEFORE UPDATE OR DELETE ON "AnnualPlanAudit"
  FOR EACH ROW EXECUTE FUNCTION annual_history_immutable();

-- Sales are disabled until an admin supplies real destination details.
INSERT INTO "ShamCashGatewayConfig" ("id", "version", "value") VALUES
('shamcash', 1, '{"version":1,"enabled":false,"qrImageUrl":"","recipientLabel":"","instructionsAr":"","instructionsEn":"","sypPerUsd":null}');

-- The four provider-facing names are independent of stable billing keys.
INSERT INTO "AnnualPlan" ("code","version","value") VALUES
('basic', 1, '{
  "code": "basic",
  "version": 1,
  "nameAr": "المجانية",
  "nameEn": "Free",
  "isActive": true,
  "annualPriceUsd": 0,
  "serviceCommissionSyp": 0,
  "maxSpecialties": 1,
  "specialtyApprovalMode": "admin_low_priority",
  "aiConfidenceThreshold": 0.9,
  "mapDelayMinutes": 15,
  "maxRadiusKm": 3,
  "directoryTier": "none",
  "directBookingEnabled": false,
  "maxConcurrentActiveJobs": 1,
  "maxScheduledJobs": 0,
  "allowScheduledQueueWhenBusy": false,
  "priorityBidPlacement": false,
  "autoCloseHours": 48,
  "priorityAlerts": false,
  "maxPortfolioItems": 5,
  "qrCardEnabled": false
}'),
('pro', 1, '{
  "code": "pro",
  "version": 1,
  "nameAr": "الفضية",
  "nameEn": "Silver",
  "isActive": true,
  "annualPriceUsd": 80,
  "serviceCommissionSyp": 0,
  "maxSpecialties": 3,
  "specialtyApprovalMode": "ai_auto",
  "aiConfidenceThreshold": 0.9,
  "mapDelayMinutes": 0,
  "maxRadiusKm": 10,
  "directoryTier": "certified_craftsman",
  "directBookingEnabled": false,
  "maxConcurrentActiveJobs": 1,
  "maxScheduledJobs": 1,
  "allowScheduledQueueWhenBusy": true,
  "priorityBidPlacement": true,
  "autoCloseHours": 48,
  "priorityAlerts": false,
  "maxPortfolioItems": 10,
  "qrCardEnabled": false
}'),
('pro_plus', 1, '{
  "code": "pro_plus",
  "version": 1,
  "nameAr": "الذهبية",
  "nameEn": "Gold",
  "isActive": true,
  "annualPriceUsd": 100,
  "serviceCommissionSyp": 0,
  "maxSpecialties": 3,
  "specialtyApprovalMode": "ai_auto",
  "aiConfidenceThreshold": 0.9,
  "mapDelayMinutes": 0,
  "maxRadiusKm": 15,
  "directoryTier": "certified_craftsman_plus",
  "directBookingEnabled": true,
  "maxConcurrentActiveJobs": 1,
  "maxScheduledJobs": 1,
  "allowScheduledQueueWhenBusy": true,
  "priorityBidPlacement": true,
  "autoCloseHours": 48,
  "priorityAlerts": false,
  "maxPortfolioItems": 20,
  "qrCardEnabled": true
}'),
('business', 1, '{
  "code": "business",
  "version": 1,
  "nameAr": "الورش والشركات",
  "nameEn": "Workshops & companies",
  "isActive": true,
  "annualPriceUsd": 120,
  "serviceCommissionSyp": 0,
  "maxSpecialties": null,
  "specialtyApprovalMode": "ai_auto",
  "aiConfidenceThreshold": 0.9,
  "mapDelayMinutes": 0,
  "maxRadiusKm": null,
  "directoryTier": "certified_workshop",
  "directBookingEnabled": true,
  "maxConcurrentActiveJobs": 3,
  "maxScheduledJobs": 1,
  "allowScheduledQueueWhenBusy": true,
  "priorityBidPlacement": true,
  "autoCloseHours": 48,
  "priorityAlerts": true,
  "maxPortfolioItems": 30,
  "qrCardEnabled": true
}');
COMMIT;
