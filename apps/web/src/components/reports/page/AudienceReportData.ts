import { summarizeAudienceMovementStatus } from '../../../../../api/src/modules/adPulse/audienceMovementPolicy';
import { formatMoney } from '../../../lib/formatters';
import { getPlatformLabel } from '../../../lib/reportTable';
import type { ConversionBreakdownRow, CoreFunnelDashboardResponse, CoreFunnelStageKey } from '../../../lib/types';
import type { AudienceCalculationMode, FunnelDailyRow } from '../../../services/reports/funnelImpactModels';
import { readAudienceSeriesMovement } from '../../../services/reports/funnelMetricNormalizer';
import { getStage } from './coreFunnelStages';
import { formatSourceLabel } from './flowSources';
import type { ReportsPageData } from './ReportsPageContent.types';

export type AudienceReportDataProps = Pick<ReportsPageData,
  | 'conversionBreakdownSummary'
  | 'conversionRanking'
  | 'coreFunnelResponse'
  | 'displaySummary'
  | 'funnelImpactPaymentsResponse'
  | 'funnelImpactResponse'
  | 'funnelImpactSignalsResponse'
  | 'platformDistribution'
  | 'reportCurrency'
>;

export type AudienceReportSourceRow = {
  id: string;
  source: string;
  provider: string;
  value: number;
  share: number | null;
  secondary?: string | null;
  platformKey: string;
};

export type AudienceReportConversionRow = {
  id: string;
  label: string;
  detail: string;
  count: number;
  value: number | null;
  share: number;
  valueShare: number;
  platform: string;
  platformKey: string;
};

export function getFiniteMetric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function getPercentShare(value: number, total: number) {
  return total > 0 ? (value / total) * 100 : 0;
}

export function getSourcePlatformKey(value: string | null | undefined) {
  const label = (value || '').toLowerCase();

  if (label.includes('instagram')) return 'instagram';
  if (label.includes('facebook') || label.includes('meta')) return 'meta';
  if (label.includes('google') || label.includes('youtube')) return label.includes('youtube') ? 'youtube' : 'google';
  if (label.includes('tiktok')) return 'tiktok';
  if (label.includes('linkedin')) return 'linkedin';
  if (label.includes('reddit')) return 'reddit';
  if (label.includes('slack')) return 'slack';
  if (label.includes('discord')) return 'discord';

  return label.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'source';
}

function normalizeAudienceReportRows(
  rows: Array<Omit<AudienceReportSourceRow, 'share'>>,
  totalOverride?: number | null,
  options: { absoluteMovement?: boolean; keepZero?: boolean; showShares?: boolean } = {},
): AudienceReportSourceRow[] {
  const sortedRows = rows
    .filter((row) => Number.isFinite(row.value) && (row.value > 0
      || (row.value === 0 && options.keepZero) || (row.value < 0 && options.absoluteMovement)))
    .sort((left, right) => options.absoluteMovement ? Math.abs(right.value) - Math.abs(left.value) : right.value - left.value);
  const total = options.absoluteMovement
    ? sortedRows.reduce((sum, row) => sum + Math.abs(row.value), 0)
    : totalOverride ?? sortedRows.reduce((sum, row) => sum + row.value, 0);

  return sortedRows.map((row) => ({
    ...row,
    share: options.showShares !== false && total > 0
      ? getPercentShare(options.absoluteMovement ? Math.abs(row.value) : row.value, total)
      : null,
  }));
}

function getStageBreakdownSourceRows(response: CoreFunnelDashboardResponse | null, stageKey: CoreFunnelStageKey, totalOverride?: number | null) {
  const stage = getStage(response, stageKey);
  const rows = (stage?.breakdown || []).map((item, index) => {
    const source = formatSourceLabel(item.source);
    return {
      id: `${stageKey}:${item.source}:${index}`,
      source,
      provider: formatSourceLabel(item.source),
      value: getFiniteMetric(item.value),
      secondary: null,
      platformKey: getSourcePlatformKey(item.source),
    };
  });

  return normalizeAudienceReportRows(rows, totalOverride ?? stage?.value ?? null);
}

