ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "stripeCustomerId" TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT "ownerUserId"
      FROM "Workspace"
      WHERE "stripeCustomerId" IS NOT NULL
      GROUP BY "ownerUserId"
      HAVING COUNT(DISTINCT "stripeCustomerId") > 1
    ) conflicts
  ) THEN
    RAISE EXCEPTION 'Unable to migrate Stripe customer identity: a user owns multiple distinct workspace Stripe customers';
  END IF;
END $$;

UPDATE "User" app_user
SET "stripeCustomerId" = workspace_customer."stripeCustomerId"
FROM (
  SELECT "ownerUserId", MIN("stripeCustomerId") AS "stripeCustomerId"
  FROM "Workspace"
  WHERE "stripeCustomerId" IS NOT NULL
  GROUP BY "ownerUserId"
) workspace_customer
WHERE app_user."id" = workspace_customer."ownerUserId"
  AND app_user."stripeCustomerId" IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT "stripePaymentMethodId"
      FROM "PaymentMethod"
      WHERE "stripePaymentMethodId" IS NOT NULL
      GROUP BY "stripePaymentMethodId"
      HAVING COUNT(DISTINCT "userId") > 1
    ) conflicts
  ) THEN
    RAISE EXCEPTION 'Unable to migrate payment methods: a Stripe payment method is linked to multiple users';
  END IF;
END $$;

WITH ranked_payment_methods AS (
  SELECT
    "id",
    FIRST_VALUE("id") OVER (
      PARTITION BY "stripePaymentMethodId"
      ORDER BY "isDefault" DESC, "updatedAt" DESC, "createdAt" DESC, "id" ASC
    ) AS keep_id,
    ROW_NUMBER() OVER (
      PARTITION BY "stripePaymentMethodId"
      ORDER BY "isDefault" DESC, "updatedAt" DESC, "createdAt" DESC, "id" ASC
    ) AS row_number
  FROM "PaymentMethod"
  WHERE "stripePaymentMethodId" IS NOT NULL
)
UPDATE "Transaction" tx
SET "paymentMethodId" = ranked_payment_methods.keep_id
FROM ranked_payment_methods
WHERE tx."paymentMethodId" = ranked_payment_methods."id"
  AND ranked_payment_methods.row_number > 1;

WITH ranked_payment_methods AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "stripePaymentMethodId"
      ORDER BY "isDefault" DESC, "updatedAt" DESC, "createdAt" DESC, "id" ASC
    ) AS row_number
  FROM "PaymentMethod"
  WHERE "stripePaymentMethodId" IS NOT NULL
)
DELETE FROM "PaymentMethod" payment_method
USING ranked_payment_methods
WHERE payment_method."id" = ranked_payment_methods."id"
  AND ranked_payment_methods.row_number > 1;

DROP INDEX IF EXISTS "Workspace_stripeCustomerId_key";
DROP INDEX IF EXISTS "PaymentMethod_workspaceId_stripePaymentMethodId_key";
DROP INDEX IF EXISTS "PaymentMethod_workspaceId_idx";

ALTER TABLE "PaymentMethod" DROP CONSTRAINT IF EXISTS "PaymentMethod_workspaceId_fkey";
ALTER TABLE "PaymentMethod" DROP COLUMN IF EXISTS "workspaceId";
ALTER TABLE "Workspace" DROP COLUMN IF EXISTS "stripeCustomerId";

CREATE UNIQUE INDEX IF NOT EXISTS "User_stripeCustomerId_key" ON "User"("stripeCustomerId");
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentMethod_stripePaymentMethodId_key" ON "PaymentMethod"("stripePaymentMethodId");
CREATE INDEX IF NOT EXISTS "PaymentMethod_userId_idx" ON "PaymentMethod"("userId");
