import type { CampaignRow } from './types';

export function buildCampaignSelectionKey(platform: CampaignRow['platform'], accountId: string, campaignId: string) {
  return `${platform}:${encodeURIComponent(accountId)}:${encodeURIComponent(campaignId)}`;
}

export function getCampaignSelectionId(row: Pick<CampaignRow, 'platform' | 'accountId' | 'campaignId'>) {
  return buildCampaignSelectionKey(row.platform, row.accountId, row.campaignId);
}
