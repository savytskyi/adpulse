import { platformDbToSlug } from '../types';

export const fallbackCampaignMetricEntityType = 'campaign_fallback';
export const degradedCampaignMetricEntityType = 'campaign_degraded';
export const linkedInCampaignMetricEntityType = 'linkedin_campaign';

export function isRetryableMetricEntityType(entityType: string | null | undefined): boolean {
  return entityType === fallbackCampaignMetricEntityType;
}

export function isCompleteStrictPlatformCampaignMetricRow(row: {
  platform: keyof typeof platformDbToSlug;
  entityLevel: 'CAMPAIGN' | 'SUBCAMPAIGN';
  entityType?: string | null;
}): boolean {
  return row.entityLevel === 'CAMPAIGN'
    && platformDbToSlug[row.platform] === 'linkedin'
    && row.entityType === linkedInCampaignMetricEntityType;
}

export function isCompleteBestEffortCampaignMetricRow(row: {
  platform: keyof typeof platformDbToSlug;
  entityLevel: 'CAMPAIGN' | 'SUBCAMPAIGN';
  entityType?: string | null;
}): boolean {
  return isCompleteStrictPlatformCampaignMetricRow(row)
    || (row.entityLevel === 'CAMPAIGN' && row.entityType === degradedCampaignMetricEntityType);
}
