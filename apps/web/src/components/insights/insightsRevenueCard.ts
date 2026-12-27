import type { InsightCardViewModel } from './CommandCenter';
import { formatCount, formatMoney } from '../../lib/formatters';
import type { PaymentsReportResponse } from '../../lib/types';

export function hasPaymentData(response: PaymentsReportResponse | null) {
  if (!response?.summary) return false;
  return response.availability
    ? response.availability.data !== 'unavailable'
    : response.summary.paymentCount + response.summary.refundCount > 0;
}

export function buildRevenueCard(response: PaymentsReportResponse | null, error: string | null, reportHref: string): InsightCardViewModel | null {
  if (!response && !error) {
    return null;
  }

  const availability = response?.availability;
  const connected = availability ? availability.connectedCount > 0 : undefined;
  const needsSetup = availability?.state === 'no_source' || (connected === false && !hasPaymentData(response));
  if (!response?.summary || error || !hasPaymentData(response)) {
    return {
      actionLabel: needsSetup ? 'Open integrations' : 'Open payments',
      actionType: 'open',
      entityName: 'Payments',
      entityType: 'payment',
      id: 'revenue-unavailable',
      info: { shortWhy: error || response?.insights[0]?.description || 'Payment data is unavailable for this range.' },
      primaryMetric: { label: 'net received', value: 'Unavailable' },
      reportHref: needsSetup ? '/app/integrations' : reportHref,
      title: needsSetup ? 'Payments not connected' : 'Payments unavailable',
      type: 'revenue',
      verdict: needsSetup
        ? availability?.configuredCount ? 'Reconnect a payment integration to resume collecting data.' : 'Connect a payment integration to start collecting data.'
        : connected && !error ? 'A payment integration is connected. Data is unavailable for this range.' : 'Payment data needs review.',
    };
  }

  const chips: NonNullable<InsightCardViewModel['chips']> = [
    { direction: 'neutral', label: `Gross ${formatMoney(response.summary.grossReceived, response.currency)}`, sentiment: 'neutral' },
    { direction: 'neutral', label: `Payments ${formatCount(response.summary.paymentCount, 0)}`, sentiment: 'neutral' },
    { direction: 'neutral', label: `Refunds ${formatMoney(response.summary.refunds, response.currency)}`, sentiment: 'neutral' },
  ];
  const alerts = response.insights.map((item) => item.title);
  const partial = availability ? availability.data === 'partial' : response.provenance?.completeness === 'partial';
  const hasActivity = response.summary.paymentCount + response.summary.refundCount > 0;
  let verdict = hasActivity ? 'Showing recorded payment activity.' : 'No payments or refunds in this range.';
  if (partial) verdict = 'Totals include the available payment data.';
  else if (connected === false) verdict = 'Showing recorded activity. No payment integration is currently connected.';

  return {
    actionLabel: 'Open payments',
    actionType: 'open',
    chips,
    entityName: 'Workspace payments received',
    entityType: 'payment',
    id: 'revenue-payments',
    info: {
      evidence: alerts,
      shortWhy: alerts[0] || 'Workspace-wide payments for this range.',
    },
    primaryMetric: { label: 'net received', value: formatMoney(response.summary.netReceived, response.currency) },
    reportHref,
    title: partial ? 'Partial payment data' : connected ? 'Payments connected' : 'Payment activity',
    type: 'revenue',
    verdict,
  };
}
