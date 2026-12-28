-- The billing identity is independent of the public directory handle. Store
-- transactions are not cash payments and never create receipt/ledger rows.
CREATE TABLE "StoreMembership" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "providerProfileId" TEXT NOT NULL REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "mode" "MoneyAdapterMode" NOT NULL,
  "checkedAt" TIMESTAMP(3),
  "checkoutUntil" TIMESTAMP(3),
  "platform" TEXT,
  "productId" TEXT,
  "planCode" TEXT,
  "startsAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "autoRenew" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "StoreMembership_term" CHECK (
    (num_nonnulls("platform", "productId", "planCode", "startsAt", "expiresAt") = 0 AND NOT "autoRenew") OR
    (num_nonnulls("platform", "productId", "planCode", "startsAt", "expiresAt") = 5
      AND "platform" IN ('mobile-ios', 'mobile-android') AND "planCode" IN ('pro', 'pro_plus', 'business')
      AND "startsAt" < "expiresAt" AND "checkedAt" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "StoreMembership_providerProfileId_mode_key" ON "StoreMembership" ("providerProfileId","mode");
