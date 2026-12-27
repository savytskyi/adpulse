import { adPulseApi } from '../lib/api';
import { validateReportDateRange } from '../lib/reportDateRange';
import type { OrganicSocialProvider, OrganicSocialReportResponse } from '../lib/types';
import { useReportRequest } from './useReportRequest';

export function useOrganicSocialReport({
  enabled = true,
  endDate,
  providers,
  sourceKeys,
  sourceIds,
  startDate,
  token,
  workspaceId,
}: {
  enabled?: boolean;
  endDate: string;
  providers?: OrganicSocialProvider[];
  sourceKeys?: string[];
  sourceIds?: string[];
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}) {
  const canLoad = enabled && Boolean(token) && !validateReportDateRange(startDate, endDate);
  const filters = { providers, sourceIds, ...(sourceKeys?.length ? { sourceKeys } : {}) };

  return useReportRequest<OrganicSocialReportResponse>({
    key: canLoad ? JSON.stringify([token, workspaceId, startDate, endDate, filters]) : null,
    load: (signal) => adPulseApi.getOrganicSocialReport(token!, { dateFrom: startDate, dateTo: endDate, ...filters }, workspaceId, signal),
    fallbackError: 'Unable to load audience channel report',
    context: { area: 'organic_social_report', startDate, endDate, ...filters, workspaceId: workspaceId ?? null },
  });
}
