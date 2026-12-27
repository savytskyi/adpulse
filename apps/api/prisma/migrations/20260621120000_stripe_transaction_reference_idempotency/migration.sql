WITH ranked_transactions AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "subscriptionId", "stripePaymentIntentId"
      ORDER BY "updatedAt" DESC, "createdAt" DESC, "id" DESC
    ) AS row_number
  FROM "Transaction"
  WHERE "subscriptionId" IS NOT NULL
    AND "stripePaymentIntentId" IS NOT NULL
), duplicate_transactions AS (
  SELECT "id"
  FROM ranked_transactions
  WHERE row_number > 1
)
DELETE FROM "Transaction"
WHERE "id" IN (SELECT "id" FROM duplicate_transactions);

CREATE UNIQUE INDEX IF NOT EXISTS "Transaction_subscription_stripePaymentIntent_key"
ON "Transaction"("subscriptionId", "stripePaymentIntentId")
WHERE "subscriptionId" IS NOT NULL AND "stripePaymentIntentId" IS NOT NULL;
