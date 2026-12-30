CREATE TABLE "ProviderSyncCompletion" (
  "workspaceId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "completedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProviderSyncCompletion_pkey" PRIMARY KEY ("workspaceId", "provider"),
  CONSTRAINT "ProviderSyncCompletion_workspaceId_fkey" FOREIGN KEY ("workspaceId")
    REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "OwnerTrial" (
  "ownerUserId" TEXT NOT NULL,
  "setupStartedAt" TIMESTAMP(3) NOT NULL,
  "setupEndsAt" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "graceEndsAt" TIMESTAMP(3),
  "startedProvider" TEXT,
  "startedWorkspaceId" TEXT,
  "workspaceLimit" INTEGER NOT NULL,
  "remindersSent" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OwnerTrial_pkey" PRIMARY KEY ("ownerUserId"),
  CONSTRAINT "OwnerTrial_ownerUserId_fkey" FOREIGN KEY ("ownerUserId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OwnerTrial_clock_check" CHECK (
    ("startedAt" IS NULL AND "endsAt" IS NULL AND "graceEndsAt" IS NULL)
    OR ("startedAt" IS NOT NULL AND "endsAt" IS NOT NULL AND "graceEndsAt" IS NOT NULL
      AND "startedAt" < "endsAt" AND "endsAt" <= "graceEndsAt")
  )
);
CREATE INDEX "OwnerTrial_endsAt_idx" ON "OwnerTrial"("endsAt");
