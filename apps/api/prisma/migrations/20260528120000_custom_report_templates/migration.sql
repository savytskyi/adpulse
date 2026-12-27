ALTER TABLE "ReportConfig"
  ADD COLUMN "reportContentMode" TEXT NOT NULL DEFAULT 'standard',
  ADD COLUMN "customReportTemplate" TEXT;
