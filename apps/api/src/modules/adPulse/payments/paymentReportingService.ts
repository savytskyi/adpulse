import { createHash } from 'node:crypto';
import { evaluatePaymentCoverage, isCompletePaymentCoverage, paymentCoverageWarning, readPaymentCoverageSources } from './paymentCoverage';
import type { FxRateOptions } from '../money/fxRateService';
import { csvDecimal, joinCsvRow } from '../../../lib/csv';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { ConflictError } from '../../../middleware/errorHandler';
import { Prisma } from '../../../generated/prisma/client';
import { buildMissingFxRateWarnings, buildProvisionalFxRateWarnings } from '../reportContract/reportDataWarnings';
import { percentChange } from '../money/percentChange';
import { FxRateService, buildFxRateLookupKey, type FxRateLookup, type FxRateResolution } from '../money/fxRateService';
import { listDateRangeDays, resolveReportRanges } from '../reportContract/reportRanges';
import { reportingTimestampFilter, zonedDateString } from '../reportContract/reportCalendar';
import { assertReportRangeWithinLimit, readOptionalReportRange } from '../reportContract/reportDateRange';
import { convertPaymentAmount, MoneyDecimal, paymentPayerKey, paymentPayerPersonSelect } from '../money/paymentMoney';
import { paymentTenantWhere, type PaymentTenantScope } from './paymentWorkspaceScope';
import type { ReportDataWarning } from '../types';
import {
  getPaymentProviderLabel,
  type DailyPaymentRow,
  type PaymentBreakdownRow,
  type PaymentInsightItem,
  type PaymentsReportResponse,
  type PaymentSourceMetadata,
  type PaymentSummary,
  type PaymentCoverage,
  type PaymentSummaryDeltaSet,
  type PaymentProviderSlug,
} from './paymentTypes';

const paymentAmountSelect = {
  id: true,
  occurredAt: true,
  amount: true,
  currency: true,
  provider: true,
} satisfies Prisma.PaymentRecordSelect & Prisma.PaymentRefundSelect;

const paymentPayerSelect = {
  ...paymentAmountSelect,
  workspaceId: true,
  personId: true,
  person: { select: paymentPayerPersonSelect },
  externalCustomerId: true,
  paymentIntegrationId: true,
} satisfies Prisma.PaymentRecordSelect;

const paymentSourceSelect = {
  provider: true,
  externalPaymentId: true,
  sourceLabel: true,
  sourceType: true,
  productName: true,
  priceName: true,
} satisfies Prisma.PaymentRecordSelect;

type PaymentLike = {
  occurredAt: Date;
  person?: Parameters<typeof paymentPayerKey>[0]['person'];
  workspaceId?: string;
  currency: string;
  amount: number | Prisma.Decimal;
  provider: string;
  externalPaymentId?: string | null;
  paymentIntegrationId?: string | null;
  personId?: string | null;
  externalCustomerId?: string | null;
  sourceType?: string | null;
  sourceLabel?: string | null;
  productName?: string | null;
  priceName?: string | null;
  paymentRecord?: {
    provider?: string | null;
    externalPaymentId?: string | null;
    sourceLabel?: string | null;
    sourceType?: string | null;
    productName?: string | null;
    priceName?: string | null;
  } | null;
};

type PaymentSummaryAccumulator = {
  grossReceived: Prisma.Decimal;
  refunds: Prisma.Decimal;
  paymentCount: number;
  refundCount: number;
  payerKeys: Set<string>;
  unidentifiedPaymentCount: number;
};

type BreakdownAccumulator = PaymentSummaryAccumulator & Pick<PaymentBreakdownRow, 'label' | 'sourceType'>;

type PaymentSourceLookupRecord = Pick<PaymentLike, 'provider' | 'externalPaymentId' | 'sourceLabel' | 'sourceType' | 'productName' | 'priceName'>;

function recordProviders(byDate: Map<string, Set<string>>, rows: PaymentLike[], timezone: string) {
  for (const row of rows) {
    const date = zonedDateString(row.occurredAt, timezone);
    const providers = byDate.get(date) ?? new Set<string>();
    providers.add(row.provider);
    byDate.set(date, providers);
  }
}

type PaymentInterval = { gte: Date; lt: Date };

type Converted<T> = T & { convertedAmount: Prisma.Decimal };

/** Rows are read and added up one page at a time, so a report's memory does not grow with its row count. */
const PAYMENT_PAGE_SIZE = 5_000;
const LOOKUP_CHUNK_SIZE = 1_000;

type PaymentPageQuery = {
  where: { occurredAt: { gte: Date; lt: Date }; OR?: Array<{ occurredAt: { gt: Date } } | { id: { gt: string } }> };
  orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }];
  take: number;
};

async function forEachPaymentPage<T extends { id: string; occurredAt: Date }>(
  interval: PaymentInterval,
  load: (query: PaymentPageQuery) => Promise<T[]>,
  visit: (rows: T[]) => Promise<void> | void,
) {
  let last: T | undefined;
  for (;;) {
    const rows = await load({
      where: last
        ? { occurredAt: { gte: last.occurredAt, lt: interval.lt }, OR: [{ occurredAt: { gt: last.occurredAt } }, { id: { gt: last.id } }] }
        : { occurredAt: interval },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: PAYMENT_PAGE_SIZE,
    });
    await visit(rows);
    if (rows.length < PAYMENT_PAGE_SIZE) return;
    last = rows.at(-1);
  }
}

