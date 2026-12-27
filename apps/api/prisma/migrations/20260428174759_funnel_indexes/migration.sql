-- CreateIndex
CREATE INDEX "ReportMetricRow_reportRunId_platform_idx" ON "ReportMetricRow"("reportRunId", "platform");

-- CreateIndex
CREATE INDEX "ReportMetricRow_reportRunId_entityType_idx" ON "ReportMetricRow"("reportRunId", "entityType");

-- CreateIndex
CREATE INDEX "ReportMetricRow_platform_entityType_idx" ON "ReportMetricRow"("platform", "entityType");

-- CreateIndex
CREATE INDEX "ReportRun_userId_periodStart_periodEnd_idx" ON "ReportRun"("userId", "periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "ReportRun_userId_status_periodStart_idx" ON "ReportRun"("userId", "status", "periodStart");
