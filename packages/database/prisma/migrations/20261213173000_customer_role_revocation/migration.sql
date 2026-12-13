-- Providers have historically been able to request services on the same account.
-- Only an explicit withdrawal of the customer role disables future publication.
ALTER TABLE "User" ADD COLUMN "customerRoleRevokedAt" TIMESTAMP(3);
