-- AlterTable
ALTER TABLE "ReportCampaignRow"
ADD COLUMN "objective" TEXT,
ADD COLUMN "optimizationGoal" TEXT,
ADD COLUMN "bidStrategy" TEXT,
ADD COLUMN "dailyBudgetMinor" INTEGER,
ADD COLUMN "lifetimeBudgetMinor" INTEGER,
ADD COLUMN "startDate" TIMESTAMP(3),
ADD COLUMN "endDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ReportMetricRow"
ADD COLUMN "objective" TEXT,
ADD COLUMN "optimizationGoal" TEXT,
ADD COLUMN "bidStrategy" TEXT,
ADD COLUMN "dailyBudgetMinor" INTEGER,
ADD COLUMN "lifetimeBudgetMinor" INTEGER,
ADD COLUMN "startDate" TIMESTAMP(3),
ADD COLUMN "endDate" TIMESTAMP(3);
