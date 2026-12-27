ALTER TABLE "AdPulseIdentityProfile" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "AdPulseExternalIdentity" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;

DROP INDEX IF EXISTS "AdPulseIdentityProfile_userId_key";
DROP INDEX IF EXISTS "AdPulseExternalIdentity_type_value_key";

CREATE TEMP TABLE "_AdPulseProfileWorkspaceSource" ON COMMIT DROP AS
SELECT "profileId", "workspaceId", MIN("firstSeenAt") AS "firstSeenAt"
FROM (
  SELECT "profileId", "workspaceId", MIN("createdAt") AS "firstSeenAt"
  FROM "AdPulseAttributionTouch"
  WHERE "profileId" IS NOT NULL
  GROUP BY "profileId", "workspaceId"

  UNION ALL

  SELECT "profileId", "workspaceId", MIN("createdAt") AS "firstSeenAt"
  FROM "AdPulseEvent"
  WHERE "profileId" IS NOT NULL
  GROUP BY "profileId", "workspaceId"

  UNION ALL

  SELECT "profileId", "workspaceId", MIN("createdAt") AS "firstSeenAt"
  FROM "AdPulsePurchase"
  WHERE "profileId" IS NOT NULL
  GROUP BY "profileId", "workspaceId"

  UNION ALL

  SELECT "user_id" AS "profileId", "workspace_id" AS "workspaceId", MIN("created_at") AS "firstSeenAt"
  FROM "attributed_conversions"
  WHERE "user_id" IS NOT NULL
  GROUP BY "user_id", "workspace_id"
) sources
GROUP BY "profileId", "workspaceId";

INSERT INTO "_AdPulseProfileWorkspaceSource" ("profileId", "workspaceId", "firstSeenAt")
SELECT profile."id", default_workspace."id", profile."createdAt"
FROM "AdPulseIdentityProfile" profile
JOIN LATERAL (
  SELECT workspace."id"
  FROM "Workspace" workspace
  WHERE workspace."ownerUserId" = profile."userId"
  ORDER BY workspace."createdAt" ASC, workspace."id" ASC
  LIMIT 1
) default_workspace ON true
WHERE profile."userId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "_AdPulseProfileWorkspaceSource" source
    WHERE source."profileId" = profile."id"
  );

DELETE FROM "AdPulseExternalIdentity" identity
WHERE NOT EXISTS (
  SELECT 1
  FROM "_AdPulseProfileWorkspaceSource" source
  WHERE source."profileId" = identity."profileId"
);

DELETE FROM "AdPulseIdentityProfile" profile
WHERE NOT EXISTS (
  SELECT 1
  FROM "_AdPulseProfileWorkspaceSource" source
  WHERE source."profileId" = profile."id"
);

CREATE TEMP TABLE "_AdPulseProfilePrimaryWorkspace" ON COMMIT DROP AS
SELECT DISTINCT ON ("profileId") "profileId", "workspaceId"
FROM "_AdPulseProfileWorkspaceSource"
ORDER BY "profileId", "firstSeenAt" ASC, "workspaceId" ASC;

UPDATE "AdPulseIdentityProfile" profile
SET "workspaceId" = primary_workspace."workspaceId"
FROM "_AdPulseProfilePrimaryWorkspace" primary_workspace
WHERE profile."id" = primary_workspace."profileId";

CREATE TEMP TABLE "_AdPulseProfileWorkspaceClone" ON COMMIT DROP AS
SELECT
  source."profileId" AS "originalProfileId",
  source."workspaceId",
  gen_random_uuid()::text AS "profileId"
FROM "_AdPulseProfileWorkspaceSource" source
INNER JOIN "_AdPulseProfilePrimaryWorkspace" primary_workspace
  ON primary_workspace."profileId" = source."profileId"
WHERE source."workspaceId" <> primary_workspace."workspaceId";

