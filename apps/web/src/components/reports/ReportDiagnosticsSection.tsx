import type { ReactNode } from 'react';
import { ReportHeatmapCard } from './ReportHeatmapCard';
import { ReportMoversCard } from './ReportMoversCard';
import type { ReportDiagnosticNarrative } from '../../lib/reportsDashboard';
import type { ReportHourlyCell } from '../../lib/types';
import type { ReportHourlySectionState } from '../../lib/reportAvailability';

type ReportSectionStateValue = 'loading' | 'unavailable' | 'no_data' | 'ready';

export function ReportDiagnosticsSection({
  collapsed,
  declinersContent,
  filteredHourlyCells,
  gainersContent,
  headerAction,
  heatmapNarrative,
  hourlySectionState,
  hourlyTemporaryFailureMessage,
  hourlyUnexpectedDetail,
  hourlyUnsupportedMessage,
  rangeValidationMessage,
  reportCurrency,
  rowSectionState,
}: {
  collapsed: boolean;
  declinersContent: ReactNode;
  filteredHourlyCells: ReportHourlyCell[] | null;
  gainersContent: ReactNode;
  headerAction: ReactNode;
  heatmapNarrative: ReportDiagnosticNarrative | null;
  hourlySectionState: ReportHourlySectionState;
  hourlyTemporaryFailureMessage: string | null;
  hourlyUnexpectedDetail: string | null;
  hourlyUnsupportedMessage: string | null;
  rangeValidationMessage: string | null;
  reportCurrency?: string | null;
  rowSectionState: ReportSectionStateValue;
}) {
  return (
    <section className="panel-card ads-diagnostics-section">
      <div className="section-header">
        <div>
          <h3>Diagnostics</h3>
          <p>Use timing and change signals to explain why the report moved, not just what the totals say.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : (
        <>
          <div className="report-grid report-grid--diagnostics">
            <ReportHeatmapCard
              cells={filteredHourlyCells}
              currency={reportCurrency || undefined}
              heatmapNarrative={heatmapNarrative}
              hourlySectionState={hourlySectionState}
              hourlyTemporaryFailureMessage={hourlyTemporaryFailureMessage}
              hourlyUnexpectedDetail={hourlyUnexpectedDetail}
              hourlyUnsupportedMessage={hourlyUnsupportedMessage}
              rangeValidationMessage={rangeValidationMessage}
            />
            <ReportMoversCard declinersContent={declinersContent} gainersContent={gainersContent} rowSectionState={rowSectionState} />
          </div>
        </>
      )}
    </section>
  );
}
