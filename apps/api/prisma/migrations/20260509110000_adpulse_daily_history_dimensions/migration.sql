-- AlterTable
ALTER TABLE "AdPulseDailyAdMetric" ADD COLUMN     "bidStrategy" TEXT,
ADD COLUMN     "budgetAmount" DECIMAL(18,6),
ADD COLUMN     "budgetType" TEXT,
ADD COLUMN     "optimizationGoal" TEXT,
ADD COLUMN     "attributionWindow" TEXT,
ADD COLUMN     "landingPageUrl" TEXT,
ADD COLUMN     "finalUrl" TEXT,
ADD COLUMN     "utmSource" TEXT,
ADD COLUMN     "utmMedium" TEXT,
ADD COLUMN     "utmCampaign" TEXT,
ADD COLUMN     "utmContent" TEXT,
ADD COLUMN     "utmTerm" TEXT;

-- CreateTable
CREATE TABLE "AdPulseDailyConversionMetric" (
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
    "conversionEventName" TEXT NOT NULL,
    "conversionEventLabel" TEXT,
    "conversionSourceLabel" TEXT,
    "attributionWindow" TEXT NOT NULL DEFAULT '__default__',
    "conversions" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "conversionValue" DECIMAL(18,6),
    "attributedCostPerConversion" DECIMAL(18,6),
    "conversionQualityTier" TEXT,
    "conversionStrength" TEXT,
    "availability" TEXT,
    "rawMetrics" JSONB,
    "rawPayload" JSONB,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseDailyConversionMetric_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "adpulse_daily_conversion_metric_unique_key" ON "AdPulseDailyConversionMetric"("userId", "platform", "adAccountId", "entityType", "entityId", "date", "conversionEventName", "attributionWindow");

-- CreateIndex
CREATE INDEX "adpulse_daily_conversion_metric_user_date_idx" ON "AdPulseDailyConversionMetric"("userId", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_conversion_metric_platform_date_idx" ON "AdPulseDailyConversionMetric"("userId", "platform", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_conversion_metric_event_date_idx" ON "AdPulseDailyConversionMetric"("userId", "conversionEventName", "date");

-- CreateIndex
CREATE INDEX "adpulse_daily_conversion_metric_entity_date_idx" ON "AdPulseDailyConversionMetric"("userId", "entityType", "entityId", "date");

-- AddForeignKey
ALTER TABLE "AdPulseDailyConversionMetric" ADD CONSTRAINT "AdPulseDailyConversionMetric_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
