import { adPulseApi } from '../lib/api';
import { validateReportDateRange } from '../lib/reportDateRange';
import type { ReportComparisonMode } from '../lib/reportComparison';
import type { CoreFunnelDashboardResponse } from '../lib/types';
import { useReportRequest } from './useReportRequest';

export function useCoreFunnelDashboard({
  accountId,
  accountIds,
  accountScopeKeys,
  audienceProviders,
  audienceSourceIds,
  comparisonMode = 'previousPeriod',
  enabled = true,
  endDate,
  groupBy = 'day',
  paymentProviders,
  platform,
  platforms,
  startDate,
  token,
  workspaceId,
}: {
  accountId?: string | null;
  accountIds?: string[];
  accountScopeKeys?: string[];
  audienceProviders?: string[];
  audienceSourceIds?: string[];
  comparisonMode?: ReportComparisonMode;
  enabled?: boolean;
  endDate: string;
  groupBy?: 'day' | 'week' | 'month';
  paymentProviders?: string[];
  platform?: string | null;
  platforms?: string[];
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}) {
  const canLoad = enabled && Boolean(token) && !validateReportDateRange(startDate, endDate);
  const filters = {
    startDate,
    endDate,
    groupBy,
    comparisonMode,
    ...(platform ? { platform } : {}),
    ...(platforms?.length ? { platforms } : {}),
    ...(accountId ? { accountId } : {}),
    ...(accountIds?.length ? { accountIds } : {}),
    ...(accountScopeKeys?.length ? { accountScopeKeys } : {}),
    ...(audienceProviders?.length ? { audienceProviders } : {}),
    ...(audienceSourceIds?.length ? { audienceSourceIds } : {}),
    ...(paymentProviders?.length ? { paymentProviders } : {}),
  };

  return useReportRequest<CoreFunnelDashboardResponse>({
    key: canLoad ? JSON.stringify([token, workspaceId, filters]) : null,
    load: (signal) => adPulseApi.getCoreFunnelDashboard(token!, filters, workspaceId, signal),
    fallbackError: 'Unable to load core funnel dashboard',
    context: { area: 'core_funnel_dashboard', ...filters, workspaceId: workspaceId ?? null },
  });
}
