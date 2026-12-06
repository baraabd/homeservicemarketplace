ALTER TYPE "AuditEventType" ADD VALUE 'PROVIDER_WORK_AREA_CHANGE_REQUESTED';
ALTER TYPE "AuditEventType" ADD VALUE 'PROVIDER_WORK_AREA_CHANGE_CANCELLED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_WORK_AREA_CHANGE_APPROVED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_WORK_AREA_CHANGE_REJECTED';

ALTER TABLE "ProviderProfile" ADD COLUMN "serviceAreaRevision" INTEGER NOT NULL DEFAULT 0;

CREATE TYPE "ProviderWorkAreaChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "ProviderWorkAreaChange" (
  "id" TEXT NOT NULL,
  "providerProfileId" TEXT NOT NULL,
  "baseRevision" INTEGER NOT NULL,
  "previousArea" JSONB NOT NULL,
  "countryCode" TEXT NOT NULL,
  "city" TEXT NOT NULL,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "radiusKm" INTEGER NOT NULL,
  "timezone" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "ProviderWorkAreaChangeStatus" NOT NULL DEFAULT 'PENDING',
  "decisionReason" TEXT,
  "reviewedByUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProviderWorkAreaChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProviderWorkAreaChange_providerProfileId_fkey" FOREIGN KEY ("providerProfileId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProviderWorkAreaChange_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ProviderWorkAreaChange_point_pair_check" CHECK (("lat" IS NULL AND "lng" IS NULL) OR ("lat" IS NOT NULL AND "lng" IS NOT NULL AND "lat" BETWEEN -90 AND 90 AND "lng" BETWEEN -180 AND 180)),
  CONSTRAINT "ProviderWorkAreaChange_revision_check" CHECK ("baseRevision" >= 0),
  CONSTRAINT "ProviderWorkAreaChange_radius_check" CHECK ("radiusKm" > 0 AND "radiusKm" <= 500)
);

CREATE UNIQUE INDEX "ProviderWorkAreaChange_one_pending_per_provider" ON "ProviderWorkAreaChange"("providerProfileId") WHERE "status" = 'PENDING';
CREATE INDEX "ProviderWorkAreaChange_providerProfileId_createdAt_id_idx" ON "ProviderWorkAreaChange"("providerProfileId", "createdAt", "id");
CREATE INDEX "ProviderWorkAreaChange_status_createdAt_id_idx" ON "ProviderWorkAreaChange"("status", "createdAt", "id");
CREATE INDEX "ProviderWorkAreaChange_reviewedByUserId_idx" ON "ProviderWorkAreaChange"("reviewedByUserId");
