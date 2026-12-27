ALTER TABLE "PaymentRefund" ADD COLUMN "state" TEXT NOT NULL DEFAULT 'SETTLED',
ADD COLUMN "stateObservedAt" TIMESTAMP(3);

UPDATE "PaymentRefund"
SET "state" = CASE COALESCE("metadata"->>'status', "rawPayload"->>'status')
  WHEN 'succeeded' THEN 'SETTLED'
  WHEN 'pending' THEN 'PENDING'
  WHEN 'requires_action' THEN 'PENDING'
  WHEN 'failed' THEN 'FAILED'
  WHEN 'canceled' THEN 'CANCELED'
  ELSE 'UNKNOWN'
END
WHERE "provider" = 'stripe';

UPDATE "PaymentRefund"
SET "state" = CASE lower(COALESCE("metadata"->>'status', "rawPayload"->>'status'))
  WHEN 'approved' THEN 'SETTLED'
  WHEN 'pending_approval' THEN 'PENDING'
  WHEN 'rejected' THEN 'FAILED'
  WHEN 'canceled' THEN 'CANCELED'
  WHEN 'cancelled' THEN 'CANCELED'
  ELSE 'UNKNOWN'
END
WHERE "provider" = 'paddle';

UPDATE "PaymentRefund" SET "state" = 'PENDING'
WHERE "provider" = 'wayforpay' AND lower(COALESCE("metadata"->>'transactionStatus', "reason")) = 'refundinprocessing';

ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_state_check"
CHECK ("state" IN ('SETTLED', 'PENDING', 'FAILED', 'CANCELED', 'UNKNOWN'));
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_amount_currency_check"
CHECK ("amount" >= 0 AND "currency" ~ '^[A-Z]{3}$') NOT VALID;
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_amount_currency_check"
CHECK ("amount" >= 0 AND "currency" ~ '^[A-Z]{3}$') NOT VALID;

ALTER TABLE "PaymentRecord" ALTER COLUMN "amount" TYPE DECIMAL(21,9);
ALTER TABLE "PaymentRefund" ALTER COLUMN "amount" TYPE DECIMAL(21,9);
ALTER TABLE "AdPulseDailyPaymentMetric"
  ALTER COLUMN "grossRevenue" TYPE DECIMAL(21,9),
  ALTER COLUMN "netRevenue" TYPE DECIMAL(21,9),
  ALTER COLUMN "refunds" TYPE DECIMAL(21,9),
  ALTER COLUMN "fees" TYPE DECIMAL(21,9),
  ALTER COLUMN "chargebacks" TYPE DECIMAL(21,9);

ALTER TABLE "AdPulsePurchase" ALTER COLUMN "amount" TYPE DECIMAL(21,9);
ALTER TABLE "AdPulsePurchaseAttributionCredit" ALTER COLUMN "revenueCredit" TYPE DECIMAL(21,9);


-- Legacy imports with explicit evidence of no movement never enter cash net.
UPDATE "PaymentRefund" SET "state" = 'CANCELED'
WHERE "provider" = 'wayforpay' AND lower("reason") IN ('voided', 'refunded/voided');
UPDATE "PaymentRefund" SET "state" = 'UNKNOWN'
WHERE "provider" = 'shopify' AND "metadata"->'transactionIds' = '[]'::jsonb;
UPDATE "PaymentRefund" SET "state" = 'CANCELED'
WHERE "provider" = 'apple_iap'
  AND ("rawPayload"->>'revocationType' IN ('FAMILY_REVOKE', 'ASSIGNMENT_REVOKE')
    OR "rawPayload"->>'inAppOwnershipType' = 'FAMILY_SHARED');
ALTER TABLE "PaymentRefund" ALTER COLUMN "state" SET DEFAULT 'UNKNOWN';
CREATE INDEX "PaymentRecord_workspaceId_updatedAt_idx" ON "PaymentRecord" ("workspaceId", "updatedAt");
CREATE INDEX "PaymentRefund_workspaceId_updatedAt_idx" ON "PaymentRefund" ("workspaceId", "updatedAt");
