import { formatCount, formatMoney } from '../../../lib/formatters';
import { getCampaignSelectionId, type ReportMetricKey } from '../../../lib/reportsDashboard';
import { getPlatformLabel } from '../../../lib/reportTable';
import type { CampaignRow, CoreFunnelDashboardResponse, CoreFunnelStage } from '../../../lib/types';
import { isAdDataIncomplete } from '../../../services/reports/funnelImpactAlignment';
import type { FlowColumnSummary, FlowDatum, FlowGraphMetric, FlowGraphNode } from '../flow/FlowGraph';
import { getPositiveStageValue, getStage } from './coreFunnelStages';
import {
  defaultFlowFilters,
  flowActiveCampaignFilterValue,
  flowAllFilterValue,
  flowCampaignPlatformFilterPrefix,
  type FlowFilterOptions,
  type FlowFilterState,
  getFilteredFlowCampaignRows,
  getFiniteNumber,
  getFlowFilterSummary,
  hasFlowFilter,
} from './flowFilters';
import { getFlowIcon } from './flowIcons';
import { buildFlowMetrics, getFlowRevenueLabel, getFlowRevenueTotal } from './flowMetrics';
import {
  buildActualPaymentFlowLinks,
  buildInferredNotAttributedPaymentFlowLinks,
  buildPaidPaymentFlowTargets,
  type FlowChannelItem,
  getFlowChannelValue,
  getPaymentAttributedValue,
  getPaymentBreakdown,
  getPaymentFlowSourceKey,
  getPaymentNotAttributedDetailLabel,
  getPaymentShareLabel,
  getPaymentValueLabel,
  getRowScopedPaymentBreakdown,
  getShareLabel,
  getSingleFallbackAudienceChannel,
  hasNotAttributedPaymentValue,
  resolvePaidPaymentFlowLinks,
  shareOutPayments,
} from './flowPayments';
import {
  formatSourceLabel,
  getFlowSourceNodeId,
  getInferredFlowChannelId,
  inferChannelLabel,
  isPaidAttributionSource,
  isPaidAttributionSourceId,
  notAttributedCampaignNodeId,
  notAttributedSourceKey,
  otherCampaignNodeId,
} from './flowSources';

type FlowGraphData = {
  columnSummaries: FlowColumnSummary[];
  filterSummary: string;
  flows: FlowDatum[];
  metrics: FlowGraphMetric[];
  nodes: FlowGraphNode[];
};

const defaultFlowCampaignLimit = 5;

function getFlowChannelStage(response: CoreFunnelDashboardResponse | null) {
  const audienceStage = getStage(response, 'audience');
  const leadsStage = getStage(response, 'intentSignals');
  const hasPositiveBreakdown = (stage: CoreFunnelStage | null) => Boolean(stage?.breakdown.some((item) => item.value > 0));

  return hasPositiveBreakdown(audienceStage) ? audienceStage : hasPositiveBreakdown(leadsStage) ? leadsStage : audienceStage || leadsStage;
}

function getFlowLeadStage(response: CoreFunnelDashboardResponse | null) {
  const audienceStage = getStage(response, 'audience');
  const leadsStage = getStage(response, 'intentSignals');
  const hasPositiveBreakdown = (stage: CoreFunnelStage | null) => Boolean(stage?.breakdown.some((item) => item.value > 0));

  return hasPositiveBreakdown(leadsStage) ? leadsStage : hasPositiveBreakdown(audienceStage) ? audienceStage : leadsStage || audienceStage;
}

/** The unit of the channel column. Audience growth and conversions are different things, so one column never adds them up. */
function getChannelColumnUnit(stage: CoreFunnelStage | null, hasStageChannels: boolean) {
  if (!hasStageChannels) return 'Conversions';
  return stage?.key === 'audience' ? 'Audience growth' : 'Intent signals';
}

function buildChannelNode(item: FlowChannelItem, totalUsers: number, currency: string): FlowGraphNode {
  const sales = item.paymentValue || item.revenue;
  const money = sales > 0 ? `${formatMoney(sales, currency)} in sales` : `${formatMoney(item.spend, currency)} spend`;
  return {
    id: item.id,
    label: item.label,
    column: 'channel',
    value: getFlowChannelValue(item),
    valueLabel: item.users > 0 ? formatCount(item.users, 0) : 'No count',
    icon: getFlowIcon(item.label),
    shareLabel: item.users > 0 ? getShareLabel(item.users, totalUsers) : undefined,
    detailLabel: item.users > 0 ? undefined : money,
  };
}

