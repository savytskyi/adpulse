-- Additive only. Reading or deleting the campaign rows of one report run scanned the whole table before.
-- Writes to this table wait while the index is built.

CREATE INDEX "ReportCampaignRow_reportRunId_idx" ON "ReportCampaignRow"("reportRunId");
