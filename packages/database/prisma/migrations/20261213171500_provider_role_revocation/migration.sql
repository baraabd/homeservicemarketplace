-- An absent provider membership alone cannot distinguish a first-time
-- applicant from a user whose access an administrator explicitly withdrew.
ALTER TABLE "User" ADD COLUMN "providerRoleRevokedAt" TIMESTAMP(3);
