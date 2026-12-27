import type { DailyInsight, EvaluatedEntity, InsightMetricName } from './types';
import { resolveAccountInterpretation, resolveObservedAccountInterpretation, type ResolvedAccountInterpretation, toAccountInterpretationSummary } from '../adMetrics/accountInterpretation';
import { normalizeReportCampaignStatus } from '../reportContract/reportRequestFilters';
import { buildCampaignScopeKey } from '../adMetrics/scopeKeys';
import { getEffectiveInsightPriorityGroup } from './classification';
import { accountLevelInsightRules, evaluateCampaignInsights } from './campaignEvaluation';
import { insightsConfig } from './config';
import { buildCampaignDecisionContext, type NormalizedCampaignMetadata } from './context';
import { detectOperationalAnomalies } from './anomalyDetection';
import { buildEntitySeries, buildEvaluatedEntities } from './baselines';
import { resolveLowerLevel } from './rowScope';
import { buildInsightReadinessMetadata, downgradeInsightReadiness, upgradeInsightReadiness } from './evidence';
import { buildInsightsBrief } from './formatters';
import { runAtOnce } from '../../../lib/eventLoopTurns';
import { formatRangeLabel } from './rangeLabel';
import { mergeRelatedInsights } from './narrative';
import { applyInsightPriority, compareInsightsByPriority } from './priority';
import { decorateInsightsResponse } from './prioritization';
import { decorateInsight, isAttributionLagPlausible } from './presentation';
import { buildRecommendationPolicy } from './recommendationPolicy';
import { buildGlobalRecommendation } from './globalRecommendation';
import { applyCampaignRolesToInsights, buildCampaignRoleModel } from './campaignRoleModel';
import { evaluateCostIncrease } from './rules/costInflation';
import { evaluateEngagementDrop } from './rules/creativeFatigue';
import { evaluatePerformanceDrop } from './rules/performanceDrop';
import { evaluatePositiveSpike } from './rules/positiveAnomaly';
import { evaluateScalingOpportunity } from './rules/scalingOpportunity';
import { evaluateTrafficQualityIssue } from './rules/targetingOrTrafficQualityIssue';
import { evaluateDataTrackingIssue } from './rules/trackingOrDataAnomaly';
import { evaluateWastedSpend } from './rules/wastedSpend';
import {
  assessRecentSignal,
  averageDailySpend,
  buildInsight,
  computeConfidence,
  filterTopInsights,
  hasCurrentActivity,
  hasEnoughSignalForStableAssessment,
  hasStableMetricMovement,
  makeGroupedInsights,
  scoreInsight,
  withInsightScore,
} from './ruleUtils';
import { dayCount, shiftDateString } from './math';
import type { AnalyzeInsightsInput, DailyInsightsResponse } from './types';

function isStoppedCampaignStatus(status: string | null | undefined) {
  const normalizedStatus = normalizeReportCampaignStatus(status || '');
  return normalizedStatus === 'paused' || normalizedStatus === 'removed';
}

function filterRowsForActiveInsightCampaigns(rows: AnalyzeInsightsInput['rows'], currentRange: AnalyzeInsightsInput['currentRange']) {
  const latestCurrentStatusByCampaign = new Map<string, { date: string; status: string }>();

  rows.forEach((row) => {
    if (row.date < currentRange.start || row.date > currentRange.end || !row.status) {
      return;
    }

    const key = buildCampaignScopeKey(row);
    const existing = latestCurrentStatusByCampaign.get(key);
    if (!existing || row.date >= existing.date) {
      latestCurrentStatusByCampaign.set(key, { date: row.date, status: row.status });
    }
  });

  const stoppedCampaignKeys = new Set(
    Array.from(latestCurrentStatusByCampaign.entries())
      .filter(([, value]) => isStoppedCampaignStatus(value.status))
      .map(([key]) => key),
  );

  if (stoppedCampaignKeys.size === 0) {
    return rows;
  }

  return rows.filter((row) => !stoppedCampaignKeys.has(buildCampaignScopeKey(row)));
}

function mergeMetadataValue<T>(existing: T | null | undefined, next: T | null | undefined): T | null {
  return next !== null && next !== undefined ? next : existing ?? null;
}

