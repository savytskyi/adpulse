-- CreateTable
CREATE TABLE "SpendBudget" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "platform" "AdPlatform",
    "adAccountId" TEXT,
    "campaignId" TEXT,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(18,6) NOT NULL,
    "pastAmounts" JSONB NOT NULL DEFAULT '[]',
    "timezone" TEXT NOT NULL,
    "recurrence" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "usedPercents" INTEGER[],
    "overPercent" INTEGER,
    "underPercent" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpendBudget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SpendBudget_workspaceId_idx" ON "SpendBudget"("workspaceId");

-- AddForeignKey
ALTER TABLE "SpendBudget" ADD CONSTRAINT "SpendBudget_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

