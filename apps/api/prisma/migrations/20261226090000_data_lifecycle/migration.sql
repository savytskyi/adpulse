-- Additive, except that "Transaction"."workspaceId" may now be empty. No row is changed or removed.

ALTER TABLE "Workspace" ADD COLUMN "deletionRequestedAt" TIMESTAMP(3);

-- AdPulse's own charges must survive the deletion of the workspace that they paid for.
ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_workspaceId_fkey";
ALTER TABLE "Transaction" ALTER COLUMN "workspaceId" DROP NOT NULL;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentIntegration"
  ADD COLUMN "encryptedRefreshToken" TEXT,
  ADD COLUMN "tokenExpiresAt" TIMESTAMP(3);

CREATE TYPE "AdPulseDeletionKind" AS ENUM ('ACCOUNT', 'WORKSPACE', 'PROVIDER');

CREATE TABLE "AdPulseDeletionRecord" (
  "id" TEXT NOT NULL,
  "kind" "AdPulseDeletionKind" NOT NULL,
  "subjectId" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT '',
  "reason" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "executeAfter" TIMESTAMP(3) NOT NULL,
  "dueAt" TIMESTAMP(3),
  "holdReason" TEXT,
  "credentialsErasedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastErrorCode" TEXT,
  "deletedRows" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AdPulseDeletionRecord_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AdPulseDeletionRecord_completedAt_executeAfter_idx" ON "AdPulseDeletionRecord"("completedAt", "executeAfter");
CREATE INDEX "AdPulseDeletionRecord_kind_subjectId_idx" ON "AdPulseDeletionRecord"("kind", "subjectId");
CREATE UNIQUE INDEX "AdPulseDeletionRecord_open_key" ON "AdPulseDeletionRecord"("kind", "subjectId", "provider")
  WHERE "completedAt" IS NULL AND "canceledAt" IS NULL;

-- Both tables hold only what is true right now, so they skip the write-ahead log.
CREATE UNLOGGED TABLE "AdPulseProviderPermit" (
  "id" TEXT NOT NULL,
  "bucket" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AdPulseProviderPermit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AdPulseProviderPermit_bucket_expiresAt_idx" ON "AdPulseProviderPermit"("bucket", "expiresAt");

CREATE UNLOGGED TABLE "AdPulseProviderCooldown" (
  "key" TEXT NOT NULL,
  "until" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AdPulseProviderCooldown_pkey" PRIMARY KEY ("key")
);
