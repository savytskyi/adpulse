import { applyReportFocusSearchParams, type ReportFocusQueryState } from './reportFocus';
import type { CampaignStatusFilter } from './reportTable';
import { defaultReportAttributionModel, type ReportAttributionModel } from './reportAttribution';
import type { AudienceCalculationMode } from '../services/reports/funnelImpactModels';

export function buildReportUrlSearch(input: {
  endDate: string;
  audienceCalculationMode?: AudienceCalculationMode;
  attributionModel?: ReportAttributionModel;
  focus: ReportFocusQueryState;
  runId?: string | null;
  searchQuery: string;
  selectedAccountId: string;
  selectedPlatform: string;
  selectedStatus: CampaignStatusFilter;
  startDate: string;
}) {
  const searchParams = new URLSearchParams({
    startDate: input.startDate,
    endDate: input.endDate,
  });

  if (input.selectedPlatform !== 'all') {
    searchParams.set('selectedPlatform', input.selectedPlatform);
  }

  if (input.selectedAccountId !== 'all') {
    searchParams.set('selectedAccountId', input.selectedAccountId);
  }

  if (input.selectedStatus !== 'all') {
    searchParams.set('selectedStatus', input.selectedStatus);
  }

  if (input.searchQuery.trim()) {
    searchParams.set('searchQuery', input.searchQuery.trim());
  }

  if (input.audienceCalculationMode === 'net_growth') {
    searchParams.set('audienceCalc', input.audienceCalculationMode);
  }

  if (input.attributionModel && input.attributionModel !== defaultReportAttributionModel) {
    searchParams.set('attributionModel', input.attributionModel);
  }

  if (input.runId) {
    searchParams.set('runId', input.runId);
  }

  applyReportFocusSearchParams(searchParams, input.focus);

  const search = searchParams.toString();
  return search ? `?${search}` : '';
}