function buildSpendRowsFromDaily(daily: FunnelDailyRow[], totalOverride?: number | null) {
  const totals = new Map<string, number>();
  for (const row of daily) {
    for (const [source, value] of Object.entries(row.spendByProvider ?? {})) {
      totals.set(source, (totals.get(source) ?? 0) + value);
    }
  }

  return normalizeAudienceReportRows([...totals].map(([key, value]) => {
    const source = formatSourceLabel(key);
    return { id: `spendByProvider:${key}`, source, provider: source, value, platformKey: getSourcePlatformKey(key) };
  }), totalOverride);
}

export function buildSpendSourceRows(props: AudienceReportDataProps): AudienceReportSourceRow[] {
  const response = props.funnelImpactResponse;
  const signalsResponse = props.funnelImpactSignalsResponse;
  if (signalsResponse?.spendStatus === 'unavailable'
    || (signalsResponse?.currency && response?.currency && signalsResponse.currency !== response.currency)) return [];
  const series = Array.isArray(signalsResponse?.series) ? signalsResponse.series : [];
  const seriesRows = series
    .filter((item) => item.type === 'spend')
    .map((item) => {
      const source = item.sourceName || item.label || item.sourceId || item.key || 'Spend source';
      const provider = item.provider ? formatSourceLabel(item.provider) : formatSourceLabel(source);
      return {
        id: `spend-series:${item.key || source}`,
        source: formatSourceLabel(source),
        provider,
        value: (item.data || []).reduce((sum, point) => sum + getFiniteMetric(point.value), 0),
        secondary: null,
        platformKey: getSourcePlatformKey(provider || source),
      };
    });
  const fromSeries = normalizeAudienceReportRows(seriesRows, response?.totals.spend ?? null);
  if (fromSeries.length > 0) return fromSeries;

  const fromDaily = buildSpendRowsFromDaily(response?.daily || [], response?.totals.spend ?? null);
  if (fromDaily.length > 0) return fromDaily;

  const fromStage = getStageBreakdownSourceRows(props.coreFunnelResponse || null, 'spend', response?.totals.spend ?? null);
  if (fromStage.length > 0) return fromStage;

  const platformRows = (props.platformDistribution || []).map((item) => ({
    id: `platform:${item.id || item.label}`,
    source: formatSourceLabel(item.label || item.platform || 'Spend source'),
    provider: formatSourceLabel(item.platform || item.label || 'Ads'),
    value: getFiniteMetric(item.value),
    secondary: null,
    platformKey: getSourcePlatformKey(item.platform || item.label),
  }));

  return normalizeAudienceReportRows(platformRows, props.displaySummary?.spend ?? null);
}

export function buildAudienceSourceRows(props: AudienceReportDataProps, audienceCalculationMode: AudienceCalculationMode = 'new_audience'): AudienceReportSourceRow[] {
  const response = props.funnelImpactResponse;
  const signals = props.funnelImpactSignalsResponse;
  const selectedSources = signals?.sources?.selectedAudience ?? signals?.sources?.audience ?? [];
  const sourceMetadata = new Map(selectedSources.map((source) => [source.sourceId, source]));
  const seriesRows = (signals?.series ?? [])
    .filter((item) => item.type === 'audience_growth')
    .flatMap((item) => {
      const points = item.data.map((point) => {
        const movement = readAudienceSeriesMovement(point);
        return { value: audienceCalculationMode === 'net_growth' ? movement.netAudienceChange : movement.newAudience, status: movement.status };
      });
      if (!points.some(({ value }) => value !== null)) return [];
      const status = summarizeAudienceMovementStatus(points.map((point) => point.status));
      const metadata = sourceMetadata.get(item.sourceId ?? '');
      const source = metadata?.sourceName || item.sourceName || item.label || item.sourceId || item.key;
      const provider = metadata?.providerLabel || (item.provider ? formatSourceLabel(item.provider) : 'Audience');
      return [{
        id: `audience-series:${item.key}`,
        source: formatSourceLabel(source),
        provider,
        value: points.reduce((sum, point) => sum + (point.value ?? 0), 0),
        secondary: status === 'partial' ? 'Partial coverage' : status === 'inferred' ? 'Includes estimates' : null,
        platformKey: getSourcePlatformKey(provider || source),
      }];
    });
  const absoluteMovement = audienceCalculationMode === 'net_growth';
  return normalizeAudienceReportRows(seriesRows, absoluteMovement ? response?.totals.netAudienceChange : response?.totals.newAudience, {
    absoluteMovement,
    keepZero: true,
    showShares: response?.totals.movementStatus !== 'partial',
  });
}

