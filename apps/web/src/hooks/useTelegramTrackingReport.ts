import { adPulseApi } from '../lib/api';
import { validateReportDateRange } from '../lib/reportDateRange';
import type { TelegramReportResponse } from '../lib/types';
import { useReportRequest } from './useReportRequest';

export function useTelegramTrackingReport({
  aggregateChats,
  adPlatforms,
  chatConnectionIds,
  enabled = true,
  endDate,
  sources,
  startDate,
  token,
  workspaceId,
}: {
  aggregateChats: boolean;
  adPlatforms: string[];
  chatConnectionIds: string[];
  enabled?: boolean;
  endDate: string;
  sources: string[];
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}) {
  const canLoad = enabled && Boolean(token) && !validateReportDateRange(startDate, endDate);
  const filters = { chatConnectionIds, sources, adPlatforms, aggregateChats };

  return useReportRequest<TelegramReportResponse>({
    key: canLoad ? JSON.stringify([token, workspaceId, startDate, endDate, filters]) : null,
    load: (signal) => adPulseApi.getTelegramTrackingReport(token!, { dateFrom: startDate, dateTo: endDate, ...filters }, workspaceId, signal),
    fallbackError: 'Unable to load Telegram tracking report',
    context: { area: 'telegram_tracking_report', startDate, endDate, ...filters, workspaceId: workspaceId ?? null },
  });
}