function normalizeCurrencyCode(value: string) {
  return value.trim().toUpperCase();
}

function resolveMoneyCurrency(preferredCurrency?: string | null): string {
  const normalizedCurrency = preferredCurrency?.trim().toUpperCase();
  return normalizedCurrency || 'EUR';
}

function buildPaymentLookupKey(provider?: string | null, externalPaymentId?: string | null) {
  const normalizedProvider = provider?.trim();
  const normalizedExternalPaymentId = externalPaymentId?.trim();

  return normalizedProvider && normalizedExternalPaymentId ? `${normalizedProvider}:${normalizedExternalPaymentId}` : null;
}

function resolvePaymentSource(record: Pick<PaymentLike, 'sourceLabel' | 'sourceType' | 'productName' | 'priceName'> | null | undefined, fallback: { label: string; sourceType: string | null }) {
  const label = record?.sourceLabel || record?.productName || record?.priceName || fallback.label;
  const sourceType = record ? record.sourceType || null : fallback.sourceType;

  return {
    key: `${sourceType || 'source'}:${label}`,
    label,
    sourceType,
  };
}

function resolveRefundPaymentRecord(refund: PaymentLike, paymentSourceByKey: Map<string, PaymentSourceLookupRecord>) {
  if (refund.paymentRecord) {
    return refund.paymentRecord;
  }

  const key = buildPaymentLookupKey(refund.provider, refund.externalPaymentId);
  return key ? paymentSourceByKey.get(key) || null : null;
}

function buildSummaryFromAccumulator(input: PaymentSummaryAccumulator): PaymentSummary {
  return {
    grossReceived: input.grossReceived.toNumber(),
    refunds: input.refunds.toNumber(),
    netReceived: input.grossReceived.minus(input.refunds).toNumber(),
    exact: {
      grossReceived: input.grossReceived.toFixed(),
      refunds: input.refunds.toFixed(),
      netReceived: input.grossReceived.minus(input.refunds).toFixed(),
    },
    paymentCount: input.paymentCount,
    refundCount: input.refundCount,
    uniquePayerCount: input.payerKeys.size,
    unidentifiedPaymentCount: input.unidentifiedPaymentCount,
  };
}

function percentDelta(current: number, previous: number) {
  return percentChange(current, previous) ?? undefined;
}

function summarizeDeltaSet(current: PaymentSummary, previous: PaymentSummary): PaymentSummaryDeltaSet {
  return {
    grossReceived: percentDelta(current.grossReceived, previous.grossReceived),
    refunds: percentDelta(current.refunds, previous.refunds),
    netReceived: percentDelta(current.netReceived, previous.netReceived),
    paymentCount: percentDelta(current.paymentCount, previous.paymentCount),
    uniquePayerCount: percentDelta(current.uniquePayerCount, previous.uniquePayerCount),
    refundCount: percentDelta(current.refundCount, previous.refundCount),
  };
}

function buildInsights(current: PaymentSummary, previous: PaymentSummary | null, currency: string): PaymentInsightItem[] {
  if (!previous) {
    return [];
  }

  const insights: PaymentInsightItem[] = [];
  const delta = current.netReceived - previous.netReceived;

  if (previous.netReceived >= 20 && current.netReceived <= previous.netReceived * 0.7) {
    insights.push({
      type: 'payment_drop',
      tone: 'warning',
      title: 'Payments slowed down',
      description: `Net received dropped from ${new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(previous.netReceived)} to ${new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(current.netReceived)} over the selected range.`,
    });
  }

  if (current.netReceived >= previous.netReceived * 1.2 && delta >= 20) {
    insights.push({
      type: 'payment_growth',
      tone: 'positive',
      title: 'Payments improved',
      description: `Net received increased by ${new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(delta)} versus the comparison range.`,
    });
  }

  if (current.grossReceived > 0 && current.refunds >= Math.max(previous.refunds * 1.5, current.grossReceived * 0.2, 10)) {
    insights.push({
      type: 'refund_spike',
      tone: 'warning',
      title: 'Refund pressure increased',
      description: `Refunds reached ${new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(current.refunds)} in this range.`,
    });
  }

  return insights;
}

function createSummaryAccumulator(): PaymentSummaryAccumulator {
  return {
    grossReceived: new MoneyDecimal(0),
    refunds: new MoneyDecimal(0),
    paymentCount: 0,
    refundCount: 0,
    payerKeys: new Set<string>(),
    unidentifiedPaymentCount: 0,
  };
}

type PaymentContribution = {
  gross?: Prisma.Decimal;
  refunds?: Prisma.Decimal;
  paymentCount?: number;
  refundCount?: number;
  payerKey?: string | null;
};

