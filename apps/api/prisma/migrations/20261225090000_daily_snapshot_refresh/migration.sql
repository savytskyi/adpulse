-- Additive only. Existing runs keep NULL, which means "not recorded". A complete daily snapshot without these values
-- is read once more, and its figures stay as they are. Only daily snapshots ever use these columns.

ALTER TABLE "ReportRun"
  ADD COLUMN "figuresRevision" TEXT,
  ADD COLUMN "inputRevision" TEXT,
  ADD COLUMN "sourceCheckedAt" TIMESTAMP(3),
  ADD COLUMN "refreshFailedAt" TIMESTAMP(3),
  ADD COLUMN "usesProvisionalRates" BOOLEAN;
