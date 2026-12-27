WITH default_workspaces AS (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
)
SELECT 1;

ALTER TABLE "PlatformConnection" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "AdAccount" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "NotificationChannel" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "ReportConfig" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "OperatorAlertState" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "ReportRun" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "ChangeMarker" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "DailyInsightSnapshot" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;

UPDATE "PlatformConnection" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "AdAccount" target
SET "workspaceId" = connection."workspaceId"
FROM "PlatformConnection" connection
WHERE target."workspaceId" IS NULL AND target."platformConnectionId" = connection."id";

UPDATE "NotificationChannel" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "ReportConfig" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "OperatorAlertState" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "ReportRun" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "ChangeMarker" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "DailyInsightSnapshot" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PlatformConnection" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'PlatformConnection rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "AdAccount" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'AdAccount rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "NotificationChannel" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'NotificationChannel rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "ReportConfig" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'ReportConfig rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "OperatorAlertState" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'OperatorAlertState rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "ReportRun" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'ReportRun rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "ChangeMarker" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'ChangeMarker rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "DailyInsightSnapshot" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'DailyInsightSnapshot rows without workspaceId remain after backfill';
  END IF;
END $$;

ALTER TABLE "PlatformConnection" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "AdAccount" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "NotificationChannel" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "ReportConfig" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "OperatorAlertState" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "ReportRun" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "ChangeMarker" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "DailyInsightSnapshot" ALTER COLUMN "workspaceId" SET NOT NULL;

DROP INDEX IF EXISTS "PlatformConnection_userId_platform_key";
DROP INDEX IF EXISTS "NotificationChannel_userId_type_key";
DROP INDEX IF EXISTS "ReportConfig_userId_key";
DROP INDEX IF EXISTS "OperatorAlertState_userId_ruleKey_entityKey_key";
DROP INDEX IF EXISTS "DailyInsightSnapshot_userId_scopeKey_periodStart_periodEnd_key";

CREATE UNIQUE INDEX IF NOT EXISTS "PlatformConnection_workspaceId_platform_key" ON "PlatformConnection"("workspaceId", "platform");
CREATE INDEX IF NOT EXISTS "PlatformConnection_userId_platform_idx" ON "PlatformConnection"("userId", "platform");
CREATE INDEX IF NOT EXISTS "AdAccount_workspaceId_idx" ON "AdAccount"("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "NotificationChannel_workspaceId_type_key" ON "NotificationChannel"("workspaceId", "type");
CREATE INDEX IF NOT EXISTS "NotificationChannel_userId_type_idx" ON "NotificationChannel"("userId", "type");
CREATE UNIQUE INDEX IF NOT EXISTS "ReportConfig_workspaceId_key" ON "ReportConfig"("workspaceId");
CREATE INDEX IF NOT EXISTS "ReportConfig_userId_idx" ON "ReportConfig"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "OperatorAlertState_workspaceId_ruleKey_entityKey_key" ON "OperatorAlertState"("workspaceId", "ruleKey", "entityKey");
CREATE INDEX IF NOT EXISTS "OperatorAlertState_workspaceId_cooldownUntil_idx" ON "OperatorAlertState"("workspaceId", "cooldownUntil");
CREATE INDEX IF NOT EXISTS "ReportRun_workspaceId_periodStart_periodEnd_idx" ON "ReportRun"("workspaceId", "periodStart", "periodEnd");
CREATE INDEX IF NOT EXISTS "ReportRun_workspaceId_status_periodStart_idx" ON "ReportRun"("workspaceId", "status", "periodStart");
CREATE INDEX IF NOT EXISTS "ChangeMarker_workspaceId_date_idx" ON "ChangeMarker"("workspaceId", "date");
CREATE INDEX IF NOT EXISTS "ChangeMarker_workspaceId_platform_accountId_date_idx" ON "ChangeMarker"("workspaceId", "platform", "accountId", "date");
CREATE INDEX IF NOT EXISTS "ChangeMarker_workspaceId_platform_campaignId_date_idx" ON "ChangeMarker"("workspaceId", "platform", "campaignId", "date");
CREATE UNIQUE INDEX IF NOT EXISTS "DailyInsightSnapshot_workspaceId_scopeKey_periodStart_periodEnd_key" ON "DailyInsightSnapshot"("workspaceId", "scopeKey", "periodStart", "periodEnd");
CREATE INDEX IF NOT EXISTS "DailyInsightSnapshot_workspaceId_periodStart_periodEnd_idx" ON "DailyInsightSnapshot"("workspaceId", "periodStart", "periodEnd");

ALTER TABLE "PlatformConnection" ADD CONSTRAINT "PlatformConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdAccount" ADD CONSTRAINT "AdAccount_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationChannel" ADD CONSTRAINT "NotificationChannel_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportConfig" ADD CONSTRAINT "ReportConfig_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OperatorAlertState" ADD CONSTRAINT "OperatorAlertState_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChangeMarker" ADD CONSTRAINT "ChangeMarker_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DailyInsightSnapshot" ADD CONSTRAINT "DailyInsightSnapshot_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
