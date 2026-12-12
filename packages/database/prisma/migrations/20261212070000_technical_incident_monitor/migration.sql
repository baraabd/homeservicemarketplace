-- CreateEnum
CREATE TYPE "TechnicalIncidentStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED');

-- CreateEnum
CREATE TYPE "TechnicalIncidentPriority" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateTable
CREATE TABLE "TechnicalIncident" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "route" VARCHAR(240) NOT NULL,
    "status" "TechnicalIncidentStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "TechnicalIncidentPriority" NOT NULL DEFAULT 'HIGH',
    "occurrenceCount" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "assigneeId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TechnicalIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicalIncidentOccurrence" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "eventKey" VARCHAR(64) NOT NULL,
    "source" VARCHAR(10) NOT NULL,
    "actorUserId" TEXT,
    "statusCode" INTEGER,
    "requestId" VARCHAR(128),
    "operation" VARCHAR(40),
    "onboardingStep" VARCHAR(30),
    "release" VARCHAR(64),
    "diagnosticCode" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicalIncidentOccurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicalIncidentEvent" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "actorUserId" TEXT,
    "status" "TechnicalIncidentStatus" NOT NULL,
    "priority" "TechnicalIncidentPriority" NOT NULL,
    "assigneeId" TEXT,
    "resolutionCode" VARCHAR(40),
    "note" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicalIncidentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderOnboardingDeferral" (
    "id" TEXT NOT NULL,
    "providerProfileId" TEXT NOT NULL,
    "taskId" VARCHAR(30) NOT NULL,
    "incidentId" TEXT NOT NULL,
    "pendingData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "ProviderOnboardingDeferral_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TechnicalIncident_number_key" ON "TechnicalIncident"("number");

-- CreateIndex
CREATE UNIQUE INDEX "TechnicalIncident_fingerprint_key" ON "TechnicalIncident"("fingerprint");

-- CreateIndex
CREATE INDEX "TechnicalIncident_status_priority_lastSeenAt_id_idx" ON "TechnicalIncident"("status", "priority", "lastSeenAt", "id");

-- CreateIndex
CREATE INDEX "TechnicalIncident_assigneeId_status_idx" ON "TechnicalIncident"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "TechnicalIncidentOccurrence_incidentId_createdAt_id_idx" ON "TechnicalIncidentOccurrence"("incidentId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "TechnicalIncidentOccurrence_actorUserId_createdAt_idx" ON "TechnicalIncidentOccurrence"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "TechnicalIncidentOccurrence_createdAt_idx" ON "TechnicalIncidentOccurrence"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TechnicalIncidentOccurrence_incidentId_eventKey_key" ON "TechnicalIncidentOccurrence"("incidentId", "eventKey");

-- CreateIndex
CREATE INDEX "TechnicalIncidentEvent_incidentId_createdAt_id_idx" ON "TechnicalIncidentEvent"("incidentId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "TechnicalIncidentEvent_actorUserId_idx" ON "TechnicalIncidentEvent"("actorUserId");

-- CreateIndex
CREATE INDEX "TechnicalIncidentEvent_assigneeId_idx" ON "TechnicalIncidentEvent"("assigneeId");

-- CreateIndex
CREATE INDEX "ProviderOnboardingDeferral_incidentId_idx" ON "ProviderOnboardingDeferral"("incidentId");

-- CreateIndex
CREATE INDEX "ProviderOnboardingDeferral_providerProfileId_resolvedAt_idx" ON "ProviderOnboardingDeferral"("providerProfileId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderOnboardingDeferral_providerProfileId_taskId_key" ON "ProviderOnboardingDeferral"("providerProfileId", "taskId");

-- AddForeignKey
ALTER TABLE "TechnicalIncident" ADD CONSTRAINT "TechnicalIncident_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalIncidentOccurrence" ADD CONSTRAINT "TechnicalIncidentOccurrence_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "TechnicalIncident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalIncidentOccurrence" ADD CONSTRAINT "TechnicalIncidentOccurrence_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalIncidentEvent" ADD CONSTRAINT "TechnicalIncidentEvent_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "TechnicalIncident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalIncidentEvent" ADD CONSTRAINT "TechnicalIncidentEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalIncidentEvent" ADD CONSTRAINT "TechnicalIncidentEvent_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderOnboardingDeferral" ADD CONSTRAINT "ProviderOnboardingDeferral_providerProfileId_fkey" FOREIGN KEY ("providerProfileId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderOnboardingDeferral" ADD CONSTRAINT "ProviderOnboardingDeferral_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "TechnicalIncident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TechnicalIncident" ADD CONSTRAINT "TechnicalIncident_counters_check"
CHECK ("occurrenceCount" >= 0 AND "version" >= 0);
ALTER TABLE "TechnicalIncidentOccurrence" ADD CONSTRAINT "TechnicalIncidentOccurrence_source_check"
CHECK ("source" IN ('SERVER', 'FRONTEND'));
ALTER TABLE "TechnicalIncidentOccurrence" ADD CONSTRAINT "TechnicalIncidentOccurrence_status_check"
CHECK ("statusCode" IS NULL OR "statusCode" BETWEEN 500 AND 599);
ALTER TABLE "ProviderOnboardingDeferral" ADD CONSTRAINT "ProviderOnboardingDeferral_task_check"
CHECK ("taskId" IN ('PORTFOLIO', 'WORKING_HOURS', 'PUBLIC_PROFILE'));

