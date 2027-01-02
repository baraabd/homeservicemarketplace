BEGIN;
SET LOCAL lock_timeout = '10s';

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN "verifiedNeighborhoodId" TEXT;

-- CreateTable
CREATE TABLE "NeighborhoodSeoRoute" (
    "cityId" TEXT NOT NULL,
    "neighborhoodSlug" VARCHAR(64) NOT NULL,
    "neighborhoodId" TEXT NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NeighborhoodSeoRoute_pkey" PRIMARY KEY ("cityId","neighborhoodSlug")
);

-- CreateTable
CREATE TABLE "NeighborhoodSeoPage" (
    "id" TEXT NOT NULL,
    "neighborhoodId" TEXT NOT NULL,
    "serviceCategoryId" TEXT,
    "titleAr" TEXT NOT NULL,
    "descriptionAr" TEXT NOT NULL,
    "contentAr" TEXT NOT NULL,
    "titleEn" TEXT,
    "descriptionEn" TEXT,
    "contentEn" TEXT,
    "guidanceAr" TEXT,
    "guidanceSource" TEXT,
    "guidanceAt" TIMESTAMP(3),
    "requestMessageAr" TEXT,
    "adjacentSlugs" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "acceptsRequests" BOOLEAN NOT NULL DEFAULT false,
    "manualNoIndex" BOOLEAN NOT NULL DEFAULT false,
    "qualityApprovedBy" TEXT,
    "qualityApprovedAt" TIMESTAMP(3),
    "allowZeroProviderIndexing" BOOLEAN NOT NULL DEFAULT false,
    "zeroProviderApprovedBy" TEXT,
    "zeroProviderApprovedAt" TIMESTAMP(3),
    "zeroProviderReason" TEXT,
    "contentUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NeighborhoodSeoPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NeighborhoodSeoDecision" (
    "id" BIGSERIAL NOT NULL,
    "pageId" TEXT NOT NULL,
    "allowZeroProviderIndexing" BOOLEAN NOT NULL,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reason" TEXT,
    "requestMessageAr" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NeighborhoodSeoDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NeighborhoodSeoRoute_neighborhoodId_idx" ON "NeighborhoodSeoRoute"("neighborhoodId");

-- CreateIndex
CREATE INDEX "NeighborhoodSeoPage_serviceCategoryId_idx" ON "NeighborhoodSeoPage"("serviceCategoryId");

-- CreateIndex
CREATE UNIQUE INDEX "NeighborhoodSeoPage_neighborhoodId_serviceCategoryId_key" ON "NeighborhoodSeoPage"("neighborhoodId", "serviceCategoryId");

-- CreateIndex
CREATE INDEX "NeighborhoodSeoDecision_pageId_changedAt_idx" ON "NeighborhoodSeoDecision"("pageId", "changedAt");

-- CreateIndex
CREATE INDEX "ServiceRequest_verifiedNeighborhoodId_idx" ON "ServiceRequest"("verifiedNeighborhoodId");

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_verifiedNeighborhoodId_fkey" FOREIGN KEY ("verifiedNeighborhoodId") REFERENCES "Neighborhood"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NeighborhoodSeoRoute" ADD CONSTRAINT "NeighborhoodSeoRoute_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NeighborhoodSeoRoute" ADD CONSTRAINT "NeighborhoodSeoRoute_neighborhoodId_fkey" FOREIGN KEY ("neighborhoodId") REFERENCES "Neighborhood"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NeighborhoodSeoPage" ADD CONSTRAINT "NeighborhoodSeoPage_neighborhoodId_fkey" FOREIGN KEY ("neighborhoodId") REFERENCES "Neighborhood"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NeighborhoodSeoPage" ADD CONSTRAINT "NeighborhoodSeoPage_serviceCategoryId_fkey" FOREIGN KEY ("serviceCategoryId") REFERENCES "ServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NeighborhoodSeoDecision" ADD CONSTRAINT "NeighborhoodSeoDecision_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "NeighborhoodSeoPage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A route owns its city/slug for its entire life, including after a rename.
ALTER TABLE "NeighborhoodSeoRoute"
    ADD CONSTRAINT "neighborhood_slug_format" CHECK (
        "neighborhoodSlug" COLLATE "C" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    );
CREATE UNIQUE INDEX "neighborhood_one_current_route"
    ON "NeighborhoodSeoRoute" ("neighborhoodId") WHERE "isCurrent";

CREATE FUNCTION check_neighborhood_route() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND (OLD."neighborhoodId", OLD."cityId", OLD."neighborhoodSlug")
        IS DISTINCT FROM (NEW."neighborhoodId", NEW."cityId", NEW."neighborhoodSlug") THEN
        RAISE EXCEPTION 'Retire the old route and insert a new route in one transaction' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM "Neighborhood" n JOIN "District" d ON d.id = n."districtId"
        WHERE n.id = NEW."neighborhoodId" AND d."cityId" = NEW."cityId" FOR SHARE OF n, d;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Route city does not match neighborhood' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER check_neighborhood_route
    BEFORE INSERT OR UPDATE ON "NeighborhoodSeoRoute"
    FOR EACH ROW EXECUTE FUNCTION check_neighborhood_route();

-- Check at commit so a rename can demote the old slug before inserting its replacement.
CREATE FUNCTION require_current_neighborhood_route() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    place_id text := COALESCE(NEW."neighborhoodId", OLD."neighborhoodId");
BEGIN
    IF EXISTS (SELECT 1 FROM "NeighborhoodSeoRoute" WHERE "neighborhoodId" = place_id)
        AND NOT EXISTS (SELECT 1 FROM "NeighborhoodSeoRoute" WHERE "neighborhoodId" = place_id AND "isCurrent") THEN
        RAISE EXCEPTION 'Neighborhood aliases require a current route' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER require_current_neighborhood_route
    AFTER INSERT OR UPDATE OR DELETE ON "NeighborhoodSeoRoute"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_current_neighborhood_route();

-- PostgreSQL considers null category IDs distinct in the ordinary composite index.
CREATE UNIQUE INDEX "neighborhood_one_overview"
    ON "NeighborhoodSeoPage" ("neighborhoodId") WHERE "serviceCategoryId" IS NULL;
ALTER TABLE "NeighborhoodSeoPage"
    ADD CONSTRAINT "neighborhood_publication_dates" CHECK (
        NOT "isPublished" OR ("publishedAt" IS NOT NULL AND "removedAt" IS NULL)
    ),
    ADD CONSTRAINT "neighborhood_review" CHECK (
        ("qualityApprovedBy" IS NULL AND "qualityApprovedAt" IS NULL)
        OR (NULLIF(btrim("qualityApprovedBy"), '') IS NOT NULL AND "qualityApprovedAt" IS NOT NULL)
    ),
    ADD CONSTRAINT "neighborhood_guidance" CHECK (
        ("guidanceAr" IS NULL AND "guidanceSource" IS NULL AND "guidanceAt" IS NULL)
        OR (NULLIF(btrim("guidanceAr"), '') IS NOT NULL AND NULLIF(btrim("guidanceSource"), '') IS NOT NULL
            AND "guidanceAt" IS NOT NULL)
    ),
    ADD CONSTRAINT "neighborhood_zero_provider_override" CHECK (
        NOT "allowZeroProviderIndexing" OR (
            "acceptsRequests" AND NULLIF(btrim("zeroProviderApprovedBy"), '') IS NOT NULL
            AND "zeroProviderApprovedAt" IS NOT NULL
            AND NULLIF(btrim("zeroProviderReason"), '') IS NOT NULL
            AND NULLIF(btrim("requestMessageAr"), '') IS NOT NULL
        )
    );

-- Reviews belong to a specific set of public claims. An edit (including a
-- reassignment) always needs a subsequent, separate grant. Curating adjacent
-- links, publishing, and reevaluating flags do not rewrite editorial lastmod.
CREATE FUNCTION reset_neighborhood_reviews() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW."qualityApprovedBy" := NULL;
    NEW."qualityApprovedAt" := NULL;
    NEW."allowZeroProviderIndexing" := false;
    NEW."zeroProviderApprovedBy" := NULL;
    NEW."zeroProviderApprovedAt" := NULL;
    NEW."zeroProviderReason" := NULL;
    -- Optimistic reviews compare millisecond timestamps, including concurrent edits.
    NEW."contentUpdatedAt" := GREATEST(timezone('UTC', clock_timestamp()),
        OLD."updatedAt" + interval '1 millisecond', OLD."contentUpdatedAt" + interval '1 millisecond');
    NEW."updatedAt" := NEW."contentUpdatedAt";
    RETURN NEW;
END;
$$;
CREATE TRIGGER reset_neighborhood_reviews
    BEFORE UPDATE ON "NeighborhoodSeoPage"
    FOR EACH ROW WHEN (
        (NEW."neighborhoodId", NEW."serviceCategoryId", NEW."titleAr", NEW."descriptionAr", NEW."contentAr",
         NEW."titleEn", NEW."descriptionEn", NEW."contentEn", NEW."guidanceAr", NEW."guidanceSource",
         NEW."guidanceAt", NEW."requestMessageAr")
        IS DISTINCT FROM
        (OLD."neighborhoodId", OLD."serviceCategoryId", OLD."titleAr", OLD."descriptionAr", OLD."contentAr",
         OLD."titleEn", OLD."descriptionEn", OLD."contentEn", OLD."guidanceAr", OLD."guidanceSource",
         OLD."guidanceAt", OLD."requestMessageAr")
    ) EXECUTE FUNCTION reset_neighborhood_reviews();

-- Keep the original evidence even if an operator later revokes the exception.
CREATE FUNCTION record_neighborhood_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NOT NEW."allowZeroProviderIndexing" THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND (
        (NOT NEW."allowZeroProviderIndexing" AND NOT OLD."allowZeroProviderIndexing")
        OR (NEW."allowZeroProviderIndexing", NEW."zeroProviderApprovedBy", NEW."zeroProviderApprovedAt",
            NEW."zeroProviderReason", NEW."requestMessageAr")
        IS NOT DISTINCT FROM
           (OLD."allowZeroProviderIndexing", OLD."zeroProviderApprovedBy", OLD."zeroProviderApprovedAt",
            OLD."zeroProviderReason", OLD."requestMessageAr")
    ) THEN
        RETURN NULL;
    END IF;
    INSERT INTO "NeighborhoodSeoDecision" ("pageId", "allowZeroProviderIndexing", "approvedBy",
        "approvedAt", reason, "requestMessageAr")
    VALUES (NEW.id, NEW."allowZeroProviderIndexing", NEW."zeroProviderApprovedBy",
        NEW."zeroProviderApprovedAt", NEW."zeroProviderReason", NEW."requestMessageAr");
    RETURN NULL;
END;
$$;
CREATE TRIGGER record_neighborhood_decision
    AFTER INSERT OR UPDATE ON "NeighborhoodSeoPage"
    FOR EACH ROW EXECUTE FUNCTION record_neighborhood_decision();

COMMIT;
