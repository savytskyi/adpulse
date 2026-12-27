import { ReportDataReader } from '../reportData/reportDataReader';
import type { DailySpendRow, SpendProviderSlug } from '../socialAudienceTypes';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  AttributionEventType,
  AttributionMatchStrength,
  AttributionProviderSlug,
  MobileAttributionCampaignRow,
  MobileAttributionMediaSourceRow,
  MobileAttributionTimelinePoint,
} from './types';

export interface AttributionEventMetricInput {
  provider: AttributionProviderSlug;
  occurredAt: Date;
  mediaSource: string | null;
  campaignId: string | null;
  campaignName: string | null;
  eventType: AttributionEventType;
  revenue: number;
  identityKey: string | null;
}

export interface AttributionMatchingResult {
  currency: string;
  timeline: MobileAttributionTimelinePoint[];
  campaigns: MobileAttributionCampaignRow[];
  mediaSources: MobileAttributionMediaSourceRow[];
  directMatchedInstalls: number;
  weakMatchedInstalls: number;
  unmatchedInstalls: number;
}

type EventGroup = {
  date: string;
  provider: AttributionProviderSlug;
  spendProvider: SpendProviderSlug | null;
  mediaSource: string | null;
  campaignId: string | null;
  campaignName: string | null;
  installs: number;
  sessions: number;
  purchases: number;
  subscriptions: number;
  revenue: number;
  installUsers: Set<string>;
  purchaseUsers: Set<string>;
  matchedSpend: number;
  matchStrength: AttributionMatchStrength;
};

function normalizeText(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  const trimmed = value.trim().toLowerCase();
  return trimmed ? trimmed.replace(/\s+/g, ' ') : null;
}

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function mapMediaSourceToSpendProvider(mediaSource: string | null): SpendProviderSlug | null {
  const normalized = normalizeText(mediaSource);
  if (!normalized || normalized === 'organic') {
    return null;
  }

  if (/facebook|meta|instagram/.test(normalized)) {
    return 'meta_ads';
  }

  if (/google|googleadwords|youtube|dv360/.test(normalized)) {
    return 'google_ads';
  }

  if (/tiktok|bytedance/.test(normalized)) {
    return 'tiktok_ads';
  }

  if (/linkedin/.test(normalized)) {
    return 'linkedin_ads';
  }

  if (/reddit/.test(normalized)) {
    return 'reddit_ads';
  }

  return null;
}

function buildDateString(value: Date) {
  return value.toISOString().slice(0, 10);
}

function buildGroupKey(input: {
  date: string;
  provider: AttributionProviderSlug;
  spendProvider: SpendProviderSlug | null;
  mediaSource: string | null;
  campaignId: string | null;
  campaignName: string | null;
}) {
  return [
    input.date,
    input.provider,
    input.spendProvider || 'unknown',
    normalizeText(input.mediaSource) || 'unknown',
    input.campaignId || 'unknown',
    normalizeText(input.campaignName) || 'unknown',
  ].join(':');
}

function buildShareWeights(groups: EventGroup[]) {
  const installWeight = groups.reduce((total, group) => total + group.installs, 0);
  if (installWeight > 0) {
    return groups.map((group) => group.installs);
  }

  const revenueWeight = groups.reduce((total, group) => total + group.revenue, 0);
  if (revenueWeight > 0) {
    return groups.map((group) => group.revenue);
  }

  return groups.map(() => 1);
}

function allocateSpend(groups: EventGroup[], totalSpend: number) {
  if (groups.length === 0) {
    return;
  }

  const weights = buildShareWeights(groups);
  const weightTotal = weights.reduce((total, value) => total + value, 0) || groups.length;
  let allocated = 0;

  groups.forEach((group, index) => {
    const remaining = totalSpend - allocated;
    const amount = index === groups.length - 1
      ? remaining
      : totalSpend * ((weights[index] || 0) / weightTotal);

    group.matchedSpend = round(group.matchedSpend + amount);
    allocated += amount;
  });
}

function computeInstallToPurchaseRate(input: { installs: number; purchases: number; installUsers: Set<string>; purchaseUsers: Set<string> }) {
  const denominator = input.installUsers.size > 0 ? input.installUsers.size : input.installs;
  const numerator = input.purchaseUsers.size > 0 ? input.purchaseUsers.size : input.purchases;

  if (denominator <= 0) {
    return null;
  }

  return round(numerator / denominator, 4);
}

