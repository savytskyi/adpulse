import { evaluatePaymentCoverage, readPaymentCoverageSources } from '../payments/paymentCoverage';
import type { PaymentCoverage } from '../payments/paymentTypes';
import type { SavedPaymentReport } from '../payments/paymentTypes';
import { createHash } from 'node:crypto';
import prisma from '../../../lib/database';
import { CANONICAL_ATTRIBUTION_MODEL, CANONICAL_ATTRIBUTION_MODEL_VERSION } from '../attribution/attributionModels';
import type { CampaignReportRow, PerformanceMetricRow, AttributedRevenueReconciliation, ConversionBreakdownSummary } from '../types';
import { tenantWhere, type AdPulseWorkspaceScope } from '../workspace/workspaceTenant';
import { findDueSnapshotDates, loadReportScope } from './dailySnapshots';
import { reportingTimestampFilter, shiftDateString, zonedDateString } from '../reportContract/reportCalendar';
import { toUtcDate } from '../reportContract/reportRanges';
import { completeDailySnapshotWhere } from './reportRunKinds';
import { buildScopeAccountKeys } from './reportScope';
import { resolveMoneyCurrency } from '../money/reportCurrency';
import { buildFxRateLookupKey, FxRateService, type FxRateLookup, type FxRateResolution } from '../money/fxRateService';
import { lastReadAt, snapshotAgeDays, snapshotRefreshPolicy, type RefreshableSnapshot } from '../reportContract/snapshotRefreshPolicy';

const fxRates = new FxRateService();

const refreshableSnapshotSelect = {
  periodStart: true, createdAt: true, accountScopeKeys: true, inputRevision: true,
  sourceCheckedAt: true, refreshFailedAt: true, usesProvisionalRates: true, snapshotAdFxKeys: true,
} as const;

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function isSnapshotRefreshDue(run: RefreshableSnapshot, currentInputRevision: string | undefined, timezone: string, now: Date) {
  if (run.refreshFailedAt && now.getTime() < run.refreshFailedAt.getTime() + snapshotRefreshPolicy.failedRefreshRetryMs) return false;
  if (run.inputRevision === null) return true;
  if (currentInputRevision !== undefined && currentInputRevision !== run.inputRevision) return true;

  const lastRead = lastReadAt(run);
  if (run.usesProvisionalRates && now.getTime() >= lastRead.getTime() + snapshotRefreshPolicy.provisionalRateRetryMs) return true;
  const date = run.periodStart.toISOString().slice(0, 10);
  const readAge = snapshotAgeDays(date, lastRead, timezone);
  const age = snapshotAgeDays(date, now, timezone);
  return snapshotRefreshPolicy.readAges.some((readAt) => readAge < readAt && age >= readAt);
}

type LedgerRevision = {
  cash: string;
  attribution: string;
  movementFxKeys: string[];
  timezone: string;
  collection: PaymentCoverage;
};

