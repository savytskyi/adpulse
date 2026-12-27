ALTER TABLE "AdPulseDailyAdMetric" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "AdPulseDailyConversionMetric" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "AdPulseDailyPaymentMetric" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "AdPulseDailySyncState" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;

UPDATE "AdPulseDailyAdMetric" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "AdPulseDailyConversionMetric" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "AdPulseDailyPaymentMetric" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "AdPulseDailySyncState" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "AdPulseDailyAdMetric" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'AdPulseDailyAdMetric rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "AdPulseDailyConversionMetric" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'AdPulseDailyConversionMetric rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "AdPulseDailyPaymentMetric" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'AdPulseDailyPaymentMetric rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "AdPulseDailySyncState" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'AdPulseDailySyncState rows without workspaceId remain after backfill';
  END IF;
END $$;

ALTER TABLE "AdPulseDailyAdMetric" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "AdPulseDailyConversionMetric" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "AdPulseDailyPaymentMetric" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "AdPulseDailySyncState" ALTER COLUMN "workspaceId" SET NOT NULL;

DROP INDEX IF EXISTS "adpulse_daily_ad_metric_unique_key";
DROP INDEX IF EXISTS "adpulse_daily_ad_metric_platform_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_ad_metric_account_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_ad_metric_entity_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_conversion_metric_unique_key";
DROP INDEX IF EXISTS "adpulse_daily_conversion_metric_platform_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_conversion_metric_event_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_conversion_metric_entity_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_payment_metric_unique_key";
DROP INDEX IF EXISTS "adpulse_daily_payment_metric_source_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_payment_metric_integration_date_idx";
DROP INDEX IF EXISTS "adpulse_daily_sync_state_unique_key";
DROP INDEX IF EXISTS "adpulse_daily_sync_state_source_idx";

CREATE UNIQUE INDEX IF NOT EXISTS "adpulse_daily_ad_metric_workspace_unique_key" ON "AdPulseDailyAdMetric"("workspaceId", "platform", "adAccountId", "entityType", "entityId", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_ad_metric_workspace_date_idx" ON "AdPulseDailyAdMetric"("workspaceId", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_ad_metric_workspace_platform_date_idx" ON "AdPulseDailyAdMetric"("workspaceId", "platform", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_ad_metric_workspace_account_date_idx" ON "AdPulseDailyAdMetric"("workspaceId", "adAccountId", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_ad_metric_workspace_entity_date_idx" ON "AdPulseDailyAdMetric"("workspaceId", "entityType", "entityId", "date");

CREATE UNIQUE INDEX IF NOT EXISTS "adpulse_daily_conversion_metric_workspace_unique_key" ON "AdPulseDailyConversionMetric"("workspaceId", "platform", "adAccountId", "entityType", "entityId", "date", "conversionEventName", "attributionWindow");
CREATE INDEX IF NOT EXISTS "adpulse_daily_conversion_metric_workspace_date_idx" ON "AdPulseDailyConversionMetric"("workspaceId", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_conversion_metric_workspace_platform_date_idx" ON "AdPulseDailyConversionMetric"("workspaceId", "platform", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_conversion_metric_workspace_event_date_idx" ON "AdPulseDailyConversionMetric"("workspaceId", "conversionEventName", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_conversion_metric_workspace_entity_date_idx" ON "AdPulseDailyConversionMetric"("workspaceId", "entityType", "entityId", "date");

CREATE UNIQUE INDEX IF NOT EXISTS "adpulse_daily_payment_metric_workspace_unique_key" ON "AdPulseDailyPaymentMetric"("workspaceId", "source", "integrationId", "accountScopeId", "date", "currency");
CREATE INDEX IF NOT EXISTS "adpulse_daily_payment_metric_workspace_date_idx" ON "AdPulseDailyPaymentMetric"("workspaceId", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_payment_metric_workspace_source_date_idx" ON "AdPulseDailyPaymentMetric"("workspaceId", "source", "date");
CREATE INDEX IF NOT EXISTS "adpulse_daily_payment_metric_workspace_integration_date_idx" ON "AdPulseDailyPaymentMetric"("workspaceId", "integrationId", "date");

CREATE UNIQUE INDEX IF NOT EXISTS "adpulse_daily_sync_state_workspace_unique_key" ON "AdPulseDailySyncState"("workspaceId", "sourceType", "source", "connectionId", "accountId");
CREATE INDEX IF NOT EXISTS "adpulse_daily_sync_state_user_source_idx" ON "AdPulseDailySyncState"("userId", "sourceType", "source");
CREATE INDEX IF NOT EXISTS "adpulse_daily_sync_state_workspace_source_idx" ON "AdPulseDailySyncState"("workspaceId", "sourceType", "source");

ALTER TABLE "AdPulseDailyAdMetric" ADD CONSTRAINT "AdPulseDailyAdMetric_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdPulseDailyConversionMetric" ADD CONSTRAINT "AdPulseDailyConversionMetric_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdPulseDailyPaymentMetric" ADD CONSTRAINT "AdPulseDailyPaymentMetric_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdPulseDailySyncState" ADD CONSTRAINT "AdPulseDailySyncState_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
