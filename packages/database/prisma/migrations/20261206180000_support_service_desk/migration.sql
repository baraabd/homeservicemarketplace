-- PostgreSQL requires new enum labels to be committed before an index can
-- reference them. Keep the additive enum extension and the schema/backfill in
-- explicit separate transactions; existing ticket data is never removed.
BEGIN;
ALTER TYPE "SupportTicketStatus" ADD VALUE 'IN_PROGRESS';
ALTER TYPE "SupportTicketStatus" ADD VALUE 'PENDING';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_SUPPORT_ASSIGNED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_SUPPORT_RELEASED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_SUPPORT_PENDING';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_SUPPORT_RESUMED';
ALTER TYPE "AuditEventType" ADD VALUE 'ADMIN_SUPPORT_AVAILABILITY_CHANGED';
ALTER TYPE "AuditEventType" ADD VALUE 'SUPPORT_FEEDBACK_SUBMITTED';
COMMIT;

BEGIN;
-- The original support migration allowed only OPEN in the nonclosed branch.
-- Extend that invariant atomically before any new lifecycle states are used.
ALTER TABLE "SupportTicket" DROP CONSTRAINT "support_ticket_close_consistent";
ALTER TABLE "SupportTicket" ADD CONSTRAINT "support_ticket_close_consistent"
  CHECK (
    ("status" IN ('OPEN', 'IN_PROGRESS', 'PENDING') AND "closedAt" IS NULL AND "closedByUserId" IS NULL)
    OR ("status" = 'CLOSED' AND "closedAt" IS NOT NULL)
  );
ALTER TABLE "SupportTicket"
  ADD COLUMN "ticketNumber" SERIAL NOT NULL,
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "assignedToUserId" TEXT,
  ADD COLUMN "assignedAt" TIMESTAMP(3),
  ADD COLUMN "queueEnteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "SupportTicket" SET "queueEnteredAt" = "createdAt";
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_assignedToUserId_fkey"
  FOREIGN KEY ("assignedToUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_revision_nonnegative" CHECK ("revision" >= 0);
CREATE UNIQUE INDEX "SupportTicket_ticketNumber_key" ON "SupportTicket"("ticketNumber");
CREATE INDEX "SupportTicket_status_queueEnteredAt_ticketNumber_idx"
  ON "SupportTicket"("status", "queueEnteredAt", "ticketNumber");
CREATE INDEX "SupportTicket_assignedToUserId_status_idx" ON "SupportTicket"("assignedToUserId", "status");
-- Prisma cannot express a partial unique index. This is the final arbiter
-- when different replicas attempt to give one operator two live chats.
CREATE UNIQUE INDEX "SupportTicket_one_active_per_operator"
  ON "SupportTicket"("assignedToUserId") WHERE "status" = 'IN_PROGRESS' AND "assignedToUserId" IS NOT NULL;

CREATE TABLE "SupportTicketResolution" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "resolvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedByUserId" TEXT,
  "summary" TEXT,
  CONSTRAINT "SupportTicketResolution_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportTicketResolution_ticketId_fkey" FOREIGN KEY ("ticketId")
    REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupportTicketResolution_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "SupportTicketResolution_revision_nonnegative" CHECK ("revision" >= 0)
);
CREATE UNIQUE INDEX "SupportTicketResolution_ticketId_revision_key" ON "SupportTicketResolution"("ticketId", "revision");
CREATE INDEX "SupportTicketResolution_ticketId_resolvedAt_idx" ON "SupportTicketResolution"("ticketId", "resolvedAt");
CREATE INDEX "SupportTicketResolution_resolvedByUserId_resolvedAt_idx" ON "SupportTicketResolution"("resolvedByUserId", "resolvedAt");

-- Old closed tickets already have a durable close decision. Give that decision
-- a stable identifier so their owners may rate it without reopening anything.
INSERT INTO "SupportTicketResolution" ("id", "ticketId", "revision", "resolvedAt", "resolvedByUserId")
SELECT 'support-legacy-close-' || "id", "id", 0, COALESCE("closedAt", "updatedAt"), "closedByUserId"
FROM "SupportTicket" WHERE "status" = 'CLOSED';

CREATE TABLE "SupportTicketRating" (
  "id" TEXT NOT NULL,
  "resolutionId" TEXT NOT NULL,
  "score" INTEGER NOT NULL,
  "comment" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportTicketRating_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportTicketRating_resolutionId_fkey" FOREIGN KEY ("resolutionId")
    REFERENCES "SupportTicketResolution"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupportTicketRating_score_range" CHECK ("score" BETWEEN 1 AND 5),
  CONSTRAINT "SupportTicketRating_comment_length" CHECK (char_length("comment") <= 2000)
);
CREATE UNIQUE INDEX "SupportTicketRating_resolutionId_key" ON "SupportTicketRating"("resolutionId");

CREATE TABLE "SupportAgentAvailability" (
  "userId" TEXT NOT NULL,
  "available" BOOLEAN NOT NULL DEFAULT FALSE,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SupportAgentAvailability_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "SupportAgentAvailability_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SupportAgentAvailability_available_lastSeenAt_idx" ON "SupportAgentAvailability"("available", "lastSeenAt");
COMMIT;
