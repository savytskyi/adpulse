-- AlterTable
ALTER TABLE "AudienceMembership" ADD COLUMN     "acquisitionSource" TEXT,
ADD COLUMN     "campaignId" TEXT,
ADD COLUMN     "clickId" TEXT,
ADD COLUMN     "sessionId" TEXT,
ADD COLUMN     "utmCampaign" TEXT,
ADD COLUMN     "utmContent" TEXT,
ADD COLUMN     "utmMedium" TEXT,
ADD COLUMN     "utmSource" TEXT,
ADD COLUMN     "utmTerm" TEXT;

-- AlterTable
ALTER TABLE "AdPulseAttributionTouch" ADD COLUMN     "personId" TEXT;

-- AlterTable
ALTER TABLE "AdPulseEvent" ADD COLUMN     "personId" TEXT;

-- CreateIndex
CREATE INDEX "AudienceMembership_projectId_campaignId_joinedAt_idx" ON "AudienceMembership"("projectId", "campaignId", "joinedAt");

-- CreateIndex
CREATE INDEX "AudienceMembership_projectId_acquisitionSource_joinedAt_idx" ON "AudienceMembership"("projectId", "acquisitionSource", "joinedAt");

-- CreateIndex
CREATE INDEX "AdPulseAttributionTouch_personId_occurredAt_idx" ON "AdPulseAttributionTouch"("personId", "occurredAt");

-- CreateIndex
CREATE INDEX "AdPulseEvent_personId_occurredAt_idx" ON "AdPulseEvent"("personId", "occurredAt");

-- AddForeignKey
ALTER TABLE "AdPulseAttributionTouch" ADD CONSTRAINT "AdPulseAttributionTouch_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPulseEvent" ADD CONSTRAINT "AdPulseEvent_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;
