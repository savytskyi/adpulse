-- CreateTable
CREATE TABLE "AdPulseSchedulerLock" (
    "name" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acquiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdPulseSchedulerLock_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "AdPulseSchedulerLock_expiresAt_idx" ON "AdPulseSchedulerLock"("expiresAt");