function mergeRowMetadata(existing: NormalizedCampaignMetadata | null | undefined, row: AnalyzeInsightsInput['rows'][number]): NormalizedCampaignMetadata {
  return {
    platform: row.platform,
    campaignId: row.campaignId,
    adsetId: row.adSetId || existing?.adsetId || null,
    campaignName: row.campaignName,
    objective: mergeMetadataValue(existing?.objective, row.objective),
    optimizationGoal: mergeMetadataValue(existing?.optimizationGoal, row.optimizationGoal),
    bidStrategy: mergeMetadataValue(existing?.bidStrategy, row.bidStrategy),
    dailyBudgetMinor: mergeMetadataValue(existing?.dailyBudgetMinor, row.dailyBudgetMinor),
    lifetimeBudgetMinor: mergeMetadataValue(existing?.lifetimeBudgetMinor, row.lifetimeBudgetMinor),
    startDate: mergeMetadataValue(existing?.startDate, row.startDate),
    endDate: mergeMetadataValue(existing?.endDate, row.endDate),
    status: mergeMetadataValue(existing?.status, row.status),
    raw: existing?.raw || null,
  };
}

function setRowMetadata(metadataByKey: Map<string, NormalizedCampaignMetadata>, key: string, row: AnalyzeInsightsInput['rows'][number]) {
  metadataByKey.set(key, mergeRowMetadata(metadataByKey.get(key), row));
}

function buildCampaignMetadataByEntityKey(rows: AnalyzeInsightsInput['rows']) {
  const metadataByKey = new Map<string, NormalizedCampaignMetadata>();

  rows.forEach((row) => {
    setRowMetadata(metadataByKey, `campaign:${row.platform}:${row.accountId}:${row.campaignId}`, row);

    const lowerLevelId = resolveLowerLevel(row).id;

    if (lowerLevelId) {
      setRowMetadata(metadataByKey, `adset:${row.platform}:${row.accountId}:${row.campaignId}:${lowerLevelId}`, row);
    }
  });

  return metadataByKey;
}

function specificityRank(level: DailyInsight['entityLevel']): number {
  return level === 'campaign' ? 2 : level === 'adset' ? 1 : 0;
}

function pickBestInsight(insights: DailyInsight[]): DailyInsight | null {
  if (insights.length === 0) {
    return null;
  }

  return [...insights].sort((left, right) => right.score - left.score)[0];
}

/** The parts of the analysis that depend on the rows only. The current range and every earlier one share them. */
type PreparedRows = {
  entitySeries: ReturnType<typeof buildEntitySeries>;
  metadataByEntityKey: ReturnType<typeof buildCampaignMetadataByEntityKey>;
};

function* prepareRows(rows: AnalyzeInsightsInput['rows']): Generator<void, PreparedRows> {
  const entitySeries = buildEntitySeries(rows);
  yield;
  return { entitySeries, metadataByEntityKey: buildCampaignMetadataByEntityKey(rows) };
}

function buildRuleContext(
  input: Pick<AnalyzeInsightsInput, 'rows' | 'currentRange' | 'includeDebug' | 'interpretation'>,
  evaluatedEntities: ReturnType<typeof buildEvaluatedEntities>,
  { metadataByEntityKey }: Pick<PreparedRows, 'metadataByEntityKey'>,
) {
  const activeCurrentPlatforms = new Set(
    input.rows
      .filter(
        (row) =>
          row.date >= input.currentRange.start
          && row.date <= input.currentRange.end
          && (row.spend > 0 || row.impressions > 0 || row.clicks > 0),
      )
      .map((row) => row.platform),
  );
  const activeCurrentAccountIds = new Set(
    input.rows
      .filter(
        (row) =>
          row.date >= input.currentRange.start
          && row.date <= input.currentRange.end
          && (row.spend > 0 || row.impressions > 0 || row.clicks > 0),
      )
      .map((row) => row.accountId),
  );
  const interpretation = resolveObservedAccountInterpretation(input.interpretation || resolveAccountInterpretation(), {
    rows: input.rows,
    currentRange: input.currentRange,
  });
  const decisionContexts = new Map(evaluatedEntities.map((entity) => [entity.key, buildCampaignDecisionContext({
    entity,
    currentRange: input.currentRange,
    interpretation,
    metadata: metadataByEntityKey.get(entity.key) || null,
  })]));
  const recommendationPolicies = new Map(Array.from(decisionContexts.entries()).map(([entityKey, decisionContext]) => [
    entityKey,
    buildRecommendationPolicy(decisionContext),
  ]));

  return {
    currentRange: input.currentRange,
    windowLabel: formatRangeLabel(input.currentRange),
    includeDebug: Boolean(input.includeDebug),
    interpretation,
    activeCurrentPlatforms,
    activeCurrentAccountIds,
    decisionContexts,
    recommendationPolicies,
  };
}

