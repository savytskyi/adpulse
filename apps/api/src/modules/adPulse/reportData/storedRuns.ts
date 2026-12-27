import type { SavedPaymentReport } from '../payments/paymentTypes';
import { readPartialMetrics } from '../reportMetricPolicy';
import { isSettledSnapshot, type RefreshableSnapshot } from '../reportContract/snapshotRefreshPolicy';
import { parseStoredDeliveryDecisionPayload, type StoredDeliveryDecisionPayload } from './deliveryDecision';
import { isSupportedCurrency, normalizeCurrency } from '../money/reportCurrency';
import type { ReportDataCompleteness, ReportRunKind } from '../../../generated/prisma/client';
import { completenessFromDb, reportRunKindDbToSlug } from './reportRunKinds';
import {
  AttributedRevenueReconciliation,
  CampaignReportRow,
  ConversionBreakdownSummary,
  DateRange,
  ReportSummary,
  ReportDataWarning,
  ReportBriefMetadata,
  ReportingProvenance,
  platformDbToSlug,
} from '../types';
import {
  CANONICAL_ATTRIBUTION_MODEL,
  SUPPORTED_ATTRIBUTION_MODELS,
  type AttributionModel,
} from '../attribution/attributionModels';

export type StoredReportSummaryPayload = ReportSummary & {
  timezone?: string;
  currency?: string | null;
  conversionBreakdown?: ConversionBreakdownSummary | null;
  deliveryDecision?: StoredDeliveryDecisionPayload | null;
  provenance?: ReportingProvenance;
  brief?: ReportBriefMetadata;
  warnings?: ReportDataWarning[];
  attributionModel?: AttributionModel | null;
  attribution?: AttributedRevenueReconciliation;
  cash?: SavedPaymentReport;
};

export function buildStoredReportSummaryPayload(input: {
  summary: ReportSummary;
  timezone?: string;
  currency?: string | null;
  conversionBreakdown?: ConversionBreakdownSummary | null;
  deliveryDecision?: StoredDeliveryDecisionPayload | null;
  provenance?: ReportingProvenance;
  brief?: ReportBriefMetadata;
  warnings?: ReportDataWarning[];
  attributionModel?: AttributionModel | null;
  attribution?: AttributedRevenueReconciliation;
  cash?: SavedPaymentReport;
}): StoredReportSummaryPayload {
  return {
    ...input.summary,
    ...(input.provenance ? { provenance: input.provenance } : {}),
    ...(input.cash ? { cash: input.cash } : {}),
    ...(input.attribution ? { attribution: input.attribution } : {}),
    ...(input.brief ? { brief: input.brief } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    currency: input.currency ?? null,
    conversionBreakdown: input.conversionBreakdown || null,
    deliveryDecision: input.deliveryDecision || null,
    ...(input.attributionModel && input.attributionModel !== CANONICAL_ATTRIBUTION_MODEL ? { attributionModel: input.attributionModel } : {}),
    ...(input.warnings && input.warnings.length > 0 ? { warnings: input.warnings } : {}),
  };
}

function normalizeStoredAttributionModel(value: unknown): AttributionModel | null {
  return typeof value === 'string' && (SUPPORTED_ATTRIBUTION_MODELS as readonly string[]).includes(value)
    ? value as AttributionModel
    : null;
}

/** Runs saved before the version was recorded were made with v1. */
export function readStoredAttribution(summary: unknown): { model: AttributionModel; version: string } {
  const { attribution, attributionModel } = extractStoredReportSummary(summary);
  return {
    model: normalizeStoredAttributionModel(attribution?.attributionModel) || attributionModel || CANONICAL_ATTRIBUTION_MODEL,
    version: attribution?.attributionModelVersion || 'v1',
  };
}

function readStoredCurrency(value: unknown) {
  const currency = typeof value === 'string' ? normalizeCurrency(value) : null;
  return currency && isSupportedCurrency(currency) ? currency : null;
}

export function extractStoredReportSummary(summary: unknown) {
  const summaryRecord = (summary || {}) as StoredReportSummaryPayload;
  const {
    attributionModel,
    attribution,
    cash,
    provenance,
    brief,
    timezone,
    currency,
    conversionBreakdown,
    deliveryDecision,
    warnings,
    ...summaryMetrics
  } = summaryRecord;

  return {
    provenance,
    brief,
    timezone: typeof timezone === 'string' ? timezone : null,
    currency: readStoredCurrency(currency) ?? readStoredCurrency(provenance?.currency),
    summary: summaryMetrics as ReportSummary,
    conversionBreakdown: conversionBreakdown || undefined,
    deliveryDecision: parseStoredDeliveryDecisionPayload(deliveryDecision),
    warnings: Array.isArray(warnings) ? warnings as ReportDataWarning[] : [],
    attributionModel: normalizeStoredAttributionModel(attributionModel),
    attribution,
    cash,
  };
}

export function buildStoredRunRange(reportRun: { periodStart: Date; periodEnd: Date }): DateRange {
  return {
    start: reportRun.periodStart.toISOString().slice(0, 10),
    end: reportRun.periodEnd.toISOString().slice(0, 10),
  };
}

export function formatStoredPeriodLabel(periodStart: Date, periodEnd: Date): string {
  const formatter = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeZone: 'UTC' });
  const start = formatter.format(periodStart);
  const end = formatter.format(periodEnd);

  if (start === end) {
    return start;
  }

  return `${start} to ${end}`;
}

