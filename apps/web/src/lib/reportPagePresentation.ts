import { formatReportDateRange } from './reportDateRange';
import type { CampaignStatusFilter } from './reportTable';
import type { LatestReport } from './types';

export function getMetricDeltaDirection(metricKey: string) {
  if (metricKey === 'cpa' || metricKey === 'costPerInstagramFollow' || metricKey === 'costPerInstagramProfileVisit' || metricKey === 'cpc' || metricKey === 'cpm') {
    return 'lower_is_better' as const;
  }

  if (metricKey === 'spend' || metricKey === 'impressions' || metricKey === 'clicks') {
    return 'directional' as const;
  }

  return 'higher_is_better' as const;
}

export function hasSummaryData(summary: {
  spend: number;
  revenue: number | null;
  impressions: number;
  clicks: number;
  conversions: number | null;
  instagramFollows?: number | null;
  instagramProfileVisits?: number | null;
}) {
  return summary.spend > 0
    || (summary.revenue ?? 0) > 0
    || summary.impressions > 0
    || summary.clicks > 0
    || (summary.conversions ?? 0) > 0
    || (summary.instagramFollows ?? 0) > 0
    || (summary.instagramProfileVisits ?? 0) > 0;
}


export function buildReportScopeLabel(input: {
  hasCampaignFocus: boolean;
  selectedAccountId: string;
  selectedPlatform: string;
  selectedStatus: CampaignStatusFilter;
}) {
  if (input.hasCampaignFocus) {
    return 'Selected campaign';
  }

  if (input.selectedPlatform !== 'all' || input.selectedAccountId !== 'all' || input.selectedStatus !== 'all') {
    return 'Filtered reporting scope';
  }

  return 'Full reporting scope';
}

export function buildDeliveryPreviewNote(input: {
  selectedRun: LatestReport | null;
  selectedRunMatchesSelectedRange: boolean;
}) {
  if (!input.selectedRun) return 'Generate a preview to save the selected date range.';

  if (input.selectedRunMatchesSelectedRange) return 'This preview shows the saved run for the selected date range.';

  return `This preview shows the saved run for ${formatReportDateRange(input.selectedRun.periodStart, input.selectedRun.periodEnd)}. Generate a new preview to use the current filters.`;
}
