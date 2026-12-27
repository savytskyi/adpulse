type LegacySyntheticCampaignRowLike = {
  accountId: string;
  campaignId: string;
};

const legacySyntheticAccountIds = new Set(['meta-demo', 'google-demo']);
const legacySyntheticCampaignIds = new Set([
  'meta-retargeting',
  'meta-brand-search',
  'meta-prospecting',
  'google-retargeting',
  'google-brand-search',
  'google-prospecting',
]);

export function isLegacySyntheticCampaignRow(row: LegacySyntheticCampaignRowLike): boolean {
  return legacySyntheticAccountIds.has(String(row.accountId)) || legacySyntheticCampaignIds.has(String(row.campaignId));
}

export function isLegacySyntheticReportRun(reportRun: { campaignRows: LegacySyntheticCampaignRowLike[] }): boolean {
  return reportRun.campaignRows.length > 0 && reportRun.campaignRows.every((row) => isLegacySyntheticCampaignRow(row));
}
