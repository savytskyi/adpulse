import type { ReactNode } from 'react';
import { ChartSkeleton } from '../LoadingSkeleton';
import { ReportScatterPlot } from './ReportScatterPlot';
import { ReportSectionState as SectionState } from './ReportSectionState';
import {
  type ReportBubbleMetric,
  type ReportScatterGuide,
  type ReportScatterPoint,
  type ReportScatterYAxis,
} from '../../lib/reportsDashboard';

type ReportSectionStateValue = 'loading' | 'unavailable' | 'no_data' | 'ready';

export function CampaignEfficiencySection({
  availableAxes,
  bubbleMetric,
  collapsed,
  hasInstagramFollowData,
  hasInstagramProfileVisitData,
  headerAction,
  metricLabelOverrides,
  onBubbleMetricChange,
  onScatterYAxisChange,
  reportCurrency,
  resolvedScatterYAxis,
  rowSectionState,
  scatterGuide,
  scatterPoints,
}: {
  availableAxes: Record<ReportScatterYAxis, boolean>;
  bubbleMetric: ReportBubbleMetric;
  collapsed: boolean;
  hasInstagramFollowData: boolean;
  hasInstagramProfileVisitData: boolean;
  headerAction: ReactNode;
  metricLabelOverrides?: Partial<Record<ReportBubbleMetric | ReportScatterYAxis, { label: string }>> | null;
  onBubbleMetricChange: (metric: ReportBubbleMetric) => void;
  onScatterYAxisChange: (axis: ReportScatterYAxis) => void;
  reportCurrency?: string | null;
  resolvedScatterYAxis: ReportScatterYAxis;
  rowSectionState: ReportSectionStateValue;
  scatterGuide: ReportScatterGuide | null;
  scatterPoints: ReportScatterPoint[];
}) {
  return (
    <section className="panel-card ads-campaign-efficiency-section">
      <div className="section-header">
        <div>
          <h3>Campaign efficiency</h3>
          <p>Use spend on the x-axis and the selected efficiency metric on the y-axis to spot campaigns worth scaling or cutting.</p>
        </div>
        <div className="overview-filter-row">
          {headerAction}
          <label>
            Y-axis
            <select onChange={(event) => onScatterYAxisChange(event.target.value as ReportScatterYAxis)} value={resolvedScatterYAxis}>
              <option disabled={!availableAxes.roas} value="roas">Attributed ROAS</option>
              <option disabled={!availableAxes.cpa} value="cpa">{metricLabelOverrides?.cpa?.label || 'CPA'}</option>
              <option disabled={!availableAxes.costPerInstagramFollow} value="costPerInstagramFollow">Cost per Instagram follow</option>
              <option disabled={!availableAxes.costPerInstagramProfileVisit} value="costPerInstagramProfileVisit">Cost per profile visit</option>
            </select>
          </label>
          <label>
            Bubble size
            <select onChange={(event) => onBubbleMetricChange(event.target.value as ReportBubbleMetric)} value={bubbleMetric}>
              <option value="conversions">{metricLabelOverrides?.conversions?.label || 'Conversions'}</option>
              {hasInstagramFollowData ? <option value="instagramFollows">Instagram follows</option> : null}
              {hasInstagramProfileVisitData ? <option value="instagramProfileVisits">Profile visits</option> : null}
              <option value="revenue">Attributed revenue</option>
            </select>
          </label>
        </div>
      </div>
      {collapsed ? null : (
        <>
          {rowSectionState === 'loading' ? (
            <ChartSkeleton />
          ) : rowSectionState === 'unavailable' ? (
            <SectionState message="Campaign efficiency is unavailable for the selected date range right now." />
          ) : rowSectionState === 'no_data' ? (
            <SectionState message="No campaign efficiency data exists for the selected date range or filters." />
          ) : (
            <ReportScatterPlot bubbleMetric={bubbleMetric} currency={reportCurrency || undefined} guide={scatterGuide} metricLabelOverrides={metricLabelOverrides} points={scatterPoints} yAxis={resolvedScatterYAxis} />
          )}
        </>
      )}
    </section>
  );
}
