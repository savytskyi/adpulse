import { endSentence } from '../../../lib/formatters';
import { useMemo } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { getReportAttributionModelLabel, type ReportAttributionModel } from '../../../lib/reportAttribution';
import { formatReportDateRange } from '../../../lib/reportDateRange';
import { resolveReportTabFromPathname, resolveReportTabFromSearchParams } from '../../../lib/reportTabs';
import { ReportChangeMarkerLayer } from './ReportChangeMarkerLayer';
import { ReportsHeader } from './ReportsHeader';
import { ReportTabContent } from './ReportTabContent';
import type { ReportDataWarning } from '../../../lib/types';
import type { ReportsPageData } from './ReportsPageContent.types';

export function ReportsPageContent(props: ReportsPageData) {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const activeTab = resolveReportTabFromPathname(location.pathname) || resolveReportTabFromSearchParams(searchParams);
  const attributionLabel = getReportAttributionModelLabel((props.selectedAttributionModel || 'last_click') as ReportAttributionModel);
  const reportRangeLabel = formatReportDateRange(props.startDate, props.endDate);
  const notices = useMemo(
    () => [
      activeTab === 'sales' ? null : props.rangeValidationMessage,
      props.actionError,
      props.actionMessage,
      ...(props.loadNotices || []),
      props.summaryError ? `Performance summary unavailable: ${props.summaryError}. Showing totals from available campaign data.` : null,
      props.comparisonError && props.compareWithPrevious ? `${props.comparisonLegendLabel} comparison unavailable: ${endSentence(props.comparisonError)}` : null,
      ...(props.partialFailureNotices || []),
      ...(props.analyticsWarnings || []),
      ...(props.coreFunnelResponse?.warnings || []).map((warning: ReportDataWarning) => warning.message),
      ...(props.paymentsReportResponse?.provenance?.warnings || []),
    ].filter((notice, index, all) => Boolean(notice) && all.indexOf(notice) === index) as string[],
    [activeTab, props.actionError, props.actionMessage, props.analyticsWarnings, props.coreFunnelResponse, props.paymentsReportResponse, props.compareWithPrevious, props.comparisonError, props.comparisonLegendLabel, props.loadNotices, props.partialFailureNotices, props.rangeValidationMessage, props.summaryError],
  );

  return (
    <div className={`adpulse-dashboard-page business-report-page business-report-page--${activeTab}`}>
      <div className="adpulse-dashboard-content business-report-content">
        <ReportsHeader
          activeTab={activeTab}
          attributionLabel={attributionLabel}
          props={props}
          reportRangeLabel={reportRangeLabel}
          searchParams={searchParams}
        />

        {notices.length > 0 ? (
          <div className="adpulse-notice-stack" role="status">
            {notices.map((notice) => <p key={notice}>{notice}</p>)}
          </div>
        ) : null}

        <div className="business-report-tab-panel">
          <ReportTabContent activeTab={activeTab} props={props} />
        </div>
        <ReportChangeMarkerLayer props={props} />
      </div>
    </div>
  );
}
