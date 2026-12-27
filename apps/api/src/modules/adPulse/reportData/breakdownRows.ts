import { ReportBreakdownFilters } from '../reportContract/reportRequestFilters';
import { aggregatePerformanceMetricRows } from '../adMetrics/reportRowCurrency';
import { PerformanceMetricRow, ReportBreakdownRow } from '../types';

export function resolveBreakdownEntityLevel(row: PerformanceMetricRow): ReportBreakdownRow['entityLevel'] {
  if (row.entityLevel !== 'subcampaign') {
    return 'campaign';
  }

  return row.entityType === 'meta_ad' ? 'ad' : 'adset';
}

export function resolveBreakdownEntityLabel(row: PerformanceMetricRow): string {
  if (row.entityLevel === 'campaign') {
    return 'campaign';
  }

  if (row.entityType === 'meta_ad') {
    return 'ad';
  }

  if (row.platform === 'google') {
    return 'ad group';
  }

  if (row.platform === 'tiktok') {
    return 'ad group';
  }

  if (row.platform === 'reddit') {
    return 'ad group';
  }

  if (row.platform === 'linkedin') {
    return 'creative';
  }

  return 'ad set';
}

export function mapPerformanceRowToBreakdownRow(row: PerformanceMetricRow): ReportBreakdownRow {
  return {
    platform: row.platform,
    accountId: row.accountId,
    accountName: row.accountName,
    entityLevel: resolveBreakdownEntityLevel(row),
    entityLabel: resolveBreakdownEntityLabel(row),
    entityId: row.entityId,
    entityName: row.entityName,
    adSetId: row.adSetId || null,
    adSetName: row.adSetName || null,
    campaignId: row.campaignId,
    campaignName: row.campaignName,
    status: row.status,
    spend: row.spend,
    impressions: row.impressions,
    clicks: row.clicks,
    ctr: row.ctr,
    cpc: row.cpc,
    cpm: row.cpm,
    conversions: row.conversions,
    cpa: row.cpa,
    instagramFollows: row.instagramFollows,
    costPerInstagramFollow: row.costPerInstagramFollow,
    instagramProfileVisits: row.instagramProfileVisits ?? null,
    costPerInstagramProfileVisit: row.costPerInstagramProfileVisit ?? null,
    ...(row.partialMetrics?.length ? { partialMetrics: row.partialMetrics } : {}),
    revenue: row.revenue,
    roas: row.roas,
  };
}

export function aggregateRowsForRequestedBreakdownLevel(
  rows: PerformanceMetricRow[],
  entityLevel?: ReportBreakdownFilters['entityLevel'],
): PerformanceMetricRow[] {
  if (entityLevel !== 'adset') {
    return rows;
  }

  const normalizedRows = rows.map((row) => {
    if (row.entityLevel !== 'subcampaign' || row.entityType !== 'meta_ad' || !row.adSetId) {
      return row;
    }

    return {
      ...row,
      entityId: row.adSetId,
      entityName: row.adSetName || 'Untitled ad set',
      entityType: 'meta_ad_set',
    } satisfies PerformanceMetricRow;
  });

  return aggregatePerformanceMetricRows(normalizedRows);
}
