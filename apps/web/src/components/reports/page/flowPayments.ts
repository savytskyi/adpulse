import { formatMoney, formatNumber } from '../../../lib/formatters';
import type { CoreFunnelDashboardResponse, CoreFunnelFlowLink } from '../../../lib/types';
import type { FlowDatum } from '../flow/FlowGraph';
import { getStage } from './coreFunnelStages';
import {
  formatSourceLabel,
  getFlowSourceNodeId,
  getNormalizedFlowSourceKey,
  getPaymentAttributionBaseSource,
  isNotAttributedPaymentSource,
  isPaidAttributionSourceId,
  notAttributedSourceKey,
  paidAttributionSourceKeys,
} from './flowSources';

type FlowBreakdownItem = {
  attributedValue: number;
  id: string;
  label: string;
  notAttributedValue: number;
  sourceKeys: string[];
  value: number;
};

export type FlowChannelItem = {
  id: string;
  label: string;
  paymentValue?: number;
  revenue: number;
  spend: number;
  users: number;
};

type PaymentFlowLinkItem = {
  sourceId: string;
  sourceLabel: string;
  targetId: string;
  value: number;
};

type PaymentFlowChannelTarget = {
  id: string;
  label: string;
  value: number;
};

export function hasNotAttributedPaymentValue(item: FlowBreakdownItem) {
  return item.notAttributedValue > 0 || item.sourceKeys.some((sourceKey) => isNotAttributedPaymentSource(sourceKey));
}

export function getPaymentAttributedValue(item: FlowBreakdownItem) {
  return Math.max(0, item.attributedValue ?? item.value - item.notAttributedValue);
}

export function getPaymentFlowSourceKey(link: CoreFunnelFlowLink) {
  return isNotAttributedPaymentSource(link.target)
    ? notAttributedSourceKey
    : getNormalizedFlowSourceKey(link.source);
}

export function getShareLabel(value: number, total: number) {
  return total > 0 ? `${formatNumber((value / total) * 100, 1)}%` : undefined;
}

export function getPaymentShareLabel(value: number, total: number) {
  const share = value <= total ? getShareLabel(value, total) : undefined;
  return share ? `${share} of net cash` : undefined;
}

export function getPaymentValueLabel(value: number, currency: string) {
  return `Total ${currency.toUpperCase()} ${formatMoney(value, currency)}`;
}

export function getPaymentNotAttributedDetailLabel(item: FlowBreakdownItem) {
  if (!hasNotAttributedPaymentValue(item) || item.value <= 0) {
    return undefined;
  }

  return `${formatNumber((item.notAttributedValue / item.value) * 100, 1)}% not attributed`;
}

export function getFlowChannelValue(item: FlowChannelItem) {
  return item.users || item.spend || item.paymentValue || item.revenue;
}

// Paid attribution sources are ad platforms; the Channels column should show where users land.
export function getSingleFallbackAudienceChannel(channels: FlowChannelItem[]) {
  const fallbackTargets = channels.filter((channel) => (
    channel.id !== getFlowSourceNodeId(notAttributedSourceKey)
    && !isPaidAttributionSourceId(channel.id)
    && getFlowChannelValue(channel) > 0
  ));

  return fallbackTargets.length === 1 ? fallbackTargets[0] : null;
}

function addPaidPaymentFlowTarget(targetsBySourceId: Map<string, PaymentFlowChannelTarget[]>, sourceId: string, target: PaymentFlowChannelTarget) {
  if (!isPaidAttributionSourceId(sourceId) || sourceId === target.id || target.value <= 0) {
    return;
  }

  const targets = targetsBySourceId.get(sourceId) || [];
  const current = targets.find((item) => item.id === target.id);
  if (current) {
    current.value += target.value;
  } else {
    targets.push({ ...target });
  }
  targetsBySourceId.set(sourceId, targets);
}

