import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { commitWithLease } from '../../../lib/schedulerLock';
import { FxRateService } from '../money/fxRateService';
import { buildPlatformAccountIdAliases, normalizePlatformAccountId, platformToDb } from '../adMetrics/accountIds';
import { getAdsProvider, isProviderReconnectError } from '../providers';
import { isLegacySyntheticReportRun } from '../syntheticData/legacySyntheticData';
import {
  buildStoredAccountKey,
  degradedCampaignMetricEntityType,
  mapPerformanceMetricRowToStorage,
  storedCampaignRowsToPerformanceRows,
} from '../adMetrics/metricRows';
import { buildTargetMetricBackfillAccountKeySet } from '../adMetrics/metricRowCoverage';
import { reconcileWithSavedCampaigns } from '../adMetrics/metricRowReconciliation';
import { fetchPerformanceTimelinePoints } from '../providers/reportProviderTimeline';
import { normalizeCurrency } from '../money/reportCurrency';
import {
  aggregatePerformanceMetricRows,
  buildFxRateLookups,
  convertDatedPerformanceMetricRows,
} from '../adMetrics/reportRowCurrency';
import { markPlatformReconnectRequired, refreshIfNeeded } from '../adAccounts/platformCredentialRefresh';
import { isUsableAdPulseConnectionStatus } from '../adAccounts/runtimePolicy';
import { readStoredAttribution } from './storedRuns';
import { applyAttributedRevenueToPerformanceRows, loadAttributedRevenueCredits, resolveUnverifiedOwners } from './attributedRevenue';
import type { PerformanceMetricRow } from '../types';

interface BackfillOptions {
  userId?: string;
  workspaceId?: string;
  runId?: string;
  runIds?: string[];
  accountKeys?: string[];
  limit?: number;
  force?: boolean;
}

interface BackfillSummary {
  processedRuns: number;
  backfilledRuns: number;
  skippedRuns: number;
  lowerLevelAccounts: number;
  fallbackAccounts: number;
}

function runDateRange(reportRun: { periodStart: Date; periodEnd: Date }) {
  return {
    start: reportRun.periodStart.toISOString().slice(0, 10),
    end: reportRun.periodEnd.toISOString().slice(0, 10),
  };
}

function resolveStoredRunCurrency(summary: unknown): string | null {
  const currency = (summary as { currency?: string | null } | null)?.currency;
  return normalizeCurrency(currency);
}

function buildMetricRowDeleteManyFilters(workspaceId: string, accountKeys: Set<string>) {
  return Array.from(accountKeys)
    .map((accountKey) => {
      const separatorIndex = accountKey.indexOf(':');

      if (separatorIndex <= 0) {
        return null;
      }

      const platform = accountKey.slice(0, separatorIndex);
      const accountId = accountKey.slice(separatorIndex + 1);

      return {
        workspaceId,
        platform: platformToDb(platform),
        accountId: {
          in: buildPlatformAccountIdAliases(platform, accountId),
        },
      };
    })
    .filter((filter): filter is { workspaceId: string; platform: ReturnType<typeof platformToDb>; accountId: { in: string[] } } => Boolean(filter));
}

function shouldPreferCandidateAccount(
  current: { externalAccountId: string; platformConnection: { platform: string } } | undefined,
  candidate: { externalAccountId: string; platformConnection: { platform: string } },
): boolean {
  if (!current) {
    return true;
  }

  return normalizePlatformAccountId(candidate.platformConnection.platform, candidate.externalAccountId) === candidate.externalAccountId
    && normalizePlatformAccountId(current.platformConnection.platform, current.externalAccountId) !== current.externalAccountId;
}

// This backfill is safe to run repeatedly. By default it only fills report runs
// with any missing normalized metric rows, and it falls back to stored campaign
// rows when lower-level refetch is not available. It never changes what a saved
// campaign row adds up to, and whatever it writes is not rebuilt again.
export class ReportMetricBackfillService {
  constructor(
    private readonly fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService(),
  ) {}

