import { adPulseApi } from '../lib/api';
import { useCoreFunnelDashboard } from './useCoreFunnelDashboard';
import { useReportRequest } from './useReportRequest';
import type { KeyMetricsTrendWindow } from '../lib/reportKeyMetricsTrend';
import type { ReportComparisonMode } from '../lib/reportComparison';
import type { ReportGenerationOptions, ReportTrendResponse } from '../lib/types';

type CoreFunnelTrendFilters = Pick<ReportGenerationOptions, 'accountIds' | 'accountScopeKeys' | 'platforms'> & {
  accountId?: string | null;
  platform?: string | null;
  audienceProviders?: string[];
  audienceSourceIds?: string[];
  paymentProviders?: string[];
};

export function useReportKeyMetricsTrend({
  comparisonMode,
  coreFunnelFilters,
  enabled,
  requestOptions,
  token,
  trendWindow,
  workspaceId,
}: {
  comparisonMode: ReportComparisonMode;
  coreFunnelFilters?: CoreFunnelTrendFilters;
  enabled: boolean;
  requestOptions: ReportGenerationOptions;
  token: string | null;
  trendWindow: KeyMetricsTrendWindow;
  workspaceId?: string | null;
}) {
  const shouldLoadSeparateTrend = enabled && trendWindow.mode === 'lastMonth';

  const coreFunnel = useCoreFunnelDashboard({
    comparisonMode,
    enabled: shouldLoadSeparateTrend,
    endDate: trendWindow.endDate,
    groupBy: 'day',
    accountId: coreFunnelFilters?.accountId ?? requestOptions.accountId,
    accountIds: coreFunnelFilters?.accountIds ?? requestOptions.accountIds,
    accountScopeKeys: coreFunnelFilters?.accountScopeKeys ?? requestOptions.accountScopeKeys,
    audienceProviders: coreFunnelFilters?.audienceProviders,
    audienceSourceIds: coreFunnelFilters?.audienceSourceIds,
    paymentProviders: coreFunnelFilters?.paymentProviders,
    platform: coreFunnelFilters?.platform ?? requestOptions.platform,
    platforms: coreFunnelFilters?.platforms ?? requestOptions.platforms,
    startDate: trendWindow.startDate,
    token,
    workspaceId,
  });

  const trend = useReportRequest<ReportTrendResponse>({
    key: shouldLoadSeparateTrend && token ? JSON.stringify([token, workspaceId, requestOptions]) : null,
    load: (signal) => adPulseApi.getReportTrend(token!, requestOptions, workspaceId, signal),
    fallbackError: 'Trend data unavailable',
    context: { area: 'report_key_metrics_trend', filters: requestOptions, workspaceId: workspaceId ?? null },
  });

  return {
    coreFunnelResponse: coreFunnel.response,
    trendLoading: trend.loading,
    trendResponse: trend.response,
  };
}
