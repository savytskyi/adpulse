-- Expected figures for the browser test, read from the seeded rows without the reporting code.
-- The range matches the "Last 30 days" preset, which ends yesterday. All demo amounts are in USD.
WITH scope AS (
  SELECT w.id AS workspace_id, w.name AS workspace_name,
         (timezone('UTC', now())::date - 30) AS start_date, (timezone('UTC', now())::date - 1) AS end_date
  FROM "Workspace" w JOIN "User" u ON u.id = w."ownerUserId"
  WHERE u.email = 'demo-owner@example.com'
), payments AS (
  SELECT coalesce(sum(p.amount), 0) AS gross, count(*) AS payment_count FROM "PaymentRecord" p, scope
  WHERE p."workspaceId" = scope.workspace_id AND p."occurredAt" >= start_date AND p."occurredAt" < end_date + 1
), refunds AS (
  SELECT coalesce(sum(r.amount), 0) AS refunds, count(*) AS refund_count FROM "PaymentRefund" r, scope
  WHERE r."workspaceId" = scope.workspace_id AND r.state = 'SETTLED' AND r."occurredAt" >= start_date AND r."occurredAt" < end_date + 1
), spend AS (
  SELECT sum(c.spend) AS spend, count(DISTINCT run.id) AS snapshot_days
  FROM "ReportRun" run JOIN "ReportCampaignRow" c ON c."reportRunId" = run.id, scope
  WHERE run."workspaceId" = scope.workspace_id AND run.kind = 'DAILY_SNAPSHOT'
    AND run."periodStart" >= start_date AND run."periodStart" < end_date + 1
),
days AS (
  -- For totals in another currency. The rate of each day differs, so a total alone cannot be converted.
  SELECT json_agg(json_build_object('date', day::date, 'gross', gross, 'refunds', refunds, 'spend', spend) ORDER BY day) AS days
  FROM scope, generate_series(start_date, end_date, interval '1 day') AS day,
  LATERAL (SELECT coalesce(sum(p.amount), 0) AS gross FROM "PaymentRecord" p WHERE p."workspaceId" = workspace_id AND p."occurredAt"::date = day::date) AS g,
  LATERAL (SELECT coalesce(sum(r.amount), 0) AS refunds FROM "PaymentRefund" r WHERE r."workspaceId" = workspace_id AND r.state = 'SETTLED' AND r."occurredAt"::date = day::date) AS f,
  LATERAL (SELECT coalesce(sum(c.spend), 0) AS spend FROM "ReportRun" run JOIN "ReportCampaignRow" c ON c."reportRunId" = run.id
           WHERE run."workspaceId" = workspace_id AND run.kind = 'DAILY_SNAPSHOT' AND run."periodStart"::date = day::date) AS s
),
people AS (
  SELECT count(*) AS seeded_people, count(*) FILTER (
    WHERE "firstSeenAt" > "lastSeenAt" OR "lastSeenAt" > now()
  ) AS invalid_chronology
  FROM "Person" WHERE metadata->>'source' = 'local_mock_data'
)
SELECT json_build_object(
  'workspaceId', workspace_id, 'workspaceName', workspace_name, 'startDate', start_date, 'endDate', end_date,
  'gross', gross::numeric(20, 2), 'refunds', refunds::numeric(20, 2), 'net', (gross - refunds)::numeric(20, 2),
  'paymentCount', payment_count, 'refundCount', refund_count, 'spend', round(spend::numeric, 2), 'snapshotDays', snapshot_days,
  'seededPeople', seeded_people, 'invalidPersonChronology', invalid_chronology,
  'days', days
) FROM scope, payments, refunds, spend, people, days;
