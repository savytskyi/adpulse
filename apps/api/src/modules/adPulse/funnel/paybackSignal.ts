import { MoneyDecimal } from '../money/paymentMoney';
import { metricRatio } from '../reportMetricPolicy';
import { hasCompleteAudienceMovement, resolveAudienceMovement, summarizeAudienceMovementStatus, type AudienceMovementStatus } from '../audienceMovementPolicy';

export type PaybackConfidence = 'none' | 'weak' | 'directional' | 'moderate' | 'strong';
export type PaybackStatus = 'not_enough_data' | 'not_visible_yet' | 'visible_after_growth' | 'leakage_risk';
export type PaybackAttributionQuality = 'none' | 'weak' | 'partial' | 'strong';

export type PaybackSignalDailyInput = {
  date: string;
  adSpend?: number | null;
  profileVisits?: number | null;
  newAudience?: number | null;
  audienceLoss?: number | null;
  netAudienceChange?: number | null;
  paymentsCount?: number | null;
  grossRevenue?: number | null;
  refunds?: number | null;
  netRevenue?: number | null;
};

export type PaybackSignalInput = {
  dateRange: { start: string; end: string };
  currency?: string | null;
  attributionQuality?: PaybackAttributionQuality | null;
  daily: PaybackSignalDailyInput[];
  hasSpendData?: boolean;
  /** Some or all ad spend could not be read. Costs and the payback ratio are then unknown. */
  isSpendIncomplete?: boolean;
  hasAudienceData?: boolean;
  audienceMovementStatus?: AudienceMovementStatus;
  openingAudience?: number | null;
  spendMatchesAudience?: boolean;
  spendMatchesCash?: boolean;
  cashMatchesAudience?: boolean;
  hasPaymentData?: boolean;
  hasMeasuredPayments?: boolean;
};

export type PaybackSignal = {
  paybackStatus: PaybackStatus;
  explanation: string;
  confidence: PaybackConfidence;
  directionalOnly: boolean;
  audienceMovementStatus: AudienceMovementStatus;
  metrics: {
    /** Null when ad spend could not be read in full. */
    totalSpend: number | null;
    newAudience: number | null;
    audienceLoss: number | null;
    netAudienceChange: number | null;
    paymentsCount: number | null;
    netRevenue: number | null;
    costPerProfileVisit: number | null;
    costPerNewAudienceMember: number | null;
    audienceChurnRate: number | null;
    audienceLeakageRate: number | null;
    directionalRevenuePerAudienceMember: number | null;
    paybackRatio: number | null;
    delayedPaymentSignal: {
      lagDays: number;
      targetMetric: 'netRevenue' | 'paymentsCount';
      afterGrowthAverage: number;
      baselineAverage: number;
      growthDayCount: number;
      targetActiveDays: number;
    } | null;
  };
  missingData: string[];
  supportingSignals: string[];
  caveats: string[];
};

type NormalizedPaybackRow = {
  date: string;
  adSpend: number;
  profileVisits: number;
  newAudience: number;
  audienceLoss: number;
  netAudienceChange: number;
  paymentsCount: number | null;
  grossRevenue: number;
  refunds: number;
  netRevenue: number;
};

type PaymentTrendSignal = {
  lagDays: number;
  targetMetric: 'netRevenue' | 'paymentsCount';
  growthDayCount: number;
  baselineDayCount: number;
  targetActiveDays: number;
  afterGrowthAverage: number;
  baselineAverage: number;
  score: number;
};

const paymentLagDays = [1, 3, 7, 14];
const MIN_COMPARISON_DAYS = 2;

