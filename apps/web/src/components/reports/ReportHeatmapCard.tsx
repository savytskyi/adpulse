import { InfoTooltip } from '../InfoTooltip';
import { ChartSkeleton } from '../LoadingSkeleton';
import { ReportHeatmap } from './ReportHeatmap';
import { ReportSectionState as SectionState } from './ReportSectionState';
import type { ReportDiagnosticNarrative } from '../../lib/reportsDashboard';
import type { ReportHourlySectionState } from '../../lib/reportAvailability';
import type { ReportHourlyCell } from '../../lib/types';

export function ReportHeatmapCard({
  cells,
  currency,
  heatmapNarrative,
  hourlySectionState,
  hourlyTemporaryFailureMessage,
  hourlyUnexpectedDetail,
  hourlyUnsupportedMessage,
  rangeValidationMessage,
}: {
  cells: ReportHourlyCell[] | null;
  currency?: string;
  heatmapNarrative: ReportDiagnosticNarrative | null;
  hourlySectionState: ReportHourlySectionState;
  hourlyTemporaryFailureMessage: string | null;
  hourlyUnexpectedDetail: string | null;
  hourlyUnsupportedMessage: string | null;
  rangeValidationMessage: string | null;
}) {
  return (
    <article className="panel-card nested-panel report-visual-card">
      <div className="report-visual-card__header">
        <h4>Day-of-week × hour heatmap</h4>
        <InfoTooltip content="Shows real hourly spend distribution when the connected platforms expose intraday reporting data." label="Heatmap" />
      </div>
      {hourlySectionState === 'unexpected_error' && hourlyUnexpectedDetail ? <p className="muted-text">{hourlyUnexpectedDetail}</p> : null}
      {hourlyUnsupportedMessage ? <p className="muted-text">{hourlyUnsupportedMessage}</p> : null}
      {hourlyTemporaryFailureMessage ? <p className="muted-text">{hourlyTemporaryFailureMessage}</p> : null}
      {hourlySectionState === 'loading' || hourlySectionState === 'not_supported' || hourlySectionState === 'no_data' || hourlySectionState === 'temporary_failure' || hourlySectionState === 'unexpected_error' || !heatmapNarrative ? null : (
        <p className="report-section-intro"><strong>{heatmapNarrative.title}</strong> {heatmapNarrative.detail}</p>
      )}
      {rangeValidationMessage ? (
        <SectionState message="Select a valid date range to load hourly data." />
      ) : hourlySectionState === 'loading' ? (
        <ChartSkeleton />
      ) : hourlySectionState === 'not_supported' ? (
        <SectionState message="Hourly breakdown is not yet available for this data source." />
      ) : hourlySectionState === 'temporary_failure' ? (
        <SectionState message="Hourly data is temporarily unavailable for the selected source right now." />
      ) : hourlySectionState === 'unexpected_error' ? (
        <SectionState message="Hourly breakdown hit an unexpected error right now." />
      ) : hourlySectionState === 'no_data' ? (
        <SectionState message="Not enough hourly data matched the selected date range or filters." />
      ) : (
        <ReportHeatmap cells={cells || []} currency={currency} />
      )}
    </article>
  );
}
