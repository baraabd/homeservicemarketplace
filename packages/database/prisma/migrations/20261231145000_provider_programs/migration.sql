-- CreateTable
CREATE TABLE "ProgramSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "foundersEnabled" BOOLEAN NOT NULL DEFAULT false,
    "ambassadorsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "referralsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "founderLimit" INTEGER NOT NULL DEFAULT 1000,
    "founderMonths" INTEGER NOT NULL DEFAULT 3,
    "referralDays" INTEGER NOT NULL DEFAULT 15,
    "milestoneCount" INTEGER NOT NULL DEFAULT 5,
    "milestoneDays" INTEGER NOT NULL DEFAULT 30,
    "ambassadorDays" INTEGER NOT NULL DEFAULT 7,
    "weeklyGoal" INTEGER NOT NULL DEFAULT 10,
    "planCode" TEXT NOT NULL DEFAULT 'pro',

    CONSTRAINT "ProgramSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgramCode" (
    "providerProfileId" TEXT NOT NULL,
    "code" TEXT NOT NULL,

    CONSTRAINT "ProgramCode_pkey" PRIMARY KEY ("providerProfileId")
);

-- CreateTable
CREATE TABLE "ProgramAmbassador" (
    "id" TEXT NOT NULL,
    "providerProfileId" TEXT NOT NULL,
    "governorate" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "activatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProgramAmbassador_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgramReferral" (
    "id" TEXT NOT NULL,
    "providerProfileId" TEXT NOT NULL,
    "invitedUserId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "qualifiedAt" TIMESTAMP(3),
    "bookingId" TEXT,

    CONSTRAINT "ProgramReferral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgramReward" (
    "id" TEXT NOT NULL,
    "providerProfileId" TEXT NOT NULL,
    "referralId" TEXT,
    "awardKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "planCode" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "threshold" INTEGER,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grantedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "reason" TEXT,

    CONSTRAINT "ProgramReward_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProgramCode_code_key" ON "ProgramCode"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProgramAmbassador_providerProfileId_key" ON "ProgramAmbassador"("providerProfileId");

-- CreateIndex
CREATE INDEX "ProgramAmbassador_status_createdAt_idx" ON "ProgramAmbassador"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProgramReferral_invitedUserId_key" ON "ProgramReferral"("invitedUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ProgramReferral_bookingId_key" ON "ProgramReferral"("bookingId");

-- CreateIndex
CREATE INDEX "ProgramReferral_providerProfileId_status_qualifiedAt_idx" ON "ProgramReferral"("providerProfileId", "status", "qualifiedAt");

-- CreateIndex
CREATE INDEX "ProgramReferral_status_createdAt_idx" ON "ProgramReferral"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProgramReward_awardKey_key" ON "ProgramReward"("awardKey");

-- CreateIndex
CREATE INDEX "ProgramReward_providerProfileId_status_endsAt_idx" ON "ProgramReward"("providerProfileId", "status", "endsAt");

-- CreateIndex
CREATE INDEX "ProgramReward_kind_createdAt_idx" ON "ProgramReward"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "ProgramReward_status_createdAt_idx" ON "ProgramReward"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "ProgramCode" ADD CONSTRAINT "ProgramCode_providerProfileId_fkey" FOREIGN KEY ("providerProfileId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgramAmbassador" ADD CONSTRAINT "ProgramAmbassador_providerProfileId_fkey" FOREIGN KEY ("providerProfileId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgramReferral" ADD CONSTRAINT "ProgramReferral_providerProfileId_fkey" FOREIGN KEY ("providerProfileId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgramReferral" ADD CONSTRAINT "ProgramReferral_invitedUserId_fkey" FOREIGN KEY ("invitedUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgramReward" ADD CONSTRAINT "ProgramReward_providerProfileId_fkey" FOREIGN KEY ("providerProfileId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgramReward" ADD CONSTRAINT "ProgramReward_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "ProgramReferral"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- One row coordinates cap allocation, settings and qualification across API replicas.
ALTER TABLE "ProgramSettings" ADD CONSTRAINT program_policy CHECK (
  id = 1 AND "founderLimit" BETWEEN 1 AND 100000 AND "founderMonths" BETWEEN 1 AND 12
  AND "referralDays" BETWEEN 1 AND 365 AND "milestoneCount" BETWEEN 1 AND 100
  AND "milestoneDays" BETWEEN 0 AND 365 AND "ambassadorDays" BETWEEN 0 AND 365
  AND "weeklyGoal" BETWEEN 1 AND 100 AND "planCode" IN ('pro','pro_plus','business'));
INSERT INTO "ProgramSettings" (id) VALUES (1);
ALTER TABLE "ProgramAmbassador" ADD CONSTRAINT program_ambassador_status CHECK (
  status IN ('PENDING','ACTIVE','SUSPENDED','REJECTED'));
ALTER TABLE "ProgramReferral" ADD CONSTRAINT program_referral_status CHECK (
  status IN ('PENDING','QUALIFIED','REJECTED') AND
  (status <> 'QUALIFIED' OR ("bookingId" IS NOT NULL AND "qualifiedAt" IS NOT NULL)));
ALTER TABLE "ProgramReward" ADD CONSTRAINT program_term CHECK (
  "planCode" IN ('pro','pro_plus','business') AND days > 0
  AND kind IN ('FOUNDER','REFERRAL','AMBASSADOR','MILESTONE')
  AND ((status = 'PENDING' AND "startsAt" IS NULL AND "endsAt" IS NULL AND "grantedAt" IS NULL)
    OR (status = 'GRANTED' AND "startsAt" IS NOT NULL AND "endsAt" IS NOT NULL
      AND "endsAt" > "startsAt" AND "grantedAt" IS NOT NULL AND "revokedAt" IS NULL)
    OR (status = 'REVOKED' AND "revokedAt" IS NOT NULL)));
CREATE UNIQUE INDEX one_founder_award ON "ProgramReward" ("providerProfileId") WHERE kind = 'FOUNDER';
CREATE UNIQUE INDEX one_milestone_award ON "ProgramReward" ("providerProfileId", threshold)
  WHERE kind = 'MILESTONE' AND status <> 'REVOKED';
