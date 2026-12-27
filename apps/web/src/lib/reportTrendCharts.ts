import type { CampaignRow, ReportTrendPoint } from './types';
import {
  aggregateCampaignRows,
  getReportMetricValue,
  reportMetricMeta,
  summarizeCampaignRows,
  summarizeReportMetricSummaries,
  type ReportMetricKey,
  type ReportMetricSummary,
  type ReportMetricSummaryInput,
} from './reportMetrics';
import { getCampaignSelectionId } from './reportCampaignIdentity';
import { getDataTypeColorVariant, metricDataTypes } from './dataTypePalette';

export type ReportGrouping = 'day' | 'week' | 'month';

export type ReportBreakdownMode = 'total' | 'platform' | 'topCampaigns' | 'selectedCampaigns';

export interface GroupedTrendBucket {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  rows: CampaignRow[];
  summary: ReportMetricSummary;
}

export interface ReportLineSeries {
  id: string;
  label: string;
  color: string;
  metric?: ReportMetricKey;
  values: Array<number | null>;
  comparisonValues?: Array<number | null>;
}

export function padDatePart(value: number) {
  return String(value).padStart(2, '0');
}

export function parseInputDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

export function formatInputDate(value: Date) {
  return `${value.getUTCFullYear()}-${padDatePart(value.getUTCMonth() + 1)}-${padDatePart(value.getUTCDate())}`;
}

export function addUtcDays(value: Date, amount: number) {
  const next = new Date(value);
  next.setUTCDate(next.getUTCDate() + amount);
  return next;
}

export function listDateRangeDays(startDate: string, endDate: string) {
  const dates: string[] = [];
  let cursor = parseInputDate(startDate);
  const end = parseInputDate(endDate);

  while (cursor <= end) {
    dates.push(formatInputDate(cursor));
    cursor = addUtcDays(cursor, 1);
  }

  return dates;
}

function buildWeekBucketKey(date: string, rangeStart: string) {
  const dayIndex = listDateRangeDays(rangeStart, date).length - 1;
  const bucketIndex = Math.floor(dayIndex / 7);
  return `${rangeStart}-week-${bucketIndex}`;
}

