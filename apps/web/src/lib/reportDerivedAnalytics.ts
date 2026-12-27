import { hasActivityInRange } from './reportActivity';
import {
  aggregateTrendRows,
  buildMetricDeltas,
  summarizeReportMetricSummaries,
} from './reportsDashboard';
import type {
  CampaignRow,
  ReportDistributionItem,
  ReportDistributionResponse,
  ReportSummaryResponse,
  ReportingProvenance,
  ReportTrendResponse,
} from './types';

function getActiveTrendRows(points: ReportTrendResponse['points']) {
  return aggregateTrendRows(points).filter(hasActivityInRange);
}

function buildCampaignValueItems(
  rows: CampaignRow[],
  valueSelector: (row: CampaignRow) => number | null | undefined,
): ReportDistributionItem[] {
  return rows
    .map((row) => ({
      platform: row.platform,
      accountId: row.accountId,
      accountName: row.accountName,
      campaignId: row.campaignId,
      campaignName: row.campaignName,
      value: valueSelector(row) ?? 0,
    }))
    .filter((row) => row.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, 10);
}

export function isUnavailableResult(result: { provenance?: ReportingProvenance } | null | undefined) {
  return result?.provenance?.completeness === 'unavailable';
}

export function buildReportSummaryResponseFromTrend(trend: ReportTrendResponse): ReportSummaryResponse {
  const deriveSummary = (points: ReportTrendResponse['points']) => summarizeReportMetricSummaries(points.map((point) => point.summary));
  // No account returned data, so the totals are unknown and not zero.
  const summary = isUnavailableResult(trend) ? null : trend.summary ?? deriveSummary(trend.points);
  const comparisonSummary = trend.comparison ? trend.comparison.summary ?? deriveSummary(trend.comparison.points) : null;

  return {
    startDate: trend.startDate,
    endDate: trend.endDate,
    currency: trend.currency,
    provenance: trend.provenance,
    attribution: trend.attribution,
    summary,
    warnings: trend.warnings,
    comparison: trend.comparison && comparisonSummary
      ? {
          startDate: trend.comparison.startDate,
          endDate: trend.comparison.endDate,
          summary: comparisonSummary,
          deltas: trend.comparison.deltas ?? buildMetricDeltas(
          deriveSummary(trend.points), deriveSummary(trend.comparison.points),
        ),
        }
      : null,
  };
}

export function buildReportDistributionResponseFromTrend(trend: ReportTrendResponse): ReportDistributionResponse {
  if (trend.distribution) {
    return {
      startDate: trend.startDate,
      endDate: trend.endDate,
      currency: trend.currency,
      provenance: trend.provenance,
      warnings: trend.warnings,
      ...trend.distribution,
    };
  }
  const rows = getActiveTrendRows(trend.points);
  const spendByPlatform = Array.from(rows.reduce((map, row) => {
    map.set(row.platform, (map.get(row.platform) ?? 0) + row.spend);
    return map;
  }, new Map<CampaignRow['platform'], number>()).entries())
    .map(([platform, value]) => ({ platform, value }))
    .sort((left, right) => right.value - left.value);

  return {
    startDate: trend.startDate,
    endDate: trend.endDate,
    currency: trend.currency,
    provenance: trend.provenance,
    spendByPlatform,
    spendByCampaign: buildCampaignValueItems(rows, (row) => row.spend),
    revenueByCampaign: buildCampaignValueItems(rows, (row) => row.revenue),
    conversionsByCampaign: buildCampaignValueItems(rows, (row) => row.conversions),
    instagramFollowsByCampaign: buildCampaignValueItems(rows, (row) => row.instagramFollows),
    instagramProfileVisitsByCampaign: buildCampaignValueItems(rows, (row) => row.instagramProfileVisits),
    warnings: trend.warnings,
  };
}
