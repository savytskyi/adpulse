import { adPulseApi } from '../lib/api';
import { validateReportDateRange } from '../lib/reportDateRange';
import type { PaymentsReportResponse } from '../lib/types';
import { useReportRequest } from './useReportRequest';

export function usePaymentsReport({
  enabled = true,
  endDate,
  paymentProviders,
  retryKey = 0,
  startDate,
  token,
  workspaceId,
}: {
  enabled?: boolean;
  endDate: string;
  paymentProviders?: string[];
  retryKey?: number;
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}) {
  const providers = [...new Set(paymentProviders || [])];
  const canLoad = enabled && Boolean(token) && !validateReportDateRange(startDate, endDate);
  const filters = { startDate, endDate, paymentProviders: providers.length ? providers : undefined };

  return useReportRequest<PaymentsReportResponse>({
    key: canLoad ? JSON.stringify([token, workspaceId, filters, retryKey]) : null,
    load: async (signal) => {
      const response = await adPulseApi.getPaymentsReport(token!, filters, workspaceId, signal);
      const provenance = response.provenance;
      if (provenance && (provenance.workspaceId !== workspaceId || response.startDate !== startDate
        || response.endDate !== endDate || JSON.stringify(provenance.paymentProviders) !== JSON.stringify([...providers].sort()))) {
        throw new Error('Payments were returned for a different reporting scope.');
      }
      return response;
    },
    fallbackError: 'Unable to load payments report',
    context: { area: 'payments_report', ...filters, workspaceId: workspaceId ?? null },
  });
}
