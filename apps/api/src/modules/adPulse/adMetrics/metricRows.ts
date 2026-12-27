import { readPartialMetrics } from '../reportMetricPolicy';
import { normalizePlatformAccountId } from './accountIds';
import { buildAccountScopeKey } from './scopeKeys';
import { fallbackCampaignMetricEntityType } from './metricRowSemantics';
import { platformDbToSlug, platformSlugToDb, type CampaignReportRow, type PerformanceMetricRow } from '../types';

export { fallbackCampaignMetricEntityType } from './metricRowSemantics';
export { degradedCampaignMetricEntityType } from './metricRowSemantics';

function buildCampaignPerformanceRow(
  row: CampaignReportRow,
  entityType: PerformanceMetricRow['entityType'] = 'campaign',
): PerformanceMetricRow {
  return {
    platform: row.platform,
    accountId: normalizePlatformAccountId(row.platform, row.accountId),
    accountName: row.accountName,
    entityLevel: 'campaign',
    entityId: row.campaignId,
    entityName: row.campaignName,
    entityType,
    adSetId: null,
    adSetName: null,
    campaignId: row.campaignId,
    campaignName: row.campaignName,
    status: row.status,
    objective: row.objective ?? null,
    optimizationGoal: row.optimizationGoal ?? null,
    bidStrategy: row.bidStrategy ?? null,
    dailyBudgetMinor: row.dailyBudgetMinor ?? null,
    lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? null,
    startDate: row.startDate ?? null,
    endDate: row.endDate ?? null,
    spend: row.spend,
    impressions: row.impressions,
    clicks: row.clicks,
    ...(row.partialMetrics?.length ? { partialMetrics: row.partialMetrics } : {}),
    ctr: row.ctr,
    cpc: row.cpc,
    cpm: row.cpm,
    conversions: row.conversions,
    cpa: row.cpa,
    instagramFollows: row.instagramFollows,
    costPerInstagramFollow: row.costPerInstagramFollow,
    instagramProfileVisits: row.instagramProfileVisits ?? null,
    costPerInstagramProfileVisit: row.costPerInstagramProfileVisit ?? null,
    revenue: row.revenue,
    roas: row.roas,
  };
}

export function buildStoredAccountKey(row: { platform: string; accountId: string }): string {
  return buildAccountScopeKey(row);
}

export function legacyCampaignRowsToPerformanceRows(rows: CampaignReportRow[]): PerformanceMetricRow[] {
  return rows.map((row) => buildCampaignPerformanceRow(row));
}

export function legacyCampaignRowsToFallbackPerformanceRows(rows: CampaignReportRow[]): PerformanceMetricRow[] {
  return rows.map((row) => buildCampaignPerformanceRow(row, fallbackCampaignMetricEntityType));
}

function toStorageDate(value: string | null | undefined, endOfDay = false): Date | null {
  if (!value) {
    return null;
  }

  return new Date(`${value}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`);
}

function fromStorageDate(value: Date | string | null | undefined): string | null {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value ?? null;
}

export function mapPerformanceMetricRowToStorage(row: PerformanceMetricRow) {
  return {
    platform: platformSlugToDb[row.platform],
    accountId: normalizePlatformAccountId(row.platform, row.accountId),
    accountName: row.accountName,
    entityLevel: row.entityLevel === 'subcampaign' ? ('SUBCAMPAIGN' as const) : ('CAMPAIGN' as const),
    entityId: row.entityId,
    entityName: row.entityName,
    entityType: row.entityType || null,
    adSetId: row.adSetId || null,
    adSetName: row.adSetName || null,
    campaignId: row.campaignId,
    campaignName: row.campaignName,
    status: row.status,
    objective: row.objective ?? null,
    optimizationGoal: row.optimizationGoal ?? null,
    bidStrategy: row.bidStrategy ?? null,
    dailyBudgetMinor: row.dailyBudgetMinor ?? null,
    lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? null,
    startDate: toStorageDate(row.startDate),
    endDate: toStorageDate(row.endDate, true),
    spend: row.spend,
    impressions: row.impressions,
    clicks: row.clicks,
    partialMetrics: row.partialMetrics ?? [],
    ctr: row.ctr,
    cpc: row.cpc,
    cpm: row.cpm,
    conversions: row.conversions,
    cpa: row.cpa,
    instagramFollows: row.instagramFollows,
    costPerInstagramFollow: row.costPerInstagramFollow,
    instagramProfileVisits: row.instagramProfileVisits ?? null,
    costPerInstagramProfileVisit: row.costPerInstagramProfileVisit ?? null,
    revenue: row.revenue,
    roas: row.roas,
  };
}

