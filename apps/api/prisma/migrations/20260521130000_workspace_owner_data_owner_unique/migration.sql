CREATE UNIQUE INDEX IF NOT EXISTS "Workspace_ownerUserId_dataOwnerUserId_key"
ON "Workspace"("ownerUserId", "dataOwnerUserId");
