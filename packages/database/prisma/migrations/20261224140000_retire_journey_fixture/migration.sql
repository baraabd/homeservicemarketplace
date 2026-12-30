-- Only retire the integration fixture. Preserve foreign keys and historical labels.
UPDATE "ServiceCategory"
SET "isActive" = false, "deletedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'it-provider-journey-leaf' AND "slug" = 'it-provider-journey-leaf'
  AND "deletedAt" IS NULL;
