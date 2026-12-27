import { adPulseApi } from '../lib/api';
import { validateReportDateRange } from '../lib/reportDateRange';
import type { DomainRatingReportResponse } from '../lib/types';
import { useReportRequest } from './useReportRequest';

export function useDomainRatingReport({
  enabled = true,
  endDate,
  startDate,
  token,
  workspaceId,
}: {
  enabled?: boolean;
  endDate: string;
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}) {
  const canLoad = enabled && Boolean(token) && !validateReportDateRange(startDate, endDate);

  return useReportRequest<DomainRatingReportResponse>({
    key: canLoad ? JSON.stringify([token, workspaceId, startDate, endDate]) : null,
    load: (signal) => adPulseApi.getDomainRatingReport(token!, { startDate, endDate }, workspaceId, signal),
    fallbackError: 'Unable to load domain rating',
    context: { area: 'domain_rating_report', startDate, endDate, workspaceId: workspaceId ?? null },
  });
}
