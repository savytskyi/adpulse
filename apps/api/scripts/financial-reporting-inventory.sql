-- Read-only inventory of saved outputs that earlier financial definitions may have affected.
-- Run on a restored copy: psql "$RESTORED_COPY_URL" -v ON_ERROR_STOP=1 -f apps/api/scripts/financial-reporting-inventory.sql
-- See docs/financial-reporting-contract.md. Nothing here writes.
BEGIN TRANSACTION READ ONLY;

-- 1. Money movements in another currency whose own date has no stored rate. Before the fix these could be
--    converted with an older rate that happened to be cached. "last_rate_date" is the rate they would have used.
WITH movements AS (
  SELECT "workspaceId", currency, "occurredAt"::date AS day, 'payment' AS kind, amount FROM "PaymentRecord"
  UNION ALL
  SELECT "workspaceId", currency, "occurredAt"::date, 'refund', amount FROM "PaymentRefund" WHERE state = 'SETTLED'
  UNION ALL
  SELECT workspace_id, currency, conversion_time::date, 'attributed_purchase', revenue_amount
  FROM attributed_conversions WHERE attribution_model = 'last_click' AND attribution_model_version = 'v1'
)
SELECT m."workspaceId", m.kind, m.day, m.currency, u."preferredCurrency" AS report_currency,
       count(*) AS movements, sum(m.amount) AS native_amount,
       (SELECT max(r."rateDate")::date FROM "FxRate" r
        WHERE r."baseCurrency" = m.currency AND r."quoteCurrency" = u."preferredCurrency"
          AND r."rateDate"::date < m.day AND r."rateDate"::date >= m.day - 7) AS last_rate_date
FROM movements m
JOIN "Workspace" w ON w.id = m."workspaceId"
JOIN "User" u ON u.id = w."ownerUserId"
WHERE m.currency <> u."preferredCurrency"
  AND NOT EXISTS (
    SELECT 1 FROM "FxRate" r
    WHERE r."baseCurrency" = m.currency AND r."quoteCurrency" = u."preferredCurrency" AND r."rateDate"::date = m.day)
  AND NOT EXISTS (
    SELECT 1 FROM "FxNonPublicationDate" n
    WHERE n."baseCurrency" = m.currency AND n."quoteCurrency" = u."preferredCurrency" AND n."rateDate"::date = m.day)
GROUP BY 1, 2, 3, 4, 5
ORDER BY 1, 3, 2, 4;

-- 2. Saved runs from before the contract that contain foreign-currency movements. Their totals and messages may
--    have used an older rate. Compare each with a fresh read before you decide to regenerate it.
SELECT run."workspaceId", run.id AS report_run_id, run."periodStart"::date AS period_start, run."periodEnd"::date AS period_end,
       run."createdAt", run.summary ->> 'revenue' AS saved_attributed_revenue, run.summary ->> 'roas' AS saved_roas
FROM "ReportRun" run
JOIN "User" u ON u.id = run."userId"
WHERE run.status IN ('SUCCESS', 'PARTIAL')
  AND NOT run.summary ? 'attribution'
  AND EXISTS (
    SELECT 1 FROM "PaymentRecord" p
    WHERE p."workspaceId" = run."workspaceId" AND p.currency <> u."preferredCurrency"
      AND p."occurredAt" >= run."periodStart" - interval '1 day' AND p."occurredAt" < run."periodEnd" + interval '2 days')
ORDER BY 1, 3, 5;

-- 3. Saved lower-level rows that disagree with their campaign. The old backfill stored the ad platform's
--    conversion value in these rows as revenue.
SELECT c."workspaceId", c."reportRunId", c.platform, c."accountId", c."campaignId",
       c.revenue AS campaign_revenue, round(sum(m.revenue)::numeric, 2) AS lower_level_revenue
FROM "ReportCampaignRow" c
JOIN "ReportMetricRow" m
  ON m."reportRunId" = c."reportRunId" AND m.platform = c.platform
 AND m."accountId" = c."accountId" AND m."campaignId" = c."campaignId"
GROUP BY c.id, m."entityLevel"
HAVING abs(coalesce(sum(m.revenue), 0) - coalesce(c.revenue, 0)) > 0.01
ORDER BY 1, 2, 3, 5;

ROLLBACK;
