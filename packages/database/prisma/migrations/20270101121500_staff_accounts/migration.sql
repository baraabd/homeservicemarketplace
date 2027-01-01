-- Additive only. Existing users and role memberships are not reclassified.
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "StaffAccount" (
  "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "invitedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "invitationExpiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StaffAccount_version_check" CHECK ("version" > 0),
  CONSTRAINT "StaffAccount_issuer_check" CHECK ("invitedById" IS DISTINCT FROM "userId"),
  CONSTRAINT "StaffAccount_accepted_check" CHECK ("acceptedAt" IS NULL OR "acceptedAt" <= "invitationExpiresAt")
);
CREATE INDEX "StaffAccount_createdAt_userId_idx" ON "StaffAccount"("createdAt", "userId");
CREATE INDEX "StaffAccount_invitedById_idx" ON "StaffAccount"("invitedById");

ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'STAFF_WORK_ACCESS';
ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'STAFF_WORK_ACTION';
ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'STAFF_WORK_DENIED';

-- Keep the operator CLI and any future grant flow subject to the same separation.
-- Dispute scopes are shared by existing administrators and dedicated specialists.
CREATE FUNCTION check_staff_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  dedicated boolean;
  membership text;
BEGIN
  IF TG_TABLE_NAME = 'StaffAccount' THEN
    IF EXISTS (SELECT FROM "UserRole" WHERE "userId" = NEW."userId") THEN
      RAISE EXCEPTION 'Staff accounts require a new identity' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT name INTO membership FROM "Role" WHERE id = NEW."roleId";
    SELECT EXISTS (SELECT FROM "StaffAccount" WHERE "userId" = NEW."userId") INTO dedicated;
    IF membership NOT IN ('dispute_reader','dispute_reviewer','dispute_appeals','dispute_evidence')
       AND dedicated IS DISTINCT FROM (membership IN (
         'support_agent','content_manager','provider_verifier','operations_manager',
         'data_analyst','internal_auditor','accountant','finance_manager',
         'marketing_manager','security_officer','admin_assistant','hr_manager'
       )) THEN
      RAISE EXCEPTION 'Incompatible account and role' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER staff_new_identity BEFORE INSERT OR UPDATE OF "userId" ON "StaffAccount"
  FOR EACH ROW EXECUTE FUNCTION check_staff_membership();
CREATE TRIGGER staff_membership_boundary BEFORE INSERT OR UPDATE OF "userId","roleId" ON "UserRole"
  FOR EACH ROW EXECUTE FUNCTION check_staff_membership();

REVOKE ALL ON FUNCTION check_staff_membership() FROM PUBLIC;
COMMIT;