function evaluateBestInsightCandidates(input: Pick<AnalyzeInsightsInput, 'rows' | 'currentRange' | 'includeDebug' | 'interpretation'>, prepared: PreparedRows) {
  const evaluatedEntities = buildEvaluatedEntities(input.rows, input.currentRange, prepared.entitySeries);
  const accountEntity = getPrimaryAccountEntity(evaluatedEntities);
  const context = buildRuleContext(input, evaluatedEntities, prepared);
  const campaignCandidates = evaluateCampaignInsights(evaluatedEntities, context);
  const adsetCandidates = evaluatedEntities
    .filter((entity) => entity.seriesLevel === 'adset')
    .map((entity) => pickBestInsight(
      [
        evaluateDataTrackingIssue,
        evaluateWastedSpend,
        evaluatePerformanceDrop,
        evaluateTrafficQualityIssue,
        evaluateEngagementDrop,
        evaluateCostIncrease,
        evaluateScalingOpportunity,
        evaluatePositiveSpike,
      ]
        .map((rule) => rule(entity, context))
        .filter((insight): insight is DailyInsight => Boolean(insight)),
    ))
    .filter((insight): insight is DailyInsight => Boolean(insight));
  const accountCandidates = evaluatedEntities
    .filter((entity) => entity.seriesLevel === 'account' || entity.seriesLevel === 'account_total')
    .map((entity) => pickBestInsight(
      accountLevelInsightRules
        .map((rule) => rule(entity, context))
        .filter((insight): insight is DailyInsight => Boolean(insight)),
    ))
    .filter((insight): insight is DailyInsight => Boolean(insight));

  return {
    evaluatedEntities,
    accountEntity,
    campaignCandidates,
    candidates: [...campaignCandidates, ...adsetCandidates, ...accountCandidates],
  };
}

function buildPersistenceKey(insight: DailyInsight): string {
  const persistenceType = ['early_learning', 'traffic_without_results', 'funnel_mismatch', 'wasted_spend'].includes(insight.type)
    ? 'post_click_gap'
    : insight.type;
  return [persistenceType, insight.platform || 'all', insight.accountId || 'all', insight.entityLevel, insight.entityId].join(':');
}

function promoteRecurringInsight(candidate: DailyInsight, ongoingMatches: number): DailyInsight {
  if (candidate.type !== 'early_learning' || ongoingMatches <= 0) {
    return candidate;
  }

  const spend = candidate.metrics?.spend?.current || 0;
  const clicks = candidate.metrics?.clicks?.current || 0;
  const results = candidate.metrics?.conversions?.current ?? candidate.metrics?.instagramFollows?.current ?? 0;
  if (results > 0) {
    return candidate;
  }

  const recurringClickFloor = ongoingMatches >= 2
    ? insightsConfig.signalModel.readiness.minClicks
    : insightsConfig.campaignDecision.noConversion.meaningfulClicks;
  const sparseStillNeedsMoreProof = candidate.signalBucket === 'sparse_outcomes' && ongoingMatches < 2;
  if (
    candidate.signalBucket === 'low_volume'
    || candidate.signalBucket === 'too_new'
    || candidate.signalBucket === 'limited_trend'
    || sparseStillNeedsMoreProof
    || spend < insightsConfig.campaignDecision.noConversion.meaningfulSpend
    || clicks < recurringClickFloor
  ) {
    return candidate;
  }

  return {
    ...candidate,
    type: 'traffic_without_results',
    id: candidate.id.replace('early_learning:', 'traffic_without_results:'),
    evidenceStrength: 'moderate',
    decisionReadiness: 'directional',
    actionability: 'review',
    isProvisional: false,
    score: Math.max(candidate.score, 70),
  };
}

function applyPersistenceReadiness(
  candidate: DailyInsight,
  ongoingMatches: number,
  materiallyWorse: boolean,
): DailyInsight {
  if (ongoingMatches <= 0) {
    return candidate;
  }

  if (materiallyWorse) {
    return upgradeInsightReadiness(candidate);
  }

  if (candidate.decisionReadiness === 'too_early') {
    return upgradeInsightReadiness(candidate);
  }

  return candidate;
}

