-- CreateEnum
CREATE TYPE "AttributionProvider" AS ENUM ('APPSFLYER', 'BRANCH', 'ADJUST', 'SINGULAR');

-- CreateEnum
CREATE TYPE "AttributionConnectionStatus" AS ENUM ('CONNECTED', 'DISCONNECTED', 'RECONNECT_REQUIRED');

-- CreateEnum
CREATE TYPE "AttributionAppPlatform" AS ENUM ('IOS', 'ANDROID', 'OTHER');

-- CreateEnum
CREATE TYPE "AttributionEventType" AS ENUM ('INSTALL', 'SESSION', 'PURCHASE', 'SUBSCRIBE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "AttributionAttributionType" AS ENUM ('ORGANIC', 'NON_ORGANIC', 'RETARGETING', 'SKAN', 'UNKNOWN');

-- CreateTable
CREATE TABLE "AttributionProviderAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "AttributionProvider" NOT NULL,
    "status" "AttributionConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "externalAccountId" TEXT,
    "accountName" TEXT,
    "encryptedApiToken" TEXT,
    "encryptedWebhookSecret" TEXT,
    "connectedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "reconnectRequiredAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttributionProviderAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttributionApp" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attributionProviderAccountId" TEXT NOT NULL,
    "provider" "AttributionProvider" NOT NULL,
    "externalAppId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "appPlatform" "AttributionAppPlatform" NOT NULL,
    "bundleId" TEXT,
    "appStoreId" TEXT,
    "timezone" TEXT,
    "currency" TEXT,
    "isSelected" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttributionApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttributionTouchpoint" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attributionProviderAccountId" TEXT NOT NULL,
    "attributionAppId" TEXT NOT NULL,
    "provider" "AttributionProvider" NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "userProviderId" TEXT,
    "customerUserId" TEXT,
    "mediaSource" TEXT,
    "campaignName" TEXT,
    "campaignId" TEXT,
    "adsetName" TEXT,
    "adsetId" TEXT,
    "countryCode" TEXT,
    "appPlatform" "AttributionAppPlatform",
    "attributionType" "AttributionAttributionType" NOT NULL DEFAULT 'UNKNOWN',
    "deepLinkUrl" TEXT,
    "externalLinkId" TEXT,
    "firstOccurredAt" TIMESTAMP(3) NOT NULL,
    "lastOccurredAt" TIMESTAMP(3) NOT NULL,
    "touchCount" INTEGER NOT NULL DEFAULT 1,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttributionTouchpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttributionEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attributionProviderAccountId" TEXT NOT NULL,
    "attributionAppId" TEXT NOT NULL,
    "attributionTouchpointId" TEXT,
    "provider" "AttributionProvider" NOT NULL,
    "ingestionSource" TEXT NOT NULL,
    "externalEventId" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "eventType" "AttributionEventType" NOT NULL,
    "eventName" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "eventDate" TIMESTAMP(3) NOT NULL,
    "userProviderId" TEXT,
    "customerUserId" TEXT,
    "mediaSource" TEXT,
    "campaignName" TEXT,
    "campaignId" TEXT,
    "adsetName" TEXT,
    "adsetId" TEXT,
    "countryCode" TEXT,
    "appPlatform" "AttributionAppPlatform",
    "attributionType" "AttributionAttributionType" NOT NULL DEFAULT 'UNKNOWN',
    "revenue" DOUBLE PRECISION,
    "currency" TEXT,
    "deepLinkUrl" TEXT,
    "externalLinkId" TEXT,
    "rawPayload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttributionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttributionCohort" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attributionProviderAccountId" TEXT NOT NULL,
    "attributionAppId" TEXT NOT NULL,
    "provider" "AttributionProvider" NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "cohortDate" TIMESTAMP(3) NOT NULL,
    "retentionDay" INTEGER NOT NULL,
    "mediaSource" TEXT,
    "campaignName" TEXT,
    "campaignId" TEXT,
    "countryCode" TEXT,
    "appPlatform" "AttributionAppPlatform",
    "installs" INTEGER,
    "purchasers" INTEGER,
    "revenue" DOUBLE PRECISION,
    "currency" TEXT,
    "retentionRate" DOUBLE PRECISION,
    "ltv" DOUBLE PRECISION,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttributionCohort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttributionLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attributionProviderAccountId" TEXT NOT NULL,
    "attributionAppId" TEXT NOT NULL,
    "provider" "AttributionProvider" NOT NULL,
    "externalLinkId" TEXT NOT NULL,
    "name" TEXT,
    "url" TEXT NOT NULL,
    "linkType" TEXT NOT NULL,
    "mediaSource" TEXT,
    "campaignName" TEXT,
    "campaignId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttributionLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttributionProviderAccount_userId_status_idx" ON "AttributionProviderAccount"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AttributionProviderAccount_userId_provider_key" ON "AttributionProviderAccount"("userId", "provider");

-- CreateIndex
CREATE INDEX "AttributionApp_userId_provider_isSelected_idx" ON "AttributionApp"("userId", "provider", "isSelected");

-- CreateIndex
CREATE UNIQUE INDEX "AttributionApp_attributionProviderAccountId_externalAppId_key" ON "AttributionApp"("attributionProviderAccountId", "externalAppId");

-- CreateIndex
CREATE INDEX "AttributionTouchpoint_userId_firstOccurredAt_idx" ON "AttributionTouchpoint"("userId", "firstOccurredAt");

-- CreateIndex
CREATE INDEX "AttributionTouchpoint_campaignId_firstOccurredAt_idx" ON "AttributionTouchpoint"("campaignId", "firstOccurredAt");

-- CreateIndex
CREATE INDEX "AttributionTouchpoint_mediaSource_firstOccurredAt_idx" ON "AttributionTouchpoint"("mediaSource", "firstOccurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttributionTouchpoint_attributionAppId_fingerprint_key" ON "AttributionTouchpoint"("attributionAppId", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "AttributionEvent_dedupeKey_key" ON "AttributionEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "AttributionEvent_userId_eventDate_idx" ON "AttributionEvent"("userId", "eventDate");

-- CreateIndex
CREATE INDEX "AttributionEvent_attributionAppId_eventDate_idx" ON "AttributionEvent"("attributionAppId", "eventDate");

-- CreateIndex
CREATE INDEX "AttributionEvent_campaignId_eventDate_idx" ON "AttributionEvent"("campaignId", "eventDate");

-- CreateIndex
CREATE INDEX "AttributionEvent_mediaSource_eventDate_idx" ON "AttributionEvent"("mediaSource", "eventDate");

-- CreateIndex
CREATE INDEX "AttributionEvent_eventType_eventDate_idx" ON "AttributionEvent"("eventType", "eventDate");

-- CreateIndex
CREATE UNIQUE INDEX "AttributionCohort_dedupeKey_key" ON "AttributionCohort"("dedupeKey");

-- CreateIndex
CREATE INDEX "AttributionCohort_userId_cohortDate_idx" ON "AttributionCohort"("userId", "cohortDate");

-- CreateIndex
CREATE INDEX "AttributionCohort_attributionAppId_cohortDate_idx" ON "AttributionCohort"("attributionAppId", "cohortDate");

-- CreateIndex
CREATE INDEX "AttributionCohort_campaignId_cohortDate_idx" ON "AttributionCohort"("campaignId", "cohortDate");

-- CreateIndex
CREATE INDEX "AttributionCohort_mediaSource_cohortDate_idx" ON "AttributionCohort"("mediaSource", "cohortDate");

-- CreateIndex
CREATE INDEX "AttributionLink_userId_provider_idx" ON "AttributionLink"("userId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "AttributionLink_attributionProviderAccountId_externalLinkId_key" ON "AttributionLink"("attributionProviderAccountId", "externalLinkId");

-- AddForeignKey
ALTER TABLE "AttributionProviderAccount" ADD CONSTRAINT "AttributionProviderAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionApp" ADD CONSTRAINT "AttributionApp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionApp" ADD CONSTRAINT "AttributionApp_attributionProviderAccountId_fkey" FOREIGN KEY ("attributionProviderAccountId") REFERENCES "AttributionProviderAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionTouchpoint" ADD CONSTRAINT "AttributionTouchpoint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionTouchpoint" ADD CONSTRAINT "AttributionTouchpoint_attributionProviderAccountId_fkey" FOREIGN KEY ("attributionProviderAccountId") REFERENCES "AttributionProviderAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionTouchpoint" ADD CONSTRAINT "AttributionTouchpoint_attributionAppId_fkey" FOREIGN KEY ("attributionAppId") REFERENCES "AttributionApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionEvent" ADD CONSTRAINT "AttributionEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionEvent" ADD CONSTRAINT "AttributionEvent_attributionProviderAccountId_fkey" FOREIGN KEY ("attributionProviderAccountId") REFERENCES "AttributionProviderAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionEvent" ADD CONSTRAINT "AttributionEvent_attributionAppId_fkey" FOREIGN KEY ("attributionAppId") REFERENCES "AttributionApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionEvent" ADD CONSTRAINT "AttributionEvent_attributionTouchpointId_fkey" FOREIGN KEY ("attributionTouchpointId") REFERENCES "AttributionTouchpoint"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionCohort" ADD CONSTRAINT "AttributionCohort_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionCohort" ADD CONSTRAINT "AttributionCohort_attributionProviderAccountId_fkey" FOREIGN KEY ("attributionProviderAccountId") REFERENCES "AttributionProviderAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionCohort" ADD CONSTRAINT "AttributionCohort_attributionAppId_fkey" FOREIGN KEY ("attributionAppId") REFERENCES "AttributionApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionLink" ADD CONSTRAINT "AttributionLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionLink" ADD CONSTRAINT "AttributionLink_attributionProviderAccountId_fkey" FOREIGN KEY ("attributionProviderAccountId") REFERENCES "AttributionProviderAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionLink" ADD CONSTRAINT "AttributionLink_attributionAppId_fkey" FOREIGN KEY ("attributionAppId") REFERENCES "AttributionApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
