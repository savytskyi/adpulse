ALTER TYPE "ReportRunStatus" ADD VALUE 'INTERRUPTED';

ALTER TABLE "ReportRun" ADD COLUMN "schedulerLeaseOwnerId" TEXT;

CREATE INDEX "ReportRun_status_schedulerLeaseOwnerId_idx" ON "ReportRun"("status", "schedulerLeaseOwnerId");
