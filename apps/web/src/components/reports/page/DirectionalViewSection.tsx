import { FunnelTimelineChart } from '../funnel/FunnelTimelineChart';
import { ReportSectionState as SectionState } from '../ReportSectionState';
import type { AudienceCalculationMode } from '../../../services/reports/funnelImpactModels';
import type { ReportsPageData } from './ReportsPageContent.types';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';

export type DirectionalViewProps = Pick<ReportsPageData,
  | 'audienceCalculationMode'
  | 'funnelImpactLoading'
  | 'funnelImpactPaymentsResponse'
  | 'funnelImpactResponse'
  | 'funnelImpactSignalsResponse'
  | 'reportCurrency'
> & ReportSectionControlProps;

export function DirectionalViewSection({ props }: { props: DirectionalViewProps }) {
  const response = props.funnelImpactResponse;
  const currency = response?.currency ?? props.funnelImpactPaymentsResponse?.currency ?? props.reportCurrency;
  const hasSignalsData = Boolean(props.funnelImpactSignalsResponse);
  const hasPaymentsData = Boolean(props.funnelImpactPaymentsResponse?.summary) && props.funnelImpactPaymentsResponse?.availability?.data !== 'unavailable';
  const hasAudienceData = Boolean(response?.dataQuality.hasAudience);
  const collapsed = isReportSectionCollapsed(props, 'directionalView');

  return (
    <section className="business-report-section directional-view-section">
      <div className="business-report-section__header">
        <div>
          <h2>Directional View</h2>
          <p>Compare spend, audience signals, and payments over time.</p>
        </div>
        {reportSectionToggle(props, 'directionalView', 'Directional View')}
      </div>
      {collapsed ? null : response || props.funnelImpactLoading ? (
        <FunnelTimelineChart
          audienceCalculationMode={(props.audienceCalculationMode || 'new_audience') as AudienceCalculationMode}
          bestLag={response?.bestLag}
          currency={currency}
          daily={response?.daily || []}
          hasAudienceData={hasAudienceData}
          hasPaymentsData={hasPaymentsData}
          hasSignalsData={hasSignalsData}
          isLoading={Boolean(props.funnelImpactLoading && !response)}
        />
      ) : (
        <SectionState message="Select a valid date range to inspect directional business impact." />
      )}
    </section>
  );
}
