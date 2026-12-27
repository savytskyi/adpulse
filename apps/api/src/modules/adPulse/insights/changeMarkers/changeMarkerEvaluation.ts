import { calculateAdRatios, metricRatio, summarizeMetricInputs } from '../../reportMetricPolicy';
import prisma from '../../../../lib/database';
import { createTurns } from '../../../../lib/eventLoopTurns';
import { logger } from '../../../../lib/logger';
import { resolveAccountInterpretation } from '../../adMetrics/accountInterpretation';
import { platformAccountIdsMatch } from '../../adMetrics/accountIds';
import { audienceGrowthVsSpendService } from '../../funnel/audienceGrowthVsSpendService';
import {
  determineChangeMarkerStatus,
  getChangeMarkerMetricChanges,
  getChangeMarkerMetricDefinitions,
  changeSize,
  percentDelta,
  resolveTopImpactMetricChange,
  type ChangeMarkerEvaluationGoal,
  type ChangeMarkerMetricChange,
} from './changeMarkerImpact';
import { deriveChangeExperimentState, resolveChangeEvaluationReadiness } from './changeMarkerInfluence';
import {
  globalChangeMarkerAccountId,
  platformToChangeMarkerSlug,
  type ChangeMarkerEvaluation,
  type ChangeMarkerCategorySlug,
  type ChangeMarkerPlatformCoverage,
  type ChangeMarkerTypeSlug,
} from './changeMarkerTypes';
import { mergeStoredReportRows } from '../reportRunUtils';
import { buildAccountScopeKey } from '../../adMetrics/scopeKeys';
import { accountsMissingAdMetrics } from '../../reportContract/reportProvenance';
import { ReportHistoryReader, type HistoryRun } from '../../reportData/reportHistoryReader';
import { isCompleteDailySnapshot } from '../../reportData/reportRunEligibility';
import { extractStoredReportSummary } from '../../reportData/storedRuns';
import { accumulateMetricValues, createMetricAccumulator, finalizeMoneyMetrics } from '../../adMetrics/reportRowCurrency';
import { normalizeSpendProviderFromPlatform, type AudienceGrowthVsSpendResponse } from '../../socialAudienceTypes';
import { platformDbToSlug, type AdPlatformSlug, type ReportSummary } from '../../types';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope, tenantWhere } from '../../workspace/workspaceTenant';

type EvaluationMarker = {
  id: string;
  accountId: string;
  platform: AdPlatformSlug | null;
  campaignId: string | null;
  subcampaignId: string | null;
  date: Date;
  type?: ChangeMarkerTypeSlug | null;
  category?: ChangeMarkerCategorySlug | null;
};

type StoredSourceRow = ReturnType<typeof mergeStoredReportRows>[number];

/** One saved daily run. Its rows are merged once and then read for every marker. */
type DailyReport = {
  date: string;
  createdAt: Date;
  isComplete: boolean;
  sourceRows: StoredSourceRow[];
};

type StoredPlatformConnection = {
  platform: keyof typeof platformDbToSlug;
  status: string;
};

type StoredAudienceSpendAccount = {
  id: string;
  externalAccountId: string;
  platformConnection: {
    platform: keyof typeof platformDbToSlug;
    status: string;
  };
};

type DailyWindowValue = {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  instagramFollows: number;
  instagramProfileVisits: number;
  newAudience: number;
  audienceLoss: number;
  audienceRevenue: number;
  revenue: number;
  hasConversions: boolean;
  hasInstagramFollows: boolean;
  hasInstagramProfileVisits: boolean;
  hasNewAudience: boolean;
  hasAudienceLoss: boolean;
  hasAudienceRevenue: boolean;
  hasRevenue: boolean;
};

type WindowData = {
  average: ReportSummary;
  totals: DailyWindowValue;
  days: number;
};

type EvaluationWindowCandidate = {
  windowDays: number;
  minimumDays: number;
};

type AudienceMetricComparisonService = Pick<typeof audienceGrowthVsSpendService, 'getComparison'>;

type EvaluationSummary = ReportSummary & { audienceSpendComparable?: boolean };

type AudienceDailyEvaluationMetrics = {
  spendMatchesAudience: boolean;
  newAudience: number | null;
  audienceLoss: number | null;
  audienceRevenue: number | null;
};

const evaluationWindowCandidates: EvaluationWindowCandidate[] = [
  { windowDays: 7, minimumDays: 5 },
  { windowDays: 5, minimumDays: 4 },
  { windowDays: 3, minimumDays: 3 },
];
const minimumPostChangeDaysForEvaluation = Math.min(...evaluationWindowCandidates.map((candidate) => candidate.minimumDays));

const budgetSensitiveTypes = new Set<ChangeMarkerTypeSlug>([
  'increased_budget',
  'decreased_budget',
  'paused_campaign',
  'resumed_campaign',
]);

