-- Additive diagnostic metadata. Historical occurrences remain readable as UNKNOWN.
ALTER TABLE "TechnicalIncidentOccurrence"
  ADD COLUMN "application" VARCHAR(16);

ALTER TABLE "TechnicalIncidentOccurrence"
  ADD CONSTRAINT "TechnicalIncidentOccurrence_application_known"
  CHECK ("application" IS NULL OR "application" IN ('SEEKER', 'PROVIDER', 'ADMIN', 'TECHNICAL', 'UNKNOWN'));