function accumulate(bucket: PaymentSummaryAccumulator, input: PaymentContribution) {
  bucket.grossReceived = bucket.grossReceived.plus(input.gross ?? 0);
  bucket.refunds = bucket.refunds.plus(input.refunds ?? 0);
  bucket.paymentCount += input.paymentCount ?? 0;
  bucket.refundCount += input.refundCount ?? 0;
  if (input.payerKey) bucket.payerKeys.add(input.payerKey);
  else bucket.unidentifiedPaymentCount += input.paymentCount ?? 0;
}

function addMoneyByDate(target: Map<string, PaymentSummaryAccumulator>, date: string, input: PaymentContribution) {
  const bucket = target.get(date) ?? createSummaryAccumulator();
  accumulate(bucket, input);
  target.set(date, bucket);
}

function addBreakdownValue(
  target: Map<string, BreakdownAccumulator>,
  key: string,
  label: string,
  sourceType: string | null,
  input: PaymentContribution,
) {
  const bucket = target.get(key) ?? { label, sourceType, ...createSummaryAccumulator() };
  accumulate(bucket, input);
  target.set(key, bucket);
}

function finalizeBreakdownRow(row: BreakdownAccumulator): PaymentBreakdownRow {
  return { label: row.label, sourceType: row.sourceType, ...buildSummaryFromAccumulator(row) };
}

function mergeSummaries(buckets: Iterable<PaymentSummaryAccumulator>) {
  const total = createSummaryAccumulator();
  for (const bucket of buckets) {
    total.grossReceived = total.grossReceived.plus(bucket.grossReceived);
    total.refunds = total.refunds.plus(bucket.refunds);
    total.paymentCount += bucket.paymentCount;
    total.refundCount += bucket.refundCount;
    total.unidentifiedPaymentCount += bucket.unidentifiedPaymentCount;
    for (const key of bucket.payerKeys) total.payerKeys.add(key);
  }
  return total;
}

export function exportPaymentsReportCsv(report: PaymentsReportResponse) {
  const row = (section: string, label: string, period: string, summary: PaymentSummary | null, coverage = report.availability) => joinCsvRow([
    section, label, period, report.currency,
    csvDecimal(summary?.exact?.grossReceived, summary?.grossReceived), csvDecimal(summary?.exact?.refunds, summary?.refunds),
    csvDecimal(summary?.exact?.netReceived, summary?.netReceived), summary?.paymentCount, summary?.refundCount,
    summary?.uniquePayerCount, summary?.unidentifiedPaymentCount, report.timezone,
    report.provenance?.workspaceId, report.provenance?.scope ?? 'workspace',
    JSON.stringify(report.provenance?.paymentProviders ?? []), report.provenance?.generatedAt,
    coverage ? isCompletePaymentCoverage(coverage) ? 'complete' : coverage.data : 'unknown',
    coverage?.state, coverage?.uncoveredProviders.join('|'), coverage?.excludedMovements, report.provenance?.readRevision,
  ]);
  const period = `${report.startDate}/${report.endDate}`;
  const comparison = report.comparisonAvailability;
  const points = new Map(report.points.map((point) => [point.date, point]));
  const days = report.dayAvailability ?? report.points;
  return [
    joinCsvRow(['section', 'label', 'period', 'currency', 'grossReceived', 'refunds', 'netReceived',
      'paymentCount', 'refundCount', 'uniquePayers', 'unidentifiedPayments', 'timezone',
      'workspaceId', 'scope', 'paymentProviders', 'generatedAt', 'completeness', 'availability', 'uncoveredProviders', 'excludedMovements', 'readRevision']),
    row('summary', 'Cash payments', period, report.summary),
    ...(comparison ? [row('comparison', 'Cash payments', `${comparison.startDate}/${comparison.endDate}`, comparison.summary, comparison.availability)] : []),
    ...days.map(({ date, availability }) => row('day', '', date, points.get(date) ?? null, availability)),
    ...report.providerBreakdown.map((provider) => row('provider', provider.label, period, provider)),
    ...report.sourceBreakdown.map((source) => row('source', source.label, period, source)),
    ...report.insights.filter((insight) => insight.type === 'fx_rate_missing' || insight.type === 'fx_rate_provisional' || insight.type === 'payment_coverage')
      .map((insight) => row('warning', insight.description, period, null)),
  ].join('\n');
}

export class PaymentReportingService {
  constructor(private readonly fxRateService = new FxRateService()) {}

  /** Sources for refunds that have no linked payment row. */
  private async loadPaymentSourcesForRefunds(db: Prisma.TransactionClient, scope: PaymentTenantScope, refunds: PaymentLike[]) {
    const externalPaymentIds = Array.from(new Set(refunds
      .filter((refund) => !refund.paymentRecord)
      .map((refund) => refund.externalPaymentId?.trim())
      .filter((value): value is string => Boolean(value))));
    const sources = new Map<string, PaymentSourceLookupRecord>();

    for (let start = 0; start < externalPaymentIds.length; start += LOOKUP_CHUNK_SIZE) {
      const records = await db.paymentRecord.findMany({
        where: {
          ...paymentTenantWhere(scope),
          externalPaymentId: { in: externalPaymentIds.slice(start, start + LOOKUP_CHUNK_SIZE) },
        },
        select: paymentSourceSelect,
        orderBy: { id: 'asc' },
      });
      records.forEach((record) => {
        const key = buildPaymentLookupKey(record.provider, record.externalPaymentId);
        if (key && !sources.has(key)) sources.set(key, record);
      });
    }

    return sources;
  }

