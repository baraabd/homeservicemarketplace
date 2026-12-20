-- Sensitive access is opt-in. The migration and development seed grant this to no role.
INSERT INTO "Permission" ("id", "key", "description", "createdAt", "updatedAt")
VALUES ('provider_message_review', 'provider:messages:read',
        'Read audited provider conversations and messages as an administrator', NOW(), NOW())
ON CONFLICT ("key") DO NOTHING;
