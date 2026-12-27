import { useMemo } from 'react';
import { adPulseApi } from '../lib/api';
import { validateReportDateRange } from '../lib/reportDateRange';
import type { ReportAccountSelection } from '../lib/reportAccounts';
import type { CampaignStatusFilter } from '../lib/reportTable';
import type { ReportAttributionModel } from '../lib/reportAttribution';
import type { ReportBreakdownResponse } from '../lib/types';
import { buildReportAnalyticsOptions } from './useReportAnalytics';
import { useReportRequest } from './useReportRequest';

export function useReportBreakdown({
  campaignId,
  enabled,
  entityLevel,
  endDate,
  selectedAccount,
  selectedPlatform,
  selectedStatus,
  startDate,
  attributionModel,
  token,
  workspaceId,
}: {
  campaignId?: string | null;
  enabled: boolean;
  entityLevel?: 'campaign' | 'adset' | 'ad' | null;
  endDate: string;
  selectedAccount: ReportAccountSelection;
  selectedPlatform: string;
  selectedStatus: CampaignStatusFilter;
  startDate: string;
  attributionModel: ReportAttributionModel;
  token: string | null;
  workspaceId?: string | null;
}) {
  const requestOptions = useMemo(
    () => ({
      ...buildReportAnalyticsOptions(startDate, endDate, selectedPlatform, selectedAccount, selectedStatus, attributionModel),
      ...(campaignId ? { campaignId } : {}),
      ...(entityLevel ? { entityLevel } : {}),
    }),
    [attributionModel, campaignId, endDate, entityLevel, selectedAccount, selectedPlatform, selectedStatus, startDate],
  );
  const canLoad = enabled && Boolean(token && entityLevel) && !validateReportDateRange(startDate, endDate);
  const breakdown = useReportRequest<ReportBreakdownResponse>({
    key: canLoad ? JSON.stringify([token, workspaceId, requestOptions]) : null,
    load: (signal) => adPulseApi.getReportBreakdown(token!, requestOptions, workspaceId, signal),
    fallbackError: 'Focused entity details unavailable',
    context: { area: 'report_breakdown', filters: requestOptions, startDate, endDate, workspaceId: workspaceId ?? null },
  });

  return {
    breakdownError: breakdown.error,
    breakdownLoading: breakdown.loading,
    breakdownResponse: breakdown.response,
  };
}
