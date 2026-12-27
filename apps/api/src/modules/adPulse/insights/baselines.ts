import { accumulateMetricValues, createMetricAccumulator, finalizeMoneyMetrics, mergeMetricAccumulators, scaleMetricAccumulator } from '../reportMetricPolicy';
import type { DateRange } from '../types';
import type {
  AggregateMetrics,
  AggregateWindow,
  DailyMetricRow,
  EntitySeries,
  EvaluatedEntity,
  InsightMetricDetails,
  InsightMetricName,
  MetricAccumulator,
  SelectedBaseline,
} from './types';
import { insightsConfig } from './config';
import { resolveLowerLevel } from './rowScope';
import { dayCount, listDateStrings, percentDelta, shiftDateString } from './math';

const METRIC_NAMES: InsightMetricName[] = [
  'spend',
  'impressions',
  'clicks',
  'conversions',
  'instagramFollows',
  'instagramProfileVisits',
  'revenue',
  'ctr',
  'cpc',
  'cpm',
  'cpa',
  'costPerInstagramFollow',
  'costPerInstagramProfileVisit',
  'roas',
  'frequency',
  'conversionRate',
];

type DatedRange = { range: DateRange; dates: string[] };

function withDates(start: string, end: string): DatedRange {
  const range = { start, end };
  return { range, dates: listDateStrings(range) };
}

function createAccumulator(): MetricAccumulator {
  return { ...createMetricAccumulator(), frequency: 0, frequencyCount: 0 };
}

function addRow(accumulator: MetricAccumulator, row: DailyMetricRow): void {
  accumulateMetricValues(accumulator, row);
  if (row.frequency !== null) {
    accumulator.frequency += row.frequency;
    accumulator.frequencyCount += 1;
  }
}

function mergeAccumulators(target: MetricAccumulator, source: MetricAccumulator): void {
  mergeMetricAccumulators(target, source);
  target.frequency += source.frequency;
  target.frequencyCount += source.frequencyCount;
}

function scaleAccumulator(source: MetricAccumulator, scaleFactor: number): MetricAccumulator {
  return {
    ...scaleMetricAccumulator(source, scaleFactor),
    frequency: source.frequency,
    frequencyCount: source.frequencyCount,
  };
}

function finalizeAccumulator(accumulator: MetricAccumulator): AggregateMetrics {
  return {
    ...finalizeMoneyMetrics(accumulator),
    frequency: accumulator.frequencyCount > 0 ? accumulator.frequency / accumulator.frequencyCount : null,
  };
}

function aggregateWindow(series: EntitySeries, { range, dates }: DatedRange): AggregateWindow {
  const totals = createAccumulator();
  let daysWithData = 0;

  for (const date of dates) {
    const bucket = series.daily.get(date);
    if (!bucket) {
      continue;
    }

    daysWithData += 1;
    mergeAccumulators(totals, bucket);
  }

  return {
    range,
    totalDays: dates.length,
    daysWithData,
    hasData: daysWithData > 0,
    totals,
    metrics: finalizeAccumulator(totals),
  };
}

function resolveLatestObservedDate(series: EntitySeries, { dates }: DatedRange): string | null {
  return dates.filter((date) => series.daily.has(date)).at(-1) ?? null;
}

function scaleWindow(window: AggregateWindow, totalDays: number): AggregateWindow {
  if (!window.hasData || window.daysWithData === 0 || window.daysWithData === totalDays) {
    return window;
  }

  const scaledTotals = scaleAccumulator(window.totals, totalDays / window.daysWithData);

  return {
    ...window,
    totalDays,
    totals: scaledTotals,
    metrics: finalizeAccumulator(scaledTotals),
  };
}

function pushToSeries(map: Map<string, EntitySeries>, key: string, metadata: Omit<EntitySeries, 'daily' | 'key'>, row: DailyMetricRow) {
  let series = map.get(key);
  if (!series) {
    series = {
      key,
      ...metadata,
      daily: new Map(),
    };
    map.set(key, series);
  }

  if (row.status && (!series.statusDate || row.date >= series.statusDate)) {
    series.status = row.status;
    series.statusDate = row.date;
  }

  let bucket = series.daily.get(row.date);
  if (!bucket) {
    bucket = createAccumulator();
    series.daily.set(row.date, bucket);
  }

  addRow(bucket, row);
}

