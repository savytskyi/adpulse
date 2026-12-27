import { buildAccountScopeKey, buildCampaignScopeKey } from '../adMetrics/scopeKeys';
import { storedAccountNeedsMetricBackfill } from '../adMetrics/metricRowCoverage';
import { fallbackCampaignMetricEntityType } from '../adMetrics/metricRows';
import { platformDbToSlug, type AdPlatformSlug } from '../types';
import type { ReportDataCompleteness, ReportRunKind } from '../../../generated/prisma/client';
import { isCompleteDailySnapshot, type SnapshotCandidate } from '../reportData/reportRunEligibility';

type StoredCampaignRowLike = {
  partialMetrics?: string[];
  platform: keyof typeof platformDbToSlug;
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  status: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number | null;
  instagramFollows?: number | null;
  instagramProfileVisits?: number | null;
  revenue: number | null;
  objective?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
};

type StoredMetricRowLike = StoredCampaignRowLike & {
  entityLevel: 'CAMPAIGN' | 'SUBCAMPAIGN';
  entityId: string;
  entityName: string;
  entityType: string | null;
  adSetId?: string | null;
  adSetName?: string | null;
};

export interface StoredReportRunLike {
  periodStart: Date;
  periodEnd: Date;
  createdAt: Date;
  status?: string | null;
  kind?: ReportRunKind | null;
  dataCompleteness?: ReportDataCompleteness | null;
  accountScopeKeys?: string[] | null;
  campaignRows: StoredCampaignRowLike[];
  metricRows: StoredMetricRowLike[];
}

export type StoredReportSourceRow = StoredCampaignRowLike | StoredMetricRowLike;

export interface StoredInsightsScope {
  accountKeys?: string[] | null;
  platforms?: AdPlatformSlug[] | null;
}

export function getReportRunDate(reportRun: Pick<StoredReportRunLike, 'periodStart'>): string {
  return reportRun.periodStart.toISOString().slice(0, 10);
}

export function isDailyReportRun(reportRun: Pick<StoredReportRunLike, 'periodStart' | 'periodEnd'>): boolean {
  return reportRun.periodStart.toISOString().slice(0, 10) === reportRun.periodEnd.toISOString().slice(0, 10);
}

export function reportRunNeedsMetricBackfill(
  reportRun: Pick<StoredReportRunLike, 'periodStart' | 'periodEnd' | 'campaignRows' | 'metricRows'>,
  requestedAccountKeySet: Set<string> | null,
): boolean {
  if (!isDailyReportRun(reportRun) || reportRun.campaignRows.length === 0) {
    return false;
  }

  const candidateAccountKeys = new Set(
    (requestedAccountKeySet
      ? reportRun.campaignRows
        .filter((row) => requestedAccountKeySet.has(buildAccountScopeKey(row)))
      : reportRun.campaignRows)
      .map((row) => buildAccountScopeKey(row)),
  );

  return Array.from(candidateAccountKeys).some((accountKey) => storedAccountNeedsMetricBackfill(reportRun, accountKey));
}

/** Merging the rows of a long history takes a while, so this pauses after each run. */
export function* selectLatestScopedDailyRuns<T extends StoredReportRunLike>(
  reportRuns: T[],
  scope: StoredInsightsScope,
): Generator<void, Map<string, {
  reportRun: T;
  sourceRows: ReturnType<typeof getScopedReportRunRows>;
}>> {
  const latestDailyRuns = new Map<string, {
    reportRun: T;
    sourceRows: ReturnType<typeof getScopedReportRunRows>;
  }>();

  for (const reportRun of reportRuns) {
    yield;
    if (!isDailyReportRun(reportRun)) {
      continue;
    }

    const sourceRows = getScopedReportRunRows(reportRun, scope);
    if (sourceRows.length === 0) {
      continue;
    }

    const date = getReportRunDate(reportRun);
    const existing = latestDailyRuns.get(date);
    if (!existing || shouldPreferScopedReportRun(existing.reportRun, reportRun, scope)) {
      latestDailyRuns.set(date, { reportRun, sourceRows });
    }
  }

  return latestDailyRuns;
}

export function mergeStoredReportRows(
  reportRun: Pick<StoredReportRunLike, 'campaignRows' | 'metricRows'>,
): StoredReportSourceRow[] {
  if (reportRun.metricRows.length === 0) {
    return reportRun.campaignRows;
  }

  const campaignRowsByKey = new Map(
    reportRun.campaignRows.map((row) => [buildCampaignScopeKey(row), row]),
  );
  const coveredCampaignKeys = new Set(
    reportRun.metricRows.map((row) => buildCampaignScopeKey(row)),
  );
  const metricRowsWithCampaignStatus = reportRun.metricRows.map((row) => {
    const campaignRow = campaignRowsByKey.get(buildCampaignScopeKey(row));
    return campaignRow ? {
      ...row,
      status: campaignRow.status,
      objective: row.objective ?? campaignRow.objective ?? null,
      optimizationGoal: row.optimizationGoal ?? campaignRow.optimizationGoal ?? null,
      bidStrategy: row.bidStrategy ?? campaignRow.bidStrategy ?? null,
      dailyBudgetMinor: row.dailyBudgetMinor ?? campaignRow.dailyBudgetMinor ?? null,
      lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? campaignRow.lifetimeBudgetMinor ?? null,
      startDate: row.startDate ?? campaignRow.startDate ?? null,
      endDate: row.endDate ?? campaignRow.endDate ?? null,
    } : row;
  });

  return [
    ...metricRowsWithCampaignStatus,
    ...reportRun.campaignRows.filter((row) => !coveredCampaignKeys.has(buildCampaignScopeKey(row))),
  ];
}

