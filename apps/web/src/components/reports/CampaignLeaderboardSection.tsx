import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { TableSkeleton } from '../LoadingSkeleton';
import { PlatformIcon } from '../PlatformIcon';
import { formatCount, formatMoney, formatNumber } from '../../lib/formatters';
import { buildReportBenchmarks, type ReportBenchmarks } from '../../lib/reportBenchmarks';
import {
  formatCampaignStatusLabel,
  getCappedCampaignTriageStates,
  getCampaignTriageState,
  getPlatformLabel,
  normalizeCampaignStatus,
  type CampaignSortColumn,
  type CampaignSortDirection,
  type CampaignStatusFilter,
  type CampaignTriageContext,
  type CampaignTriageFilter,
  type CampaignTriageLabelContext,
  type CampaignTriageState,
} from '../../lib/reportTable';
import { getCampaignSelectionId } from '../../lib/reportsDashboard';
import type { CampaignRow } from '../../lib/types';
import { ReportSectionState as SectionState } from './ReportSectionState';

type ReportSectionStateValue = 'loading' | 'unavailable' | 'no_data' | 'ready';

interface AccountOption {
  value: string;
  label: string;
}

interface TriageOption {
  value: CampaignTriageFilter;
  label: string;
}

const compactPageSize = 15;

const emptyCampaignActiveDays = new Map<string, number>();

type OptionalLeaderboardMetric = 'instagramFollows' | 'costPerInstagramFollow' | 'instagramProfileVisits' | 'costPerInstagramProfileVisit';
type LeaderboardMetricColumn = Exclude<CampaignSortColumn, 'campaignName' | 'platform' | 'status' | 'deltaSpend'>;
type MetricLabelOverrides = Partial<Record<CampaignSortColumn, { label: string }>>;

const leaderboardColumns: Array<{ key: CampaignSortColumn; label: string; optionalMetric?: OptionalLeaderboardMetric }> = [
  { key: 'campaignName', label: 'Campaign name' },
  { key: 'status', label: 'Performance status' },
  { key: 'spend', label: 'Spend' },
  { key: 'revenue', label: 'Attributed revenue' },
  { key: 'roas', label: 'Attributed ROAS' },
  { key: 'impressions', label: 'Impr.' },
  { key: 'clicks', label: 'Clicks' },
  { key: 'ctr', label: 'CTR' },
  { key: 'cpc', label: 'CPC' },
  { key: 'cpm', label: 'CPM' },
  { key: 'conversions', label: 'Conversions' },
  { key: 'instagramFollows', label: 'Instagram follows', optionalMetric: 'instagramFollows' },
  { key: 'costPerInstagramFollow', label: 'Cost per Instagram follow', optionalMetric: 'costPerInstagramFollow' },
  { key: 'instagramProfileVisits', label: 'Profile visits', optionalMetric: 'instagramProfileVisits' },
  { key: 'costPerInstagramProfileVisit', label: 'Cost per profile visit', optionalMetric: 'costPerInstagramProfileVisit' },
  { key: 'cpa', label: 'CPA' },
];

function hasCampaignMetricData(rows: CampaignRow[], metric: OptionalLeaderboardMetric) {
  return rows.some((row) => row[metric] !== null && row[metric] !== undefined);
}

function getLeaderboardRowClassName(row: CampaignRow, triageState: CampaignTriageState) {
  const classes: string[] = [];
  if (triageState.key === 'wastingSpend' || triageState.key === 'atRisk') {
    classes.push('campaign-row--issue');
  } else if (triageState.key === 'scaling' || triageState.key === 'relativeLeader') {
    classes.push('campaign-row--best');
  }

  const statusTone = normalizeCampaignStatus(row.status);
  if (statusTone === 'paused' || statusTone === 'removed') {
    classes.push('campaign-row--dimmed');
  }

  return classes.join(' ');
}

