-- CreateTable
CREATE TABLE "ReportBrand" (
    "ownerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "contactEmail" TEXT,
    "contactDetails" TEXT,
    "logo" BYTEA,
    "logoType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportBrand_pkey" PRIMARY KEY ("ownerUserId")
);

-- CreateTable
CREATE TABLE "ClientReportProfile" (
    "workspaceId" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "linkDays" INTEGER NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "cadence" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "monthDay" INTEGER NOT NULL,
    "deliveryTime" TEXT NOT NULL,
    "lastSlot" TEXT,
    "lastError" TEXT,
    "retryAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientReportProfile_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "ClientReport" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reportRunId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "slot" TEXT,
    "document" JSONB NOT NULL,
    "pdf" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientReportShare" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientReportId" TEXT NOT NULL,
    "recipient" TEXT,
    "tokenHash" TEXT,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "status" "ScheduledReportDeliveryStatus",
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attemptedAt" TIMESTAMP(3),
    "retryAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientReportShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientReportProfile_isEnabled_idx" ON "ClientReportProfile"("isEnabled");

-- CreateIndex
CREATE INDEX "ClientReport_workspaceId_createdAt_idx" ON "ClientReport"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClientReport_workspaceId_slot_key" ON "ClientReport"("workspaceId", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "ClientReport_reportRunId_version_key" ON "ClientReport"("reportRunId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ClientReportShare_tokenHash_key" ON "ClientReportShare"("tokenHash");

-- CreateIndex
CREATE INDEX "ClientReportShare_workspaceId_idx" ON "ClientReportShare"("workspaceId");

-- CreateIndex
CREATE INDEX "ClientReportShare_status_retryAt_idx" ON "ClientReportShare"("status", "retryAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClientReportShare_clientReportId_recipient_key" ON "ClientReportShare"("clientReportId", "recipient");

-- AddForeignKey
ALTER TABLE "ReportBrand" ADD CONSTRAINT "ReportBrand_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReportProfile" ADD CONSTRAINT "ClientReportProfile_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReport" ADD CONSTRAINT "ClientReport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReport" ADD CONSTRAINT "ClientReport_reportRunId_fkey" FOREIGN KEY ("reportRunId") REFERENCES "ReportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReportShare" ADD CONSTRAINT "ClientReportShare_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReportShare" ADD CONSTRAINT "ClientReportShare_clientReportId_fkey" FOREIGN KEY ("clientReportId") REFERENCES "ClientReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

