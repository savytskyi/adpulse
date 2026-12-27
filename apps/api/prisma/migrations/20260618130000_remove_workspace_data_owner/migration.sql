DROP INDEX IF EXISTS "Workspace_dataOwnerUserId_idx";
DROP INDEX IF EXISTS "Workspace_dataOwnerUserId_key";
DROP INDEX IF EXISTS "Workspace_ownerUserId_dataOwnerUserId_key";

ALTER TABLE "Workspace" DROP CONSTRAINT IF EXISTS "Workspace_dataOwnerUserId_fkey";
ALTER TABLE "Workspace" DROP COLUMN IF EXISTS "dataOwnerUserId";
