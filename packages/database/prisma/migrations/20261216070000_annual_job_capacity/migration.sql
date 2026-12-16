-- Only revise the original, unedited Silver and Gold catalog entries.
-- Bump both versions so an open editor or checkout must refresh its quote.
UPDATE "AnnualPlan"
SET "version" = "version" + 1,
    "value" = "value" || jsonb_build_object(
      'version', "version" + 1,
      'maxConcurrentActiveJobs', 3
    ),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" IN ('pro', 'pro_plus')
  AND "version" = 1
  AND "value"->'maxConcurrentActiveJobs' = '1'::jsonb;
