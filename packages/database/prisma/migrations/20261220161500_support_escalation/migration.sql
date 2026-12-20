ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'ADMIN_SUPPORT_ESCALATION_REQUESTED';
ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'SUPPORT_ESCALATED';

-- Existing support tickets are unchanged. No transcript or case content is duplicated.
ALTER TABLE "SupportTicket"
  ADD COLUMN "escalationRequestedAt" TIMESTAMP(3),
  ADD COLUMN "escalatedDisputeId" TEXT,
  ADD CONSTRAINT "SupportTicket_escalatedDisputeId_fkey"
    FOREIGN KEY ("escalatedDisputeId") REFERENCES "Dispute"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "SupportTicket_escalatedDisputeId_key" ON "SupportTicket"("escalatedDisputeId");
