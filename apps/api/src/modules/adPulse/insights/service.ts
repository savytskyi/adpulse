import { readPartialMetrics } from '../reportMetricPolicy';
import { createHash } from 'node:crypto';
import { buildFxRateLookupKey, FxRateService } from '../money/fxRateService';
import { normalizeCurrency } from '../money/reportCurrency';
import { CANONICAL_ATTRIBUTION_MODEL } from '../attribution/attributionModels';
import { accountsMissingAdMetrics, FINANCIAL_DEFINITIONS_VERSION, hasPartialDataWarning } from '../reportContract/reportProvenance';
import { ReportHistoryReader } from '../reportData/reportHistoryReader';
import { isCompleteDailySnapshot } from '../reportData/reportRunEligibility';
import { isSettledSnapshot } from '../reportContract/snapshotRefreshPolicy';
import { buildScopeWarnings, resolveReportScope } from '../reportData/reportScope';
import { extractStoredReportSummary } from '../reportData/storedRuns';
import { filterReportableAccounts, isSyntheticConnection } from '../syntheticData/syntheticData';
import { resolveMoneyCurrency } from '../money/reportCurrency';
import { buildReportingCalendarWarnings } from '../reportContract/reportDataWarnings';
import { readOptionalReportRange } from '../reportContract/reportDateRange';
import prisma from '../../../lib/database';
import { createTurns, runInTurns } from '../../../lib/eventLoopTurns';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { ChangeMarkerEvaluationService } from './changeMarkers/changeMarkerEvaluation';
import {
  buildInsightRelatedChange,
  scoreChangeInfluence,
  shouldShowRelatedChange,
  type ChangeCurrentSignal,
  type EvaluatedChangeMarkerForInfluence,
  type InsightRelatedChange,
} from './changeMarkers/changeMarkerInfluence';
import { changeSize, resolveTopImpactMetricChange } from './changeMarkers/changeMarkerImpact';
import { changeMarkerTypeDbToSlug, getChangeMarkerTypeLabel, normalizeChangeMarkerCategory, platformToChangeMarkerSlug, type ChangeMarkerMetricKey } from './changeMarkers/changeMarkerTypes';
import { ReportMetricBackfillService } from '../reportData/metricRowBackfillService';
import { resolveReportRanges } from '../reportContract/reportRanges';
import { isSupportedAdPlatform } from '../adMetrics/platformCatalog';
import { resolveAccountInterpretation, resolveObservedAccountInterpretation } from '../adMetrics/accountInterpretation';
import { buildAccountScopeKey } from '../adMetrics/scopeKeys';
import { platformDbToSlug, type AdPlatformSlug, type DateRange, type ReportingProvenance, type ReportSummary } from '../types';
import { buildInsightsBrief } from './formatters';
import { getEffectiveInsightPriorityGroup, getInsightPriorityGroup, getInsightStatusLabel, insightPriorityRank, isInsightAlreadyStopped } from './classification';
import { analyzeInsightsInSteps } from './pipeline';
import { mergeRelatedInsights } from './narrative';
import { applyInsightPriority, compareInsightsByPriority } from './priority';
import { decorateInsightsResponse } from './prioritization';
import { resolveInsightEntityLabel } from './presentation';
import { buildGlobalRecommendation } from './globalRecommendation';
import { applyCampaignRolesToInsights, buildCampaignRoleModel } from './campaignRoleModel';
import { DailyInsightSnapshotService } from './snapshotService';
import {
  collectScopedCampaignAccountKeys,
  getReportRunDate,
  reportRunNeedsMetricBackfill,
  selectLatestScopedDailyRuns,
} from './reportRunUtils';
import { chooseSeverity, filterTopInsights, makeGroupedInsights } from './ruleUtils';
import { insightsConfig } from './config';
import type { DailyInsight, DailyInsightsResponse, DailyMetricRow, InsightMetricName, InsightMetrics } from './types';
import { dayCount, percentDelta, shiftDateString, toUtcDate } from './math';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope, tenantWhere } from '../workspace/workspaceTenant';

const markerMetricNames: InsightMetricName[] = ['spend', 'impressions', 'clicks', 'conversions', 'instagramFollows', 'instagramProfileVisits', 'revenue', 'ctr', 'cpc', 'cpa', 'costPerInstagramFollow', 'costPerInstagramProfileVisit', 'conversionRate', 'roas'];
const changeMarkerInsightLookbackDays = 7;
const changeMarkerMemoryLookbackDays = 45;
const emptyResolvedAccountScopeSnapshotKey = '__empty_account_scope__';

const changeMarkerMetricKeySet = new Set<ChangeMarkerMetricKey>([
  'conversions',
  'conversionRate',
  'revenue',
  'roas',
  'cpa',
  'ctr',
  'cpc',
  'clicks',
  'spend',
  'instagramFollows',
  'costPerInstagramFollow',
  'instagramProfileVisits',
  'costPerInstagramProfileVisit',
  'newAudience',
  'costPerNewAudience',
  'audienceLoss',
  'audienceLeakRate',
  'audiencePaybackRatio',
]);

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

function toStoredAccountScopeKey(scopeKey: string): string {
  const separatorIndex = scopeKey.indexOf(':');
  if (separatorIndex <= 0 || separatorIndex >= scopeKey.length - 1) {
    return scopeKey;
  }

  return buildAccountScopeKey({
    platform: scopeKey.slice(0, separatorIndex).toUpperCase(),
    accountId: scopeKey.slice(separatorIndex + 1),
  });
}

function toExternalAccountScopeKey(scopeKey: string): string {
  const separatorIndex = scopeKey.indexOf(':');
  if (separatorIndex <= 0 || separatorIndex >= scopeKey.length - 1) {
    return scopeKey;
  }

  const platform = scopeKey.slice(0, separatorIndex).toLowerCase();
  if (!isSupportedAdPlatform(platform)) {
    return scopeKey;
  }

  return buildAccountScopeKey({
    platform,
    accountId: scopeKey.slice(separatorIndex + 1),
  });
}

function specificityRank(level: DailyInsight['entityLevel']): number {
  return level === 'account' ? 2 : level === 'campaign' ? 1 : 0;
}

function rawPriorityGroup(insight: DailyInsight) {
  return insight.priority?.tier || insight.priorityGroup || getInsightPriorityGroup(insight.type, insight);
}

function adjustOverviewCount(
  overview: NonNullable<DailyInsightsResponse['overview']>,
  group: ReturnType<typeof rawPriorityGroup>,
  insight: DailyInsight,
  direction: 1 | -1,
) {
  switch (group) {
    case 'fix_now':
      overview.fixNow = Math.max(0, overview.fixNow + direction);
      break;
    case 'opportunity':
      overview.opportunities = Math.max(0, overview.opportunities + direction);
      break;
    case 'watch':
      if (insight.type !== 'stable_performance') {
        overview.watch = Math.max(0, overview.watch + direction);
      }
      break;
    case 'learning':
      overview.learning = Math.max(0, overview.learning + direction);
      break;
    default:
      break;
  }
}

function refreshOverviewPriorityGroups(
  overview: DailyInsightsResponse['overview'],
  originalInsights: DailyInsight[],
  insights: DailyInsight[],
): DailyInsightsResponse['overview'] {
  if (!overview) {
    return overview;
  }

  const nextOverview = { ...overview };
  const insightsById = new Map(insights.map((insight) => [insight.id, insight]));

  originalInsights.forEach((originalInsight) => {
    const updatedInsight = insightsById.get(originalInsight.id);
    const originalGroup = rawPriorityGroup(originalInsight);

    if (!updatedInsight) {
      if (originalInsight.entityLevel === 'campaign') {
        adjustOverviewCount(nextOverview, originalGroup, originalInsight, -1);
        nextOverview.evaluatedCampaigns = Math.max(0, nextOverview.evaluatedCampaigns - 1);
      }

      return;
    }

    const effectiveGroup = getEffectiveInsightPriorityGroup(updatedInsight);

    if (originalGroup === effectiveGroup) {
      return;
    }

    adjustOverviewCount(nextOverview, originalGroup, originalInsight, -1);
    adjustOverviewCount(nextOverview, effectiveGroup, updatedInsight, 1);
  });

  return nextOverview;
}

