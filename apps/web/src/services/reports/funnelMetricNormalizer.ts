import { hasCompleteAudienceMovement, resolveAudienceMovement, summarizeAudienceMovementStatus } from '../../../../api/src/modules/adPulse/audienceMovementPolicy';
import { metricRatio } from '../../../../api/src/modules/adPulse/reportMetricPolicy';
import type { AudienceGrowthVsSpendResponse, AudienceGrowthVsSpendSeries, PaymentsReportResponse } from '../../lib/types';
import { countInclusiveDateRangeDays, parseReportDateValue } from '../../lib/reportDateRange';
import type { FunnelDailyRow } from './funnelImpactModels';

type BuildFunnelDailyRowsInput = {
  startDate: string;
  endDate: string;
  signalsResponse: AudienceGrowthVsSpendResponse | null;
  paymentsResponse: PaymentsReportResponse | null;
  fallbackCurrency?: string | null;
};

function addUtcDays(value: Date, days: number) {
  const next = new Date(value);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function toDateKey(value: Date) {
  return value.toISOString().slice(0, 10);
}

function buildDateRange(startDate: string, endDate: string) {
  const start = parseReportDateValue(startDate);
  const totalDays = countInclusiveDateRangeDays(startDate, endDate);

  if (!start || !Number.isFinite(totalDays) || totalDays <= 0) {
    return [];
  }

  return Array.from({ length: totalDays }, (_, index) => toDateKey(addUtcDays(start, index)));
}

function getRelevantSeries(series: AudienceGrowthVsSpendSeries[], type: AudienceGrowthVsSpendSeries['type'], aggregateKey: string) {
  const matchingSeries = series.filter((entry) => entry.type === type);
  const aggregateSeries = matchingSeries.filter((entry) => entry.key === aggregateKey);
  return aggregateSeries.length > 0 ? aggregateSeries : matchingSeries;
}

function hasAudienceMovementBreakdown(series: AudienceGrowthVsSpendSeries) {
  return series.data.some((point) => point.movementStatus != null || point.newAudience != null
    || point.audienceLoss != null || point.audienceGrowth != null);
}

function getRelevantAudienceSeries(series: AudienceGrowthVsSpendSeries[]) {
  const matchingSeries = series.filter((entry) => entry.type === 'audience_growth');
  const aggregateSeries = matchingSeries.filter((entry) => entry.key === 'audience_total');

  if (aggregateSeries.length === 0) {
    return matchingSeries;
  }

  if (aggregateSeries.some(hasAudienceMovementBreakdown)) {
    return aggregateSeries;
  }

  const detailedSourceSeries = matchingSeries.filter((entry) => entry.key !== 'audience_total' && hasAudienceMovementBreakdown(entry));
  return detailedSourceSeries.length > 0 ? detailedSourceSeries : aggregateSeries;
}

function collectSeriesDates(
  series: AudienceGrowthVsSpendSeries[],
  includePoint: (point: AudienceGrowthVsSpendSeries['data'][number]) => boolean = () => true,
) {
  return new Set(series.flatMap((entry) => entry.data.flatMap((point) => (includePoint(point) ? [point.date] : []))));
}

export function readAudienceSeriesMovement(point: AudienceGrowthVsSpendSeries['data'][number]) {
  const movement = resolveAudienceMovement({
    newAudience: point.newAudience,
    audienceLoss: point.audienceLoss,
    deltaValue: point.audienceGrowth ?? null,
    movementStatus: point.movementStatus,
  });
  return point.movementStatus === 'partial' && movement.status !== 'unavailable'
    ? { ...movement, status: 'partial' as const }
    : movement;
}

function buildDailyRow(currency: string, date: string): FunnelDailyRow {
  return {
    date,
    spend: null,
    newAudience: 0,
    audienceLoss: 0,
    netAudienceChange: 0,
    cashMeasured: false,
    paymentsCount: 0,
    grossRevenue: 0,
    refunds: 0,
    netRevenue: 0,
    currency,
  };
}

export function safeDivide(numerator: number, denominator: number | null | undefined) {
  return metricRatio(numerator, denominator ?? null);
}

export function countOverlappingFunnelDays({
  paymentsResponse,
  signalsResponse,
}: {
  paymentsResponse: PaymentsReportResponse | null;
  signalsResponse: AudienceGrowthVsSpendResponse | null;
}) {
  const spendDates = collectSeriesDates(getRelevantSeries(signalsResponse?.series || [], 'spend', 'spend_total'), (point) => point.value != null);
  const audienceDates = collectSeriesDates(getRelevantAudienceSeries(signalsResponse?.series ?? []),
    (point) => hasCompleteAudienceMovement(readAudienceSeriesMovement(point).status));
  const paymentDates = new Set((paymentsResponse?.points ?? [])
    .filter((point) => !point.availability || point.availability.data === 'available').map((point) => point.date));

  if (spendDates.size === 0 || audienceDates.size === 0 || paymentDates.size === 0) {
    return 0;
  }

  let overlappingDays = 0;
  spendDates.forEach((date) => {
    if (audienceDates.has(date) && paymentDates.has(date)) {
      overlappingDays += 1;
    }
  });

  return overlappingDays;
}

export function buildFunnelDailyRows({
  startDate,
  endDate,
  signalsResponse,
  paymentsResponse,
  fallbackCurrency,
}: BuildFunnelDailyRowsInput): FunnelDailyRow[] {
  const currency = paymentsResponse?.currency || signalsResponse?.currency || fallbackCurrency || 'EUR';
  const rowsByDate = new Map<string, FunnelDailyRow>(
    buildDateRange(startDate, endDate).map((date) => [date, buildDailyRow(currency, date)]),
  );
  const spendSeries = getRelevantSeries(signalsResponse?.series || [], 'spend', 'spend_total');
  const audienceSeries = getRelevantAudienceSeries(signalsResponse?.series || []);

  if (signalsResponse?.spendStatus !== 'unavailable'
    && (!paymentsResponse?.currency || !signalsResponse?.currency || paymentsResponse.currency === signalsResponse.currency)) {
    for (const series of spendSeries) {
      for (const point of series.data) {
        const row = rowsByDate.get(point.date);
        if (!row || point.value == null) continue;
        row.spend = (row.spend ?? 0) + point.value;

        const providerKey = series.provider || series.label;
        if (providerKey) {
          row.spendByProvider ??= {};
          row.spendByProvider[providerKey] = (row.spendByProvider[providerKey] ?? 0) + point.value;
        }
      }
    }
  }

  const statusesByDate = new Map<string, NonNullable<FunnelDailyRow['movementStatus']>[]>();
  const endingCounts = new Map<string, number>();
  audienceSeries.forEach((series) => {
    series.data.forEach((point) => {
      const row = rowsByDate.get(point.date);
      if (!row) {
        return;
      }

      const movement = readAudienceSeriesMovement(point);
      const statuses = statusesByDate.get(point.date) ?? [];
      statuses.push(movement.status);
      statusesByDate.set(point.date, statuses);
      row.newAudience += movement.newAudience ?? 0;
      row.audienceLoss += movement.audienceLoss ?? 0;
      row.netAudienceChange += movement.netAudienceChange ?? 0;

      const ending = point.audienceSize === undefined && signalsResponse?.audienceMetric === 'total' ? point.value : point.audienceSize;
      if (ending != null) {
        row.audienceTotal = (row.audienceTotal ?? 0) + ending;
        endingCounts.set(point.date, (endingCounts.get(point.date) ?? 0) + 1);
      }
    });
  });

  for (const [date, row] of rowsByDate) {
    const statuses = statusesByDate.get(date) ?? [];
    while (statuses.length < audienceSeries.length) statuses.push('unavailable');
    row.movementStatus = summarizeAudienceMovementStatus(statuses);
    if (endingCounts.get(date) !== audienceSeries.length) delete row.audienceTotal;
  }

  (paymentsResponse?.points || []).forEach((point) => {
    const row = rowsByDate.get(point.date);
    if (!row) {
      return;
    }

    row.cashMeasured = !point.availability || point.availability.data === 'available';
    row.paymentsCount = point.paymentCount;
    row.uniquePayers = point.unidentifiedPaymentCount === 0 ? point.uniquePayerCount : undefined;
    row.grossRevenue = point.grossReceived;
    row.refunds = point.refunds;
    row.netRevenue = point.netReceived;
  });

  return Array.from(rowsByDate.values());
}