function groupEvents(events: AttributionEventMetricInput[]) {
  const groups = new Map<string, EventGroup>();

  events.forEach((event) => {
    const date = buildDateString(event.occurredAt);
    const spendProvider = mapMediaSourceToSpendProvider(event.mediaSource);
    const groupKey = buildGroupKey({
      date,
      provider: event.provider,
      spendProvider,
      mediaSource: event.mediaSource,
      campaignId: event.campaignId,
      campaignName: event.campaignName,
    });
    const existing = groups.get(groupKey) || {
      date,
      provider: event.provider,
      spendProvider,
      mediaSource: event.mediaSource,
      campaignId: event.campaignId,
      campaignName: event.campaignName,
      installs: 0,
      sessions: 0,
      purchases: 0,
      subscriptions: 0,
      revenue: 0,
      installUsers: new Set<string>(),
      purchaseUsers: new Set<string>(),
      matchedSpend: 0,
      matchStrength: 'unmatched' as AttributionMatchStrength,
    };

    if (event.eventType === 'install') {
      existing.installs += 1;
      if (event.identityKey) {
        existing.installUsers.add(event.identityKey);
      }
    } else if (event.eventType === 'session') {
      existing.sessions += 1;
    } else if (event.eventType === 'subscribe') {
      existing.subscriptions += 1;
      if (event.identityKey) {
        existing.purchaseUsers.add(event.identityKey);
      }
    } else if (event.eventType === 'purchase') {
      existing.purchases += 1;
      if (event.identityKey) {
        existing.purchaseUsers.add(event.identityKey);
      }
    }

    existing.revenue = round(existing.revenue + event.revenue);
    groups.set(groupKey, existing);
  });

  return Array.from(groups.values());
}

function buildCampaignIdMap(rows: DailySpendRow[]) {
  const amounts = new Map<string, number>();
  const providers = new Map<string, Set<SpendProviderSlug>>();

  rows.forEach((row) => {
    if (!row.campaignId) {
      return;
    }

    const key = `${row.date}:${row.provider}:${row.campaignId}`;
    amounts.set(key, round((amounts.get(key) || 0) + row.amount));

    const providerKey = `${row.date}:${row.campaignId}`;
    const values = providers.get(providerKey) || new Set<SpendProviderSlug>();
    values.add(row.provider);
    providers.set(providerKey, values);
  });

  return { amounts, providers };
}

function buildCampaignNameMap(rows: DailySpendRow[]) {
  const amounts = new Map<string, number>();
  const providers = new Map<string, Set<SpendProviderSlug>>();

  rows.forEach((row) => {
    const normalizedCampaignName = normalizeText(row.campaignName || null);
    if (!normalizedCampaignName) {
      return;
    }

    const key = `${row.date}:${row.provider}:${normalizedCampaignName}`;
    amounts.set(key, round((amounts.get(key) || 0) + row.amount));

    const providerKey = `${row.date}:${normalizedCampaignName}`;
    const values = providers.get(providerKey) || new Set<SpendProviderSlug>();
    values.add(row.provider);
    providers.set(providerKey, values);
  });

  return { amounts, providers };
}

function resolveDirectSpendProvider(
  group: EventGroup,
  campaignIdProviders: Map<string, Set<SpendProviderSlug>>,
  campaignNameProviders: Map<string, Set<SpendProviderSlug>>,
) {
  if (group.spendProvider) {
    return group.spendProvider;
  }

  if (group.campaignId) {
    const providerSet = campaignIdProviders.get(`${group.date}:${group.campaignId}`);
    if (providerSet?.size === 1) {
      return Array.from(providerSet)[0] || null;
    }
  }

  const normalizedCampaignName = normalizeText(group.campaignName);
  if (normalizedCampaignName) {
    const providerSet = campaignNameProviders.get(`${group.date}:${normalizedCampaignName}`);
    if (providerSet?.size === 1) {
      return Array.from(providerSet)[0] || null;
    }
  }

  return null;
}

function aggregateMediaSourceRows(campaigns: MobileAttributionCampaignRow[]) {
  const rows = new Map<string, MobileAttributionMediaSourceRow>();

  campaigns.forEach((campaign) => {
    const key = normalizeText(campaign.mediaSource) || 'unknown';
    const existing = rows.get(key) || {
      mediaSource: campaign.mediaSource,
      installs: 0,
      purchases: 0,
      revenue: 0,
      matchedSpend: 0,
      cpi: null,
      roas: null,
    };

    existing.installs += campaign.installs;
    existing.purchases += campaign.purchases + campaign.subscriptions;
    existing.revenue = round(existing.revenue + campaign.revenue);
    existing.matchedSpend = round(existing.matchedSpend + campaign.matchedSpend);
    existing.cpi = existing.installs > 0 ? round(existing.matchedSpend / existing.installs) : null;
    existing.roas = existing.matchedSpend > 0 ? round(existing.revenue / existing.matchedSpend, 4) : null;
    rows.set(key, existing);
  });

  return Array.from(rows.values()).sort((left, right) => right.installs - left.installs || right.revenue - left.revenue);
}

