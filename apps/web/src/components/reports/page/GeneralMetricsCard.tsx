import { type CSSProperties } from 'react';
import { MetricCard } from '../../MetricCard';
import { funnelStagePalette } from '../../../lib/dataTypePalette';
import { getMetricDeltaDirection } from '../../../lib/reportPagePresentation';
import { reportMetricMeta, type GroupedTrendBucket, type ReportMetricKey } from '../../../lib/reportsDashboard';
import { getCashToSpendUnavailableReason, getPreviousCashToSpend } from '../../../services/reports/funnelImpactAlignment';
import type { AttributedRevenueReconciliation, CoreFunnelDashboardResponse, CoreFunnelStageKey, CoreFunnelTimeseriesPoint } from '../../../lib/types';

const defaultMetricKeys: ReportMetricKey[] = ['spend', 'revenue', 'roas', 'conversions', 'cpa', 'cpc', 'ctr', 'impressions', 'clicks'];
const coreMetricKeys = new Set<ReportMetricKey>(['spend']);
const metricLabelTooltips: Partial<Record<ReportMetricKey, string>> = {
  revenue: 'Purchases credited to campaigns by the attribution model, on the day of the purchase. Before refunds.',
  roas: 'Return on ad spend: attributed revenue divided by ad spend. 2x means attributed revenue was twice the spend.',
  cpa: 'CPA means cost per acquisition: ad spend divided by tracked conversions.',
  cpc: 'CPC means cost per click: ad spend divided by clicks.',
  ctr: 'CTR means click-through rate: clicks divided by impressions.',
};
type LeadMetric = {
  delta?: number;
  value: number | null;
};
type MetricLabelOverrides = Partial<Record<ReportMetricKey, { label: string; labelTooltip?: string }>>;
export type CashMetrics = Record<'netCash' | 'cashToSpend', LeadMetric>;
type MetricGridItem = { type: 'report'; metricKey: ReportMetricKey } | { type: 'intentSignals' } | { type: 'netCash' } | { type: 'cashToSpend' } | { type: 'unassigned' };
type MetricTrendValues = Array<number | null | undefined>;

function hasUsableTrend(values: MetricTrendValues) {
  return values.filter((value) => typeof value === 'number' && Number.isFinite(value)).length >= 2;
}

export function divideOrNull(numerator: number | null | undefined, denominator: number | null | undefined) {
  return typeof numerator === 'number' && typeof denominator === 'number' && Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0
    ? numerator / denominator
    : null;
}

function getCoreStageHasData(response: CoreFunnelDashboardResponse | null | undefined, stageKey: CoreFunnelStageKey) {
  return Boolean(response?.stages.some((stage) => stage.key === stageKey && stage.hasData));
}

function getCoreMetricTrend(response: CoreFunnelDashboardResponse | null | undefined, metricKey: ReportMetricKey, includeComparisonTrend: boolean): MetricTrendValues {
  if (!response?.timeseries?.length) {
    return [];
  }

  const timeseries = includeComparisonTrend ? [...(response.comparisonTimeseries || []), ...response.timeseries] : response.timeseries;

  if (metricKey === 'spend' && getCoreStageHasData(response, 'spend')) {
    return timeseries.map((point) => point.spend);
  }

  return [];
}

function getGroupedMetricTrend(groupedPreviousTrend: GroupedTrendBucket[], groupedCurrentTrend: GroupedTrendBucket[], metricKey: ReportMetricKey): MetricTrendValues {
  return [...groupedPreviousTrend, ...groupedCurrentTrend].map((bucket) => bucket.summary?.[metricKey] ?? null);
}

function getMetricTrendValues({
  coreFunnelResponse,
  groupedCurrentTrend,
  groupedPreviousTrend,
  includeComparisonTrend,
  metricKey,
}: {
  coreFunnelResponse?: CoreFunnelDashboardResponse | null;
  groupedCurrentTrend: GroupedTrendBucket[];
  groupedPreviousTrend: GroupedTrendBucket[];
  includeComparisonTrend: boolean;
  metricKey: ReportMetricKey;
}) {
  const coreTrend = getCoreMetricTrend(coreFunnelResponse, metricKey, includeComparisonTrend);
  if (hasUsableTrend(coreTrend)) {
    return coreTrend;
  }

  const groupedTrend = getGroupedMetricTrend(groupedPreviousTrend, groupedCurrentTrend, metricKey);
  return hasUsableTrend(groupedTrend) ? groupedTrend : undefined;
}

