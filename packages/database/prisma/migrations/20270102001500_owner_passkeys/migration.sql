BEGIN;
SET LOCAL lock_timeout = '10s';
ALTER TYPE "AuditEventType" ADD VALUE 'OWNER_PASSKEY_REGISTERED';
ALTER TYPE "AuditEventType" ADD VALUE 'OWNER_PASSKEY_REMOVED';
ALTER TYPE "AuditEventType" ADD VALUE 'OWNER_PASSKEY_VERIFIED';
ALTER TYPE "AuditEventType" ADD VALUE 'OWNER_PASSKEY_DENIED';
ALTER TYPE "AuditEventType" ADD VALUE 'OWNER_DECISION_AUTHORIZED';

CREATE TABLE "OwnerPasskey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" VARCHAR(64) NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL CHECK ("counter" BETWEEN 0 AND 4294967295),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "OwnerPasskey_credentialId_key" ON "OwnerPasskey"("credentialId");
CREATE INDEX "OwnerPasskey_userId_idx" ON "OwnerPasskey"("userId");

CREATE TABLE "OwnerPasskeyChallenge" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "challenge" TEXT NOT NULL,
    "keySet" TEXT NOT NULL,
    "purpose" TEXT NOT NULL CHECK ("purpose" IN ('REGISTER', 'AUTHORIZE', 'APPROVED')),
    "name" TEXT,
    "action" TEXT,
    "binding" TEXT,
    "proofHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "OwnerPasskeyChallenge_proofHash_key" ON "OwnerPasskeyChallenge"("proofHash");
CREATE INDEX "OwnerPasskeyChallenge_sessionId_idx" ON "OwnerPasskeyChallenge"("sessionId");
CREATE INDEX "OwnerPasskeyChallenge_expiresAt_idx" ON "OwnerPasskeyChallenge"("expiresAt");
COMMIT;
