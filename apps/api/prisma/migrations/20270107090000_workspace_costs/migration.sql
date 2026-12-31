-- CreateTable
CREATE TABLE "WorkspaceCost" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT '',
    "productId" TEXT NOT NULL DEFAULT '',
    "startsOn" DATE NOT NULL,
    "percent" DECIMAL(9,6),
    "amount" DECIMAL(21,9),
    "currency" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceCost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceCostSettings" (
    "workspaceId" TEXT NOT NULL,
    "isSharedWithGuests" BOOLEAN NOT NULL DEFAULT false,
    "isInClientReports" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceCostSettings_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceCost_scope_key" ON "WorkspaceCost"("workspaceId", "kind", "provider", "productId", "startsOn");

-- AddForeignKey
ALTER TABLE "WorkspaceCost" ADD CONSTRAINT "WorkspaceCost_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceCostSettings" ADD CONSTRAINT "WorkspaceCostSettings_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A negative or empty cost would change results without a trace.
ALTER TABLE "WorkspaceCost" ADD CONSTRAINT "WorkspaceCost_value_check" CHECK (
  ("percent" IS NOT NULL OR "amount" IS NOT NULL)
  AND ("percent" IS NULL OR "percent" BETWEEN 0 AND 100)
  AND ("amount" IS NULL OR "amount" >= 0)
  AND (("amount" IS NULL) = ("currency" IS NULL))
);