function compareMatchStrength(left: AttributionMatchStrength, right: AttributionMatchStrength) {
  const rank: Record<AttributionMatchStrength, number> = {
    unmatched: 0,
    weak: 1,
    direct: 2,
  };

  return rank[left] - rank[right];
}

function aggregateCampaignRows(groups: EventGroup[]) {
  const campaigns = new Map<string, {
    provider: AttributionProviderSlug;
    mediaSource: string | null;
    campaignId: string | null;
    campaignName: string | null;
    installs: number;
    sessions: number;
    purchases: number;
    subscriptions: number;
    revenue: number;
    matchedSpend: number;
    installUsers: Set<string>;
    purchaseUsers: Set<string>;
    matchStrength: AttributionMatchStrength;
  }>();

  groups.forEach((group) => {
    const key = [
      group.provider,
      normalizeText(group.mediaSource) || 'unknown',
      group.campaignId || 'unknown',
      normalizeText(group.campaignName) || 'unknown',
    ].join(':');
    const existing = campaigns.get(key) || {
      provider: group.provider,
      mediaSource: group.mediaSource,
      campaignId: group.campaignId,
      campaignName: group.campaignName,
      installs: 0,
      sessions: 0,
      purchases: 0,
      subscriptions: 0,
      revenue: 0,
      matchedSpend: 0,
      installUsers: new Set<string>(),
      purchaseUsers: new Set<string>(),
      matchStrength: 'unmatched' as AttributionMatchStrength,
    };

    existing.installs += group.installs;
    existing.sessions += group.sessions;
    existing.purchases += group.purchases;
    existing.subscriptions += group.subscriptions;
    existing.revenue = round(existing.revenue + group.revenue);
    existing.matchedSpend = round(existing.matchedSpend + group.matchedSpend);
    group.installUsers.forEach((identityKey) => existing.installUsers.add(identityKey));
    group.purchaseUsers.forEach((identityKey) => existing.purchaseUsers.add(identityKey));
    if (compareMatchStrength(group.matchStrength, existing.matchStrength) > 0) {
      existing.matchStrength = group.matchStrength;
    }

    campaigns.set(key, existing);
  });

  return Array.from(campaigns.values())
    .map((campaign) => ({
      provider: campaign.provider,
      mediaSource: campaign.mediaSource,
      campaignId: campaign.campaignId,
      campaignName: campaign.campaignName,
      installs: campaign.installs,
      sessions: campaign.sessions,
      purchases: campaign.purchases,
      subscriptions: campaign.subscriptions,
      revenue: round(campaign.revenue),
      matchedSpend: round(campaign.matchedSpend),
      cpi: campaign.installs > 0 ? round(campaign.matchedSpend / campaign.installs) : null,
      roas: campaign.matchedSpend > 0 ? round(campaign.revenue / campaign.matchedSpend, 4) : null,
      installToPurchaseRate: computeInstallToPurchaseRate({
        installs: campaign.installs,
        purchases: campaign.purchases + campaign.subscriptions,
        installUsers: campaign.installUsers,
        purchaseUsers: campaign.purchaseUsers,
      }),
      matchStrength: campaign.matchStrength,
    } satisfies MobileAttributionCampaignRow))
    .sort((left, right) => right.installs - left.installs || right.revenue - left.revenue);
}

export class AttributionMatchingService {
  constructor(private readonly spendReader: Pick<ReportDataReader, 'getDailySpendRows'> = new ReportDataReader()) {}