export function buildPaidPaymentFlowTargets({
  campaignTargets,
  fallbackChannels,
}: {
  campaignTargets: Array<{ channelId: string; channelLabel: string; platformChannelId: string; spend: number }>;
  fallbackChannels: FlowChannelItem[];
}) {
  const targetsBySourceId = new Map<string, PaymentFlowChannelTarget[]>();

  campaignTargets.forEach((campaign) => {
    addPaidPaymentFlowTarget(targetsBySourceId, campaign.platformChannelId, {
      id: campaign.channelId,
      label: campaign.channelLabel,
      value: campaign.spend,
    });
  });

  const fallbackTarget = getSingleFallbackAudienceChannel(fallbackChannels);
  if (fallbackTarget) {
    paidAttributionSourceKeys.forEach((sourceKey) => {
      const sourceId = getFlowSourceNodeId(sourceKey);
      if (!targetsBySourceId.has(sourceId)) {
        addPaidPaymentFlowTarget(targetsBySourceId, sourceId, {
          id: fallbackTarget.id,
          label: fallbackTarget.label,
          value: getFlowChannelValue(fallbackTarget),
        });
      }
    });
  }

  return targetsBySourceId;
}

export function resolvePaidPaymentFlowLinks(links: PaymentFlowLinkItem[], targetsBySourceId: Map<string, PaymentFlowChannelTarget[]>) {
  const grouped = new Map<string, PaymentFlowLinkItem>();
  const addLink = (link: PaymentFlowLinkItem) => {
    const key = `${link.sourceId}\u0000${link.targetId}`;
    const current = grouped.get(key) || { ...link, value: 0 };
    current.value += link.value;
    grouped.set(key, current);
  };

  links.forEach((link) => {
    const targets = isPaidAttributionSourceId(link.sourceId) ? targetsBySourceId.get(link.sourceId) : null;
    const total = targets?.reduce((sum, target) => sum + target.value, 0) || 0;
    if (!targets || total <= 0) {
      // Without a known landing channel the ad platform itself is shown. Leaving the link out would lose the payment.
      addLink(link);
      return;
    }

    targets.forEach((target) => {
      addLink({
        sourceId: target.id,
        sourceLabel: target.label,
        targetId: link.targetId,
        value: link.value * (target.value / total),
      });
    });
  });

  return Array.from(grouped.values())
    .sort((a, b) => b.value - a.value || a.sourceLabel.localeCompare(b.sourceLabel) || a.targetId.localeCompare(b.targetId));
}

export function getPaymentBreakdown(response: CoreFunnelDashboardResponse | null, totalRevenue: number | null): FlowBreakdownItem[] {
  const payments = getStage(response, 'payments')?.breakdown || [];
  const grouped = new Map<string, { label: string; notAttributedValue: number; sourceKeys: string[]; value: number }>();
  payments.forEach((item) => {
    // A refund that exceeds the new sales is negative. It must lower the total of its provider.
    if (!Number.isFinite(item.value) || item.value === 0) {
      return;
    }

    const baseSource = getPaymentAttributionBaseSource(item.source) || item.source;
    const key = getNormalizedFlowSourceKey(baseSource, 'payments');
    const current = grouped.get(key) || { label: formatSourceLabel(baseSource), notAttributedValue: 0, sourceKeys: [], value: 0 };
    current.sourceKeys.push(item.source);
    current.value += item.value;
    if (isNotAttributedPaymentSource(item.source)) {
      current.notAttributedValue += item.value;
    }
    grouped.set(key, current);
  });

  const rows = Array.from(grouped.entries())
    .filter(([, item]) => item.value > 0)
    .map(([, item], index) => ({
      attributedValue: Math.min(item.value, Math.max(0, item.value - item.notAttributedValue)),
      id: `payment:${item.label}:${index}`,
      label: item.label,
      notAttributedValue: Math.min(item.value, Math.max(0, item.notAttributedValue)),
      sourceKeys: item.sourceKeys,
      value: item.value,
    }))
    .sort((a, b) => b.value - a.value);

  if (rows.length > 0) {
    return rows;
  }

  return totalRevenue !== null && totalRevenue > 0 ? [{ attributedValue: totalRevenue, id: 'payment:revenue', label: 'Payments', notAttributedValue: 0, sourceKeys: ['payments'], value: totalRevenue }] : [];
}

export function getRowScopedPaymentBreakdown(totalRevenue: number | null): FlowBreakdownItem[] {
  return totalRevenue !== null && totalRevenue > 0
    ? [{ attributedValue: totalRevenue, id: 'payment:revenue', label: 'Payments', notAttributedValue: 0, sourceKeys: ['payments'], value: totalRevenue }]
    : [];
}

