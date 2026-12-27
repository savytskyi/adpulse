import { CampaignMultiSelect } from '../CampaignMultiSelect';
import { ReportLineChart } from '../ReportLineChart';
import { ReportSectionState as SectionState } from '../ReportSectionState';
import { type ReportBreakdownMode, type ReportGrouping, type ReportMetricKey } from '../../../lib/reportsDashboard';
import type { ReportSectionStateValue, ReportsPageData } from './ReportsPageContent.types';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';

export type MainTrendProps = Pick<ReportsPageData,
  | 'activeMarkerId'
  | 'canMarkExactChartDate'
  | 'chartBreakdown'
  | 'chartGrouping'
  | 'chartLabels'
  | 'chartMetric'
  | 'chartScopeLabel'
  | 'chartSeries'
  | 'compareWithPrevious'
  | 'comparisonAvailable'
  | 'comparisonLegendLabel'
  | 'comparisonMode'
  | 'comparisonModeLabel'
  | 'conversionMetricCopy'
  | 'filteredRows'
  | 'groupedCurrentTrend'
  | 'hasInstagramFollowData'
  | 'hasInstagramProfileVisitData'
  | 'openMarkerComposer'
  | 'reportCurrency'
  | 'selectedCampaignIds'
  | 'setChartBreakdown'
  | 'setChartGrouping'
  | 'setChartMetric'
  | 'setCompareWithPrevious'
  | 'setSelectedCampaignIds'
  | 'setTopCampaignCount'
  | 'startDate'
  | 'topCampaignCount'
  | 'trendSectionState'
> & ReportSectionControlProps;

export function MainTrendSection({ props }: { props: MainTrendProps }) {
  const trendState = (props.trendSectionState || 'ready') as ReportSectionStateValue;
  const chartBreakdown = (props.chartBreakdown || 'total') as ReportBreakdownMode;
  const chartGrouping = (props.chartGrouping || 'day') as ReportGrouping;
  const chartMetric = (props.chartMetric || 'spend') as ReportMetricKey;
  const topCampaignCount = props.topCampaignCount || 5;
  const groupedCurrentTrend = props.groupedCurrentTrend || [];
  const comparisonModeLabel = props.comparisonModeLabel || 'previous period';
  const collapsed = isReportSectionCollapsed(props, 'mainTrend');
  const conversionLabel = props.conversionMetricCopy?.conversions?.label || 'Conversions';
  const cpaLabel = props.conversionMetricCopy?.cpa?.label || 'CPA';

  return (
    <section className="business-report-section main-trend-section">
      <div className="business-report-section__header">
        <div>
          <h2>Main Trend</h2>
          <p>Switch the metric, change the bucket size, and compare against the configured baseline.</p>
        </div>
        {reportSectionToggle(props, 'mainTrend', 'Main Trend')}
      </div>
      {collapsed ? null : (
        <>
          <div className="business-main-trend-controls">
            <div className="business-main-trend-controls__selects">
              <label className="business-report-control">
                <span>Metric</span>
                <select onChange={(event) => props.setChartMetric?.(event.target.value as ReportMetricKey)} value={chartMetric}>
                  <option value="spend">Spend</option>
                  <option value="revenue">Attributed revenue</option>
                  <option value="impressions">Impressions</option>
                  <option value="clicks">Clicks</option>
                  <option value="conversions">{conversionLabel}</option>
                  {props.hasInstagramFollowData ? <option value="instagramFollows">Instagram follows</option> : null}
                  {props.hasInstagramProfileVisitData ? <option value="instagramProfileVisits">Profile visits</option> : null}
                  <option value="ctr">CTR</option>
                  <option value="cpc">CPC</option>
                  <option value="cpm">CPM</option>
                  <option value="cpa">{cpaLabel}</option>
                  {props.hasInstagramFollowData ? <option value="costPerInstagramFollow">Cost per Instagram follow</option> : null}
                  {props.hasInstagramProfileVisitData ? <option value="costPerInstagramProfileVisit">Cost per profile visit</option> : null}
                  <option value="roas">Attributed ROAS</option>
                </select>
              </label>
              <label className="business-report-control">
                <span>Group by</span>
                <select onChange={(event) => props.setChartGrouping?.(event.target.value as ReportGrouping)} value={chartGrouping}>
                  <option value="day">Day</option>
                  <option value="week">Week</option>
                  <option value="month">Month</option>
                </select>
              </label>
              <label className="business-report-control">
                <span>Breakdown</span>
                <select onChange={(event) => props.setChartBreakdown?.(event.target.value as ReportBreakdownMode)} value={chartBreakdown}>
                  <option value="total">Total</option>
                  <option value="platform">Platform</option>
                  <option value="topCampaigns">Top campaigns</option>
                  <option value="selectedCampaigns">Selected campaigns</option>
                </select>
              </label>
              <label className="business-report-control">
                <span>Top N</span>
                <select disabled={chartBreakdown !== 'topCampaigns'} onChange={(event) => props.setTopCampaignCount?.(Number(event.target.value))} value={topCampaignCount}>
                  <option value={3}>3</option>
                  <option value={5}>5</option>
                  <option value={8}>8</option>
                </select>
              </label>
            </div>
            <div className="business-main-trend-controls__secondary">
              <label className="report-inline-toggle business-toggle-control">
                <input
                  checked={Boolean(props.compareWithPrevious)}
                  disabled={props.comparisonMode === 'none'}
                  onChange={(event) => props.setCompareWithPrevious?.(event.target.checked)}
                  type="checkbox"
                />
                <span>{props.comparisonMode === 'none' ? 'Comparison disabled in report settings' : `Compare with ${comparisonModeLabel}`}</span>
              </label>
              {chartBreakdown === 'selectedCampaigns' ? (
                <CampaignMultiSelect onChange={props.setSelectedCampaignIds} rows={props.filteredRows || []} selectedIds={props.selectedCampaignIds || []} />
              ) : null}
            </div>
          </div>
          {trendState === 'loading' ? (
            <ReportLineChart
              activeMarkerId={props.activeMarkerId}
              buckets={groupedCurrentTrend}
              comparisonLabel={props.comparisonLegendLabel}
              currency={props.reportCurrency || undefined}
              isLoading
              labels={props.chartLabels || []}
              metric={chartMetric}
              metricLabelOverrides={props.conversionMetricCopy}
              scopeLabel={props.chartScopeLabel}
              series={props.chartSeries || []}
              showComparison={false}
              summaryVariant="mainTrend"
            />
          ) : trendState === 'unavailable' ? (
            <SectionState message="Trend data unavailable for the selected date range." />
          ) : trendState === 'no_data' ? (
            <SectionState message="No time-series data for the selected range yet." />
          ) : (
            <ReportLineChart
              activeMarkerId={props.activeMarkerId}
              buckets={groupedCurrentTrend}
              comparisonLabel={props.comparisonLegendLabel}
              currency={props.reportCurrency || undefined}
              labels={props.chartLabels || []}
              metric={chartMetric}
              metricLabelOverrides={props.conversionMetricCopy}
              onBucketSelect={props.canMarkExactChartDate ? (bucketIndex) => props.openMarkerComposer?.(groupedCurrentTrend[bucketIndex]?.startDate || props.startDate) : undefined}
              scopeLabel={props.chartScopeLabel}
              series={props.chartSeries || []}
              showComparison={Boolean(props.compareWithPrevious && props.comparisonAvailable)}
              summaryVariant="mainTrend"
            />
          )}
        </>
      )}
    </section>
  );
}
