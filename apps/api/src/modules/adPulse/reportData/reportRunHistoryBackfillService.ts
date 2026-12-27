import { Prisma, type AdPlatform } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { isLegacySyntheticReportRun } from '../syntheticData/legacySyntheticData';
import { platformDbToSlug, type ConversionBreakdownRow } from '../types';
import { buildAccountScopeKey } from '../adMetrics/scopeKeys';
import { isUsableHistoryRun } from './reportRunEligibility';
import { extractStoredReportSummary } from './storedRuns';
import { hasPartialDataWarning } from '../reportContract/reportProvenance';
import {
  DailyHistoryService,
  HISTORY_ACCOUNT_TOTAL_ENTITY_ID,
  HISTORY_DEFAULT_ATTRIBUTION_WINDOW,
  normalizeDailyHistoryDate,
  type DailyAdConversionMetricInput,
  type DailyAdMetricInput,
} from '../history/dailyHistoryService';
import { normalizePlatformAccountId } from '../adMetrics/accountIds';

type BackfillOptions = {
  userId?: string;
  workspaceId?: string;
  runId?: string;
  limit?: number;
};

function isSingleDayRun(reportRun: { periodStart: Date; periodEnd: Date }) {
  return reportRun.periodStart.toISOString().slice(0, 10) === reportRun.periodEnd.toISOString().slice(0, 10);
}

function normalizeLimit(limit: number | undefined) {
  return Number.isInteger(limit) && limit && limit > 0 ? limit : 500;
}

function buildStoredAccountKey(platform: AdPlatform, accountId: string) {
  return buildAccountScopeKey({ platform: platformDbToSlug[platform], accountId: normalizePlatformAccountId(platform, accountId) });
}

function mapMetricEntityType(row: { entityLevel: string; entityType: string | null }): DailyAdMetricInput['entityType'] {
  const entityType = row.entityType?.trim().toLowerCase();
  if (entityType === 'adset' || entityType === 'ad_set') return 'adset';
  if (entityType === 'ad_group' || entityType === 'adgroup') return 'ad_group';
  if (entityType === 'ad' || entityType === 'keyword' || entityType === 'creative') return entityType;
  return row.entityLevel === 'SUBCAMPAIGN' ? 'adset' : 'campaign';
}

