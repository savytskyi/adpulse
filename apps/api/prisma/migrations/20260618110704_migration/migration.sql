-- RenameIndex
-- This migration can run before the workspace-scope migration in a fresh shadow DB,
-- so keep it conditional when the index is not there yet.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class
    WHERE relkind = 'i'
      AND relname = 'DailyInsightSnapshot_workspaceId_scopeKey_periodStart_periodEnd'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE relkind = 'i'
      AND relname = 'DailyInsightSnapshot_workspaceId_scopeKey_periodStart_perio_key'
  ) THEN
    ALTER INDEX "DailyInsightSnapshot_workspaceId_scopeKey_periodStart_periodEnd"
      RENAME TO "DailyInsightSnapshot_workspaceId_scopeKey_periodStart_perio_key";
  END IF;
END $$;