export function buildActualPaymentFlowLinks(response: CoreFunnelDashboardResponse | null, paymentItems: FlowBreakdownItem[]) {
  const paymentIdBySource = new Map<string, string>();
  paymentItems.forEach((item) => item.sourceKeys.forEach((sourceKey) => paymentIdBySource.set(sourceKey, item.id)));

  const grouped = new Map<string, PaymentFlowLinkItem>();
  (response?.flowLinks || []).forEach((link) => {
    if (link.sourceStage !== 'audience' || link.targetStage !== 'payments' || !Number.isFinite(link.value)) {
      return;
    }

    const targetId = paymentIdBySource.get(link.target);
    if (!targetId) {
      return;
    }

    const sourceKey = getPaymentFlowSourceKey(link);
    const sourceId = getFlowSourceNodeId(sourceKey);
    const key = `${sourceId}\u0000${targetId}`;
    const current = grouped.get(key) || {
      sourceId,
      sourceLabel: formatSourceLabel(sourceKey),
      targetId,
      value: 0,
    };

    current.value += link.value;
    grouped.set(key, current);
  });

  const links = Array.from(grouped.values());
  return { links: links.filter((link) => link.value > 0).sort((a, b) => b.value - a.value) };
}

export function getUndrawnRefunds(response: CoreFunnelDashboardResponse | null) {
  const paths = new Map<string, number>();
  for (const link of response?.flowLinks ?? []) {
    if (link.targetStage !== 'payments') continue;
    const provider = getPaymentAttributionBaseSource(link.target) || link.target;
    const key = `${getPaymentFlowSourceKey(link)}\u0000${getNormalizedFlowSourceKey(provider, 'payments')}`;
    paths.set(key, (paths.get(key) ?? 0) + link.value);
  }
  return [...paths.values()].reduce((total, net) => total + Math.max(0, -net), 0);
}

export function describeUndrawnRefunds(undrawnRefunds: number, currency: string) {
  return undrawnRefunds > 0
    ? ` Net refunds of ${formatMoney(undrawnRefunds, currency)} on negative paths reduce the total. The chart draws positive paths.`
    : '';
}

/**
 * Older responses and campaign rows name no source for a payment, so its value is shared out by what the channels
 * earned, or else by their leads or spend. The lines always add up to the payments.
 */
export function shareOutPayments(channels: FlowChannelItem[], displayedChannelIds: Set<string>, paymentItems: FlowBreakdownItem[]): FlowDatum[] {
  const candidates = channels.filter((channel) => channel.id !== getFlowSourceNodeId(notAttributedSourceKey));
  const readers: Array<(channel: FlowChannelItem) => number> = [(channel) => channel.revenue, (channel) => channel.users, (channel) => channel.spend];
  const readWeight = readers.find((read) => candidates.some((channel) => read(channel) > 0));
  if (!readWeight) {
    return [];
  }

  const total = candidates.reduce((sum, channel) => sum + Math.max(0, readWeight(channel)), 0);
  return candidates.filter((channel) => displayedChannelIds.has(channel.id)).flatMap((channel) => paymentItems.flatMap((payment) => {
    const value = getPaymentAttributedValue(payment) * (Math.max(0, readWeight(channel)) / total);
    return value > 0 ? [{ source: channel.id, target: payment.id, value, widthValue: value }] : [];
  }));
}

export function buildInferredNotAttributedPaymentFlowLinks(paymentItems: FlowBreakdownItem[], actualPaymentFlowLinks: PaymentFlowLinkItem[]): PaymentFlowLinkItem[] {
  const sourceId = getFlowSourceNodeId(notAttributedSourceKey);
  const sourceLabel = formatSourceLabel(notAttributedSourceKey);
  const linkedValueByPaymentId = new Map<string, number>();
  actualPaymentFlowLinks
    .filter((link) => link.sourceId === sourceId)
    .forEach((link) => linkedValueByPaymentId.set(link.targetId, (linkedValueByPaymentId.get(link.targetId) || 0) + link.value));

  return paymentItems
    .map((item) => ({ item, missingValue: Math.max(0, item.notAttributedValue - (linkedValueByPaymentId.get(item.id) || 0)) }))
    .filter(({ item, missingValue }) => hasNotAttributedPaymentValue(item) && missingValue > 0)
    .map(({ item, missingValue }) => ({
      sourceId,
      sourceLabel,
      targetId: item.id,
      value: missingValue,
    }));
}