export function mapStoredRows(rows: Array<{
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
}>): CampaignReportRow[] {
  return rows.map((row) => ({
    platform: platformDbToSlug[row.platform],
    accountId: row.accountId,
    accountName: row.accountName,
    campaignId: row.campaignId,
    campaignName: row.campaignName,
    status: row.status,
    objective: row.objective ?? null,
    optimizationGoal: row.optimizationGoal ?? null,
    bidStrategy: row.bidStrategy ?? null,
    dailyBudgetMinor: row.dailyBudgetMinor ?? null,
    lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? null,
    startDate: row.startDate instanceof Date ? row.startDate.toISOString().slice(0, 10) : row.startDate ?? null,
    endDate: row.endDate instanceof Date ? row.endDate.toISOString().slice(0, 10) : row.endDate ?? null,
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
    instagramProfileVisits: row.instagramProfileVisits ?? null,
    costPerInstagramProfileVisit: row.costPerInstagramProfileVisit ?? null,
    revenue: row.revenue,
    roas: row.roas,
    ...(row.providerConversionValue === null || row.providerConversionValue === undefined ? {} : { providerConversionValue: row.providerConversionValue }),
    deltas: row.deltas as CampaignReportRow['deltas'],
  }));
}

/**
 * A daily snapshot can be confirmed again later without a new run, so its finality comes from the last check.
 * Every other run keeps what was true when it was made.
 */
export function resolveStoredProvenance(
  run: Partial<Pick<RefreshableSnapshot, 'sourceCheckedAt' | 'usesProvisionalRates'>> & { kind?: ReportRunKind | null; periodStart: Date; createdAt: Date },
  provenance: ReportingProvenance | undefined,
) {
  if (!provenance || run.kind !== 'DAILY_SNAPSHOT' || provenance.completeness !== 'complete' || !run.sourceCheckedAt) return provenance;
  const settled = isSettledSnapshot({
    periodStart: run.periodStart, createdAt: run.createdAt, sourceCheckedAt: run.sourceCheckedAt, usesProvisionalRates: run.usesProvisionalRates ?? null,
  }, provenance.timezone);
  return { ...provenance, finality: settled ? 'settled' as const : 'open' as const, sourceCheckedAt: run.sourceCheckedAt.toISOString() };
}

/** Why the run exists, whether it was generated and delivered, and how much data it holds. These are three separate facts. */
export function readStoredRunState(
  run: { status?: string | null; kind?: ReportRunKind | null; dataCompleteness?: ReportDataCompleteness | null },
  provenance: ReportingProvenance | undefined,
) {
  return {
    kind: run.kind ? reportRunKindDbToSlug[run.kind] : null,
    status: run.status === 'FAILED' ? 'failed' as const : run.status === 'PARTIAL' ? 'partial' as const : 'success' as const,
    dataCompleteness: run.dataCompleteness ? completenessFromDb(run.dataCompleteness) : provenance?.completeness ?? 'unknown' as const,
  };
}
