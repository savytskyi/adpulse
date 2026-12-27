ALTER TABLE "PaymentMethod" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "Transaction" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;

UPDATE "PaymentMethod" pm
SET "workspaceId" = workspace_owner."workspaceId"
FROM (
  SELECT "ownerUserId", MIN("id") AS "workspaceId"
  FROM "Workspace"
  GROUP BY "ownerUserId"
) workspace_owner
WHERE pm."workspaceId" IS NULL
  AND workspace_owner."ownerUserId" = pm."userId";

UPDATE "Transaction" tx
SET "workspaceId" = s."workspaceId"
FROM "Subscription" s
WHERE tx."workspaceId" IS NULL
  AND tx."subscriptionId" = s."id";

UPDATE "Transaction" tx
SET "workspaceId" = workspace_owner."workspaceId"
FROM (
  SELECT "ownerUserId", MIN("id") AS "workspaceId"
  FROM "Workspace"
  GROUP BY "ownerUserId"
) workspace_owner
WHERE tx."workspaceId" IS NULL
  AND workspace_owner."ownerUserId" = tx."userId";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PaymentMethod" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'Unable to backfill PaymentMethod.workspaceId';
  END IF;

  IF EXISTS (SELECT 1 FROM "Transaction" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'Unable to backfill Transaction.workspaceId';
  END IF;
END $$;

ALTER TABLE "PaymentMethod" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "Transaction" ALTER COLUMN "workspaceId" SET NOT NULL;

DROP INDEX IF EXISTS "PaymentMethod_stripePaymentMethodId_key";

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentMethod_workspaceId_stripePaymentMethodId_key"
ON "PaymentMethod"("workspaceId", "stripePaymentMethodId");

CREATE INDEX IF NOT EXISTS "PaymentMethod_workspaceId_idx" ON "PaymentMethod"("workspaceId");
CREATE INDEX IF NOT EXISTS "Transaction_workspaceId_idx" ON "Transaction"("workspaceId");

ALTER TABLE "PaymentMethod" DROP CONSTRAINT IF EXISTS "PaymentMethod_workspaceId_fkey";
ALTER TABLE "PaymentMethod"
ADD CONSTRAINT "PaymentMethod_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Transaction" DROP CONSTRAINT IF EXISTS "Transaction_workspaceId_fkey";
ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
