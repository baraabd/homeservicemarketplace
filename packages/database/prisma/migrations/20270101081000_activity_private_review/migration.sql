-- As with provider:messages:read, publishing a key grants no access. A reviewer
-- must be a live admin with explicit permissions. Drafts also require the
-- server-designated primary admin. The development seed cannot grant these.
INSERT INTO "Permission" ("id", "key", "description", "createdAt", "updatedAt")
VALUES
  ('customer_message_review', 'customer:messages:read',
   'Review customer messages in audited, scoped conversations as an administrator', NOW(), NOW()),
  ('request_draft_review', 'request:drafts:read',
   'Review saved request drafts with an audited reason as the primary administrator', NOW(), NOW())
ON CONFLICT ("key") DO NOTHING;
