import type { ReportAttributionModel } from '../../../lib/reportAttribution';
import { reportAttributionModelOptions } from '../../../lib/reportAttribution';
import { getReportTabLabel, type ReportTabId } from '../../../lib/reportTabs';
import type { ReportsPageData } from './ReportsPageContent.types';
import { ReportSegmentTabs } from './ReportSegmentTabs';

export type ReportsHeaderData = Pick<ReportsPageData,
  | 'handleSendNow'
  | 'isWorkspaceReadOnly'
  | 'reportActionState'
  | 'reportDataSourceLabel'
  | 'reportFreshnessLabel'
  | 'selectedAttributionModel'
  | 'setSelectedAttributionModel'
>;

type ReportsHeaderProps = {
  activeTab: ReportTabId;
  attributionLabel: string;
  props: ReportsHeaderData;
  reportRangeLabel: string;
  searchParams: URLSearchParams;
};

export function ReportsHeader({ activeTab, attributionLabel, props, reportRangeLabel, searchParams }: ReportsHeaderProps) {
  const selectedAttributionModel = (props.selectedAttributionModel || 'last_click') as ReportAttributionModel;
  const reportTypeLabel = activeTab === 'reports' ? 'Reports list' : `${getReportTabLabel(activeTab)} report`;
  const isWorkspaceReadOnly = Boolean(props.isWorkspaceReadOnly);

  return (
    <section className="business-report-header">
      <div className="business-report-header__top">
        <div className="business-report-header__copy">
          <h1>Reports</h1>
          <p>{reportTypeLabel} · {reportRangeLabel} · {attributionLabel} attribution</p>
          {props.reportDataSourceLabel ? <p aria-label="Data source">{activeTab === 'sales' ? 'Ad data: ' : ''}{[props.reportDataSourceLabel, props.reportFreshnessLabel].filter(Boolean).join(' · ')}</p> : null}
        </div>
        <div className="business-report-header__controls">
          <label className="business-report-control">
            <span>Attribution model</span>
            <select
              aria-label="Attribution model"
              onChange={(event) => props.setSelectedAttributionModel?.(event.target.value as ReportAttributionModel)}
              value={selectedAttributionModel}
            >
              {reportAttributionModelOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <button
            aria-label="Send report now"
            className="adpulse-primary-button business-report-send-button"
            disabled={isWorkspaceReadOnly || props.reportActionState !== 'idle'}
            onClick={() => void props.handleSendNow()}
            title={isWorkspaceReadOnly ? 'Only the workspace owner can send reports.' : undefined}
            type="button"
          >
            {props.reportActionState === 'send' ? 'Sending...' : 'Send report'}
          </button>
        </div>
      </div>
      <ReportSegmentTabs activeTab={activeTab} searchParams={searchParams} />
    </section>
  );
}
