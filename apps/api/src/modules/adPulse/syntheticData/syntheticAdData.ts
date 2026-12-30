import { createHash } from 'node:crypto';
import type { AdPlatformSlug, CampaignReportRow } from '../types';

/** Figures for the synthetic demo. Nothing here reads a provider. */
export type SyntheticCampaign = {
  platform: AdPlatformSlug;
  /** Normalized provider account ID. */
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  status: string;
  spendBase: number;
  impressionBase: number;
  clickBase: number;
  conversionBase: number;
  revenueMultiplier: number;
  instagramFollowsBase: number | null;
  instagramProfileVisitsBase: number | null;
  /** First and last day with activity. Without them the campaign always runs. */
  startDate?: string | null;
  endDate?: string | null;
  objective?: string | null;
  dailyBudgetMinor?: number | null;
};

export type ChangeEffectMultipliers = {
  spend?: number;
  impressions?: number;
  clicks?: number;
  conversions?: number;
  revenue?: number;
  instagramFollows?: number;
  instagramProfileVisits?: number;
};

/** A seeded change that moves the metrics of matching campaigns. Null matches every platform, account or campaign. */
export type SyntheticChangeEffect = {
  id: string;
  platform: AdPlatformSlug | null;
  accountId: string | null;
  campaignId: string | null;
  date: string;
  durationDays: number;
  multipliers: ChangeEffectMultipliers;
  statusAfter?: 'ACTIVE' | 'PAUSED';
};

function round(value: number, precision = 2): number {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function getDateIndex(value: string): number {
  return Math.floor(Date.parse(`${value}T00:00:00.000Z`) / 86_400_000);
}

function daysBetweenDateKeys(left: string, right: string): number {
  return getDateIndex(left) - getDateIndex(right);
}

function markerAppliesToCampaign(marker: SyntheticChangeEffect, campaign: SyntheticCampaign): boolean {
  return (!marker.platform || marker.platform === campaign.platform)
    && (!marker.accountId || marker.accountId === campaign.accountId)
    && (!marker.campaignId || marker.campaignId === campaign.campaignId);
}

function activeChangeMarkersForCampaign(campaign: SyntheticCampaign, date: string, markers: SyntheticChangeEffect[]): SyntheticChangeEffect[] {
  return markers.filter((marker) => {
    if (!markerAppliesToCampaign(marker, campaign)) {
      return false;
    }

    const daysSinceChange = daysBetweenDateKeys(date, marker.date);
    return daysSinceChange > 0 && daysSinceChange <= marker.durationDays;
  });
}

function multiplyNullable(value: number | null | undefined, multiplier: number | undefined, precision = 2): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  return round(value * (multiplier ?? 1), precision);
}

function applyChangeEffects(row: CampaignReportRow, activeMarkers: SyntheticChangeEffect[]): CampaignReportRow {
  if (activeMarkers.length === 0) {
    return row;
  }

  const multipliers = activeMarkers.reduce<Required<ChangeEffectMultipliers>>((accumulator, marker) => ({
    spend: accumulator.spend * (marker.multipliers.spend ?? 1),
    impressions: accumulator.impressions * (marker.multipliers.impressions ?? 1),
    clicks: accumulator.clicks * (marker.multipliers.clicks ?? 1),
    conversions: accumulator.conversions * (marker.multipliers.conversions ?? 1),
    revenue: accumulator.revenue * (marker.multipliers.revenue ?? 1),
    instagramFollows: accumulator.instagramFollows * (marker.multipliers.instagramFollows ?? 1),
    instagramProfileVisits: accumulator.instagramProfileVisits * (marker.multipliers.instagramProfileVisits ?? 1),
  }), {
    spend: 1,
    impressions: 1,
    clicks: 1,
    conversions: 1,
    revenue: 1,
    instagramFollows: 1,
    instagramProfileVisits: 1,
  });
  const spend = round(row.spend * multipliers.spend);
  const impressions = Math.max(1, Math.round(row.impressions * multipliers.impressions));
  const clicks = Math.max(1, Math.round(row.clicks * multipliers.clicks));
  const conversions = multiplyNullable(row.conversions, multipliers.conversions, 1);
  const instagramFollows = multiplyNullable(row.instagramFollows, multipliers.instagramFollows, 1);
  const instagramProfileVisits = multiplyNullable(row.instagramProfileVisits, multipliers.instagramProfileVisits, 1);
  const revenue = multiplyNullable(row.revenue, multipliers.revenue);

  return {
    ...row,
    status: activeMarkers.at(-1)?.statusAfter || row.status,
    spend,
    impressions,
    clicks,
    ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
    cpc: clicks > 0 ? round(spend / clicks) : 0,
    cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
    conversions,
    cpa: conversions && conversions > 0 ? round(spend / conversions) : null,
    instagramFollows,
    costPerInstagramFollow: instagramFollows && instagramFollows > 0 ? round(spend / instagramFollows) : null,
    instagramProfileVisits,
    costPerInstagramProfileVisit: instagramProfileVisits && instagramProfileVisits > 0 ? round(spend / instagramProfileVisits) : null,
    revenue,
    roas: revenue !== null && spend > 0 ? round(revenue / spend) : null,
    rawPayload: {
      ...(row.rawPayload || {}),
      appliedChangeMarkers: activeMarkers.map((marker) => marker.id),
    },
  };
}

