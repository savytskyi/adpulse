import type { ReactNode } from 'react';
import { LuClock3, LuDownload, LuEye } from 'react-icons/lu';
import { formatMoney, formatNumber, formatRelativeDate } from '../../lib/formatters';
import { resolveReportOutcomeMetricSelection } from '../../lib/reportMetricModel';
import { formatReportDateRange } from '../../lib/reportDateRange';
import { describeReportRun } from '../../lib/reportDataSource';
import type { ReportRunListItem } from '../../lib/types';

function formatRunCoverageDate(run: ReportRunListItem) {
  if (!run.periodStart || !run.periodEnd) {
    return 'n/a';
  }

  return formatReportDateRange(run.periodStart, run.periodEnd);
}

function formatRunSnapshot(run: ReportRunListItem) {
  if (!run.currency) return 'Currency unavailable';
  if (!run.conversionBreakdown?.audienceGrowthMetric) {
    return `ROAS ${formatNumber(run.summary.roas)}`;
  }

  const runOutcomeMetricSelection = resolveReportOutcomeMetricSelection({ audienceGrowthMetric: run.conversionBreakdown.audienceGrowthMetric });
  return runOutcomeMetricSelection.usesInstagramFollows
    ? `${runOutcomeMetricSelection.costLabel} ${formatMoney(run.summary.costPerInstagramFollow ?? null, run.currency)}`
    : `${run.conversionBreakdown.audienceGrowthMetric.costMetricLabel || 'CPA'} ${formatMoney(run.summary.cpa, run.currency)}`;
}

export function RecentRunsSection({
  collapsed = false,
  headerAction = null,
  loadingRunId,
  onExport,
  onOpenRun,
  runs,
  runsLoading = false,
}: {
  collapsed?: boolean;
  headerAction?: ReactNode;
  loadingRunId: string | null;
  onExport: (runId: string) => Promise<void> | void;
  onOpenRun: (runId: string) => Promise<void> | void;
  runs: ReportRunListItem[];
  runsLoading?: boolean;
}) {
  return (
    <section className="panel-card saved-report-card recent-runs-section">
      <div className="section-header">
        <div>
          <h3>Recent runs</h3>
          <p>Each run is a saved snapshot of a generated report for a specific date range. Preview report, Send report now, and scheduled delivery all create a run here. Daily snapshots, which Insights uses, are listed here too.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : (
        <>
          <p className="muted-text">The timestamp below is when the snapshot was generated, not the date range it covers. Close-together entries usually mean the same range was previewed or sent more than once.</p>
          {runsLoading ? <p role="status">Loading recent runs…</p> : runs.length === 0 ? (
            <p className="muted-text">No saved runs yet. Preview or send a report to create one.</p>
          ) : (
            <div className="table-shell saved-runs-table-shell">
              <div className="table-shell__scroll">
                <table className="saved-runs-table">
                  <thead>
                    <tr>
                      <th>Generated</th>
                      <th>Snapshot</th>
                      <th>Spend</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => (
                      <tr key={run.id}>
                        <td>
                          <span className="saved-runs-table__generated">
                            <span><LuClock3 aria-hidden="true" />{formatRelativeDate(run.createdAt)}</span>
                            <em>{formatRunCoverageDate(run)}</em>
                            <em>{describeReportRun(run)}</em>
                          </span>
                        </td>
                        <td>{formatRunSnapshot(run)}</td>
                        <td>{run.currency ? formatMoney(run.summary.spend, run.currency) : 'Unavailable'}</td>
                        <td>
                          <div className="saved-runs-table__actions">
                            <button className="secondary-button saved-runs-table__button saved-runs-table__button--view" disabled={loadingRunId === run.id} onClick={() => void onOpenRun(run.id)} type="button">
                              <LuEye aria-hidden="true" />
                              {loadingRunId === run.id ? 'Loading...' : 'View details'}
                            </button>
                            <button className="secondary-button saved-runs-table__button" onClick={() => void onExport(run.id)} type="button">
                              <LuDownload aria-hidden="true" />
                              Export CSV
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
