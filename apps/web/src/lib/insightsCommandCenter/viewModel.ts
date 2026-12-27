import { hasPaymentData } from '../../components/insights/insightsRevenueCard';
import type { InsightsViewModel } from '../../components/insights/CommandCenter';
import type { DateRangeValue } from '../dateRanges';
import { formatMoney } from '../formatters';
import { formatReportDateLabel } from '../reportDateRange';
import type { InsightItem, InsightsResponse, PaymentsReportResponse } from '../types';
import { buildActionCards } from './cards';
import { compileInsightEntities, filterCommandCenterEntities } from './compiledInsight';
import { hasMessageMetric } from './insightMetrics';
import { buildInsightRows } from './rows';
import { compileInsightSelections } from './selections';

function hasWeakRevenueAttribution(response: InsightsResponse | null, insights: InsightItem[]) {
  const weakAttribution = insights.some((insight) => {
    const quality = insight.context?.attributionQuality;
    return quality === 'weak' || quality === 'none' || quality === 'partial' || insight.attributionMode === 'audience_efficiency' || insight.attributionMode === 'unattributed';
  });
  const caveatText = [
    response?.summary,
    response?.brief,
    ...(response?.sharedCaveats || []),
    ...(response?.accountDecisionSummary?.sharedCaveats || []),
    ...insights.flatMap((insight) => [...(insight.sharedCaveats || []), ...(insight.trustExplanation?.caveats || [])]),
  ].join(' ');

  return weakAttribution || /revenue attribution|attribution is weak|revenue conclusions/i.test(caveatText);
}

export function buildInsightsCommandCenterViewModel(input: {
  accountName: string;
  accountPlatform?: string;
  coverageLabel: string | null;
  freshnessLabel: string | null;
  insightsScopeLabel: string;
  paymentsError: string | null;
  paymentsReportHref: string;
  paymentsResponse: PaymentsReportResponse | null;
  rankedInsights: InsightItem[];
  response: InsightsResponse | null;
  selectedRange: DateRangeValue;
  showAccountContext: boolean;
}): InsightsViewModel {
  const entities = filterCommandCenterEntities(compileInsightEntities(input.rankedInsights));
  const selections = compileInsightSelections(entities, input.response);
  const rows = input.response
    ? buildInsightRows(entities, input.response, selections, input.showAccountContext)
    : [];
  const actionCards = buildActionCards({
    entities,
    paymentsError: input.paymentsError,
    paymentsReportHref: input.paymentsReportHref,
    paymentsResponse: input.paymentsResponse,
    reportRange: input.response?.range || { start: input.selectedRange.startDate, end: input.selectedRange.endDate },
    response: input.response,
    rows,
    selections,
  });
  const paymentAlerts = input.paymentsResponse?.insights.map((item) => item.title) || [];

  return {
    account: {
      lastUpdated: input.freshnessLabel || undefined,
      latestCompleteWindow: input.coverageLabel || undefined,
      name: input.accountName,
      platform: input.accountPlatform,
      reportingScope: `${input.insightsScopeLabel} - ${formatReportDateLabel(input.selectedRange.startDate)} to ${formatReportDateLabel(input.selectedRange.endDate)}`,
    },
    actionCards,
    globalFlags: {
      alertCount: paymentAlerts.length,
      decliningCount: rows.filter((row) => row.status === 'declining' || row.status === 'problem').length,
      learningCount: rows.filter((row) => row.status === 'learning').length,
      messagesConnected: input.rankedInsights.some(hasMessageMetric) ? true : undefined,
      paymentsConnected: input.paymentsResponse?.availability ? input.paymentsResponse.availability.connectedCount > 0 : undefined,
      revenueAttributionWeak: input.response ? hasWeakRevenueAttribution(input.response, input.rankedInsights) : undefined,
    },
    payments: input.paymentsResponse?.summary && !input.paymentsError && hasPaymentData(input.paymentsResponse) ? {
      alerts: paymentAlerts,
      gross: formatMoney(input.paymentsResponse.summary.grossReceived, input.paymentsResponse.currency),
      net: formatMoney(input.paymentsResponse.summary.netReceived, input.paymentsResponse.currency),
      refunds: formatMoney(input.paymentsResponse.summary.refunds, input.paymentsResponse.currency),
    } : undefined,
    rows,
  };
}
