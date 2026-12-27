-- Make remaining AdPulse child/detail rows directly workspace-owned.

ALTER TABLE "SmartLinkPageVariant" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "SmartLinkPageVariant" child
SET "workspaceId" = page."workspaceId"
FROM "SmartLinkPage" page
WHERE child."pageId" = page."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "SmartLinkPageVariant" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "SmartLinkPageCta" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "SmartLinkPageCta" child
SET "workspaceId" = page."workspaceId"
FROM "SmartLinkPage" page
WHERE child."pageId" = page."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "SmartLinkPageCta" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "SmartLinkPageVisit" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "SmartLinkPageVisit" child
SET "workspaceId" = page."workspaceId"
FROM "SmartLinkPage" page
WHERE child."pageId" = page."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "SmartLinkPageVisit" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "SmartLinkPageCtaClick" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "SmartLinkPageCtaClick" child
SET "workspaceId" = page."workspaceId"
FROM "SmartLinkPage" page
WHERE child."pageId" = page."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "SmartLinkPageCtaClick" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "SmartLinkTrackingToken" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "SmartLinkTrackingToken" child
SET "workspaceId" = page."workspaceId"
FROM "SmartLinkPage" page
WHERE child."pageId" = page."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "SmartLinkTrackingToken" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "ReportCampaignRow" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "ReportCampaignRow" child
SET "workspaceId" = run."workspaceId"
FROM "ReportRun" run
WHERE child."reportRunId" = run."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "ReportCampaignRow" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "ReportMetricRow" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "ReportMetricRow" child
SET "workspaceId" = run."workspaceId"
FROM "ReportRun" run
WHERE child."reportRunId" = run."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "ReportMetricRow" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "AdPulsePurchaseAttributionCredit" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "AdPulsePurchaseAttributionCredit" child
SET "workspaceId" = purchase."workspaceId"
FROM "AdPulsePurchase" purchase
WHERE child."purchaseId" = purchase."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "AdPulsePurchaseAttributionCredit" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "AdPulsePurchaseJourneyStep" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
UPDATE "AdPulsePurchaseJourneyStep" child
SET "workspaceId" = purchase."workspaceId"
FROM "AdPulsePurchase" purchase
WHERE child."purchaseId" = purchase."id"
  AND child."workspaceId" IS NULL;
ALTER TABLE "AdPulsePurchaseJourneyStep" ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "SmartLinkPageVariant" ADD CONSTRAINT "SmartLinkPageVariant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SmartLinkPageCta" ADD CONSTRAINT "SmartLinkPageCta_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SmartLinkPageVisit" ADD CONSTRAINT "SmartLinkPageVisit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SmartLinkPageCtaClick" ADD CONSTRAINT "SmartLinkPageCtaClick_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SmartLinkTrackingToken" ADD CONSTRAINT "SmartLinkTrackingToken_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportCampaignRow" ADD CONSTRAINT "ReportCampaignRow_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportMetricRow" ADD CONSTRAINT "ReportMetricRow_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdPulsePurchaseAttributionCredit" ADD CONSTRAINT "AdPulsePurchaseAttributionCredit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdPulsePurchaseJourneyStep" ADD CONSTRAINT "AdPulsePurchaseJourneyStep_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "SmartLinkPageVariant_workspaceId_status_updatedAt_idx" ON "SmartLinkPageVariant"("workspaceId", "status", "updatedAt");
CREATE INDEX IF NOT EXISTS "SmartLinkPageCta_workspaceId_createdAt_idx" ON "SmartLinkPageCta"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "SmartLinkPageVisit_workspaceId_createdAt_idx" ON "SmartLinkPageVisit"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "SmartLinkPageCtaClick_workspaceId_createdAt_idx" ON "SmartLinkPageCtaClick"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "SmartLinkTrackingToken_workspaceId_createdAt_idx" ON "SmartLinkTrackingToken"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "ReportCampaignRow_workspaceId_createdAt_idx" ON "ReportCampaignRow"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "ReportMetricRow_workspaceId_platform_idx" ON "ReportMetricRow"("workspaceId", "platform");
CREATE INDEX IF NOT EXISTS "ReportMetricRow_workspaceId_entityType_idx" ON "ReportMetricRow"("workspaceId", "entityType");
CREATE INDEX IF NOT EXISTS "AdPulsePurchaseAttributionCredit_workspaceId_model_idx" ON "AdPulsePurchaseAttributionCredit"("workspaceId", "model");
CREATE INDEX IF NOT EXISTS "AdPulsePurchaseJourneyStep_workspaceId_occurredAt_idx" ON "AdPulsePurchaseJourneyStep"("workspaceId", "occurredAt");

ALTER TABLE "User" DROP COLUMN IF EXISTS "stripeCustomerId";
ALTER TABLE "User" DROP COLUMN IF EXISTS "complimentaryAccessUntil";