function buildMarkerInsightMetrics(beforeMetrics: ReportSummary, afterMetrics: ReportSummary): InsightMetrics {
  return markerMetricNames.reduce<InsightMetrics>((result, metricName) => {
    result[metricName] = {
      current: afterMetrics[metricName as Exclude<keyof ReportSummary, 'partialMetrics'>] ?? null,
      baseline: beforeMetrics[metricName as Exclude<keyof ReportSummary, 'partialMetrics'>] ?? null,
      deltaPercentage: percentDelta(
        afterMetrics[metricName as Exclude<keyof ReportSummary, 'partialMetrics'>] ?? null,
        beforeMetrics[metricName as Exclude<keyof ReportSummary, 'partialMetrics'>] ?? null,
      ),
      comparison: null,
    };
    return result;
  }, {});
}

function resolveMarkerCorrelationCopy(markerTypeLabel: string, note: string | null, status: 'improved' | 'worsened', windowDays: number | null) {
  const markerContext = note ? `${markerTypeLabel.toLowerCase()} (${note})` : markerTypeLabel.toLowerCase();
  const windowLabel = windowDays ? ` over the next ${windowDays} days` : '';
  const improvedAction = windowDays
    ? `Keep this change running for ${windowDays} more days.`
    : 'Keep this change running for a few more days.';

  return {
    why: status === 'worsened'
      ? `The timing lines up with this ${markerContext} marker${windowLabel}. This is a before-and-after correlation check, not proof the change caused the drop.`
      : `The timing lines up with this ${markerContext} marker${windowLabel}. This is a before-and-after correlation check, not proof the change caused the lift.`,
    action: status === 'worsened'
      ? 'Roll back this change first.'
      : improvedAction,
  };
}

function mergeMarkerInsights(
  response: DailyInsightsResponse,
  markerInsights: DailyInsight[],
  limit?: number,
): DailyInsightsResponse {
  if (markerInsights.length === 0) {
    return response;
  }

  const mergedInsights = filterTopInsights(
    mergeRelatedInsights([...response.insights, ...markerInsights]
      .sort((left, right) => {
        const priorityDifference = compareInsightsByPriority(left, right);
        if (priorityDifference !== 0) {
          return priorityDifference;
        }

        return insightPriorityRank(getEffectiveInsightPriorityGroup(right))
          - insightPriorityRank(getEffectiveInsightPriorityGroup(left))
          || specificityRank(right.entityLevel) - specificityRank(left.entityLevel);
      })),
    limit ?? insightsConfig.maxInsights,
  );
  const summary = response.insights.length > 0
    ? response.summary
    : mergedInsights.length > 0
      ? buildInsightsBrief(mergedInsights, response.range, response.interpretation
        ? resolveAccountInterpretation(response.interpretation)
        : undefined)
      : response.summary;

  return {
    ...response,
    summary,
    brief: summary,
    insights: mergedInsights,
    groupedBySeverity: makeGroupedInsights(mergedInsights),
    meta: {
      ...response.meta,
      returnedInsights: mergedInsights.length,
    },
  };
}

function withInsightPriorityMetadata(response: DailyInsightsResponse, options: { refreshSummary?: boolean } = {}): DailyInsightsResponse {
  const originalInsights = response.insights;
  const sourceInsights = response.insights.filter((insight) => !isInsightAlreadyStopped(insight));
  const removedStoppedInsights = sourceInsights.length !== response.insights.length;
  let insights = mergeRelatedInsights(sourceInsights
    .map((insight) => applyInsightPriority(insight))
    .sort((left, right) => compareInsightsByPriority(left, right)
      || specificityRank(right.entityLevel) - specificityRank(left.entityLevel)));
  const accountDecisionSummary = buildCampaignRoleModel({
    hasFreshData: response.meta.availableDataDays > 0 && insights.length > 0,
    campaignInsights: insights.filter((insight) => insight.entityLevel === 'campaign'),
    accountInsights: insights.filter((insight) => insight.entityLevel === 'account'),
  });
  insights = applyCampaignRolesToInsights(insights, accountDecisionSummary);
  const portfolioNarrative = accountDecisionSummary.groupDecisions?.length ? accountDecisionSummary.accountNarrative : null;
  const refreshedSummary = options.refreshSummary
    ? insights.length > 0
      ? portfolioNarrative || buildInsightsBrief(
          insights,
          response.range,
          response.interpretation ? resolveAccountInterpretation(response.interpretation) : undefined,
        )
      : removedStoppedInsights
        ? 'No active campaign activity landed in this range.'
        : response.summary
    : response.summary;

  const responseWithPriority = {
    ...response,
    summary: refreshedSummary,
    brief: refreshedSummary,
    insights,
    groupedBySeverity: makeGroupedInsights(insights),
    overview: refreshOverviewPriorityGroups(response.overview, originalInsights, insights),
    globalRecommendation: buildGlobalRecommendation({
      hasFreshData: response.meta.availableDataDays > 0 && insights.length > 0,
      campaignInsights: insights.filter((insight) => insight.entityLevel === 'campaign'),
      accountInsights: insights.filter((insight) => insight.entityLevel === 'account'),
      accountDecisionSummary,
    }),
    accountDecisionSummary,
    meta: {
      ...response.meta,
      returnedInsights: insights.length,
    },
  };

  return decorateInsightsResponse(responseWithPriority);
}

