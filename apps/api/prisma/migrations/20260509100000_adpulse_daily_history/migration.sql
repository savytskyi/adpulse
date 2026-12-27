-- CreateEnum
CREATE TYPE "AdPulseDailyAdEntityType" AS ENUM ('ACCOUNT', 'CAMPAIGN', 'ADSET', 'AD_GROUP', 'AD', 'KEYWORD', 'CREATIVE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AdPulseDailySyncSourceType" AS ENUM ('ADS', 'AUDIENCE', 'PAYMENTS');

-- AlterTable
ALTER TABLE "SocialAudienceDailyMetric" ADD COLUMN     "timezone" TEXT,
ADD COLUMN     "joins" INTEGER,
ADD COLUMN     "leaves" INTEGER,
ADD COLUMN     "impressions" INTEGER,
ADD COLUMN     "views" INTEGER,
ADD COLUMN     "profileViews" INTEGER,
ADD COLUMN     "reach" INTEGER,
ADD COLUMN     "engagements" INTEGER,
ADD COLUMN     "rawMetrics" JSONB,
ADD COLUMN     "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "AdPulseDailyAdMetric" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" "AdPlatform" NOT NULL,
    "connectionId" TEXT,
    "adAccountId" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "entityType" "AdPulseDailyAdEntityType" NOT NULL,
    "entityId" TEXT NOT NULL,
    "entityName" TEXT,
    "parentEntityId" TEXT,
    "parentEntityType" "AdPulseDailyAdEntityType",
    "date" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT,
    "currency" TEXT,
    "status" TEXT,
    "objective" TEXT,
    "campaignType" TEXT,
    "spend" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "conversions" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "conversionValue" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "revenue" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "ctr" DECIMAL(18,6),
    "cpc" DECIMAL(18,6),
    "cpm" DECIMAL(18,6),
    "cpa" DECIMAL(18,6),
    "roas" DECIMAL(18,6),
    "frequency" DECIMAL(18,6),
    "reach" INTEGER,
    "videoViews" INTEGER,
    "leads" DECIMAL(18,6),
    "addToCart" DECIMAL(18,6),
    "purchases" DECIMAL(18,6),
    "landingPageViews" DECIMAL(18,6),
    "profileVisits" DECIMAL(18,6),
    "follows" DECIMAL(18,6),
    "rawMetrics" JSONB,
    "rawEntity" JSONB,
    "providerUpdatedAt" TIMESTAMP(3),
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseDailyAdMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulseDailyPaymentMetric" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "accountScopeId" TEXT NOT NULL DEFAULT '__account__',
    "date" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT,
    "currency" TEXT NOT NULL,
    "grossRevenue" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "netRevenue" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "refunds" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "fees" DECIMAL(18,6),
    "chargebacks" DECIMAL(18,6),
    "ordersCount" INTEGER NOT NULL DEFAULT 0,
    "paidOrdersCount" INTEGER NOT NULL DEFAULT 0,
    "refundedOrdersCount" INTEGER NOT NULL DEFAULT 0,
    "uniqueCustomers" INTEGER,
    "newCustomers" INTEGER,
    "rawMetrics" JSONB,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseDailyPaymentMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulseDailySyncState" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceType" "AdPulseDailySyncSourceType" NOT NULL,
    "source" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL DEFAULT '__none__',
    "accountId" TEXT NOT NULL DEFAULT '__account__',
    "lastSyncedDate" TIMESTAMP(3),
    "lastSuccessfulSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseDailySyncState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "adpulse_daily_ad_metric_unique_key" ON "AdPulseDailyAdMetric"("userId", "platform", "adAccountId", "entityType", "entityId", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_ad_metric_user_date_idx" ON "AdPulseDailyAdMetric"("userId", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_ad_metric_platform_date_idx" ON "AdPulseDailyAdMetric"("userId", "platform", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_ad_metric_account_date_idx" ON "AdPulseDailyAdMetric"("userId", "adAccountId", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_ad_metric_entity_date_idx" ON "AdPulseDailyAdMetric"("userId", "entityType", "entityId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "adpulse_daily_payment_metric_unique_key" ON "AdPulseDailyPaymentMetric"("userId", "source", "integrationId", "accountScopeId", "date", "currency");

-- CreateIndex
CREATE INDEX "adpulse_daily_payment_metric_user_date_idx" ON "AdPulseDailyPaymentMetric"("userId", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_payment_metric_source_date_idx" ON "AdPulseDailyPaymentMetric"("userId", "source", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_payment_metric_integration_date_idx" ON "AdPulseDailyPaymentMetric"("userId", "integrationId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "adpulse_daily_sync_state_unique_key" ON "AdPulseDailySyncState"("userId", "sourceType", "source", "connectionId", "accountId");

-- CreateIndex
CREATE INDEX "adpulse_daily_sync_state_source_idx" ON "AdPulseDailySyncState"("userId", "sourceType", "source");

-- CreateIndex
CREATE INDEX "adpulse_daily_sync_state_success_idx" ON "AdPulseDailySyncState"("lastSuccessfulSyncAt");

-- CreateIndex
CREATE INDEX "adpulse_daily_sync_state_error_idx" ON "AdPulseDailySyncState"("lastErrorAt");

-- AddForeignKey
ALTER TABLE "AdPulseDailyAdMetric" ADD CONSTRAINT "AdPulseDailyAdMetric_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseDailyPaymentMetric" ADD CONSTRAINT "AdPulseDailyPaymentMetric_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseDailySyncState" ADD CONSTRAINT "AdPulseDailySyncState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
