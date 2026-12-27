import { matchesReportAccountSelection } from './reportAccounts';
import { matchesCampaignStatusFilter, type CampaignStatusFilter } from './reportTable';
import type { LatestReport } from './types';

export function filterRowsByReportFilters(
  rows: LatestReport['rows'],
  selectedPlatform: string,
  selectedAccount: string | string[],
  selectedStatus: CampaignStatusFilter,
) {
  return rows.filter((row) => {
    if (selectedPlatform !== 'all' && row.platform !== selectedPlatform) {
      return false;
    }

    if (!matchesReportAccountSelection(row, selectedAccount)) {
      return false;
    }

    return matchesCampaignStatusFilter(row.status, selectedStatus);
  });
}

export function retainAvailableIds(current: string[], availableIds: Set<string>) {
  const next = current.filter((id) => availableIds.has(id));
  return next.length === current.length ? current : next;
}