/** Hashes the money of each day in PostgreSQL. A repeated import of the same payments gives the same hash. */
export async function readLedgerRevisions(scope: AdPulseWorkspaceScope, dates: string[], timezone: string): Promise<Map<string, LedgerRevision>> {
  if (dates.length === 0) return new Map();
  const bounds = dates.map((date) => reportingTimestampFilter({ start: date, end: date }, timezone));
  const ordered = [...dates].sort();
  const interval = reportingTimestampFilter({ start: ordered[0]!, end: ordered.at(-1)! }, timezone);
  const [sources, rows] = await Promise.all([
    readPaymentCoverageSources(scope, interval),
    prisma.$queryRaw<Array<Omit<LedgerRevision, 'collection' | 'timezone'> & { date: string }>>`
    SELECT day.date,
      md5(concat_ws('/',
        (SELECT string_agg(concat_ws('|', p.provider, p."externalPaymentId", p.amount, p.currency, p."occurredAt"), ',' ORDER BY p.provider, p."externalPaymentId")
          FROM "PaymentRecord" p
          WHERE p."workspaceId" = ${scope.workspaceId} AND p."occurredAt" >= day.starts_at AND p."occurredAt" < day.ends_at),
        '#',
        (SELECT string_agg(concat_ws('|', r.provider, r."externalRefundId", r.amount, r.currency, r."occurredAt"), ',' ORDER BY r.provider, r."externalRefundId")
          FROM "PaymentRefund" r
          WHERE r."workspaceId" = ${scope.workspaceId} AND r.state = 'SETTLED' AND r."occurredAt" >= day.starts_at AND r."occurredAt" < day.ends_at)
      )) AS cash,
      md5(coalesce((SELECT string_agg(concat_ws('|', c.conversion_event_id, c.revenue_amount, c.currency, c.source, c.campaign_id, c.ad_id,
          (SELECT string_agg(concat_ws(':', t.source, t.ad_platform, t.ad_account_id, t.campaign_id, t.ad_id, t.share), ';' ORDER BY t.position)
            FROM attributed_conversion_credits t WHERE t.attributed_conversion_id = c.id)
        ), ',' ORDER BY c.conversion_event_id)
        FROM attributed_conversions c
        WHERE c.workspace_id = ${scope.workspaceId} AND c.attribution_model = ${CANONICAL_ATTRIBUTION_MODEL}
          AND c.attribution_model_version = ${CANONICAL_ATTRIBUTION_MODEL_VERSION}
          AND c.conversion_time >= day.starts_at AND c.conversion_time < day.ends_at), '')) AS attribution,
      ARRAY(
        SELECT to_char(p."occurredAt", 'YYYY-MM-DD') || ':' || upper(trim(p.currency))
        FROM "PaymentRecord" p
        WHERE p."workspaceId" = ${scope.workspaceId} AND p."occurredAt" >= day.starts_at AND p."occurredAt" < day.ends_at
        UNION
        SELECT to_char(r."occurredAt", 'YYYY-MM-DD') || ':' || upper(trim(r.currency))
        FROM "PaymentRefund" r
        WHERE r."workspaceId" = ${scope.workspaceId} AND r.state = 'SETTLED' AND r."occurredAt" >= day.starts_at AND r."occurredAt" < day.ends_at
      ) AS "movementFxKeys"
    FROM unnest(${dates}::text[], ${bounds.map(({ gte }) => gte.toISOString())}::text[]::timestamp[], ${bounds.map(({ lt }) => lt.toISOString())}::text[]::timestamp[])
      AS day(date, starts_at, ends_at)
    `,
  ]);
  return new Map(rows.map(({ date, ...revision }) => [date, {
    ...revision, timezone, collection: evaluatePaymentCoverage(sources, { start: date, end: date }, timezone, 0, 0),
  }]));
}

function lookupFor(key: string, quoteCurrency: string): FxRateLookup {
  const [date = '', baseCurrency = ''] = key.split(':');
  return { date, baseCurrency, quoteCurrency };
}

function revisionForDate(date: string, ledger: LedgerRevision, quote: string, adKeys: string[], movementRate: (key: string) => FxRateResolution | null | undefined, adRate = movementRate) {
  const dependencies = (keys: string[], rateFor: typeof movementRate) => [...new Set(keys)].sort().map((key) => {
    const rate = rateFor(buildFxRateLookupKey(lookupFor(key, quote)));
    return [key, rate?.rate ?? null, rate?.effectiveDate ?? null, rate?.status ?? null];
  });
  return hash([date, ledger.timezone, ledger.cash, ledger.attribution, ledger.collection, quote, dependencies(ledger.movementFxKeys, movementRate), dependencies(adKeys, adRate)]);
}

/** Uses the same provider, effective dates and publication rules as financial conversion. */
export async function readSnapshotInputRevisions(
  scope: AdPulseWorkspaceScope,
  ledger: Map<string, LedgerRevision>,
  adKeysByDate = new Map<string, string[]>(),
) {
  if (!ledger.size) return new Map<string, string>();
  const user = await prisma.user.findUnique({ where: { id: scope.userId }, select: { preferredCurrency: true } });
  const quote = resolveMoneyCurrency(user?.preferredCurrency);
  const keys = new Set([...ledger.values()].flatMap(({ movementFxKeys }) => movementFxKeys));
  adKeysByDate.forEach((adKeys) => adKeys.forEach((key) => keys.add(key)));
  const rates = await fxRates.resolveStoredRates([...keys].map((key) => lookupFor(key, quote)));
  return new Map([...ledger].map(([date, day]) => [
    date, revisionForDate(date, day, quote, adKeysByDate.get(date) ?? [], (key) => rates.get(key)),
  ]));
}