function hasMeaningfulFlowTotalMismatch(primaryTotal: number, rowTotal: number) {
  return primaryTotal > 0 && rowTotal > 0 && Math.abs(primaryTotal - rowTotal) > 0.01;
}

function shouldUseStageOnlyFlowData({
  allowRowScopedMismatch,
  campaignProviderCount,
  campaignRowCount,
  filters,
  primarySpendTotal,
  response,
  rowSpend,
}: {
  allowRowScopedMismatch?: boolean;
  campaignProviderCount: number;
  campaignRowCount: number;
  filters: FlowFilterState;
  primarySpendTotal: number;
  response: CoreFunnelDashboardResponse | null;
  rowSpend: number;
}) {
  if (!response || filters.campaign !== flowAllFilterValue || filters.lead !== flowAllFilterValue || filters.sales !== flowAllFilterValue) {
    return false;
  }

  if (campaignRowCount > 0 && campaignRowCount <= defaultFlowCampaignLimit) {
    return false;
  }

  if (campaignProviderCount > 0 && campaignProviderCount <= 2) {
    return false;
  }

  return !allowRowScopedMismatch && hasMeaningfulFlowTotalMismatch(primarySpendTotal, rowSpend);
}

function shouldUseRowScopedFlowData({
  allowRowScopedMismatch,
  primarySpendTotal,
  rowSpend,
}: {
  allowRowScopedMismatch?: boolean;
  primarySpendTotal: number;
  rowSpend: number;
}) {
  return Boolean(allowRowScopedMismatch && hasMeaningfulFlowTotalMismatch(primarySpendTotal, rowSpend));
}

function getNotAttributedCampaignTargetChannels({
  campaignLinkedChannelIds,
  channelItems,
  include,
  includeUnlinked = true,
  stageChannelIds,
}: {
  campaignLinkedChannelIds: Set<string>;
  channelItems: FlowChannelItem[];
  include: boolean;
  includeUnlinked?: boolean;
  stageChannelIds: Set<string>;
}) {
  const notAttributedChannelId = getFlowSourceNodeId(notAttributedSourceKey);

  if (!include) {
    return [];
  }

  return channelItems.filter((channel) => {
    if (getFlowChannelValue(channel) <= 0) {
      return false;
    }

    return stageChannelIds.has(channel.id) || channel.id === notAttributedChannelId || (includeUnlinked && !campaignLinkedChannelIds.has(channel.id));
  });
}

function buildNotAttributedCampaignNode(targetChannels: FlowChannelItem[]): FlowGraphNode | null {
  const users = targetChannels.reduce((sum, channel) => sum + channel.users, 0);
  const value = users > 0 ? users : targetChannels.reduce((sum, channel) => sum + getFlowChannelValue(channel), 0);

  if (value <= 0) {
    return null;
  }

  return {
    id: notAttributedCampaignNodeId,
    label: 'Not Attributed',
    column: 'campaign' as const,
    value,
    valueLabel: 'No matched ad spend',
    eyebrow: 'Source Unknown',
    icon: getFlowIcon('Not Attributed'),
  };
}