function formatLeaderboardMetric(row: CampaignRow, column: CampaignSortColumn, currency?: string | null) {
  switch (column) {
    case 'spend':
      return formatMoney(row.spend, currency || undefined);
    case 'revenue':
      return formatMoney(row.revenue, currency || undefined);
    case 'conversions':
      return formatCount(row.conversions);
    case 'roas':
      return formatNumber(row.roas);
    case 'cpa':
      return formatMoney(row.cpa, currency || undefined);
    case 'ctr':
      return row.ctr === null ? 'n/a' : `${formatNumber(row.ctr)}%`;
    case 'cpc':
      return formatMoney(row.cpc, currency || undefined);
    case 'cpm':
      return formatMoney(row.cpm, currency || undefined);
    case 'impressions':
      return formatCount(row.impressions, 0);
    case 'clicks':
      return formatCount(row.clicks, 0);
    case 'instagramFollows':
      return formatCount(row.instagramFollows ?? null, 0);
    case 'costPerInstagramFollow':
      return formatMoney(row.costPerInstagramFollow ?? null, currency || undefined);
    case 'instagramProfileVisits':
      return formatCount(row.instagramProfileVisits ?? null, 0);
    case 'costPerInstagramProfileVisit':
      return formatMoney(row.costPerInstagramProfileVisit ?? null, currency || undefined);
    default:
      return '';
  }
}

function formatLeaderboardDelta(delta: number) {
  return `${delta > 0 ? '+' : ''}${formatNumber(delta)}%`;
}

function getLeaderboardDeltaTone(column: LeaderboardMetricColumn, delta: number) {
  if (delta === 0 || column === 'spend' || column === 'impressions' || column === 'clicks') {
    return 'neutral';
  }

  if (column === 'cpa' || column === 'costPerInstagramFollow' || column === 'costPerInstagramProfileVisit' || column === 'cpc' || column === 'cpm') {
    return delta < 0 ? 'good' : 'bad';
  }

  return delta > 0 ? 'good' : 'bad';
}

function renderLeaderboardMetricCell(row: CampaignRow, column: { key: LeaderboardMetricColumn; label: string }, currency: string | null | undefined, comparisonLabel: string) {
  const delta = row.deltas[column.key];
  const formattedDelta = typeof delta === 'number' ? formatLeaderboardDelta(delta) : null;
  const deltaTone = typeof delta === 'number' ? getLeaderboardDeltaTone(column.key, delta) : null;

  return (
    <span className="adpulse-campaign-metric-cell">
      <strong>{formatLeaderboardMetric(row, column.key, currency)}</strong>
      {formattedDelta ? (
        <span
          aria-label={`${column.label} change ${formattedDelta} vs ${comparisonLabel}`}
          className={`trend-pill trend-pill--${deltaTone}`}
          title={`${formattedDelta} vs ${comparisonLabel}`}
        >
          {formattedDelta}
        </span>
      ) : null}
    </span>
  );
}

