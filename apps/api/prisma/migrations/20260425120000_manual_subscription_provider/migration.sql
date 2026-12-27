ALTER TYPE "SubscriptionProvider" ADD VALUE IF NOT EXISTS 'MANUAL';
COMMIT;
UPDATE "Subscription"
SET "provider" = 'MANUAL'
WHERE "provider" = 'STRIPE'
  AND "stripeSubscriptionId" IS NULL;
