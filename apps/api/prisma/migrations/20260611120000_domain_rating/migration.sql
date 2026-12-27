ALTER TABLE "Workspace" ADD COLUMN IF NOT EXISTS "domainRatingTarget" VARCHAR(255);

CREATE TABLE IF NOT EXISTS "AhrefsDomainRating" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "target" VARCHAR(255) NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "domainRating" DOUBLE PRECISION NOT NULL,
  "rawPayload" JSONB,
  "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AhrefsDomainRating_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AhrefsDomainRating_workspaceId_target_date_key" ON "AhrefsDomainRating"("workspaceId", "target", "date");
CREATE INDEX IF NOT EXISTS "AhrefsDomainRating_workspaceId_date_idx" ON "AhrefsDomainRating"("workspaceId", "date");

DO $$ BEGIN
  ALTER TABLE "AhrefsDomainRating" ADD CONSTRAINT "AhrefsDomainRating_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
