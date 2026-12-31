CREATE TABLE "OrganicPost" (
  "id" TEXT NOT NULL,
  "week" INTEGER NOT NULL,
  "channel" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "destination" TEXT NOT NULL,
  "plannedDay" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganicPost_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganicPost_week_range" CHECK ("week" BETWEEN 1 AND 13),
  CONSTRAINT "OrganicPost_stage" CHECK ("stage" IN ('draft','ready','shared'))
);
CREATE UNIQUE INDEX "OrganicPost_week_channel_key" ON "OrganicPost"("week", "channel");