export function storedMetricRowsToPerformanceRows(
  rows: Array<{
    platform: keyof typeof platformDbToSlug;
    accountId: string;
    accountName: string;
    entityLevel: 'CAMPAIGN' | 'SUBCAMPAIGN';
    entityId: string;
    entityName: string;
    entityType: string | null;
    adSetId: string | null;
    adSetName: string | null;
    campaignId: string;
    campaignName: string;
    status: string;
    objective?: string | null;
    optimizationGoal?: string | null;
    bidStrategy?: string | null;
    dailyBudgetMinor?: number | null;
    lifetimeBudgetMinor?: number | null;
    startDate?: Date | string | null;
    endDate?: Date | string | null;
    spend: number;
    impressions: number;
    clicks: number;
    partialMetrics?: string[];
    ctr: number | null;
    cpc: number | null;
    cpm: number | null;
    conversions: number | null;
    cpa: number | null;
    instagramFollows: number | null;
    costPerInstagramFollow: number | null;
    instagramProfileVisits: number | null;
    costPerInstagramProfileVisit: number | null;
    revenue: number | null;
    roas: number | null;
  }>,
): PerformanceMetricRow[] {
  return rows.map((row) => ({
    platform: platformDbToSlug[row.platform],
    accountId: normalizePlatformAccountId(row.platform, row.accountId),
    accountName: row.accountName,
    entityLevel: row.entityLevel === 'SUBCAMPAIGN' ? 'subcampaign' : 'campaign',
    entityId: row.entityId,
    entityName: row.entityName,
    entityType: row.entityType,
    adSetId: row.adSetId,
    adSetName: row.adSetName,
    campaignId: row.campaignId,
    campaignName: row.campaignName,
    status: row.status,
    objective: row.objective ?? null,
    optimizationGoal: row.optimizationGoal ?? null,
    bidStrategy: row.bidStrategy ?? null,
    dailyBudgetMinor: row.dailyBudgetMinor ?? null,
    lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? null,
    startDate: fromStorageDate(row.startDate),
    endDate: fromStorageDate(row.endDate),
    spend: row.spend,
    impressions: row.impressions,
    clicks: row.clicks,
    ...(row.partialMetrics?.length ? { partialMetrics: readPartialMetrics(row.partialMetrics) } : {}),
    ctr: row.ctr,
    cpc: row.cpc,
    cpm: row.cpm,
    conversions: row.conversions,
    cpa: row.cpa,
    instagramFollows: row.instagramFollows,
    costPerInstagramFollow: row.costPerInstagramFollow,
    instagramProfileVisits: row.instagramProfileVisits,
    costPerInstagramProfileVisit: row.costPerInstagramProfileVisit,
    revenue: row.revenue,
    roas: row.roas,
  }));
}

type StoredMetricRow = Parameters<typeof storedMetricRowsToPerformanceRows>[0][number];
type StoredCampaignRow = Omit<StoredMetricRow, 'entityLevel' | 'entityId' | 'entityName' | 'entityType' | 'adSetId' | 'adSetName'>;

export function storedCampaignRowsToPerformanceRows(rows: StoredCampaignRow[], entityType: string): PerformanceMetricRow[] {
  return storedMetricRowsToPerformanceRows(rows.map((row) => ({
    ...row, entityLevel: 'CAMPAIGN', entityId: row.campaignId, entityName: row.campaignName, entityType, adSetId: null, adSetName: null,
  })));
}
