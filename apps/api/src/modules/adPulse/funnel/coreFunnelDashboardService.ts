import type { Prisma } from '../../../generated/prisma/client';
import { evaluatePaymentCoverage, readPaymentCoverageSources } from '../payments/paymentCoverage';
import type { PaymentCoverage } from '../payments/paymentTypes';
import { isNarrowedReportRequest } from '../reportContract/reportRequestFilters';
import { calendarLabelFilter, isReportCalendarDate, reportingTimestampFilter, zonedDateString } from '../reportContract/reportCalendar';
import { readOptionalReportRange } from '../reportContract/reportDateRange';
import { createHash } from 'node:crypto';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import {
  CANONICAL_ATTRIBUTION_MODEL_VERSION,
  SOURCE_ATTRIBUTION_MODEL,
} from '../attribution/attributionModels';
import { percentChange } from '../money/percentChange';
import { buildFxRateLookupKey, FxRateService, type FxRateLookup, type FxRateResolution } from '../money/fxRateService';
import { arePeriodsComparable, incomparablePeriodsWarning } from '../reportContract/reportProvenance';
import { resolveComparisonRange } from '../reportContract/reportRanges';
import { buildMissingFxRateWarnings, buildProvisionalFxRateWarnings, mergeReportDataWarnings, type MissingFxRateWarningInput } from '../reportContract/reportDataWarnings';
import { paymentProviderDbToSlug, paymentProviderSlugToDb, paymentProviderSlugs, type PaymentProviderSlug } from '../payments/paymentTypes';
import type { AudienceProviderSlug } from '../socialAudienceTypes';
import { SocialAudienceService } from '../socialAudience/socialAudienceService';
import { TelegramTrackingService } from '../telegram/telegramTrackingService';
import { audienceMovementSourceKey, buildAudienceMovementDays, hasCompleteAudienceMovement, summarizeAudienceMovementStatus, toAudienceMovementObservation, type AudienceMovementObservation, type AudienceMovementStatus } from '../audienceMovementPolicy';
import { metricRatio } from '../reportMetricPolicy';
import type { AdPlatformSlug, ReportDataWarning, ReportingProvenance } from '../types';
import type { CrossFunnelSummary } from './crossFunnelTypes';
import { buildPaybackSignal, type PaybackAttributionQuality, type PaybackSignal, type PaybackSignalDailyInput } from './paybackSignal';
import { convertPaymentAmount, MoneyDecimal } from '../money/paymentMoney';
import { getTenantUserId, getTenantWorkspaceId, type AdPulseTenantScope } from '../workspace/workspaceTenant';

export type CoreFunnelGroupBy = 'day' | 'week' | 'month';
export type CoreFunnelStageKey = 'spend' | 'intentSignals' | 'audience' | 'payments';
export type CoreFunnelValueType = 'money' | 'count';
export type CoreFunnelInsightType = 'positive' | 'warning';

export type DateRange = {
  start: string;
  end: string;
};

type ResolvedRanges = {
  current: DateRange;
  previous: DateRange | null;
};

type CoreFunnelComparisonMode = 'previousPeriod' | 'previousDay' | 'none';

export type MetricAggregateRow = {
  date: string;
  source: string;
  /** Null when the spend has no exchange rate. The counts are still valid. */
  spend: number | null;
  linkClicks: number;
  /** Null when no platform reported conversions. */
  intentSignals: number | null;
  instagramProfileVisits: number;
};

type IntentAggregateRow = {
  date: string;
  source: string;
  metric: string;
  value: number;
};

type AudienceSnapshotRow = AudienceMovementObservation;

type RevenueAggregateRow = {
  date: string;
  source: string;
  value: number;
  exact?: Prisma.Decimal;
};

type RevenueFlowLinkRow = {
  date: string;
  source: string;
  target: string;
  value: number;
  exact?: Prisma.Decimal;
};

type RevenueReadResult = {
  flowLinks: RevenueFlowLinkRow[];
  revenueRows: RevenueAggregateRow[];
  coverageForRange?: (range: DateRange) => PaymentCoverage;
  chargeCountsByDate?: Map<string, number>;
  unconvertedDates?: string[];
  warnings?: ReportDataWarning[];
};

export type CoreFunnelFilters = {
  accountId?: string;
  accountIds?: string[];
  accountScopeKeys?: string[];
  audienceProviders?: AudienceProviderSlug[];
  audienceSourceIds?: string[];
  paymentProviders?: PaymentProviderSlug[];
  platform?: AdPlatformSlug;
  platforms?: AdPlatformSlug[];
};

export type CoreFunnelMetricLoadOptions = {
  allowReadMaintenance?: boolean;
  createConfigIfMissing?: boolean;
};

type PaymentRevenueRecord = {
  provider: string;
  externalPaymentId: string;
  amount: unknown;
  currency: string;
  occurredAt: Date;
  sourceType?: string | null;
  sourceLabel?: string | null;
};

type PaymentRefundRevenueRecord = {
  provider: string;
  externalPaymentId: string | null;
  amount: unknown;
  currency: string;
  occurredAt: Date;
  paymentRecord?: {
    provider: string;
    externalPaymentId: string;
    sourceType?: string | null;
    sourceLabel?: string | null;
  } | null;
};

type AttributedPaymentConversionRow = {
  source: string | null;
  conversionTime: Date;
  currency: string;
  revenueAmount: unknown;
  conversionEvent?: {
    purchase?: {
      provider: string;
      externalId: string;
    } | null;
  } | null;
};

type PurchaseAttributionTouchRow = {
  source?: string | null;
  sourcePlatform?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  adId?: string | null;
  adSetId?: string | null;
  externalCampaignId?: string | null;
};

type PurchaseRevenueRecord = {
  provider: string;
  externalId: string;
  amount: unknown;
  currency: string;
  occurredAt: Date;
  attributedTouch?: PurchaseAttributionTouchRow | null;
  attributionCredits?: Array<{
    model: string;
    touch?: PurchaseAttributionTouchRow | null;
  }>;
};

type ConvertibleMoneyRow = {
  amount: unknown;
  currency: string;
  occurredAt: Date;
};

type StageAccumulator = {
  value: number;
  breakdown: Map<string, number>;
  exact?: Prisma.Decimal;
  hasData: boolean;
};

/** not_connected: the workspace has no ad account, so there is no spend to miss. */
export type CoreFunnelAdDataStatus = 'complete' | 'partial' | 'unavailable' | 'not_connected';

export type MetricAggregateResult = {
  rows: MetricAggregateRow[];
  /** Coverage of spend. */
  status: CoreFunnelAdDataStatus;
  /** Coverage of clicks and conversions, which need no exchange rate. Same as `status` when absent. */
  countStatus?: CoreFunnelAdDataStatus;
  warnings: ReportDataWarning[];
  provenance?: ReportingProvenance;
};

/** Ad spend, clicks and intent signals. Reports own these figures, so the funnel asks them. */
export type CoreFunnelMetricReader = {
  loadMetricAggregates(scope: AdPulseTenantScope, range: DateRange, filters?: CoreFunnelFilters, options?: CoreFunnelMetricLoadOptions): Promise<MetricAggregateResult>;
};

/** Workspace settings and first-party audience data. */
export type CoreFunnelDataSource = {
  getReportingTimezone?(scope: AdPulseTenantScope): Promise<string>;
  getProjectCurrency(scope: AdPulseTenantScope): Promise<string>;
  hasAdIntegrations(scope: AdPulseTenantScope): Promise<boolean>;
  hasPaymentIntegrations(scope: AdPulseTenantScope): Promise<boolean>;
  loadIntentAggregates(scope: AdPulseTenantScope, range: DateRange): Promise<IntentAggregateRow[]>;
  loadAudienceSnapshots(scope: AdPulseTenantScope, range: DateRange, filters?: CoreFunnelFilters): Promise<AudienceSnapshotRow[]>;
};

type CoreFunnelRevenueReader = {
  loadDailyRevenue(scope: AdPulseTenantScope, input: { paymentProviders?: PaymentProviderSlug[]; range: DateRange; targetCurrency: string; timezone?: string }): Promise<RevenueAggregateRow[]>;
  loadDailyRevenueWithFlowLinks?(scope: AdPulseTenantScope, input: { paymentProviders?: PaymentProviderSlug[]; range: DateRange; targetCurrency: string; timezone?: string }): Promise<RevenueReadResult>;
};

type CoreFunnelCrossFunnelReader = {
  getSummary(scope: AdPulseTenantScope, input: { range: DateRange; targetCurrency: string; timezone?: string; paymentProviders?: PaymentProviderSlug[] }): Promise<CrossFunnelSummary>;
};

export type CoreFunnelStage = {
  key: CoreFunnelStageKey;
  label: string;
  type: CoreFunnelValueType;
  /** Null when the source could not be read. Zero is a known zero. */
  value: number | null;
  /** Null when comparison is off or that period could not be read. */
  previousValue: number | null;
  changePercent: number | null;
  status: 'complete' | 'partial' | 'unavailable';
  hasData: boolean;
  breakdown: Array<{ source: string; value: number }>;
};

