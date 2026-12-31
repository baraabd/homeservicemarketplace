CREATE TABLE "EditorialArticle" (
    "slug" VARCHAR(96) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "liveVersion" INTEGER,
    "liveTitle" TEXT,
    "liveSummary" TEXT,
    "liveBody" TEXT,
    "publishedAt" TIMESTAMP(3),
    "modifiedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EditorialArticle_pkey" PRIMARY KEY ("slug"),
    CONSTRAINT "EditorialArticle_complete_snapshot" CHECK (
      num_nonnulls("liveVersion", "liveTitle", "liveSummary", "liveBody", "publishedAt", "modifiedAt") IN (0, 6)
    )
);

CREATE INDEX "EditorialArticle_publishedAt_slug_idx" ON "EditorialArticle"("publishedAt", "slug");
CREATE INDEX "EditorialArticle_updatedAt_slug_idx" ON "EditorialArticle"("updatedAt", "slug");

CREATE TABLE "EditorialChange" (
    "slug" VARCHAR(96) NOT NULL,
    "version" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EditorialChange_pkey" PRIMARY KEY ("slug", "version")
);
