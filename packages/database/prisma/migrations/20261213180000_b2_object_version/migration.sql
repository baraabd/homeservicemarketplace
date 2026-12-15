-- One immutable committed version per namespaced object digest, regardless
-- of bucket changes. Releasing a failed upload keeps the original bucket pin.
CREATE TABLE "B2ObjectVersion" (
    "keyHash" VARCHAR(64) NOT NULL,
    "bucketId" VARCHAR(128) NOT NULL,
    "versionId" VARCHAR(1024),
    "leaseToken" VARCHAR(128),
    "leaseUntil" TIMESTAMPTZ(3),
    "retiredAt" TIMESTAMPTZ(3),

    CONSTRAINT "B2ObjectVersion_pkey" PRIMARY KEY ("keyHash"),
    CONSTRAINT "B2ObjectVersion_state_check" CHECK (
        length("keyHash") > 0 AND length("bucketId") > 0
        AND ("leaseToken" IS NULL) = ("leaseUntil" IS NULL)
        AND ("leaseToken" IS NULL OR length("leaseToken") > 0)
        AND ("versionId" IS NULL OR length("versionId") > 0)
        AND num_nonnulls("leaseToken", "versionId", "retiredAt") <= 1
    )
);
