import { endSentence } from '../../../lib/formatters';
import { type CSSProperties, useMemo, useState } from 'react';
import { ReportMultiMetricChart } from '../ReportMultiMetricChart';
import { ReportSectionState as SectionState } from '../ReportSectionState';
import { getReportMetricLabel, type ReportMetricLabelOverrides } from '../ReportVisualsUtils';
import { reportMetricMeta, type ReportGrouping, type ReportLineSeries, type ReportMetricKey } from '../../../lib/reportsDashboard';
import type { ReportSectionStateValue, ReportsPageData } from './ReportsPageContent.types';
import type { ReportSectionControlProps } from './ReportSectionControls';

export type PerformanceTrendProps = Pick<ReportsPageData,
  | 'activeMarkerId'
  | 'chartError'
  | 'chartGrouping'
  | 'chartMarkerGroupsWithTooltips'
  | 'chartScopeLabel'
  | 'conversionMetricCopy'
  | 'displayKpiMetricKeys'
  | 'groupedCurrentTrend'
  | 'groupedPreviousTrend'
  | 'handleMarkerGroupSelect'
  | 'hasInstagramFollowData'
  | 'hasInstagramProfileVisitData'
  | 'reportCurrency'
  | 'trendLoading'
  | 'trendSectionState'
> & ReportSectionControlProps;

const defaultMetricKeys: ReportMetricKey[] = ['spend', 'revenue', 'roas', 'conversions', 'cpa', 'cpc', 'ctr', 'impressions', 'clicks'];
const generalChartMetricKeys: ReportMetricKey[] = [
  'spend',
  'revenue',
  'conversions',
  'roas',
  'impressions',
  'clicks',
  'ctr',
  'cpc',
  'cpm',
  'cpa',
  'instagramFollows',
  'costPerInstagramFollow',
  'instagramProfileVisits',
  'costPerInstagramProfileVisit',
];
const defaultGeneralChartMetrics: ReportMetricKey[] = ['spend', 'revenue', 'conversions', 'impressions', 'clicks'];

export function ChartBlock({ embedded = false, props }: { embedded?: boolean; props: PerformanceTrendProps }) {
  const chartState = props.trendSectionState as ReportSectionStateValue;
  const chartGrouping = (props.chartGrouping || 'day') as ReportGrouping;
  const groupingLabel = chartGrouping === 'day' ? 'Daily' : chartGrouping === 'week' ? 'Weekly' : 'Monthly';
  const { groupedCurrentTrend, groupedPreviousTrend } = props;
  const metricLabelOverrides = props.conversionMetricCopy as ReportMetricLabelOverrides | null | undefined;
  const [visibleMetricKeys, setVisibleMetricKeys] = useState<ReportMetricKey[]>(defaultGeneralChartMetrics);
  const availableMetricKeys = useMemo(() => {
    const displayMetricKeys = new Set<ReportMetricKey>((props.displayKpiMetricKeys || defaultMetricKeys) as ReportMetricKey[]);

    return generalChartMetricKeys.filter((metricKey) => {
      if ((metricKey === 'instagramFollows' || metricKey === 'costPerInstagramFollow') && !props.hasInstagramFollowData) {
        return false;
      }

      if ((metricKey === 'instagramProfileVisits' || metricKey === 'costPerInstagramProfileVisit') && !props.hasInstagramProfileVisitData) {
        return false;
      }

      return displayMetricKeys.has(metricKey)
        || groupedCurrentTrend.some((bucket) => bucket.summary?.[metricKey] !== null && bucket.summary?.[metricKey] !== undefined);
    });
  }, [groupedCurrentTrend, props.displayKpiMetricKeys, props.hasInstagramFollowData, props.hasInstagramProfileVisitData]);
  const activeMetricKeys = useMemo(
    () => visibleMetricKeys.filter((metricKey) => availableMetricKeys.includes(metricKey)),
    [availableMetricKeys, visibleMetricKeys],
  );
  const chartLabels = groupedCurrentTrend.map((bucket) => bucket.label);
  const chartSeries = useMemo<ReportLineSeries[]>(() => activeMetricKeys.map((metricKey) => ({
    id: metricKey,
    label: getReportMetricLabel(metricKey, metricLabelOverrides),
    color: reportMetricMeta[metricKey].color,
    metric: metricKey,
    values: groupedCurrentTrend.map((bucket) => bucket.summary?.[metricKey] ?? null),
    comparisonValues: groupedCurrentTrend.map((_, index) => groupedPreviousTrend[index]?.summary?.[metricKey] ?? null),
  })), [activeMetricKeys, groupedCurrentTrend, groupedPreviousTrend, metricLabelOverrides]);

  function handleMetricToggle(metricKey: ReportMetricKey) {
    setVisibleMetricKeys((current) => (
      current.includes(metricKey)
        ? current.filter((item) => item !== metricKey)
        : [...current, metricKey]
    ));
  }

  return (
    <section className={embedded ? 'adpulse-chart-block adpulse-chart-block--embedded' : 'adpulse-card adpulse-chart-block'}>
      <div className="adpulse-section-header">
        <div>
          <h2>Performance over time</h2>
          <p>{props.chartScopeLabel || 'Daily performance trend'}</p>
        </div>
        <span className="adpulse-subtle-pill">{groupingLabel}</span>
      </div>
      {chartState === 'unavailable' ? (
        <SectionState message="Trend data unavailable for the selected date range." />
      ) : chartState === 'no_data' ? (
        <SectionState message="No time-series data for the selected range yet." />
      ) : (
        <ReportMultiMetricChart
          activeMarkerId={props.activeMarkerId}
          buckets={groupedCurrentTrend}
          currency={props.reportCurrency || undefined}
          isLoading={props.trendLoading || chartState === 'loading'}
          labels={chartLabels}
          markerGroups={props.chartMarkerGroupsWithTooltips || []}
          onMarkerSelect={(groupId) => props.handleMarkerGroupSelect?.(groupId, props.chartMarkerGroupsWithTooltips || [])}
          scopeLabel={props.chartScopeLabel}
          series={chartSeries}
        />
      )}
      <div aria-label="Chart metrics" className="metric-pill-row adpulse-chart-metric-row">
        {availableMetricKeys.map((metricKey) => {
          const isActive = activeMetricKeys.includes(metricKey);
          return (
            <button
              aria-pressed={isActive}
              className={`metric-pill ${isActive ? 'is-active' : ''}`}
              key={metricKey}
              onClick={() => handleMetricToggle(metricKey)}
              style={{ '--metric-color': reportMetricMeta[metricKey].color } as CSSProperties}
              type="button"
            >
              <span className="metric-pill__swatch" />
              <span>{getReportMetricLabel(metricKey, metricLabelOverrides)}</span>
            </button>
          );
        })}
      </div>
      {props.chartError ? <p className="muted-text">Trend data unavailable: {endSentence(props.chartError)}</p> : null}
    </section>
  );
}
