import { metricRatio } from '../../../../../api/src/modules/adPulse/reportMetricPolicy';
import { formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import { percentChange } from '../../../lib/percentChange';
import type { CoreFunnelDashboardResponse, CoreFunnelTimeseriesPoint } from '../../../lib/types';
import { isAdDataIncomplete } from '../../../services/reports/funnelImpactAlignment';
import type { FlowDatum, FlowGraphMetric, FlowGraphNode } from '../flow/FlowGraph';
import { getFunnelComparisonLabel, getStage } from './coreFunnelStages';
import { flowMetricIcons } from './flowIcons';

export function getFlowRevenueTotal(response: CoreFunnelDashboardResponse | null, attributedRevenue: number) {
  const stage = getStage(response, 'payments');
  return stage ? stage.value : attributedRevenue;
}

export function getFlowRevenueLabel(response: CoreFunnelDashboardResponse | null) {
  const stage = getStage(response, 'payments');
  return stage ? stage.status === 'partial' ? 'Measured net cash revenue' : 'Net cash revenue' : 'Attributed revenue';
}

function getFlowMetricTrendValues(response: CoreFunnelDashboardResponse | null, getValue: (point: CoreFunnelTimeseriesPoint) => number | null | undefined) {
  if (!response) {
    return undefined;
  }

  const points = [...(response.comparisonTimeseries || []), ...(response.timeseries || [])];
  const values = points.map(getValue);
  const finiteCount = values.filter((value) => typeof value === 'number' && Number.isFinite(value)).length;

  return finiteCount >= 2 ? values : undefined;
}

function getFlowMetricChange({
  current,
  direction = 'higher_is_better',
  previous,
  response,
}: {
  current: number | null | undefined;
  direction?: NonNullable<FlowGraphMetric['change']>['direction'];
  previous: number | null | undefined;
  response: CoreFunnelDashboardResponse | null;
}): FlowGraphMetric['change'] {
  const value = percentChange(current, previous);
  return typeof value === 'number' && Number.isFinite(value) && response
    ? { direction, label: `vs ${getFunnelComparisonLabel(response)}`, value }
    : undefined;
}

const incompleteAdDataNote = 'Not available, because ad data is missing for some accounts';

export function buildFlowMetrics({
  currency,
  flows,
  nodes,
  payerCount,
  response,
  isIncomplete = isAdDataIncomplete(response),
  totalRevenue,
  totalSpend,
}: {
  isIncomplete?: boolean;
  currency: string;
  flows: FlowDatum[];
  nodes: FlowGraphNode[];
  payerCount: number | null;
  response: CoreFunnelDashboardResponse | null;
  totalRevenue: number | null;
  totalSpend: number;
}): FlowGraphMetric[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const paymentLinks = flows.filter((flow) => nodeById.get(flow.source)?.column === 'channel' && nodeById.get(flow.target)?.column === 'payment');
  const topPaymentLink = paymentLinks.reduce<FlowDatum | null>((best, flow) => (!best || flow.value > best.value ? flow : best), null);
  const topCampaignLink = topPaymentLink
    ? flows
      .filter((flow) => flow.target === topPaymentLink.source && nodeById.get(flow.source)?.column === 'campaign')
      .reduce<FlowDatum | null>((best, flow) => (!best || flow.value > best.value ? flow : best), null)
    : null;
  const topPath = topPaymentLink
    ? [topCampaignLink ? nodeById.get(topCampaignLink.source)?.label : null, nodeById.get(topPaymentLink.source)?.label, nodeById.get(topPaymentLink.target)?.label].filter(Boolean).join(' → ')
    : 'n/a';
  // Workspace cash cannot be compared with part of the ad spend.
  const isCashRatioUnavailable = !response || response.ratios.cashToSpend == null;
  const cashToSpend = response?.ratios.cashToSpend;
  const spendToRevenueConversion = cashToSpend == null || isIncomplete ? null : cashToSpend;
  // Conversions and leads are not payers, so an unknown payer count leaves both figures unavailable.
  const cac = payerCount && totalSpend > 0 && !isCashRatioUnavailable && !isIncomplete ? totalSpend / payerCount : null;
  const isCashIncomplete = ['partial', 'unavailable'].includes(getStage(response, 'payments')?.status || '');
  const netCashPerPayer = payerCount && !isCashIncomplete && totalRevenue !== null ? totalRevenue / payerCount : null;
  const previousRatio = response?.comparisonRatios?.cashToSpend;
  const previousSpendToRevenueConversion = previousRatio ?? null;
  const spendRevenueTrendValues = isCashRatioUnavailable ? undefined : getFlowMetricTrendValues(response, (point) => isIncomplete ? null : metricRatio(point.payments, point.spend));
  const revenueTrendValues = getFlowMetricTrendValues(response, (point) => point.payments);

  return [
    {
      id: 'spend-revenue-conversion',
      label: 'Cash-to-spend ratio',
      value: spendToRevenueConversion === null ? 'n/a' : `${formatNumber(spendToRevenueConversion, 2)}x`,
      subtitle: isIncomplete ? incompleteAdDataNote : isCashRatioUnavailable ? 'Not available with this filter, because spend and cash cover different parts of the workspace' : totalSpend > 0 ? `${formatMoney(totalRevenue, currency)} ${getFlowRevenueLabel(response).toLowerCase()} from ${formatMoney(totalSpend, currency)} spend` : 'Spend data unavailable',
      change: getFlowMetricChange({ current: spendToRevenueConversion, previous: previousSpendToRevenueConversion, response }),
      icon: flowMetricIcons.conversion,
      tone: 'green',
      trendValues: spendRevenueTrendValues,
    },
    {
      id: 'cost-per-paying-customer',
      label: 'Cost per Paying Customer',
      value: cac === null ? 'n/a' : formatMoney(cac, currency),
      subtitle: isIncomplete ? incompleteAdDataNote : isCashRatioUnavailable ? 'Not available with this filter, because spend and payers cover different parts of the workspace' : payerCount ? `Spend divided by ${formatCount(payerCount, 0)} unique payers` : 'Payer count unavailable for this view',
      icon: flowMetricIcons.cac,
      tone: 'blue',
    },
    {
      id: 'top-revenue-path',
      label: 'Top Revenue Path',
      value: topPath,
      subtitle: topPaymentLink ? 'Highest revenue route in this flow' : 'Revenue path unavailable',
      detail: topPaymentLink ? formatMoney(topPaymentLink.value, currency) : 'Revenue path unavailable',
      icon: flowMetricIcons.path,
      tone: 'green',
      trendValues: revenueTrendValues,
    },
    {
      id: 'net-cash-per-payer',
      label: 'Net cash per payer',
      value: netCashPerPayer === null ? 'n/a' : formatMoney(netCashPerPayer, currency),
      subtitle: isCashIncomplete ? 'Not available, because cash coverage is incomplete' : payerCount ? `Revenue divided by ${formatCount(payerCount, 0)} unique payers` : 'Payer count unavailable for this view',
      icon: flowMetricIcons.arppu,
      tone: 'green',
    },
  ];
}
