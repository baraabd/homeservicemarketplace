ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_PROFILE_CORRECTION_REQUESTED';
ALTER TYPE "AuditEventType" ADD VALUE 'PROVIDER_PROFILE_CORRECTION_SUBMITTED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_PROFILE_CORRECTION_APPROVED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_PROFILE_CORRECTION_REJECTED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_PROFILE_CORRECTION_CANCELLED';
ALTER TYPE "AuditEventType" ADD VALUE 'VERIFICATION_CASE_SUBMISSION_REQUESTED';

CREATE TYPE "ProviderProfileCorrectionStatus" AS ENUM (
  'REQUESTED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'
);

CREATE TABLE "ProviderProfileCorrection" (
  "id" TEXT NOT NULL,
  "providerProfileId" TEXT NOT NULL,
  "status" "ProviderProfileCorrectionStatus" NOT NULL DEFAULT 'REQUESTED',
  "fields" TEXT[] NOT NULL,
  "previousValues" JSONB NOT NULL,
  "proposedValues" JSONB,
  "reasonCode" TEXT NOT NULL,
  "providerMessage" TEXT NOT NULL,
  "requestedByUserId" TEXT NOT NULL,
  "requestIdempotencyKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "responseMessage" TEXT,
  "submittedAt" TIMESTAMP(3),
  "submittedByUserId" TEXT,
  "submitIdempotencyKey" TEXT,
  "submitHash" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decidedByUserId" TEXT,
  "decisionReasonCode" TEXT,
  "decisionMessage" TEXT,
  "decisionIdempotencyKey" TEXT,
  "decisionHash" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProviderProfileCorrection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProviderProfileCorrection_providerProfileId_fkey" FOREIGN KEY ("providerProfileId")
    REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProviderProfileCorrection_fields_check" CHECK (
    cardinality("fields") BETWEEN 1 AND 5 AND
    "fields" <@ ARRAY['displayName', 'headline', 'bio', 'yearsOfExperience', 'professionSince']::TEXT[] AND
    ('yearsOfExperience' = ANY("fields")) = ('professionSince' = ANY("fields"))
  ),
  CONSTRAINT "ProviderProfileCorrection_response_check" CHECK (
    ("status" IN ('REQUESTED', 'CANCELLED')) OR
    ("submittedAt" IS NOT NULL AND "proposedValues" IS NOT NULL AND "submitHash" IS NOT NULL)
  ),
  CONSTRAINT "ProviderProfileCorrection_decision_check" CHECK (
    ("status" IN ('REQUESTED', 'SUBMITTED') AND "decidedAt" IS NULL) OR
    ("status" IN ('APPROVED', 'REJECTED', 'CANCELLED') AND "decidedAt" IS NOT NULL
      AND "decisionReasonCode" IS NOT NULL AND "decisionMessage" IS NOT NULL
      AND "decisionHash" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "ProviderProfileCorrection_request_receipt_key"
  ON "ProviderProfileCorrection"("providerProfileId", "requestIdempotencyKey");
CREATE UNIQUE INDEX "ProviderProfileCorrection_one_active_per_profile"
  ON "ProviderProfileCorrection"("providerProfileId") WHERE "status" IN ('REQUESTED', 'SUBMITTED');
CREATE INDEX "ProviderProfileCorrection_providerProfileId_createdAt_id_idx"
  ON "ProviderProfileCorrection"("providerProfileId", "createdAt", "id");
CREATE INDEX "ProviderProfileCorrection_status_createdAt_idx"
  ON "ProviderProfileCorrection"("status", "createdAt");