  async backfillMissingMetricRows(options: BackfillOptions = {}): Promise<BackfillSummary> {
    if (options.userId && !options.workspaceId && !options.runId && !options.runIds?.length) {
      throw new Error('workspaceId is required when backfilling metric rows by userId');
    }

    const reportRuns = (await prisma.reportRun.findMany({
      where: {
        ...(options.userId ? { userId: options.userId } : {}),
        ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
        ...(options.runId ? { id: options.runId } : {}),
        ...(options.runIds?.length ? { id: { in: options.runIds } } : {}),
        campaignRows: { some: {} },
      },
      include: {
        campaignRows: true,
        metricRows: true,
      },
      orderBy: { createdAt: 'desc' },
      ...(options.limit ? { take: options.limit } : {}),
    })).filter((reportRun) => !isLegacySyntheticReportRun(reportRun));

    const summary: BackfillSummary = {
      processedRuns: 0,
      backfilledRuns: 0,
      skippedRuns: 0,
      lowerLevelAccounts: 0,
      fallbackAccounts: 0,
    };

    for (const reportRun of reportRuns) {
      summary.processedRuns += 1;

      const targetAccountKeySet = buildTargetMetricBackfillAccountKeySet(reportRun, options);

      if (targetAccountKeySet.size === 0) {
        summary.skippedRuns += 1;
        continue;
      }

      if (reportRun.campaignRows.length === 0) {
        summary.skippedRuns += 1;
        continue;
      }

      const storedRunCurrency = resolveStoredRunCurrency(reportRun.summary);
      const candidateAccounts = await prisma.adAccount.findMany({
        where: { userId: reportRun.userId, workspaceId: reportRun.workspaceId },
        include: { platformConnection: true },
      });
      const accountMap = new Map<string, (typeof candidateAccounts)[number]>();

      candidateAccounts.forEach((account) => {
        const key = buildStoredAccountKey({
          platform: account.platformConnection.platform,
          accountId: account.externalAccountId,
        });

        if (shouldPreferCandidateAccount(accountMap.get(key), account)) {
          accountMap.set(key, account);
        }
      });
      const campaignRowsByAccount = new Map<string, typeof reportRun.campaignRows>();

      reportRun.campaignRows.forEach((row) => {
        const key = buildStoredAccountKey(row);
        const group = campaignRowsByAccount.get(key) || [];
        group.push(row);
        campaignRowsByAccount.set(key, group);
      });

      const replacementRows = [] as PerformanceMetricRow[];
      const refetchedRows: PerformanceMetricRow[] = [];
      const refetchedSavedRows: PerformanceMetricRow[] = [];

      for (const [key, groupedRows] of campaignRowsByAccount.entries()) {
        if (!targetAccountKeySet.has(key)) {
          continue;
        }

        const account = accountMap.get(key);

        if (!account || !isUsableAdPulseConnectionStatus(account.platformConnection.status)) {
          replacementRows.push(...storedCampaignRowsToPerformanceRows(groupedRows, degradedCampaignMetricEntityType));
          summary.fallbackAccounts += 1;
          continue;
        }

        let revision = account.platformConnection.credentialRevision;
        try {
          const context = await refreshIfNeeded(account.platformConnection);
          revision = context.credentialRevision;
          const provider = getAdsProvider(context.platform);
          const providerAccount = {
            accountId: normalizePlatformAccountId(account.platformConnection.platform, account.externalAccountId),
            accountName: account.name,
            currency: account.currency,
            timezone: account.timezone,
            metadata: account.metadata && typeof account.metadata === 'object' ? (account.metadata as Record<string, unknown>) : null,
          };
          const sourceCurrency = normalizeCurrency(account.currency);
          let resolvedRows: PerformanceMetricRow[];

          if (storedRunCurrency && sourceCurrency) {
            const timelineRows = await fetchPerformanceTimelinePoints(provider, context, providerAccount, runDateRange(reportRun));
            const datedRows = timelineRows.flatMap((point) => point.rows.map((row) => ({
              date: point.date,
              sourceCurrency,
              row,
            })));
            const fxRates = await this.fxRateService.getRates(buildFxRateLookups(datedRows, storedRunCurrency));
            resolvedRows = aggregatePerformanceMetricRows(
              convertDatedPerformanceMetricRows(datedRows, fxRates, storedRunCurrency),
            );
          } else if (provider.fetchPerformanceRows) {
            resolvedRows = await provider.fetchPerformanceRows(context, providerAccount, runDateRange(reportRun));
          } else {
            resolvedRows = storedCampaignRowsToPerformanceRows(groupedRows, 'campaign');
          }

          if (resolvedRows.length > 0) {
            refetchedRows.push(...resolvedRows);
            refetchedSavedRows.push(...storedCampaignRowsToPerformanceRows(groupedRows, degradedCampaignMetricEntityType));
          } else {
            replacementRows.push(...storedCampaignRowsToPerformanceRows(groupedRows, degradedCampaignMetricEntityType));
            summary.fallbackAccounts += 1;
          }
        } catch (error) {
          if (isProviderReconnectError(error)) {
            await markPlatformReconnectRequired(account.platformConnection.id, revision);
          }

          replacementRows.push(...storedCampaignRowsToPerformanceRows(groupedRows, degradedCampaignMetricEntityType));
          summary.fallbackAccounts += 1;
          logger.warn('report_metric_backfill_account_fallback', {
            reportRunId: reportRun.id,
            accountId: account.id,
            platform: account.platformConnection.platform,
            error,
          });
        }
      }

      if (refetchedRows.length > 0) {
        // Refetched rows carry the provider's conversion value. Stored revenue is always attributed revenue.
        const storedAttribution = readStoredAttribution(reportRun.summary);
        const storedTimezone = (reportRun.summary as { timezone?: string | null } | null)?.timezone;
        const attributed = storedRunCurrency
          ? await loadAttributedRevenueCredits({
              aggregation: 'entity',
              scope: { userId: reportRun.userId, workspaceId: reportRun.workspaceId },
              range: runDateRange(reportRun),
              timezone: storedTimezone || undefined,
              targetCurrency: storedRunCurrency,
              fxRateService: this.fxRateService,
              // The repaired rows must agree with the campaign rows that this run was delivered with.
              attributionModel: storedAttribution.model,
              attributionModelVersion: storedAttribution.version,
            })
          : { available: false, credits: [] };
        // A campaign of an account that was never synced has no known owner here either.
        const { credits } = resolveUnverifiedOwners(attributed, [...accountMap.entries()].filter(([key]) => campaignRowsByAccount.has(key)).map(([, account]) => account), []);
        const detailRows = reconcileWithSavedCampaigns(
          refetchedSavedRows,
          applyAttributedRevenueToPerformanceRows(refetchedRows, credits, attributed.available),
        );
        replacementRows.push(...detailRows);
        summary.lowerLevelAccounts += new Set(detailRows.filter((row) => row.entityLevel === 'subcampaign').map((row) => `${row.platform}:${row.accountId}`)).size;
      }

      try {
        await commitWithLease(prisma, (tx) => tx.reportRun.update({
          where: { id: reportRun.id, updatedAt: reportRun.updatedAt },
          data: {
            updatedAt: new Date(Math.max(Date.now(), reportRun.updatedAt.getTime() + 1)),
            metricRows: {
              deleteMany: buildMetricRowDeleteManyFilters(reportRun.workspaceId, targetAccountKeySet),
              create: replacementRows.map((row) => ({
                workspaceId: reportRun.workspaceId,
                ...mapPerformanceMetricRowToStorage(row),
              })),
            },
          },
        }));
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2025') throw error;
        summary.skippedRuns += 1;
        continue;
      }
      summary.backfilledRuns += 1;
    }

    logger.info('report_metric_backfill_completed', { ...summary });
    return summary;
  }
}
