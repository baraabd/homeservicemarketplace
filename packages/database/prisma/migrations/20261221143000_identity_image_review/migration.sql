ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'VERIFICATION_IMAGE_REVIEWED';

ALTER TABLE "VerificationDocument"
  ADD COLUMN "manualReviewedAt" TIMESTAMP(3),
  ADD COLUMN "manualReviewerId" TEXT,
  ADD COLUMN "manualReviewAssetId" TEXT,
  ADD CONSTRAINT "VerificationDocument_manual_review_binding" CHECK (
    ("manualReviewedAt" IS NULL AND "manualReviewerId" IS NULL AND "manualReviewAssetId" IS NULL)
    OR ("manualReviewedAt" IS NOT NULL AND "manualReviewerId" IS NOT NULL
      AND "manualReviewAssetId" IS NOT NULL AND "manualReviewAssetId" = "mediaAssetId")
  );
