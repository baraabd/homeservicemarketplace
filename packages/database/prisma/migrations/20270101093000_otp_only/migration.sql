-- Retire the old authentication factors in place. Never replace a User or
-- rewrite a previously issued public reference, business key or audit row.
BEGIN;
SET LOCAL lock_timeout = '15s';

ALTER TABLE "User" DROP COLUMN "passwordHash", DROP COLUMN "passwordUpdatedAt";
ALTER TABLE "VerificationToken"
  ADD COLUMN "sessionId" TEXT,
  ADD COLUMN "signupData" JSONB;

-- Short-lived proofs issued before the cutover do not bind the session.
-- Invalidate them instead of allowing an old enrollment to replace a contact.
DELETE FROM "VerificationToken";
ALTER TYPE "TokenPurpose" RENAME TO "RetiredTokenPurpose";
CREATE TYPE "TokenPurpose" AS ENUM ('PHONE_VERIFICATION_OTP', 'EMAIL_CONTACT_OTP', 'LOGIN_OTP', 'REGISTRATION_OTP');
ALTER TABLE "VerificationToken" ALTER COLUMN purpose TYPE "TokenPurpose"
  USING purpose::text::"TokenPurpose";
DROP TYPE "RetiredTokenPurpose";

-- Rename enum labels in place so the immutable historical events remain readable.
ALTER TYPE "AuditEventType" RENAME VALUE 'PASSWORD_CHANGED' TO 'CREDENTIAL_CHANGED';
ALTER TYPE "AuditEventType" RENAME VALUE 'PASSWORD_RESET_REQUESTED' TO 'CREDENTIAL_REISSUE_REQUESTED';
ALTER TYPE "AuditEventType" RENAME VALUE 'PASSWORD_RESET_COMPLETED' TO 'CREDENTIAL_REISSUED';
COMMIT;
