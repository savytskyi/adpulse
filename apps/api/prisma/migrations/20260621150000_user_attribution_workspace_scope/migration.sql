ALTER TABLE "UserAttribution" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;

UPDATE "UserAttribution" ua
SET "workspaceId" = workspace_owner."workspaceId"
FROM (
  SELECT "ownerUserId", MIN("id") AS "workspaceId"
  FROM "Workspace"
  GROUP BY "ownerUserId"
) workspace_owner
WHERE ua."workspaceId" IS NULL
  AND workspace_owner."ownerUserId" = ua."userId";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "UserAttribution" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'Unable to backfill UserAttribution.workspaceId';
  END IF;
END $$;

ALTER TABLE "UserAttribution" ALTER COLUMN "workspaceId" SET NOT NULL;

DROP INDEX IF EXISTS "UserAttribution_userId_key";

CREATE UNIQUE INDEX IF NOT EXISTS "UserAttribution_workspaceId_userId_key"
ON "UserAttribution"("workspaceId", "userId");

CREATE INDEX IF NOT EXISTS "UserAttribution_userId_idx" ON "UserAttribution"("userId");
CREATE INDEX IF NOT EXISTS "UserAttribution_workspaceId_firstSeenAt_idx" ON "UserAttribution"("workspaceId", "firstSeenAt");

ALTER TABLE "UserAttribution" DROP CONSTRAINT IF EXISTS "UserAttribution_workspaceId_fkey";
ALTER TABLE "UserAttribution"
ADD CONSTRAINT "UserAttribution_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