/** A provider reports nothing for a campaign before its start and after its end. */
export function isSyntheticCampaignActive({ startDate, endDate }: Pick<SyntheticCampaign, 'startDate' | 'endDate'>, date: string): boolean {
  return (!startDate || date >= startDate) && (!endDate || date <= endDate);
}

/** One synthetic campaign on one day. The seed and the mock provider both use it, so saved and live figures agree. */
export function buildSyntheticCampaignRow(campaign: SyntheticCampaign, date: string, changeMarkers: SyntheticChangeEffect[] = []): CampaignReportRow {
  const dateIndex = getDateIndex(date);
  const campaignHash = Number.parseInt(createHash('sha1').update(campaign.campaignId).digest('hex').slice(0, 6), 16);
  const seasonality = 1 + Math.sin((dateIndex + campaignHash % 31) / 8) * 0.12 + ((dateIndex + campaignHash) % 7 - 3) * 0.018;
  const statusMultiplier = campaign.status === 'PAUSED' ? 0.18 : 1;
  const spend = round(Math.max(0.5, campaign.spendBase * seasonality * statusMultiplier + (campaignHash % 17) * 0.27));
  const impressions = Math.max(1, Math.round(campaign.impressionBase * (seasonality + 0.04) * statusMultiplier + (campaignHash % 19) * 31));
  const clicks = Math.max(1, Math.round(campaign.clickBase * (seasonality + 0.02) * statusMultiplier + (campaignHash % 13)));
  const conversions = Math.max(0, round(campaign.conversionBase * (seasonality + 0.04) * statusMultiplier + (campaignHash % 4) * 0.35, 1));
  const instagramFollows = campaign.instagramFollowsBase === null
    ? null
    : Math.max(0, round(campaign.instagramFollowsBase * seasonality * statusMultiplier + (campaignHash % 4), 1));
  const instagramProfileVisits = campaign.instagramProfileVisitsBase === null
    ? null
    : Math.max(0, round(campaign.instagramProfileVisitsBase * seasonality * statusMultiplier + (campaignHash % 9), 1));
  const revenue = round(conversions * campaign.revenueMultiplier * (0.9 + (campaignHash % 5) * 0.04));

  return applyChangeEffects({
    platform: campaign.platform,
    accountId: campaign.accountId,
    accountName: campaign.accountName,
    campaignId: campaign.campaignId,
    campaignName: campaign.campaignName,
    status: campaign.status,
    ...(campaign.startDate ? { startDate: campaign.startDate } : {}),
    ...(campaign.endDate ? { endDate: campaign.endDate } : {}),
    ...(campaign.objective ? { objective: campaign.objective } : {}),
    ...(campaign.dailyBudgetMinor ? { dailyBudgetMinor: campaign.dailyBudgetMinor } : {}),
    spend,
    impressions,
    clicks,
    ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
    cpc: clicks > 0 ? round(spend / clicks) : 0,
    cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
    conversions,
    cpa: conversions > 0 ? round(spend / conversions) : null,
    instagramFollows,
    costPerInstagramFollow: instagramFollows && instagramFollows > 0 ? round(spend / instagramFollows) : null,
    instagramProfileVisits,
    costPerInstagramProfileVisit: instagramProfileVisits && instagramProfileVisits > 0 ? round(spend / instagramProfileVisits) : null,
    revenue,
    roas: spend > 0 ? round(revenue / spend) : null,
    deltas: {},
    rawPayload: { source: 'mock_seed', date },
  }, activeChangeMarkersForCampaign(campaign, date, changeMarkers));
}