function getCashTrendValues(response: CoreFunnelDashboardResponse | null | undefined, metric: keyof CashMetrics, includeComparisonTrend: boolean) {
  if (!response?.timeseries?.length || !getCoreStageHasData(response, 'payments') || (metric === 'cashToSpend' && response.ratios.cashToSpend === null)) {
    return undefined;
  }

  const showComparison = includeComparisonTrend && (metric === 'netCash' || getPreviousCashToSpend(response) !== null);
  const timeseries = showComparison ? [...(response.comparisonTimeseries || []), ...response.timeseries] : response.timeseries;
  const values = timeseries.map((point) => (metric === 'netCash' ? point.payments : divideOrNull(point.payments, point.spend)));
  return hasUsableTrend(values) ? values : undefined;
}

function insertRevenueDetail(items: MetricGridItem[], details: MetricGridItem[]): MetricGridItem[] {
  const lastRevenueIndex = items.reduce((last, item, index) => (
    item.type === 'report' && ['spend', 'revenue', 'roas'].includes(item.metricKey) ? index : last
  ), -1);
  return [...items.slice(0, lastRevenueIndex + 1), ...details, ...items.slice(lastRevenueIndex + 1)];
}

function getLeadTrendValues(response: CoreFunnelDashboardResponse | null | undefined, includeComparisonTrend: boolean) {
  if (!response?.timeseries?.length || !getCoreStageHasData(response, 'intentSignals')) {
    return undefined;
  }

  const timeseries = includeComparisonTrend ? [...(response.comparisonTimeseries || []), ...response.timeseries] : response.timeseries;
  const values: MetricTrendValues = timeseries.map((point: CoreFunnelTimeseriesPoint) => point.intentSignals);
  return hasUsableTrend(values) ? values : undefined;
}

function insertLeadMetric(metricKeys: ReportMetricKey[], includeLeadMetric: boolean): MetricGridItem[] {
  const reportItems = metricKeys.map((metricKey) => ({ type: 'report' as const, metricKey }));
  if (!includeLeadMetric) {
    return reportItems;
  }

  const leadItem = { type: 'intentSignals' as const };
  const conversionIndex = reportItems.findIndex((item) => item.metricKey === 'conversions');
  if (conversionIndex >= 0) {
    return [...reportItems.slice(0, conversionIndex), leadItem, ...reportItems.slice(conversionIndex)];
  }

  const roasIndex = reportItems.findIndex((item) => item.metricKey === 'roas');
  if (roasIndex >= 0) {
    return [...reportItems.slice(0, roasIndex + 1), leadItem, ...reportItems.slice(roasIndex + 1)];
  }

  return [...reportItems, leadItem];
}