export function buildReadSnapshotInputRevision(
  date: string,
  ledger: LedgerRevision,
  quote: string,
  ads: Map<string, FxRateResolution | null>,
  movements: Map<string, FxRateResolution | null>,
) {
  const adKeys = [...ads.keys()].map((key) => key.split(':').slice(0, 2).join(':')).sort();
  return {
    snapshotAdFxKeys: adKeys,
    inputRevision: revisionForDate(date, ledger, quote, adKeys, (key) => movements.get(key), (key) => ads.get(key)),
  };
}

/** Complete snapshots to read again now, and recent days that still lack one. Newest first. */
export async function findSnapshotDatesToRefresh(scope: AdPulseWorkspaceScope, now = new Date()): Promise<string[]> {
  const { config, scope: reportScope } = await loadReportScope(prisma, scope);
  if (reportScope.accounts.length === 0) return [];
  const timezone = config?.timezone || 'UTC';
  const today = zonedDateString(now, timezone);
  const accountKeys = new Set(buildScopeAccountKeys(reportScope.accounts));
  const snapshots = await prisma.reportRun.findMany({
    where: {
      ...tenantWhere(scope), ...completeDailySnapshotWhere,
      periodStart: { gte: toUtcDate(shiftDateString(today, -snapshotRefreshPolicy.inputDays)), lt: toUtcDate(today) },
    },
    orderBy: { createdAt: 'asc' },
    select: refreshableSnapshotSelect,
  });
  // The newest snapshot of a day is the one in use.
  const latest = new Map(snapshots.map((run) => [run.periodStart.toISOString().slice(0, 10), run]));
  // A new reading must not lose an account that is no longer connected, so such a day keeps what it has.
  const candidates = [...latest].filter(([, run]) => run.accountScopeKeys.every((key) => accountKeys.has(key)));
  const inputs = await readSnapshotInputRevisions(scope, await readLedgerRevisions(scope, candidates.map(([date]) => date), timezone),
    new Map(candidates.map(([date, run]) => [date, run.snapshotAdFxKeys])));
  const recentDates = Array.from({ length: snapshotRefreshPolicy.missingDays }, (_, index) => shiftDateString(today, -index - 1));
  const missing = await findDueSnapshotDates(prisma, scope, recentDates, now);
  return [...new Set([
    ...missing,
    ...candidates.filter(([date, run]) => isSnapshotRefreshDue(run, inputs.get(date), timezone, now)).map(([date]) => date),
  ])].sort().reverse().slice(0, snapshotRefreshPolicy.datesPerPass);
}

const campaignFigures = (row: CampaignReportRow | PerformanceMetricRow) => [
  row.platform, row.accountId, row.campaignId, row.spend, row.impressions, row.clicks, row.conversions ?? null,
  row.instagramFollows ?? null, row.instagramProfileVisits ?? null, row.revenue ?? null, row.providerConversionValue ?? null,
];

/** Names, statuses and budgets are left out. They describe today, not the reported day. */
export function buildFiguresRevision(report: {
  rows: CampaignReportRow[];
  metricRows: PerformanceMetricRow[];
  conversionBreakdown?: ConversionBreakdownSummary;
  attribution?: AttributedRevenueReconciliation;
  currency?: string | null;
  timezone?: string;
  cash?: SavedPaymentReport;
}, cashRevision: string | undefined) {
  const sorted = (rows: unknown[][]) => rows.map((row) => JSON.stringify(row)).sort();
  return hash([
    report.currency ?? null, report.timezone ?? null, cashRevision ?? null, report.attribution ?? null,
    report.cash?.summary ?? null, report.cash?.availability ?? null, report.cash?.provenance?.warnings ?? null,
    sorted(report.rows.map(campaignFigures)),
    sorted(report.metricRows.map((row) => [row.entityLevel, row.entityId, ...campaignFigures(row)])),
    sorted((report.conversionBreakdown?.rows || []).map((row) => [
      row.platform, row.accountId, row.campaignId, row.conversionKey, row.sourceLabel, row.count, row.value,
    ])),
  ]);
}
