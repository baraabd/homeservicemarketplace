-- Additive. Existing accounts have no preference until a verified sign-in or a language change.
CREATE TABLE "UserMailPreference" (
    "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "locale" VARCHAR(2) NOT NULL CHECK ("locale" IN ('ar', 'en'))
);