function createScopeMatcher(scope: StoredInsightsScope) {
  const accountKeys = scope.accountKeys ? new Set(scope.accountKeys) : null;
  const platforms = scope.platforms ? new Set(scope.platforms) : null;

  return (row: StoredReportSourceRow) => (
    (!accountKeys || accountKeys.has(buildAccountScopeKey(row))) && (!platforms || platforms.has(platformDbToSlug[row.platform]))
  );
}

export function getScopedReportRunRows(
  reportRun: Pick<StoredReportRunLike, 'campaignRows' | 'metricRows'>,
  scope: StoredInsightsScope,
): StoredReportSourceRow[] {
  return mergeStoredReportRows(reportRun).filter(createScopeMatcher(scope));
}

function getScopedMetricRows(
  reportRun: Pick<StoredReportRunLike, 'metricRows'>,
  scope: StoredInsightsScope,
): StoredMetricRowLike[] {
  return reportRun.metricRows.filter(createScopeMatcher(scope));
}

export function countScopedLowerLevelMetricRows(
  reportRun: Pick<StoredReportRunLike, 'metricRows'>,
  scope: StoredInsightsScope,
): number {
  return getScopedMetricRows(reportRun, scope).filter((row) => row.entityLevel === 'SUBCAMPAIGN').length;
}

export function countScopedFallbackMetricRows(
  reportRun: Pick<StoredReportRunLike, 'metricRows'>,
  scope: StoredInsightsScope,
): number {
  return getScopedMetricRows(reportRun, scope).filter((row) => row.entityType === fallbackCampaignMetricEntityType).length;
}

function countScopedCoveredCampaigns(
  reportRun: Pick<StoredReportRunLike, 'campaignRows' | 'metricRows'>,
  scope: StoredInsightsScope,
): number {
  return new Set(getScopedReportRunRows(reportRun, scope).map((row) => buildCampaignScopeKey(row))).size;
}

export function collectScopedCampaignAccountKeys(
  reportRuns: Array<Pick<StoredReportRunLike, 'campaignRows'>>,
  scope: StoredInsightsScope,
): string[] | undefined {
  if (scope.accountKeys) {
    return [...scope.accountKeys];
  }

  if (!scope.platforms) {
    return undefined;
  }

  if (scope.platforms.length === 0) {
    return [];
  }

  const platforms = new Set(scope.platforms);

  const keys = new Set<string>();

  reportRuns.forEach((reportRun) => {
    reportRun.campaignRows.forEach((row) => {
      if (platforms.has(platformDbToSlug[row.platform])) {
        keys.add(buildAccountScopeKey(row));
      }
    });
  });

  return Array.from(keys);
}

type PreferableRun = Pick<StoredReportRunLike, 'createdAt' | 'campaignRows' | 'metricRows'> & Partial<SnapshotCandidate>;

/** Stored scope keys use database platform names. Report runs record provider slugs. */
function isCompleteForScope(run: PreferableRun, scope: StoredInsightsScope) {
  if (!run.periodStart || !run.periodEnd) return false;
  const required = scope.accountKeys?.map((key) => {
    const separator = key.indexOf(':');
    return `${key.slice(0, separator).toLowerCase()}${key.slice(separator)}`;
  });
  return isCompleteDailySnapshot(run as SnapshotCandidate, required);
}

/** A complete daily snapshot wins over any preview or partial run, however many campaigns those list. */
export function shouldPreferScopedReportRun(
  current: PreferableRun,
  next: PreferableRun,
  scope: StoredInsightsScope,
): boolean {
  const currentIsComplete = isCompleteForScope(current, scope);
  const nextIsComplete = isCompleteForScope(next, scope);
  if (currentIsComplete !== nextIsComplete) return nextIsComplete;

  const currentCampaignCoverage = countScopedCoveredCampaigns(current, scope);
  const nextCampaignCoverage = countScopedCoveredCampaigns(next, scope);

  if (currentCampaignCoverage !== nextCampaignCoverage) {
    return nextCampaignCoverage > currentCampaignCoverage;
  }

  const currentLowerLevelCount = countScopedLowerLevelMetricRows(current, scope);
  const nextLowerLevelCount = countScopedLowerLevelMetricRows(next, scope);

  if (currentLowerLevelCount !== nextLowerLevelCount) {
    return nextLowerLevelCount > currentLowerLevelCount;
  }

  const currentFallbackCount = countScopedFallbackMetricRows(current, scope);
  const nextFallbackCount = countScopedFallbackMetricRows(next, scope);

  if (currentFallbackCount !== nextFallbackCount) {
    return nextFallbackCount < currentFallbackCount;
  }

  return next.createdAt > current.createdAt;
}
