BEGIN;

-- Separate from payments, settlement and subscription periods. Only the
-- newest provider version can apply, including after a grant has expired.
CREATE TABLE "AnnualPlanSimulation" (
    "id" TEXT NOT NULL,
    "providerProfileId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "planCode" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3),
    "changedByAdminId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnualPlanSimulation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AnnualPlanSimulation_positive_version" CHECK ("version" > 0),
    CONSTRAINT "AnnualPlanSimulation_reason" CHECK (
        "reason" = btrim("reason") AND char_length("reason") BETWEEN 5 AND 500
        AND "reason" ~ '[^[:space:]]'
    ),
    CONSTRAINT "AnnualPlanSimulation_term" CHECK (
        ("action" = 'GRANT' AND "planCode" IS NOT NULL AND "endsAt" IS NOT NULL
            AND "endsAt" - "startsAt" BETWEEN INTERVAL '1 day' AND INTERVAL '365 days'
            AND extract(epoch FROM ("endsAt" - "startsAt")) % 86400 = 0)
        OR ("action" IN ('EXPIRE', 'REVERT') AND "planCode" IS NULL AND "endsAt" IS NULL)
    ),
    CONSTRAINT "AnnualPlanSimulation_providerProfileId_fkey" FOREIGN KEY ("providerProfileId")
        REFERENCES "ProviderProfile"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "AnnualPlanSimulation_changedByAdminId_fkey" FOREIGN KEY ("changedByAdminId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "AnnualPlanSimulation_planCode_fkey" FOREIGN KEY ("planCode")
        REFERENCES "AnnualPlan"("code") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "AnnualPlanSimulation_providerProfileId_version_key"
    ON "AnnualPlanSimulation"("providerProfileId", "version");

CREATE TRIGGER "AnnualPlanSimulation_immutable" BEFORE UPDATE OR DELETE ON "AnnualPlanSimulation"
    FOR EACH ROW EXECUTE FUNCTION annual_history_immutable();

COMMIT;
