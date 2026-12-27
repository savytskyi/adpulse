BEGIN;

ALTER TABLE "ReportRun" ADD COLUMN "snapshotAdFxKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "PaymentCoverageWindow" (
    "paymentIntegrationId" TEXT NOT NULL REFERENCES "PaymentIntegration"("id") ON DELETE CASCADE,
    "generation" INTEGER NOT NULL,
    "coveredFrom" TIMESTAMP(3) NOT NULL,
    "coveredUntil" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payment_coverage_window_pkey" PRIMARY KEY ("paymentIntegrationId", "generation", "coveredFrom", "coveredUntil"),
    CONSTRAINT "payment_coverage_window_order_check" CHECK ("coveredFrom" < "coveredUntil")
);

ALTER TABLE attributed_conversions ALTER COLUMN revenue_amount TYPE DECIMAL(21, 9);
ALTER TABLE attributed_conversion_credits ALTER COLUMN revenue_amount TYPE DECIMAL(21, 9);

-- A linked purchase in the same currency is the source for this mutable projection.
-- Only change headers whose old value matches the six-place projection of that purchase.
WITH sources AS MATERIALIZED (
    SELECT conversion.id, conversion.attribution_model, purchase.amount AS revenue_amount
    FROM attributed_conversions AS conversion
    JOIN "AdPulseEvent" AS event ON event.id = conversion.conversion_event_id
    JOIN "AdPulsePurchase" AS purchase ON purchase.id = event."purchaseId"
    WHERE conversion.workspace_id = event."workspaceId"
      AND conversion.workspace_id = purchase."workspaceId"
      AND conversion.currency = purchase.currency
      AND conversion.revenue_amount = round(purchase.amount, 6)
), repaired AS (
    UPDATE attributed_conversions AS conversion
    SET revenue_amount = sources.revenue_amount
    FROM sources
    WHERE conversion.id = sources.id AND conversion.revenue_amount <> sources.revenue_amount
), weights AS (
    SELECT credit.id, credit.position, sources.id AS conversion_id, sources.revenue_amount,
           CASE WHEN sources.attribution_model = 'linear' THEN 1 ELSE credit.share END AS share
    FROM sources JOIN attributed_conversion_credits AS credit ON credit.attributed_conversion_id = sources.id
), totals AS (
    SELECT id, revenue_amount,
           sum(share) OVER (PARTITION BY conversion_id) AS total_weight,
           sum(share) OVER (PARTITION BY conversion_id ORDER BY position) AS running_weight,
           share
    FROM weights
), parts AS (
    SELECT id, round(revenue_amount * running_weight / total_weight, 9)
             - round(revenue_amount * (running_weight - share) / total_weight, 9) AS amount
    FROM totals
    WHERE total_weight > 0
)
UPDATE attributed_conversion_credits AS credit
SET revenue_amount = parts.amount
FROM parts WHERE credit.id = parts.id AND credit.revenue_amount <> parts.amount;

COMMIT;