function escalateRecurringPostClickGap(candidate: DailyInsight, ongoingMatches: number, lagSoftened: boolean): DailyInsight {
  if (lagSoftened || ongoingMatches <= 0) {
    return candidate;
  }

  if (!['traffic_without_results', 'funnel_mismatch'].includes(candidate.type)) {
    return candidate;
  }

  if (candidate.decisionReadiness !== 'actionable' || candidate.evidenceStrength !== 'strong') {
    return candidate;
  }

  return withInsightScore({
    ...candidate,
    type: 'wasted_spend',
    id: candidate.id
      .replace('traffic_without_results:', 'wasted_spend:')
      .replace('funnel_mismatch:', 'wasted_spend:'),
    actionability: 'act',
    decisionReadiness: 'actionable',
    evidenceStrength: 'strong',
    isProvisional: false,
  }, Math.max(candidate.score, 90));
}

function* collectPersistenceState(currentCandidates: DailyInsight[], input: Pick<AnalyzeInsightsInput, 'rows' | 'currentRange' | 'includeDebug'>, prepared: PreparedRows) {
  const rangeDays = dayCount(input.currentRange);
  const pendingKeys = new Set(currentCandidates.map((insight) => buildPersistenceKey(insight)));
  const state = new Map(currentCandidates.map((insight) => [buildPersistenceKey(insight), {
    ongoingMatches: 0,
    previousTopScore: null as number | null,
    previousTopSpend: null as number | null,
  }]));

  for (let offset = 1; offset <= insightsConfig.persistence.lookbackWindows; offset += 1) {
    if (pendingKeys.size === 0) {
      break;
    }

    yield;
    const previousRange = {
      start: shiftDateString(input.currentRange.start, -(rangeDays * offset)),
      end: shiftDateString(input.currentRange.end, -(rangeDays * offset)),
    };
    const previousCandidates = evaluateBestInsightCandidates({
      rows: input.rows,
      currentRange: previousRange,
      includeDebug: input.includeDebug,
    }, prepared).candidates
      .filter((insight) => insight.score >= insightsConfig.minimumScore);
    const previousByKey = new Map(previousCandidates.map((insight) => [buildPersistenceKey(insight), insight]));

    Array.from(pendingKeys).forEach((key) => {
      const match = previousByKey.get(key);
      if (!match) {
        pendingKeys.delete(key);
        return;
      }

      const entry = state.get(key);
      if (!entry) {
        return;
      }

      entry.ongoingMatches += 1;
      entry.previousTopScore = Math.max(entry.previousTopScore || 0, match.score);
      entry.previousTopSpend = Math.max(entry.previousTopSpend || 0, match.metrics?.spend?.current || 0);
    });
  }

  return state;
}

function getPrimaryAccountEntity(evaluatedEntities: ReturnType<typeof buildEvaluatedEntities>) {
  return evaluatedEntities.find((entity) => entity.seriesLevel === 'account_total')
    || evaluatedEntities.find((entity) => entity.seriesLevel === 'account')
    || null;
}

function getLatestDataDate(rows: AnalyzeInsightsInput['rows']) {
  return rows.reduce<string | null>((latestDate, row) => {
    if (!latestDate || row.date > latestDate) {
      return row.date;
    }

    return latestDate;
  }, null);
}

function compareInsights(left: DailyInsight, right: DailyInsight): number {
  const priorityDifference = compareInsightsByPriority(left, right);
  if (priorityDifference !== 0) {
    return priorityDifference;
  }

  return specificityRank(right.entityLevel) - specificityRank(left.entityLevel);
}

function buildOverview(insights: DailyInsight[]): NonNullable<DailyInsightsResponse['overview']> {
  return {
    evaluatedCampaigns: insights.length,
    fixNow: insights.filter((insight) => getEffectiveInsightPriorityGroup(insight) === 'fix_now').length,
    opportunities: insights.filter((insight) => getEffectiveInsightPriorityGroup(insight) === 'opportunity').length,
    watch: insights.filter((insight) => getEffectiveInsightPriorityGroup(insight) === 'watch' && insight.type !== 'stable_performance').length,
    learning: insights.filter((insight) => getEffectiveInsightPriorityGroup(insight) === 'learning').length,
    stable: insights.filter((insight) => insight.type === 'stable_performance').length,
  };
}