export function buildFlowFilterOptions({
  allowRowScopedMismatch = false,
  displaySummary,
  reportCurrency,
  response,
  rows,
}: {
  allowRowScopedMismatch?: boolean;
  displaySummary: Partial<Record<ReportMetricKey, number | null | undefined>>;
  reportCurrency?: string | null;
  response: CoreFunnelDashboardResponse | null;
  rows: CampaignRow[];
}): FlowFilterOptions {
  const currency = response?.currency || reportCurrency || 'EUR';
  const campaignRows = rows.filter((row) => getFiniteNumber(row.spend) > 0);
  const rowSpend = campaignRows.reduce((sum, row) => sum + Math.max(0, row.spend || 0), 0);
  const primarySpendTotal = getPositiveStageValue(response, 'spend');
  const useRowScopedFlowData = shouldUseRowScopedFlowData({ allowRowScopedMismatch, primarySpendTotal, rowSpend });
  const platformOptions = Array.from(new Set(campaignRows.map((row) => row.platform)))
    .map((platform) => ({ label: `${getPlatformLabel(platform)} ads`, value: `${flowCampaignPlatformFilterPrefix}${platform}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const leadOptionsByValue = new Map<string, string>();
  const addLeadOption = (value: string, label: string) => {
    if (value && !leadOptionsByValue.has(value)) {
      leadOptionsByValue.set(value, label);
    }
  };
  const channelStage = useRowScopedFlowData ? null : getFlowChannelStage(response);

  const channelStageItems = (channelStage?.breakdown || [])
    .filter((item) => item.value > 0)
    .filter((item) => !isPaidAttributionSource(item.source))
    .map((item) => ({ id: getFlowSourceNodeId(item.source), label: formatSourceLabel(item.source), revenue: 0, spend: 0, users: item.value }));
  const fallbackAudienceChannel = getSingleFallbackAudienceChannel(channelStageItems);

  channelStageItems.forEach((item) => addLeadOption(item.id, item.label));
  campaignRows.forEach((row) => {
    const platformChannelId = getFlowSourceNodeId(row.platform);
    let channelLabel = inferChannelLabel(row);
    let channelId = getInferredFlowChannelId(channelLabel);

    if (channelId === platformChannelId && fallbackAudienceChannel) {
      channelLabel = fallbackAudienceChannel.label;
      channelId = fallbackAudienceChannel.id;
    }

    addLeadOption(channelId, channelLabel);
  });
  (useRowScopedFlowData ? [] : response?.flowLinks || []).forEach((link) => {
    if (link.sourceStage === 'audience' && link.targetStage === 'payments' && link.value > 0) {
      const sourceKey = getPaymentFlowSourceKey(link);
      if (!isPaidAttributionSourceId(getFlowSourceNodeId(sourceKey))) {
        addLeadOption(getFlowSourceNodeId(sourceKey), formatSourceLabel(sourceKey));
      }
    }
  });

  const rowRevenue = campaignRows.reduce((sum, row) => sum + Math.max(0, row.revenue || 0), 0);
  const totalRevenue = useRowScopedFlowData
    ? rowRevenue || getFiniteNumber(displaySummary.revenue)
    : getFlowRevenueTotal(response, getFiniteNumber(displaySummary.revenue));
  const paymentItems = useRowScopedFlowData ? getRowScopedPaymentBreakdown(totalRevenue) : getPaymentBreakdown(response, totalRevenue);
  paymentItems.forEach((item) => {
    if (hasNotAttributedPaymentValue(item)) {
      addLeadOption(getFlowSourceNodeId(notAttributedSourceKey), formatSourceLabel(notAttributedSourceKey));
    }
  });
  const salesOptions = paymentItems.map((item) => ({ label: item.label, value: item.id }));
  const leadOptions = Array.from(leadOptionsByValue.entries())
    .map(([value, label]) => ({ label, value }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    campaigns: [
      { label: `Top ${defaultFlowCampaignLimit}`, value: flowAllFilterValue },
      { label: 'Active', value: flowActiveCampaignFilterValue },
      ...platformOptions,
    ],
    intentSignals: [{ label: 'All channels', value: flowAllFilterValue }, ...leadOptions],
    sales: [
      { label: `All sales sources${currency ? ` (${currency})` : ''}`, value: flowAllFilterValue },
      ...salesOptions,
    ],
  };
}

function buildFallbackFlowData({
  currency,
  displaySummary,
  filters = defaultFlowFilters,
  preferLeadStage = false,
  payerCount = null,
  response,
}: {
  currency: string;
  displaySummary: Partial<Record<ReportMetricKey, number | null | undefined>>;
  filters?: FlowFilterState;
  preferLeadStage?: boolean;
  payerCount?: number | null;
  response: CoreFunnelDashboardResponse | null;
}): FlowGraphData | null {
  const campaignPlatformFilter = filters.campaign.startsWith(flowCampaignPlatformFilterPrefix)
    ? filters.campaign.slice(flowCampaignPlatformFilterPrefix.length)
    : null;
  const selectedLeadId = filters.lead === flowAllFilterValue ? null : filters.lead;
  const selectedPaymentId = filters.sales === flowAllFilterValue ? null : filters.sales;
  const totalSpend = getPositiveStageValue(response, 'spend') || getFiniteNumber(displaySummary.spend);
  const totalRevenue = getFlowRevenueTotal(response, getFiniteNumber(displaySummary.revenue));
  const spendBreakdown = (getStage(response, 'spend')?.breakdown || [])
    .filter((item) => item.value > 0)
    .filter((item) => !campaignPlatformFilter || getFlowSourceNodeId(item.source) === getFlowSourceNodeId(campaignPlatformFilter))
    .sort((a, b) => b.value - a.value);
  const channelStage = preferLeadStage ? getFlowLeadStage(response) : getFlowChannelStage(response);
  const channelBreakdown = (channelStage?.breakdown || [])
    .filter((item) => item.value > 0)
    .filter((item) => !isPaidAttributionSource(item.source))
    .filter((item) => !selectedLeadId || getFlowSourceNodeId(item.source) === selectedLeadId)
    .sort((a, b) => b.value - a.value);
  const totalUsers = channelBreakdown.length > 0
    ? channelBreakdown.reduce((sum, item) => sum + item.value, 0)
    : Math.max(0, channelStage ? channelStage.value ?? 0 : getFiniteNumber(displaySummary.conversions));
  const allCampaignItems = spendBreakdown.length > 0
    ? spendBreakdown.map((item, index) => ({ id: `campaign:${item.source}:${index}`, label: formatSourceLabel(item.source), value: item.value }))
    : totalSpend > 0 ? [{ id: 'campaign:spend', label: 'Campaigns', value: totalSpend }] : [];
  const visibleCampaignItems = allCampaignItems.slice(0, defaultFlowCampaignLimit);
  const groupedCampaignItems = allCampaignItems.slice(defaultFlowCampaignLimit);
  const groupedCampaignValue = groupedCampaignItems.reduce((sum, item) => sum + item.value, 0);
  const campaignItems = groupedCampaignValue > 0
    ? [...visibleCampaignItems, { id: otherCampaignNodeId, label: 'Other campaigns', value: groupedCampaignValue }]
    : visibleCampaignItems;
  const baseChannelItems: FlowChannelItem[] = channelBreakdown.length > 0
    ? channelBreakdown.map((item) => ({ id: getFlowSourceNodeId(item.source), label: formatSourceLabel(item.source), revenue: 0, spend: 0, users: item.value }))
    : totalUsers > 0 ? [{ id: 'channel:activity', label: getChannelColumnUnit(channelStage, Boolean(channelStage)), revenue: 0, spend: 0, users: totalUsers }] : [];
  let paymentItems = getPaymentBreakdown(response, totalRevenue)
    .filter((item) => !selectedPaymentId || item.id === selectedPaymentId);
  const { links: actualPaymentFlowLinks } = buildActualPaymentFlowLinks(response, paymentItems);
  const paymentFlowTargetsBySourceId = buildPaidPaymentFlowTargets({ campaignTargets: [], fallbackChannels: baseChannelItems });
  const resolvedActualPaymentFlowLinks = resolvePaidPaymentFlowLinks(actualPaymentFlowLinks, paymentFlowTargetsBySourceId);
  const allPaymentFlowLinks = [
    ...resolvedActualPaymentFlowLinks,
    ...buildInferredNotAttributedPaymentFlowLinks(paymentItems, resolvedActualPaymentFlowLinks),
  ];
  let paymentFlowLinks = allPaymentFlowLinks
    .filter((link) => !selectedLeadId || link.sourceId === selectedLeadId);
  const channelById = new Map(baseChannelItems.map((item) => [item.id, item]));

  if (resolvedActualPaymentFlowLinks.length === 0 && (selectedLeadId || campaignPlatformFilter)) {
    const selectedNotAttributed = selectedLeadId === getFlowSourceNodeId(notAttributedSourceKey);
    paymentItems = paymentItems.filter((item) => selectedNotAttributed ? hasNotAttributedPaymentValue(item) : getPaymentAttributedValue(item) > 0);
    const visiblePaymentIds = new Set(paymentItems.map((item) => item.id));
    paymentFlowLinks = paymentFlowLinks.filter((link) => visiblePaymentIds.has(link.targetId));
  }

  paymentFlowLinks.forEach((link) => {
    const current = channelById.get(link.sourceId) || { id: link.sourceId, label: link.sourceLabel, revenue: 0, spend: 0, users: 0 };
    current.paymentValue = (current.paymentValue || 0) + link.value;
    channelById.set(link.sourceId, current);
  });

  const allowedChannelIds = selectedLeadId
    ? new Set([selectedLeadId])
    : selectedPaymentId && paymentFlowLinks.length > 0 ? new Set(paymentFlowLinks.map((link) => link.sourceId)) : null;
  const channelItems = Array.from(channelById.values()).filter((item) => !allowedChannelIds || allowedChannelIds.has(item.id));
  const notAttributedChannelId = getFlowSourceNodeId(notAttributedSourceKey);
  const displayedChannelIds = new Set(channelItems.map((item) => item.id));
  const campaignTargetChannels = (baseChannelItems.length > 0 ? baseChannelItems : channelItems)
    .filter((item) => displayedChannelIds.has(item.id) && item.id !== notAttributedChannelId);
  const campaignLinkedChannelIds = new Set(campaignTargetChannels.map((channel) => channel.id));
  const stageChannelIds = new Set(baseChannelItems.map((channel) => channel.id));
  const notAttributedCampaignTargets = getNotAttributedCampaignTargetChannels({
    campaignLinkedChannelIds,
    channelItems,
    include: filters.campaign === flowAllFilterValue,
    stageChannelIds,
  });
  const notAttributedCampaignNode = buildNotAttributedCampaignNode(notAttributedCampaignTargets);

  if ((campaignItems.length === 0 && !notAttributedCampaignNode) || channelItems.length === 0 || paymentItems.length === 0) {
    return null;
  }

  const channelTotal = campaignTargetChannels.reduce((sum, item) => sum + (item.users || item.spend || item.paymentValue || item.revenue), 0) || 1;
  const flows: FlowDatum[] = [];

  campaignItems.forEach((campaign) => {
    campaignTargetChannels.forEach((channel) => {
      const channelValue = channel.users || channel.spend || channel.paymentValue || channel.revenue;
      flows.push({ source: campaign.id, target: channel.id, value: campaign.value * (channelValue / channelTotal) });
    });
  });
  notAttributedCampaignTargets.forEach((channel) => {
    flows.push({ source: notAttributedCampaignNodeId, target: channel.id, value: getFlowChannelValue(channel) });
  });

  paymentFlowLinks.forEach((link) => {
    flows.push({ source: link.sourceId, target: link.targetId, value: link.value, widthValue: link.value });
  });
  if (resolvedActualPaymentFlowLinks.length === 0 && !response?.flowLinks?.length) {
    flows.push(...shareOutPayments(Array.from(channelById.values()), displayedChannelIds, paymentItems));
  }

  const nodes: FlowGraphNode[] = [
    ...campaignItems.map((item) => ({
      id: item.id,
      label: item.label,
      column: 'campaign' as const,
      value: item.value,
      valueLabel: formatMoney(item.value, currency),
      eyebrow: 'Ad Spend',
      icon: getFlowIcon(item.label),
      shareLabel: getShareLabel(item.value, totalSpend),
    })),
    ...(notAttributedCampaignNode ? [notAttributedCampaignNode] : []),
    ...channelItems.map((item) => buildChannelNode(item, totalUsers, currency)),
    ...paymentItems.map((item) => ({
      id: item.id,
      label: item.label,
      column: 'payment' as const,
      value: item.value,
      valueLabel: getPaymentValueLabel(item.value, currency),
      icon: getFlowIcon(item.label),
      shareLabel: getPaymentShareLabel(item.value, totalRevenue ?? 0),
      detailLabel: getPaymentNotAttributedDetailLabel(item),
    })),
  ];

  return {
    columnSummaries: [
      { column: 'campaign', title: 'Campaigns', subtitle: 'Ad Spend', value: formatMoney(totalSpend, currency) },
      { column: 'channel', title: 'Channels', subtitle: getChannelColumnUnit(channelStage, channelBreakdown.length > 0 || Boolean(channelStage)), value: formatCount(totalUsers, 0) },
      { column: 'payment', title: 'Payments', subtitle: getFlowRevenueLabel(response), value: formatMoney(totalRevenue, currency) },
    ],
    flows,
    filterSummary: getFlowFilterSummary(nodes, groupedCampaignItems.length),
    metrics: buildFlowMetrics({ currency, flows, nodes, payerCount: hasFlowFilter(filters) ? null : payerCount, response, totalRevenue, totalSpend }),
    nodes,
  };
}

export function buildFlowGraphData({
  allowRowScopedMismatch = false,
  displaySummary,
  filters = defaultFlowFilters,
  reportCurrency,
  payerCount = null,
  response,
  rows,
}: {
  allowRowScopedMismatch?: boolean;
  displaySummary: Partial<Record<ReportMetricKey, number | null | undefined>>;
  filters?: FlowFilterState;
  reportCurrency?: string | null;
  payerCount?: number | null;
  response: CoreFunnelDashboardResponse | null;
  rows: CampaignRow[];
}): FlowGraphData | null {
  const currency = response?.currency || reportCurrency || 'EUR';
  const candidateRows = getFilteredFlowCampaignRows(rows, filters.campaign);
  const selectedLeadId = filters.lead === flowAllFilterValue ? null : filters.lead;
  const selectedPaymentId = filters.sales === flowAllFilterValue ? null : filters.sales;
  const rowSpend = candidateRows.reduce((sum, row) => sum + Math.max(0, row.spend || 0), 0);
  const primarySpendTotal = getPositiveStageValue(response, 'spend');

  if (candidateRows.length === 0) {
    return allowRowScopedMismatch ? null : buildFallbackFlowData({ currency, displaySummary, filters, payerCount, response });
  }

  const useRowScopedFlowData = shouldUseRowScopedFlowData({ allowRowScopedMismatch, primarySpendTotal, rowSpend });

  const campaignProviderCount = new Set(candidateRows.map((row) => row.platform)).size;

  if (shouldUseStageOnlyFlowData({ allowRowScopedMismatch, campaignProviderCount, campaignRowCount: candidateRows.length, filters, primarySpendTotal, response, rowSpend })) {
    return buildFallbackFlowData({ currency, displaySummary, filters, payerCount, preferLeadStage: true, response });
  }

  const campaignLabelCounts = new Map<string, number>();
  const channelById = new Map<string, FlowChannelItem>();
  const stageChannelIds = new Set<string>();
  const upsertChannel = (id: string, label: string) => {
    const current = channelById.get(id) || { id, label, revenue: 0, spend: 0, users: 0 };
    channelById.set(id, current);
    return current;
  };
  const channelStage = useRowScopedFlowData ? null : getFlowChannelStage(response);

  (channelStage?.breakdown || [])
    .filter((item) => item.value > 0)
    .filter((item) => !isPaidAttributionSource(item.source))
    .filter((item) => !selectedLeadId || getFlowSourceNodeId(item.source) === selectedLeadId)
    .sort((a, b) => b.value - a.value)
    .forEach((item) => {
      const id = getFlowSourceNodeId(item.source);
      const channel = upsertChannel(id, formatSourceLabel(item.source));
      channel.users += item.value;
      stageChannelIds.add(id);
    });
  const fallbackAudienceChannel = getSingleFallbackAudienceChannel(
    Array.from(stageChannelIds).map((id) => channelById.get(id)).filter((channel): channel is FlowChannelItem => Boolean(channel)),
  );

  const campaignItems = candidateRows.map((row, index) => {
    const baseLabel = row.campaignName || `Campaign ${index + 1}`;
    const count = campaignLabelCounts.get(baseLabel) || 0;
    campaignLabelCounts.set(baseLabel, count + 1);
    const label = count === 0 ? baseLabel : `${baseLabel} (${count + 1})`;
    const platformChannelId = getFlowSourceNodeId(row.platform);
    let channelLabel = inferChannelLabel(row);
    let channelId = getInferredFlowChannelId(channelLabel);

    if (channelId === platformChannelId && fallbackAudienceChannel) {
      channelLabel = fallbackAudienceChannel.label;
      channelId = fallbackAudienceChannel.id;
    }

    const channel = upsertChannel(channelId, channelLabel);

    channel.revenue += Math.max(0, row.revenue || 0);
    channel.spend += Math.max(0, row.spend || 0);
    if (stageChannelIds.size === 0) channel.users += Math.max(0, row.conversions || 0);

    return {
      id: `campaign:${getCampaignSelectionId(row) || index}`,
      label,
      platformLabel: getPlatformLabel(row.platform),
      spend: Math.max(0, row.spend || 0),
      channelId,
      channelLabel,
      platformChannelId,
    };
  });
  const rowRevenue = candidateRows.reduce((sum, row) => sum + Math.max(0, row.revenue || 0), 0);
  const totalSpend = useRowScopedFlowData
    ? rowSpend
    : rowSpend || getPositiveStageValue(response, 'spend') || getFiniteNumber(displaySummary.spend);
  const totalRevenue = useRowScopedFlowData
    ? rowRevenue || getFiniteNumber(displaySummary.revenue)
    : getFlowRevenueTotal(response, rowRevenue || getFiniteNumber(displaySummary.revenue));
  const totalUsers = Array.from(channelById.values()).reduce((sum, channel) => sum + channel.users, 0);
  let paymentItems = (useRowScopedFlowData ? getRowScopedPaymentBreakdown(totalRevenue) : getPaymentBreakdown(response, totalRevenue))
    .filter((item) => !selectedPaymentId || item.id === selectedPaymentId);

  if (paymentItems.length === 0) {
    return useRowScopedFlowData ? null : buildFallbackFlowData({ currency, displaySummary, filters, payerCount, response });
  }

  const campaignRestrictedChannelIds = filters.campaign === flowAllFilterValue
    ? null
    : new Set(campaignItems.flatMap((campaign) => [campaign.channelId, campaign.platformChannelId]));
  const { links: actualPaymentFlowLinks } = buildActualPaymentFlowLinks(useRowScopedFlowData ? null : response, paymentItems);
  const paymentFlowTargetsBySourceId = buildPaidPaymentFlowTargets({
    campaignTargets: campaignItems.map((campaign) => ({
      channelId: campaign.channelId,
      channelLabel: campaign.channelLabel,
      platformChannelId: campaign.platformChannelId,
      spend: campaign.spend,
    })),
    fallbackChannels: Array.from(stageChannelIds).map((id) => channelById.get(id)).filter((channel): channel is FlowChannelItem => Boolean(channel)),
  });
  const resolvedActualPaymentFlowLinks = resolvePaidPaymentFlowLinks(actualPaymentFlowLinks, paymentFlowTargetsBySourceId);
  const allPaymentFlowLinks = [
    ...resolvedActualPaymentFlowLinks,
    ...buildInferredNotAttributedPaymentFlowLinks(paymentItems, resolvedActualPaymentFlowLinks),
  ];
  let paymentFlowLinks = allPaymentFlowLinks
    .filter((link) => !selectedLeadId || link.sourceId === selectedLeadId)
    .filter((link) => !campaignRestrictedChannelIds || campaignRestrictedChannelIds.has(link.sourceId));
  if (resolvedActualPaymentFlowLinks.length > 0 && selectedLeadId) {
    const connectedPaymentIds = new Set(paymentFlowLinks.map((link) => link.targetId));
    paymentItems = paymentItems.filter((item) => connectedPaymentIds.has(item.id));
    if (paymentItems.length === 0) {
      return null;
    }
  } else if (resolvedActualPaymentFlowLinks.length === 0 && (campaignRestrictedChannelIds || selectedLeadId)) {
    const selectedNotAttributed = selectedLeadId === getFlowSourceNodeId(notAttributedSourceKey);
    paymentItems = paymentItems.filter((item) => selectedNotAttributed ? hasNotAttributedPaymentValue(item) : getPaymentAttributedValue(item) > 0);
    if (paymentItems.length === 0) {
      return null;
    }

    const visiblePaymentIds = new Set(paymentItems.map((item) => item.id));
    paymentFlowLinks = paymentFlowLinks.filter((link) => visiblePaymentIds.has(link.targetId));
  }
  paymentFlowLinks.forEach((link) => {
    const current = channelById.get(link.sourceId) || { id: link.sourceId, label: link.sourceLabel, revenue: 0, spend: 0, users: 0 };
    current.paymentValue = (current.paymentValue || 0) + link.value;
    channelById.set(link.sourceId, current);
  });

  const paymentFlowSourceIds = new Set(paymentFlowLinks.map((link) => link.sourceId));
  const getCampaignTargetIds = (campaign: typeof campaignItems[number]) => {
    const targetIds = [campaign.channelId];

    if (paymentFlowSourceIds.has(campaign.platformChannelId) && campaign.platformChannelId !== campaign.channelId) {
      targetIds.push(campaign.platformChannelId);
    }

    return targetIds;
  };

  const allowedChannelIds = selectedLeadId
    ? new Set([selectedLeadId])
    : selectedPaymentId && paymentFlowLinks.length > 0 ? new Set(paymentFlowLinks.map((link) => link.sourceId)) : campaignRestrictedChannelIds;
  if (selectedPaymentId && allowedChannelIds) {
    campaignItems.forEach((campaign) => {
      if (paymentFlowSourceIds.has(campaign.platformChannelId)) {
        allowedChannelIds.add(campaign.channelId);
      }
    });
  }
  const displayedChannelItems = Array.from(channelById.values())
    .filter((item) => !allowedChannelIds || allowedChannelIds.has(item.id))
    .sort((a, b) => (b.users || b.spend || b.paymentValue || b.revenue) - (a.users || a.spend || a.paymentValue || a.revenue));
  const campaignFlowItems = campaignItems
    .map((campaign) => ({
      ...campaign,
      targetIds: getCampaignTargetIds(campaign).filter((targetId) => !allowedChannelIds || allowedChannelIds.has(targetId)),
    }))
    .filter((campaign) => campaign.targetIds.length > 0);
  const campaignLinkedChannelIds = new Set(campaignFlowItems.flatMap((campaign) => campaign.targetIds));
  const notAttributedCampaignTargets = getNotAttributedCampaignTargetChannels({
    campaignLinkedChannelIds,
    channelItems: displayedChannelItems,
    include: filters.campaign === flowAllFilterValue,
    includeUnlinked: false,
    stageChannelIds,
  });
  const notAttributedCampaignNode = buildNotAttributedCampaignNode(notAttributedCampaignTargets);
  const visibleCampaignItems = campaignFlowItems.slice(0, defaultFlowCampaignLimit);
  const groupedCampaignItems = campaignFlowItems.slice(defaultFlowCampaignLimit);
  const groupedCampaignValue = groupedCampaignItems.reduce((sum, campaign) => sum + campaign.spend, 0);
  const campaignNodeItems = groupedCampaignValue > 0
    ? [...visibleCampaignItems, { id: otherCampaignNodeId, label: 'Other campaigns', platformLabel: 'Other', spend: groupedCampaignValue, channelId: '', platformChannelId: '', targetIds: [] }]
    : visibleCampaignItems;
  const flows: FlowDatum[] = [];

  visibleCampaignItems.forEach((campaign) => {
    const campaignFlowValue = campaign.spend / campaign.targetIds.length;
    campaign.targetIds.forEach((targetId) => {
      flows.push({
        source: campaign.id,
        target: targetId,
        value: campaignFlowValue,
      });
    });
  });
  notAttributedCampaignTargets.forEach((channel) => {
    flows.push({ source: notAttributedCampaignNodeId, target: channel.id, value: getFlowChannelValue(channel) });
  });

  if (groupedCampaignItems.length > 0) {
    const groupedFlowsByTarget = new Map<string, number>();
    groupedCampaignItems.forEach((campaign) => {
      const campaignFlowValue = campaign.spend / campaign.targetIds.length;
      campaign.targetIds.forEach((targetId) => {
        groupedFlowsByTarget.set(targetId, (groupedFlowsByTarget.get(targetId) || 0) + campaignFlowValue);
      });
    });
    groupedFlowsByTarget.forEach((value, target) => {
      flows.push({ source: otherCampaignNodeId, target, value });
    });
  }

  paymentFlowLinks.forEach((link) => {
    flows.push({ source: link.sourceId, target: link.targetId, value: link.value, widthValue: link.value });
  });
  if (resolvedActualPaymentFlowLinks.length === 0 && (useRowScopedFlowData || !response?.flowLinks?.length)) {
    flows.push(...shareOutPayments(Array.from(channelById.values()), new Set(displayedChannelItems.map((item) => item.id)), paymentItems));
  }

  const nodes: FlowGraphNode[] = [
    ...campaignNodeItems.map((item) => ({
      id: item.id,
      label: item.label,
      column: 'campaign' as const,
      value: item.spend,
      valueLabel: formatMoney(item.spend, currency),
      icon: getFlowIcon(item.platformLabel || item.label),
      shareLabel: getShareLabel(item.spend, totalSpend),
    })),
    ...(notAttributedCampaignNode ? [notAttributedCampaignNode] : []),
    ...displayedChannelItems.map((item) => buildChannelNode(item, totalUsers, currency)),
    ...paymentItems.map((item) => ({
      id: item.id,
      label: item.label,
      column: 'payment' as const,
      value: item.value,
      valueLabel: getPaymentValueLabel(item.value, currency),
      icon: getFlowIcon(item.label),
      shareLabel: getPaymentShareLabel(item.value, totalRevenue ?? 0),
      detailLabel: getPaymentNotAttributedDetailLabel(item),
    })),
  ];

  return {
    columnSummaries: [
      { column: 'campaign', title: 'Campaigns', subtitle: 'Ad Spend', value: formatMoney(totalSpend, currency) },
      { column: 'channel', title: 'Channels', subtitle: getChannelColumnUnit(channelStage, stageChannelIds.size > 0), value: formatCount(totalUsers, 0) },
      { column: 'payment', title: 'Payments', subtitle: getFlowRevenueLabel(useRowScopedFlowData ? null : response), value: formatMoney(totalRevenue, currency) },
    ],
    filterSummary: getFlowFilterSummary(nodes, groupedCampaignItems.length),
    flows,
    metrics: buildFlowMetrics({ currency, flows, nodes, payerCount: useRowScopedFlowData || hasFlowFilter(filters) ? null : payerCount, response: useRowScopedFlowData ? null : response, isIncomplete: isAdDataIncomplete(response), totalRevenue, totalSpend }),
    nodes,
  };
}