export function CampaignLeaderboardSection({
  accountOptions,
  campaignActiveDays = emptyCampaignActiveDays,
  collapsed,
  comparisonLabel = 'previous period',
  headerAction,
  onAccountChange,
  onPlatformChange,
  onSearchQueryChange,
  onSelectedCampaignTriageChange,
  onSortChange,
  onStatusChange,
  platformOptions,
  reportCurrency,
  metricLabelOverrides,
  rowSectionState,
  searchQuery,
  searchedRowCount,
  selectedAccountId,
  selectedCampaignTriage,
  selectedPlatform,
  selectedStatus,
  sortColumn,
  sortDirection,
  sortedRows,
  triageBenchmarks,
  triageContextBase,
  triageCounts,
  triageOptions,
  triageRangeDays = 0,
  triageSummary,
}: {
  accountOptions: AccountOption[];
  campaignActiveDays?: Map<string, number>;
  collapsed: boolean;
  comparisonLabel?: string;
  headerAction: ReactNode;
  onAccountChange: (accountId: string) => void;
  onPlatformChange: (platform: string) => void;
  onSearchQueryChange: (query: string) => void;
  onSelectedCampaignTriageChange: (filter: CampaignTriageFilter) => void;
  onSortChange: (column: CampaignSortColumn) => void;
  onStatusChange: (status: CampaignStatusFilter) => void;
  platformOptions: string[];
  reportCurrency?: string | null;
  metricLabelOverrides?: MetricLabelOverrides | null;
  rowSectionState: ReportSectionStateValue;
  searchQuery: string;
  searchedRowCount: number;
  selectedAccountId: string;
  selectedCampaignTriage: CampaignTriageFilter;
  selectedPlatform: string;
  selectedStatus: CampaignStatusFilter;
  sortColumn: CampaignSortColumn;
  sortDirection: CampaignSortDirection;
  sortedRows: CampaignRow[];
  triageBenchmarks?: ReportBenchmarks;
  triageContextBase?: CampaignTriageLabelContext;
  triageCounts: Record<string, number>;
  triageOptions: TriageOption[];
  triageRangeDays?: number;
  triageSummary: string;
}) {
  const filterKey = JSON.stringify([searchQuery, selectedAccountId, selectedCampaignTriage, selectedPlatform, selectedStatus]);
  const [page, setPage] = useState({ filterKey, index: 0 });
  if (page.filterKey !== filterKey) setPage({ filterKey, index: 0 });
  const visibleColumns = useMemo(
    () => leaderboardColumns
      .filter((column) => !column.optionalMetric || hasCampaignMetricData(sortedRows, column.optionalMetric))
      .map((column) => ({ ...column, label: metricLabelOverrides?.[column.key]?.label || column.label })),
    [metricLabelOverrides, sortedRows],
  );
  const resolvedTriageBenchmarks = useMemo(
    () => triageBenchmarks || buildReportBenchmarks(sortedRows, triageContextBase?.accountInterpretation),
    [sortedRows, triageBenchmarks, triageContextBase],
  );
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / compactPageSize));
  const safePageIndex = Math.min(page.filterKey === filterKey ? page.index : 0, pageCount - 1);
  const pageStart = safePageIndex * compactPageSize;
  const pageRows = useMemo(() => sortedRows.slice(pageStart, pageStart + compactPageSize), [pageStart, sortedRows]);
  const triageStateByRow = useMemo(
    () => getCappedCampaignTriageStates(sortedRows, resolvedTriageBenchmarks, (row) => ({
      ...triageContextBase,
      activeDays: campaignActiveDays.get(getCampaignSelectionId(row)),
      rangeDays: triageRangeDays,
    })),
    [campaignActiveDays, resolvedTriageBenchmarks, sortedRows, triageContextBase, triageRangeDays],
  );
  const firstVisibleRow = sortedRows.length === 0 ? 0 : pageStart + 1;
  const lastVisibleRow = Math.min(pageStart + pageRows.length, sortedRows.length);

  return (
    <section className="panel-card ads-campaign-leaderboard-section">
      <div className="section-header">
        <div>
          <h3>Campaign leaderboard</h3>
          <p>Filter by platform, channel, and account, then search campaign names to find what to work on, or keep watching.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : (
        <>
          <div className="page-grid report-filters ads-leaderboard-filters">
            <label>
              Platform filter
              <select onChange={(event) => onPlatformChange(event.target.value)} value={selectedPlatform}>
                <option value="all">All platforms</option>
                {platformOptions.map((platform) => (
                  <option key={platform} value={platform}>{getPlatformLabel(platform)}</option>
                ))}
              </select>
            </label>
            <label>
              Account filter
              <select onChange={(event) => onAccountChange(event.target.value)} value={selectedAccountId}>
                <option value="all">All accounts</option>
                {accountOptions.map((account) => (
                  <option key={account.value} value={account.value}>{account.label}</option>
                ))}
              </select>
            </label>
            <label>
              Status filter
              <select onChange={(event) => onStatusChange(event.target.value as CampaignStatusFilter)} value={selectedStatus}>
                <option value="all">All statuses</option>
                <option value="enabled">Enabled</option>
                <option value="paused">Paused</option>
                <option value="removed">Removed</option>
              </select>
            </label>
            <label>
              Search campaigns
              <input onChange={(event) => onSearchQueryChange(event.target.value)} placeholder="Search campaigns" type="search" value={searchQuery} />
            </label>
            <label>
              Campaign group
              <select onChange={(event) => onSelectedCampaignTriageChange(event.target.value as CampaignTriageFilter)} value={selectedCampaignTriage}>
                {triageOptions.map((option) => {
                  const count = option.value === 'all' ? searchedRowCount : triageCounts[option.value] || 0;
                  return <option key={option.value} value={option.value}>{`${option.label} (${count})`}</option>;
                })}
              </select>
            </label>
          </div>
          {rowSectionState === 'loading' || rowSectionState === 'unavailable' || rowSectionState === 'no_data' ? null : <p className="report-section-intro">{triageSummary}</p>}
          {rowSectionState === 'loading' ? (
            <TableSkeleton className="table-shell table-shell--report" columns={visibleColumns.length} rows={compactPageSize} tableClassName="campaign-table campaign-table--reports ads-campaign-table" />
          ) : rowSectionState === 'unavailable' ? (
            <SectionState message="Campaign data is unavailable for the selected date range right now." />
          ) : rowSectionState === 'no_data' ? (
            <SectionState message="No campaigns matched the selected date range or filters." />
          ) : (
            <>
              <div className="table-shell table-shell--report ads-campaign-table-shell">
                <table className="campaign-table campaign-table--reports ads-campaign-table">
                  <thead>
                    <tr>
                      {visibleColumns.map((column) => (
                        <th aria-sort={sortColumn === column.key ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'} key={column.key} scope="col">
                          <button className="table-sort-button" onClick={() => onSortChange(column.key)} type="button">
                            <span>{column.label}</span>
                            {sortColumn === column.key ? <span aria-hidden="true" className={`table-sort-indicator table-sort-indicator--${sortDirection}`} /> : null}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.length === 0 ? (
                      <tr>
                        <td className="table-empty-state" colSpan={visibleColumns.length}>No campaigns match the current filters.</td>
                      </tr>
                    ) : pageRows.map((row) => {
                      const campaignSelectionId = getCampaignSelectionId(row);
                      const statusTone = normalizeCampaignStatus(row.status);
                      const statusLabel = formatCampaignStatusLabel(row.status);
                      const triageContext = {
                        ...triageContextBase,
                        activeDays: campaignActiveDays.get(campaignSelectionId),
                        rangeDays: triageRangeDays,
                      } satisfies CampaignTriageContext;
                      const triageState = triageStateByRow.get(row) || getCampaignTriageState(row, resolvedTriageBenchmarks, triageContext);

                      return (
                        <tr className={getLeaderboardRowClassName(row, triageState)} key={campaignSelectionId}>
                          <td className="ads-campaign-table__campaign-cell">
                            <span aria-label={`${getPlatformLabel(row.platform)} platform`} className="ads-campaign-table__platform" role="img" title={getPlatformLabel(row.platform)}>
                              <PlatformIcon platform={row.platform} size={13} />
                            </span>
                            <span>
                              <span className="table-primary">{row.campaignName}</span>
                              <span className="table-secondary ads-campaign-table__campaign-detail">
                                <span className={`ads-campaign-status ads-campaign-status--${statusTone}`}>{statusLabel}</span>
                                <span>{row.accountName}</span>
                              </span>
                            </span>
                          </td>
                          <td>
                            <div className="ads-campaign-table__state-cell">
                              <span className={`campaign-pill campaign-pill--${triageState.tone}`}>{triageState.label}</span>
                              <span className="ads-campaign-table__state-summary">{triageState.summary}</span>
                            </div>
                          </td>
                          {visibleColumns.slice(2).map((column) => (
                            <td className="campaign-table__metric-cell" key={column.key}>{renderLeaderboardMetricCell(row, column as typeof column & { key: LeaderboardMetricColumn }, reportCurrency, comparisonLabel)}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="ads-campaign-table-pagination">
                <span>Showing {firstVisibleRow} to {lastVisibleRow} of {sortedRows.length} campaigns</span>
                <div>
                  <button aria-label="Previous campaign page" disabled={safePageIndex === 0} onClick={() => setPage({ filterKey, index: safePageIndex - 1 })} type="button">‹</button>
                  <span>{safePageIndex + 1}</span>
                  <button aria-label="Next campaign page" disabled={safePageIndex >= pageCount - 1} onClick={() => setPage({ filterKey, index: safePageIndex + 1 })} type="button">›</button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