async function buildChangeMarkerInsights(input: {
  prismaClient: typeof prisma;
  history: ReportHistoryReader;
  changeMarkerEvaluationService: ChangeMarkerEvaluationService;
  userId: string;
  workspaceId: string;
  currentRange: DateRange;
  requestedPlatformSet: Set<AdPlatformSlug> | null;
  selectedStoredAccountKeySet: Set<string> | null;
  accountMap: Map<string, {
    id: string;
    externalAccountId: string;
    name: string;
    platform: AdPlatformSlug;
    currency: string | null;
  }>;
  accountNameByScopeKey: Map<string, string>;
  campaignNameByScopeKey: Map<string, string>;
  subcampaignNameByScopeKey: Map<string, string>;
}): Promise<DailyInsight[]> {
  const markers = await input.prismaClient.changeMarker.findMany({
    where: {
      userId: input.userId,
      workspaceId: input.workspaceId,
      date: {
        gte: toUtcDate(shiftDateString(input.currentRange.start, -changeMarkerInsightLookbackDays)),
        lte: toUtcDate(input.currentRange.end, true),
      },
    },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });

  const scopedMarkers = markers
    .map((marker) => ({
      ...marker,
      platformSlug: platformToChangeMarkerSlug(marker.platform),
    }))
    .filter((marker) => {
      if (!marker.platformSlug) {
        return !input.requestedPlatformSet && !input.selectedStoredAccountKeySet;
      }

      if (input.requestedPlatformSet && !input.requestedPlatformSet.has(marker.platformSlug)) {
        return false;
      }

      if (!input.selectedStoredAccountKeySet) {
        return true;
      }

      return input.selectedStoredAccountKeySet.has(
        buildAccountScopeKey({ platform: marker.platformSlug, accountId: marker.accountId }),
      );
    });

  if (scopedMarkers.length === 0) {
    return [];
  }

  const evaluations = await input.changeMarkerEvaluationService.evaluateMarkers(
    { userId: input.userId, workspaceId: input.workspaceId },
      scopedMarkers.map((marker) => ({
        id: marker.id,
        accountId: marker.accountId,
        platform: marker.platformSlug,
        campaignId: marker.campaignId,
        subcampaignId: marker.subcampaignId,
        date: marker.date,
        type: changeMarkerTypeDbToSlug[marker.type],
        category: normalizeChangeMarkerCategory(marker.category),
      })),
      { history: input.history },
    );

  const insights: DailyInsight[] = [];

  scopedMarkers.forEach((marker) => {
    const evaluation = evaluations.get(marker.id);
    const markerType = changeMarkerTypeDbToSlug[marker.type];
    if (
      !evaluation
      || (evaluation.status !== 'improved' && evaluation.status !== 'worsened')
      || !evaluation.beforeMetrics
      || !evaluation.afterMetrics
      || !marker.platformSlug
    ) {
      return;
    }

    const markerCategory = normalizeChangeMarkerCategory(marker.category);
    const topChange = resolveTopImpactMetricChange(markerType, evaluation.status, evaluation.beforeMetrics, evaluation.afterMetrics, 'standard', markerCategory);
    if (!topChange) {
      return;
    }

    const accountScopeKey = buildAccountScopeKey({ platform: marker.platformSlug, accountId: marker.accountId });
    const mappedAccount = input.accountMap.get(accountScopeKey);
    const accountId = mappedAccount?.id || accountScopeKey;
    const accountName = mappedAccount?.name || input.accountNameByScopeKey.get(accountScopeKey) || null;
    const markerTypeLabel = getChangeMarkerTypeLabel(markerType);
    let entityLevel: DailyInsight['entityLevel'] = 'account';
    let entityId = accountId;
    let entityName = accountName || 'Account-wide';
    let parentCampaignId: string | null = null;
    let parentCampaignName: string | null = null;

    if (marker.subcampaignId) {
      entityLevel = 'adset';
      entityId = marker.subcampaignId;
      entityName = input.subcampaignNameByScopeKey.get(`${accountScopeKey}:${marker.subcampaignId}`) || marker.note || markerTypeLabel;
      parentCampaignId = marker.campaignId;
      parentCampaignName = marker.campaignId
        ? input.campaignNameByScopeKey.get(`${accountScopeKey}:${marker.campaignId}`) || null
        : null;
    } else if (marker.campaignId) {
      entityLevel = 'campaign';
      entityId = marker.campaignId;
      entityName = input.campaignNameByScopeKey.get(`${accountScopeKey}:${marker.campaignId}`) || marker.note || markerTypeLabel;
    }

    const confidence = evaluation.confidence;
    const score = Math.max(
      55,
      Math.min(
        96,
        Math.round(
          (evaluation.status === 'worsened' ? 52 : 44)
          + topChange.weight * 6
          + Math.min(changeSize(topChange), 40) * 0.2
          + confidence * 10,
        ),
      ),
    );
    const copy = resolveMarkerCorrelationCopy(markerTypeLabel, marker.note, evaluation.status, evaluation.windowDays);

    insights.push(applyInsightPriority({
      id: `change_${evaluation.status}:${marker.id}`,
      type: evaluation.status === 'worsened' ? 'change_worsened' : 'change_improved',
      severity: chooseSeverity(score),
      score,
      confidence,
      statusLabel: getInsightStatusLabel(evaluation.status === 'worsened' ? 'change_worsened' : 'change_improved'),
      priorityGroup: getInsightPriorityGroup(evaluation.status === 'worsened' ? 'change_worsened' : 'change_improved'),
      platform: marker.platformSlug,
      entityLevel,
      entityLabel: resolveInsightEntityLabel(marker.platformSlug, entityLevel),
      entityId,
      entityName,
      ...(parentCampaignId ? { parentCampaignId } : {}),
      ...(parentCampaignName ? { parentCampaignName } : {}),
      accountId,
      accountName,
      observedAt: marker.date.toISOString().slice(0, 10),
      currency: mappedAccount?.currency || null,
      whatHappened: evaluation.summary,
      why: copy.why,
      action: copy.action,
      metrics: buildMarkerInsightMetrics(evaluation.beforeMetrics, evaluation.afterMetrics),
    }));
  });

  return insights;
}

async function loadEvaluatedChangeMemoryMarkers(input: {
  prismaClient: typeof prisma;
  history: ReportHistoryReader;
  changeMarkerEvaluationService: ChangeMarkerEvaluationService;
  userId: string;
  workspaceId: string;
  currentRange: DateRange;
  requestedPlatformSet: Set<AdPlatformSlug> | null;
  selectedAccountScopeKeySet: Set<string> | null;
}): Promise<EvaluatedChangeMarkerForInfluence[]> {
  const markers = await input.prismaClient.changeMarker.findMany({
    where: {
      userId: input.userId,
      workspaceId: input.workspaceId,
      date: {
        gte: toUtcDate(shiftDateString(input.currentRange.end, -changeMarkerMemoryLookbackDays)),
        lte: toUtcDate(input.currentRange.end, true),
      },
    },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });

  const scopedMarkers = markers
    .map((marker) => ({
      ...marker,
      platformSlug: platformToChangeMarkerSlug(marker.platform),
      typeSlug: changeMarkerTypeDbToSlug[marker.type],
    }))
    .filter((marker) => {
      if (!marker.platformSlug) {
        return true;
      }

      if (input.requestedPlatformSet && !input.requestedPlatformSet.has(marker.platformSlug)) {
        return false;
      }

      if (!input.selectedAccountScopeKeySet) {
        return true;
      }

      return input.selectedAccountScopeKeySet.has(
        buildAccountScopeKey({ platform: marker.platformSlug, accountId: marker.accountId }),
      );
    });

  if (scopedMarkers.length === 0) {
    return [];
  }

  const evaluations = await input.changeMarkerEvaluationService.evaluateMarkers(
    { userId: input.userId, workspaceId: input.workspaceId },
    scopedMarkers.map((marker) => ({
      id: marker.id,
      accountId: marker.accountId,
      platform: marker.platformSlug,
      campaignId: marker.campaignId,
      subcampaignId: marker.subcampaignId,
      date: marker.date,
      type: marker.typeSlug,
      category: normalizeChangeMarkerCategory(marker.category),
    })),
    { history: input.history },
  );

  return scopedMarkers.map((marker) => ({
    id: marker.id,
    accountId: marker.accountId,
    platform: marker.platformSlug,
    campaignId: marker.campaignId,
    subcampaignId: marker.subcampaignId,
    date: marker.date,
    type: marker.typeSlug,
    category: normalizeChangeMarkerCategory(marker.category),
    note: marker.note,
    evaluation: evaluations.get(marker.id) || null,
  }));
}

async function safeLoadEvaluatedChangeMemoryMarkers(input: Parameters<typeof loadEvaluatedChangeMemoryMarkers>[0]) {
  try {
    return await loadEvaluatedChangeMemoryMarkers(input);
  } catch (error) {
    logger.warn('change_memory_evaluation_failed', {
      userId: input.userId,
      error,
    });
    return [];
  }
}