export function buildPaymentSourceRows(props: AudienceReportDataProps): AudienceReportSourceRow[] {
  const report = props.funnelImpactPaymentsResponse;
  if (!report?.summary || report.availability?.data === 'unavailable') return [];

  const providerRows = (report.providerBreakdown ?? [])
    .filter((provider) => provider.paymentCount > 0 || provider.refundCount > 0)
    .map((provider) => ({
      id: `payment-provider:${provider.label}`,
      source: formatSourceLabel(provider.label || 'Payment provider'),
      provider: formatSourceLabel(provider.sourceType || provider.label || 'Payments'),
      value: provider.paymentCount,
      secondary: formatMoney(provider.netReceived, report.currency),
      platformKey: getSourcePlatformKey(provider.label),
    }));
  const rows = providerRows.length > 0 ? providerRows : [{
    id: 'payment-total',
    source: 'Payments',
    provider: 'First-party',
    value: report.summary.paymentCount,
    secondary: formatMoney(report.summary.netReceived, report.currency),
    platformKey: 'source',
  }];
  return normalizeAudienceReportRows(rows, report.summary.paymentCount, { keepZero: true });
}

export function buildAudienceConversionRows(props: AudienceReportDataProps): AudienceReportConversionRow[] {
  const breakdownRows = (props.conversionBreakdownSummary?.rows || []) as ConversionBreakdownRow[];
  const grouped = new Map<string, {
    count: number;
    detail: string;
    label: string;
    platforms: Set<string>;
    platformKeys: Set<string>;
    value: number;
  }>();

  breakdownRows.forEach((row) => {
    const label = formatSourceLabel(row.conversionLabel || row.conversionKey || 'Conversion');
    const key = row.conversionKey || label;
    const current = grouped.get(key) || {
      count: 0,
      detail: row.sourceLabel || 'Tracked conversion event',
      label,
      platforms: new Set<string>(),
      platformKeys: new Set<string>(),
      value: 0,
    };

    current.count += getFiniteMetric(row.count);
    current.value += getFiniteMetric(row.value);
    current.platforms.add(getPlatformLabel(row.platform));
    current.platformKeys.add(getSourcePlatformKey(row.platform));
    if (!current.detail && row.sourceLabel) current.detail = row.sourceLabel;
    grouped.set(key, current);
  });

  if (grouped.size === 0) {
    (props.conversionRanking || []).forEach((row) => {
      const label = formatSourceLabel(row.label || 'Conversion');
      grouped.set(row.id || label, {
        count: getFiniteMetric(row.value),
        detail: 'Campaign conversion total',
        label,
        platforms: new Set([getPlatformLabel(row.platform || 'source')]),
        platformKeys: new Set([getSourcePlatformKey(row.platform || label)]),
        value: 0,
      });
    });
  }

  const totalCount = Array.from(grouped.values()).reduce((sum, row) => sum + row.count, 0);
  const totalValue = Array.from(grouped.values()).reduce((sum, row) => sum + row.value, 0);

  return Array.from(grouped.entries())
    .map(([id, row]) => ({
      id,
      label: row.label,
      detail: row.detail,
      count: row.count,
      value: row.value > 0 ? row.value : null,
      share: getPercentShare(row.count, totalCount),
      valueShare: getPercentShare(row.value, totalValue),
      platform: row.platforms.size === 1 ? Array.from(row.platforms)[0] : `${row.platforms.size} platforms`,
      platformKey: row.platformKeys.size === 1 ? Array.from(row.platformKeys)[0] : 'source',
    }))
    .filter((row) => row.count > 0 || (row.value || 0) > 0)
    .sort((left, right) => right.count - left.count)
    .slice(0, 10);
}