  private async resolveReportCurrency(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferredCurrency: true },
    });

    return resolveMoneyCurrency(user?.preferredCurrency);
  }

  /**
   * Discover the bounded currency/day dependencies and read the ledger from one PostgreSQL snapshot.
   * If a rate needs refreshing, release the snapshot before provider I/O and reopen it after the refresh commits.
   */
  private async readCashSnapshot<T>(
    scope: PaymentTenantScope, providers: PaymentProviderSlug[] | undefined, intervals: PaymentInterval[],
    currency: string, allowOutage: boolean | undefined,
    read: (db: Prisma.TransactionClient, rates: ReadonlyMap<string, FxRateResolution>) => Promise<T>,
  ): Promise<T> {
    const quoteCurrency = normalizeCurrencyCode(currency);
    const attempted = new Map<string, boolean>();
    const movementFilter = Prisma.sql`"workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.userId}
      AND (${Prisma.join(intervals.map(({ gte, lt }) => Prisma.sql`("occurredAt" >= ${gte} AND "occurredAt" < ${lt})`), ' OR ')})
      AND "currency" <> ${quoteCurrency}
      ${providers?.length ? Prisma.sql`AND "provider" IN (${Prisma.join(providers)})` : Prisma.empty}`;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await prisma.$transaction(async (db) => {
        const dependencies = await db.$queryRaw<Array<{ date: string; baseCurrency: string }>>`
          SELECT to_char("occurredAt", 'YYYY-MM-DD') AS "date", "currency" AS "baseCurrency"
          FROM "PaymentRecord" WHERE ${movementFilter}
          UNION
          SELECT to_char("occurredAt", 'YYYY-MM-DD') AS "date", "currency" AS "baseCurrency"
          FROM "PaymentRefund" WHERE "state" = 'SETTLED' AND ${movementFilter}
        `;
        const lookups = dependencies.map((lookup): FxRateLookup => ({ ...lookup, baseCurrency: normalizeCurrencyCode(lookup.baseCurrency), quoteCurrency }));
        const rates = await this.fxRateService.resolveStoredRates(lookups, db);
        let needsRefresh = false;
        for (const lookup of lookups) {
          const key = buildFxRateLookupKey(lookup);
          const rate = rates.get(key);
          if (rate && rate.status !== 'provisional') continue;
          if (!attempted.has(key)) needsRefresh = true;
          // A failed refresh can leave an older provisional rate in storage. Honor the live outage policy.
          if (attempted.get(key) === false) rates.delete(key);
        }
        if (needsRefresh) return { lookups } as const;
        return { value: await read(db, rates) } as const;
      }, { isolationLevel: 'RepeatableRead', timeout: 30_000 });

      if (result.lookups === undefined) return result.value;
      const refreshed = await this.fxRateService.resolveRates(result.lookups, { allowMissing: true, allowOutage });
      for (const lookup of result.lookups) {
        const key = buildFxRateLookupKey(lookup);
        attempted.set(key, refreshed.has(key));
      }
    }
    throw new ConflictError('Cash reporting inputs changed during the read. Try again.');
  }

  private createConverter(targetCurrency: string, rates: ReadonlyMap<string, FxRateResolution>, onResolution?: FxRateOptions['onResolution']) {
    const quoteCurrency = normalizeCurrencyCode(targetCurrency);
    const missingFxRateKeys = new Set<string>();
    const provisionalFxRates = new Map<string, FxRateResolution>();

    const convert = <T extends PaymentLike>(items: T[], onExcluded?: (item: T) => void): Array<Converted<T>> => {
      const keyed = items.map((item) => {
        const lookup = { date: item.occurredAt.toISOString().slice(0, 10), baseCurrency: normalizeCurrencyCode(item.currency), quoteCurrency };
        return { item, lookup, key: buildFxRateLookupKey(lookup) };
      });
      return keyed.flatMap(({ item, lookup, key }) => {
        const resolution = lookup.baseCurrency === quoteCurrency
          ? { ...lookup, rate: 1, effectiveDate: lookup.date, status: 'exact' as const }
          : rates.get(key);
        onResolution?.(key, resolution ?? null);
        if (resolution?.status === 'provisional') provisionalFxRates.set(key, resolution);
        const rate = resolution?.rate;
        if (rate !== undefined && Number.isFinite(rate) && rate > 0) {
          return [{ ...item, convertedAmount: convertPaymentAmount(item.amount, rate) }];
        }
        onExcluded?.(item);
        if (!missingFxRateKeys.has(key)) {
          missingFxRateKeys.add(key);
          logger.warn('payments_report_missing_fx_rate', { ...lookup, provider: item.provider });
        }
        return [];
      });
    };

    return { convert, missingFxRateKeys, provisionalFxRates };
  }

  private buildMissingFxRateInsight(missingFxRateKeys: Iterable<string>): PaymentInsightItem[] {
    const uniqueKeys = Array.from(new Set(missingFxRateKeys)).sort();
    if (uniqueKeys.length === 0) {
      return [];
    }

    const sample = uniqueKeys.slice(0, 3).map((key) => {
      const [date, baseCurrency, quoteCurrency] = key.split(':');
      return `${baseCurrency || '?'} / ${quoteCurrency || '?'} on ${date || '?'}`;
    }).join(', ');
    const suffix = uniqueKeys.length > 3 ? `, plus ${uniqueKeys.length - 3} more.` : '.';

    return [{
      type: 'fx_rate_missing',
      tone: 'warning',
      title: 'Some payment rows were excluded',
      description: `Exchange rates were unavailable for ${sample}${suffix}`,
    }];
  }

  async getDailyPaymentRows(scope: PaymentTenantScope, input: {
    startDate: string;
    endDate: string;
    paymentProviders?: PaymentProviderSlug[];
  }): Promise<{ currency: string; timezone: string; rows: DailyPaymentRow[]; sources: PaymentSourceMetadata[]; warnings: ReportDataWarning[]; availability?: PaymentCoverage; dayAvailability?: PaymentsReportResponse['dayAvailability'] }> {
    const range = { start: input.startDate, end: input.endDate };
    assertReportRangeWithinLimit(range, 'for daily payments');
    const [config, reportCurrency] = await Promise.all([
      prisma.reportConfig.findFirst({ where: paymentTenantWhere(scope), select: { timezone: true } }),
      this.resolveReportCurrency(scope.userId),
    ]);
    const timezone = config?.timezone || 'UTC';
    const occurredAt = reportingTimestampFilter(range, timezone);
    const providerFilter = input.paymentProviders && input.paymentProviders.length > 0
      ? input.paymentProviders
      : undefined;
    const where = { ...paymentTenantWhere(scope), provider: providerFilter ? { in: providerFilter } : undefined };
    const byDateAndProvider = new Map<string, PaymentSummaryAccumulator>();
    const paymentProviders = new Set<string>();
    const refundProviders = new Set<string>();

    const excludedByDate = new Map<string, number>();
    const onExcluded = (item: PaymentLike) => {
      const date = zonedDateString(item.occurredAt, timezone);
      excludedByDate.set(date, (excludedByDate.get(date) ?? 0) + 1);
    };
    const observed = new Map<string, Set<string>>();
    const { coverageSources, missingFxRateKeys, provisionalFxRates } = await this.readCashSnapshot(
      scope, providerFilter, [occurredAt], reportCurrency, true, async (db, rates) => {
        const coverageSources = await readPaymentCoverageSources(scope, occurredAt, providerFilter, db);
        const { convert, missingFxRateKeys, provisionalFxRates } = this.createConverter(reportCurrency, rates);
        await Promise.all([
          forEachPaymentPage(occurredAt, (page) => db.paymentRecord.findMany({
            ...page, select: paymentPayerSelect, where: { ...where, ...page.where },
          }), (payments) => {
            recordProviders(observed, payments, timezone);
            payments.forEach(({ provider }) => paymentProviders.add(provider));
            for (const payment of convert(payments, onExcluded)) {
              addMoneyByDate(byDateAndProvider, `${zonedDateString(payment.occurredAt, timezone)}:${payment.provider}`, {
                gross: payment.convertedAmount,
                paymentCount: 1,
                payerKey: paymentPayerKey(payment),
              });
            }
          }),
          forEachPaymentPage(occurredAt, (page) => db.paymentRefund.findMany({
            ...page, select: paymentAmountSelect, where: { state: 'SETTLED', ...where, ...page.where },
          }), (refunds) => {
            recordProviders(observed, refunds, timezone);
            refunds.forEach(({ provider }) => refundProviders.add(provider));
            for (const refund of convert(refunds, onExcluded)) {
              addMoneyByDate(byDateAndProvider, `${zonedDateString(refund.occurredAt, timezone)}:${refund.provider}`, {
                refunds: refund.convertedAmount,
                refundCount: 1,
              });
            }
          }),
        ]);
        return { coverageSources, missingFxRateKeys, provisionalFxRates };
      },
    );

    const warnings = [
      ...buildMissingFxRateWarnings([...missingFxRateKeys].map((key) => {
        const [date, sourceCurrency, targetCurrency] = key.split(':');
        return {
          date: date || '',
          sourceCurrency: sourceCurrency || '',
          targetCurrency: targetCurrency || '',
        };
      }), 'payments or refunds were'),
      ...buildProvisionalFxRateWarnings([...provisionalFxRates.values()]),
    ];
    const sourceMap = new Map(Array.from(new Set([...paymentProviders, ...refundProviders]), (value) => {
      const provider = value as PaymentProviderSlug;
      const label = getPaymentProviderLabel(provider);
      return [provider, { provider, providerLabel: label, sourceId: provider, sourceName: label } satisfies PaymentSourceMetadata] as const;
    }));

    const total = mergeSummaries(byDateAndProvider.values());
    const days = listDateRangeDays(range);
    const availability = evaluatePaymentCoverage(coverageSources, range, timezone, total.paymentCount + total.refundCount,
      [...excludedByDate.values()].reduce((sum, count) => sum + count, 0), sourceMap.keys());
    const dayAvailability = days.map((date) => {
      const buckets = [...sourceMap.values()].flatMap(({ provider }) => {
        const bucket = byDateAndProvider.get(`${date}:${provider}`);
        return bucket ? [bucket] : [];
      });
      const measuredMovements = buckets.reduce((sum, bucket) => sum + bucket.paymentCount + bucket.refundCount, 0);
      return { date, availability: evaluatePaymentCoverage(coverageSources, { start: date, end: date }, timezone,
        measuredMovements, excludedByDate.get(date) ?? 0, observed.get(date)) };
    });
    return {
      currency: reportCurrency,
      timezone,
      availability,
      dayAvailability,
      rows: days.flatMap((date) =>
        Array.from(sourceMap.values()).flatMap((source) => {
          const bucket = byDateAndProvider.get(`${date}:${source.provider}`);
          if (!bucket) return [];
          const summary = buildSummaryFromAccumulator(bucket);
          return [{
            date,
            provider: source.provider,
            sourceId: source.sourceId,
            sourceName: source.sourceName,
            grossAmount: summary.grossReceived,
            refundAmount: summary.refunds,
            netAmount: summary.netReceived,
            paymentCount: summary.paymentCount,
            refundCount: summary.refundCount,
          } satisfies DailyPaymentRow];
        })),
      sources: Array.from(sourceMap.values()),
      warnings,
    };
  }

  async getPaymentsReport(scope: PaymentTenantScope, input: {
    startDate?: string;
    endDate?: string;
    includeSourceContributionPoints?: boolean;
    reportingTimezone?: string;
    reportingCurrency?: string;
    comparisonRange?: { start: string; end: string } | null;
    onFxResolution?: FxRateOptions['onResolution'];
    paymentProviders?: PaymentProviderSlug[];
    /** For live views only. A delivered report must not leave out cash because a rate source was briefly down. */
    allowRateOutage?: boolean;
  }): Promise<PaymentsReportResponse> {
    const selectedRange = readOptionalReportRange(input.startDate, input.endDate, 'for the payments report');
    const [config, reportCurrency] = await Promise.all([
      prisma.reportConfig.findFirst({ where: paymentTenantWhere(scope), select: { timezone: true, reportPeriod: true } }),
      input.reportingCurrency ?? this.resolveReportCurrency(scope.userId),
    ]);
    const timezone = input.reportingTimezone ?? config?.timezone ?? 'UTC';
    const { currentRange, comparisonRange: defaultComparison } = resolveReportRanges(
      timezone,
      config?.reportPeriod || 'YESTERDAY',
      'PREVIOUS_PERIOD',
      new Date(),
      selectedRange,
    );

    const comparisonRange = input.comparisonRange === undefined ? defaultComparison : input.comparisonRange;
    const currentInterval = reportingTimestampFilter(currentRange, timezone);
    const comparisonInterval = comparisonRange && reportingTimestampFilter(comparisonRange, timezone);

    const providerFilter = input.paymentProviders && input.paymentProviders.length > 0
      ? input.paymentProviders
      : undefined;

    const where = { ...paymentTenantWhere(scope), provider: providerFilter ? { in: providerFilter } : undefined };
    const pointsByDate = new Map<string, PaymentSummaryAccumulator>();
    const providerBreakdown = new Map<string, BreakdownAccumulator>();
    const sourceBreakdown = new Map<string, BreakdownAccumulator>();
    const sourceContributionByDate = new Map<string, BreakdownAccumulator>();

    const addPayment = (payment: Converted<PaymentLike>) => {
      const date = zonedDateString(payment.occurredAt, timezone);
      const payerKey = paymentPayerKey(payment);
      const source = resolvePaymentSource(payment, { label: 'Unlabeled source', sourceType: null });
      addMoneyByDate(pointsByDate, date, { gross: payment.convertedAmount, paymentCount: 1, payerKey });
      addBreakdownValue(providerBreakdown, payment.provider, getPaymentProviderLabel(payment.provider as PaymentProviderSlug), 'provider', {
        gross: payment.convertedAmount,
        paymentCount: 1,
        payerKey,
      });
      addBreakdownValue(
        sourceBreakdown,
        source.key,
        source.label,
        source.sourceType,
        {
          gross: payment.convertedAmount,
          paymentCount: 1,
          payerKey,
        },
      );
      if (input.includeSourceContributionPoints) addBreakdownValue(
        sourceContributionByDate,
        `${date}:${source.key}`,
        source.label,
        source.sourceType,
        {
          gross: payment.convertedAmount,
          paymentCount: 1,
          payerKey,
        },
      );
    };
    const addRefund = (refund: Converted<PaymentLike>, paymentSourceByKey: Map<string, PaymentSourceLookupRecord>) => {
      const date = zonedDateString(refund.occurredAt, timezone);
      addMoneyByDate(pointsByDate, date, { refunds: refund.convertedAmount, refundCount: 1 });
      addBreakdownValue(providerBreakdown, refund.provider, getPaymentProviderLabel(refund.provider as PaymentProviderSlug), 'provider', {
        refunds: refund.convertedAmount,
        refundCount: 1,
      });
      const refundPaymentRecord = resolveRefundPaymentRecord(refund, paymentSourceByKey);
      const source = resolvePaymentSource(refundPaymentRecord, refundPaymentRecord
        ? { label: 'Unlabeled source', sourceType: null }
        : { label: 'Unmatched refunds', sourceType: 'refund' });
      addBreakdownValue(sourceBreakdown, source.key, source.label, source.sourceType, {
        refunds: refund.convertedAmount,
        refundCount: 1,
      });
      if (input.includeSourceContributionPoints) addBreakdownValue(sourceContributionByDate, `${date}:${source.key}`, source.label, source.sourceType, {
        refunds: refund.convertedAmount,
        refundCount: 1,
      });
    };

    const comparisonBucket = createSummaryAccumulator();
    const excludedByDate = new Map<string, number>();
    const onExcluded = (item: PaymentLike) => {
      const date = zonedDateString(item.occurredAt, timezone);
      excludedByDate.set(date, (excludedByDate.get(date) ?? 0) + 1);
    };
    let excludedComparison = 0;
    const onComparisonExcluded = () => { excludedComparison += 1; };
    const bounds = {
      gte: comparisonInterval && comparisonInterval.gte < currentInterval.gte ? comparisonInterval.gte : currentInterval.gte,
      lt: comparisonInterval && comparisonInterval.lt > currentInterval.lt ? comparisonInterval.lt : currentInterval.lt,
    };
    const observed = new Map<string, Set<string>>();
    const comparisonProviders = new Set<string>();
    const { coverageSources, missingFxRateKeys, provisionalFxRates, rates } = await this.readCashSnapshot(
      scope, providerFilter, comparisonInterval ? [currentInterval, comparisonInterval] : [currentInterval],
      reportCurrency, input.allowRateOutage, async (db, rates) => {
        const coverageSources = await readPaymentCoverageSources(scope, bounds, providerFilter, db);
        const { convert, missingFxRateKeys, provisionalFxRates } = this.createConverter(reportCurrency, rates, input.onFxResolution);
        const comparisonConverter = this.createConverter(reportCurrency, rates);
        await Promise.all([
          forEachPaymentPage(currentInterval, (page) => db.paymentRecord.findMany({
            ...page, select: { ...paymentPayerSelect, ...paymentSourceSelect }, where: { ...where, ...page.where },
          }), (payments) => {
            recordProviders(observed, payments, timezone);
            convert(payments, onExcluded).forEach(addPayment);
          }),
          forEachPaymentPage(currentInterval, (page) => db.paymentRefund.findMany({
            ...page,
            where: { state: 'SETTLED', ...where, ...page.where },
            select: { ...paymentAmountSelect, externalPaymentId: true, paymentRecord: { select: paymentSourceSelect } },
          }), async (refunds) => {
            recordProviders(observed, refunds, timezone);
            const sources = await this.loadPaymentSourcesForRefunds(db, scope, refunds);
            convert(refunds, onExcluded).forEach((refund) => addRefund(refund, sources));
          }),
          comparisonInterval && forEachPaymentPage(comparisonInterval, (page) => db.paymentRecord.findMany({
            ...page, select: paymentPayerSelect, where: { ...where, ...page.where },
          }), (payments) => {
            payments.forEach(({ provider }) => comparisonProviders.add(provider));
            for (const payment of comparisonConverter.convert(payments, onComparisonExcluded)) {
              accumulate(comparisonBucket, { gross: payment.convertedAmount, paymentCount: 1, payerKey: paymentPayerKey(payment) });
            }
          }),
          comparisonInterval && forEachPaymentPage(comparisonInterval, (page) => db.paymentRefund.findMany({
            ...page, select: paymentAmountSelect, where: { state: 'SETTLED', ...where, ...page.where },
          }), (refunds) => {
            refunds.forEach(({ provider }) => comparisonProviders.add(provider));
            for (const refund of comparisonConverter.convert(refunds, onComparisonExcluded)) {
              accumulate(comparisonBucket, { refunds: refund.convertedAmount, refundCount: 1 });
            }
          }),
        ]);
        return { coverageSources, missingFxRateKeys, provisionalFxRates, rates };
      },
    );

    const total = mergeSummaries(pointsByDate.values());
    const availability = evaluatePaymentCoverage(coverageSources, currentRange, timezone,
      total.paymentCount + total.refundCount, [...excludedByDate.values()].reduce((sum, count) => sum + count, 0), [...observed.values()].flatMap((set) => [...set]));
    const summary = availability.data === 'unavailable' ? null : buildSummaryFromAccumulator(total);
    const comparisonCoverage = comparisonRange && evaluatePaymentCoverage(coverageSources, comparisonRange, timezone,
      comparisonBucket.paymentCount + comparisonBucket.refundCount, excludedComparison, comparisonProviders);
    const comparisonSummary = comparisonCoverage && comparisonCoverage.data !== 'unavailable' ? buildSummaryFromAccumulator(comparisonBucket) : null;
    const comparable = comparisonCoverage && isCompletePaymentCoverage(comparisonCoverage) && isCompletePaymentCoverage(availability);

    const sortedSources = Array.from(sourceBreakdown.entries())
      .sort(([leftKey, left], [rightKey, right]) =>
        right.grossReceived.minus(right.refunds).comparedTo(left.grossReceived.minus(left.refunds))
        || leftKey.localeCompare(rightKey));
    const visibleSources = sortedSources.slice(0, 10);
    const omittedSources = sortedSources.slice(10);
    const otherLabel = { label: 'Other sources', sourceType: 'other_sources' };
    const sourceBreakdownRows = visibleSources.map(([, row]) => finalizeBreakdownRow(row));
    if (omittedSources.length) {
      sourceBreakdownRows.push(finalizeBreakdownRow({
        ...otherLabel,
        ...mergeSummaries(omittedSources.map(([, row]) => row)),
      }));
    }

    const rangeDays = listDateRangeDays({ start: currentRange.start, end: currentRange.end });
    const dayAvailability = rangeDays.map((date) => {
      const bucket = pointsByDate.get(date) ?? createSummaryAccumulator();
      return { date, availability: evaluatePaymentCoverage(coverageSources, { start: date, end: date }, timezone,
        bucket.paymentCount + bucket.refundCount, excludedByDate.get(date) ?? 0, observed.get(date)) };
    });
    const points = dayAvailability.flatMap(({ date, availability }) => availability.data === 'unavailable' ? [] : [{
      date, availability, ...buildSummaryFromAccumulator(pointsByDate.get(date) ?? createSummaryAccumulator()),
    }]);
    const sourceContributionPoints = input.includeSourceContributionPoints ? points.flatMap(({ date }) => {
      const rows = visibleSources.map(([key, { label, sourceType }]) => ({
        date,
        ...finalizeBreakdownRow(sourceContributionByDate.get(`${date}:${key}`) ?? { label, sourceType, ...createSummaryAccumulator() }),
      }));
      if (omittedSources.length) {
        const buckets = omittedSources.flatMap(([key]) => {
          const bucket = sourceContributionByDate.get(`${date}:${key}`);
          return bucket ? [bucket] : [];
        });
        rows.push({ date, ...finalizeBreakdownRow({ ...otherLabel, ...mergeSummaries(buckets) }) });
      }
      return rows;
    }) : [];

    const missingRateInsights = this.buildMissingFxRateInsight(missingFxRateKeys);
    const currencyWarnings: PaymentInsightItem[] = [
      ...missingRateInsights,
      ...buildProvisionalFxRateWarnings([...provisionalFxRates.values()]).map((warning) => ({
        type: 'fx_rate_provisional' as const,
        tone: 'warning' as const,
        title: 'Some exchange rates are provisional',
        description: warning.message,
      })),
    ];
    const coverageMessage = paymentCoverageWarning(availability);
    const coverageInsights: PaymentInsightItem[] = coverageMessage
      ? [{ type: 'payment_coverage', tone: 'warning', title: 'Cash coverage', description: coverageMessage }]
      : [];
    const report = {
      availability,
      comparisonAvailability: comparisonRange && comparisonCoverage
        ? { startDate: comparisonRange.start, endDate: comparisonRange.end, availability: comparisonCoverage, summary: comparisonSummary }
        : null,
      provenance: {
        workspaceId: scope.workspaceId,
        scope: 'workspace',
        paymentProviders: [...new Set(providerFilter || [])].sort(),
        generatedAt: '',
        completeness: isCompletePaymentCoverage(availability) ? 'complete' : availability.data === 'partial' ? 'partial' : 'unavailable',
        warnings: [...coverageInsights, ...currencyWarnings].map((warning) => warning.description),
      },
      startDate: currentRange.start,
      endDate: currentRange.end,
      timezone,
      currency: reportCurrency,
      summary,
      points,
      dayAvailability,
      sourceContributionPoints,
      providerBreakdown: Array.from(providerBreakdown.values(), finalizeBreakdownRow)
        .sort((left, right) => right.netReceived - left.netReceived || left.label.localeCompare(right.label)),
      sourceBreakdown: sourceBreakdownRows,
      omittedSourceCount: omittedSources.length,
      insights: [
        ...(summary ? buildInsights(summary, comparable ? comparisonSummary : null, reportCurrency) : []),
        ...coverageInsights,
        ...currencyWarnings,
      ],
      comparison: comparable && comparisonRange && summary && comparisonSummary
        ? {
            startDate: comparisonRange.start,
            endDate: comparisonRange.end,
            summary: comparisonSummary,
            deltas: summarizeDeltaSet(summary, comparisonSummary),
          }
        : null,
    } satisfies PaymentsReportResponse;
    // The export token identifies its financial inputs and output, independent of the read time.
    const readRevision = createHash('sha256')
      .update(JSON.stringify([...rates.entries()].sort(([a], [b]) => a.localeCompare(b))))
      .update(exportPaymentsReportCsv(report))
      .digest('hex');
    return { ...report, provenance: { ...report.provenance, generatedAt: new Date().toISOString(), readRevision } };
  }
}

export const paymentReportingService = new PaymentReportingService();
