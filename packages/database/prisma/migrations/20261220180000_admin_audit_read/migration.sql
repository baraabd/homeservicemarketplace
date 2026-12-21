-- Existing active system administrators with directory access retain their
-- audit access. No grant to custom roles, archived roles or restricted admins.
-- The CTE issues this initial mapping only for a newly registered permission.
WITH registered AS (
  INSERT INTO "Permission" ("id", "key", "description", "createdAt", "updatedAt")
  VALUES ('audit_read_admin', 'audit:read', 'Read administrative activity records', NOW(), NOW())
  ON CONFLICT ("key") DO NOTHING RETURNING "id"
)
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", registered."id"
FROM "Role" r
JOIN "RolePermission" grant_row ON grant_row."roleId" = r."id"
JOIN "Permission" p ON p."id" = grant_row."permissionId"
CROSS JOIN registered
WHERE r."name" = 'admin' AND r."isSystem" AND r."deletedAt" IS NULL AND p."key" = 'user:read:any'
ON CONFLICT DO NOTHING;

CREATE INDEX "AuditEvent_requestId_createdAt_idx" ON "AuditEvent"("requestId", "createdAt");