function finiteNumber(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeMetric(value: number | null | undefined) {
  return finiteNumber(value) ?? 0;
}

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function formatMoney(value: number, currency?: string | null) {
  return new Intl.NumberFormat('en-IE', {
    currency: currency || 'EUR',
    style: 'currency',
  }).format(value);
}

function formatCount(value: number) {
  return new Intl.NumberFormat('en-IE', { maximumFractionDigits: 0 }).format(value);
}

function formatPercent(value: number) {
  return `${round(value * 100, value >= 0.1 ? 1 : 2)}%`;
}

function formatLagDays(value: number) {
  return value === 1 ? '1 day' : `${value} days`;
}

function normalizeRows(rows: PaybackSignalDailyInput[]): NormalizedPaybackRow[] {
  return [...rows]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((row) => {
      const movement = resolveAudienceMovement({ ...row, deltaValue: finiteNumber(row.netAudienceChange) });
      const grossRevenue = normalizeMetric(row.grossRevenue);
      const refunds = normalizeMetric(row.refunds);

      return {
        date: row.date,
        adSpend: normalizeMetric(row.adSpend),
        profileVisits: normalizeMetric(row.profileVisits),
        newAudience: movement.newAudience ?? 0,
        audienceLoss: movement.audienceLoss ?? 0,
        netAudienceChange: movement.netAudienceChange ?? 0,
        paymentsCount: finiteNumber(row.paymentsCount),
        grossRevenue,
        refunds,
        netRevenue: finiteNumber(row.netRevenue) ?? grossRevenue - refunds,
      };
    });
}

function sumBy<T>(items: T[], getValue: (item: T) => number) {
  return items.reduce((sum, item) => sum + getValue(item), 0);
}

function hasAnyFiniteValue(rows: PaybackSignalDailyInput[], keys: Array<keyof PaybackSignalDailyInput>) {
  return rows.some((row) => keys.some((key) => finiteNumber(row[key] as number | null | undefined) !== null));
}

function choosePaymentTarget(rows: NormalizedPaybackRow[]): PaymentTrendSignal['targetMetric'] {
  const totalNetRevenue = rows.reduce((total, row) => total.plus(row.netRevenue), new MoneyDecimal(0)).toNumber();
  return totalNetRevenue !== 0 ? 'netRevenue' : 'paymentsCount';
}

function getTargetValue(row: NormalizedPaybackRow, targetMetric: PaymentTrendSignal['targetMetric']) {
  return targetMetric === 'netRevenue' ? row.netRevenue : row.paymentsCount ?? 0;
}

function isGrowthDay(row: NormalizedPaybackRow) {
  return Math.max(row.newAudience, row.netAudienceChange, 0) > 0;
}

function findPaymentTrendAfterAudienceGrowth(rows: NormalizedPaybackRow[]): PaymentTrendSignal | null {
  const targetMetric = choosePaymentTarget(rows);
  if (targetMetric === 'paymentsCount' && rows.some((row) => row.paymentsCount === null)) return null;
  const candidates = paymentLagDays.flatMap((lagDays) => {
    const pairs = rows.slice(0, Math.max(0, rows.length - lagDays)).map((row, index) => {
      const targetValue = getTargetValue(rows[index + lagDays], targetMetric);
      return { isGrowth: isGrowthDay(row), targetValue };
    });
    const growthPairs = pairs.filter((pair) => pair.isGrowth);
    const baselinePairs = pairs.filter((pair) => !pair.isGrowth);
    const growthDayCount = growthPairs.length;
    const baselineDayCount = baselinePairs.length;
    const targetActiveDays = growthPairs.filter((pair) => pair.targetValue > 0).length;
    const afterGrowthTotal = sumBy(growthPairs, (pair) => pair.targetValue);
    const baselineTotal = sumBy(baselinePairs, (pair) => pair.targetValue);
    const afterGrowthAverage = growthDayCount > 0 ? afterGrowthTotal / growthDayCount : 0;
    const baselineAverage = baselineDayCount > 0 ? baselineTotal / baselineDayCount : 0;
    const absoluteLift = afterGrowthAverage - baselineAverage;
    const relativeLift = baselineAverage > 0 ? afterGrowthAverage / baselineAverage : afterGrowthAverage > 0 ? 2 : 0;

    if (growthDayCount < MIN_COMPARISON_DAYS || baselineDayCount < MIN_COMPARISON_DAYS || targetActiveDays < 2 || afterGrowthTotal <= 0 || absoluteLift <= 0 || relativeLift < 1.2) {
      return [];
    }

    return [{
      lagDays,
      targetMetric,
      growthDayCount,
      baselineDayCount,
      targetActiveDays,
      afterGrowthAverage,
      baselineAverage,
      score: relativeLift + growthDayCount / 10 + targetActiveDays / 10,
    } satisfies PaymentTrendSignal];
  });

  return candidates.sort((left, right) => right.score - left.score || left.lagDays - right.lagDays)[0] || null;
}

/** Payments after growth days can only be compared when some days had no growth. */
function hasQuietDaysToCompare(rows: NormalizedPaybackRow[]) {
  return paymentLagDays.some((lagDays) => {
    const sources = rows.slice(0, Math.max(0, rows.length - lagDays));
    const growthDays = sources.filter(isGrowthDay).length;
    return growthDays >= MIN_COMPARISON_DAYS && sources.length - growthDays >= MIN_COMPARISON_DAYS;
  });
}

function capConfidenceForLeakage(confidence: PaybackConfidence, leakageRate: number | null) {
  if (leakageRate === null || leakageRate < 0.5) {
    return confidence;
  }

  if (leakageRate >= 1) {
    return confidence === 'none' ? 'none' : 'weak';
  }

  if (confidence === 'strong') return 'moderate';
  if (confidence === 'moderate') return 'directional';
  return confidence;
}

function resolveVisiblePaybackConfidence(input: {
  attributionQuality: PaybackAttributionQuality;
  leakageRate: number | null;
  rowCount: number;
  trend: PaymentTrendSignal;
}) {
  let confidence: PaybackConfidence = 'directional';

  if (input.attributionQuality === 'partial' && input.rowCount >= 7 && input.trend.targetActiveDays >= 3) {
    confidence = 'moderate';
  }

  if (input.attributionQuality === 'strong') {
    confidence = input.rowCount >= 14 && input.trend.growthDayCount >= 4 && input.trend.targetActiveDays >= 4
      ? 'strong'
      : 'moderate';
  }

  if (input.attributionQuality === 'none') {
    confidence = 'weak';
  }

  return capConfidenceForLeakage(confidence, input.leakageRate);
}

function buildAttributionCaveat(attributionQuality: PaybackAttributionQuality) {
  if (attributionQuality === 'strong') {
    return null;
  }

  if (attributionQuality === 'partial') {
    return 'Payback signal is still directional because campaign-level attribution is partial.';
  }

  return 'Payback signal is directional because campaign-level attribution is weak.';
}

function buildMissingDataMessages(input: {
  hasAudienceData: boolean;
  audienceMovementStatus: AudienceMovementStatus;
  hasPaymentData: boolean;
  hasSpendData: boolean;
  totalNewAudience: number;
}) {
  return [
    !input.hasSpendData ? 'Ad spend data is missing for this range.' : null,
    input.audienceMovementStatus === 'unavailable' ? 'Audience movement data is missing for this range.' : null,
    input.audienceMovementStatus === 'partial' ? 'Audience movement coverage is incomplete for this range.' : null,
    !input.hasPaymentData ? 'Payment data is missing for this range.' : null,
    input.hasAudienceData && input.totalNewAudience <= 0 ? 'New audience is zero for this range, so per-member payback ratios are hidden.' : null,
    input.audienceMovementStatus === 'inferred' ? 'Acquisitions and losses include estimates from net movement.' : null,
  ].filter((message): message is string => Boolean(message));
}

function buildPaybackMetrics(input: {
  costPerNewAudience: number | null;
  costPerProfileVisit: number | null;
  leakageRate: number | null;
  churnRate: number | null;
  revenuePerAudienceMember: number | null;
  totalAudienceLoss: number;
  totalNetAudienceChange: number;
  totalNetRevenue: number | null;
  hasCompleteCash: boolean;
  hasAudienceData: boolean;
  spendMatchesCash: boolean;
  totalNewAudience: number;
  totalPayments: number | null;
  totalSpend: number | null;
  trend: PaymentTrendSignal | null;
}): PaybackSignal['metrics'] {
  return {
    totalSpend: input.totalSpend,
    newAudience: input.hasAudienceData ? input.totalNewAudience : null,
    audienceLoss: input.hasAudienceData ? input.totalAudienceLoss : null,
    netAudienceChange: input.hasAudienceData ? input.totalNetAudienceChange : null,
    paymentsCount: input.totalPayments,
    netRevenue: input.totalNetRevenue,
    costPerProfileVisit: input.costPerProfileVisit,
    costPerNewAudienceMember: input.costPerNewAudience,
    audienceChurnRate: input.churnRate,
    audienceLeakageRate: input.leakageRate,
    directionalRevenuePerAudienceMember: input.revenuePerAudienceMember,
    paybackRatio: input.hasCompleteCash && input.spendMatchesCash ? metricRatio(input.totalNetRevenue, input.totalSpend) : null,
    delayedPaymentSignal: input.trend ? {
      lagDays: input.trend.lagDays,
      targetMetric: input.trend.targetMetric,
      afterGrowthAverage: round(input.trend.afterGrowthAverage),
      baselineAverage: round(input.trend.baselineAverage),
      growthDayCount: input.trend.growthDayCount,
      targetActiveDays: input.trend.targetActiveDays,
    } : null,
  };
}

export function buildPaybackSignal(input: PaybackSignalInput): PaybackSignal {
  const rows = normalizeRows(input.daily);
  const attributionQuality = input.attributionQuality || 'none';
  const totalSpend = input.isSpendIncomplete ? null : sumBy(rows, (row) => row.adSpend);
  const totalProfileVisits = sumBy(rows, (row) => row.profileVisits);
  const totalNewAudience = sumBy(rows, (row) => row.newAudience);
  const totalAudienceLoss = sumBy(rows, (row) => row.audienceLoss);
  const totalNetAudienceChange = sumBy(rows, (row) => row.netAudienceChange);
  const totalPayments = rows.some((row) => row.paymentsCount !== null) ? sumBy(rows, (row) => row.paymentsCount ?? 0) : null;
  const totalNetRevenue = rows.reduce((total, row) => total.plus(row.netRevenue), new MoneyDecimal(0)).toNumber();
  const hasSpendData = input.hasSpendData ?? (totalSpend !== null && totalSpend > 0);
  const audienceMovementStatus = input.audienceMovementStatus ?? summarizeAudienceMovementStatus(input.daily.map((row) =>
    resolveAudienceMovement({ ...row, deltaValue: finiteNumber(row.netAudienceChange) }).status));
  const hasAudienceData = input.hasAudienceData !== false && hasCompleteAudienceMovement(audienceMovementStatus);
  const hasPaymentData = input.hasPaymentData ?? ((totalPayments ?? 0) > 0 || totalNetRevenue !== 0 || hasAnyFiniteValue(input.daily, ['paymentsCount', 'grossRevenue', 'refunds', 'netRevenue']));
  const costPerProfileVisit = hasSpendData ? metricRatio(totalSpend, totalProfileVisits) : null;
  const costPerNewAudience = hasAudienceData && hasSpendData && input.spendMatchesAudience !== false ? metricRatio(totalSpend, totalNewAudience) : null;
  const leakageRate = hasAudienceData ? metricRatio(totalAudienceLoss, totalNewAudience) : null;
  const hasMeasuredPayments = input.hasMeasuredPayments ?? hasPaymentData;
  const cashMatchesAudience = input.cashMatchesAudience !== false;
  const revenuePerAudienceMember = hasAudienceData && hasPaymentData && cashMatchesAudience ? metricRatio(totalNetRevenue, totalNewAudience) : null;
  const trend = hasAudienceData && hasPaymentData && cashMatchesAudience ? findPaymentTrendAfterAudienceGrowth(rows) : null;
  const metrics = buildPaybackMetrics({
    costPerNewAudience,
    costPerProfileVisit,
    leakageRate,
    churnRate: hasAudienceData ? metricRatio(totalAudienceLoss, input.openingAudience ?? null) : null,
    revenuePerAudienceMember,
    totalAudienceLoss,
    totalNetAudienceChange,
    totalNetRevenue: hasMeasuredPayments ? totalNetRevenue : null,
    hasCompleteCash: hasPaymentData && hasSpendData,
    hasAudienceData,
    spendMatchesCash: input.spendMatchesCash !== false,
    totalNewAudience,
    totalPayments: hasMeasuredPayments ? totalPayments : null,
    totalSpend,
    trend,
  });
  const missingData = buildMissingDataMessages({
    hasAudienceData,
    audienceMovementStatus,
    hasPaymentData,
    hasSpendData,
    totalNewAudience,
  });
  const supportingSignals = [
    costPerProfileVisit !== null ? `Cost per profile visit: ${formatMoney(costPerProfileVisit, input.currency)}.` : null,
    costPerNewAudience !== null ? `Cost per new audience member: ${formatMoney(costPerNewAudience, input.currency)}.` : null,
    hasAudienceData ? `Net audience change: ${totalNetAudienceChange > 0 ? '+' : ''}${formatCount(totalNetAudienceChange)}.` : null,
    leakageRate !== null ? `Audience leakage: ${formatPercent(leakageRate)} (losses divided by acquisitions).` : null,
    revenuePerAudienceMember !== null ? `Directional revenue per new audience member: ${formatMoney(revenuePerAudienceMember, input.currency)}.` : null,
    trend ? `Payment activity averaged ${trend.targetMetric === 'netRevenue' ? formatMoney(trend.afterGrowthAverage, input.currency) : formatCount(trend.afterGrowthAverage)} ${formatLagDays(trend.lagDays)} after growth days.` : null,
  ].filter((signal): signal is string => Boolean(signal));
  const caveats = [
    buildAttributionCaveat(attributionQuality),
    'This is not campaign-level ROAS and should not be treated as exact attribution.',
    totalProfileVisits <= 0 ? 'Profile visit data is unavailable or zero for this range.' : null,
  ].filter((caveat): caveat is string => Boolean(caveat));

  if (!hasSpendData || !hasAudienceData || !hasPaymentData || !cashMatchesAudience || input.spendMatchesAudience === false || input.spendMatchesCash === false || rows.length === 0) {
    return {
      paybackStatus: 'not_enough_data',
      explanation: 'Not enough spend, audience, and payment data to read audience payback yet.',
      confidence: 'none',
      directionalOnly: attributionQuality !== 'strong',
      metrics,
      audienceMovementStatus,
      missingData,
      supportingSignals,
      caveats,
    };
  }

  if (leakageRate !== null && leakageRate >= 1) {
    return {
      paybackStatus: 'leakage_risk',
      explanation: 'Audience growth is being offset by churn, so revenue payback is not reliable yet.',
      confidence: 'weak',
      directionalOnly: attributionQuality !== 'strong',
      metrics,
      audienceMovementStatus,
      missingData,
      supportingSignals,
      caveats,
    };
  }

  if (!trend && totalNewAudience > 0 && !hasQuietDaysToCompare(rows)) {
    return {
      paybackStatus: 'not_enough_data',
      explanation: 'This range cannot show whether audience growth brings later payments, because it has too few days without growth to compare with.',
      confidence: 'none',
      directionalOnly: attributionQuality !== 'strong',
      metrics,
      audienceMovementStatus,
      missingData,
      supportingSignals,
      caveats,
    };
  }

  if (!trend) {
    return {
      paybackStatus: 'not_visible_yet',
      explanation: totalNewAudience > 0
        ? 'Payments did not increase after the days when the audience grew.'
        : 'The audience did not grow in this range, so there is no growth to compare with payments.',
      confidence: 'weak',
      directionalOnly: attributionQuality !== 'strong',
      metrics,
      audienceMovementStatus,
      missingData,
      supportingSignals,
      caveats,
    };
  }

  return {
    paybackStatus: 'visible_after_growth',
    explanation: `Audience growth was followed by stronger payment activity ${formatLagDays(trend.lagDays)} later.`,
    confidence: resolveVisiblePaybackConfidence({
      attributionQuality,
      leakageRate,
      rowCount: rows.length,
      trend,
    }),
    directionalOnly: attributionQuality !== 'strong',
    metrics,
    audienceMovementStatus,
    missingData,
    supportingSignals,
    caveats,
  };
}
