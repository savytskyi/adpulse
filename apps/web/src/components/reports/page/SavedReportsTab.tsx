import { DeliveryPreviewSection } from '../DeliveryPreviewSection';
import { RecentRunsSection } from '../RecentRunsSection';
import type { ReportsPageData } from './ReportsPageContent.types';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';

export type SavedReportsProps = Pick<ReportsPageData,
  | 'deliveryChannels'
  | 'deliveryPreviewNote'
  | 'handleExport'
  | 'handleOpenRun'
  | 'handlePreview'
  | 'isWorkspaceReadOnly'
  | 'rangeValidationMessage'
  | 'reportActionState'
  | 'loadingRunId'
  | 'runs'
  | 'runsLoading'
  | 'selectedRun'
> & ReportSectionControlProps;

export function SavedReportsTab({ props }: { props: SavedReportsProps }) {
  return (
    <div className="saved-reports-grid">
      <DeliveryPreviewSection
        collapsed={isReportSectionCollapsed(props, 'deliveryPreview')}
        deliveryChannels={props.deliveryChannels || []}
        deliveryPreviewNote={props.deliveryPreviewNote || 'Generate a report to preview the delivery copy.'}
        headerAction={reportSectionToggle(props, 'deliveryPreview', 'Delivery preview')}
        actions={(
          <div className="button-row">
            {!props.isWorkspaceReadOnly && props.handlePreview ? (
              <button
                className="primary-button"
                disabled={props.reportActionState !== 'idle'}
                onClick={props.handlePreview}
                type="button"
              >
                {props.reportActionState === 'preview' ? 'Generating preview…' : 'Preview report'}
              </button>
            ) : null}
            {props.selectedRun && props.handleExport ? (
              <button className="secondary-button" onClick={() => void props.handleExport(props.selectedRun!.id)} type="button">
                Download displayed report CSV
              </button>
            ) : null}
          </div>
        )}
        selectedRun={props.selectedRun || null}
      />
      <RecentRunsSection
        collapsed={isReportSectionCollapsed(props, 'recentRuns')}
        headerAction={reportSectionToggle(props, 'recentRuns', 'Recent runs')}
        loadingRunId={props.loadingRunId || null}
        onExport={props.handleExport || (() => undefined)}
        onOpenRun={props.handleOpenRun || (() => undefined)}
        runs={props.runs || []}
        runsLoading={props.runsLoading}
      />
    </div>
  );
}
