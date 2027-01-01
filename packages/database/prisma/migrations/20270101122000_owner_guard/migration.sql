-- No business identity in the migration. The deployment job installs the
-- immutable trigger argument only after checking PRIMARY_ADMIN_USER_ID.
BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'PRIMARY_ADMIN_PROTECTED';
ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'PRIMARY_ADMIN_CHANGE_DENIED';

CREATE FUNCTION guard_primary_admin() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  owner_id CONSTANT text := TG_ARGV[0];
BEGIN
  IF TG_TABLE_NAME = 'User' THEN
    -- Authentication counters, temporary OTP lockouts, verified contact
    -- changes and ordinary profile edits remain subject to normal IAM rules.
    IF OLD.id = owner_id AND (
        TG_OP = 'DELETE' OR NEW.id IS DISTINCT FROM OLD.id OR
        NEW."deletedAt" IS NOT NULL OR NOT NEW."isActive" OR
        NEW.status <> 'ACTIVE' OR
        NEW."providerRoleRevokedAt" IS DISTINCT FROM OLD."providerRoleRevokedAt" OR
        NEW."customerRoleRevokedAt" IS DISTINCT FROM OLD."customerRoleRevokedAt"
    ) THEN
      RAISE EXCEPTION 'Primary administrator account is protected' USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'UserRole' THEN
    -- AFTER INSERT ensures idempotent upserts that did not insert a row
    -- are harmless. Never allow moving an unrelated membership onto the owner.
    IF TG_OP = 'INSERT' AND NEW."userId" = owner_id THEN
      -- A self-enrolled provider starts with a draft. This does not confer
      -- verification, publishing rights, or staff authority.
      IF NOT EXISTS (
        SELECT 1 FROM public."Role" r, public."User" u
        WHERE r.id = NEW."roleId" AND r.name = 'provider' AND r."isSystem"
          AND r."deletedAt" IS NULL AND u.id = owner_id
          AND u."providerRoleRevokedAt" IS NULL AND u."isActive"
          AND u.status = 'ACTIVE' AND u."deletedAt" IS NULL
      ) THEN
        RAISE EXCEPTION 'Primary administrator membership is protected' USING ERRCODE = 'restrict_violation';
      END IF;
    ELSIF (TG_OP = 'DELETE' AND OLD."userId" = owner_id) OR
          (TG_OP = 'UPDATE' AND (OLD."userId" = owner_id OR NEW."userId" = owner_id)
                            AND NEW IS DISTINCT FROM OLD) THEN
      RAISE EXCEPTION 'Primary administrator membership is protected' USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'Role' THEN
    -- Prevent indirect removal (rename, archive, or a cascading delete).
    IF (TG_OP = 'DELETE' OR NEW.name IS DISTINCT FROM OLD.name OR
        NEW.id IS DISTINCT FROM OLD.id OR NEW."isSystem" IS DISTINCT FROM OLD."isSystem" OR
        NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt") AND EXISTS (
      SELECT 1 FROM public."UserRole" ur WHERE ur."userId" = owner_id AND ur."roleId" = OLD.id
    ) THEN
      RAISE EXCEPTION 'Primary administrator role is protected' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION guard_primary_admin() FROM PUBLIC;

-- A read-only release check. Expose a state, never the pinned identifier.
-- Trigger arguments are NUL-terminated database strings in pg_trigger.
CREATE FUNCTION primary_admin_guard_state(requested text) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN count(*) = 0 THEN CASE WHEN requested IS NULL THEN 'unconfigured' ELSE 'uninstalled' END
    WHEN count(*) = 3 AND requested IS NOT NULL AND bool_and(
      tgenabled IN ('O', 'A') AND tgfoid = 'public.guard_primary_admin()'::regprocedure
      AND tgargs = convert_to(requested, 'UTF8') || decode('00', 'hex')
    ) THEN 'protected'
    ELSE 'mismatch'
  END
  FROM pg_trigger
  WHERE tgname = 'primary_admin_protected' AND NOT tgisinternal
    AND tgrelid IN ('public."User"'::regclass, 'public."UserRole"'::regclass, 'public."Role"'::regclass)
$$;

