-- Additive: existing requests retain their legacy creation and editing paths.
CREATE TYPE "RequestIntakeStatus" AS ENUM ('DRAFT', 'REVIEWED', 'SUBMITTED', 'DISCARDED');

CREATE TABLE "RequestIntakeDraft" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "categoryId" TEXT NOT NULL,
  "specialty" TEXT NOT NULL,
  "workType" TEXT NOT NULL,
  "templateVersion" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "answers" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "status" "RequestIntakeStatus" NOT NULL DEFAULT 'DRAFT',
  "reviewedRevision" INTEGER,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RequestIntakeDraft_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RequestIntakeDraft_revision_positive" CHECK ("revision" > 0),
  CONSTRAINT "RequestIntakeDraft_description_bound" CHECK (char_length("description") <= 2000),
  CONSTRAINT "RequestIntakeDraft_answers_object" CHECK (jsonb_typeof("answers") = 'object'),
  CONSTRAINT "RequestIntakeDraft_review_consistent" CHECK (
    ("status" IN ('DRAFT', 'DISCARDED') AND "reviewedRevision" IS NULL AND "reviewedAt" IS NULL)
    OR
    ("status" IN ('REVIEWED', 'SUBMITTED') AND "reviewedRevision" IS NOT NULL
      AND "reviewedRevision" = "revision" AND "reviewedAt" IS NOT NULL)
  )
);

CREATE TABLE "ServiceRequestIntakeSnapshot" (
  "requestId" TEXT NOT NULL,
  "draftId" TEXT NOT NULL,
  "intakeRevision" INTEGER NOT NULL,
  "templateVersion" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceRequestIntakeSnapshot_pkey" PRIMARY KEY ("requestId"),
  CONSTRAINT "ServiceRequestIntakeSnapshot_revision_positive" CHECK ("intakeRevision" > 0),
  CONSTRAINT "ServiceRequestIntakeSnapshot_object" CHECK (jsonb_typeof("snapshot") = 'object')
);

CREATE INDEX "RequestIntakeDraft_userId_status_updatedAt_idx" ON "RequestIntakeDraft"("userId", "status", "updatedAt");
CREATE INDEX "RequestIntakeDraft_categoryId_idx" ON "RequestIntakeDraft"("categoryId");
CREATE UNIQUE INDEX "ServiceRequestIntakeSnapshot_draftId_key" ON "ServiceRequestIntakeSnapshot"("draftId");
ALTER TABLE "RequestIntakeDraft" ADD CONSTRAINT "RequestIntakeDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RequestIntakeDraft" ADD CONSTRAINT "RequestIntakeDraft_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ServiceRequestIntakeSnapshot" ADD CONSTRAINT "ServiceRequestIntakeSnapshot_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceRequestIntakeSnapshot" ADD CONSTRAINT "ServiceRequestIntakeSnapshot_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "RequestIntakeDraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Permit owning-entity retention deletion, but never rewrite approved scope.
CREATE FUNCTION "reject_service_request_intake_snapshot_update"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Published intake snapshots are immutable' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ServiceRequestIntakeSnapshot_immutable"
BEFORE UPDATE ON "ServiceRequestIntakeSnapshot"
FOR EACH ROW EXECUTE FUNCTION "reject_service_request_intake_snapshot_update"();
