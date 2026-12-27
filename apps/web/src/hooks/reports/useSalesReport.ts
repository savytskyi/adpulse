import { useState } from 'react';
import { adPulseApi } from '../../lib/api';
import type { PaymentConnectionsOverview } from '../../lib/types';
import { usePaymentsReport } from '../usePaymentsReport';

export function useSalesReport({
  enabled, includeAdsPayers, startDate, endDate, paymentProviders, paymentConnections, token, workspaceId,
}: {
  enabled: boolean;
  includeAdsPayers: boolean;
  startDate: string;
  endDate: string;
  paymentProviders: string[];
  paymentConnections: PaymentConnectionsOverview | null;
  token: string | null;
  workspaceId: string | null;
}) {
  const [retryKey, setRetryKey] = useState(0);
  const scope = { startDate, endDate, token, workspaceId, retryKey };
  const main = usePaymentsReport({ ...scope, enabled: enabled || includeAdsPayers, paymentProviders });
  const onlyWayForPay = paymentProviders.length === 1 && paymentProviders[0] === 'wayforpay';
  const hasWayForPay = paymentConnections?.statuses.some(({ provider, status }) =>
    provider === 'wayforpay' && (status === 'CONNECTED' || status === 'RECONNECT_REQUIRED'))
    || main.response?.providerBreakdown.some(({ label }) => label.toLowerCase() === 'wayforpay');
  const providerReport = usePaymentsReport({
    ...scope,
    enabled: enabled && !onlyWayForPay
      && (paymentProviders.includes('wayforpay') || (paymentProviders.length === 0 && Boolean(hasWayForPay))),
    paymentProviders: ['wayforpay'],
  });
  const wayForPay = onlyWayForPay && enabled ? main : providerReport;
  const response = enabled ? main.response : null;
  const exportPayments = token && response ? () => adPulseApi.downloadPaymentsCsv(token, {
    startDate: response.startDate,
    endDate: response.endDate,
    paymentProviders: response.provenance?.paymentProviders ?? paymentProviders,
    ...(response.provenance?.readRevision ? { readRevision: response.provenance.readRevision } : {}),
  }, response.provenance?.workspaceId ?? workspaceId) : undefined;

  return {
    adsPayerCount: includeAdsPayers && main.response?.availability?.data === 'available'
      && main.response.summary?.unidentifiedPaymentCount === 0 ? main.response.summary.uniquePayerCount ?? null : null,
    handleExportPayments: exportPayments,
    paymentsReportError: enabled ? main.error : null,
    paymentsReportLoading: enabled && main.loading,
    paymentsReportResponse: response,
    retryPayments: () => setRetryKey((current) => current + 1),
    wayForPayPaymentsReportError: wayForPay.error,
    wayForPayPaymentsReportLoading: wayForPay.loading,
    wayForPayPaymentsReportResponse: wayForPay.response,
  };
}
