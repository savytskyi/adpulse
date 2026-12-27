-- Normalize the manually-created index name to Prisma's expected truncated name.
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
