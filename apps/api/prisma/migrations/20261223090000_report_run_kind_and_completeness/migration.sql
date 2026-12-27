-- Additive only. Runs saved before this migration keep NULL in "kind" and "dataCompleteness".
-- NULL means "not recorded", so an earlier run never counts as a complete daily snapshot.

CREATE TYPE "ReportRunKind" AS ENUM ('PREVIEW', 'DAILY_SNAPSHOT', 'MANUAL_DELIVERY', 'SCHEDULED_DELIVERY');

CREATE TYPE "ReportDataCompleteness" AS ENUM ('COMPLETE', 'PARTIAL', 'UNAVAILABLE');

ALTER TABLE "ReportRun"
  ADD COLUMN "kind" "ReportRunKind",
  ADD COLUMN "dataCompleteness" "ReportDataCompleteness",
  ADD COLUMN "accountScopeKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "ReportRun_workspaceId_kind_periodStart_idx"
ON "ReportRun"("workspaceId", "kind", "periodStart");
