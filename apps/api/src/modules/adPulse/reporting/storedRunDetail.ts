import type { ReportDataCompleteness, ReportRunKind } from '../../../generated/prisma/client';
import { identifyIssues } from '../reportData/reportSummaries';
import { extractStoredReportSummary, mapStoredRows, readStoredRunState, resolveStoredProvenance } from '../reportData/storedRuns';
import { resolveStoredRunPreviewMessage } from '../reportMessages/storedRunMessages';
import type { platformDbToSlug, StoredReportRunDetail } from '../types';

/** The saved run as the web app shows it: figures, provenance and the message that was or would be sent. */
export function mapStoredRun(reportRun: {
  id: string;
  status?: string | null;
  kind?: ReportRunKind | null;
  dataCompleteness?: ReportDataCompleteness | null;
  sourceCheckedAt?: Date | null;
  usesProvisionalRates?: boolean | null;
  createdAt: Date;
  summary: unknown;
  message: string | null;
  periodStart: Date;
  periodEnd: Date;
  comparisonStart: Date | null;
  comparisonEnd: Date | null;
  campaignRows: Array<{
    platform: keyof typeof platformDbToSlug;
    accountId: string;
    accountName: string;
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
    instagramProfileVisits?: number | null;
    costPerInstagramProfileVisit?: number | null;
    revenue: number | null;
    roas: number | null;
    providerConversionValue?: number | null;
    deltas: unknown;
  }>;
}): StoredReportRunDetail {
  const rows = mapStoredRows(reportRun.campaignRows).sort((left, right) => right.spend - left.spend);
  const storedSummary = extractStoredReportSummary(reportRun.summary);
  const currency = storedSummary.currency;
  const primaryMetric = storedSummary.conversionBreakdown?.audienceGrowthMetric?.family === 'followers' && rows.some((row) => row.instagramFollows !== null)
    ? 'instagramFollows'
    : 'conversions';
  const issues = currency ? identifyIssues(
    rows,
    currency,
    storedSummary.conversionBreakdown?.audienceGrowthMetric?.resultPlural || 'conversions',
    primaryMetric,
  ) : [];

  return {
    id: reportRun.id,
    ...readStoredRunState(reportRun, storedSummary.provenance),
    ...(storedSummary.provenance ? { provenance: resolveStoredProvenance(reportRun, storedSummary.provenance) } : {}),
    ...(storedSummary.cash ? { cash: storedSummary.cash } : {}),
    ...(storedSummary.attribution ? { attribution: storedSummary.attribution } : {}),
    ...(storedSummary.brief ? { brief: storedSummary.brief } : {}),
    createdAt: reportRun.createdAt.toISOString(),
    currency,
    summary: storedSummary.summary,
    conversionBreakdown: storedSummary.conversionBreakdown,
    message: resolveStoredRunPreviewMessage(reportRun, storedSummary),
    rows,
    issues,
    ...(storedSummary.warnings.length > 0 ? { warnings: storedSummary.warnings } : {}),
    topCampaigns: rows.slice(0, 5),
    periodStart: reportRun.periodStart.toISOString(),
    periodEnd: reportRun.periodEnd.toISOString(),
    comparisonStart: reportRun.comparisonStart?.toISOString() || null,
    comparisonEnd: reportRun.comparisonEnd?.toISOString() || null,
  };
}