function normalizeFiniteNumber(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function resolveBudget(row: { dailyBudgetMinor?: number | null; lifetimeBudgetMinor?: number | null }) {
  const dailyBudgetMinor = normalizeFiniteNumber(row.dailyBudgetMinor);
  if (dailyBudgetMinor !== null) {
    return { budgetAmount: dailyBudgetMinor / 100, budgetType: 'DAILY' };
  }

  const lifetimeBudgetMinor = normalizeFiniteNumber(row.lifetimeBudgetMinor);
  if (lifetimeBudgetMinor !== null) {
    return { budgetAmount: lifetimeBudgetMinor / 100, budgetType: 'LIFETIME' };
  }

  return { budgetAmount: null, budgetType: null };
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readAttributionWindow(metadata: Record<string, unknown> | null | undefined) {
  const value = metadata?.attributionWindow
    || metadata?.attribution_window
    || metadata?.actionAttributionWindow
    || metadata?.action_attribution_window;
  return typeof value === 'string' && value.trim() ? value.trim() : HISTORY_DEFAULT_ATTRIBUTION_WINDOW;
}

function mapConversionEntityType(row: ConversionBreakdownRow): DailyAdConversionMetricInput['entityType'] {
  if (row.entityLevel === 'adset') return 'adset';
  if (row.entityLevel === 'ad') return 'ad';
  return 'campaign';
}

function mapConversionBreakdownRow(input: {
  userId: string;
  workspaceId: string;
  date: string;
  row: ConversionBreakdownRow;
}): DailyAdConversionMetricInput {
  const entityType = mapConversionEntityType(input.row);
  const metadata = readRecord(input.row.metadata);
  const entityId = entityType === 'campaign'
    ? input.row.campaignId
    : input.row.entityId || (entityType === 'adset' ? input.row.adSetId : null) || input.row.campaignId;
  const entityName = entityType === 'campaign'
    ? input.row.campaignName
    : input.row.entityName || (entityType === 'adset' ? input.row.adSetName : null) || input.row.campaignName;

  return {
    userId: input.userId,
    workspaceId: input.workspaceId,
    platform: input.row.platform,
    adAccountId: normalizePlatformAccountId(input.row.platform, input.row.accountId),
    externalAccountId: normalizePlatformAccountId(input.row.platform, input.row.accountId),
    entityType,
    entityId,
    entityName,
    parentEntityId: entityType === 'campaign' ? null : input.row.campaignId,
    parentEntityType: entityType === 'campaign' ? null : 'campaign',
    date: input.date,
    conversionEventName: input.row.conversionKey,
    conversionEventLabel: input.row.conversionLabel,
    conversionSourceLabel: input.row.sourceLabel,
    attributionWindow: readAttributionWindow(metadata),
    conversions: input.row.count,
    conversionValue: input.row.value,
    attributedCostPerConversion: input.row.attributedCostPerConversion ?? null,
    conversionQualityTier: input.row.conversionQualityTier ?? null,
    conversionStrength: input.row.conversionStrength ?? null,
    availability: input.row.availability,
    rawMetrics: {
      source: 'report_run_conversion_breakdown_backfill',
      dataQualityFlags: input.row.dataQualityFlags || [],
      metadata,
    },
    rawPayload: input.row as unknown as Record<string, unknown>,
  };
}

export class ReportRunHistoryBackfillService {
  constructor(
    private readonly historyService?: DailyHistoryService,
    private readonly prismaClient: typeof prisma = prisma,
  ) {}

  async backfill(options: BackfillOptions = {}) {
    if (options.userId && !options.workspaceId && !options.runId) {
      throw new Error('workspaceId is required when backfilling report history by userId');
    }

    const reportRuns = await this.prismaClient.reportRun.findMany({
      where: {
        status: 'SUCCESS',
        ...(options.userId ? { userId: options.userId } : {}),
        ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
        ...(options.runId ? { id: options.runId } : {}),
      },
      include: { campaignRows: true, metricRows: true },
      orderBy: [{ periodStart: 'asc' }, { createdAt: 'asc' }],
      take: normalizeLimit(options.limit),
    });
    let processedRuns = 0;
    let skippedRuns = 0;
    let rowsUpserted = 0;
    let rowsSkipped = 0;

    for (const reportRun of reportRuns) {
      // A filtered or partial day would be written to the history as if it were the whole day.
      if (!isSingleDayRun(reportRun) || isLegacySyntheticReportRun(reportRun) || !isUsableHistoryRun(reportRun)
        || reportRun.dataCompleteness === 'PARTIAL' || hasPartialDataWarning(extractStoredReportSummary(reportRun.summary).warnings)) {
        skippedRuns += 1;
        continue;
      }

      const date = reportRun.periodStart.toISOString().slice(0, 10);
      const rows: DailyAdMetricInput[] = [];

      const campaignRowsByAccount = new Map<string, typeof reportRun.campaignRows>();
      reportRun.campaignRows.forEach((row) => {
        const key = buildStoredAccountKey(row.platform, row.accountId);
        campaignRowsByAccount.set(key, [...(campaignRowsByAccount.get(key) || []), row]);
        const platform = platformDbToSlug[row.platform];
        const budget = resolveBudget(row);
        rows.push({
          userId: reportRun.userId,
          workspaceId: reportRun.workspaceId,
          platform,
          adAccountId: normalizePlatformAccountId(row.platform, row.accountId),
          externalAccountId: normalizePlatformAccountId(row.platform, row.accountId),
          entityType: 'campaign',
          entityId: row.campaignId,
          entityName: row.campaignName,
          date,
          status: row.status || 'UNKNOWN',
          objective: row.objective ?? null,
          bidStrategy: row.bidStrategy ?? null,
          budgetAmount: budget.budgetAmount,
          budgetType: budget.budgetType,
          optimizationGoal: row.optimizationGoal ?? null,
          spend: row.spend,
          impressions: row.impressions,
          clicks: row.clicks,
          conversions: row.conversions,
          conversionValue: row.revenue,
          revenue: row.revenue,
          follows: row.instagramFollows,
          profileVisits: row.instagramProfileVisits,
          rawMetrics: { source: 'report_run_backfill', reportRunId: reportRun.id },
          rawEntity: {
            campaignId: row.campaignId,
            campaignName: row.campaignName,
            status: row.status || null,
            objective: row.objective || null,
            optimizationGoal: row.optimizationGoal || null,
            bidStrategy: row.bidStrategy || null,
            dailyBudgetMinor: row.dailyBudgetMinor ?? null,
            lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? null,
            budgetAmount: budget.budgetAmount,
            budgetType: budget.budgetType,
          },
        });
      });

      campaignRowsByAccount.forEach((accountRows) => {
        const first = accountRows[0];
        if (!first) return;
        const totals = accountRows.reduce((sum, row) => ({
          spend: sum.spend + row.spend,
          impressions: sum.impressions + row.impressions,
          clicks: sum.clicks + row.clicks,
          conversions: sum.conversions + (row.conversions || 0),
          revenue: sum.revenue + (row.revenue || 0),
          follows: sum.follows + (row.instagramFollows || 0),
          profileVisits: sum.profileVisits + (row.instagramProfileVisits || 0),
        }), { spend: 0, impressions: 0, clicks: 0, conversions: 0, revenue: 0, follows: 0, profileVisits: 0 });

        rows.push({
          userId: reportRun.userId,
          workspaceId: reportRun.workspaceId,
          platform: platformDbToSlug[first.platform],
          adAccountId: normalizePlatformAccountId(first.platform, first.accountId),
          externalAccountId: normalizePlatformAccountId(first.platform, first.accountId),
          entityType: 'account',
          entityId: HISTORY_ACCOUNT_TOTAL_ENTITY_ID,
          entityName: first.accountName,
          date,
          status: 'UNKNOWN',
          spend: totals.spend,
          impressions: totals.impressions,
          clicks: totals.clicks,
          conversions: totals.conversions,
          conversionValue: totals.revenue,
          revenue: totals.revenue,
          follows: totals.follows,
          profileVisits: totals.profileVisits,
          rawMetrics: { source: 'report_run_backfill', reportRunId: reportRun.id, rowCount: accountRows.length },
        });
      });

      reportRun.metricRows.forEach((row) => {
        const entityType = mapMetricEntityType(row);
        if (entityType === 'campaign') {
          return;
        }
        const budget = resolveBudget(row);

        rows.push({
          userId: reportRun.userId,
          workspaceId: reportRun.workspaceId,
          platform: platformDbToSlug[row.platform],
          adAccountId: normalizePlatformAccountId(row.platform, row.accountId),
          externalAccountId: normalizePlatformAccountId(row.platform, row.accountId),
          entityType,
          entityId: row.entityId,
          entityName: row.entityName,
          parentEntityId: row.campaignId,
          parentEntityType: 'campaign',
          date,
          status: row.status || 'UNKNOWN',
          objective: row.objective ?? null,
          bidStrategy: row.bidStrategy ?? null,
          budgetAmount: budget.budgetAmount,
          budgetType: budget.budgetType,
          optimizationGoal: row.optimizationGoal ?? null,
          spend: row.spend,
          impressions: row.impressions,
          clicks: row.clicks,
          conversions: row.conversions,
          conversionValue: row.revenue,
          revenue: row.revenue,
          follows: row.instagramFollows,
          profileVisits: row.instagramProfileVisits,
          rawMetrics: { source: 'report_run_metric_backfill', reportRunId: reportRun.id, entityType: row.entityType },
          rawEntity: {
            adSetId: row.adSetId,
            adSetName: row.adSetName,
            campaignId: row.campaignId,
            campaignName: row.campaignName,
            objective: row.objective || null,
            optimizationGoal: row.optimizationGoal || null,
            bidStrategy: row.bidStrategy || null,
            dailyBudgetMinor: row.dailyBudgetMinor ?? null,
            lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? null,
            budgetAmount: budget.budgetAmount,
            budgetType: budget.budgetType,
          },
        });
      });

      const conversionRows = (extractStoredReportSummary(reportRun.summary).conversionBreakdown?.rows || [])
        .map((row) => mapConversionBreakdownRow({ userId: reportRun.userId, workspaceId: reportRun.workspaceId, date, row }));
      const persisted = await this.prismaClient.$transaction(async (tx) => {
        const observed = await tx.adPulseDailyAdCoverage.findMany({
          where: { account: { workspaceId: reportRun.workspaceId }, date: normalizeDailyHistoryDate(date) },
          select: { account: { select: { externalAccountId: true, platformConnection: { select: { platform: true } } } } },
        });
        // A stored report snapshot can seed a legacy gap. The provider owns slices
        // once a live attempt has been recorded, including authoritative empty days.
        const observedKeys = new Set(observed.map(({ account }) =>
          buildStoredAccountKey(account.platformConnection.platform, account.externalAccountId)));
        const needsSeed = (row: DailyAdMetricInput | DailyAdConversionMetricInput) =>
          !observedKeys.has(buildAccountScopeKey({ platform: row.platform, accountId: row.adAccountId }));
        const pendingRows = rows.filter(needsSeed);
        const pendingConversions = conversionRows.filter(needsSeed);
        const history = this.historyService ?? new DailyHistoryService(tx);
        const result = await history.upsertDailyAdMetrics(pendingRows);
        const conversionResult = pendingConversions.length
          ? await history.upsertDailyConversionMetrics(pendingConversions)
          : { upserted: 0, skipped: 0 };
        return {
          upserted: result.upserted + conversionResult.upserted,
          skipped: result.skipped + conversionResult.skipped
            + (rows.length - pendingRows.length) + (conversionRows.length - pendingConversions.length),
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
      rowsUpserted += persisted.upserted;
      rowsSkipped += persisted.skipped;
      processedRuns += 1;
    }

    const result = { processedRuns, skippedRuns, rowsUpserted, rowsSkipped };
    logger.info('adpulse_daily_history_report_backfill_completed', result);
    return result;
  }
}