export type CoreFunnelTimeseriesPoint = {
  date: string;
  /** Null when ad data could not be read. */
  spend: number | null;
  /** Null when ad data could not be read. */
  intentSignals: number | null;
  audience: number | null;
  payments: number | null;
  netCashPerIntentSignal: number | null;
};

type TimeseriesTotals = Record<CoreFunnelStageKey, number> & { date: string; exactPayments?: Prisma.Decimal };

export type CoreFunnelFlowLink = {
  sourceStage: CoreFunnelStageKey;
  targetStage: CoreFunnelStageKey;
  source: string;
  target: string;
  value: number;
};

export type CoreFunnelDashboardResponse = {
  currency: string;
  dateRange: DateRange;
  /** Null when comparison is off. */
  comparisonRange: DateRange | null;
  cashAvailability?: { current: PaymentCoverage; comparison: PaymentCoverage | null };
  stages: CoreFunnelStage[];
  comparisonTimeseries: CoreFunnelTimeseriesPoint[];
  timeseries: CoreFunnelTimeseriesPoint[];
  flowLinks: CoreFunnelFlowLink[];
  crossFunnel?: CrossFunnelSummary;
  paybackSignal?: PaybackSignal;
  audienceMovement: {
    status: AudienceMovementStatus;
    newAudience: number | null;
    audienceLoss: number | null;
    netAudienceChange: number | null;
    openingAudience: number | null;
    endingAudience: number | null;
  };
  ratios: {
    costPerIntentSignal: number | null;
    costPerNetAudienceGrowth: number | null;
    netCashPerIntentSignal: number | null;
    cashToSpend: number | null;
    netAudienceGrowthPerIntentSignal: number | null;
    netCashPerNetAudienceGrowth: number | null;
  };
  comparisonRatios: CoreFunnelDashboardResponse['ratios'] | null;
  populations: { adsMatchCash: boolean; adsMatchAudience: boolean; cashMatchesAudience: boolean };
  insights: Array<{ type: CoreFunnelInsightType; message: string }>;
  /** Spend and intent signals need this. Cash and audience have their own sources. */
  adData: {
    current: CoreFunnelAdDataStatus;
    comparison: CoreFunnelAdDataStatus | null;
    provenance?: ReportingProvenance;
    comparisonProvenance?: ReportingProvenance;
  };
  warnings?: ReportDataWarning[];
};

const notAttributedPaymentSourceSuffix = ':not_attributed';
const unattributedPaymentSources = new Set(['direct', 'not_attributed', 'unattributed', 'unknown']);
const genericAttributionPlatforms = new Set(['web', 'ios', 'android']);
const genericPaymentRecordSources = new Set(['app', 'checkout', 'payment_link', 'payment_system', 'paddle_transaction', 'store']);
const purchaseAttributionModelPriority = ['last_click', 'community_aware', 'last_touch', 'first_touch', 'linear'];
const paymentProviderDbSlugMap: Record<string, string> = paymentProviderDbToSlug;
const paymentProviderSlugSet = new Set<string>(paymentProviderSlugs);

function cleanStringArray(values?: string[]) {
  return Array.from(new Set((values || []).map((value) => value.trim()).filter(Boolean)));
}

function normalizeCoreFunnelFilters(input: CoreFunnelFilters): CoreFunnelFilters {
  const platforms = cleanStringArray(input.platforms) as AdPlatformSlug[];
  const accountIds = cleanStringArray([input.accountId, ...(input.accountIds || [])].filter((value): value is string => Boolean(value)));

  return {
    ...(input.platform ? { platform: input.platform } : {}),
    ...(platforms.length > 0 ? { platforms } : {}),
    ...(accountIds.length === 1 ? { accountId: accountIds[0] } : {}),
    ...(accountIds.length > 1 ? { accountIds } : {}),
    ...(input.accountScopeKeys ? { accountScopeKeys: cleanStringArray(input.accountScopeKeys) } : {}),
    audienceProviders: cleanStringArray(input.audienceProviders) as AudienceProviderSlug[],
    audienceSourceIds: cleanStringArray(input.audienceSourceIds),
    paymentProviders: cleanStringArray(input.paymentProviders) as PaymentProviderSlug[],
  };
}

function hasCoreFunnelFilters(filters: CoreFunnelFilters) {
  return Boolean(
    filters.platform
    || (filters.platforms && filters.platforms.length > 0)
    || filters.accountId
    || (filters.accountIds && filters.accountIds.length > 0)
    || filters.accountScopeKeys
    || (filters.audienceProviders && filters.audienceProviders.length > 0)
    || (filters.audienceSourceIds && filters.audienceSourceIds.length > 0)
    || (filters.paymentProviders && filters.paymentProviders.length > 0),
  );
}

function buildRevenueReadInput(range: DateRange, targetCurrency: string, filters: CoreFunnelFilters) {
  return {
    range,
    targetCurrency,
    ...(filters.paymentProviders && filters.paymentProviders.length > 0 ? { paymentProviders: filters.paymentProviders } : {}),
  };
}

function buildPaymentProviderStorageFilter(providers?: PaymentProviderSlug[]) {
  return providers && providers.length > 0
    ? Array.from(new Set(providers.flatMap((provider) => [provider, paymentProviderSlugToDb[provider]])))
    : undefined;
}

function normalizeCurrencyCode(value: string) {
  return value.trim().toUpperCase();
}

function buildTenantScope(tenantId: string) {
  return `t_${createHash('sha256').update(tenantId).digest('hex').slice(0, 16)}`;
}

function scopeTenantValue(tenantId: string, value: string, maxLength = 500) {
  const prefix = `${buildTenantScope(tenantId)}:`;
  return `${prefix}${value}`.slice(0, maxLength);
}

