-- Additive only. One row per collection stage and scheduled day. A row records whether the day's data is
-- complete, which is a separate fact from whether a run finished. The first run after this migration has no
-- row and therefore collects the current day once, as a restart did before.

CREATE TYPE "AdPulseCollectionStatus" AS ENUM ('RUNNING', 'INCOMPLETE', 'COMPLETE');

CREATE TABLE "AdPulseCollectionState" (
  "stage" TEXT NOT NULL,
  "scheduledFor" DATE NOT NULL,
  "status" "AdPulseCollectionStatus" NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "completeCount" INTEGER NOT NULL DEFAULT 0,
  "pendingTargetIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "lastErrorCode" TEXT,
  "nextAttemptAt" TIMESTAMP(3),
  "startedAt" TIMESTAMP(3) NOT NULL,
  "finishedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),

  CONSTRAINT "AdPulseCollectionState_pkey" PRIMARY KEY ("stage", "scheduledFor")
);
