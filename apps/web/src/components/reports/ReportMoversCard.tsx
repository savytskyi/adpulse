import type { ReactNode } from 'react';
import { RowSkeletonList } from '../LoadingSkeleton';
import { ReportSectionState as SectionState } from './ReportSectionState';

type ReportSectionStateValue = 'loading' | 'unavailable' | 'no_data' | 'ready';

export function ReportMoversCard({
  declinersContent,
  gainersContent,
  rowSectionState,
}: {
  declinersContent: ReactNode;
  gainersContent: ReactNode;
  rowSectionState: ReportSectionStateValue;
}) {
  return (
    <article className="panel-card nested-panel report-visual-card">
      <h4>Biggest changes</h4>
      <p className="report-section-intro">These movers show which campaigns changed fastest versus the comparison period.</p>
      {rowSectionState === 'loading' ? (
        <div className="report-movers-grid">
          <div>
            <h5>Top gainers</h5>
            <RowSkeletonList className="report-movers-list" />
          </div>
          <div>
            <h5>Top decliners</h5>
            <RowSkeletonList className="report-movers-list" />
          </div>
        </div>
      ) : rowSectionState === 'unavailable' ? (
        <SectionState message="Diagnostics are unavailable for the selected date range right now." />
      ) : rowSectionState === 'no_data' ? (
        <SectionState message="No diagnostics are available because the selected date range or filters returned no data." />
      ) : (
        <div className="report-movers-grid">
          <div>
            <h5>Top gainers</h5>
            <div className="report-movers-list">{gainersContent}</div>
          </div>
          <div>
            <h5>Top decliners</h5>
            <div className="report-movers-list">{declinersContent}</div>
          </div>
        </div>
      )}
    </article>
  );
}