function unscopeTenantValue(tenantId: string, value: string) {
  const prefix = `${buildTenantScope(tenantId)}:`;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

function parseDate(value: string) {
  if (!isReportCalendarDate(value)) {
    return null;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toDateKey(value: Date) {
  return value.toISOString().slice(0, 10);
}

function addDays(value: string, days: number) {
  const parsed = parseDate(value);
  if (!parsed) {
    throw new BadRequestError('Invalid core funnel date range');
  }

  parsed.setUTCDate(parsed.getUTCDate() + days);
  return toDateKey(parsed);
}

function diffInclusiveDays(startDate: string, endDate: string) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end || start > end) {
    throw new BadRequestError('Invalid core funnel date range');
  }

  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

function listDateRangeDays(range: DateRange) {
  const totalDays = diffInclusiveDays(range.start, range.end);
  return Array.from({ length: totalDays }, (_, index) => addDays(range.start, index));
}

function resolveDefaultCurrentRange(now: Date, timezone: string): DateRange {
  const end = zonedDateString(now, timezone);
  return {
    start: addDays(end, -29),
    end,
  };
}

function resolveRanges(input: { startDate?: string; endDate?: string; comparisonMode?: CoreFunnelComparisonMode }, now: Date, timezone: string): ResolvedRanges {
  const current = readOptionalReportRange(input.startDate, input.endDate, 'for the core funnel')
    || resolveDefaultCurrentRange(now, timezone);
  if (input.comparisonMode === 'none') {
    return { current, previous: null };
  }

  return { current, previous: resolveComparisonRange(current, input.comparisonMode === 'previousDay' ? 'PREVIOUS_DAY' : 'PREVIOUS_PERIOD') };
}

function isInRange(date: string, range: DateRange) {
  return date >= range.start && date <= range.end;
}

function getWeekBucket(date: string) {
  const parsed = parseDate(date);
  if (!parsed) {
    return date;
  }

  const day = parsed.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  parsed.setUTCDate(parsed.getUTCDate() + offset);
  return toDateKey(parsed);
}

function getBucketDate(date: string, groupBy: CoreFunnelGroupBy) {
  if (groupBy === 'month') {
    return `${date.slice(0, 7)}-01`;
  }

  if (groupBy === 'week') {
    return getWeekBucket(date);
  }

  return date;
}

function buildEmptyTimeseries(range: DateRange, groupBy: CoreFunnelGroupBy) {
  const points = new Map<string, TimeseriesTotals>();
  listDateRangeDays(range).forEach((date) => {
    const bucketDate = getBucketDate(date, groupBy);
    if (!points.has(bucketDate)) {
      points.set(bucketDate, {
        date: bucketDate,
        spend: 0,
        intentSignals: 0,
        audience: 0,
        payments: 0,
      });
    }
  });

  return points;
}

function createAccumulator(): StageAccumulator {
  return {
    value: 0,
    breakdown: new Map<string, number>(),
    hasData: false,
  };
}

function addToAccumulator(accumulator: StageAccumulator, source: string, value: number) {
  accumulator.value = new MoneyDecimal(accumulator.value).plus(value).toNumber();
  accumulator.breakdown.set(source, new MoneyDecimal(accumulator.breakdown.get(source) ?? 0).plus(value).toNumber());
  if (value !== 0) {
    accumulator.hasData = true;
  }
}

function addTimeseriesValue(points: Map<string, TimeseriesTotals>, groupBy: CoreFunnelGroupBy, date: string, key: CoreFunnelStageKey, value: number) {
  const bucketDate = getBucketDate(date, groupBy);
  const point = points.get(bucketDate);
  if (!point) {
    return;
  }

  point[key] = key === 'payments' ? new MoneyDecimal(point[key]).plus(value).toNumber() : point[key] + value;
}

function breakdownToArray(breakdown: Map<string, number>, precision: number | null = 2) {
  return Array.from(breakdown.entries())
    .map(([source, value]) => ({ source, value: precision === null ? value : new MoneyDecimal(value).toDecimalPlaces(precision).toNumber() }))
    .filter((row) => row.value !== 0)
    .sort((left, right) => Math.abs(right.value) - Math.abs(left.value) || left.source.localeCompare(right.source));
}

type StageCoverage = { current: CoreFunnelAdDataStatus; previous: CoreFunnelAdDataStatus | null; comparable: boolean };

function buildStage(input: {
  key: CoreFunnelStageKey;
  label: string;
  type: CoreFunnelValueType;
  current: StageAccumulator;
  previous: StageAccumulator | null;
  status?: StageCoverage;
  hasDataOverride?: boolean;
}): CoreFunnelStage {
  const currentUnavailable = input.status?.current === 'unavailable';
  const previousUnavailable = input.status?.previous === 'unavailable';

  return {
    key: input.key,
    label: input.label,
    type: input.type,
    value: currentUnavailable ? null : input.current.value,
    previousValue: input.previous && !previousUnavailable ? input.previous.value : null,
    status: currentUnavailable ? 'unavailable' : input.status?.current === 'partial' ? 'partial' : 'complete',
    changePercent: input.previous && (input.status?.comparable ?? true) ? percentChange(input.current.value, input.previous.value, 1) : null,
    hasData: input.hasDataOverride ?? (input.current.hasData || Boolean(input.previous?.hasData)),
    breakdown: currentUnavailable ? [] : breakdownToArray(input.current.breakdown, null),
  };
}

function isGrowing(current: number, previous: number) {
  return current > previous;
}

function isFlatOrDown(current: number, previous: number) {
  return current <= previous;
}

function buildDiagnosticInsights(input: {
  current: Record<CoreFunnelStageKey, number>;
  previous: Record<CoreFunnelStageKey, number>;
  ratios: CoreFunnelDashboardResponse['ratios'];
  previousRatios: CoreFunnelDashboardResponse['ratios'];
  visibleStages: Set<CoreFunnelStageKey>;
  /** False when either period lacks ad data. Spend and intent signals then say nothing about a trend. */
  hasCompleteAdData: boolean;
}) {
  const insights: CoreFunnelDashboardResponse['insights'] = [];
  const spendUp = input.hasCompleteAdData && isGrowing(input.current.spend, input.previous.spend);
  const intentUp = isGrowing(input.current.intentSignals, input.previous.intentSignals);
  const audienceUp = isGrowing(input.current.audience, input.previous.audience);
  const paymentsUp = isGrowing(input.current.payments, input.previous.payments);

  if (spendUp && input.visibleStages.has('intentSignals') && isFlatOrDown(input.current.intentSignals, input.previous.intentSignals)) {
    insights.push({ type: 'warning', message: 'Spend increased but intent signals did not increase.' });
  }

  if (input.visibleStages.has('intentSignals') && input.visibleStages.has('audience') && intentUp && isFlatOrDown(input.current.audience, input.previous.audience)) {
    insights.push({ type: 'warning', message: 'Intent signals increased, but audience growth stayed flat.' });
  }

  if (input.visibleStages.has('audience') && input.visibleStages.has('payments') && audienceUp && isFlatOrDown(input.current.payments, input.previous.payments)) {
    insights.push({ type: 'warning', message: 'Audience/community grew but payments did not follow.' });
  }

  if (input.visibleStages.has('payments') && spendUp && input.current.payments < input.previous.payments) {
    insights.push({ type: 'warning', message: 'Spend increased while payments decreased.' });
  }

  const spendChange = percentChange(input.current.spend, input.previous.spend, 1);
  const paymentsChange = percentChange(input.current.payments, input.previous.payments, 1);
  if (input.hasCompleteAdData && input.visibleStages.has('payments') && paymentsUp && paymentsChange !== null && (spendChange === null || paymentsChange > spendChange)) {
    insights.push({ type: 'positive', message: 'Payments grew faster than spend.' });
  }

  if (input.visibleStages.has('intentSignals') && input.visibleStages.has('audience') && intentUp && input.current.audience === input.previous.audience) {
    insights.push({ type: 'warning', message: 'Intent signals are growing, but net audience growth is flat.' });
  }

  if (input.visibleStages.has('audience') && input.visibleStages.has('payments') && audienceUp && input.current.payments === input.previous.payments) {
    insights.push({ type: 'warning', message: 'Net audience growth increased, but net cash is flat.' });
  }

  // A change that rounds to 0.0% is not an improvement worth reporting.
  const ratioChange = (key: 'costPerIntentSignal' | 'cashToSpend' | 'netCashPerIntentSignal') => percentChange(input.ratios[key], input.previousRatios[key], 1) ?? 0;
  if (ratioChange('costPerIntentSignal') < 0) {
    insights.push({ type: 'positive', message: 'Cost per intent signal improved.' });
  }

  if (ratioChange('cashToSpend') > 0) {
    insights.push({ type: 'positive', message: 'Net cash per unit of ad spend improved.' });
  }

  if (ratioChange('netCashPerIntentSignal') > 0) {
    insights.push({ type: 'positive', message: 'Net cash per intent signal improved.' });
  }

  return insights;
}

/**
 * Which stages describe the same population. Cash and audience have no ad account, and spend and intent signals have no payment
 * provider or audience source, so a filter on one side leaves the other side whole.
 */
function resolveFunnelPopulations(filters: CoreFunnelFilters) {
  const isAdFiltered = isNarrowedReportRequest(filters);
  const isCashFiltered = Boolean(filters.paymentProviders?.length);
  const isAudienceFiltered = Boolean(filters.audienceProviders?.length || filters.audienceSourceIds?.length);
  return {
    isAdFiltered,
    adsMatchCash: !isAdFiltered && !isCashFiltered,
    adsMatchAudience: !isAdFiltered && !isAudienceFiltered,
    cashMatchesAudience: !isCashFiltered && !isAudienceFiltered,
  };
}

function buildRatios(
  input: Record<CoreFunnelStageKey, number>,
  populations: ReturnType<typeof resolveFunnelPopulations>,
  known: Record<CoreFunnelStageKey, boolean>,
): CoreFunnelDashboardResponse['ratios'] {
  const ratio = (numerator: CoreFunnelStageKey, denominator: CoreFunnelStageKey, matching = true) => matching
    ? metricRatio(known[numerator] ? input[numerator] : null, known[denominator] ? input[denominator] : null)
    : null;
  return {
    costPerIntentSignal: ratio('spend', 'intentSignals'),
    costPerNetAudienceGrowth: ratio('spend', 'audience', populations.adsMatchAudience),
    netCashPerIntentSignal: ratio('payments', 'intentSignals', populations.adsMatchCash),
    cashToSpend: ratio('payments', 'spend', populations.adsMatchCash),
    netAudienceGrowthPerIntentSignal: ratio('audience', 'intentSignals', populations.adsMatchAudience),
    netCashPerNetAudienceGrowth: ratio('payments', 'audience', populations.cashMatchesAudience),
  };
}

function resolvePaybackAttributionQuality(crossFunnel: CrossFunnelSummary | null): PaybackAttributionQuality {
  switch (crossFunnel?.confidence) {
    case 'direct':
      return 'strong';
    case 'probable':
      return 'partial';
    case 'directional':
      return 'weak';
    default:
      return 'none';
  }
}

function buildCorePaybackDailyRows(
  points: CoreFunnelTimeseriesPoint[],
  movementDays: ReturnType<typeof buildAudienceMovementDays>,
  chargeCounts?: Map<string, number>,
): PaybackSignalDailyInput[] {
  return points.map((point, index) => ({
    date: point.date,
    adSpend: point.spend,
    newAudience: movementDays[index].newAudience,
    audienceLoss: movementDays[index].audienceLoss,
    netAudienceChange: movementDays[index].netAudienceChange,
    paymentsCount: point.payments === null || !chargeCounts ? null : chargeCounts.get(point.date) ?? 0,
    netRevenue: point.payments,
  }));
}

function normalizeSource(value: string | null | undefined, fallback: string) {
  const normalized = value?.trim().toLowerCase().replace(/\s+/g, '_');
  return normalized || fallback;
}

function normalizePaymentProvider(value: string | null | undefined) {
  const raw = value?.trim();
  if (!raw) {
    return 'payments';
  }

  const dbSlug = paymentProviderDbSlugMap[raw.toUpperCase()];
  if (dbSlug) {
    return dbSlug;
  }

  const normalized = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (paymentProviderSlugSet.has(normalized)) {
    return normalized;
  }

  if (normalized === 'app_store' || normalized === 'apple_app_store') {
    return 'apple_iap';
  }

  return normalized || 'payments';
}

function isAttributedPaymentSource(value: string | null | undefined) {
  const normalized = normalizeSource(value, 'direct');
  return !unattributedPaymentSources.has(normalized);
}

function buildNotAttributedPaymentSource(provider: string) {
  return `${provider}${notAttributedPaymentSourceSuffix}`;
}

function buildPaymentKey(provider: string | null | undefined, externalPaymentId: string | null | undefined) {
  const normalizedExternalPaymentId = externalPaymentId?.trim();
  return normalizedExternalPaymentId
    ? `${normalizePaymentProvider(provider)}:${normalizedExternalPaymentId}`
    : null;
}

function buildExternalPaymentIdCandidates(userId: string, externalPaymentIds: string[]) {
  const rawByCandidate = new Map<string, string>();

  externalPaymentIds.forEach((externalPaymentId) => {
    const scopedExternalPaymentId = scopeTenantValue(userId, externalPaymentId);
    rawByCandidate.set(externalPaymentId, externalPaymentId);
    rawByCandidate.set(scopedExternalPaymentId, externalPaymentId);
  });

  return {
    candidates: Array.from(rawByCandidate.keys()),
    rawByCandidate,
  };
}

function resolveRawExternalPaymentId(externalPaymentId: string | null | undefined, rawByCandidate: Map<string, string>) {
  const normalized = externalPaymentId?.trim();
  return normalized ? rawByCandidate.get(normalized) || normalized : null;
}

function resolvePurchaseExternalPaymentId(userId: string, externalPaymentId: string, rawByCandidate: Map<string, string>) {
  return resolveRawExternalPaymentId(externalPaymentId, rawByCandidate) || unscopeTenantValue(userId, externalPaymentId);
}

function normalizeAttributedPaymentSource(source: string | null | undefined) {
  return isAttributedPaymentSource(source) ? normalizeSource(source, 'not_attributed') : 'not_attributed';
}

function setPreferredPaymentSource(sourceByPaymentKey: Map<string, string>, paymentKey: string | null, source: string | null | undefined) {
  if (!paymentKey) {
    return;
  }

  const normalizedSource = normalizeAttributedPaymentSource(source);
  const currentSource = sourceByPaymentKey.get(paymentKey);
  if (!currentSource || (!isAttributedPaymentSource(currentSource) && isAttributedPaymentSource(normalizedSource))) {
    sourceByPaymentKey.set(paymentKey, normalizedSource);
  }
}

function inferTouchSourceFromClickIds(touch: PurchaseAttributionTouchRow) {
  if (touch.gclid) return 'google';
  if (touch.fbclid) return 'meta';
  if (touch.ttclid) return 'tiktok';
  if (touch.msclkid) return 'microsoft';

  return null;
}

function resolveTouchAttributionSource(touch: PurchaseAttributionTouchRow | null | undefined) {
  if (!touch) {
    return null;
  }

  const source = normalizeSource(touch.source, '');
  if (source) {
    return source;
  }

  const inferredSource = inferTouchSourceFromClickIds(touch);
  if (inferredSource) {
    return inferredSource;
  }

  const sourcePlatform = normalizeSource(touch.sourcePlatform, '');
  if (sourcePlatform && !genericAttributionPlatforms.has(sourcePlatform)) {
    return sourcePlatform;
  }

  return touch.adId || touch.adSetId || touch.externalCampaignId ? 'attributed' : null;
}

function comparePurchaseAttributionCredits(left: { model: string }, right: { model: string }) {
  const leftIndex = purchaseAttributionModelPriority.indexOf(left.model);
  const rightIndex = purchaseAttributionModelPriority.indexOf(right.model);
  const leftRank = leftIndex === -1 ? purchaseAttributionModelPriority.length : leftIndex;
  const rightRank = rightIndex === -1 ? purchaseAttributionModelPriority.length : rightIndex;

  return leftRank - rightRank || left.model.localeCompare(right.model);
}

function resolvePurchaseAttributionSource(purchase: Pick<PurchaseRevenueRecord, 'attributedTouch' | 'attributionCredits'>) {
  const primarySource = resolveTouchAttributionSource(purchase.attributedTouch);
  if (primarySource) {
    return primarySource;
  }

  const credits = [...(purchase.attributionCredits || [])].sort(comparePurchaseAttributionCredits);
  for (const credit of credits) {
    const source = resolveTouchAttributionSource(credit.touch);
    if (source) {
      return source;
    }
  }

  return null;
}

function getPaymentBucketSource(input: { provider: string; externalPaymentId: string }, attributedPaymentKeys: Set<string>) {
  const provider = normalizePaymentProvider(input.provider);
  const paymentKey = buildPaymentKey(provider, input.externalPaymentId);

  return paymentKey && attributedPaymentKeys.has(paymentKey)
    ? provider
    : buildNotAttributedPaymentSource(provider);
}

function isConcretePaymentRecordSource(source: string) {
  return Boolean(source)
    && isAttributedPaymentSource(source)
    && !source.includes('unattributed')
    && !source.includes('unknown')
    && !genericPaymentRecordSources.has(source)
    && !paymentProviderSlugSet.has(source);
}

function getPaymentRecordFlowSource(input: { sourceType?: string | null; sourceLabel?: string | null }) {
  const sourceType = normalizeSource(input.sourceType, '');
  if (isConcretePaymentRecordSource(sourceType)) {
    return sourceType;
  }

  if (sourceType && !genericPaymentRecordSources.has(sourceType)) {
    return null;
  }

  const sourceLabel = normalizeSource(input.sourceLabel, '');
  if (isConcretePaymentRecordSource(sourceLabel)) {
    return sourceLabel;
  }

  return null;
}

/**
 * The one source of a payment in the flow. Attribution goes first, then what the payment record says about itself.
 * A payment never gets two sources, because each link carries its full amount and the sale would be counted twice.
 */
function getPaymentFlowSource(input: { provider: string; externalPaymentId: string | null | undefined; sourceType?: string | null; sourceLabel?: string | null }, sourceByPaymentKey: Map<string, string>, attributedPaymentKeys: Set<string>) {
  const paymentKey = buildPaymentKey(input.provider, input.externalPaymentId);
  if (paymentKey && attributedPaymentKeys.has(paymentKey)) {
    return normalizeSource(sourceByPaymentKey.get(paymentKey), 'not_attributed');
  }
  return getPaymentRecordFlowSource(input) || 'not_attributed';
}

function addRevenueBucket(target: Map<string, RevenueAggregateRow>, date: string, source: string, value: Prisma.Decimal) {
  if (!value.isFinite()) {
    return;
  }

  const key = `${date}:${source}`;
  const current = target.get(key) || { date, source, value: 0 };
  current.exact = (current.exact ?? new MoneyDecimal(0)).plus(value);
  current.value = current.exact.toNumber();
  target.set(key, current);
}

function addRevenueFlowLink(target: Map<string, RevenueFlowLinkRow>, date: string, source: string, linkTarget: string, value: Prisma.Decimal) {
  if (!value.isFinite()) {
    return;
  }

  const key = `${date}:${source}:${linkTarget}`;
  const current = target.get(key) || { date, source, target: linkTarget, value: 0 };
  current.exact = (current.exact ?? new MoneyDecimal(0)).plus(value);
  current.value = current.exact.toNumber();
  target.set(key, current);
}

/** The links of a period add up to its payments stage. A refund of an earlier sale can make a link negative. */
function buildPaymentFlowLinks(rows: RevenueFlowLinkRow[], range: DateRange): CoreFunnelFlowLink[] {
  const grouped = new Map<string, CoreFunnelFlowLink & { exact?: Prisma.Decimal }>();

  rows.forEach((row) => {
    if (!isInRange(row.date, range) || !Number.isFinite(row.value) || row.value === 0) {
      return;
    }

    const key = `${row.source}:${row.target}`;
    const current = grouped.get(key) || {
      sourceStage: 'audience' as const,
      targetStage: 'payments' as const,
      source: row.source,
      target: row.target,
      value: 0,
    };

    current.exact = (current.exact ?? new MoneyDecimal(0)).plus(row.exact ?? row.value);
    current.value = current.exact.toNumber();
    grouped.set(key, current);
  });

  return Array.from(grouped.values())
    .map(({ exact: _exact, ...link }) => link)
    .filter((link) => link.value !== 0)
    .sort((left, right) => right.value - left.value || left.source.localeCompare(right.source) || left.target.localeCompare(right.target));
}

async function convertMoneyRows<T extends ConvertibleMoneyRow>(items: T[], targetCurrency: string, fxRateService: Pick<FxRateService, 'getRates'>) {
  const target = normalizeCurrencyCode(targetCurrency);
  const lookups: FxRateLookup[] = items.map((item) => ({
    date: item.occurredAt.toISOString().slice(0, 10),
    baseCurrency: normalizeCurrencyCode(item.currency),
    quoteCurrency: target,
  }));
  const provisional: FxRateResolution[] = [];
  const rates = await fxRateService.getRates(lookups, {
    allowMissing: true,
    // The funnel is always a live view.
    allowOutage: true,
    onProvisional: (resolution) => provisional.push(resolution),
  });
  const converted: Array<T & { convertedAmount: Prisma.Decimal }> = [];
  const missing: Array<MissingFxRateWarningInput & { occurredAt: Date }> = [];

  items.forEach((item) => {
    const date = item.occurredAt.toISOString().slice(0, 10);
    const baseCurrency = normalizeCurrencyCode(item.currency);
    const key = buildFxRateLookupKey({
      date,
      baseCurrency,
      quoteCurrency: target,
    });
    const rate = baseCurrency === target ? 1 : rates.get(key) ?? NaN;

    if (!Number.isFinite(rate) || rate <= 0) {
      missing.push({ date, sourceCurrency: baseCurrency, targetCurrency: target, occurredAt: item.occurredAt });
      return;
    }

    converted.push({
      ...item,
      convertedAmount: convertPaymentAmount(item.amount, rate),
    });
  });

  return { converted, missing, provisional };
}

async function getWorkspaceReportingTimezone(scope: AdPulseTenantScope) {
  const config = await prisma.reportConfig.findFirst({
    where: { userId: getTenantUserId(scope), workspaceId: getTenantWorkspaceId(scope) },
    select: { timezone: true },
  });
  return config?.timezone || 'UTC';
}

export class PrismaCoreFunnelDataSource implements CoreFunnelDataSource {
  getReportingTimezone = getWorkspaceReportingTimezone;

  async getProjectCurrency(scope: AdPulseTenantScope) {
    const userId = getTenantUserId(scope);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferredCurrency: true },
    });

    return user?.preferredCurrency?.trim().toUpperCase() || 'EUR';
  }

  async hasAdIntegrations(scope: AdPulseTenantScope) {
    const userId = getTenantUserId(scope);
    const workspaceId = getTenantWorkspaceId(scope);
    const count = await prisma.platformConnection.count({
      where: {
        userId,
        workspaceId,
        status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] },
      },
    });

    return count > 0;
  }

  async hasPaymentIntegrations(scope: AdPulseTenantScope) {
    const userId = getTenantUserId(scope);
    const workspaceId = getTenantWorkspaceId(scope);
    const count = await prisma.paymentIntegration.count({
      where: {
        userId,
        workspaceId,
        status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] },
      },
    });

    return count > 0;
  }

  async loadIntentAggregates(scope: AdPulseTenantScope, range: DateRange) {
    const userId = getTenantUserId(scope);
    const workspaceId = getTenantWorkspaceId(scope);
    const telegramRows = await prisma.telegramDailyAggregate.groupBy({
      by: ['date', 'dimensionKey'],
      where: {
        userId,
        workspaceId,
        metricKey: 'BOT_STARTS',
        date: calendarLabelFilter(range),
      },
      _sum: { metricValue: true },
    });

    const byDate = new Map<string, { workspace: number | null; chats: number }>();
    for (const row of telegramRows) {
      const date = toDateKey(row.date);
      const daily = byDate.get(date) ?? { workspace: null, chats: 0 };
      if (row.dimensionKey === 'all') daily.workspace = row._sum.metricValue;
      else daily.chats += row._sum.metricValue ?? 0;
      byDate.set(date, daily);
    }
    return [...byDate].map(([date, count]) => ({
      date,
      source: 'telegram_bot_started',
      metric: 'telegram_bot_started',
      value: count.workspace ?? count.chats,
    }));
  }

  async loadAudienceSnapshots(scope: AdPulseTenantScope, range: DateRange, filters: CoreFunnelFilters = {}) {
    const providers = filters.audienceProviders ?? [];
    const socialProviders = providers.filter((provider) => provider !== 'telegram');
    const social = new SocialAudienceService();
    const telegram = new TelegramTrackingService();
    const [socialSources, telegramSources] = await Promise.all([
      !providers.length || socialProviders.length ? social.getSelectedSourceMetadata(scope, { providers: socialProviders }) : [],
      !providers.length || providers.includes('telegram') ? telegram.getAudienceSourceMetadata(scope) : [],
    ]);
    const selected = (sources: typeof socialSources) => sources.filter((source) => source.isSelected
      && (!filters.audienceSourceIds?.length || filters.audienceSourceIds.includes(source.selectionId)));
    const selectedSocial = selected(socialSources);
    const selectedTelegram = selected(telegramSources);
    const [socialRows, telegramRows] = await Promise.all([
      selectedSocial.length ? social.getDailyAudienceRows(scope, {
        dateFrom: range.start, dateTo: range.end, allowReadMaintenance: false,
        sourceConnectionIds: selectedSocial.map((source) => source.selectionId),
      }) : [],
      selectedTelegram.length ? telegram.getDailyAudienceRows(scope, {
        dateFrom: range.start, dateTo: range.end,
        chatConnectionIds: selectedTelegram.map((source) => source.selectionId),
      }) : [],
    ]);

    // Register selected sources even when they have no observations.
    return [
      ...[...selectedSocial, ...selectedTelegram].map((source) => ({
        date: addDays(range.start, -1), source: source.provider, sourceKey: audienceMovementSourceKey(source),
        cumulativeValue: null, deltaValue: null,
      })),
      ...socialRows.map(toAudienceMovementObservation),
      ...telegramRows.map(toAudienceMovementObservation),
    ];
  }
}

