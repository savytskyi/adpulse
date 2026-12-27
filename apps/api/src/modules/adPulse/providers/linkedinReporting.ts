import { linkedInCampaignMetricEntityType } from '../adMetrics/metricRowSemantics';
import type { DateRange, PerformanceMetricRow } from '../types';

export function resolveLinkedInAnalyticsGranularity(dateRange: DateRange): 'ALL' | 'DAILY' {
  return dateRange.start === dateRange.end ? 'DAILY' : 'ALL';
}

export function buildLinkedInPerformanceEntity(
  creativeId: string,
  creativeName: string | null,
  campaignId: string,
  campaignName: string,
): Pick<PerformanceMetricRow, 'entityLevel' | 'entityId' | 'entityName' | 'entityType'> {
  if (creativeId) {
    return {
      entityLevel: 'subcampaign',
      entityId: creativeId,
      entityName: creativeName || `LinkedIn creative ${creativeId}`,
      entityType: 'linkedin_creative',
    };
  }

  return {
    entityLevel: 'campaign',
    entityId: campaignId,
    entityName: campaignName,
    entityType: linkedInCampaignMetricEntityType,
  };
}
