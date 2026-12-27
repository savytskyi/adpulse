import { CampaignLeaderboardSection } from '../CampaignLeaderboardSection';
import type { ReportSectionStateValue, ReportsPageData } from './ReportsPageContent.types';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';

export type CampaignLeaderboardProps = Pick<ReportsPageData,
  | 'accountOptions'
  | 'campaignActiveDays'
  | 'comparisonModeLabel'
  | 'conversionMetricCopy'
  | 'handleAccountChange'
  | 'handlePlatformChange'
  | 'handleSortChange'
  | 'handleStatusChange'
  | 'platformOptions'
  | 'reportCurrency'
  | 'searchQuery'
  | 'searchedRows'
  | 'selectedAccountId'
  | 'selectedCampaignTriage'
  | 'selectedPlatform'
  | 'selectedStatus'
  | 'setSearchQuery'
  | 'setSelectedCampaignTriage'
  | 'sortColumn'
  | 'sortDirection'
  | 'sortedRows'
  | 'triageBenchmarks'
  | 'triageCounts'
  | 'triageLabelContext'
  | 'triageOptions'
  | 'triageRangeDays'
  | 'triageSummary'
> & ReportSectionControlProps;

export function ReportCampaignLeaderboardSection({ props, rowSectionState }: { props: CampaignLeaderboardProps; rowSectionState: ReportSectionStateValue }) {
  return (
    <CampaignLeaderboardSection
      accountOptions={props.accountOptions || []}
      campaignActiveDays={props.campaignActiveDays || new Map()}
      collapsed={isReportSectionCollapsed(props, 'campaignLeaderboard')}
      comparisonLabel={props.comparisonModeLabel || 'previous period'}
      headerAction={reportSectionToggle(props, 'campaignLeaderboard', 'Campaign leaderboard')}
      onAccountChange={props.handleAccountChange || (() => undefined)}
      onPlatformChange={props.handlePlatformChange || (() => undefined)}
      onSearchQueryChange={props.setSearchQuery || (() => undefined)}
      onSelectedCampaignTriageChange={props.setSelectedCampaignTriage || (() => undefined)}
      onSortChange={props.handleSortChange || (() => undefined)}
      onStatusChange={props.handleStatusChange || (() => undefined)}
      platformOptions={props.platformOptions || []}
      reportCurrency={props.reportCurrency}
      metricLabelOverrides={props.conversionMetricCopy}
      rowSectionState={rowSectionState}
      searchQuery={props.searchQuery || ''}
      searchedRowCount={(props.searchedRows || props.sortedRows || []).length}
      selectedAccountId={props.selectedAccountId || 'all'}
      selectedCampaignTriage={props.selectedCampaignTriage || 'all'}
      selectedPlatform={props.selectedPlatform || 'all'}
      selectedStatus={props.selectedStatus || 'all'}
      sortColumn={props.sortColumn || 'spend'}
      sortDirection={props.sortDirection || 'desc'}
      sortedRows={props.sortedRows || []}
      triageBenchmarks={props.triageBenchmarks}
      triageContextBase={props.triageLabelContext}
      triageCounts={props.triageCounts || { fixNow: 0, scalingCandidates: 0, stable: 0, unproven: 0, watch: 0 }}
      triageOptions={props.triageOptions || []}
      triageRangeDays={props.triageRangeDays || 0}
      triageSummary={props.triageSummary || 'Campaigns are ranked by the current filters and selected sort order.'}
    />
  );
}