function ensureSentence(value: string) {
  const trimmed = value.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function appendContextSentence(value: string, sentence: string | null | undefined) {
  if (!sentence?.trim()) {
    return value;
  }

  const normalized = value.trim();
  const nextSentence = ensureSentence(sentence);
  const comparable = nextSentence.toLowerCase().replace(/[.!?]$/, '');

  if (normalized.toLowerCase().includes(comparable)) {
    return normalized;
  }

  return `${ensureSentence(normalized)} ${nextSentence}`;
}

function resolveInsightCurrentSignal(insight: DailyInsight): ChangeCurrentSignal {
  if (insight.type === 'scaling_opportunity' || insight.type === 'positive_spike' || insight.type === 'change_improved') {
    return 'positive';
  }

  if (
    insight.type === 'performance_drop'
    || insight.type === 'wasted_spend'
    || insight.type === 'cost_increase'
    || insight.type === 'engagement_drop'
    || insight.type === 'traffic_quality_issue'
    || insight.type === 'change_worsened'
  ) {
    return 'negative';
  }

  if (insight.type === 'early_learning') {
    return 'learning';
  }

  return 'neutral';
}

function isChangeMarkerMetricKey(value: string): value is ChangeMarkerMetricKey {
  return changeMarkerMetricKeySet.has(value as ChangeMarkerMetricKey);
}

function metricKeysFromDecisionText(value: string | null | undefined): ChangeMarkerMetricKey[] {
  const normalized = value?.toLowerCase() || '';
  const keys: ChangeMarkerMetricKey[] = [];

  if (/profile/.test(normalized)) keys.push('instagramProfileVisits', 'costPerInstagramProfileVisit');
  if (/follow|audience/.test(normalized)) keys.push('instagramFollows', 'costPerInstagramFollow', 'newAudience', 'costPerNewAudience');
  if (/ctr|click/.test(normalized)) keys.push('ctr', 'clicks', 'cpc');
  if (/conversion|cpa|lead|purchase/.test(normalized)) keys.push('conversions', 'conversionRate', 'cpa');
  if (/revenue|roas/.test(normalized)) keys.push('revenue', 'roas');
  if (/spend|budget/.test(normalized)) keys.push('spend');

  return keys;
}

function resolveInsightPrimaryMetricKeys(insight: DailyInsight): ChangeMarkerMetricKey[] {
  const fromDecisionText = metricKeysFromDecisionText(insight.primaryDecisionMetric || insight.statusLabel || insight.whatHappened);
  const fromMetrics = Object.entries(insight.metrics || {})
    .filter(([metricName]) => isChangeMarkerMetricKey(metricName))
    .sort((left, right) => Math.abs(right[1]?.deltaPercentage || 0) - Math.abs(left[1]?.deltaPercentage || 0))
    .map(([metricName]) => metricName as ChangeMarkerMetricKey)
    .slice(0, 4);

  return Array.from(new Set([...fromDecisionText, ...fromMetrics])).slice(0, 6);
}

function findRelatedChangesForInsight(
  insight: DailyInsight,
  response: DailyInsightsResponse,
  markers: EvaluatedChangeMarkerForInfluence[],
  externalAccountIdByInternalId: Map<string, string>,
) {
  if (markers.length === 0 || insight.type === 'change_improved' || insight.type === 'change_worsened') {
    return [];
  }

  const campaignId = insight.entityLevel === 'campaign'
    ? insight.entityId
    : insight.parentCampaignId || null;
  const subcampaignId = insight.entityLevel === 'adset' ? insight.entityId : null;
  const context = {
    platform: insight.platform,
    accountId: insight.accountId,
    externalAccountId: resolveInsightExternalAccountId(insight, externalAccountIdByInternalId),
    campaignId,
    subcampaignId,
    entityLevel: insight.entityLevel,
    entityId: insight.entityId,
    dateRange: response.range,
    currentSignal: resolveInsightCurrentSignal(insight),
    primaryMetricKeys: resolveInsightPrimaryMetricKeys(insight),
    attributionQuality: insight.context?.attributionQuality,
    primaryGoal: insight.context?.primaryGoal,
  };

  return markers
    .map((marker) => {
      const influence = scoreChangeInfluence(marker, context);
      const relatedChange = buildInsightRelatedChange(marker, influence);
      return relatedChange && shouldShowRelatedChange(influence) ? relatedChange : null;
    })
    .filter((relatedChange): relatedChange is InsightRelatedChange => Boolean(relatedChange))
    .sort((left, right) => right.relevanceScore - left.relevanceScore || right.date.localeCompare(left.date))
    .slice(0, 2);
}

function uniqueRelatedChanges(changes: InsightRelatedChange[], limit: number) {
  const seen = new Set<string>();
  const result: InsightRelatedChange[] = [];

  changes.forEach((change) => {
    if (seen.has(change.markerId)) {
      return;
    }

    seen.add(change.markerId);
    result.push(change);
  });

  return result.slice(0, limit);
}

function applyChangeMemoryToResponse(
  response: DailyInsightsResponse,
  markers: EvaluatedChangeMarkerForInfluence[],
  externalAccountIdByInternalId: Map<string, string>,
): DailyInsightsResponse {
  if (markers.length === 0 || response.insights.length === 0) {
    return response;
  }

  const insights = response.insights.map((insight) => {
    const relatedChanges = findRelatedChangesForInsight(insight, response, markers, externalAccountIdByInternalId);
    if (relatedChanges.length === 0) {
      return insight;
    }

    return {
      ...insight,
      relatedChanges,
      why: appendContextSentence(insight.why, relatedChanges[0].summary),
    };
  });
  const insightsById = new Map(insights.map((insight) => [insight.id, insight]));
  const primaryInsightId = response.primaryRecommendation?.id || response.topPriority?.id || insights[0]?.id || null;
  const primaryInsight = primaryInsightId ? insightsById.get(primaryInsightId) || null : null;
  const accountRelatedChanges = uniqueRelatedChanges([
    ...(primaryInsight?.relatedChanges || []),
    ...insights.flatMap((insight) => insight.relatedChanges || []),
  ].filter((change) => change.relevanceScore >= 55), 2);
  const accountMemoryLine = accountRelatedChanges[0]?.summary || null;
  const accountDecisionSummary = response.accountDecisionSummary && accountMemoryLine
    ? {
        ...response.accountDecisionSummary,
        accountNarrative: appendContextSentence(response.accountDecisionSummary.accountNarrative, accountMemoryLine),
        supportingSignals: Array.from(new Set([
          ...response.accountDecisionSummary.supportingSignals,
          `Business memory: ${accountMemoryLine}`,
        ])).slice(0, 5),
      }
    : response.accountDecisionSummary;

  return {
    ...response,
    insights,
    groupedBySeverity: makeGroupedInsights(insights),
    ...(accountDecisionSummary ? { accountDecisionSummary } : {}),
    ...(!response.accountDecisionSummary && accountMemoryLine
      ? {
          summary: appendContextSentence(response.summary, accountMemoryLine),
          brief: appendContextSentence(response.brief, accountMemoryLine),
        }
      : {}),
  };
}

function resolveInsightsLimit(limit?: number): number | undefined {
  if (limit === undefined) {
    return undefined;
  }

  if (!Number.isInteger(limit) || limit < 1) {
    throw new BadRequestError('Limit must be a positive integer');
  }

  return limit;
}

function resolveCurrentRange(startDate?: string, endDate?: string, timezone = 'UTC'): DateRange {
  return readOptionalReportRange(startDate, endDate, 'for insights')
    || resolveReportRanges(timezone, 'YESTERDAY', 'NONE').currentRange;
}

function resolveInsightExternalAccountId(
  insight: DailyInsight,
  externalAccountIdByInternalId: Map<string, string>,
) {
  if (!insight.accountId || !insight.platform) {
    return null;
  }

  const mappedExternalAccountId = externalAccountIdByInternalId.get(insight.accountId);
  if (mappedExternalAccountId) {
    return mappedExternalAccountId;
  }

  const separatorIndex = insight.accountId.indexOf(':');
  if (separatorIndex <= 0 || separatorIndex >= insight.accountId.length - 1) {
    return null;
  }

  const scopedPlatform = insight.accountId.slice(0, separatorIndex);
  if (scopedPlatform.toLowerCase() !== insight.platform.toLowerCase()) {
    return null;
  }

  return insight.accountId.slice(separatorIndex + 1);
}

function buildSortedScopeValues<T extends string>(values: Set<T> | null): T[] | undefined {
  return values && values.size > 0 ? Array.from(values).sort() : undefined;
}

function withInsightDeliveryMetadata(
  response: DailyInsightsResponse,
  externalAccountIdByInternalId: Map<string, string>,
): DailyInsightsResponse {
  const insights = response.insights.map((insight) => ({
    ...insight,
    externalAccountId: resolveInsightExternalAccountId(insight, externalAccountIdByInternalId),
  }));
  const insightsById = new Map(insights.map((insight) => [insight.id, insight]));

  return {
    ...response,
    insights,
    groupedBySeverity: {
      critical: response.groupedBySeverity.critical.map((insight) => insightsById.get(insight.id) || insight),
      high: response.groupedBySeverity.high.map((insight) => insightsById.get(insight.id) || insight),
      medium: response.groupedBySeverity.medium.map((insight) => insightsById.get(insight.id) || insight),
      low: response.groupedBySeverity.low.map((insight) => insightsById.get(insight.id) || insight),
    },
  };
}

const rowsPerHashStep = 500;

async function hashInTurns(rows: DailyMetricRow[], settings: unknown[], nextTurn: () => Promise<void>) {
  const hash = createHash('sha256').update(JSON.stringify(settings));
  for (let start = 0; start < rows.length; start += rowsPerHashStep) {
    await nextTurn();
    hash.update(JSON.stringify(rows.slice(start, start + rowsPerHashStep)));
  }
  return hash.digest('hex');
}

export class InsightsService {
  private readonly runningAnalyses = new Map<string, Promise<DailyInsightsResponse>>();

  constructor(
    private readonly prismaClient: typeof prisma = prisma,
    private readonly reportMetricBackfillService = new ReportMetricBackfillService(),
    private readonly changeMarkerEvaluationService = new ChangeMarkerEvaluationService(),
    private readonly snapshotService = new DailyInsightSnapshotService(),
    private readonly bootstrapReportHistoryIfNeeded?: (scope: AdPulseTenantScope) => Promise<boolean>,
    private readonly fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService(),
  ) {}

  async getDailyInsights(
    scope: AdPulseTenantScope,
    input: {
      startDate?: string;
      endDate?: string;
      accountId?: string;
      accountIds?: string[];
      accountScopeKeys?: string[];
      platform?: string;
      platforms?: string[];
      limit?: number;
      debug?: boolean;
      forceFresh?: boolean;
      allowReadMaintenance?: boolean;
      persistSnapshot?: boolean;
      reportingTimezone?: string;
    } = {},
  ): Promise<DailyInsightsResponse> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);
    const requestedPlatforms = Array.from(
      new Set(
        [input.platform, ...(input.platforms || [])]
          .filter((platform): platform is string => Boolean(platform)),
      ),
    );
    const requestedAccountIds = Array.from(
      new Set(
        [input.accountId, ...(input.accountIds || [])]
          .filter((accountId): accountId is string => Boolean(accountId)),
      ),
    );

    if (requestedPlatforms.some((platform) => !isSupportedAdPlatform(platform))) {
      throw new BadRequestError('Unsupported platform');
    }

    const [reportConfig, adAccounts, user] = await Promise.all([
      this.prismaClient.reportConfig.findUnique({ where: { workspaceId: resolvedScope.workspaceId } }),
      this.prismaClient.adAccount.findMany({
        where: tenantWhere(resolvedScope),
        include: {
          platformConnection: {
            select: { platform: true, status: true, metadata: true },
          },
        },
      }),
      this.prismaClient.user?.findUnique({ where: { id: userId }, select: { preferredCurrency: true } }),
    ]);
    const currency = resolveMoneyCurrency(user?.preferredCurrency);
    const timezone = input.reportingTimezone || reportConfig?.timezone || 'UTC';
    const limit = resolveInsightsLimit(input.limit);
    const interpretation = resolveAccountInterpretation({
      funnelType: (reportConfig as { funnelType?: unknown } | null)?.funnelType,
      primaryKpi: (reportConfig as { primaryKpi?: unknown } | null)?.primaryKpi,
    });
    const currentRange = resolveCurrentRange(input.startDate, input.endDate, timezone);
    const rangeDays = dayCount(currentRange);
    const historyDays = Math.max(7, rangeDays) + insightsConfig.persistence.lookbackWindows * rangeDays;
    const fetchStart = shiftDateString(currentRange.start, -historyDays);
    const activeConnectedAccounts = filterReportableAccounts(adAccounts).filter((account) => (
      account.status === 'ACTIVE'
      && account.platformConnection.status === 'CONNECTED'
    ));
    const activeConnectedAccountScopeKeySet = new Set(
      activeConnectedAccounts.map((account) => buildAccountScopeKey({
        platform: platformDbToSlug[account.platformConnection.platform],
        accountId: account.externalAccountId,
      })),
    );
    const canMaintainReadState = input.allowReadMaintenance !== false;
    const shouldAutoBootstrapHistory = canMaintainReadState
      && !input.debug
      && limit === undefined
      && requestedAccountIds.length === 0
      && requestedPlatforms.length === 0;

    if (shouldAutoBootstrapHistory && this.bootstrapReportHistoryIfNeeded) {
      await this.bootstrapReportHistoryIfNeeded(resolvedScope);
    }

    const selectedAccounts = requestedAccountIds.length > 0
      ? activeConnectedAccounts.filter((account) => requestedAccountIds.includes(account.id))
      : [];
    const selectedAccount = selectedAccounts.length === 1 ? selectedAccounts[0] : null;

    if (requestedAccountIds.length > 0 && selectedAccounts.length !== requestedAccountIds.length) {
      throw new BadRequestError('Ad account not found');
    }

    if (
      selectedAccount
      && requestedPlatforms.length === 1
      && platformDbToSlug[selectedAccount.platformConnection.platform] !== requestedPlatforms[0]
    ) {
      throw new BadRequestError('Platform does not match the selected account');
    }

    const selectedAccountScopeKeySet = selectedAccounts.length > 0
      ? new Set(
          selectedAccounts.map((account) => buildAccountScopeKey({
            platform: platformDbToSlug[account.platformConnection.platform],
            accountId: account.externalAccountId,
          })),
        )
      : null;
    const selectedStoredAccountKeySet = selectedAccounts.length > 0
      ? new Set(
          selectedAccounts.map((account) => buildAccountScopeKey({
            platform: account.platformConnection.platform,
            accountId: account.externalAccountId,
          })),
        )
      : null;
    const hasExplicitAccountScopeKeys = Array.isArray(input.accountScopeKeys);
    const explicitAccountScopeKeySet = hasExplicitAccountScopeKeys
      ? new Set(
          (input.accountScopeKeys || [])
            .map(toExternalAccountScopeKey)
            .filter((accountScopeKey) => activeConnectedAccountScopeKeySet.has(accountScopeKey)),
        )
      : null;
    const explicitStoredAccountScopeKeySet = explicitAccountScopeKeySet
      ? new Set(Array.from(explicitAccountScopeKeySet, toStoredAccountScopeKey))
      : null;
    const hasExplicitScopeSelection = requestedAccountIds.length > 0
      || requestedPlatforms.length > 0
      || hasExplicitAccountScopeKeys;
    const requestedPlatformSet = requestedPlatforms.length > 0 ? new Set(requestedPlatforms as AdPlatformSlug[]) : null;
    const configuredPlatformSet = new Set(
      parseStringArray((reportConfig as { includedPlatforms?: unknown } | null)?.includedPlatforms)
        .filter((platform): platform is keyof typeof platformDbToSlug => platform in platformDbToSlug)
        .map((platform) => platformDbToSlug[platform]),
    );
    // The saved scope is never widened when its accounts become unavailable.
    const defaultScope = resolveReportScope(reportConfig, adAccounts);
    const defaultAccounts = defaultScope.accounts;
    const reconnectAccounts = resolveReportScope(null, adAccounts).unavailableAccounts;
    const unavailableScopeAccounts = !hasExplicitScopeSelection
      ? defaultScope.unavailableAccounts
      : requestedAccountIds.length === 0 && !hasExplicitAccountScopeKeys
        ? reconnectAccounts.filter((account) => account.platform && requestedPlatforms.includes(account.platform))
        : [];
    const defaultScopedAccountKeySet = !hasExplicitScopeSelection
      ? new Set(
          defaultAccounts
            .map((account) => buildAccountScopeKey({
              platform: platformDbToSlug[account.platformConnection.platform],
              accountId: account.externalAccountId,
            })),
        )
      : null;
    const platformScopedAccountKeySet = requestedPlatformSet && requestedAccountIds.length === 0 && !hasExplicitAccountScopeKeys
      ? new Set(
          activeConnectedAccounts
            .filter((account) => requestedPlatformSet.has(platformDbToSlug[account.platformConnection.platform] as AdPlatformSlug))
            .map((account) => buildAccountScopeKey({
              platform: platformDbToSlug[account.platformConnection.platform],
              accountId: account.externalAccountId,
            })),
        )
      : null;
    const defaultStoredAccountKeySet = defaultScopedAccountKeySet
      ? new Set(Array.from(defaultScopedAccountKeySet, toStoredAccountScopeKey))
      : null;
    const platformStoredAccountKeySet = platformScopedAccountKeySet
      ? new Set(Array.from(platformScopedAccountKeySet, toStoredAccountScopeKey))
      : null;
    const requestedAccountScopeKeySet = selectedAccountScopeKeySet || explicitAccountScopeKeySet || platformScopedAccountKeySet || defaultScopedAccountKeySet
      ? new Set([
          ...(selectedAccountScopeKeySet ? Array.from(selectedAccountScopeKeySet) : []),
          ...(explicitAccountScopeKeySet ? Array.from(explicitAccountScopeKeySet) : []),
          ...(platformScopedAccountKeySet ? Array.from(platformScopedAccountKeySet) : []),
          ...(defaultScopedAccountKeySet ? Array.from(defaultScopedAccountKeySet) : []),
        ])
      : null;
    const storedRequestedAccountScopeKeySet = selectedStoredAccountKeySet || explicitStoredAccountScopeKeySet || platformStoredAccountKeySet || defaultStoredAccountKeySet
      ? new Set([
          ...(selectedStoredAccountKeySet ? Array.from(selectedStoredAccountKeySet) : []),
          ...(explicitStoredAccountScopeKeySet ? Array.from(explicitStoredAccountScopeKeySet) : []),
          ...(platformStoredAccountKeySet ? Array.from(platformStoredAccountKeySet) : []),
          ...(defaultStoredAccountKeySet ? Array.from(defaultStoredAccountKeySet) : []),
        ])
      : null;
    const effectivePlatformSet = requestedPlatformSet
      || (!requestedAccountScopeKeySet && configuredPlatformSet.size > 0 ? configuredPlatformSet : null);
    const calendarCaveats = buildReportingCalendarWarnings(activeConnectedAccounts.flatMap((account) => {
      const platform = platformDbToSlug[account.platformConnection.platform];
      if (effectivePlatformSet && !effectivePlatformSet.has(platform)) return [];
      if (requestedAccountScopeKeySet && !requestedAccountScopeKeySet.has(buildAccountScopeKey({ platform, accountId: account.externalAccountId }))) return [];
      return [{ accountId: account.externalAccountId, accountName: account.name, platform, timezone: account.timezone }];
    }), currentRange, timezone).map((warning) => warning.message);
    const requestScope = {
      accountKeys: storedRequestedAccountScopeKeySet ? buildSortedScopeValues(storedRequestedAccountScopeKeySet) || [] : null,
      platforms: effectivePlatformSet ? buildSortedScopeValues(effectivePlatformSet) || [] : null,
    };

    const resolvedSnapshotAccountScopeKeys = requestedAccountScopeKeySet
      ? buildSortedScopeValues(requestedAccountScopeKeySet) || []
      : null;
    const snapshotScope = {
      accountId: input.accountId,
      accountIds: input.accountIds,
      accountScopeKeys: resolvedSnapshotAccountScopeKeys
        ? (resolvedSnapshotAccountScopeKeys.length > 0 ? resolvedSnapshotAccountScopeKeys : [emptyResolvedAccountScopeSnapshotKey])
        : input.accountScopeKeys,
      platform: input.platform,
      platforms: input.platforms,
    };
    const externalAccountIdByInternalId = new Map(
      activeConnectedAccounts.map((account) => [account.id, account.externalAccountId]),
    );
    // Limited responses are used for delivery surfaces and should not poison the
    // full-page snapshot cache for the same scope and date range.
    // A stored result is used only if its source revision matches the rows read now, so late data, corrections and
    // settings always lead to a new calculation.
    const shouldUseSnapshotCache = !input.debug && !input.forceFresh && limit === undefined;
    const shouldPersistSnapshot = !input.debug && (input.persistSnapshot ?? true) && limit === undefined;

    const history = new ReportHistoryReader(this.prismaClient, resolvedScope);
    const nextTurn = createTurns();
    // Attribution lag depends on the age of each day, so a stored result is valid on the day it was calculated.
    const referenceDate = new Date().toISOString().slice(0, 10);
    const historyRange = { start: fetchStart, end: currentRange.end };
    let reportRuns = await history.listDailyRuns(historyRange);
    const requestedAccountKeys = collectScopedCampaignAccountKeys(reportRuns, requestScope);
    const requestedAccountKeySet = requestedAccountKeys ? new Set(requestedAccountKeys) : null;
    let latestDailyRuns = await runInTurns(selectLatestScopedDailyRuns(reportRuns, requestScope), nextTurn);
    const missingMetricRunIds = Array.from(latestDailyRuns.values())
      .filter(({ reportRun }) => reportRunNeedsMetricBackfill(reportRun, requestedAccountKeySet))
      .map(({ reportRun }) => reportRun.id);

    if (canMaintainReadState && missingMetricRunIds.length > 0) {
      try {
        await this.reportMetricBackfillService.backfillMissingMetricRows({
          runIds: missingMetricRunIds,
          accountKeys: requestedAccountKeys,
        });
        history.forget(missingMetricRunIds);
        reportRuns = await history.listDailyRuns(historyRange);
        latestDailyRuns = await runInTurns(selectLatestScopedDailyRuns(reportRuns, requestScope), nextTurn);
      } catch (error) {
        logger.warn('insights_metric_backfill_failed', {
          userId,
          runCount: missingMetricRunIds.length,
          error,
        });
      }
    }

    const accountMap = new Map(
      activeConnectedAccounts.map((account) => [
        buildAccountScopeKey({
          platform: platformDbToSlug[account.platformConnection.platform],
          accountId: account.externalAccountId,
        }),
        {
          id: account.id,
          externalAccountId: account.externalAccountId,
          name: account.name,
          platform: platformDbToSlug[account.platformConnection.platform] as AdPlatformSlug,
          currency: account.currency || null,
        },
      ]),
    );
    const accountScopeKeyOf = (account: (typeof activeConnectedAccounts)[number]) => buildAccountScopeKey({
      platform: platformDbToSlug[account.platformConnection.platform], accountId: account.externalAccountId,
    });
    const accountNameByScopeKey = new Map<string, string>();
    const campaignNameByScopeKey = new Map<string, string>();
    const subcampaignNameByScopeKey = new Map<string, string>();
    const scopedAccounts = activeConnectedAccounts.filter((account) => {
      const platform = platformDbToSlug[account.platformConnection.platform];
      return (!effectivePlatformSet || effectivePlatformSet.has(platform))
        && (!requestedAccountScopeKeySet || requestedAccountScopeKeySet.has(buildAccountScopeKey({
          platform, accountId: account.externalAccountId,
        })));
    });
    const accountsWithData = new Set<string>();
    const sourceWarnings = new Set(calendarCaveats);
    const unavailableAccountKeys = [...new Set((input.accountScopeKeys || []).map(toExternalAccountScopeKey))]
      .filter((accountKey) => !activeConnectedAccountScopeKeySet.has(accountKey)).sort();
    if (unavailableAccountKeys.length > 0) {
      sourceWarnings.add(`Ad history excluded unavailable accounts from the requested scope: ${unavailableAccountKeys.join(', ')}.`);
    }
    buildScopeWarnings(unavailableScopeAccounts).forEach((warning) => sourceWarnings.add(warning.message));
    let partial = unavailableAccountKeys.length > 0 || unavailableScopeAccounts.length > 0;
    // A failed day would look like a fall in spend, so its account is left out of the analysis.
    const comparisonStart = shiftDateString(currentRange.start, -Math.max(7, rangeDays));
    const accountsWithFailedDays = new Set<string>();
    const dailyRows: DailyMetricRow[] = [];

    for (const { reportRun, sourceRows } of latestDailyRuns.values()) {
      await nextTurn();
      const date = getReportRunDate(reportRun);
      const storedSummary = extractStoredReportSummary(reportRun.summary);
      const inCurrentRange = date >= currentRange.start && date <= currentRange.end;
      if (storedSummary.timezone && storedSummary.timezone !== timezone) {
        sourceWarnings.add(`Ad history on ${date} uses ${storedSummary.timezone}. The selected reporting timezone is ${timezone}.`);
        partial = true;
      }
      const scopedKeys = new Set(scopedAccounts.map(accountScopeKeyOf));
      if (date >= comparisonStart) {
        for (const key of accountsMissingAdMetrics(storedSummary.warnings)) if (scopedKeys.has(key)) accountsWithFailedDays.add(key);
      }
      const runAccountKeys = new Set(sourceRows.map((row) => buildAccountScopeKey({
        platform: platformDbToSlug[row.platform], accountId: row.accountId,
      })));
      for (const warning of storedSummary.warnings) {
        if (warning.affectedAccounts.length > 0 && !warning.affectedAccounts.some((account) => runAccountKeys.has(buildAccountScopeKey(account)) || scopedKeys.has(buildAccountScopeKey(account)))) {
          continue;
        }
        sourceWarnings.add(inCurrentRange ? warning.message : `Historical baseline on ${date}: ${warning.message}`);
        partial ||= hasPartialDataWarning([warning]);
      }

      sourceRows.forEach((row) => {
        const platform = platformDbToSlug[row.platform];
        const externalAccountScopeKey = buildAccountScopeKey({ platform, accountId: row.accountId });
        const mappedAccount = accountMap.get(externalAccountScopeKey);
        const resolvedAccountId = mappedAccount?.id || buildAccountScopeKey({ platform, accountId: row.accountId });

        accountNameByScopeKey.set(externalAccountScopeKey, mappedAccount?.name || row.accountName);
        campaignNameByScopeKey.set(`${externalAccountScopeKey}:${row.campaignId}`, row.campaignName);

        if ('entityLevel' in row && row.entityLevel === 'SUBCAMPAIGN') {
          subcampaignNameByScopeKey.set(`${externalAccountScopeKey}:${row.entityId}`, row.entityName);
        }

        const mappedRow = {
          date,
          platform,
          accountId: resolvedAccountId,
          accountName: mappedAccount?.name || row.accountName,
          currency: storedSummary.currency || normalizeCurrency(mappedAccount?.currency),
          entityLevel: 'entityLevel' in row ? (row.entityLevel === 'SUBCAMPAIGN' ? 'subcampaign' : 'campaign') : 'campaign',
          entityId: 'entityId' in row ? row.entityId : row.campaignId,
          entityName: 'entityName' in row ? row.entityName : row.campaignName,
          entityType: 'entityType' in row ? row.entityType : 'campaign',
          adSetId: 'adSetId' in row ? row.adSetId : null,
          adSetName: 'adSetName' in row ? row.adSetName : null,
          campaignId: row.campaignId,
          campaignName: row.campaignName,
          status: row.status,
          spend: row.spend,
          impressions: row.impressions,
          clicks: row.clicks,
          conversions: row.conversions,
          partialMetrics: readPartialMetrics(row.partialMetrics),
          instagramFollows: 'instagramFollows' in row ? row.instagramFollows : null,
          instagramProfileVisits: 'instagramProfileVisits' in row ? row.instagramProfileVisits : null,
          revenue: row.revenue,
          frequency: null,
          objective: 'objective' in row ? row.objective : null,
          optimizationGoal: 'optimizationGoal' in row ? row.optimizationGoal : null,
          bidStrategy: 'bidStrategy' in row ? row.bidStrategy : null,
          dailyBudgetMinor: 'dailyBudgetMinor' in row ? row.dailyBudgetMinor : null,
          lifetimeBudgetMinor: 'lifetimeBudgetMinor' in row ? row.lifetimeBudgetMinor : null,
          startDate: 'startDate' in row && row.startDate ? (row.startDate instanceof Date ? row.startDate.toISOString().slice(0, 10) : String(row.startDate).slice(0, 10)) : null,
          endDate: 'endDate' in row && row.endDate ? (row.endDate instanceof Date ? row.endDate.toISOString().slice(0, 10) : String(row.endDate).slice(0, 10)) : null,
        } satisfies DailyMetricRow;

        if (effectivePlatformSet && !effectivePlatformSet.has(mappedRow.platform)) {
          return;
        }

        if (requestedAccountScopeKeySet && !requestedAccountScopeKeySet.has(externalAccountScopeKey)) {
          return;
        }

        dailyRows.push(mappedRow);
      });
    }

    await nextTurn();
    const rateLookups = dailyRows.flatMap((row) => row.currency && row.currency !== currency
      ? [{ date: row.date, baseCurrency: row.currency, quoteCurrency: currency }]
      : []);
    const rates = rateLookups.length > 0
      ? await this.fxRateService.getRates(rateLookups, { allowMissing: true }).catch((error: unknown) => {
        logger.warn('insights_fx_rates_unavailable', { workspaceId: resolvedScope.workspaceId, error });
        return new Map<string, number>();
      })
      : new Map<string, number>();
    const failedAccountIds = new Set(scopedAccounts.filter((account) => accountsWithFailedDays.has(accountScopeKeyOf(account))).map((account) => {
      sourceWarnings.add(`${account.name} is left out of the insights because part of its ad data for this period could not be read.`);
      return account.id;
    }));
    // A complete snapshot covers its accounts even when they had no activity. That day is a known zero.
    for (const run of reportRuns) {
      const date = getReportRunDate(run);
      if (date < currentRange.start || date > currentRange.end || !isCompleteDailySnapshot(run)) continue;
      const covered = new Set(run.accountScopeKeys);
      scopedAccounts.filter((account) => covered.has(accountScopeKeyOf(account)))
        .forEach((account) => accountsWithData.add(JSON.stringify([account.id, date])));
    }
    await nextTurn();
    const rows = dailyRows.flatMap((row) => {
      if (failedAccountIds.has(row.accountId)) return [];
      const rate = row.currency === currency ? 1 : row.currency
        ? rates.get(buildFxRateLookupKey({ date: row.date, baseCurrency: row.currency, quoteCurrency: currency }))
        : undefined;
      if (rate === undefined) {
        sourceWarnings.add(`Excluded ad history for ${row.accountName} on ${row.date} because a ${row.currency || 'source currency'}/${currency} rate was unavailable.`);
        partial = true;
        return [];
      }
      if (row.date >= currentRange.start && row.date <= currentRange.end) {
        accountsWithData.add(JSON.stringify([row.accountId, row.date]));
      }
      return [{
        ...row,
        currency,
        spend: row.spend * rate,
        revenue: row.revenue === null ? null : row.revenue * rate,
        dailyBudgetMinor: row.dailyBudgetMinor == null ? null : Math.round(row.dailyBudgetMinor * rate),
        lifetimeBudgetMinor: row.lifetimeBudgetMinor == null ? null : Math.round(row.lifetimeBudgetMinor * rate),
      }];
    });
    const expectedAccountDays = scopedAccounts.length * rangeDays;
    if (accountsWithData.size < expectedAccountDays) {
      sourceWarnings.add(`The recommendations use saved daily ad history, which covers ${accountsWithData.size} of ${expectedAccountDays} account-days in this period. The other days had no activity or are not saved yet.`);
    }
    const currentSnapshots = reportRuns.filter((run) => {
      const date = getReportRunDate(run);
      return date >= currentRange.start && date <= currentRange.end && isCompleteDailySnapshot(run);
    });
    const settledDates = new Set(currentSnapshots.filter((run) => isSettledSnapshot(run, timezone)).map(getReportRunDate));
    const oldestCheck = currentSnapshots.map((run) => (run.sourceCheckedAt ?? run.createdAt).toISOString()).sort()[0];
    const completeness: ReportingProvenance['completeness'] = scopedAccounts.length === 0 && unavailableScopeAccounts.length > 0 ? 'unavailable'
      : partial ? 'partial'
      : accountsWithData.size > 0 && accountsWithData.size === expectedAccountDays ? 'complete'
      : accountsWithData.size > 0 ? 'partial' : 'unknown';
    const freshness = {
      finality: completeness === 'complete' && settledDates.size === rangeDays ? 'settled' as const : 'open' as const,
      ...(oldestCheck ? { sourceCheckedAt: oldestCheck } : {}),
    };
    const provenance: ReportingProvenance = {
      workspaceId: resolvedScope.workspaceId,
      accountScopeKeys: scopedAccounts.map((account) => buildAccountScopeKey({
        platform: platformDbToSlug[account.platformConnection.platform], accountId: account.externalAccountId,
      })).sort(),
      accountIds: scopedAccounts.map((account) => account.id).sort(),
      range: currentRange,
      currency,
      timezone,
      generatedAt: new Date().toISOString(),
      statusFilter: 'all',
      attributionModel: CANONICAL_ATTRIBUTION_MODEL,
      financialDefinitions: FINANCIAL_DEFINITIONS_VERSION,
      source: scopedAccounts.some((account) => isSyntheticConnection(account.platformConnection)) ? 'synthetic' : 'saved_report_runs',
      completeness,
      ...freshness,
      warnings: [...sourceWarnings].sort(),
    };
    const withProvenance = (response: DailyInsightsResponse): DailyInsightsResponse => ({
      ...response,
      // A cached analysis stays valid while its rows do, but the days may have been checked again since.
      provenance: response.provenance ? { ...response.provenance, ...freshness } : provenance,
      sharedCaveats: [...new Set([...(response.sharedCaveats || []), ...provenance.warnings])],
    });

    const selectedPlatform = requestedPlatforms.length === 1
      ? requestedPlatforms[0] as AdPlatformSlug
      : selectedAccount
        ? platformDbToSlug[selectedAccount.platformConnection.platform] as AdPlatformSlug
        : null;

    await nextTurn();
    const observedInterpretation = resolveObservedAccountInterpretation(interpretation, {
      rows,
      currentRange,
    });

    const markerInsights = await buildChangeMarkerInsights({
      prismaClient: this.prismaClient,
      history,
      changeMarkerEvaluationService: this.changeMarkerEvaluationService,
      userId,
      workspaceId: resolvedScope.workspaceId,
      currentRange,
      requestedPlatformSet: effectivePlatformSet,
      selectedStoredAccountKeySet: requestedAccountScopeKeySet,
      accountMap,
      accountNameByScopeKey,
      campaignNameByScopeKey,
      subcampaignNameByScopeKey,
    });
    const changeMemoryMarkers = await safeLoadEvaluatedChangeMemoryMarkers({
      prismaClient: this.prismaClient,
      history,
      changeMarkerEvaluationService: this.changeMarkerEvaluationService,
      userId,
      workspaceId: resolvedScope.workspaceId,
      currentRange,
      requestedPlatformSet: effectivePlatformSet,
      selectedAccountScopeKeySet: requestedAccountScopeKeySet,
    });

    // Hash the inputs actually used by the engine, including baseline days and
    // in-place historical corrections. The revision is stored in the payload
    // so each scope/range keeps a single cache record.
    const sourceRevision = shouldUseSnapshotCache || shouldPersistSnapshot
      ? await hashInTurns(rows, [
          markerInsights, interpretation, reportConfig?.updatedAt, timezone, currency, referenceDate,
          provenance.accountIds, provenance.accountScopeKeys, provenance.completeness, provenance.warnings,
        ], nextTurn)
      : undefined;
    if (shouldUseSnapshotCache) {
      const cachedResponse = await this.snapshotService.get(resolvedScope, currentRange, snapshotScope, sourceRevision);
      if (cachedResponse && (cachedResponse.provenance || (
        cachedResponse.interpretation?.funnelType === interpretation.funnelType
        && cachedResponse.interpretation?.primaryKpi === interpretation.primaryKpi
      ))) {
        const response = cachedResponse.provenance ? cachedResponse : withInsightDeliveryMetadata(
          withInsightPriorityMetadata(cachedResponse, { refreshSummary: true }),
          externalAccountIdByInternalId,
        );
        return applyChangeMemoryToResponse(withProvenance(response), changeMemoryMarkers, externalAccountIdByInternalId);
      }
    }

    const analyze = async () => {
      const response = await runInTurns(analyzeInsightsInSteps({
        rows,
        currentRange,
        interpretation: observedInterpretation,
        selectedAccountId: selectedAccount?.id || null,
        selectedPlatform,
        limit,
        includeDebug: Boolean(input.debug),
        referenceDate,
      }), nextTurn);
      const finalResponse = withInsightDeliveryMetadata(
        withInsightPriorityMetadata(mergeMarkerInsights(response, markerInsights, limit)),
        externalAccountIdByInternalId,
      );

      if (shouldPersistSnapshot) {
        await this.snapshotService.upsert(resolvedScope, currentRange, snapshotScope, withProvenance(finalResponse), sourceRevision);
      }
      return finalResponse;
    };
    const finalResponse = shouldUseSnapshotCache && shouldPersistSnapshot
      ? await this.shareAnalysis(JSON.stringify([resolvedScope.workspaceId, currentRange, snapshotScope, sourceRevision]), analyze)
      : await analyze();

    return applyChangeMemoryToResponse(withProvenance(finalResponse), changeMemoryMarkers, externalAccountIdByInternalId);
  }

  /** Requests that read exactly the same data at the same time wait for one calculation. */
  private async shareAnalysis(key: string, analyze: () => Promise<DailyInsightsResponse>) {
    const running = this.runningAnalyses.get(key);
    if (running) return running;
    const analysis = analyze().finally(() => { this.runningAnalyses.delete(key); });
    this.runningAnalyses.set(key, analysis);
    return analysis;
  }
}
