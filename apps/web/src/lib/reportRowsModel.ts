import { percentChange } from './percentChange';
import { filterRowsByReportFilters } from './reportPageFilters';
import { filterRowsByCampaignSelectionIds } from './reportFocus';
import {
  aggregateTrendRows,
  getCampaignSelectionId,
  summarizeCampaignRows,
} from './reportsDashboard';
import type { CampaignRow, ReportTrendPoint, ReportTrendResponse } from './types';
import type { CampaignStatusFilter } from './reportTable';

function shouldPreserveTrendPointSummary(input: {
  hasScopedCampaignFocus: boolean;
  selectedAccountId: string | string[];
  selectedPlatform: string;
  selectedStatus: CampaignStatusFilter;
}) {
  return !input.hasScopedCampaignFocus
    && (Array.isArray(input.selectedAccountId) ? input.selectedAccountId.length === 0 : input.selectedAccountId === 'all')
    && input.selectedPlatform === 'all'
    && input.selectedStatus === 'all';
}

export function filterReportTrendPoints({
  hasScopedCampaignFocus,
  points,
  reportFocusSelectionIds,
  selectedAccountId,
  selectedPlatform,
  selectedStatus,
}: {
  hasScopedCampaignFocus: boolean;
  points: ReportTrendPoint[];
  reportFocusSelectionIds: string[];
  selectedAccountId: string | string[];
  selectedPlatform: string;
  selectedStatus: CampaignStatusFilter;
}) {
  const preservePointSummary = shouldPreserveTrendPointSummary({
    hasScopedCampaignFocus,
    selectedAccountId,
    selectedPlatform,
    selectedStatus,
  });

  return points.map((point) => {
    const visibleRows = filterRowsByReportFilters(point.rows, selectedPlatform, selectedAccountId, selectedStatus);
    const rows = hasScopedCampaignFocus
      ? filterRowsByCampaignSelectionIds(visibleRows, reportFocusSelectionIds)
      : visibleRows;
    if (preservePointSummary) {
      return { ...point, rows };
    }

    const summary = summarizeCampaignRows(rows);
    // An empty selection has zero credited revenue if the source is available.
    // Incomplete credits on excluded rows belong to those rows, like their spend.
    const hasRevenueSource = point.summary.revenue !== null || point.summary.partialMetrics?.includes('revenue');
    return {
      ...point,
      rows,
      summary: rows.length === 0 && hasRevenueSource ? { ...summary, revenue: 0 } : summary,
      unassignedRevenue: null,
    };
  });
}

export function buildCampaignActiveDays(filteredCurrentTrendPoints: Array<{ rows: CampaignRow[] }>) {
  const next = new Map<string, number>();

  filteredCurrentTrendPoints.forEach((point) => {
    const seenForDay = new Set<string>();

    point.rows.forEach((row) => {
      if (row.spend <= 0 && row.clicks <= 0 && row.impressions <= 0) {
        return;
      }

      const selectionId = getCampaignSelectionId(row);
      if (seenForDay.has(selectionId)) {
        return;
      }

      seenForDay.add(selectionId);
      next.set(selectionId, (next.get(selectionId) || 0) + 1);
    });
  });

  return next;
}

export function getCampaignRowsFromTrend(trend: ReportTrendResponse | null) {
  if (!trend) {
    return [];
  }

  const rows = aggregateTrendRows(trend.points);
  if (!trend.comparison) {
    return rows;
  }

  const comparisonRowsById = new Map(
    aggregateTrendRows(trend.comparison.points).map((row) => [getCampaignSelectionId(row), row]),
  );

  return rows.map((row) => ({
    ...row,
    deltas: buildTrendComparisonDeltas(row, comparisonRowsById.get(getCampaignSelectionId(row))),
  }));
}

function buildTrendComparisonDeltas(current: CampaignRow, previous: CampaignRow | undefined): CampaignRow['deltas'] {
  return {
    spend: percentChange(current.spend, previous?.spend),
    revenue: percentChange(current.revenue, previous?.revenue),
    ctr: percentChange(current.ctr, previous?.ctr),
    cpc: percentChange(current.cpc, previous?.cpc),
    cpm: percentChange(current.cpm, previous?.cpm),
    cpa: percentChange(current.cpa, previous?.cpa),
    roas: percentChange(current.roas, previous?.roas),
    impressions: percentChange(current.impressions, previous?.impressions),
    clicks: percentChange(current.clicks, previous?.clicks),
    conversions: percentChange(current.conversions, previous?.conversions),
    instagramFollows: percentChange(current.instagramFollows, previous?.instagramFollows),
    costPerInstagramFollow: percentChange(current.costPerInstagramFollow, previous?.costPerInstagramFollow),
    instagramProfileVisits: percentChange(current.instagramProfileVisits, previous?.instagramProfileVisits),
    costPerInstagramProfileVisit: percentChange(current.costPerInstagramProfileVisit, previous?.costPerInstagramProfileVisit),
  };
}