function formatBucketLabel(grouping: ReportGrouping, startDate: string, endDate: string) {
  const formatter = new Intl.DateTimeFormat('en-IE', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

  if (grouping === 'month') {
    return new Intl.DateTimeFormat('en-IE', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(parseInputDate(startDate));
  }

  if (grouping === 'week') {
    const startLabel = formatter.format(parseInputDate(startDate));
    const endLabel = formatter.format(parseInputDate(endDate));
    return `${startLabel} - ${endLabel}`;
  }

  return formatter.format(parseInputDate(startDate));
}

export function groupTrendPoints(points: ReportTrendPoint[], grouping: ReportGrouping): GroupedTrendBucket[] {
  if (points.length === 0) {
    return [];
  }

  const rangeStart = points[0].date;
  const grouped = new Map<string, { startDate: string; endDate: string; rows: CampaignRow[]; summaries: ReportMetricSummaryInput[] }>();

  points.forEach((point) => {
    let key = point.date;
    let bucketStart = point.date;

    if (grouping === 'week') {
      key = buildWeekBucketKey(point.date, rangeStart);
      const bucketIndex = Number(key.split('-week-')[1] || 0);
      bucketStart = formatInputDate(addUtcDays(parseInputDate(rangeStart), bucketIndex * 7));
    }

    if (grouping === 'month') {
      const date = parseInputDate(point.date);
      bucketStart = `${date.getUTCFullYear()}-${padDatePart(date.getUTCMonth() + 1)}-01`;
      key = bucketStart;
    }

    const existing = grouped.get(key);
    if (existing) {
      existing.endDate = point.date;
      existing.rows.push(...point.rows);
      existing.summaries.push(point.summary);
      return;
    }

    grouped.set(key, {
      startDate: bucketStart,
      endDate: point.date,
      rows: [...point.rows],
      summaries: [point.summary],
    });
  });

  return Array.from(grouped.values()).map((bucket) => {
    const rows = aggregateCampaignRows(bucket.rows);
    return {
      key: `${bucket.startDate}:${bucket.endDate}`,
      label: formatBucketLabel(grouping, bucket.startDate, bucket.endDate),
      startDate: bucket.startDate,
      endDate: bucket.endDate,
      rows,
      summary: summarizeReportMetricSummaries(bucket.summaries),
    };
  });
}

function buildSeriesLabel(row: CampaignRow) {
  return row.campaignName.length > 30 ? `${row.campaignName.slice(0, 27)}...` : row.campaignName;
}

function summarizeMetricForRows(rows: CampaignRow[], metric: ReportMetricKey) {
  if (rows.length === 0) {
    return null;
  }

  if (metric === 'spend' || metric === 'revenue' || metric === 'impressions' || metric === 'clicks' || metric === 'conversions') {
    const summary = summarizeCampaignRows(rows);
    return getReportMetricValue(summary, metric);
  }

  const summary = summarizeCampaignRows(rows);
  return getReportMetricValue(summary, metric);
}

function buildSelectedCampaignRows(currentRows: CampaignRow[], selectedCampaignIds: string[]) {
  const rowsById = new Map(currentRows.map((row) => [getCampaignSelectionId(row), row]));
  return selectedCampaignIds
    .map((campaignId) => rowsById.get(campaignId) || null)
    .filter((row): row is CampaignRow => row !== null);
}

function buildBucketMetricSeriesValues(
  currentBuckets: GroupedTrendBucket[],
  previousBuckets: GroupedTrendBucket[],
  resolveValue: (bucket: GroupedTrendBucket) => number | null,
) {
  return {
    values: currentBuckets.map(resolveValue),
    comparisonValues: currentBuckets.map((_, index) => {
      const comparisonBucket = previousBuckets[index];
      return comparisonBucket ? resolveValue(comparisonBucket) : null;
    }),
  };
}

export function buildTimeSeries(
  currentBuckets: GroupedTrendBucket[],
  previousBuckets: GroupedTrendBucket[],
  metric: ReportMetricKey,
  breakdown: ReportBreakdownMode,
  selectedCampaignIds: string[],
  topCampaignCount: number,
): ReportLineSeries[] {
  const currentRows = aggregateCampaignRows(currentBuckets.flatMap((bucket) => bucket.rows));
  const colorGroup = metricDataTypes[metric];

  if (breakdown === 'total') {
    return [{
      id: 'total',
      label: 'Total',
      color: reportMetricMeta[metric].color,
      ...buildBucketMetricSeriesValues(currentBuckets, previousBuckets, (bucket) => getReportMetricValue(bucket.summary, metric)),
    }];
  }

  if (breakdown === 'platform') {
    const platforms = Array.from(new Set(currentRows.map((row) => row.platform)));
    return platforms.map((platform, index) => ({
      id: platform,
      label: platform.charAt(0).toUpperCase() + platform.slice(1),
      color: getDataTypeColorVariant(colorGroup, index),
      ...buildBucketMetricSeriesValues(
        currentBuckets,
        previousBuckets,
        (bucket) => summarizeMetricForRows(bucket.rows.filter((row) => row.platform === platform), metric),
      ),
    }));
  }

  const targetRows = breakdown === 'selectedCampaigns'
    ? buildSelectedCampaignRows(currentRows, selectedCampaignIds)
    : currentRows.slice(0, Math.max(1, topCampaignCount));

  return targetRows.map((row, index) => {
    const rowId = getCampaignSelectionId(row);
    return {
      id: rowId,
      label: buildSeriesLabel(row),
      color: getDataTypeColorVariant(colorGroup, index),
      ...buildBucketMetricSeriesValues(
        currentBuckets,
        previousBuckets,
        (bucket) => summarizeMetricForRows(bucket.rows.filter((item) => getCampaignSelectionId(item) === rowId), metric),
      ),
    } satisfies ReportLineSeries;
  });
}