export class PaymentRevenueReader implements CoreFunnelRevenueReader {
  constructor(private readonly fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService()) {}

  async loadDailyRevenue(scope: AdPulseTenantScope, input: { paymentProviders?: PaymentProviderSlug[]; range: DateRange; targetCurrency: string; timezone?: string }) {
    return (await this.loadDailyRevenueWithFlowLinks(scope, input)).revenueRows;
  }

  async loadDailyRevenueWithFlowLinks(scope: AdPulseTenantScope, input: { paymentProviders?: PaymentProviderSlug[]; range: DateRange; targetCurrency: string; timezone?: string }): Promise<RevenueReadResult> {
    const userId = getTenantUserId(scope);
    const workspaceId = getTenantWorkspaceId(scope);
    const timezone = input.timezone ?? await getWorkspaceReportingTimezone(scope);
    const interval = reportingTimestampFilter(input.range, timezone);
    const providerFilter = input.paymentProviders && input.paymentProviders.length > 0 ? input.paymentProviders : undefined;
    const purchaseProviderFilter = buildPaymentProviderStorageFilter(providerFilter);
    const coverageSources = await readPaymentCoverageSources({ userId, workspaceId }, interval, providerFilter);
    const [payments, refunds] = await Promise.all([
      prisma.paymentRecord.findMany({
        where: {
          userId,
          workspaceId,
          ...(providerFilter ? { provider: { in: providerFilter } } : {}),
          occurredAt: interval,
        },
        select: {
          provider: true,
          externalPaymentId: true,
          amount: true,
          currency: true,
          occurredAt: true,
          sourceType: true,
          sourceLabel: true,
        },
      }) as Promise<PaymentRevenueRecord[]>,
      prisma.paymentRefund.findMany({
        where: {
          state: 'SETTLED',
          userId,
          workspaceId,
          ...(providerFilter ? { provider: { in: providerFilter } } : {}),
          occurredAt: interval,
        },
        select: {
          provider: true,
          externalPaymentId: true,
          amount: true,
          currency: true,
          occurredAt: true,
          paymentRecord: {
            select: {
              provider: true,
              externalPaymentId: true,
              sourceType: true,
              sourceLabel: true,
            },
          },
        },
      }) as Promise<PaymentRefundRevenueRecord[]>,
    ]);
    const externalPaymentIds = Array.from(new Set([
      ...payments.map((payment) => payment.externalPaymentId),
      ...refunds.map((refund) => refund.paymentRecord?.externalPaymentId || refund.externalPaymentId),
    ].filter((value): value is string => Boolean(value?.trim()))));
    const { candidates: externalPaymentIdCandidates, rawByCandidate } = buildExternalPaymentIdCandidates(userId, externalPaymentIds);
    // The payment IDs already limit these reads. A date limit would lose the source of a sale that is refunded later.
    const [attributedRows, purchaseRows] = externalPaymentIdCandidates.length > 0 ? await Promise.all([
      prisma.attributedConversion.findMany({
        where: {
          projectId: userId,
          workspaceId,
          attributionModel: SOURCE_ATTRIBUTION_MODEL,
          attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION,
          conversionEvent: {
            purchase: {
              externalId: { in: externalPaymentIdCandidates },
              ...(purchaseProviderFilter ? { provider: { in: purchaseProviderFilter } } : {}),
            },
          },
        },
        select: {
          source: true,
          conversionTime: true,
          currency: true,
          revenueAmount: true,
          conversionEvent: {
            select: {
              purchase: {
                select: {
                  provider: true,
                  externalId: true,
                },
              },
            },
          },
        },
      }) as Promise<AttributedPaymentConversionRow[]>,
      prisma.adPulsePurchase.findMany({
        where: {
          ...(purchaseProviderFilter ? { provider: { in: purchaseProviderFilter } } : {}),
          externalId: { in: externalPaymentIdCandidates },
          OR: [
            { tenantId: userId },
            { userId },
          ],
          workspaceId,
        },
        select: {
          provider: true,
          externalId: true,
          amount: true,
          currency: true,
          occurredAt: true,
          attributedTouch: {
            select: {
              source: true,
              sourcePlatform: true,
              gclid: true,
              fbclid: true,
              ttclid: true,
              msclkid: true,
              adId: true,
              adSetId: true,
              externalCampaignId: true,
            },
          },
          attributionCredits: {
            select: {
              model: true,
              touch: {
                select: {
                  source: true,
                  sourcePlatform: true,
                  gclid: true,
                  fbclid: true,
                  ttclid: true,
                  msclkid: true,
                  adId: true,
                  adSetId: true,
                  externalCampaignId: true,
                },
              },
            },
          },
        },
      }) as Promise<PurchaseRevenueRecord[]>,
    ]) : [[], []];
    const sourceByPaymentKey = new Map<string, string>();
    attributedRows.forEach((row) => {
      const rawExternalPaymentId = resolveRawExternalPaymentId(row.conversionEvent?.purchase?.externalId, rawByCandidate);
      const paymentKey = buildPaymentKey(row.conversionEvent?.purchase?.provider, rawExternalPaymentId);
      setPreferredPaymentSource(sourceByPaymentKey, paymentKey, row.source);
    });
    purchaseRows.forEach((row) => {
      const rawExternalPaymentId = resolvePurchaseExternalPaymentId(userId, row.externalId, rawByCandidate);
      const paymentKey = buildPaymentKey(row.provider, rawExternalPaymentId);
      setPreferredPaymentSource(sourceByPaymentKey, paymentKey, resolvePurchaseAttributionSource(row));
    });
    const attributedPaymentKeys = new Set(Array.from(sourceByPaymentKey.entries())
      .filter(([, source]) => isAttributedPaymentSource(source))
      .map(([paymentKey]) => paymentKey));
    const [paymentConversion, refundConversion] = await Promise.all([
      convertMoneyRows(payments, input.targetCurrency, this.fxRateService),
      convertMoneyRows(refunds, input.targetCurrency, this.fxRateService),
    ]);
    const convertedPayments = paymentConversion.converted;
    const convertedRefunds = refundConversion.converted;
    const rowsByDateAndSource = new Map<string, RevenueAggregateRow>();
    const flowLinksByDateSourceAndTarget = new Map<string, RevenueFlowLinkRow>();

    const chargeCountsByDate = new Map<string, number>();
    const refundCountsByDate = new Map<string, number>();
    const countMovement = (counts: Map<string, number>, date: string) => counts.set(date, (counts.get(date) ?? 0) + 1);
    convertedPayments.forEach((payment) => {
      const date = zonedDateString(payment.occurredAt, timezone);
      countMovement(chargeCountsByDate, date);
      const target = getPaymentBucketSource(payment, attributedPaymentKeys);
      addRevenueBucket(
        rowsByDateAndSource,
        date,
        target,
        payment.convertedAmount,
      );
      addRevenueFlowLink(
        flowLinksByDateSourceAndTarget,
        date,
        getPaymentFlowSource(payment, sourceByPaymentKey, attributedPaymentKeys),
        target,
        payment.convertedAmount,
      );
    });

    convertedRefunds.forEach((refund) => {
      const provider = refund.paymentRecord?.provider || refund.provider;
      const externalPaymentId = refund.paymentRecord?.externalPaymentId || refund.externalPaymentId;
      const date = zonedDateString(refund.occurredAt, timezone);
      countMovement(refundCountsByDate, date);
      const target = externalPaymentId
        ? getPaymentBucketSource({ provider, externalPaymentId }, attributedPaymentKeys)
        : buildNotAttributedPaymentSource(normalizePaymentProvider(provider));
      addRevenueBucket(
        rowsByDateAndSource,
        date,
        target,
        refund.convertedAmount.negated(),
      );
      addRevenueFlowLink(
        flowLinksByDateSourceAndTarget,
        date,
        getPaymentFlowSource({
          provider,
          externalPaymentId,
          sourceType: refund.paymentRecord?.sourceType,
          sourceLabel: refund.paymentRecord?.sourceLabel,
        }, sourceByPaymentKey, attributedPaymentKeys),
        target,
        refund.convertedAmount.negated(),
      );
    });

    const observedProvidersByDate = new Map<string, Set<string>>();
    for (const { occurredAt, provider } of [...payments, ...refunds]) {
      const date = zonedDateString(occurredAt, timezone);
      const providers = observedProvidersByDate.get(date) ?? new Set<string>();
      providers.add(provider);
      observedProvidersByDate.set(date, providers);
    }
    const unconvertedDates = [...paymentConversion.missing, ...refundConversion.missing].map(({ occurredAt }) => zonedDateString(occurredAt, timezone));
    const countInRange = (counts: Map<string, number>, range: DateRange) => [...counts].reduce((sum, [date, count]) => isInRange(date, range) ? sum + count : sum, 0);
    return {
      flowLinks: Array.from(flowLinksByDateSourceAndTarget.values()),
      revenueRows: Array.from(rowsByDateAndSource.values()),
      unconvertedDates,
      chargeCountsByDate,
      coverageForRange: (range) => evaluatePaymentCoverage(coverageSources, range, timezone,
        countInRange(chargeCountsByDate, range) + countInRange(refundCountsByDate, range),
        unconvertedDates.filter((date) => isInRange(date, range)).length,
        [...observedProvidersByDate].flatMap(([date, providers]) => isInRange(date, range) ? [...providers] : [])),


      warnings: [
        ...buildMissingFxRateWarnings([...paymentConversion.missing, ...refundConversion.missing], 'payments or refunds were'),
        ...buildProvisionalFxRateWarnings([...paymentConversion.provisional, ...refundConversion.provisional]),
      ],
    };
  }
}

