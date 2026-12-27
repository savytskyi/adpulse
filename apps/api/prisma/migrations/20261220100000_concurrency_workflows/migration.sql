BEGIN;

ALTER TABLE "PlatformConnection"
  ADD COLUMN "credentialRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "accountSyncRevision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PaymentWebhookEvent" ADD COLUMN "processingAttemptId" TEXT;

CREATE TYPE "ScheduledReportDeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'DELIVERED', 'RETRYABLE', 'AMBIGUOUS');

CREATE TABLE "ScheduledReportDelivery" (
    "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "slot" TEXT NOT NULL,
    "channel" "NotificationChannelType" NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "status" "ScheduledReportDeliveryStatus" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "retryAt" TIMESTAMP(3),
    "reason" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ScheduledReportDelivery_pkey" PRIMARY KEY ("workspaceId", "slot", "channel")
);

CREATE INDEX "ScheduledReportDelivery_status_updatedAt_idx" ON "ScheduledReportDelivery"("status", "updatedAt");

CREATE INDEX "ScheduledReportDelivery_status_scheduledAt_idx" ON "ScheduledReportDelivery"("status", "scheduledAt");

CREATE TABLE "ReleaseMaintenance" (
    "releaseKey" TEXT NOT NULL,
    "migrationsAppliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "remainingPurchases" INTEGER,
    CONSTRAINT "ReleaseMaintenance_pkey" PRIMARY KEY ("releaseKey")
);

COMMIT;
