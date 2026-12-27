CREATE TYPE "AdPulseDailyCoverageStatus" AS ENUM ('COMPLETE', 'EMPTY', 'PARTIAL', 'FAILED', 'UNSUPPORTED');

ALTER TABLE "AdPulseDailySyncState" ADD COLUMN "verificationStartDate" DATE;

CREATE TABLE "AdPulseDailyAdCoverage" (
    "accountId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "campaign" "AdPulseDailyCoverageStatus" NOT NULL,
    "performance" "AdPulseDailyCoverageStatus" NOT NULL,
    "conversion" "AdPulseDailyCoverageStatus" NOT NULL,
    "attemptedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AdPulseDailyAdCoverage_pkey" PRIMARY KEY ("accountId", "date"),
    CONSTRAINT "AdPulseDailyAdCoverage_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "AdAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
