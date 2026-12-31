-- Older articles and clients keep a neutral category with no ad placement.
ALTER TABLE "EditorialArticle"
  ADD COLUMN "category" VARCHAR(24) NOT NULL DEFAULT 'planning',
  ADD COLUMN "liveCategory" VARCHAR(24) NOT NULL DEFAULT 'planning',
  ADD COLUMN "sponsor" JSONB,
  ADD COLUMN "liveSponsor" JSONB,
  ADD CONSTRAINT "EditorialArticle_category_allowed"
    CHECK ("category" IN ('maintenance','decor','cleaning','planning','professional')),
  ADD CONSTRAINT "EditorialArticle_live_category_allowed"
    CHECK ("liveCategory" IN ('maintenance','decor','cleaning','planning','professional')),
  ADD CONSTRAINT "EditorialArticle_sponsor_object" CHECK (jsonb_typeof("sponsor") = 'object'),
  ADD CONSTRAINT "EditorialArticle_live_sponsor_object" CHECK (jsonb_typeof("liveSponsor") = 'object');

CREATE INDEX "EditorialArticle_liveCategory_publishedAt_slug_idx"
  ON "EditorialArticle"("liveCategory", "publishedAt", "slug");
