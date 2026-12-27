ALTER TABLE "SmartLinkPage" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SmartLinkPageVariant" ADD COLUMN "retiredAt" TIMESTAMP(3);
ALTER TABLE "SmartLinkPageCta"
  ADD COLUMN "retiredAt" TIMESTAMP(3),
  ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Workspace" ADD COLUMN "creationKey" TEXT;
CREATE UNIQUE INDEX "Workspace_ownerUserId_creationKey_key" ON "Workspace"("ownerUserId", "creationKey");

-- Preserve classification of older tokens before CTA types can change.
UPDATE "SmartLinkTrackingToken" AS token
SET "metadata" = (
  CASE WHEN jsonb_typeof(token."metadata") = 'object' THEN token."metadata" ELSE '{}'::jsonb END
) || jsonb_build_object('ctaType', lower(cta."type"::text))
FROM "SmartLinkPageCta" AS cta
WHERE cta."id" = token."ctaId" AND token."metadata" ->> 'ctaType' IS NULL;

ALTER TABLE "ReportCampaignRow"
  ALTER COLUMN "ctr" DROP NOT NULL,
  ALTER COLUMN "cpc" DROP NOT NULL,
  ALTER COLUMN "cpm" DROP NOT NULL,
  ADD COLUMN "partialMetrics" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "ReportMetricRow"
  ALTER COLUMN "ctr" DROP NOT NULL,
  ALTER COLUMN "cpc" DROP NOT NULL,
  ALTER COLUMN "cpm" DROP NOT NULL,
  ADD COLUMN "partialMetrics" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