type InsightAccountScope = {
  accountId?: string | null;
  accountName?: string | null;
  entityId?: string | null;
  entityName?: string | null;
  externalAccountId?: string | null;
  platform?: string | null;
};

const childDeliveryMetricNames: InsightMetricName[] = [
  'spend',
  'impressions',
  'clicks',
  'instagramProfileVisits',
  'instagramFollows',
  'conversions',
  'revenue',
];

function insightMetricCurrent(insight: DailyInsight, metricName: string): number | null {
  const metric = insight.metrics as Record<string, { current?: unknown }> | undefined;
  const value = metric?.[metricName]?.current;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function insightHasDeliveryData(insight: DailyInsight): boolean {
  return [
    ...childDeliveryMetricNames.map((metricName) => insightMetricCurrent(insight, metricName)),
    insightMetricCurrent(insight, 'messages'),
    insightMetricCurrent(insight, 'purchases'),
    insightMetricCurrent(insight, 'purchaseCount'),
  ].some((value) => value !== null && value > 0);
}

function evaluatedEntityHasDeliveryData(entity: EvaluatedEntity): boolean {
  return childDeliveryMetricNames.some((metricName) => {
    const value = entity.metrics[metricName]?.current;
    return value !== null && value > 0;
  });
}

function normalizeInsightMatchValue(value: string | null | undefined): string | null {
  return value?.trim().toLowerCase() || null;
}

function sameInsightPlatform(left: InsightAccountScope, right: InsightAccountScope): boolean {
  return !left.platform || !right.platform || left.platform === right.platform;
}

function sameAccountScope(accountInsight: InsightAccountScope, childInsight: InsightAccountScope): boolean {
  const accountIds = [accountInsight.accountId, accountInsight.externalAccountId, accountInsight.entityId]
    .map(normalizeInsightMatchValue)
    .filter((value): value is string => Boolean(value));
  const childIds = [childInsight.accountId, childInsight.externalAccountId]
    .map(normalizeInsightMatchValue)
    .filter((value): value is string => Boolean(value));
  const accountLabels = [accountInsight.accountName, accountInsight.entityName]
    .map(normalizeInsightMatchValue)
    .filter((value): value is string => Boolean(value));
  const childLabels = [childInsight.accountName]
    .map(normalizeInsightMatchValue)
    .filter((value): value is string => Boolean(value));

  return accountIds.some((accountId) => childIds.includes(accountId))
    || accountLabels.some((accountLabel) => childLabels.includes(accountLabel));
}

function suppressAccountAggregateReportingIssues(insights: DailyInsight[], evaluatedEntities: EvaluatedEntity[]): DailyInsight[] {
  return insights.filter((insight) => {
    if (insight.entityLevel !== 'account' || insight.type !== 'data_tracking_issue') {
      return true;
    }

    const hasChildDelivery = evaluatedEntities.some((entity) => (
      (entity.entityLevel === 'campaign' || entity.entityLevel === 'adset')
      && sameInsightPlatform(insight, entity)
      && sameAccountScope(insight, entity)
      && evaluatedEntityHasDeliveryData(entity)
    )) || insights.some((candidate) => (
      (candidate.entityLevel === 'campaign' || candidate.entityLevel === 'adset')
      && sameInsightPlatform(insight, candidate)
      && sameAccountScope(insight, candidate)
      && insightHasDeliveryData(candidate)
    ));

    return !hasChildDelivery;
  });
}

function countAvailableDataDays(rows: AnalyzeInsightsInput['rows'], currentRange: AnalyzeInsightsInput['currentRange']) {
  return new Set(
    rows
      .filter((row) => row.date >= currentRange.start && row.date <= currentRange.end)
      .map((row) => row.date),
  ).size;
}

function buildPrioritySpendThresholds(accountEntity: ReturnType<typeof buildEvaluatedEntities>[number], rangeDays: number) {
  const rangeAdjustedSpend = Math.max(
    averageDailySpend(accountEntity) * Math.max(rangeDays, 1),
    insightsConfig.campaignDecision.noConversion.meaningfulSpend,
  );

  return {
    meaningful: Math.max(
      insightsConfig.campaignDecision.noConversion.meaningfulSpend,
      Math.round(rangeAdjustedSpend * 0.25),
    ),
    high: Math.max(
      insightsConfig.campaignDecision.noConversion.severeSpend,
      Math.round(rangeAdjustedSpend * 0.6),
    ),
    veryHigh: Math.max(
      insightsConfig.campaignDecision.noConversion.severeSpend * 2,
      Math.round(rangeAdjustedSpend * 1.2),
    ),
  };
}

function resolvePriorityOptions(
  insight: DailyInsight,
  accountEntitiesById: Map<string, ReturnType<typeof buildEvaluatedEntities>[number]>,
  primaryAccountEntity: ReturnType<typeof buildEvaluatedEntities>[number] | null,
  rangeDays: number,
) {
  const scopedAccountEntity = insight.accountId
    ? accountEntitiesById.get(insight.accountId) || primaryAccountEntity
    : primaryAccountEntity;

  if (!scopedAccountEntity) {
    return undefined;
  }

  return {
    spendThresholds: buildPrioritySpendThresholds(scopedAccountEntity, rangeDays),
  };
}

function hasMildPositiveSignal(
  entity: ReturnType<typeof buildEvaluatedEntities>[number],
  interpretation: ResolvedAccountInterpretation,
) {
  const spendDelta = entity.metrics.spend.deltaPercentage;
  const conversionsDelta = entity.metrics.conversions.deltaPercentage;
  const revenueDelta = entity.metrics.revenue.deltaPercentage;
  const roasDelta = entity.metrics.roas.deltaPercentage;
  const cpaDelta = entity.metrics.cpa.deltaPercentage;
  const ctrDelta = entity.metrics.ctr.deltaPercentage;
  const cpcDelta = entity.metrics.cpc.deltaPercentage;
  const spendInRange = spendDelta === null || spendDelta <= 20;

  return (roasDelta !== null && roasDelta >= 10)
    || (cpaDelta !== null && cpaDelta <= -10)
    || (spendInRange && conversionsDelta !== null && conversionsDelta >= 10)
    || (spendInRange && revenueDelta !== null && revenueDelta >= 10)
    || (interpretation.engagementSignalsCountAsSuccess
      && ((ctrDelta !== null && ctrDelta >= 12) || (cpcDelta !== null && cpcDelta <= -12)));
}

function buildActivityFallbackInsight(
  input: Pick<AnalyzeInsightsInput, 'rows' | 'currentRange' | 'includeDebug' | 'referenceDate' | 'interpretation'>,
  accountEntity: NonNullable<ReturnType<typeof getPrimaryAccountEntity>>,
  prepared: PreparedRows,
) {
  const interpretation = resolveObservedAccountInterpretation(input.interpretation || resolveAccountInterpretation(), {
    rows: input.rows,
    currentRange: input.currentRange,
  });
  const confidence = computeConfidence(accountEntity, ['spend', 'impressions', 'clicks', 'conversions', 'revenue', 'roas', 'cpa'], {
    baselineOptional: true,
  });
  const meaningfulSpend = buildPrioritySpendThresholds(accountEntity, dayCount(input.currentRange)).meaningful;
  const fallbackType: DailyInsight['type'] = hasMildPositiveSignal(accountEntity, interpretation)
    ? 'positive_spike'
    : hasEnoughSignalForStableAssessment(accountEntity, confidence, meaningfulSpend) && hasStableMetricMovement(accountEntity)
      ? 'stable_performance'
      : 'early_learning';
  const signal = fallbackType === 'early_learning'
    ? assessRecentSignal(accountEntity, meaningfulSpend, interpretation)
    : null;
  const fallbackSignal = signal?.bucket === 'ready'
    ? {
        bucket: 'mixed_signal' as const,
        label: 'Mixed signal',
        reason: 'Enough volume, but results are still mixed',
      }
    : signal;
  const fallbackScore = Math.max(
    fallbackType === 'early_learning'
      ? fallbackSignal?.bucket === 'mixed_signal'
        ? 56
        : fallbackSignal?.bucket === 'sparse_outcomes'
          ? 55
          : 50
      : 52,
    scoreInsight(accountEntity, {
      primaryDelta: fallbackType === 'positive_spike'
        ? accountEntity.metrics.roas.deltaPercentage
          ?? accountEntity.metrics.conversions.deltaPercentage
          ?? accountEntity.metrics.revenue.deltaPercentage
          ?? 10
        : 0,
      threshold: fallbackType === 'positive_spike' ? 10 : 1,
      confidence,
      priority: fallbackType === 'positive_spike' ? 16 : fallbackType === 'stable_performance' ? 12 : 10,
    }),
  );

  return decorateInsight(buildInsight(accountEntity, buildRuleContext(input, [accountEntity], prepared), {
    type: fallbackType,
    whatHappened: '',
    why: '',
    action: '',
    confidence,
    score: fallbackScore,
    statusLabel: fallbackSignal?.label,
    signalBucket: fallbackSignal?.bucket,
    signalReason: fallbackSignal?.reason,
    metrics: ['spend', 'impressions', 'clicks', 'conversions', 'revenue', 'ctr', 'cpa', 'roas', 'conversionRate'],
    ...(fallbackType === 'early_learning'
      ? buildInsightReadinessMetadata('too_early')
      : {}),
  }), {
    rows: input.rows,
    currentRange: input.currentRange,
    referenceDate: input.referenceDate || new Date().toISOString().slice(0, 10),
    ongoingMatches: 0,
    attributionLagPlausible: false,
    interpretation,
  });
}

// Add new rule files to the array above. Each entity keeps only the highest-
// scoring rule so the response stays short and avoids duplicate root causes.
export function* analyzeInsightsInSteps(input: AnalyzeInsightsInput): Generator<void, DailyInsightsResponse> {
  const referenceDate = input.referenceDate || new Date().toISOString().slice(0, 10);
  const insightRows = filterRowsForActiveInsightCampaigns(input.rows, input.currentRange);
  const interpretation = resolveObservedAccountInterpretation(input.interpretation || resolveAccountInterpretation(), {
    rows: insightRows,
    currentRange: input.currentRange,
  });
  const analysisInput = { ...input, rows: insightRows };
  yield;
  const prepared = yield* prepareRows(insightRows);
  yield;
  const { evaluatedEntities, accountEntity, candidates, campaignCandidates } = evaluateBestInsightCandidates(analysisInput, prepared);
  yield;
  // Anomalies also cover stopped campaigns.
  const anomalyRows = insightRows === input.rows ? prepared : yield* prepareRows(input.rows);
  const anomalyEntities = buildEvaluatedEntities(input.rows, input.currentRange, anomalyRows.entitySeries);
  yield;
  const anomalyContext = buildRuleContext(input, anomalyEntities, anomalyRows);
  const anomalies = detectOperationalAnomalies({
    rows: input.rows,
    evaluatedEntities: anomalyEntities,
    currentRange: input.currentRange,
    context: anomalyContext,
    referenceDate,
  });
  yield;
  const rangeDays = dayCount(input.currentRange);
  const accountEntitiesById = new Map(
    evaluatedEntities
      .filter((entity) => entity.seriesLevel === 'account' && entity.accountId)
      .map((entity) => [entity.accountId as string, entity]),
  );
  const persistenceState = yield* collectPersistenceState(candidates, analysisInput, prepared);
  const bestCandidates = candidates
    .map((candidate) => {
      const persistenceKey = buildPersistenceKey(candidate);
      const persistence = persistenceState.get(persistenceKey);
      let adjustedCandidate = promoteRecurringInsight(candidate, persistence?.ongoingMatches || 0);
      const preserveQuietLearning = adjustedCandidate.type === 'early_learning'
        && ['low_volume', 'too_new', 'limited_trend', 'sparse_outcomes'].includes(adjustedCandidate.signalBucket || '');
      const lagSoftened = isAttributionLagPlausible(adjustedCandidate, insightRows, input.currentRange, referenceDate);
      const materiallyWorseByScore = persistence?.previousTopScore !== null
        && persistence?.previousTopScore !== undefined
        && adjustedCandidate.score >= persistence.previousTopScore + insightsConfig.persistence.materialWorseningScoreDelta;
      const materiallyWorseBySpend = persistence?.previousTopSpend !== null
        && persistence?.previousTopSpend !== undefined
        && (adjustedCandidate.metrics?.spend?.current || 0) >= persistence.previousTopSpend * insightsConfig.persistence.materialWorseningSpendMultiplier;
      const materiallyWorse = materiallyWorseByScore || materiallyWorseBySpend;
      adjustedCandidate = preserveQuietLearning
        ? adjustedCandidate
        : applyPersistenceReadiness(adjustedCandidate, persistence?.ongoingMatches || 0, materiallyWorse);
      adjustedCandidate = lagSoftened
        ? downgradeInsightReadiness(withInsightScore(adjustedCandidate, adjustedCandidate.score - insightsConfig.attributionLag.scorePenalty))
        : adjustedCandidate;

      if ((persistence?.ongoingMatches || 0) > 0 && !materiallyWorse && !preserveQuietLearning) {
        adjustedCandidate = withInsightScore(adjustedCandidate, adjustedCandidate.score - insightsConfig.persistence.scorePenalty);
      } else if ((persistence?.ongoingMatches || 0) > 0 && materiallyWorse) {
        adjustedCandidate = {
          ...adjustedCandidate,
          score: Math.max(0, Math.round(adjustedCandidate.score + insightsConfig.persistence.materialWorseningScoreBonus)),
        };
      }

      adjustedCandidate = escalateRecurringPostClickGap(adjustedCandidate, persistence?.ongoingMatches || 0, lagSoftened);

      const decoratedInsight = decorateInsight(adjustedCandidate, {
        rows: insightRows,
        currentRange: input.currentRange,
        referenceDate,
        ongoingMatches: persistence?.ongoingMatches || 0,
        attributionLagPlausible: lagSoftened,
        interpretation,
      });

      return applyInsightPriority(
        decoratedInsight,
        resolvePriorityOptions(decoratedInsight, accountEntitiesById, accountEntity, rangeDays),
      );
    })
    .filter((insight) => insight.score >= insightsConfig.minimumScore)
    .sort(compareInsights);

  const narrativeCandidates = suppressAccountAggregateReportingIssues(mergeRelatedInsights(bestCandidates), evaluatedEntities);
  let insights = filterTopInsights(narrativeCandidates, input.limit ?? insightsConfig.maxInsights);
  const rankedCampaignCandidates = narrativeCandidates.filter((insight) => insight.entityLevel === 'campaign');
  const overview = buildOverview(rankedCampaignCandidates.length > 0 ? rankedCampaignCandidates : campaignCandidates);
  const availableDataDays = countAvailableDataDays(insightRows, input.currentRange);
  const latestDataDate = getLatestDataDate(insightRows);
  if (insights.length === 0) {
    if (accountEntity && hasCurrentActivity(accountEntity)) {
      const fallbackInsight = buildActivityFallbackInsight(analysisInput, accountEntity, prepared);
      insights = mergeRelatedInsights([applyInsightPriority(fallbackInsight, {
        spendThresholds: buildPrioritySpendThresholds(accountEntity, rangeDays),
      })]);
    }
  }

  const accountDecisionSummary = buildCampaignRoleModel({
    hasFreshData: insightRows.length > 0,
    campaignInsights: insights.filter((insight) => insight.entityLevel === 'campaign'),
    accountInsights: insights.filter((insight) => insight.entityLevel === 'account'),
  });
  insights = applyCampaignRolesToInsights(insights, accountDecisionSummary);

  const portfolioNarrative = accountDecisionSummary.groupDecisions?.length ? accountDecisionSummary.accountNarrative : null;
  const summary = input.rows.length === 0
    ? 'No fresh ad activity landed in this range yet.'
    : insightRows.length === 0
      ? 'No active campaign activity landed in this range.'
      : accountEntity && !hasCurrentActivity(accountEntity)
      ? 'No spend or traffic landed in this range.'
      : portfolioNarrative || buildInsightsBrief(rankedCampaignCandidates.length > 0 ? rankedCampaignCandidates : insights, input.currentRange, interpretation);
  const globalRecommendation = buildGlobalRecommendation({
    hasFreshData: insightRows.length > 0,
    campaignInsights: insights.filter((insight) => insight.entityLevel === 'campaign'),
    accountInsights: insights.filter((insight) => insight.entityLevel === 'account'),
    accountDecisionSummary,
  });

  return decorateInsightsResponse({
    range: input.currentRange,
    summary,
    brief: summary,
    interpretation: toAccountInterpretationSummary(interpretation),
    globalRecommendation,
    accountDecisionSummary,
    anomalies,
    insights,
    groupedBySeverity: makeGroupedInsights(insights),
    overview,
    meta: {
      selectedAccountId: input.selectedAccountId || null,
      selectedPlatform: input.selectedPlatform || null,
      returnedInsights: insights.length,
      evaluatedEntities: evaluatedEntities.length,
      availableDataDays,
      latestDataDate,
    },
  });
}

/** The same analysis without pauses. A request uses the steps, so that a large workspace does not hold up the others. */
export function analyzeInsights(input: AnalyzeInsightsInput): DailyInsightsResponse {
  return runAtOnce(analyzeInsightsInSteps(input));
}