export function MetricsGrid({
  attribution,
  cashMetrics,
  comparisonModeLabel,
  coreMetricsLoading = false,
  coreFunnelResponse,
  displayKpiMetricKeys,
  displayMetricDeltas,
  displaySummary,
  groupedCurrentTrend = [],
  groupedPreviousTrend = [],
  includeComparisonTrend = true,
  leadMetric,
  leadMetricLoading = false,
  metricLabelOverrides,
  reportMetricsLoading = false,
  reportCurrency,
  trendCoreFunnelResponse,
}: {
  attribution?: AttributedRevenueReconciliation | null;
  cashMetrics?: CashMetrics | null;
  comparisonModeLabel: string;
  coreMetricsLoading?: boolean;
  coreFunnelResponse?: CoreFunnelDashboardResponse | null;
  displayKpiMetricKeys: ReportMetricKey[];
  displayMetricDeltas: Partial<Record<ReportMetricKey, number | undefined>>;
  displaySummary: Partial<Record<ReportMetricKey, number | null | undefined>>;
  groupedCurrentTrend?: GroupedTrendBucket[];
  groupedPreviousTrend?: GroupedTrendBucket[];
  includeComparisonTrend?: boolean;
  leadMetric?: LeadMetric | null;
  leadMetricLoading?: boolean;
  metricLabelOverrides?: MetricLabelOverrides | null;
  reportMetricsLoading?: boolean;
  reportCurrency?: string | null;
  trendCoreFunnelResponse?: CoreFunnelDashboardResponse | null;
}) {
  const metricKeys = (displayKpiMetricKeys.length > 0 ? displayKpiMetricKeys : defaultMetricKeys)
    .filter((metricKey) => Boolean(reportMetricMeta[metricKey]))
    .slice(0, 12);
  const metricItems = insertRevenueDetail(insertLeadMetric(metricKeys, Boolean(leadMetric) || leadMetricLoading), [
    ...(attribution ? [{ type: 'unassigned' as const }] : []),
    ...(cashMetrics || coreMetricsLoading ? [{ type: 'netCash' as const }, { type: 'cashToSpend' as const }] : []),
  ]);
  const metricColumnCount = Math.max(1, Math.ceil(metricItems.length / 2));
  const isLoading = coreMetricsLoading || leadMetricLoading || reportMetricsLoading;

  return (
    <div aria-busy={isLoading || undefined} className="adpulse-metrics-grid" style={{ '--metrics-column-count': metricColumnCount } as CSSProperties}>
      {metricItems.map((item) => {
        if (item.type === 'intentSignals') {
          return (
            <MetricCard
              accentColor={funnelStagePalette.leads.color}
              comparisonLabel={comparisonModeLabel}
              delta={leadMetric?.delta}
              key="intentSignals"
              kind="number"
              label="Intent signals"
              labelTooltip="Clicks, conversions, profile visits, and bot starts."
              loading={leadMetricLoading}
              trendValues={getLeadTrendValues(trendCoreFunnelResponse || coreFunnelResponse, includeComparisonTrend)}
              value={leadMetric?.value ?? null}
            />
          );
        }

        if (item.type === 'unassigned') {
          return (
            <MetricCard
              accentColor={reportMetricMeta.revenue.color}
              comparisonLabel={comparisonModeLabel}
              currency={reportCurrency || undefined}
              key="unassigned"
              kind="currency"
              label="Unassigned revenue"
              labelTooltip={attribution?.unassigned === null
                ? 'Not available for this selection. Sales without a campaign cannot be placed inside an account, platform or status filter.'
                : 'Purchases that no campaign in this report is credited with, such as direct sales. Not included in attributed revenue or attributed ROAS.'}
              loading={reportMetricsLoading}
              value={attribution?.unassigned ?? null}
            />
          );
        }

        if (item.type === 'netCash' || item.type === 'cashToSpend') {
          const isCash = item.type === 'netCash';
          return (
            <MetricCard
              accentColor={funnelStagePalette.payments.color}
              comparisonLabel={comparisonModeLabel}
              currency={reportCurrency || undefined}
              delta={cashMetrics?.[item.type].delta}
              key={item.type}
              kind={isCash ? 'currency' : 'number'}
              label={isCash ? 'Net cash revenue' : 'Cash-to-spend ratio'}
              labelTooltip={isCash
                ? 'All payments received minus settled refunds, each on its own date. Includes sales that no campaign is credited with.'
                : `Net cash revenue divided by ad spend. This is not attributed ROAS.${coreFunnelResponse?.ratios.cashToSpend === null ? ` ${getCashToSpendUnavailableReason(coreFunnelResponse)}` : ''}`}
              loading={coreMetricsLoading}
              trendValues={getCashTrendValues(trendCoreFunnelResponse || coreFunnelResponse, item.type, includeComparisonTrend)}
              value={cashMetrics?.[item.type].value ?? null}
            />
          );
        }

        const metricKey = item.metricKey;
        const labelOverride = metricLabelOverrides?.[metricKey];
        return (
          <MetricCard
            accentColor={reportMetricMeta[metricKey].color}
            comparisonLabel={comparisonModeLabel}
            currency={reportCurrency || undefined}
            delta={displayMetricDeltas[metricKey]}
            deltaDirection={getMetricDeltaDirection(metricKey)}
            key={metricKey}
            kind={reportMetricMeta[metricKey].kind}
            label={labelOverride?.label || reportMetricMeta[metricKey].label}
            labelTooltip={labelOverride?.labelTooltip || metricLabelTooltips[metricKey]}
            loading={coreMetricKeys.has(metricKey) ? coreMetricsLoading : reportMetricsLoading}
            trendValues={getMetricTrendValues({ coreFunnelResponse: trendCoreFunnelResponse || coreFunnelResponse, groupedCurrentTrend, groupedPreviousTrend, includeComparisonTrend, metricKey })}
            value={displaySummary[metricKey] ?? null}
          />
        );
      })}
    </div>
  );
}