  async buildMatchedReport(input: {
    scope: AdPulseTenantScope;
    startDate: string;
    endDate: string;
    events: AttributionEventMetricInput[];
    spendProviders?: SpendProviderSlug[];
    campaignIds?: string[];
  }): Promise<AttributionMatchingResult> {
    const groupedEvents = groupEvents(input.events);
    const spendResult = await this.spendReader.getDailySpendRows(input.scope, {
      startDate: input.startDate,
      endDate: input.endDate,
      spendProviders: input.spendProviders,
      campaignIds: input.campaignIds,
    });
    const spendByProviderDate = new Map<string, number>();
    spendResult.rows.forEach((row) => {
      const key = `${row.date}:${row.provider}`;
      spendByProviderDate.set(key, round((spendByProviderDate.get(key) || 0) + row.amount));
    });

    const { amounts: spendByCampaignId, providers: campaignIdProviders } = buildCampaignIdMap(spendResult.rows);
    const { amounts: spendByCampaignName, providers: campaignNameProviders } = buildCampaignNameMap(spendResult.rows);
    const directGroups = new Map<string, EventGroup[]>();
    const directSpendByProviderDate = new Map<string, number>();

    groupedEvents.forEach((group) => {
      const provider = resolveDirectSpendProvider(group, campaignIdProviders, campaignNameProviders);
      if (!provider) {
        return;
      }

      const campaignIdKey = group.campaignId ? `${group.date}:${provider}:${group.campaignId}` : null;
      const campaignNameKey = normalizeText(group.campaignName) ? `${group.date}:${provider}:${normalizeText(group.campaignName)}` : null;
      let directMatchKey: string | null = null;
      let matchedSpend: number | null = null;

      if (campaignIdKey && spendByCampaignId.has(campaignIdKey)) {
        directMatchKey = `id:${campaignIdKey}`;
        matchedSpend = spendByCampaignId.get(campaignIdKey) || 0;
      } else if (campaignNameKey && spendByCampaignName.has(campaignNameKey)) {
        directMatchKey = `name:${campaignNameKey}`;
        matchedSpend = spendByCampaignName.get(campaignNameKey) || 0;
      }

      if (matchedSpend === null || !directMatchKey) {
        return;
      }

      const bucket = directGroups.get(directMatchKey) || [];
      bucket.push(group);
      directGroups.set(directMatchKey, bucket);
    });

    directGroups.forEach((groups, key) => {
      const spendKey = key.startsWith('id:') ? key.slice(3) : key.slice(5);
      const spendAmount = key.startsWith('id:')
        ? spendByCampaignId.get(spendKey) || 0
        : spendByCampaignName.get(spendKey) || 0;
      const providerDateKey = spendKey.split(':').slice(0, 2).join(':');

      allocateSpend(groups, spendAmount);
      groups.forEach((group) => {
        group.matchStrength = 'direct';
      });
      directSpendByProviderDate.set(providerDateKey, round((directSpendByProviderDate.get(providerDateKey) || 0) + spendAmount));
    });

    const weakGroups = new Map<string, EventGroup[]>();
    groupedEvents
      .filter((group) => group.matchStrength === 'unmatched' && group.spendProvider)
      .forEach((group) => {
        const key = `${group.date}:${group.spendProvider}`;
        const bucket = weakGroups.get(key) || [];
        bucket.push(group);
        weakGroups.set(key, bucket);
      });

    weakGroups.forEach((groups, providerDateKey) => {
      const totalSpend = spendByProviderDate.get(providerDateKey) || 0;
      const alreadyAllocated = directSpendByProviderDate.get(providerDateKey) || 0;
      const remainingSpend = Math.max(0, round(totalSpend - alreadyAllocated));

      if (remainingSpend <= 0) {
        return;
      }

      allocateSpend(groups, remainingSpend);
      groups.forEach((group) => {
        group.matchStrength = 'weak';
      });
    });

    const campaigns = aggregateCampaignRows(groupedEvents);

    const timelineMap = new Map<string, MobileAttributionTimelinePoint>();
    groupedEvents.forEach((group) => {
      const existing = timelineMap.get(group.date) || {
        date: group.date,
        spend: 0,
        installs: 0,
        revenue: 0,
      };

      existing.spend = round(existing.spend + group.matchedSpend);
      existing.installs += group.installs;
      existing.revenue = round(existing.revenue + group.revenue);
      timelineMap.set(group.date, existing);
    });

    return {
      currency: spendResult.currency,
      timeline: Array.from(timelineMap.values()).sort((left, right) => left.date.localeCompare(right.date)),
      campaigns,
      mediaSources: aggregateMediaSourceRows(campaigns),
      directMatchedInstalls: groupedEvents.filter((group) => group.matchStrength === 'direct').reduce((total, group) => total + group.installs, 0),
      weakMatchedInstalls: groupedEvents.filter((group) => group.matchStrength === 'weak').reduce((total, group) => total + group.installs, 0),
      unmatchedInstalls: groupedEvents.filter((group) => group.matchStrength === 'unmatched').reduce((total, group) => total + group.installs, 0),
    };
  }
}