export class CoreFunnelDashboardService {
  private readonly metricReader: CoreFunnelMetricReader;
  private readonly crossFunnelReader: CoreFunnelCrossFunnelReader | null;
  private readonly dataSource: CoreFunnelDataSource;
  private readonly revenueReader: CoreFunnelRevenueReader;
  private readonly now: () => Date;

  constructor(dependencies: {
    metricReader: CoreFunnelMetricReader;
    /** Null leaves the cross-funnel summary out of the answer. */
    crossFunnelReader: CoreFunnelCrossFunnelReader | null;
    dataSource?: CoreFunnelDataSource;
    revenueReader?: CoreFunnelRevenueReader;
    now?: () => Date;
  }) {
    this.metricReader = dependencies.metricReader;
    this.crossFunnelReader = dependencies.crossFunnelReader;
    this.dataSource = dependencies.dataSource ?? new PrismaCoreFunnelDataSource();
    this.revenueReader = dependencies.revenueReader ?? new PaymentRevenueReader();
    this.now = dependencies.now ?? (() => new Date());
  }

  async getDashboard(scope: AdPulseTenantScope, input: { accountId?: string; accountIds?: string[]; accountScopeKeys?: string[]; allowReadMaintenance?: boolean; audienceProviders?: AudienceProviderSlug[]; audienceSourceIds?: string[]; comparisonMode?: CoreFunnelComparisonMode; createConfigIfMissing?: boolean; endDate?: string; groupBy?: CoreFunnelGroupBy; paymentProviders?: PaymentProviderSlug[]; platform?: AdPlatformSlug; platforms?: AdPlatformSlug[]; startDate?: string }): Promise<CoreFunnelDashboardResponse> {
    const groupBy = input.groupBy || 'day';
    if (!['day', 'week', 'month'].includes(groupBy)) {
      throw new BadRequestError('Invalid core funnel groupBy');
    }

    if (input.comparisonMode && !['previousPeriod', 'previousDay', 'none'].includes(input.comparisonMode)) {
      throw new BadRequestError('Invalid core funnel comparisonMode');
    }

    const timezone = await this.dataSource.getReportingTimezone?.(scope) ?? 'UTC';
    const ranges = resolveRanges(input, this.now(), timezone);
    const { current: currentRange, previous: previousRange } = ranges;
    const loadStart = previousRange && previousRange.start < currentRange.start ? previousRange.start : currentRange.start;
    const loadRange = {
      start: loadStart,
      end: ranges.current.end,
    };
    const audienceLookbackRange = {
      start: addDays(loadStart, -1),
      end: ranges.current.end,
    };
    // Ad reports accept at most 31 days per read, so each period is its own request.
    const metricRanges = previousRange ? [currentRange, previousRange] : [currentRange];
    const filters = normalizeCoreFunnelFilters(input);
    const dataFilters = hasCoreFunnelFilters(filters) ? filters : undefined;

    const [currency, hasAdIntegrations, hasPaymentIntegrations, metricResults, intentRows, audienceSnapshots] = await Promise.all([
      this.dataSource.getProjectCurrency(scope),
      this.dataSource.hasAdIntegrations(scope),
      this.dataSource.hasPaymentIntegrations(scope),
      Promise.all(metricRanges.map((range) => this.metricReader.loadMetricAggregates(scope, range, dataFilters, {
        allowReadMaintenance: input.allowReadMaintenance,
        createConfigIfMissing: input.createConfigIfMissing,
      }))),
      this.dataSource.loadIntentAggregates(scope, loadRange),
      this.dataSource.loadAudienceSnapshots(scope, audienceLookbackRange, dataFilters),
    ]);
    const [currentAds, previousAds = null] = metricResults;
    const metricRows = metricResults.flatMap((result) => result.rows);
    const readStatus = (status: CoreFunnelAdDataStatus): CoreFunnelAdDataStatus => (
      status === 'unavailable' && !hasAdIntegrations ? 'not_connected' : status
    );
    const areAdPeriodsRead = !previousAds || (currentAds!.status !== 'unavailable' && previousAds.status !== 'unavailable');
    const adStatus: StageCoverage = {
      current: readStatus(currentAds!.status),
      previous: previousAds && readStatus(previousAds.status),
      comparable: !previousAds || (areAdPeriodsRead && arePeriodsComparable(currentAds!.warnings, previousAds.warnings)),
    };
    // Clicks and conversions need no exchange rate, so a missing one does not affect them.
    const withoutRates = (warnings: ReportDataWarning[]) => warnings.filter(({ code }) => code !== 'missing_fx_rate');
    const countStatusOf = (result: MetricAggregateResult) => result.countStatus ?? result.status;
    const countStatus = (result: MetricAggregateResult, range: DateRange) => {
      const status = readStatus(countStatusOf(result));
      return status === 'not_connected' && !isNarrowedReportRequest(filters)
        && intentRows.some((row) => isInRange(row.date, range)) ? 'complete' : status;
    };
    const intentStatus: StageCoverage = {
      current: countStatus(currentAds!, currentRange),
      previous: previousAds && previousRange && countStatus(previousAds, previousRange),
      comparable: !previousAds || (countStatusOf(currentAds!) !== 'unavailable' && countStatusOf(previousAds) !== 'unavailable'
        && arePeriodsComparable(withoutRates(currentAds!.warnings), withoutRates(previousAds.warnings))),
    };
    const hasCompleteCurrentAds = adStatus.current === 'complete';
    const hasCompletePreviousAds = adStatus.previous === 'complete';
    const revenueReadInput = { ...buildRevenueReadInput(loadRange, currency, filters), timezone };
    const revenueReadResult: RevenueReadResult = this.revenueReader.loadDailyRevenueWithFlowLinks
      ? await this.revenueReader.loadDailyRevenueWithFlowLinks(scope, revenueReadInput)
      : { revenueRows: await this.revenueReader.loadDailyRevenue(scope, revenueReadInput), flowLinks: [] };
    const crossFunnel = this.crossFunnelReader
      ? await this.crossFunnelReader.getSummary(scope, {
          range: ranges.current, targetCurrency: currency, timezone,
          ...(filters.paymentProviders?.length ? { paymentProviders: filters.paymentProviders } : {}),
        })
      : null;
    const revenueRows = revenueReadResult.revenueRows;
    const revenueFlowLinks = revenueReadResult.flowLinks;

    const currentSpend = createAccumulator();
    const previousSpend = createAccumulator();
    const currentIntent = createAccumulator();
    const previousIntent = createAccumulator();
    const currentAudience = createAccumulator();
    const previousAudience = createAccumulator();
    const currentPayments = createAccumulator();
    const previousPayments = createAccumulator();
    const comparisonTimeseries = previousRange ? buildEmptyTimeseries(previousRange, groupBy) : new Map<string, TimeseriesTotals>();
    const isInPreviousRange = (date: string) => previousRange !== null && isInRange(date, previousRange);
    const timeseries = buildEmptyTimeseries(ranges.current, groupBy);
    const paybackTimeseries = buildEmptyTimeseries(ranges.current, 'day');

    metricRows.forEach((row) => {
      const intentEntries = [
        { source: 'link_clicks', value: row.linkClicks },
        { source: 'ad_conversions', value: row.intentSignals },
        { source: 'instagram_profile_visits', value: row.instagramProfileVisits },
      ].filter((entry): entry is { source: string; value: number } => entry.value !== null);

      if (isInRange(row.date, ranges.current)) {
        if (row.spend !== null) {
          addToAccumulator(currentSpend, row.source, row.spend);
          addTimeseriesValue(timeseries, groupBy, row.date, 'spend', row.spend);
          addTimeseriesValue(paybackTimeseries, 'day', row.date, 'spend', row.spend);
        }
        intentEntries.forEach((entry) => {
          addToAccumulator(currentIntent, entry.source, entry.value);
          addTimeseriesValue(timeseries, groupBy, row.date, 'intentSignals', entry.value);
        });
      }

      if (isInPreviousRange(row.date)) {
        if (row.spend !== null) {
          addToAccumulator(previousSpend, row.source, row.spend);
          addTimeseriesValue(comparisonTimeseries, groupBy, row.date, 'spend', row.spend);
        }
        intentEntries.forEach((entry) => addToAccumulator(previousIntent, entry.source, entry.value));
        intentEntries.forEach((entry) => addTimeseriesValue(comparisonTimeseries, groupBy, row.date, 'intentSignals', entry.value));
      }
    });

    const populations = resolveFunnelPopulations(filters);
    // Bot starts have no ad account, so they cannot be part of the intent signals of a selected one.
    (populations.isAdFiltered ? [] : intentRows).forEach((row) => {
      if (isInRange(row.date, ranges.current)) {
        addToAccumulator(currentIntent, row.metric || row.source, row.value);
        addTimeseriesValue(timeseries, groupBy, row.date, 'intentSignals', row.value);
      }

      if (isInPreviousRange(row.date)) {
        addToAccumulator(previousIntent, row.metric || row.source, row.value);
        addTimeseriesValue(comparisonTimeseries, groupBy, row.date, 'intentSignals', row.value);
      }
    });

    const audienceSources = new Map(audienceSnapshots.map((row) => [row.sourceKey ?? row.source, row.source]));
    const addAudiencePeriod = (range: DateRange, accumulator: StageAccumulator, points: Map<string, TimeseriesTotals>) => {
      const days = buildAudienceMovementDays(audienceSnapshots, listDateRangeDays(range), audienceSources);
      for (const day of days) {
        for (const row of day.rows) {
          if (row.netAudienceChange === null) continue;
          addToAccumulator(accumulator, row.source, row.netAudienceChange);
          addTimeseriesValue(points, groupBy, day.date, 'audience', row.netAudienceChange);
        }
      }
      return { days, status: summarizeAudienceMovementStatus(days.map((day) => day.status)) };
    };
    const currentMovement = addAudiencePeriod(currentRange, currentAudience, timeseries);
    const previousMovement = previousRange && addAudiencePeriod(previousRange, previousAudience, comparisonTimeseries);
    const audienceCoverage = (status: AudienceMovementStatus) => hasCompleteAudienceMovement(status) ? 'complete' : status as 'partial' | 'unavailable';
    const audienceStatus: StageCoverage = {
      current: audienceCoverage(currentMovement.status),
      previous: previousMovement && audienceCoverage(previousMovement.status),
      comparable: hasCompleteAudienceMovement(currentMovement.status) && Boolean(previousMovement && hasCompleteAudienceMovement(previousMovement.status)),
    };

    const addCash = (accumulator: StageAccumulator, row: RevenueAggregateRow) => {
      accumulator.hasData = true;
      accumulator.exact = (accumulator.exact ?? new MoneyDecimal(0)).plus(row.exact ?? row.value);
      accumulator.value = accumulator.exact.toNumber();
      accumulator.breakdown.set(row.source, new MoneyDecimal(accumulator.breakdown.get(row.source) ?? 0).plus(row.exact ?? row.value).toNumber());
    };
    const addCashPoint = (points: Map<string, TimeseriesTotals>, grouping: CoreFunnelGroupBy, row: RevenueAggregateRow) => {
      const point = points.get(getBucketDate(row.date, grouping));
      if (point) {
        point.exactPayments = (point.exactPayments ?? new MoneyDecimal(0)).plus(row.exact ?? row.value);
        point.payments = point.exactPayments.toNumber();
      }
    };
    revenueRows.forEach((row) => {
      if (isInRange(row.date, ranges.current)) {
        addCash(currentPayments, row);
        addCashPoint(timeseries, groupBy, row);
        addCashPoint(paybackTimeseries, 'day', row);
      }
      if (isInPreviousRange(row.date)) {
        addCash(previousPayments, row);
        addCashPoint(comparisonTimeseries, groupBy, row);
      }
    });

    const spendHasData = currentSpend.hasData || previousSpend.hasData;
    const intentHasData = currentIntent.hasData || previousIntent.hasData;
    const cashCoverage = revenueReadResult.coverageForRange;
    const currentCash = cashCoverage?.(ranges.current);
    const previousCash = previousRange && cashCoverage?.(previousRange);
    const legacyCashStatus = (range: DateRange, payments: StageAccumulator): CoreFunnelAdDataStatus => (
      !revenueReadResult.unconvertedDates?.some((date) => isInRange(date, range)) ? 'complete' : payments.hasData ? 'partial' : 'unavailable'
    );
    const cashStatus: StageCoverage = {
      current: currentCash ? currentCash.data === 'available' ? 'complete' : currentCash.data : legacyCashStatus(ranges.current, currentPayments),
      previous: previousRange && (previousCash ? previousCash.data === 'available' ? 'complete' : previousCash.data : legacyCashStatus(previousRange, previousPayments)),
      comparable: false,
    };
    cashStatus.comparable = cashStatus.current === 'complete' && (!cashStatus.previous || cashStatus.previous === 'complete');
    const stages: CoreFunnelStage[] = [];

    if (hasAdIntegrations || spendHasData) {
      stages.push(buildStage({ status: adStatus, key: 'spend', label: 'Ad Spend', type: 'money', current: currentSpend, previous: previousRange && previousSpend }));
    }
    if (intentHasData || intentStatus.current === 'unavailable') {
      stages.push(buildStage({ status: intentStatus, key: 'intentSignals', label: 'Intent signals', type: 'count', current: currentIntent, previous: previousRange && previousIntent }));
    }
    if (audienceSources.size > 0) {
      stages.push(buildStage({ status: audienceStatus, key: 'audience', label: 'Net audience growth', type: 'count', current: currentAudience, previous: previousRange && previousAudience }));
    }
    if (currentCash || hasPaymentIntegrations || currentPayments.hasData || previousPayments.hasData || cashStatus.current !== 'complete') {
      stages.push(buildStage({ status: cashStatus, key: 'payments', label: 'Net cash revenue', type: 'money', current: currentPayments, previous: previousRange && previousPayments, hasDataOverride: currentCash ? currentCash.data !== 'unavailable' : undefined }));
    }

    const currentTotals = {
      spend: currentSpend.value,
      intentSignals: currentIntent.value,
      audience: currentAudience.value,
      payments: currentPayments.value,
    } satisfies Record<CoreFunnelStageKey, number>;
    const previousTotals = {
      spend: previousSpend.value,
      intentSignals: previousIntent.value,
      audience: previousAudience.value,
      payments: previousPayments.value,
    } satisfies Record<CoreFunnelStageKey, number>;
    const hasCashSource = Boolean(currentCash || hasPaymentIntegrations || currentPayments.hasData || previousPayments.hasData);
    const ratios = buildRatios(currentTotals, populations, {
      spend: adStatus.current === 'complete',
      intentSignals: intentStatus.current === 'complete',
      audience: audienceStatus.current === 'complete',
      payments: hasCashSource && cashStatus.current === 'complete',
    });
    const previousRatios = buildRatios(previousTotals, populations, {
      spend: adStatus.previous === 'complete',
      intentSignals: intentStatus.previous === 'complete',
      audience: audienceStatus.previous === 'complete',
      payments: hasCashSource && cashStatus.previous === 'complete',
    });
    const visibleStages = new Set(stages.map((stage) => stage.key));
    if (intentStatus.current !== 'complete' || intentStatus.previous !== 'complete') visibleStages.delete('intentSignals');
    // Payments left out for a missing exchange rate would look like a fall in cash.
    if (!cashStatus.comparable) visibleStages.delete('payments');
    // A remark that joins two stages needs both to describe the same customers.
    if (!populations.adsMatchCash || !populations.cashMatchesAudience) visibleStages.delete('payments');
    if (!populations.adsMatchAudience || !audienceStatus.comparable) visibleStages.delete('audience');
    const toPoints = (points: Map<string, TimeseriesTotals>, range: DateRange, grouping: CoreFunnelGroupBy,
      status: CoreFunnelAdDataStatus | null, countStatus: CoreFunnelAdDataStatus | null, movementDays: typeof currentMovement.days): CoreFunnelTimeseriesPoint[] => {
      const datesByBucket = new Map<string, DateRange>();
      for (const date of listDateRangeDays(range)) {
        const bucket = getBucketDate(date, grouping);
        const first = datesByBucket.get(bucket)?.start ?? date;
        datesByBucket.set(bucket, { start: first, end: date });
      }
      const measuredAudienceBuckets = new Set(movementDays.filter((day) => day.netAudienceChange !== null).map((day) => getBucketDate(day.date, grouping)));
      return [...points.values()].map((point) => {
        const bucketCashStatus = cashCoverage?.(datesByBucket.get(point.date)!).data;
        const intentSignals = countStatus === 'unavailable' || countStatus === 'not_connected' ? null : point.intentSignals;
        return {
          date: point.date,
          spend: status === 'unavailable' || status === 'not_connected' ? null : point.spend,
          intentSignals,
          audience: measuredAudienceBuckets.has(point.date) ? point.audience : null,
          payments: bucketCashStatus === 'unavailable' ? null : point.payments,
          netCashPerIntentSignal: populations.adsMatchCash && countStatus === 'complete' && bucketCashStatus === 'available'
            ? metricRatio(point.payments, intentSignals)
            : null,
        };
      });
    };
    const comparisonTimeseriesPoints = previousRange ? toPoints(comparisonTimeseries, previousRange, groupBy, adStatus.previous, intentStatus.previous, previousMovement?.days ?? []) : [];
    const timeseriesPoints = toPoints(timeseries, currentRange, groupBy, adStatus.current, intentStatus.current, currentMovement.days);
    const paybackTimeseriesPoints = toPoints(paybackTimeseries, currentRange, 'day', adStatus.current, intentStatus.current, currentMovement.days);
    const warnings = mergeReportDataWarnings(
      ...metricResults.map((result) => result.warnings),
      adStatus.comparable ? [] : [incomparablePeriodsWarning],
      revenueReadResult.warnings || [],
      buildMissingFxRateWarnings(crossFunnel?.salesWithoutRate || [], 'tracked sales were'),
    );
    // Payback compares spend with all cash and audience, so part of the spend cannot stand for the whole.
    const isPaybackSpendWhole = hasCompleteCurrentAds;
    const paybackSignal = buildPaybackSignal({
      dateRange: ranges.current,
      currency,
      attributionQuality: resolvePaybackAttributionQuality(crossFunnel),
      daily: buildCorePaybackDailyRows(paybackTimeseriesPoints, currentMovement.days, revenueReadResult.chargeCountsByDate),
      hasSpendData: isPaybackSpendWhole,
      isSpendIncomplete: !isPaybackSpendWhole,
      audienceMovementStatus: currentMovement.status,
      openingAudience: currentMovement.days[0]?.openingAudience,
      spendMatchesAudience: populations.adsMatchAudience,
      spendMatchesCash: populations.adsMatchCash,
      cashMatchesAudience: populations.cashMatchesAudience,
      hasPaymentData: (currentCash || currentPayments.hasData) && cashStatus.current === 'complete',
      hasMeasuredPayments: currentCash ? currentCash.data !== 'unavailable' : currentPayments.hasData,
    });

    return {
      currency,
      dateRange: ranges.current,
      comparisonRange: ranges.previous,
      stages,
      comparisonTimeseries: comparisonTimeseriesPoints,
      timeseries: timeseriesPoints,
      flowLinks: buildPaymentFlowLinks(revenueFlowLinks, ranges.current),
      ...(currentCash ? { cashAvailability: { current: currentCash, comparison: previousCash ?? null } } : {}),
      ...(crossFunnel ? { crossFunnel } : {}),
      paybackSignal,
      audienceMovement: {
        status: currentMovement.status,
        newAudience: paybackSignal.metrics.newAudience,
        audienceLoss: paybackSignal.metrics.audienceLoss,
        netAudienceChange: paybackSignal.metrics.netAudienceChange,
        openingAudience: currentMovement.days[0]?.openingAudience ?? null,
        endingAudience: currentMovement.days.at(-1)?.endingAudience ?? null,
      },
      ratios,
      comparisonRatios: previousRange ? previousRatios : null,
      populations,
      insights: previousRange ? buildDiagnosticInsights({
        current: currentTotals,
        previous: previousTotals,
        ratios,
        previousRatios,
        visibleStages,
        hasCompleteAdData: hasCompleteCurrentAds && hasCompletePreviousAds,
      }) : [],
      adData: {
        current: adStatus.current,
        comparison: adStatus.previous,
        ...(currentAds!.provenance ? { provenance: currentAds!.provenance } : {}),
        ...(previousAds?.provenance ? { comparisonProvenance: previousAds.provenance } : {}),
      },
      ...(warnings.length ? { warnings } : {}),
    };
  }
}
