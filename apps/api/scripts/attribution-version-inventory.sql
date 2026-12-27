-- Read-only comparison of attribution v1 and v2, and of saved runs that used v1.
-- Run on a restored copy after the recomputation there:
--   psql "$RESTORED_COPY_URL" -v ON_ERROR_STOP=1 -f scripts/attribution-version-inventory.sql
-- See docs/attribution-models.md. Nothing here writes.
BEGIN TRANSACTION READ ONLY;

-- 1. Coverage. "missing_v2" must be 0 for every model before v2 reports of the period are complete.
SELECT v1.workspace_id, v1.attribution_model, count(*) AS v1_results,
       count(*) FILTER (WHERE v2.id IS NULL) AS missing_v2,
       min(v1.conversion_time) FILTER (WHERE v2.id IS NULL)::date AS first_missing,
       max(v1.conversion_time) FILTER (WHERE v2.id IS NULL)::date AS last_missing
FROM attributed_conversions v1
LEFT JOIN attributed_conversions v2
  ON v2.conversion_event_id = v1.conversion_event_id AND v2.attribution_model = v1.attribution_model
 AND v2.attribution_model_version = 'v2'
WHERE v1.attribution_model_version = 'v1'
GROUP BY 1, 2
ORDER BY 1, 2;

-- 2. Conservation. Must return no rows: the credits of each v2 conversion add up to the conversion and to a share of 1.
SELECT c.workspace_id, c.id, c.attribution_model, c.revenue_amount, sum(k.revenue_amount) AS credited, sum(k.share) AS share
FROM attributed_conversions c
LEFT JOIN attributed_conversion_credits k ON k.attributed_conversion_id = c.id
WHERE c.attribution_model_version = 'v2'
GROUP BY c.id
HAVING sum(k.revenue_amount) IS DISTINCT FROM c.revenue_amount OR sum(k.share) IS DISTINCT FROM 1
ORDER BY 1, 2;

-- 3. How v2 moves native revenue between sources and campaigns, per month. Unchanged groups are left out.
WITH credited AS (
  SELECT c.workspace_id, c.attribution_model, c.attribution_model_version AS version, date_trunc('month', c.conversion_time)::date AS month,
         c.currency, coalesce(k.source, c.source) AS source, CASE WHEN k.id IS NULL THEN c.campaign_id ELSE k.campaign_id END AS campaign_id,
         coalesce(k.revenue_amount, c.revenue_amount) AS amount
  FROM attributed_conversions c
  LEFT JOIN attributed_conversion_credits k ON k.attributed_conversion_id = c.id
  WHERE c.attribution_model_version IN ('v1', 'v2')
)
SELECT workspace_id, attribution_model, month, currency, source, campaign_id,
       coalesce(sum(amount) FILTER (WHERE version = 'v1'), 0) AS v1_amount,
       coalesce(sum(amount) FILTER (WHERE version = 'v2'), 0) AS v2_amount
FROM credited
GROUP BY 1, 2, 3, 4, 5, 6
HAVING coalesce(sum(amount) FILTER (WHERE version = 'v1'), 0) <> coalesce(sum(amount) FILTER (WHERE version = 'v2'), 0)
ORDER BY 1, 2, 3, 4, 5, 6;

-- 4. Saved runs that show v1 figures. They stay as they are.
SELECT run."workspaceId", run.id AS report_run_id, run."periodStart"::date AS period_start, run."periodEnd"::date AS period_end,
       coalesce(run.summary -> 'attribution' ->> 'attributionModel', run.summary ->> 'attributionModel', 'last_click') AS model,
       run.summary ->> 'revenue' AS saved_attributed_revenue, run.summary -> 'attribution' ->> 'unassigned' AS saved_unassigned,
       run.message IS NOT NULL AS has_message
FROM "ReportRun" run
WHERE run.status IN ('SUCCESS', 'PARTIAL')
  AND run.summary -> 'attribution' ->> 'attributionModelVersion' IS NULL
  AND run.summary ->> 'revenue' IS NOT NULL
ORDER BY 1, 3, 2;

-- 5. Campaign IDs that belong to several accounts of one platform. Their v1 credit may have counted for each account.
SELECT "workspaceId", platform, "campaignId", array_agg(DISTINCT "accountId") AS accounts
FROM "ReportCampaignRow"
GROUP BY 1, 2, 3
HAVING count(DISTINCT "accountId") > 1
ORDER BY 1, 2, 3;

ROLLBACK;
