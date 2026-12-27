import type { ReportCostOutcomeMetric, ReportPrimaryOutcomeMetric } from '../../lib/reportMetricModel';
import { MetricCardSkeletonGrid, TableSkeleton } from '../LoadingSkeleton';
import { MetricCard } from '../MetricCard';
import { endSentence, formatCount, formatMoney, formatNumber } from '../../lib/formatters';
import { metricColors } from '../../lib/dataTypePalette';
import type { ReportBreakdownResponse } from '../../lib/types';

function capitalize(value: string) {
  return value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : value;
}

export function FocusedBreakdownPanel({
  costMetricLabel,
  costMetric,
  currency = 'EUR',
  error,
  focusEntityId,
  focusLabel,
  loading,
  primaryMetric,
  primaryResultLabel,
  response,
}: {
  costMetricLabel: string;
  costMetric: ReportCostOutcomeMetric;
  currency?: string;
  error: string | null;
  focusEntityId: string;
  focusLabel: string | null;
  loading: boolean;
  primaryMetric: ReportPrimaryOutcomeMetric;
  primaryResultLabel: string;
  response: ReportBreakdownResponse | null;
}) {
  const rows = response?.rows || [];
  const focusedRow = rows.find((row) => row.entityId === focusEntityId) || null;
  const peerRows = focusedRow
    ? focusedRow.entityLevel === 'ad' && focusedRow.adSetId
      ? rows.filter((row) => row.adSetId === focusedRow.adSetId)
      : rows.filter((row) => row.platform === focusedRow.platform && row.accountId === focusedRow.accountId && row.campaignId === focusedRow.campaignId)
    : [];
  const focusedResultCount = focusedRow ? focusedRow[primaryMetric] ?? null : null;
  const focusedCostMetric = focusedRow ? focusedRow[costMetric] ?? null : null;
  const entityLabel = capitalize(focusedRow?.entityLabel || 'ad set');
  const summary = focusedRow
    ? `${focusLabel || focusedRow.entityName} generated ${formatMoney(focusedRow.spend, currency)}, ${formatCount(focusedResultCount)} ${primaryResultLabel.toLowerCase()}, and ${focusedRow.roas !== null ? `ROAS ${formatNumber(focusedRow.roas)}` : focusedCostMetric !== null ? `${costMetricLabel} ${formatMoney(focusedCostMetric, currency)}` : 'no efficiency signal yet'} in the selected range.${peerRows.length > 1 ? ` Comparing it against ${peerRows.length - 1} sibling ${focusedRow.entityLabel}${peerRows.length - 1 === 1 ? '' : 's'} in ${focusedRow.campaignName}.` : ''}`
    : null;

  return (
    <section className="panel-card report-visual-card">
      <div className="section-header">
        <div>
          <h3>Focused {focusedRow?.entityLabel || 'ad set'} details</h3>
          <p>Lower-level evidence for the selected insight, while the main charts below stay aligned to the broader report view.</p>
        </div>
      </div>

      {loading ? (
        <>
          <MetricCardSkeletonGrid className="report-summary-strip" count={5} />
          <TableSkeleton className="table-shell table-shell--report" columns={6} rows={3} tableClassName="campaign-table campaign-table--reports" />
        </>
      ) : null}
      {error ? <p className="muted-text">Focused entity details unavailable: {endSentence(error)}</p> : null}
      {!loading && !error && !focusedRow ? <p className="muted-text">Lower-level live details were not available for this focused insight in the selected range.</p> : null}

      {!loading && focusedRow ? (
        <>
          <p className="report-section-intro">{summary}</p>
          <div className="report-summary-strip">
            <MetricCard accentColor={metricColors.spend} currency={currency} kind="currency" label="Spend" value={focusedRow.spend} />
            <MetricCard accentColor={metricColors.revenue} currency={currency} kind="currency" label="Attributed revenue" value={focusedRow.revenue} />
            <MetricCard accentColor={metricColors.roas} kind="number" label="Attributed ROAS" value={focusedRow.roas} />
            <MetricCard accentColor={metricColors[primaryMetric]} kind="number" label={primaryResultLabel} value={focusedResultCount} />
            <MetricCard accentColor={metricColors[costMetric]} currency={currency} kind="currency" label={costMetricLabel} value={focusedCostMetric} />
          </div>

          {peerRows.length > 1 ? (
            <div className="table-shell table-shell--report">
              <table className="campaign-table campaign-table--reports">
                <thead>
                  <tr>
                    <th scope="col">{entityLabel}</th>
                    <th scope="col">Spend</th>
                    <th scope="col">Attributed revenue</th>
                    <th scope="col">Attributed ROAS</th>
                    <th scope="col">{primaryResultLabel}</th>
                    <th scope="col">{costMetricLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {peerRows.map((row) => (
                    <tr className={row.entityId === focusEntityId ? 'report-breakdown-row--focused' : undefined} key={`${row.platform}:${row.accountId}:${row.entityId}`}>
                      <td>
                        <div className="table-primary">{row.entityName}</div>
                        <div className="table-secondary">{row.accountName}{row.entityId === focusEntityId ? ' · Focused insight' : ''}</div>
                      </td>
                      <td>{formatMoney(row.spend, currency)}</td>
                      <td>{formatMoney(row.revenue, currency)}</td>
                      <td>{formatNumber(row.roas)}</td>
                       <td>{formatCount(row[primaryMetric] ?? null)}</td>
                       <td>{formatMoney(row[costMetric] ?? null, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
