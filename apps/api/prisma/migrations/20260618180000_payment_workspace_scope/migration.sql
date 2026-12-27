ALTER TABLE "PaymentIntegration" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "PaymentWebhookEvent" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "PaymentRecord" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "PaymentRefund" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;

UPDATE "PaymentIntegration" target
SET "workspaceId" = workspace."id"
FROM (
  SELECT DISTINCT ON ("ownerUserId") "ownerUserId", "id"
  FROM "Workspace"
  ORDER BY "ownerUserId", "createdAt" ASC, "id" ASC
) workspace
WHERE target."workspaceId" IS NULL AND target."userId" = workspace."ownerUserId";

UPDATE "PaymentWebhookEvent" target
SET "workspaceId" = integration."workspaceId"
FROM "PaymentIntegration" integration
WHERE target."workspaceId" IS NULL AND target."paymentIntegrationId" = integration."id";

UPDATE "PaymentRecord" target
SET "workspaceId" = integration."workspaceId"
FROM "PaymentIntegration" integration
WHERE target."workspaceId" IS NULL AND target."paymentIntegrationId" = integration."id";

UPDATE "PaymentRefund" target
SET "workspaceId" = integration."workspaceId"
FROM "PaymentIntegration" integration
WHERE target."workspaceId" IS NULL AND target."paymentIntegrationId" = integration."id";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PaymentIntegration" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'PaymentIntegration rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "PaymentWebhookEvent" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'PaymentWebhookEvent rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "PaymentRecord" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'PaymentRecord rows without workspaceId remain after backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM "PaymentRefund" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'PaymentRefund rows without workspaceId remain after backfill';
  END IF;
END $$;

ALTER TABLE "PaymentIntegration" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "PaymentWebhookEvent" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "PaymentRecord" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "PaymentRefund" ALTER COLUMN "workspaceId" SET NOT NULL;

DROP INDEX IF EXISTS "PaymentIntegration_userId_provider_key";
DROP INDEX IF EXISTS "PaymentIntegration_userId_status_idx";
DROP INDEX IF EXISTS "PaymentRecord_userId_occurredAt_idx";
DROP INDEX IF EXISTS "PaymentRecord_userId_provider_occurredAt_idx";
DROP INDEX IF EXISTS "PaymentRefund_userId_occurredAt_idx";

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntegration_workspaceId_provider_key" ON "PaymentIntegration"("workspaceId", "provider");
CREATE INDEX IF NOT EXISTS "PaymentIntegration_userId_provider_idx" ON "PaymentIntegration"("userId", "provider");
CREATE INDEX IF NOT EXISTS "PaymentIntegration_userId_status_idx" ON "PaymentIntegration"("userId", "status");
CREATE INDEX IF NOT EXISTS "PaymentIntegration_workspaceId_status_idx" ON "PaymentIntegration"("workspaceId", "status");
CREATE INDEX IF NOT EXISTS "PaymentWebhookEvent_workspaceId_createdAt_idx" ON "PaymentWebhookEvent"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "PaymentRecord_userId_occurredAt_idx" ON "PaymentRecord"("userId", "occurredAt");
CREATE INDEX IF NOT EXISTS "PaymentRecord_workspaceId_occurredAt_idx" ON "PaymentRecord"("workspaceId", "occurredAt");
CREATE INDEX IF NOT EXISTS "PaymentRecord_userId_provider_occurredAt_idx" ON "PaymentRecord"("userId", "provider", "occurredAt");
CREATE INDEX IF NOT EXISTS "PaymentRecord_workspaceId_provider_occurredAt_idx" ON "PaymentRecord"("workspaceId", "provider", "occurredAt");
CREATE INDEX IF NOT EXISTS "PaymentRefund_userId_occurredAt_idx" ON "PaymentRefund"("userId", "occurredAt");
CREATE INDEX IF NOT EXISTS "PaymentRefund_workspaceId_occurredAt_idx" ON "PaymentRefund"("workspaceId", "occurredAt");

ALTER TABLE "PaymentIntegration" ADD CONSTRAINT "PaymentIntegration_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
