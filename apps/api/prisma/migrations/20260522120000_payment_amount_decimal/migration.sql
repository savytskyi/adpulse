ALTER TABLE "PaymentRecord"
ALTER COLUMN "amount" TYPE DECIMAL(18, 6)
USING ROUND("amount"::numeric, 6);

ALTER TABLE "PaymentRefund"
ALTER COLUMN "amount" TYPE DECIMAL(18, 6)
USING ROUND("amount"::numeric, 6);