INSERT INTO "AdPulseIdentityProfile" ("id", "workspaceId", "userId", "createdAt", "updatedAt")
SELECT clone."profileId", clone."workspaceId", profile."userId", profile."createdAt", profile."updatedAt"
FROM "_AdPulseProfileWorkspaceClone" clone
INNER JOIN "AdPulseIdentityProfile" profile ON profile."id" = clone."originalProfileId";

UPDATE "AdPulseAttributionTouch" touch
SET "profileId" = clone."profileId"
FROM "_AdPulseProfileWorkspaceClone" clone
WHERE touch."profileId" = clone."originalProfileId"
  AND touch."workspaceId" = clone."workspaceId";

UPDATE "AdPulseEvent" event
SET "profileId" = clone."profileId"
FROM "_AdPulseProfileWorkspaceClone" clone
WHERE event."profileId" = clone."originalProfileId"
  AND event."workspaceId" = clone."workspaceId";

UPDATE "AdPulsePurchase" purchase
SET "profileId" = clone."profileId"
FROM "_AdPulseProfileWorkspaceClone" clone
WHERE purchase."profileId" = clone."originalProfileId"
  AND purchase."workspaceId" = clone."workspaceId";

UPDATE "attributed_conversions" conversion
SET "user_id" = clone."profileId"
FROM "_AdPulseProfileWorkspaceClone" clone
WHERE conversion."user_id" = clone."originalProfileId"
  AND conversion."workspace_id" = clone."workspaceId";

UPDATE "AdPulsePurchaseJourneyStep" step
SET "profileId" = clone."profileId"
FROM "AdPulsePurchase" purchase, "_AdPulseProfileWorkspaceClone" clone
WHERE step."purchaseId" = purchase."id"
  AND step."profileId" = clone."originalProfileId"
  AND purchase."workspaceId" = clone."workspaceId";

UPDATE "AdPulseExternalIdentity" identity
SET "workspaceId" = profile."workspaceId"
FROM "AdPulseIdentityProfile" profile
WHERE identity."profileId" = profile."id"
  AND identity."workspaceId" IS NULL;

INSERT INTO "AdPulseExternalIdentity" (
  "id",
  "profileId",
  "workspaceId",
  "type",
  "value",
  "metadata",
  "firstSeenAt",
  "lastSeenAt",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  clone."profileId",
  clone."workspaceId",
  identity."type",
  identity."value",
  identity."metadata",
  identity."firstSeenAt",
  identity."lastSeenAt",
  identity."createdAt",
  identity."updatedAt"
FROM "AdPulseExternalIdentity" identity
INNER JOIN "_AdPulseProfileWorkspaceClone" clone ON clone."originalProfileId" = identity."profileId";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "AdPulseIdentityProfile" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'AdPulseIdentityProfile rows without workspaceId remain after backfill';
  END IF;

  IF EXISTS (SELECT 1 FROM "AdPulseExternalIdentity" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'AdPulseExternalIdentity rows without workspaceId remain after backfill';
  END IF;
END $$;

ALTER TABLE "AdPulseIdentityProfile" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "AdPulseExternalIdentity" ALTER COLUMN "workspaceId" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "AdPulseIdentityProfile_workspaceId_userId_key"
ON "AdPulseIdentityProfile"("workspaceId", "userId");

CREATE INDEX IF NOT EXISTS "AdPulseIdentityProfile_workspaceId_idx"
ON "AdPulseIdentityProfile"("workspaceId");

CREATE UNIQUE INDEX IF NOT EXISTS "AdPulseExternalIdentity_workspaceId_type_value_key"
ON "AdPulseExternalIdentity"("workspaceId", "type", "value");

CREATE INDEX IF NOT EXISTS "AdPulseExternalIdentity_workspaceId_type_idx"
ON "AdPulseExternalIdentity"("workspaceId", "type");

ALTER TABLE "AdPulseIdentityProfile" ADD CONSTRAINT "AdPulseIdentityProfile_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AdPulseExternalIdentity" ADD CONSTRAINT "AdPulseExternalIdentity_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
