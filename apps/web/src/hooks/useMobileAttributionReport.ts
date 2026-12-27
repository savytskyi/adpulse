import { adPulseApi } from '../lib/api';
import { validateReportDateRange } from '../lib/reportDateRange';
import type { MobileAttributionReportResponse } from '../lib/types';
import { useReportRequest } from './useReportRequest';

export function useMobileAttributionReport({
  appIds,
  campaignIds,
  enabled = true,
  endDate,
  maxRetentionDay,
  mediaSources,
  providers,
  startDate,
  token,
  workspaceId,
}: {
  appIds?: string[];
  campaignIds?: string[];
  enabled?: boolean;
  endDate: string;
  maxRetentionDay?: number;
  mediaSources?: string[];
  providers?: string[];
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}) {
  const canLoad = enabled && Boolean(token) && !validateReportDateRange(startDate, endDate);
  const filters = { startDate, endDate, providers, appIds, mediaSources, campaignIds, maxRetentionDay };

  return useReportRequest<MobileAttributionReportResponse>({
    key: canLoad ? JSON.stringify([token, workspaceId, filters]) : null,
    load: (signal) => adPulseApi.getMobileAttributionReport(token!, filters, workspaceId, signal),
    fallbackError: 'Unable to load mobile attribution',
    context: { area: 'mobile_attribution_report', ...filters, workspaceId: workspaceId ?? null },
  });
}
