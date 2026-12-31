-- Short-lived, session-bound, revocable grants are independent of durable audit history.
CREATE TABLE "AdminActivityGrant" (
  "id" TEXT PRIMARY KEY,
  "sessionId" TEXT NOT NULL REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "targetType" TEXT NOT NULL CHECK ("targetType" IN ('CHAT', 'DRAFT')),
  "targetId" TEXT NOT NULL,
  "reason" TEXT NOT NULL CHECK ("reason" IN ('DISPUTE', 'SUPPORT', 'SAFETY')),
  "reference" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "AdminActivityGrant_sessionId_expiresAt_idx" ON "AdminActivityGrant" ("sessionId", "expiresAt");

-- Keep private review artifacts out of both participant-facing event streams.
CREATE TABLE "AdminReviewNote" (
  "id" TEXT PRIMARY KEY,
  "disputeId" TEXT NOT NULL REFERENCES "Dispute"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "authorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "contentCipher" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AdminReviewNote_disputeId_createdAt_id_idx" ON "AdminReviewNote" ("disputeId", "createdAt", "id");
CREATE INDEX "AdminReviewNote_authorId_idx" ON "AdminReviewNote" ("authorId");

CREATE TABLE "AdminReviewPin" (
  "disputeId" TEXT NOT NULL REFERENCES "Dispute"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "messageId" TEXT NOT NULL REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "authorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("disputeId", "messageId")
);
CREATE INDEX "AdminReviewPin_messageId_idx" ON "AdminReviewPin" ("messageId");
CREATE INDEX "AdminReviewPin_authorId_idx" ON "AdminReviewPin" ("authorId");
