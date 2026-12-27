import type { CSSProperties } from 'react';
import type { ReportChartChangeMarkerGroup } from '../../lib/changeMarkers';
import { formatCount, formatMoney, formatNumber } from '../../lib/formatters';
import type {
  GroupedTrendBucket,
  ReportLineSeries,
  ReportMetricKey,
  ReportScatterGuide,
  ReportScatterPoint,
  ReportScatterYAxis,
} from '../../lib/reportsDashboard';
import { reportMetricMeta } from '../../lib/reportsDashboard';

export type ReportMetricLabelOverrides = Partial<Record<ReportMetricKey, { label: string; labelTooltip?: string }>>;

export type ReportLineChartProps = {
  activeMarkerId?: string | null;
  buckets?: GroupedTrendBucket[];
  comparisonLabel?: string;
  currency?: string;
  isLoading?: boolean;
  labels: string[];
  markerGroups?: ReportChartChangeMarkerGroup[];
  metric: ReportMetricKey;
  onBucketSelect?: (bucketIndex: number) => void;
  onMarkerSelect?: (groupId: string) => void;
  scopeLabel?: string | null;
  series: ReportLineSeries[];
  showComparison: boolean;
  normalizeSeries?: boolean;
  summaryVariant?: 'default' | 'mainTrend';
  metricLabelOverrides?: ReportMetricLabelOverrides | null;
};

export function getReportMetricLabel(metric: ReportMetricKey, overrides?: ReportMetricLabelOverrides | null) {
  return overrides?.[metric]?.label || reportMetricMeta[metric].label;
}

export function EmptyReportVisualState({ message }: { message: string }) {
  return <div className="overview-chart overview-chart--empty">{message}</div>;
}

export function formatMetricValue(metric: ReportMetricKey, value: number | null | undefined, currency?: string) {
  if (value === null || value === undefined) {
    return 'n/a';
  }

  if (reportMetricMeta[metric].kind === 'currency') {
    return formatMoney(value, currency);
  }

  if (reportMetricMeta[metric].kind === 'percent') {
    return `${formatNumber(value)}%`;
  }

  if (metric === 'conversions' || metric === 'instagramFollows' || metric === 'instagramProfileVisits') {
    return formatCount(value);
  }

  return formatNumber(value, metric === 'impressions' || metric === 'clicks' ? 0 : 2);
}

export function formatCountLabel(value: number) {
  return `${formatNumber(value, 0)} ${value === 1 ? 'campaign' : 'campaigns'}`;
}

export function getScatterPointQuadrant(point: ReportScatterPoint, guide: ReportScatterGuide | null | undefined, yAxis: ReportScatterYAxis) {
  if (!guide || point.y === null) {
    return null;
  }

  const isHighSpend = point.spend > guide.spendPivot;
  const isFavorable = yAxis === 'roas'
    ? point.y >= guide.performancePivot
    : point.y <= guide.performancePivot;
  const quadrantId = isHighSpend && isFavorable
    ? 'scale'
    : !isHighSpend && isFavorable
      ? 'monitor'
      : isHighSpend
        ? 'cut'
        : 'fix';

  return guide.quadrants.find((quadrant) => quadrant.id === quadrantId) || null;
}

export function buildReportTooltipStats(metric: ReportMetricKey, bucket: GroupedTrendBucket, currency?: string, metricLabelOverrides?: ReportMetricLabelOverrides | null) {
  const supportingMetrics = (() => {
    switch (metric) {
      case 'spend':
        return ['impressions', 'clicks', 'conversions'] as const;
      case 'revenue':
        return ['spend', 'conversions', 'roas'] as const;
      case 'impressions':
        return ['clicks', 'ctr', 'spend'] as const;
      case 'clicks':
        return ['impressions', 'ctr', 'spend'] as const;
      case 'conversions':
        return ['spend', 'cpa', 'revenue'] as const;
      case 'instagramFollows':
        return ['spend', 'costPerInstagramFollow', 'clicks'] as const;
      case 'instagramProfileVisits':
        return ['spend', 'costPerInstagramProfileVisit', 'clicks'] as const;
      case 'ctr':
        return ['impressions', 'clicks'] as const;
      case 'cpc':
        return ['spend', 'clicks'] as const;
      case 'cpm':
        return ['spend', 'impressions'] as const;
      case 'cpa':
        return ['spend', 'conversions'] as const;
      case 'costPerInstagramFollow':
        return ['spend', 'instagramFollows', 'clicks'] as const;
      case 'costPerInstagramProfileVisit':
        return ['spend', 'instagramProfileVisits', 'clicks'] as const;
      case 'roas':
        return ['spend', 'revenue'] as const;
      default:
        return [] as const;
    }
  })();

  return supportingMetrics.map((item) => ({
    id: item,
    label: getReportMetricLabel(item, metricLabelOverrides),
    color: reportMetricMeta[item].color,
    value: formatMetricValue(item, bucket.summary[item], currency),
  }));
}

export function getReportColorStyle(color: string): CSSProperties {
  return { '--report-color': color } as CSSProperties;
}