function round(value: number, precision = 2): number {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function toUtcDate(value: string, endOfDay = false): Date {
  return new Date(`${value}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`);
}

function dateToString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function shiftDateString(value: string, days: number): string {
  const next = new Date(`${value}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return dateToString(next);
}

function listWindowDates(anchorDate: string, windowDays: number, direction: 'before' | 'after') {
  return Array.from({ length: windowDays }, (_, index) => {
    const offset = direction === 'before'
      ? -(windowDays - index)
      : index + 1;
    return shiftDateString(anchorDate, offset);
  });
}

function summarizeSourceRows(rows: StoredSourceRow[]): ReportSummary {
  const totals = createMetricAccumulator();
  rows.forEach((row) => accumulateMetricValues(totals, {
    ...row,
    instagramFollows: row.instagramFollows ?? null,
    instagramProfileVisits: row.instagramProfileVisits ?? null,
  }));

  const { cpm: _cpm, ...summary } = finalizeMoneyMetrics(totals);
  return summary;
}

function buildZeroSummary(): ReportSummary {
  return {
    spend: 0,
    impressions: 0,
    clicks: 0,
    ctr: 0,
    cpc: 0,
    conversions: 0,
    conversionRate: 0,
    cpa: null,
    instagramFollows: 0,
    costPerInstagramFollow: null,
    instagramProfileVisits: 0,
    costPerInstagramProfileVisit: null,
    newAudience: null,
    costPerNewAudience: null,
    audienceLoss: null,
    audienceLeakRate: null,
    audienceRevenue: null,
    audiencePaybackRatio: null,
    revenue: 0,
    roas: null,
  };
}

function toWindowAccumulator(summary: ReportSummary): DailyWindowValue {
  return {
    spend: summary.spend,
    impressions: summary.impressions,
    clicks: summary.clicks,
    conversions: summary.conversions ?? 0,
    instagramFollows: summary.instagramFollows ?? 0,
    instagramProfileVisits: summary.instagramProfileVisits ?? 0,
    newAudience: summary.newAudience ?? 0,
    audienceLoss: summary.audienceLoss ?? 0,
    audienceRevenue: summary.audienceRevenue ?? 0,
    revenue: summary.revenue ?? 0,
    hasConversions: summary.conversions !== null,
    hasInstagramFollows: summary.instagramFollows !== null && summary.instagramFollows !== undefined,
    hasInstagramProfileVisits: summary.instagramProfileVisits !== null && summary.instagramProfileVisits !== undefined,
    hasNewAudience: summary.newAudience !== null && summary.newAudience !== undefined,
    hasAudienceLoss: summary.audienceLoss !== null && summary.audienceLoss !== undefined,
    hasAudienceRevenue: summary.audienceRevenue !== null && summary.audienceRevenue !== undefined,
    hasRevenue: summary.revenue !== null,
  };
}

function averageWindowSummaries(summaries: EvaluationSummary[]): ReportSummary {
  const spendMatchesAudience = summaries.every((summary) => summary.audienceSpendComparable !== false);
  const windowDays = Math.max(summaries.length, 1);
  const hasCompleteNewAudience = summaries.every((summary) => summary.newAudience !== null && summary.newAudience !== undefined);
  const hasCompleteAudienceLoss = summaries.every((summary) => summary.audienceLoss !== null && summary.audienceLoss !== undefined);
  const hasCompleteAudienceRevenue = summaries.every((summary) => summary.audienceRevenue !== null && summary.audienceRevenue !== undefined);
  const totals = summaries.reduce((accumulator, summary) => {
    const value = toWindowAccumulator(summary);
    accumulator.spend += value.spend;
    accumulator.impressions += value.impressions;
    accumulator.clicks += value.clicks;
    accumulator.conversions += value.conversions;
    accumulator.instagramFollows += value.instagramFollows;
    accumulator.instagramProfileVisits += value.instagramProfileVisits;
    accumulator.newAudience += value.newAudience;
    accumulator.audienceLoss += value.audienceLoss;
    accumulator.audienceRevenue += value.audienceRevenue;
    accumulator.revenue += value.revenue;
    accumulator.hasConversions = accumulator.hasConversions || value.hasConversions;
    accumulator.hasInstagramFollows = accumulator.hasInstagramFollows || value.hasInstagramFollows;
    accumulator.hasInstagramProfileVisits = accumulator.hasInstagramProfileVisits || value.hasInstagramProfileVisits;
    accumulator.hasNewAudience = accumulator.hasNewAudience || value.hasNewAudience;
    accumulator.hasAudienceLoss = accumulator.hasAudienceLoss || value.hasAudienceLoss;
    accumulator.hasAudienceRevenue = accumulator.hasAudienceRevenue || value.hasAudienceRevenue;
    accumulator.hasRevenue = accumulator.hasRevenue || value.hasRevenue;
    return accumulator;
  }, {
    spend: 0,
    impressions: 0,
    clicks: 0,
    conversions: 0,
    instagramFollows: 0,
    instagramProfileVisits: 0,
    newAudience: 0,
    audienceLoss: 0,
    audienceRevenue: 0,
    revenue: 0,
    hasConversions: false,
    hasInstagramFollows: false,
    hasInstagramProfileVisits: false,
    hasNewAudience: false,
    hasAudienceLoss: false,
    hasAudienceRevenue: false,
    hasRevenue: false,
  });

  const aggregate = summarizeMetricInputs(summaries);
  const average = (value: number | null) => value === null ? null : value / windowDays;
  const summaryMetrics = {
    ...aggregate,
    spend: totals.spend / windowDays,
    impressions: totals.impressions / windowDays,
    clicks: totals.clicks / windowDays,
    conversions: average(aggregate.conversions),
    instagramFollows: average(aggregate.instagramFollows),
    instagramProfileVisits: average(aggregate.instagramProfileVisits),
    revenue: average(aggregate.revenue),
    ...(aggregate.providerConversionValue === undefined ? {} : { providerConversionValue: average(aggregate.providerConversionValue) }),
  };
  const averageNewAudience = hasCompleteNewAudience ? totals.newAudience / windowDays : null;
  const averageAudienceLoss = hasCompleteAudienceLoss ? totals.audienceLoss / windowDays : null;
  const averageAudienceRevenue = hasCompleteAudienceRevenue ? totals.audienceRevenue / windowDays : null;
  const { cpm: _cpm, ...summary } = { ...summaryMetrics, ...calculateAdRatios(summaryMetrics) };
  const costPerNewAudience = spendMatchesAudience && hasCompleteNewAudience ? metricRatio(totals.spend, totals.newAudience) : null;
  const audienceLeakRate = hasCompleteNewAudience && hasCompleteAudienceLoss ? metricRatio(totals.audienceLoss, totals.newAudience, 100) : null;
  const audiencePaybackRatio = spendMatchesAudience && hasCompleteAudienceRevenue ? metricRatio(totals.audienceRevenue, totals.spend) : null;

  return {
    ...summary,
    newAudience: averageNewAudience === null ? null : round(averageNewAudience),
    costPerNewAudience,
    audienceLoss: averageAudienceLoss === null ? null : round(averageAudienceLoss),
    audienceLeakRate,
    audienceRevenue: averageAudienceRevenue === null ? null : round(averageAudienceRevenue),
    audiencePaybackRatio,
  };
}

function rowMatchesMarker(row: StoredSourceRow, marker: EvaluationMarker) {
  const isGlobalMarker = marker.accountId === globalChangeMarkerAccountId
    && !marker.platform
    && !marker.campaignId
    && !marker.subcampaignId;

  if (isGlobalMarker) {
    return true;
  }

  const rowPlatform = platformDbToSlug[row.platform];

  if (marker.platform && rowPlatform !== marker.platform) {
    return false;
  }

  if (!platformAccountIdsMatch(rowPlatform, row.accountId, marker.accountId)) {
    return false;
  }

  if (marker.campaignId && row.campaignId !== marker.campaignId) {
    return false;
  }

  if (!marker.subcampaignId) {
    return true;
  }

  return 'entityLevel' in row && row.entityLevel === 'SUBCAMPAIGN' && row.entityId === marker.subcampaignId;
}

function rowMatchesMarkerBaseScope(row: StoredSourceRow, marker: EvaluationMarker) {
  const isGlobalMarker = marker.accountId === globalChangeMarkerAccountId
    && !marker.platform
    && !marker.campaignId
    && !marker.subcampaignId;

  if (isGlobalMarker) {
    return true;
  }

  const rowPlatform = platformDbToSlug[row.platform];

  if (marker.platform && rowPlatform !== marker.platform) {
    return false;
  }

  return platformAccountIdsMatch(rowPlatform, row.accountId, marker.accountId);
}

function rowMatchesComparisonBaseScope(row: StoredSourceRow, marker: EvaluationMarker) {
  if (isGlobalEvaluationMarker(marker) || !marker.platform) {
    return false;
  }

  const rowPlatform = platformDbToSlug[row.platform];
  if (rowPlatform !== marker.platform) {
    return false;
  }

  if (marker.subcampaignId) {
    return platformAccountIdsMatch(rowPlatform, row.accountId, marker.accountId)
      && row.campaignId === marker.campaignId;
  }

  if (marker.campaignId) {
    return platformAccountIdsMatch(rowPlatform, row.accountId, marker.accountId);
  }

  return true;
}

function rowMatchesComparisonScope(row: StoredSourceRow, marker: EvaluationMarker) {
  if (!rowMatchesComparisonBaseScope(row, marker) || !marker.platform) {
    return false;
  }

  if (marker.campaignId || marker.subcampaignId) {
    return !rowMatchesMarker(row, marker);
  }

  return !platformAccountIdsMatch(marker.platform, row.accountId, marker.accountId);
}

function rowHasActivity(row: StoredSourceRow) {
  return row.spend > 0
    || row.impressions > 0
    || row.clicks > 0
    || (row.conversions || 0) > 0
    || (row.instagramFollows || 0) > 0
    || (row.instagramProfileVisits || 0) > 0
    || (row.revenue || 0) > 0;
}

/** An account that failed on a day has no known result for it. Without its rows the day is missing and not a zero. */
function withoutIncompleteAccounts(reportRun: HistoryRun): HistoryRun {
  const incomplete = accountsMissingAdMetrics(extractStoredReportSummary(reportRun.summary).warnings);
  if (incomplete.size === 0) return reportRun;
  const isReadable = (row: { platform: keyof typeof platformDbToSlug; accountId: string }) => (
    !incomplete.has(buildAccountScopeKey({ platform: platformDbToSlug[row.platform], accountId: row.accountId }))
  );
  return { ...reportRun, campaignRows: reportRun.campaignRows.filter(isReadable), metricRows: reportRun.metricRows.filter(isReadable) };
}

function selectDailySummaries(
  reports: DailyReport[],
  isInBaseScope: (row: StoredSourceRow) => boolean,
  isInScope: (row: StoredSourceRow) => boolean,
) {
  const summariesByDate = new Map<string, { createdAt: Date; summary: ReportSummary; matchCount: number; isComplete: boolean }>();

  reports.forEach(({ date, createdAt, isComplete, sourceRows }) => {
    const baseScopeRows = sourceRows.filter(isInBaseScope);
    if (baseScopeRows.length === 0) {
      return;
    }

    const matchingRows = baseScopeRows.filter(isInScope);
    const existing = summariesByDate.get(date);
    const next = {
      createdAt,
      summary: matchingRows.length > 0 ? summarizeSourceRows(matchingRows) : buildZeroSummary(),
      matchCount: matchingRows.length,
      isComplete,
    };

    if (!existing) {
      summariesByDate.set(date, next);
      return;
    }

    if (existing.isComplete !== next.isComplete) {
      if (next.isComplete) summariesByDate.set(date, next);
      return;
    }

    if (existing.matchCount !== next.matchCount) {
      if (next.matchCount > existing.matchCount) {
        summariesByDate.set(date, next);
      }
      return;
    }

    if (next.createdAt > existing.createdAt) {
      summariesByDate.set(date, next);
    }
  });

  return new Map(Array.from(summariesByDate.entries()).map(([date, value]) => [date, value.summary]));
}

function selectPlatformActivityDates(reports: DailyReport[]) {
  const activityByPlatform = new Map<AdPlatformSlug, Set<string>>();

  reports.forEach(({ date, sourceRows }) => {
    sourceRows
      .filter((row) => rowHasActivity(row))
      .forEach((row) => {
        const platform = platformDbToSlug[row.platform];
        const dates = activityByPlatform.get(platform) || new Set<string>();
        dates.add(date);
        activityByPlatform.set(platform, dates);
      });
  });

  return activityByPlatform;
}

function buildPlatformCoverage(
  marker: EvaluationMarker,
  connectedPlatforms: AdPlatformSlug[],
  platformActivityDates: Map<AdPlatformSlug, Set<string>>,
): ChangeMarkerPlatformCoverage[] {
  const markerDate = dateToString(marker.date);
  const latestCoverageDate = shiftDateString(markerDate, 7);
  const platforms = new Set<AdPlatformSlug>([
    ...connectedPlatforms,
    ...(marker.platform ? [marker.platform] : []),
  ]);

  return Array.from(platforms)
    .sort((left, right) => {
      if (left === marker.platform) {
        return -1;
      }

      if (right === marker.platform) {
        return 1;
      }

      return left.localeCompare(right);
    })
    .map((platform) => {
      const afterChangeDates = Array.from(platformActivityDates.get(platform) || [])
        .filter((date) => date > markerDate && date <= latestCoverageDate)
        .sort();

      return {
        platform,
        activityDaysAfterChange: afterChangeDates.length,
        isMarkerScope: marker.platform === platform,
        latestActivityDate: afterChangeDates.at(-1) || null,
      } satisfies ChangeMarkerPlatformCoverage;
    });
}

function sumWindowValues(summaries: ReportSummary[]): DailyWindowValue {
  return summaries.reduce<DailyWindowValue>((accumulator, summary) => {
    const value = toWindowAccumulator(summary);
    accumulator.spend += value.spend;
    accumulator.impressions += value.impressions;
    accumulator.clicks += value.clicks;
    accumulator.conversions += value.conversions;
    accumulator.instagramFollows += value.instagramFollows;
    accumulator.instagramProfileVisits += value.instagramProfileVisits;
    accumulator.newAudience += value.newAudience;
    accumulator.audienceLoss += value.audienceLoss;
    accumulator.audienceRevenue += value.audienceRevenue;
    accumulator.revenue += value.revenue;
    accumulator.hasConversions = accumulator.hasConversions || value.hasConversions;
    accumulator.hasInstagramFollows = accumulator.hasInstagramFollows || value.hasInstagramFollows;
    accumulator.hasInstagramProfileVisits = accumulator.hasInstagramProfileVisits || value.hasInstagramProfileVisits;
    accumulator.hasNewAudience = accumulator.hasNewAudience || value.hasNewAudience;
    accumulator.hasAudienceLoss = accumulator.hasAudienceLoss || value.hasAudienceLoss;
    accumulator.hasAudienceRevenue = accumulator.hasAudienceRevenue || value.hasAudienceRevenue;
    accumulator.hasRevenue = accumulator.hasRevenue || value.hasRevenue;
    return accumulator;
  }, {
    spend: 0,
    impressions: 0,
    clicks: 0,
    conversions: 0,
    instagramFollows: 0,
    instagramProfileVisits: 0,
    newAudience: 0,
    audienceLoss: 0,
    audienceRevenue: 0,
    revenue: 0,
    hasConversions: false,
    hasInstagramFollows: false,
    hasInstagramProfileVisits: false,
    hasNewAudience: false,
    hasAudienceLoss: false,
    hasAudienceRevenue: false,
    hasRevenue: false,
  });
}

function buildWindowData(summariesByDate: Map<string, ReportSummary>, dates: string[], minimumDays: number) {
  const summaries = dates.map((date) => summariesByDate.get(date)).filter((summary): summary is ReportSummary => Boolean(summary));
  if (summaries.length < minimumDays) {
    return null;
  }

  return {
    average: averageWindowSummaries(summaries),
    totals: sumWindowValues(summaries),
    days: summaries.length,
  } satisfies WindowData;
}

type AudienceDailyAccumulator = {
  newAudience: number;
  audienceLoss: number;
  audienceRevenue: number;
  hasNewAudience: boolean;
  hasAudienceLoss: boolean;
  hasAudienceRevenue: boolean;
};

function createAudienceDailyAccumulator(): AudienceDailyAccumulator {
  return {
    newAudience: 0,
    audienceLoss: 0,
    audienceRevenue: 0,
    hasNewAudience: false,
    hasAudienceLoss: false,
    hasAudienceRevenue: false,
  };
}

function getAudienceDailyAccumulator(buckets: Map<string, AudienceDailyAccumulator>, date: string) {
  const existing = buckets.get(date);
  if (existing) {
    return existing;
  }

  const next = createAudienceDailyAccumulator();
  buckets.set(date, next);
  return next;
}

function addFiniteMetricValue(bucket: AudienceDailyAccumulator, key: 'newAudience' | 'audienceLoss' | 'audienceRevenue', value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return;
  }

  bucket[key] += value;
  if (key === 'newAudience') {
    bucket.hasNewAudience = true;
  } else if (key === 'audienceLoss') {
    bucket.hasAudienceLoss = true;
  } else {
    bucket.hasAudienceRevenue = true;
  }
}

function summarizeAudienceDailyMetrics(response: AudienceGrowthVsSpendResponse, isGlobalMarker: boolean) {
  const hasWholeSpend = response.spendStatus !== 'partial' && response.spendStatus !== 'unavailable';
  const hasWholeCash = !response.cashAvailability || response.cashAvailability.data === 'available';
  const buckets = new Map<string, AudienceDailyAccumulator>();

  response.series.forEach((series) => {
    if (series.type !== 'audience_growth' && series.type !== 'payments') {
      return;
    }

    series.data.forEach((point) => {
      const bucket = getAudienceDailyAccumulator(buckets, point.date);

      if (series.type === 'audience_growth') {
        // Marker comparisons require observed counts. The Audience report can show directional estimates.
        if (point.movementStatus && point.movementStatus !== 'exact') return;
        addFiniteMetricValue(bucket, 'newAudience', point.newAudience);
        addFiniteMetricValue(bucket, 'audienceLoss', point.audienceLoss);
        return;
      }

      if (isGlobalMarker && hasWholeCash) addFiniteMetricValue(bucket, 'audienceRevenue', point.value);
    });
  });

  return new Map(Array.from(buckets.entries()).map(([date, bucket]) => [date, {
    spendMatchesAudience: isGlobalMarker && hasWholeSpend,
    newAudience: bucket.hasNewAudience ? bucket.newAudience : null,
    audienceLoss: bucket.hasAudienceLoss ? bucket.audienceLoss : null,
    audienceRevenue: bucket.hasAudienceRevenue ? bucket.audienceRevenue : null,
  } satisfies AudienceDailyEvaluationMetrics]));
}

function applyAudienceMetricsToSummary(summary: ReportSummary, audienceMetrics: AudienceDailyEvaluationMetrics): EvaluationSummary {
  const { newAudience, audienceLoss, audienceRevenue, spendMatchesAudience } = audienceMetrics;
  const costPerNewAudience = spendMatchesAudience ? metricRatio(summary.spend, newAudience) : null;
  const audienceLeakRate = metricRatio(audienceLoss, newAudience, 100);
  const audiencePaybackRatio = spendMatchesAudience ? metricRatio(audienceRevenue, summary.spend) : null;

  return {
    ...summary,
    audienceSpendComparable: spendMatchesAudience,
    newAudience,
    costPerNewAudience,
    audienceLoss,
    audienceLeakRate,
    audienceRevenue,
    audiencePaybackRatio,
  };
}

function mergeAudienceDailyMetrics(
  summariesByDate: Map<string, ReportSummary>,
  audienceMetricsByDate: Map<string, AudienceDailyEvaluationMetrics> | undefined,
) {
  if (!audienceMetricsByDate || audienceMetricsByDate.size === 0) {
    return summariesByDate;
  }

  return new Map(Array.from(summariesByDate.entries()).map(([date, summary]) => {
    const audienceMetrics = audienceMetricsByDate.get(date);
    return [date, audienceMetrics ? applyAudienceMetricsToSummary(summary, audienceMetrics) : summary] as const;
  }));
}

async function fetchAudienceMetricsForMarker(
  service: AudienceMetricComparisonService,
  scope: AdPulseTenantScope,
  marker: EvaluationMarker,
  dateFrom: string,
  dateTo: string,
  adAccountSelectionIds?: string[],
): Promise<[string, Map<string, AudienceDailyEvaluationMetrics>]> {
  const userId = getTenantUserId(scope);
  try {
    const isGlobalMarker = isGlobalEvaluationMarker(marker);
    if (marker.subcampaignId) {
      return [marker.id, new Map()];
    }

    if (!isGlobalMarker && marker.accountId && (!adAccountSelectionIds || adAccountSelectionIds.length === 0)) {
      return [marker.id, new Map()];
    }

    const response = await service.getComparison(scope, {
      dateFrom,
      dateTo,
      ...(marker.platform ? { spendProviders: [normalizeSpendProviderFromPlatform(marker.platform)] } : {}),
      ...(!isGlobalMarker && adAccountSelectionIds && adAccountSelectionIds.length > 0 ? { adAccountIds: adAccountSelectionIds } : {}),
      ...(marker.campaignId ? { campaignIds: [marker.campaignId] } : {}),
      audienceScopeMode: isGlobalMarker ? 'all' : 'auto',
      audienceMetric: 'growth',
      groupBy: 'day',
      aggregateSpend: true,
      aggregateAudience: true,
    });

    return [marker.id, summarizeAudienceDailyMetrics(response, isGlobalMarker)];
  } catch (error) {
    logger.warn('change_marker_audience_metrics_unavailable', {
      userId,
      markerId: marker.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return [marker.id, new Map()];
  }
}

function resolveAudienceSpendAccountSelectionIds(marker: EvaluationMarker, accounts: StoredAudienceSpendAccount[]) {
  if (isGlobalEvaluationMarker(marker)) {
    return undefined;
  }

  if (!marker.platform || !marker.accountId) {
    return [];
  }

  return accounts
    .filter((account) => {
      const platform = platformDbToSlug[account.platformConnection.platform];
      return platform === marker.platform
        && account.platformConnection.status === 'CONNECTED'
        && platformAccountIdsMatch(platform, account.externalAccountId, marker.accountId);
    })
    .map((account) => account.id);
}

function countAvailableWindowDays(summariesByDate: Map<string, ReportSummary>, dates: string[]) {
  return dates.reduce((count, date) => count + (summariesByDate.has(date) ? 1 : 0), 0);
}

function resolveBestAvailableWindowCoverage(summariesByDate: Map<string, ReportSummary>, markerDate: string) {
  return evaluationWindowCandidates
    .map((candidate) => ({
      ...candidate,
      beforeDays: countAvailableWindowDays(summariesByDate, listWindowDates(markerDate, candidate.windowDays, 'before')),
      afterDays: countAvailableWindowDays(summariesByDate, listWindowDates(markerDate, candidate.windowDays, 'after')),
    }))
    .sort((left, right) => {
      const leftGap = Math.max(0, left.minimumDays - left.beforeDays) + Math.max(0, left.minimumDays - left.afterDays);
      const rightGap = Math.max(0, right.minimumDays - right.beforeDays) + Math.max(0, right.minimumDays - right.afterDays);
      if (leftGap !== rightGap) {
        return leftGap - rightGap;
      }

      const leftCoverage = left.beforeDays + left.afterDays;
      const rightCoverage = right.beforeDays + right.afterDays;
      if (rightCoverage !== leftCoverage) {
        return rightCoverage - leftCoverage;
      }

      return right.windowDays - left.windowDays;
    })[0] || null;
}

function isGlobalEvaluationMarker(marker: Pick<EvaluationMarker, 'accountId' | 'platform' | 'campaignId' | 'subcampaignId'>) {
  return marker.accountId === globalChangeMarkerAccountId
    && !marker.platform
    && !marker.campaignId
    && !marker.subcampaignId;
}

function markersShareScope(
  left: Pick<EvaluationMarker, 'accountId' | 'platform' | 'campaignId' | 'subcampaignId'>,
  right: Pick<EvaluationMarker, 'accountId' | 'platform' | 'campaignId' | 'subcampaignId'>,
) {
  if (isGlobalEvaluationMarker(left) || isGlobalEvaluationMarker(right)) {
    return true;
  }

  if (!left.platform || !right.platform || left.platform !== right.platform) {
    return false;
  }

  if (!platformAccountIdsMatch(left.platform, left.accountId, right.accountId)) {
    return false;
  }

  if (left.campaignId && right.campaignId && left.campaignId !== right.campaignId) {
    return false;
  }

  if (left.subcampaignId && right.subcampaignId && left.subcampaignId !== right.subcampaignId) {
    return false;
  }

  return true;
}

function daysBetween(left: string, right: string) {
  const leftDate = new Date(`${left}T00:00:00.000Z`).getTime();
  const rightDate = new Date(`${right}T00:00:00.000Z`).getTime();
  return Math.round(Math.abs(leftDate - rightDate) / 86400000);
}

function elapsedDaysSince(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
  const end = new Date(`${endDate}T00:00:00.000Z`).getTime();

  return Math.max(0, Math.floor((end - start) / 86400000));
}

function countOverlappingMarkers(marker: EvaluationMarker, nearbyMarkers: EvaluationMarker[], windowDays: number) {
  const markerDate = dateToString(marker.date);

  return nearbyMarkers.filter((otherMarker) => {
    if (otherMarker.id === marker.id) {
      return false;
    }

    if (!markersShareScope(marker, otherMarker)) {
      return false;
    }

    return daysBetween(markerDate, dateToString(otherMarker.date)) <= windowDays;
  }).length;
}

function hasMeaningfulWindowActivity(
  beforeWindow: WindowData,
  afterWindow: WindowData,
  type?: ChangeMarkerTypeSlug | null,
  goal: ChangeMarkerEvaluationGoal = 'standard',
) {
  const combinedSpend = beforeWindow.totals.spend + afterWindow.totals.spend;
  const combinedClicks = beforeWindow.totals.clicks + afterWindow.totals.clicks;
  const combinedConversions = (beforeWindow.totals.hasConversions ? beforeWindow.totals.conversions : 0)
    + (afterWindow.totals.hasConversions ? afterWindow.totals.conversions : 0);
  const combinedAudienceGrowth = (beforeWindow.totals.hasInstagramFollows ? beforeWindow.totals.instagramFollows : 0)
    + (afterWindow.totals.hasInstagramFollows ? afterWindow.totals.instagramFollows : 0);
  const combinedNewAudience = (beforeWindow.totals.hasNewAudience ? beforeWindow.totals.newAudience : 0)
    + (afterWindow.totals.hasNewAudience ? afterWindow.totals.newAudience : 0);
  const combinedAudienceLoss = (beforeWindow.totals.hasAudienceLoss ? beforeWindow.totals.audienceLoss : 0)
    + (afterWindow.totals.hasAudienceLoss ? afterWindow.totals.audienceLoss : 0);
  const combinedProfileVisits = (beforeWindow.totals.hasInstagramProfileVisits ? beforeWindow.totals.instagramProfileVisits : 0)
    + (afterWindow.totals.hasInstagramProfileVisits ? afterWindow.totals.instagramProfileVisits : 0);
  const combinedRevenue = (beforeWindow.totals.hasRevenue ? beforeWindow.totals.revenue : 0)
    + (afterWindow.totals.hasRevenue ? afterWindow.totals.revenue : 0);
  const combinedAudienceRevenue = (beforeWindow.totals.hasAudienceRevenue ? beforeWindow.totals.audienceRevenue : 0)
    + (afterWindow.totals.hasAudienceRevenue ? afterWindow.totals.audienceRevenue : 0);

  if (goal === 'audience_growth') {
    return combinedSpend >= 20 || combinedClicks >= 20 || combinedConversions >= 1 || combinedRevenue >= 60 || combinedAudienceRevenue >= 60 || combinedNewAudience >= 2 || combinedAudienceLoss >= 2 || combinedAudienceGrowth >= 2 || combinedProfileVisits >= 20;
  }

  if (type && budgetSensitiveTypes.has(type)) {
    return combinedSpend >= 20 || combinedClicks >= 20 || combinedConversions >= 1 || combinedRevenue >= 60 || combinedAudienceRevenue >= 60 || combinedNewAudience >= 2 || combinedAudienceGrowth >= 2 || combinedProfileVisits >= 20;
  }

  return combinedSpend >= 30 || combinedClicks >= 30 || combinedConversions >= 2 || combinedRevenue >= 100 || combinedAudienceRevenue >= 100 || combinedNewAudience >= 3 || combinedAudienceGrowth >= 3 || combinedProfileVisits >= 30;
}

function resolveEvaluationConfidence(
  beforeWindow: WindowData,
  afterWindow: WindowData,
  windowDays: number,
  overlappingMarkerCount: number,
  goal: ChangeMarkerEvaluationGoal = 'standard',
) {
  const combinedSpend = beforeWindow.totals.spend + afterWindow.totals.spend;
  const combinedClicks = beforeWindow.totals.clicks + afterWindow.totals.clicks;
  const combinedConversions = (beforeWindow.totals.hasConversions ? beforeWindow.totals.conversions : 0)
    + (afterWindow.totals.hasConversions ? afterWindow.totals.conversions : 0);
  const combinedAudienceGrowth = (beforeWindow.totals.hasInstagramFollows ? beforeWindow.totals.instagramFollows : 0)
    + (afterWindow.totals.hasInstagramFollows ? afterWindow.totals.instagramFollows : 0);
  const combinedNewAudience = (beforeWindow.totals.hasNewAudience ? beforeWindow.totals.newAudience : 0)
    + (afterWindow.totals.hasNewAudience ? afterWindow.totals.newAudience : 0);
  const combinedAudienceLoss = (beforeWindow.totals.hasAudienceLoss ? beforeWindow.totals.audienceLoss : 0)
    + (afterWindow.totals.hasAudienceLoss ? afterWindow.totals.audienceLoss : 0);
  const combinedProfileVisits = (beforeWindow.totals.hasInstagramProfileVisits ? beforeWindow.totals.instagramProfileVisits : 0)
    + (afterWindow.totals.hasInstagramProfileVisits ? afterWindow.totals.instagramProfileVisits : 0);
  const combinedRevenue = (beforeWindow.totals.hasRevenue ? beforeWindow.totals.revenue : 0)
    + (afterWindow.totals.hasRevenue ? afterWindow.totals.revenue : 0);
  const combinedAudienceRevenue = (beforeWindow.totals.hasAudienceRevenue ? beforeWindow.totals.audienceRevenue : 0)
    + (afterWindow.totals.hasAudienceRevenue ? afterWindow.totals.audienceRevenue : 0);

  let confidence = windowDays === 7 ? 0.76 : windowDays === 5 ? 0.69 : 0.62;

  if (beforeWindow.days < windowDays || afterWindow.days < windowDays) {
    confidence -= 0.08;
  }

  if (combinedClicks >= 120 || combinedSpend >= 150) {
    confidence += 0.08;
  }

  if (combinedConversions >= 6 || combinedRevenue >= 240 || combinedAudienceRevenue >= 240) {
    confidence += 0.08;
  }

  if (goal === 'audience_growth' && (combinedNewAudience >= 6 || combinedAudienceLoss >= 6 || combinedAudienceGrowth >= 6 || combinedProfileVisits >= 80)) {
    confidence += 0.08;
  }

  if (beforeWindow.totals.hasConversions && afterWindow.totals.hasConversions) {
    confidence += 0.04;
  }

  if (beforeWindow.totals.hasRevenue && afterWindow.totals.hasRevenue) {
    confidence += 0.04;
  }

  if (goal !== 'audience_growth' && combinedConversions < 2 && combinedRevenue < 80) {
    confidence -= 0.06;
  }

  if (combinedClicks < 40 && combinedSpend < 40 && combinedConversions < 2 && combinedRevenue < 80 && combinedAudienceRevenue < 80 && combinedNewAudience < 3 && combinedAudienceGrowth < 3 && combinedProfileVisits < 30) {
    confidence -= 0.12;
  }

  if (overlappingMarkerCount > 0) {
    confidence -= Math.min(0.18, overlappingMarkerCount * 0.08);
  }

  return round(Math.min(0.92, Math.max(0.25, confidence)));
}

function capitalize(value: string) {
  if (!value) {
    return value;
  }

  return `${value[0].toUpperCase()}${value.slice(1)}`;
}

type MetricSnapshot = {
  key: ChangeMarkerMetricChange['key'];
  label: string;
  beforeValue: number | null;
  afterValue: number | null;
  delta: number | null;
};

function formatSignedPercent(value: number | null) {
  if (value === null) {
    return null;
  }

  return `${value > 0 ? '+' : ''}${round(value, Math.abs(value) >= 10 ? 0 : 1)}%`;
}

function formatMetricLabel(metricKey: ChangeMarkerMetricChange['key'], label: string, capitalizeLabel = false) {
  const nextLabel = metricKey === 'clicks' || metricKey === 'conversions' || metricKey === 'spend' || metricKey === 'revenue' || metricKey === 'instagramFollows' || metricKey === 'instagramProfileVisits' || metricKey === 'newAudience' || metricKey === 'audienceLoss'
    ? `${label}/day`
    : label;

  return capitalizeLabel ? capitalize(nextLabel) : nextLabel;
}

function formatMetricValue(metricKey: ChangeMarkerMetricChange['key'], value: number | null) {
  if (value === null) {
    return 'n/a';
  }

  const precision = metricKey === 'clicks'
    ? 0
    : metricKey === 'ctr' || metricKey === 'conversionRate' || metricKey === 'audienceLeakRate'
      ? 1
      : 2;
  const rounded = round(value, precision);

  if (metricKey === 'ctr' || metricKey === 'conversionRate' || metricKey === 'audienceLeakRate') {
    return `${rounded}%`;
  }

  return metricKey === 'audiencePaybackRatio' ? `${rounded}x` : `${rounded}`;
}

function buildMetricSnapshot(
  definition: Pick<ChangeMarkerMetricChange, 'key' | 'label'>,
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
): MetricSnapshot {
  const beforeValue = beforeMetrics[definition.key] ?? null;
  const afterValue = afterMetrics[definition.key] ?? null;

  return {
    key: definition.key,
    label: definition.label,
    beforeValue,
    afterValue,
    delta: percentDelta(afterValue, beforeValue),
  };
}

function formatMetricMovement(change: ChangeMarkerMetricChange, capitalizeLabel = false) {
  const label = formatMetricLabel(change.key, change.label, capitalizeLabel);
  const beforeValue = formatMetricValue(change.key, change.beforeValue);
  const afterValue = formatMetricValue(change.key, change.afterValue);
  const delta = formatSignedPercent(change.delta);
  const direction = (change.afterValue ?? 0) >= (change.beforeValue ?? 0) ? 'rose' : 'fell';

  return `${label} ${direction} from ${beforeValue} to ${afterValue}${delta ? ` (${delta})` : ''}`;
}

function formatFlatMetric(snapshot: MetricSnapshot, capitalizeLabel = false) {
  const label = formatMetricLabel(snapshot.key, snapshot.label, capitalizeLabel);
  const beforeValue = formatMetricValue(snapshot.key, snapshot.beforeValue);
  const afterValue = formatMetricValue(snapshot.key, snapshot.afterValue);

  if (snapshot.beforeValue === null || snapshot.afterValue === null) {
    return `${label} could not be compared`;
  }

  if (snapshot.beforeValue === snapshot.afterValue) {
    return `${label} held at ${afterValue}`;
  }

  if (snapshot.delta === null) {
    return `${label} stayed limited`;
  }

  return `${label} stayed near ${afterValue} (${beforeValue} before)`;
}

function buildOverlapNote(overlappingMarkerCount: number) {
  if (overlappingMarkerCount <= 0) {
    return '';
  }

  return overlappingMarkerCount === 1
    ? ' Another logged change overlaps this read, so treat it as directional.'
    : ' Multiple logged changes overlap this read, so treat it as directional.';
}

function buildChangeOutcomeNoun(type?: ChangeMarkerTypeSlug | null) {
  switch (type) {
    case 'updated_creative':
      return 'creative change';
    case 'changed_landing_page':
      return 'landing page change';
    case 'changed_targeting':
      return 'targeting change';
    case 'increased_budget':
    case 'decreased_budget':
      return 'budget change';
    case 'changed_offer':
      return 'offer change';
    case 'paused_campaign':
      return 'pause';
    case 'resumed_campaign':
      return 'resume';
    case 'changed_bidding':
      return 'bidding change';
    default:
      return 'change';
  }
}

function isAudienceAcquisitionMetric(key: ChangeMarkerMetricChange['key']) {
  return key === 'newAudience'
    || key === 'costPerNewAudience'
    || key === 'instagramFollows'
    || key === 'costPerInstagramFollow'
    || key === 'instagramProfileVisits'
    || key === 'costPerInstagramProfileVisit';
}

function metricPriorityRank(priority: ChangeMarkerMetricChange['priority']) {
  if (priority === 'primary') {
    return 0;
  }

  if (priority === 'secondary') {
    return 1;
  }

  return 2;
}

function findStalledPrimaryMetric(
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
  type?: ChangeMarkerTypeSlug | null,
  goal: ChangeMarkerEvaluationGoal = 'standard',
  category?: ChangeMarkerCategorySlug | null,
  excludedKeys: ChangeMarkerMetricChange['key'][] = [],
) {
  return getChangeMarkerMetricDefinitions(type, goal, category)
    .filter((definition) => definition.priority === 'primary' && definition.scoreImpact && !excludedKeys.includes(definition.key))
    .map((definition) => buildMetricSnapshot(definition, beforeMetrics, afterMetrics))
    .find((snapshot) => snapshot.delta === null || Math.abs(snapshot.delta) < 10);
}

function buildStatusSummary(
  status: Exclude<ChangeMarkerEvaluation['status'], 'too_early' | 'insufficient_data'>,
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
  type?: ChangeMarkerTypeSlug | null,
  overlappingMarkerCount = 0,
  goal: ChangeMarkerEvaluationGoal = 'standard',
  category?: ChangeMarkerCategorySlug | null,
) {
  const scoreChanges = getChangeMarkerMetricChanges(beforeMetrics, afterMetrics, type, goal, category)
    .filter((change) => change.scoreImpact)
    .sort((left, right) => metricPriorityRank(left.priority) - metricPriorityRank(right.priority)
      || right.weight - left.weight
      || changeSize(right) - changeSize(left));
  const improvedChanges = scoreChanges.filter((change) => change.direction === 'improved');
  const worsenedChanges = scoreChanges.filter((change) => change.direction === 'worsened');
  const spendDelta = percentDelta(afterMetrics.spend, beforeMetrics.spend);
  const spendStayedFlat = spendDelta !== null && Math.abs(spendDelta) < 10;
  const overlapNote = buildOverlapNote(overlappingMarkerCount);
  const outcomeNoun = buildChangeOutcomeNoun(type);

  if (status === 'inconclusive') {
    const topImproved = improvedChanges[0];
    const topWorsened = worsenedChanges[0];

    if (topImproved && topWorsened) {
      return `${formatMetricMovement(topImproved, true)}, but ${formatMetricMovement(topWorsened)}, so this ${outcomeNoun} is inconclusive.${overlapNote}`;
    }

    return `Results moved in both directions, so this ${outcomeNoun} is inconclusive.${overlapNote}`;
  }

  if (status === 'neutral') {
    const topChange = scoreChanges[0];
    if (topChange) {
      const stalledPrimary = findStalledPrimaryMetric(beforeMetrics, afterMetrics, type, goal, category, [topChange.key]);

      if (topChange.direction === 'improved' && stalledPrimary) {
        return `${formatMetricMovement(topChange, true)}, but ${formatFlatMetric(stalledPrimary)}, so this ${outcomeNoun} looks neutral.${overlapNote}`;
      }

      if (spendStayedFlat && topChange.key !== 'spend') {
        const spendSnapshot = buildMetricSnapshot({ key: 'spend', label: 'spend' }, beforeMetrics, afterMetrics);
        return `${formatFlatMetric(spendSnapshot, true)} while ${formatMetricMovement(topChange)}, but not clearly enough to call this ${outcomeNoun}.${overlapNote}`;
      }

      return `${formatMetricMovement(topChange, true)}, but the main outcome metrics stayed close to baseline, so this ${outcomeNoun} looks neutral.${overlapNote}`;
    }

    const primarySnapshot = getChangeMarkerMetricDefinitions(type, goal, category)
      .filter((definition) => definition.priority === 'primary' && definition.scoreImpact)
      .map((definition) => buildMetricSnapshot(definition, beforeMetrics, afterMetrics))
      .find((snapshot) => snapshot.beforeValue !== null || snapshot.afterValue !== null);

    return primarySnapshot
      ? `${formatFlatMetric(primarySnapshot, true)}, so this ${outcomeNoun} looks neutral.${overlapNote}`
      : `Metrics stayed close to the baseline, so this ${outcomeNoun} looks neutral.${overlapNote}`;
  }

  const topAlignedChange = (status === 'improved' ? improvedChanges : worsenedChanges)[0];
  if (!topAlignedChange) {
    return status === 'improved'
      ? `This ${outcomeNoun} likely helped, but the available metric detail is limited.${overlapNote}`
      : `This ${outcomeNoun} likely hurt, but the available metric detail is limited.${overlapNote}`;
  }

  const hasNoAudiencePayback = (beforeMetrics.audiencePaybackRatio === null || beforeMetrics.audiencePaybackRatio === undefined)
    && (afterMetrics.audiencePaybackRatio === null || afterMetrics.audiencePaybackRatio === undefined);
  if (status === 'improved' && isAudienceAcquisitionMetric(topAlignedChange.key) && beforeMetrics.revenue === null && afterMetrics.revenue === null && hasNoAudiencePayback) {
    return `Audience growth improved after this ${outcomeNoun}, but revenue impact is still unclear.${overlapNote}`;
  }

  if (topAlignedChange.key === 'spend') {
    const stablePrimary = findStalledPrimaryMetric(beforeMetrics, afterMetrics, type, goal, category, ['spend']);
    return `This ${outcomeNoun} likely ${status === 'improved' ? 'helped' : 'hurt'}: ${formatMetricMovement(topAlignedChange)}${stablePrimary ? ` while ${formatFlatMetric(stablePrimary)}` : ''}.${overlapNote}`;
  }

  if (spendStayedFlat) {
    const spendSnapshot = buildMetricSnapshot({ key: 'spend', label: 'spend' }, beforeMetrics, afterMetrics);
    return `This ${outcomeNoun} likely ${status === 'improved' ? 'helped' : 'hurt'}: ${formatFlatMetric(spendSnapshot)} while ${formatMetricMovement(topAlignedChange)}.${overlapNote}`;
  }

  const supportiveAlignedChange = (status === 'improved' ? improvedChanges : worsenedChanges)
    .find((change) => change.key !== topAlignedChange.key && change.priority === 'primary');

  return supportiveAlignedChange
    ? `This ${outcomeNoun} likely ${status === 'improved' ? 'helped' : 'hurt'}: ${formatMetricMovement(topAlignedChange)} and ${formatMetricMovement(supportiveAlignedChange)}.${overlapNote}`
    : `This ${outcomeNoun} likely ${status === 'improved' ? 'helped' : 'hurt'}: ${formatMetricMovement(topAlignedChange)}.${overlapNote}`;
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function buildComparisonScopeLabel(marker: EvaluationMarker) {
  if (marker.subcampaignId) {
    return 'Sibling ad sets';
  }

  if (marker.campaignId) {
    return 'The rest of this account';
  }

  return marker.platform ? `Other ${capitalize(marker.platform)} accounts` : 'The surrounding scope';
}

function formatMagnitudePercent(value: number) {
  return `${round(Math.abs(value), Math.abs(value) >= 10 ? 0 : 1)}%`;
}

function formatMetricShift(key: ChangeMarkerMetricChange['key'], label: string, delta: number, capitalizeLabel = false) {
  const metricLabel = formatMetricLabel(key, label, capitalizeLabel);
  return `${metricLabel} ${delta >= 0 ? 'rise' : 'fall'} ${formatMagnitudePercent(delta)}`;
}

function buildBaselineSummary(
  marker: EvaluationMarker,
  status: Exclude<ChangeMarkerEvaluation['status'], 'too_early' | 'insufficient_data'>,
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
  comparisonBeforeMetrics: ReportSummary,
  comparisonAfterMetrics: ReportSummary,
  type?: ChangeMarkerTypeSlug | null,
  goal: ChangeMarkerEvaluationGoal = 'standard',
  category?: ChangeMarkerCategorySlug | null,
) {
  const comparisonScope = buildComparisonScopeLabel(marker);
  const comparisonStatus = determineChangeMarkerStatus(comparisonBeforeMetrics, comparisonAfterMetrics, type, goal, category);

  if (status === 'improved' || status === 'worsened') {
    const topChange = resolveTopImpactMetricChange(type, status, beforeMetrics, afterMetrics, goal, category);
    if (!topChange) {
      return comparisonStatus === status
        ? `${comparisonScope} moved the same way too, so some of this may be broader account movement.`
        : null;
    }

    const comparisonBeforeValue = comparisonBeforeMetrics[topChange.key] ?? null;
    const comparisonAfterValue = comparisonAfterMetrics[topChange.key] ?? null;
    if (comparisonBeforeValue === null && comparisonAfterValue === null) {
      return null;
    }

    const comparisonDelta = percentDelta(comparisonAfterValue, comparisonBeforeValue);

    if (comparisonDelta === null) {
      return null;
    }

    if (Math.abs(comparisonDelta) < 10 || comparisonStatus === 'neutral') {
      return `${comparisonScope} stayed flatter on ${formatMetricLabel(topChange.key, topChange.label)}, which makes this move stand out more.`;
    }

    const movedSameWay = comparisonDelta > 0 === (topChange.afterValue ?? 0) > (topChange.beforeValue ?? 0);

    return movedSameWay && comparisonStatus === status
      ? `${comparisonScope} also saw ${formatMetricShift(topChange.key, topChange.label, comparisonDelta)}, so some of this may be broader scope movement.`
      : `${comparisonScope} moved the other way on ${formatMetricLabel(topChange.key, topChange.label)}, which makes this change look more specific.`;
  }

  if (status === 'inconclusive' && comparisonStatus === 'inconclusive') {
    return `${comparisonScope} was inconclusive too, so avoid treating this as a clean change-specific effect.`;
  }

  if (status === 'neutral' && (comparisonStatus === 'improved' || comparisonStatus === 'worsened')) {
    return `${comparisonScope} moved more than this scope, so the change did not stand out clearly.`;
  }

  return null;
}

function buildTooEarlyReadinessSummary(elapsedPostChangeDays: number, requiredPostChangeDays: number) {
  const remainingDays = Math.max(1, requiredPostChangeDays - elapsedPostChangeDays);
  return `Too early to judge. Needs ~${remainingDays} more full reporting ${pluralize(remainingDays, 'day')}.`;
}

function buildWindowCoverageReadinessSummary(
  beforeDays: number,
  afterDays: number,
  minimumDays: number,
  windowDays: number,
) {
  return `Consistent reporting only covers ${beforeDays}/${windowDays} days before and ${afterDays}/${windowDays} after the change; this read needs at least ${minimumDays} reporting days on each side.`;
}

function buildLowActivityReadinessSummary(beforeWindow: WindowData, afterWindow: WindowData) {
  const combinedClicks = beforeWindow.totals.clicks + afterWindow.totals.clicks;
  const combinedConversions = (beforeWindow.totals.hasConversions ? beforeWindow.totals.conversions : 0)
    + (afterWindow.totals.hasConversions ? afterWindow.totals.conversions : 0);
  const combinedSpend = round(beforeWindow.totals.spend + afterWindow.totals.spend);
  const combinedAudienceGrowth = (beforeWindow.totals.hasInstagramFollows ? beforeWindow.totals.instagramFollows : 0)
    + (afterWindow.totals.hasInstagramFollows ? afterWindow.totals.instagramFollows : 0);
  const combinedNewAudience = (beforeWindow.totals.hasNewAudience ? beforeWindow.totals.newAudience : 0)
    + (afterWindow.totals.hasNewAudience ? afterWindow.totals.newAudience : 0);
  const combinedAudienceLoss = (beforeWindow.totals.hasAudienceLoss ? beforeWindow.totals.audienceLoss : 0)
    + (afterWindow.totals.hasAudienceLoss ? afterWindow.totals.audienceLoss : 0);
  const evidenceParts = [
    `${combinedClicks} clicks`,
    `${round(combinedConversions)} conversions`,
    combinedNewAudience > 0 ? `${round(combinedNewAudience)} new audience` : null,
    combinedAudienceLoss > 0 ? `${round(combinedAudienceLoss)} audience loss` : null,
    combinedAudienceGrowth > 0 ? `${round(combinedAudienceGrowth)} audience-growth results` : null,
    `${combinedSpend} spend`,
  ].filter((part): part is string => Boolean(part));
  const evidenceSummary = evidenceParts.length === 1
    ? evidenceParts[0]
    : `${evidenceParts.slice(0, -1).join(', ')}, and ${evidenceParts[evidenceParts.length - 1]}`;

  return `Only ${evidenceSummary} landed across the comparison window, so the result is still too thin to trust.`;
}

function buildEvaluationAction(
  status: ChangeMarkerEvaluation['status'],
  options: {
    overlappingMarkerCount?: number;
    usesPartialData?: boolean;
    postChangeDays?: number;
    reason?: 'too_early' | 'coverage' | 'volume';
  } = {},
) {
  const overlapCount = options.overlappingMarkerCount || 0;

  switch (status) {
    case 'improved':
      return options.usesPartialData || overlapCount > 0
        ? 'Keep this running, but wait for the next full reporting day before you scale it harder.'
        : 'Keep this running and confirm it again on the next full reporting day before scaling harder.';
    case 'worsened':
      return overlapCount > 0
        ? 'Untangle the overlapping edits first and start by reviewing or reverting this change.'
        : 'Review or revert this change before making bigger budget moves elsewhere.';
    case 'inconclusive':
      return 'Hold budgets steady and isolate the next test before you scale or revert anything.';
    case 'neutral':
      return 'Leave this in place for now and review it again after more delivery lands.';
    case 'too_early':
      return 'Wait for more post-change reporting days before calling this one.';
    case 'insufficient_data':
      if (options.reason === 'coverage') {
        return 'Wait for cleaner reporting coverage on both sides of the change before calling it.';
      }

      if (options.reason === 'volume') {
        return 'Wait for more clicks, spend, or conversions before judging this change.';
      }

      return options.postChangeDays !== undefined && options.postChangeDays < 3
        ? 'Wait for more post-change reporting days before calling this one.'
        : 'Wait for more clicks, spend, or conversions before judging this change.';
    default:
      return null;
  }
}

export class ChangeMarkerEvaluationService {
  constructor(
    private readonly prismaClient: typeof prisma = prisma,
    private readonly audienceMetricService: AudienceMetricComparisonService = audienceGrowthVsSpendService,
  ) {}

  // This intentionally uses short deterministic windows and cautious wording.
  // It is meant to support lightweight "what changed" context today and to feed
  // future insight surfaces later without implying causal certainty.
  async evaluateMarkers(scope: AdPulseTenantScope, markers: EvaluationMarker[], options: { asOfDate?: Date; history?: ReportHistoryReader } = {}): Promise<Map<string, ChangeMarkerEvaluation>> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const evaluations = new Map<string, ChangeMarkerEvaluation>();

    if (markers.length === 0) {
      return evaluations;
    }

    const sortedDates = markers.map((marker) => dateToString(marker.date)).sort();
    const fetchStart = shiftDateString(sortedDates[0], -7);
    const fetchEnd = shiftDateString(sortedDates[sortedDates.length - 1], 7);
    const asOfDate = options.asOfDate
      ? dateToString(options.asOfDate)
      : shiftDateString(dateToString(new Date()), -1);
    const reportConfigClient = (this.prismaClient as typeof prisma & { reportConfig?: typeof prisma.reportConfig }).reportConfig;
    const adAccountClient = (this.prismaClient as typeof prisma & { adAccount?: typeof prisma.adAccount }).adAccount;
    const [reportRuns, platformConnections, storedMarkers, reportConfig, audienceSpendAccounts] = await Promise.all([
      (options.history ?? new ReportHistoryReader(this.prismaClient, resolvedScope)).listDailyRuns({ start: fetchStart, end: fetchEnd }),
      this.prismaClient.platformConnection.findMany({
        where: tenantWhere(resolvedScope),
        select: { platform: true, status: true },
      }),
      this.prismaClient.changeMarker.findMany({
        where: {
          ...tenantWhere(resolvedScope),
          date: {
            gte: toUtcDate(fetchStart),
            lte: toUtcDate(fetchEnd, true),
          },
        },
        select: {
          id: true,
          accountId: true,
          platform: true,
          campaignId: true,
          subcampaignId: true,
          date: true,
        },
      }),
      reportConfigClient?.findUnique
        ? reportConfigClient.findUnique({
            where: { workspaceId: resolvedScope.workspaceId },
            select: { funnelType: true, primaryKpi: true },
          })
        : Promise.resolve(null),
      adAccountClient?.findMany
        ? adAccountClient.findMany({
            where: {
              ...tenantWhere(resolvedScope),
              isSelected: true,
              status: 'ACTIVE',
              platformConnection: {
                status: 'CONNECTED',
              },
            },
            select: {
              id: true,
              externalAccountId: true,
              platformConnection: {
                select: {
                  platform: true,
                  status: true,
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);
    const interpretation = resolveAccountInterpretation(reportConfig as { funnelType?: unknown; primaryKpi?: unknown } | null);
    const evaluationGoal: ChangeMarkerEvaluationGoal = interpretation.audienceBuildingMode || interpretation.engagementSignalsCountAsSuccess
      ? 'audience_growth'
      : 'standard';
    const audienceMetricsByMarkerId = evaluationGoal === 'audience_growth'
      ? new Map(await Promise.all(markers.map((marker) => fetchAudienceMetricsForMarker(
          this.audienceMetricService,
          resolvedScope,
          marker,
          fetchStart,
          fetchEnd,
          resolveAudienceSpendAccountSelectionIds(marker, audienceSpendAccounts as unknown as StoredAudienceSpendAccount[]),
        ))))
      : new Map<string, Map<string, AudienceDailyEvaluationMetrics>>();
    const nextTurn = createTurns();
    const dailyReports: DailyReport[] = [];
    for (const reportRun of reportRuns) {
      await nextTurn();
      const sourceRows = mergeStoredReportRows(withoutIncompleteAccounts(reportRun));
      dailyReports.push({ date: dateToString(reportRun.periodStart), createdAt: reportRun.createdAt, isComplete: isCompleteDailySnapshot(reportRun), sourceRows });
    }
    const connectedPlatforms = Array.from(new Set(
      (platformConnections as unknown as StoredPlatformConnection[])
        .filter((connection) => connection.status === 'CONNECTED')
        .map((connection) => platformDbToSlug[connection.platform]),
    ));
    const platformActivityDates = selectPlatformActivityDates(dailyReports);
    const nearbyMarkers = Array.from(new Map<string, EvaluationMarker>([
      ...((storedMarkers as Array<{
        id: string;
        accountId: string;
        platform: keyof typeof platformDbToSlug | null;
        campaignId: string | null;
        subcampaignId: string | null;
        date: Date;
      }>).map((storedMarker) => [storedMarker.id, {
        id: storedMarker.id,
        accountId: storedMarker.accountId,
        platform: platformToChangeMarkerSlug(storedMarker.platform) || null,
        campaignId: storedMarker.campaignId,
        subcampaignId: storedMarker.subcampaignId,
        date: storedMarker.date,
      }] as const)),
      ...markers.map((marker) => [marker.id, marker] as const),
    ]).values());

    for (const marker of markers) {
      await nextTurn();
      const markerDate = dateToString(marker.date);
      const elapsedPostChangeDays = elapsedDaysSince(markerDate, asOfDate);
      const requiredPostChangeDays = minimumPostChangeDaysForEvaluation;
      const platformCoverage = buildPlatformCoverage(marker, connectedPlatforms, platformActivityDates);
      const summariesByDate = mergeAudienceDailyMetrics(
        selectDailySummaries(dailyReports, (row) => rowMatchesMarkerBaseScope(row, marker), (row) => rowMatchesMarker(row, marker)),
        audienceMetricsByMarkerId.get(marker.id),
      );
      const comparisonSummariesByDate = selectDailySummaries(dailyReports, (row) => rowMatchesComparisonBaseScope(row, marker), (row) => rowMatchesComparisonScope(row, marker));
      const scopedDates = Array.from(summariesByDate.keys()).sort();
      const latestScopedReportDate = scopedDates.at(-1) || null;
      const postChangeDays = scopedDates.filter((date) => date > markerDate).length;
      const setMarkerEvaluation = (evaluation: ChangeMarkerEvaluation) => {
        evaluations.set(marker.id, {
          ...evaluation,
          experimentState: deriveChangeExperimentState(evaluation),
          readiness: resolveChangeEvaluationReadiness({
            marker,
            evaluation,
            elapsedPostChangeDays,
            postChangeActiveDays: postChangeDays,
            goal: evaluationGoal,
          }),
        });
      };

      if (!latestScopedReportDate) {
        setMarkerEvaluation({
          markerId: marker.id,
          status: 'insufficient_data',
          summary: 'Not enough historical data around this change to evaluate it yet.',
          action: buildEvaluationAction('insufficient_data', { reason: 'coverage' }),
          baselineSummary: null,
          readinessSummary: 'No scoped daily reports are available around this change yet.',
          beforeMetrics: null,
          afterMetrics: null,
          platformCoverage,
          windowDays: null,
          beforeDays: null,
          afterDays: null,
          usesPartialData: false,
          overlappingMarkerCount: 0,
          confidence: 0.25,
        });
        continue;
      }

      if (elapsedPostChangeDays < requiredPostChangeDays) {
        const readinessSummary = buildTooEarlyReadinessSummary(elapsedPostChangeDays, requiredPostChangeDays);
        setMarkerEvaluation({
          markerId: marker.id,
          status: 'too_early',
          summary: readinessSummary,
          action: buildEvaluationAction('too_early', { postChangeDays, reason: 'too_early' }),
          baselineSummary: null,
          readinessSummary,
          beforeMetrics: null,
          afterMetrics: null,
          platformCoverage,
          windowDays: null,
          beforeDays: null,
          afterDays: null,
          usesPartialData: false,
          overlappingMarkerCount: 0,
          confidence: 0.24,
        });
        continue;
      }

      let selectedWindow: EvaluationWindowCandidate | null = null;
      let beforeWindow: WindowData | null = null;
      let afterWindow: WindowData | null = null;

      for (const windowCandidate of evaluationWindowCandidates) {
        const beforeDates = listWindowDates(markerDate, windowCandidate.windowDays, 'before');
        const afterDates = listWindowDates(markerDate, windowCandidate.windowDays, 'after');
        const nextBeforeWindow = buildWindowData(summariesByDate, beforeDates, windowCandidate.minimumDays);
        const nextAfterWindow = buildWindowData(summariesByDate, afterDates, windowCandidate.minimumDays);

        if (!nextBeforeWindow || !nextAfterWindow) {
          continue;
        }

        selectedWindow = windowCandidate;
        beforeWindow = nextBeforeWindow;
        afterWindow = nextAfterWindow;
        break;
      }

      if (selectedWindow === null || beforeWindow === null || afterWindow === null) {
        const coverage = resolveBestAvailableWindowCoverage(summariesByDate, markerDate);
        setMarkerEvaluation({
          markerId: marker.id,
          status: 'insufficient_data',
          summary: 'Not enough consistent daily data around this change to compare before vs after.',
          action: buildEvaluationAction('insufficient_data', { postChangeDays, reason: 'coverage' }),
          baselineSummary: null,
          readinessSummary: coverage
            ? buildWindowCoverageReadinessSummary(coverage.beforeDays, coverage.afterDays, coverage.minimumDays, coverage.windowDays)
            : 'Consistent daily reporting is still too patchy around this change to compare both sides cleanly.',
          beforeMetrics: null,
          afterMetrics: null,
          platformCoverage,
          windowDays: null,
          beforeDays: null,
          afterDays: null,
          usesPartialData: false,
          overlappingMarkerCount: 0,
          confidence: 0.28,
        });
        continue;
      }

      const resolvedWindow = selectedWindow.windowDays;
      const resolvedBeforeWindow = beforeWindow;
      const resolvedAfterWindow = afterWindow;
      const usesPartialData = resolvedBeforeWindow.days < resolvedWindow || resolvedAfterWindow.days < resolvedWindow;
      const overlappingMarkerCount = countOverlappingMarkers(marker, nearbyMarkers, resolvedWindow);

      if (!hasMeaningfulWindowActivity(resolvedBeforeWindow, resolvedAfterWindow, marker.type, evaluationGoal)) {
        setMarkerEvaluation({
          markerId: marker.id,
          status: 'insufficient_data',
          summary: 'Activity was too low around this change to draw a reliable before-vs-after read.',
          action: buildEvaluationAction('insufficient_data', { postChangeDays, reason: 'volume' }),
          baselineSummary: null,
          readinessSummary: buildLowActivityReadinessSummary(resolvedBeforeWindow, resolvedAfterWindow),
          beforeMetrics: resolvedBeforeWindow.average,
          afterMetrics: resolvedAfterWindow.average,
          platformCoverage,
          windowDays: resolvedWindow,
          beforeDays: resolvedBeforeWindow.days,
          afterDays: resolvedAfterWindow.days,
          usesPartialData,
          overlappingMarkerCount,
          confidence: 0.34,
        });
        continue;
      }

      const status = determineChangeMarkerStatus(resolvedBeforeWindow.average, resolvedAfterWindow.average, marker.type, evaluationGoal, marker.category);
      const comparisonBeforeDates = listWindowDates(markerDate, resolvedWindow, 'before');
      const comparisonAfterDates = listWindowDates(markerDate, resolvedWindow, 'after');
      const comparisonBeforeWindow = buildWindowData(comparisonSummariesByDate, comparisonBeforeDates, selectedWindow.minimumDays);
      const comparisonAfterWindow = buildWindowData(comparisonSummariesByDate, comparisonAfterDates, selectedWindow.minimumDays);
      const baselineSummary = comparisonBeforeWindow
        && comparisonAfterWindow
        && hasMeaningfulWindowActivity(comparisonBeforeWindow, comparisonAfterWindow, marker.type, evaluationGoal)
        ? buildBaselineSummary(
            marker,
            status,
            resolvedBeforeWindow.average,
            resolvedAfterWindow.average,
            comparisonBeforeWindow.average,
            comparisonAfterWindow.average,
            marker.type,
            evaluationGoal,
            marker.category,
          )
        : null;
      setMarkerEvaluation({
        markerId: marker.id,
        status,
        summary: buildStatusSummary(status, resolvedBeforeWindow.average, resolvedAfterWindow.average, marker.type, overlappingMarkerCount, evaluationGoal, marker.category),
        action: buildEvaluationAction(status, { overlappingMarkerCount, usesPartialData }),
        baselineSummary,
        readinessSummary: null,
        beforeMetrics: resolvedBeforeWindow.average,
        afterMetrics: resolvedAfterWindow.average,
        platformCoverage,
        windowDays: resolvedWindow,
        beforeDays: resolvedBeforeWindow.days,
        afterDays: resolvedAfterWindow.days,
        usesPartialData,
        overlappingMarkerCount,
        confidence: resolveEvaluationConfidence(resolvedBeforeWindow, resolvedAfterWindow, resolvedWindow, overlappingMarkerCount, evaluationGoal),
      });
    }

    return evaluations;
  }
}