export function buildEntitySeries(rows: DailyMetricRow[]): EntitySeries[] {
  const seriesMap = new Map<string, EntitySeries>();
  const distinctAccounts = new Map<string, string>();

  rows.forEach((row) => {
    distinctAccounts.set(row.accountId, row.accountName);
  });

  const hasMultipleAccounts = distinctAccounts.size > 1;
  const overallAccountName = hasMultipleAccounts ? 'All accounts' : Array.from(distinctAccounts.values())[0] || 'All accounts';

  rows.forEach((row) => {
    const { id: lowerLevelId, name: lowerLevelName } = resolveLowerLevel(row);

    if (hasMultipleAccounts) {
      pushToSeries(
        seriesMap,
        'account:all',
        {
          seriesLevel: 'account_total',
          entityLevel: 'account',
          entityId: 'all',
          entityName: overallAccountName,
          platform: null,
          accountId: null,
          accountName: overallAccountName,
          status: null,
          statusDate: null,
        },
        row,
      );
    }

    pushToSeries(
      seriesMap,
      `account:${row.platform}:${row.accountId}`,
      {
        seriesLevel: 'account',
        entityLevel: 'account',
        entityId: row.accountId,
        entityName: row.accountName,
        platform: row.platform,
        accountId: row.accountId,
        accountName: row.accountName,
        status: row.status || null,
        statusDate: row.status ? row.date : null,
      },
      row,
    );

    if (lowerLevelId && lowerLevelName) {
      pushToSeries(
        seriesMap,
        `adset:${row.platform}:${row.accountId}:${row.campaignId}:${lowerLevelId}`,
        {
          seriesLevel: 'adset',
          entityLevel: 'adset',
          entityId: lowerLevelId,
          entityName: lowerLevelName,
          parentCampaignId: row.campaignId,
          parentCampaignName: row.campaignName,
          platform: row.platform,
          accountId: row.accountId,
          accountName: row.accountName,
          status: row.status || null,
          statusDate: row.status ? row.date : null,
        },
        row,
      );
    }

    pushToSeries(
      seriesMap,
      `campaign:${row.platform}:${row.accountId}:${row.campaignId}`,
      {
        seriesLevel: 'campaign',
        entityLevel: 'campaign',
        entityId: row.campaignId,
        entityName: row.campaignName,
        platform: row.platform,
        accountId: row.accountId,
        accountName: row.accountName,
        status: row.status || null,
        statusDate: row.status ? row.date : null,
      },
      row,
    );
  });

  return Array.from(seriesMap.values());
}

function selectBaseline(
  currentRange: DateRange,
  previousDay: AggregateWindow,
  previousWindow: AggregateWindow,
  trailing7Average: AggregateWindow,
): SelectedBaseline | null {
  const currentWindowDays = dayCount(currentRange);

  if (currentWindowDays > 1 && previousWindow.daysWithData >= currentWindowDays) {
    return {
      key: 'previous_window',
      label: 'previous window',
      window: previousWindow,
    };
  }

  if (trailing7Average.daysWithData >= insightsConfig.guards.minBaselineDays) {
    return {
      key: 'trailing_7d_avg',
      label: 'trailing 7-day average',
      window: trailing7Average,
    };
  }

  if (previousWindow.daysWithData >= Math.min(currentWindowDays, insightsConfig.guards.minBaselineDays)) {
    return {
      key: currentWindowDays === 1 ? 'previous_day' : 'previous_window',
      label: currentWindowDays === 1 ? 'previous day' : 'previous window',
      window: previousWindow,
    };
  }

  if (previousDay.daysWithData > 0) {
    return {
      key: 'previous_day',
      label: 'previous day',
      window: previousDay,
    };
  }

  return null;
}

function buildMetricDetails(current: AggregateMetrics, baseline: AggregateMetrics | null, comparisonKey: SelectedBaseline['key'] | null) {
  return METRIC_NAMES.reduce<Record<InsightMetricName, InsightMetricDetails>>((result, metricName) => {
    const currentValue = current[metricName];
    const baselineValue = baseline ? baseline[metricName] : null;

    result[metricName] = {
      current: currentValue,
      baseline: baselineValue,
      deltaPercentage: percentDelta(currentValue, baselineValue),
      comparison: comparisonKey,
    };

    return result;
  }, {} as Record<InsightMetricName, InsightMetricDetails>);
}

/** `entitySeries` does not depend on the range, so callers that compare several ranges build it once. */
export function buildEvaluatedEntities(rows: DailyMetricRow[], currentRange: DateRange, entitySeries = buildEntitySeries(rows)): EvaluatedEntity[] {
  const currentWindowDays = dayCount(currentRange);
  const dayBefore = shiftDateString(currentRange.start, -1);
  const currentDates = { range: currentRange, dates: listDateStrings(currentRange) };
  const previousDayDates = withDates(dayBefore, dayBefore);
  const previousWindowDates = withDates(shiftDateString(currentRange.start, -currentWindowDays), dayBefore);
  const trailing7Dates = withDates(shiftDateString(currentRange.start, -7), dayBefore);

  return entitySeries.map((series) => {
    const current = aggregateWindow(series, currentDates);
    const previousDay = aggregateWindow(series, previousDayDates);
    const previousWindow = aggregateWindow(series, previousWindowDates);
    const trailing7Average = scaleWindow(aggregateWindow(series, trailing7Dates), current.totalDays);
    const selectedBaseline = selectBaseline(currentRange, previousDay, previousWindow, trailing7Average);

    return {
      key: series.key,
      seriesLevel: series.seriesLevel,
      entityLevel: series.entityLevel,
      entityId: series.entityId,
      entityName: series.entityName,
      parentCampaignId: series.parentCampaignId || null,
      parentCampaignName: series.parentCampaignName || null,
      platform: series.platform,
      accountId: series.accountId,
      accountName: series.accountName,
      status: series.status || null,
      latestObservedDate: resolveLatestObservedDate(series, currentDates),
      daily: series.daily,
      windows: {
        current,
        previousDay,
        previousWindow,
        trailing7Average,
      },
      selectedBaseline,
      metrics: buildMetricDetails(current.metrics, selectedBaseline?.window.metrics || null, selectedBaseline?.key || null),
    };
  });
}
