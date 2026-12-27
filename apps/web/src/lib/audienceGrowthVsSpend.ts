// Scope audience-growth campaign selections by ad account selection id so provider campaign ids
// that happen to match do not collapse into a single filter value in the UI.
export function buildAudienceSpendCampaignSelectionId(selectionId: string, campaignId: string) {
  return `${selectionId}:${encodeURIComponent(campaignId)}`;
}
