-- CreateEnum
CREATE TYPE "SmartLinkPageStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SmartLinkPageVariantStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SmartLinkPageCtaType" AS ENUM ('TELEGRAM_BOT', 'EXTERNAL_URL', 'DISCORD_INVITE', 'CUSTOM_REDIRECT');

-- CreateEnum
CREATE TYPE "SmartLinkTrackingTokenStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'EXPIRED');

-- CreateTable
CREATE TABLE "SmartLinkPage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" "SmartLinkPageStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartLinkPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageVariant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "SmartLinkPageVariantStatus" NOT NULL DEFAULT 'DRAFT',
    "trafficWeight" INTEGER NOT NULL DEFAULT 100,
    "contentJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartLinkPageVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageCta" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "variantId" TEXT,
    "label" TEXT NOT NULL,
    "type" "SmartLinkPageCtaType" NOT NULL,
    "destinationUrl" TEXT NOT NULL,
    "trackingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "appendUtmParams" BOOLEAN NOT NULL DEFAULT true,
    "openInNewTab" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartLinkPageCta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageVisit" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "sessionId" TEXT,
    "url" TEXT NOT NULL,
    "referrer" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmTerm" TEXT,
    "utmContent" TEXT,
    "userAgent" TEXT,
    "ipHash" TEXT,
    "attributionTouchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartLinkPageVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkPageCtaClick" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "ctaId" TEXT NOT NULL,
    "visitId" TEXT,
    "visitorId" TEXT,
    "destinationUrl" TEXT NOT NULL,
    "trackingToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartLinkPageCtaClick_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartLinkTrackingToken" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "ctaId" TEXT NOT NULL,
    "visitId" TEXT,
    "visitorId" TEXT,
    "sessionId" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmTerm" TEXT,
    "utmContent" TEXT,
    "attributionTouchId" TEXT,
    "status" "SmartLinkTrackingTokenStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMP(3),
    "metadata" JSONB,

    CONSTRAINT "SmartLinkTrackingToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SmartLinkPage_slug_key" ON "SmartLinkPage"("slug");

-- CreateIndex
CREATE INDEX "SmartLinkPage_userId_status_updatedAt_idx" ON "SmartLinkPage"("userId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageVariant_pageId_status_updatedAt_idx" ON "SmartLinkPageVariant"("pageId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageCta_pageId_variantId_createdAt_idx" ON "SmartLinkPageCta"("pageId", "variantId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageVisit_pageId_createdAt_idx" ON "SmartLinkPageVisit"("pageId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageVisit_pageId_variantId_createdAt_idx" ON "SmartLinkPageVisit"("pageId", "variantId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageVisit_visitorId_createdAt_idx" ON "SmartLinkPageVisit"("visitorId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageVisit_attributionTouchId_createdAt_idx" ON "SmartLinkPageVisit"("attributionTouchId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageCtaClick_pageId_createdAt_idx" ON "SmartLinkPageCtaClick"("pageId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageCtaClick_ctaId_createdAt_idx" ON "SmartLinkPageCtaClick"("ctaId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkPageCtaClick_visitId_createdAt_idx" ON "SmartLinkPageCtaClick"("visitId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SmartLinkTrackingToken_token_key" ON "SmartLinkTrackingToken"("token");

-- CreateIndex
CREATE INDEX "SmartLinkTrackingToken_userId_createdAt_idx" ON "SmartLinkTrackingToken"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkTrackingToken_pageId_createdAt_idx" ON "SmartLinkTrackingToken"("pageId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkTrackingToken_ctaId_createdAt_idx" ON "SmartLinkTrackingToken"("ctaId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartLinkTrackingToken_status_expiresAt_idx" ON "SmartLinkTrackingToken"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "SmartLinkTrackingToken_attributionTouchId_createdAt_idx" ON "SmartLinkTrackingToken"("attributionTouchId", "createdAt");

-- AddForeignKey
ALTER TABLE "SmartLinkPage" ADD CONSTRAINT "SmartLinkPage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageVariant" ADD CONSTRAINT "SmartLinkPageVariant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageVariant" ADD CONSTRAINT "SmartLinkPageVariant_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCta" ADD CONSTRAINT "SmartLinkPageCta_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCta" ADD CONSTRAINT "SmartLinkPageCta_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCta" ADD CONSTRAINT "SmartLinkPageCta_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "SmartLinkPageVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageVisit" ADD CONSTRAINT "SmartLinkPageVisit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageVisit" ADD CONSTRAINT "SmartLinkPageVisit_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageVisit" ADD CONSTRAINT "SmartLinkPageVisit_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "SmartLinkPageVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageVisit" ADD CONSTRAINT "SmartLinkPageVisit_attributionTouchId_fkey" FOREIGN KEY ("attributionTouchId") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCtaClick" ADD CONSTRAINT "SmartLinkPageCtaClick_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCtaClick" ADD CONSTRAINT "SmartLinkPageCtaClick_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCtaClick" ADD CONSTRAINT "SmartLinkPageCtaClick_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "SmartLinkPageVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCtaClick" ADD CONSTRAINT "SmartLinkPageCtaClick_ctaId_fkey" FOREIGN KEY ("ctaId") REFERENCES "SmartLinkPageCta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkPageCtaClick" ADD CONSTRAINT "SmartLinkPageCtaClick_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "SmartLinkPageVisit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkTrackingToken" ADD CONSTRAINT "SmartLinkTrackingToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkTrackingToken" ADD CONSTRAINT "SmartLinkTrackingToken_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SmartLinkPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkTrackingToken" ADD CONSTRAINT "SmartLinkTrackingToken_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "SmartLinkPageVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkTrackingToken" ADD CONSTRAINT "SmartLinkTrackingToken_ctaId_fkey" FOREIGN KEY ("ctaId") REFERENCES "SmartLinkPageCta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkTrackingToken" ADD CONSTRAINT "SmartLinkTrackingToken_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "SmartLinkPageVisit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartLinkTrackingToken" ADD CONSTRAINT "SmartLinkTrackingToken_attributionTouchId_fkey" FOREIGN KEY ("attributionTouchId") REFERENCES "AdPulseAttributionTouch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
