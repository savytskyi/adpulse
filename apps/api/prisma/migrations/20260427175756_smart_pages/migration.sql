/*
  Warnings:

  - A unique constraint covering the columns `[adPulseEventId]` on the table `AudienceMembership` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[adPulseEventId]` on the table `PersonEvent` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[adPulsePurchaseId]` on the table `PersonEvent` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[clickId]` on the table `SmartLinkPageVisit` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "SmartLinkPageTrafficMode" AS ENUM ('SINGLE', 'AB_TEST', 'SMART_ROUTING');

-- CreateEnum
CREATE TYPE "TrackingProvider" AS ENUM ('META_PIXEL', 'GOOGLE_GTAG', 'GOOGLE_ANALYTICS_4', 'GOOGLE_ADS', 'TIKTOK_PIXEL', 'LINKEDIN_INSIGHT', 'POSTHOG', 'MIXPANEL', 'CUSTOM_SCRIPT');

-- CreateEnum
CREATE TYPE "SmartLinkExperimentStatus" AS ENUM ('RUNNING', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "SmartLinkExperimentGoal" AS ENUM ('CTA_CLICK', 'TELEGRAM_JOIN', 'LEAD', 'PURCHASE', 'REVENUE');

-- CreateEnum
CREATE TYPE "SmartLinkInsightSeverity" AS ENUM ('INFO', 'WARNING', 'OPPORTUNITY');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SmartLinkPageCtaType" ADD VALUE 'WHATSAPP';
ALTER TYPE "SmartLinkPageCtaType" ADD VALUE 'SLACK';
ALTER TYPE "SmartLinkPageCtaType" ADD VALUE 'APP_STORE';
ALTER TYPE "SmartLinkPageCtaType" ADD VALUE 'GOOGLE_PLAY';
ALTER TYPE "SmartLinkPageCtaType" ADD VALUE 'EMAIL';
ALTER TYPE "SmartLinkPageCtaType" ADD VALUE 'PHONE';

-- AlterTable
ALTER TABLE "AdPulseAttributionTouch" ADD COLUMN     "tenantId" TEXT;

-- AlterTable
ALTER TABLE "AdPulseEvent" ADD COLUMN     "tenantId" TEXT;

-- AlterTable
ALTER TABLE "AdPulsePurchase" ADD COLUMN     "tenantId" TEXT;

-- AlterTable
ALTER TABLE "AdPulsePurchaseAttributionCredit" ADD COLUMN     "communityEventId" TEXT;

-- AlterTable
ALTER TABLE "AudienceMembership" ADD COLUMN     "adPulseEventId" TEXT;

-- AlterTable
ALTER TABLE "PersonEvent" ADD COLUMN     "adPulseEventId" TEXT,
ADD COLUMN     "adPulsePurchaseId" TEXT;

-- AlterTable
ALTER TABLE "SmartLinkPage" ADD COLUMN     "appendAdpulseClickId" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "defaultDestinationConfig" JSONB,
ADD COLUMN     "preserveQueryParams" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "trackingProfileId" TEXT,
ADD COLUMN     "trafficMode" "SmartLinkPageTrafficMode" NOT NULL DEFAULT 'SINGLE';

-- AlterTable
ALTER TABLE "SmartLinkPageCtaClick" ADD COLUMN     "clickId" TEXT,
ADD COLUMN     "sessionId" TEXT;

-- AlterTable
ALTER TABLE "SmartLinkPageVisit" ADD COLUMN     "clickId" TEXT,
ADD COLUMN     "fbclid" TEXT,
ADD COLUMN     "gclid" TEXT,
ADD COLUMN     "liFatId" TEXT,
ADD COLUMN     "msclkid" TEXT,
ADD COLUMN     "rawParams" JSONB,
ADD COLUMN     "ttclid" TEXT;

-- CreateTable
CREATE TABLE "TrackingProfile" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrackingProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackingProviderConfig" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "trackingProfileId" TEXT NOT NULL,
    "provider" "TrackingProvider" NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrackingProviderConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageEvent" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "variantId" TEXT,
    "visitId" TEXT,
    "visitorId" TEXT NOT NULL,
    "sessionId" TEXT,
    "clickId" TEXT,
    "eventName" TEXT NOT NULL,
    "providerDispatchStatus" JSONB,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmTerm" TEXT,
    "utmContent" TEXT,
    "gclid" TEXT,
    "fbclid" TEXT,
    "ttclid" TEXT,
    "liFatId" TEXT,
    "msclkid" TEXT,
    "referrer" TEXT,
    "userAgent" TEXT,
    "ipHash" TEXT,
    "country" TEXT,
    "device" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartLinkPageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageExperiment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "SmartLinkExperimentStatus" NOT NULL DEFAULT 'RUNNING',
    "primaryGoal" "SmartLinkExperimentGoal" NOT NULL DEFAULT 'CTA_CLICK',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartLinkPageExperiment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageRoutingRule" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "conditions" JSONB NOT NULL,
    "destinationVariantId" TEXT,
    "destinationConfigOverride" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartLinkPageRoutingRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageInsight" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "SmartLinkInsightSeverity" NOT NULL DEFAULT 'INFO',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartLinkPageInsight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPulsePurchaseJourneyStep" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "profileId" TEXT,
    "touchId" TEXT,
    "eventId" TEXT,
    "stepType" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "attributionMethod" TEXT,
    "matchType" TEXT,
    "confidence" DOUBLE PRECISION,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdPulsePurchaseJourneyStep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TrackingProfile_projectId_isDefault_idx" ON "TrackingProfile"("projectId", "isDefault");

-- CreateIndex
CREATE INDEX "TrackingProfile_projectId_updatedAt_idx" ON "TrackingProfile"("projectId", "updatedAt");

-- CreateIndex
CREATE INDEX "TrackingProviderConfig_projectId_provider_idx" ON "TrackingProviderConfig"("projectId", "provider");

-- CreateIndex
CREATE INDEX "TrackingProviderConfig_trackingProfileId_enabled_idx" ON "TrackingProviderConfig"("trackingProfileId", "enabled");

-- CreateIndex
CREATE INDEX "SmartLinkPageEvent_projectId_createdAt_idx" ON "SmartLinkPageEvent"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageEvent_pageId_eventName_createdAt_idx" ON "SmartLinkPageEvent"("pageId", "eventName", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageEvent_pageId_variantId_createdAt_idx" ON "SmartLinkPageEvent"("pageId", "variantId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageEvent_visitorId_createdAt_idx" ON "SmartLinkPageEvent"("visitorId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageEvent_clickId_createdAt_idx" ON "SmartLinkPageEvent"("clickId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageExperiment_projectId_status_startedAt_idx" ON "SmartLinkPageExperiment"("projectId", "status", "startedAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageExperiment_pageId_status_idx" ON "SmartLinkPageExperiment"("pageId", "status");

-- CreateIndex
CREATE INDEX "SmartLinkPageRoutingRule_pageId_enabled_priority_idx" ON "SmartLinkPageRoutingRule"("pageId", "enabled", "priority");

-- CreateIndex
CREATE INDEX "SmartLinkPageRoutingRule_projectId_enabled_idx" ON "SmartLinkPageRoutingRule"("projectId", "enabled");

-- CreateIndex
CREATE INDEX "SmartLinkPageInsight_projectId_createdAt_idx" ON "SmartLinkPageInsight"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageInsight_pageId_severity_createdAt_idx" ON "SmartLinkPageInsight"("pageId", "severity", "createdAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchaseJourneyStep_purchaseId_sequence_idx" ON "AdPulsePurchaseJourneyStep"("purchaseId", "sequence");

-- CreateIndex
CREATE INDEX "AdPulsePurchaseJourneyStep_profileId_occurredAt_idx" ON "AdPulsePurchaseJourneyStep"("profileId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchaseJourneyStep_touchId_idx" ON "AdPulsePurchaseJourneyStep"("touchId");

-- CreateIndex
CREATE INDEX "AdPulsePurchaseJourneyStep_eventId_idx" ON "AdPulsePurchaseJourneyStep"("eventId");

-- CreateIndex
CREATE INDEX "AdPulseAttributionTouch_tenantId_occurredAt_idx" ON "AdPulseAttributionTouch"("tenantId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulseEvent_tenantId_occurredAt_idx" ON "AdPulseEvent"("tenantId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchase_tenantId_occurredAt_idx" ON "AdPulsePurchase"("tenantId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulsePurchaseAttributionCredit_communityEventId_model_idx" ON "AdPulsePurchaseAttributionCredit"("communityEventId", "model");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceMembership_adPulseEventId_key" ON "AudienceMembership"("adPulseEventId");

-- CreateIndex
CREATE UNIQUE INDEX "PersonEvent_adPulseEventId_key" ON "PersonEvent"("adPulseEventId");

-- CreateIndex
CREATE UNIQUE INDEX "PersonEvent_adPulsePurchaseId_key" ON "PersonEvent"("adPulsePurchaseId");

-- CreateIndex
CREATE INDEX "SmartLinkPage_trackingProfileId_idx" ON "SmartLinkPage"("trackingProfileId");

-- CreateIndex
CREATE INDEX "SmartLinkPageCtaClick_clickId_createdAt_idx" ON "SmartLinkPageCtaClick"("clickId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SmartLinkPageVisit_clickId_key" ON "SmartLinkPageVisit"("clickId");

-- CreateIndex
CREATE INDEX "SmartLinkPageVisit_clickId_idx" ON "SmartLinkPageVisit"("clickId");

-- AddForeignKey
ALTER TABLE "SmartLinkPage" ADD CONSTRAINT "SmartLinkPage_trackingProfileId_fkey" FOREIGN KEY ("trackingProfileId") REFERENCES "TrackingProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackingProfile" ADD CONSTRAINT "TrackingProfile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackingProviderConfig" ADD CONSTRAINT "TrackingProviderConfig_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackingProviderConfig" ADD CONSTRAINT "TrackingProviderConfig_trackingProfileId_fkey" FOREIGN KEY ("trackingProfileId") REFERENCES "TrackingProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageEvent" ADD CONSTRAINT "SmartLinkPageEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageEvent" ADD CONSTRAINT "SmartLinkPageEvent_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageEvent" ADD CONSTRAINT "SmartLinkPageEvent_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "SmartLinkPageVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageEvent" ADD CONSTRAINT "SmartLinkPageEvent_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "SmartLinkPageVisit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageExperiment" ADD CONSTRAINT "SmartLinkPageExperiment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageExperiment" ADD CONSTRAINT "SmartLinkPageExperiment_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageRoutingRule" ADD CONSTRAINT "SmartLinkPageRoutingRule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageRoutingRule" ADD CONSTRAINT "SmartLinkPageRoutingRule_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageRoutingRule" ADD CONSTRAINT "SmartLinkPageRoutingRule_destinationVariantId_fkey" FOREIGN KEY ("destinationVariantId") REFERENCES "SmartLinkPageVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageInsight" ADD CONSTRAINT "SmartLinkPageInsight_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageInsight" ADD CONSTRAINT "SmartLinkPageInsight_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceMembership" ADD CONSTRAINT "AudienceMembership_adPulseEventId_fkey" FOREIGN KEY ("adPulseEventId") REFERENCES "AdPulseEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonEvent" ADD CONSTRAINT "PersonEvent_adPulseEventId_fkey" FOREIGN KEY ("adPulseEventId") REFERENCES "AdPulseEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonEvent" ADD CONSTRAINT "PersonEvent_adPulsePurchaseId_fkey" FOREIGN KEY ("adPulsePurchaseId") REFERENCES "AdPulsePurchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchaseAttributionCredit" ADD CONSTRAINT "AdPulsePurchaseAttributionCredit_communityEventId_fkey" FOREIGN KEY ("communityEventId") REFERENCES "AdPulseEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchaseJourneyStep" ADD CONSTRAINT "AdPulsePurchaseJourneyStep_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "AdPulsePurchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchaseJourneyStep" ADD CONSTRAINT "AdPulsePurchaseJourneyStep_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AdPulseIdentityProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchaseJourneyStep" ADD CONSTRAINT "AdPulsePurchaseJourneyStep_touchId_fkey" FOREIGN KEY ("touchId") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulsePurchaseJourneyStep" ADD CONSTRAINT "AdPulsePurchaseJourneyStep_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AdPulseEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