-- Invoked by the table owner (migrator), never by hsm_api. No definer
-- privilege, caller-chosen relation, editable settings row or session GUC.
-- A stale environment or rollback cannot silently clear or transfer a pin.
CREATE FUNCTION install_primary_admin_guard(requested text, expected_previous text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  requested_id CONSTANT text := NULLIF(btrim(requested), '');
  previous_id text;
  state text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('admin_users:active_admin_floor'));
  state := public.primary_admin_guard_state(COALESCE(expected_previous, requested_id));
  IF state = 'mismatch' OR (expected_previous IS NOT NULL AND
      (state <> 'protected' OR requested_id IS NULL)) THEN
    RAISE EXCEPTION 'Primary administrator pin mismatch. Restore configuration or review transfer.';
  END IF;
  IF state = 'protected' THEN
    IF expected_previous IS NULL OR requested_id = expected_previous THEN RETURN 'protected'; END IF;
    previous_id := expected_previous;
  ELSIF state = 'unconfigured' THEN
    RETURN 'unconfigured';
  END IF;
  -- Keep the lock order shared with access-reference and operator management.
  LOCK TABLE public."User", public."Role", public."UserRole" IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (
    SELECT 1 FROM public."User" u
      JOIN public."UserRole" ur ON ur."userId" = u.id
      JOIN public."Role" r ON r.id = ur."roleId"
    WHERE u.id = requested_id AND requested_id ~ '^[A-Za-z0-9_-]{1,128}$'
      AND r.name = 'admin' AND r."isSystem" AND r."deletedAt" IS NULL
      AND u.status = 'ACTIVE' AND u."isActive" AND u."deletedAt" IS NULL
      AND (previous_id IS NULL OR (NOT u."mfaEnabled" AND
        (u."lockedUntil" IS NULL OR u."lockedUntil" <= CURRENT_TIMESTAMP AT TIME ZONE 'UTC')))
      AND ((u.email IS NOT NULL AND u."emailVerifiedAt" IS NOT NULL)
        OR (u."phoneNumber" IS NOT NULL AND u."phoneVerifiedAt" IS NOT NULL))
  ) THEN
    RAISE EXCEPTION 'Primary administrator must be an existing active verified administrator.';
  END IF;

  -- Only the validated internal user ID is interpolated, as a quoted literal.
  EXECUTE format('CREATE OR REPLACE TRIGGER primary_admin_protected
    BEFORE DELETE OR UPDATE OF id, status, "deletedAt", "isActive", "providerRoleRevokedAt", "customerRoleRevokedAt"
    ON public."User" FOR EACH ROW EXECUTE FUNCTION public.guard_primary_admin(%L)', requested_id);
  EXECUTE format('CREATE OR REPLACE TRIGGER primary_admin_protected
    AFTER DELETE OR UPDATE OR INSERT ON public."UserRole"
    FOR EACH ROW EXECUTE FUNCTION public.guard_primary_admin(%L)', requested_id);
  EXECUTE format('CREATE OR REPLACE TRIGGER primary_admin_protected
    BEFORE DELETE OR UPDATE OF id, name, "deletedAt", "isSystem" ON public."Role"
    FOR EACH ROW EXECUTE FUNCTION public.guard_primary_admin(%L)', requested_id);

  -- The initial protection preserves the already designated operator's
  -- sessions. An explicit transfer requires fresh OTP for both operators.
  IF previous_id IS NOT NULL THEN
    UPDATE public."Session" SET "revokedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      WHERE "userId" IN (previous_id, requested_id) AND "revokedAt" IS NULL;
  END IF;
  INSERT INTO public."AuditEvent" (id, type, metadata)
    VALUES (gen_random_uuid()::text, 'PRIMARY_ADMIN_PROTECTED',
      jsonb_strip_nulls(jsonb_build_object('actorSystem', 'database:owner-guard',
        'targetUserId', requested_id, 'previousUserId', previous_id)));
  RETURN CASE WHEN previous_id IS NULL THEN 'installed' ELSE 'transferred' END;
END
$$;
REVOKE ALL ON FUNCTION install_primary_admin_guard(text, text) FROM PUBLIC;
COMMIT;
