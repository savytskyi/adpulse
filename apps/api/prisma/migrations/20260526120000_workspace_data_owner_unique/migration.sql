DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Workspace"
    GROUP BY "dataOwnerUserId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate workspace data owners must be resolved before applying workspace data owner constraints';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "Workspace_dataOwnerUserId_key"
ON "Workspace"("dataOwnerUserId");
