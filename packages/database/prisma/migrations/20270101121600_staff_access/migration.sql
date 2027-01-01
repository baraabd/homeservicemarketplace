-- Provision dedicated workspaces, never a membership. Fail atomically on
-- pre-existing role names instead of granting rights to a custom role.
DO $staff$
DECLARE
  definition record;
  role_id text;
BEGIN
  FOR definition IN SELECT role_name, array_agg(capability) AS grants FROM (VALUES
  ('support_agent', 'support:read'),
  ('support_agent', 'support:respond'),
  ('support_agent', 'staff:ticket:context'),
  ('content_manager', 'editorial:read'),
  ('content_manager', 'editorial:write'),
  ('content_manager', 'editorial:submit'),
  ('provider_verifier', 'staff:verification:queue'),
  ('provider_verifier', 'staff:verification:review'),
  ('operations_manager', 'staff:bookings:read'),
  ('data_analyst', 'staff:metrics:read'),
  ('internal_auditor', 'staff:audit:read'),
  ('accountant', 'staff:finance:read'),
  ('accountant', 'staff:finance:settle'),
  ('finance_manager', 'staff:finance:read'),
  ('finance_manager', 'staff:finance:approve'),
  ('finance_manager', 'staff:finance:inspect'),
  ('marketing_manager', 'staff:campaigns:read'),
  ('marketing_manager', 'staff:campaigns:write'),
  ('security_officer', 'staff:security:read'),
  ('security_officer', 'staff:security:flag'),
  ('admin_assistant', 'staff:catalog:read'),
  ('hr_manager', 'staff:roster:read')
  ) AS g(role_name, capability) GROUP BY role_name LOOP
    INSERT INTO "Role" ("id", "name", "description", "isSystem", "updatedAt")
    VALUES (gen_random_uuid()::text, definition.role_name, 'Dedicated work account', true, CURRENT_TIMESTAMP)
    RETURNING "id" INTO role_id;

    INSERT INTO "Permission" ("id", "key", "description", "updatedAt")
    SELECT gen_random_uuid()::text, capability, 'Staff workspace: ' || capability, CURRENT_TIMESTAMP
    FROM unnest(definition.grants) AS capability
    ON CONFLICT ("key") DO NOTHING;

    INSERT INTO "RolePermission" ("roleId", "permissionId")
    SELECT role_id, p.id FROM "Permission" p WHERE p.key = ANY(definition.grants);
  END LOOP;
END $staff$;
