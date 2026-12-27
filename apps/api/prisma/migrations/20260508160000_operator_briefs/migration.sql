ALTER TYPE "NotificationChannelType" ADD VALUE IF NOT EXISTS 'SLACK';

ALTER TABLE "ReportConfig"
  ADD COLUMN "dailyBriefEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "urgentAlertsEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "quietHoursStart" TEXT,
  ADD COLUMN "quietHoursEnd" TEXT,
  ADD COLUMN "minimumSeverity" TEXT NOT NULL DEFAULT 'high',
  ADD COLUMN "weakSignalAlertsEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "OperatorAlertState" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "ruleKey" TEXT NOT NULL,
  "entityKey" TEXT NOT NULL,
  "lastFingerprint" TEXT NOT NULL,
  "lastSeverity" TEXT NOT NULL,
  "lastSentAt" TIMESTAMP(3) NOT NULL,
  "cooldownUntil" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "OperatorAlertState_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OperatorAlertState_userId_ruleKey_entityKey_key" ON "OperatorAlertState"("userId", "ruleKey", "entityKey");
CREATE INDEX "OperatorAlertState_userId_cooldownUntil_idx" ON "OperatorAlertState"("userId", "cooldownUntil");

ALTER TABLE "OperatorAlertState"
  ADD CONSTRAINT "OperatorAlertState_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