function sumNullable(values: Array<number | null | undefined>, precision = 2) {
  const known = values.filter((value): value is number => typeof value === 'number');
  return known.length > 0 ? round(known.reduce((sum, value) => sum + value, 0), precision) : null;
}

/** The same campaign summed over several days, as a provider reports a date range. */
export function sumSyntheticCampaignDays(days: CampaignReportRow[]): CampaignReportRow {
  const last = days[days.length - 1]!;
  const spend = round(days.reduce((sum, row) => sum + row.spend, 0));
  const impressions = days.reduce((sum, row) => sum + row.impressions, 0);
  const clicks = days.reduce((sum, row) => sum + row.clicks, 0);
  const conversions = sumNullable(days.map((row) => row.conversions), 1);
  const revenue = sumNullable(days.map((row) => row.revenue));
  const instagramFollows = sumNullable(days.map((row) => row.instagramFollows), 1);
  const instagramProfileVisits = sumNullable(days.map((row) => row.instagramProfileVisits), 1);
  return {
    ...last,
    spend,
    impressions,
    clicks,
    ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
    cpc: clicks > 0 ? round(spend / clicks) : 0,
    cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
    conversions,
    cpa: conversions ? round(spend / conversions) : null,
    instagramFollows,
    costPerInstagramFollow: instagramFollows ? round(spend / instagramFollows) : null,
    instagramProfileVisits,
    costPerInstagramProfileVisit: instagramProfileVisits ? round(spend / instagramProfileVisits) : null,
    revenue,
    roas: revenue !== null && spend > 0 ? round(revenue / spend) : null,
  };
}

// How active an audience typically is in each hour of a day, from midnight on.
const syntheticHourWeights = [2, 1, 1, 1, 1, 2, 3, 5, 6, 6, 6, 6, 7, 6, 5, 5, 5, 6, 8, 9, 9, 7, 5, 3];

/** Spreads a synthetic day over its hours. The hours add up to the day exactly, so hourly and daily figures agree. */
export function splitSyntheticCampaignDay(day: CampaignReportRow): Array<{ hour: number; row: CampaignReportRow }> {
  const totalWeight = syntheticHourWeights.reduce((sum, weight) => sum + weight, 0);
  let weightBefore = 0;

  return syntheticHourWeights.map((weight, hour) => {
    const start = weightBefore / totalWeight;
    weightBefore += weight;
    const end = weightBefore / totalWeight;
    const share = (value: number, digits: number) => round(round(value * end, digits) - round(value * start, digits), digits);
    const shareOrNull = (value: number | null | undefined, digits: number) => (value === null || value === undefined ? null : share(value, digits));

    return {
      hour,
      // Summing a single part recalculates its ratios.
      row: sumSyntheticCampaignDays([{
        ...day,
        spend: share(day.spend, 2),
        impressions: share(day.impressions, 0),
        clicks: share(day.clicks, 0),
        conversions: shareOrNull(day.conversions, 1),
        revenue: shareOrNull(day.revenue, 2),
        instagramFollows: shareOrNull(day.instagramFollows, 1),
        instagramProfileVisits: shareOrNull(day.instagramProfileVisits, 1),
      }]),
    };
  });
}
