-- No backfill. Existing directory membership never grants search consent.
CREATE TABLE "PublicProfileConsent" (
    "providerProfileId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "PublicProfileConsent_pkey" PRIMARY KEY ("providerProfileId"),
    CONSTRAINT "PublicProfileConsent_providerProfileId_fkey" FOREIGN KEY ("providerProfileId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PublicProfileConsent_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PublicProfileConsent_ownerId_idx" ON "PublicProfileConsent"("ownerId");
CREATE INDEX "PublicProfileConsent_version_revokedAt_providerProfileId_idx" ON "PublicProfileConsent"("version", "revokedAt", "providerProfileId");
