import { formatCount } from '../../../lib/formatters';
import type { CampaignRow } from '../../../lib/types';
import type { FlowGraphNode } from '../flow/FlowGraph';
import { notAttributedCampaignNodeId } from './flowSources';

export type FlowFilterState = {
  campaign: string;
  lead: string;
  sales: string;
};

type FlowFilterOption = {
  label: string;
  value: string;
};

export type FlowFilterOptions = {
  campaigns: FlowFilterOption[];
  intentSignals: FlowFilterOption[];
  sales: FlowFilterOption[];
};

export const flowAllFilterValue = 'all';
export const flowActiveCampaignFilterValue = 'campaign:active';
export const flowCampaignPlatformFilterPrefix = 'campaign:platform:';

export const defaultFlowFilters: FlowFilterState = {
  campaign: flowAllFilterValue,
  lead: flowAllFilterValue,
  sales: flowAllFilterValue,
};

export function getFiniteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function isActiveCampaign(row: CampaignRow) {
  return row.status?.toUpperCase() === 'ACTIVE';
}

export function getFilteredFlowCampaignRows(rows: CampaignRow[], campaignFilter: string) {
  return rows
    .filter((row) => getFiniteNumber(row.spend) > 0)
    .filter((row) => {
      if (campaignFilter === flowActiveCampaignFilterValue) {
        return isActiveCampaign(row);
      }

      if (campaignFilter.startsWith(flowCampaignPlatformFilterPrefix)) {
        return row.platform === campaignFilter.slice(flowCampaignPlatformFilterPrefix.length);
      }

      return true;
    })
    .sort((a, b) => getFiniteNumber(b.spend) - getFiniteNumber(a.spend));
}

export function getFlowFilterSummary(nodes: FlowGraphNode[], groupedCampaignCount: number) {
  const campaignCount = nodes.filter((node) => node.column === 'campaign' && node.id !== notAttributedCampaignNodeId).length;
  const channelCount = nodes.filter((node) => node.column === 'channel').length;
  const salesCount = nodes.filter((node) => node.column === 'payment').length;
  const campaignCopy = groupedCampaignCount > 0
    ? `${formatCount(Math.max(0, campaignCount - 1), 0)} campaigns + ${formatCount(groupedCampaignCount, 0)} grouped`
    : `${formatCount(campaignCount, 0)} campaigns`;

  return `Showing ${campaignCopy}, ${formatCount(channelCount, 0)} ${channelCount === 1 ? 'channel' : 'channels'}, ${formatCount(salesCount, 0)} sales ${salesCount === 1 ? 'source' : 'sources'}.`;
}

export function hasFlowFilter(filters: FlowFilterState) {
  return [filters.campaign, filters.lead, filters.sales].some((value) => value !== flowAllFilterValue);
}
