import { insightsConfig } from './config';
import { buildInsightEntityScopeKey } from '../adMetrics/scopeKeys';
import { getEffectiveInsightPriorityGroup, getInsightPriorityGroup, getInsightStatusLabel, insightPriorityRank } from './classification';
import { summarizeCampaignDecisionContext } from './context';
import type { CampaignDecisionContext } from './context';
import { summarizeRecommendationPolicy } from './recommendationPolicy';
import { resolveInsightEntityLabel } from './presentation';
import { clamp, round } from './math';
import type { ResolvedAccountInterpretation } from '../adMetrics/accountInterpretation';
import type {
  DailyInsight,
  EvaluatedEntity,
  InsightMetricName,
  InsightMetrics,
  InsightSignalBucket,
  RuleEvaluationContext,
} from './types';

type RecentSignalAssessment = {
  bucket: InsightSignalBucket;
  label: string;
  reason: string;
  thresholds: {
    lowVolumeClicks: number;
    lowVolumeImpressions: number;
    lowVolumeSpend: number;
    meaningfulClicks: number;
    meaningfulSpend: number;
    minConversions: number;
    minTrendDays: number;
  };
};

type EarlySignalStrength = 'strong' | 'weak' | 'meaningful';

function scopeBonus(entity: EvaluatedEntity): number {
  if (entity.seriesLevel === 'account_total') {
    return 10;
  }

  if (entity.seriesLevel === 'account') {
    return 5;
  }

  return 0;
}

function isLeafLevel(level: DailyInsight['entityLevel']): boolean {
  return level === 'campaign' || level === 'adset';
}

function buildLeafInsightScopeKey(insight: DailyInsight): string {
  return buildInsightEntityScopeKey({
    platform: insight.platform,
    accountId: insight.accountId,
    entityLevel: insight.entityLevel,
    entityId: insight.entityId,
  });
}

function normalizeInsightCopy(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function getInsightCampaignScopeId(insight: DailyInsight): string | null {
  if (insight.entityLevel === 'campaign') {
    return insight.entityId;
  }

  if (insight.entityLevel === 'adset') {
    return insight.parentCampaignId || null;
  }

  return null;
}

function metricCoverage(entity: EvaluatedEntity, metricNames: InsightMetricName[]): number {
  const covered = metricNames.filter((metricName) => entity.metrics[metricName].current !== null).length;
  return metricNames.length === 0 ? 1 : covered / metricNames.length;
}

export function averageDailySpend(entity: EvaluatedEntity): number {
  const baselineSpend = entity.selectedBaseline?.window.metrics.spend || 0;
  const baselineDays = entity.selectedBaseline?.window.totalDays || 0;

  if (baselineSpend > 0 && baselineDays > 0) {
    return baselineSpend / baselineDays;
  }

  if (entity.windows.current.totalDays > 0) {
    return entity.windows.current.metrics.spend / entity.windows.current.totalDays;
  }

  return 0;
}

export function adaptiveSpendThreshold(entity: EvaluatedEntity, ratio: number = insightsConfig.adaptiveSpend.largeAccountRatio): number {
  const averageSpend = averageDailySpend(entity);

  if (averageSpend <= insightsConfig.adaptiveSpend.smallAccountCutoff) {
    return clamp(
      round(averageSpend * 0.25, 0),
      insightsConfig.adaptiveSpend.smallAccountMin,
      insightsConfig.adaptiveSpend.smallAccountMax,
    );
  }

  return Math.max(
    insightsConfig.adaptiveSpend.smallAccountMax,
    round(averageSpend * ratio, 0),
  );
}

export function chooseSeverity(score: number, forceCritical = false): DailyInsight['severity'] {
  if (forceCritical || score >= 90) {
    return 'critical';
  }

  if (score >= 76) {
    return 'high';
  }

  if (score >= 60) {
    return 'medium';
  }

  return 'low';
}

export function isStable(delta: number | null, tolerance = 10): boolean {
  return delta !== null && Math.abs(delta) <= tolerance;
}

export function metricDelta(entity: EvaluatedEntity, metric: InsightMetricName): number | null {
  return entity.metrics[metric].deltaPercentage;
}

export function metricCurrent(entity: EvaluatedEntity, metric: InsightMetricName): number | null {
  return entity.metrics[metric].current;
}

export function metricBaseline(entity: EvaluatedEntity, metric: InsightMetricName): number | null {
  return entity.metrics[metric].baseline;
}

export function usesInstagramFollowPrimaryMetric(interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null) {
  return Boolean(interpretation && (interpretation.primaryKpi === 'costPerFollower' || interpretation.audienceBuildingMode));
}

function usesAudiencePrimaryMetric(
  interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
) {
  return usesInstagramFollowPrimaryMetric(interpretation)
    || decisionContext?.primaryGoal === 'audience_growth'
    || decisionContext?.primaryGoal === 'engagement';
}

export function availablePrimaryResultMetricName(
  entity: EvaluatedEntity,
  interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): InsightMetricName {
  if (usesAudiencePrimaryMetric(interpretation, decisionContext)) {
    const instagramFollows = entity.metrics.instagramFollows.current;
    const instagramProfileVisits = entity.metrics.instagramProfileVisits.current;

    if (instagramFollows !== null && (instagramFollows > 0 || instagramProfileVisits === null)) {
      return 'instagramFollows';
    }

    if (instagramProfileVisits !== null) {
      return 'instagramProfileVisits';
    }
  }

  return 'conversions';
}

export function availablePrimaryCostMetricName(
  entity: EvaluatedEntity,
  interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): InsightMetricName {
  if (usesAudiencePrimaryMetric(interpretation, decisionContext)) {
    if (entity.metrics.costPerInstagramFollow.current !== null) {
      return 'costPerInstagramFollow';
    }

    if (entity.metrics.costPerInstagramProfileVisit.current !== null) {
      return 'costPerInstagramProfileVisit';
    }
  }

  return 'cpa';
}

export function primaryResultCurrent(
  entity: EvaluatedEntity,
  interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): number | null {
  return metricCurrent(entity, availablePrimaryResultMetricName(entity, interpretation, decisionContext));
}

export function primaryResultDelta(
  entity: EvaluatedEntity,
  interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): number | null {
  return metricDelta(entity, availablePrimaryResultMetricName(entity, interpretation, decisionContext));
}

export function primaryCostCurrent(
  entity: EvaluatedEntity,
  interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): number | null {
  return metricCurrent(entity, availablePrimaryCostMetricName(entity, interpretation, decisionContext));
}

export function primaryCostDelta(
  entity: EvaluatedEntity,
  interpretation?: Pick<ResolvedAccountInterpretation, 'primaryKpi' | 'audienceBuildingMode'> | null,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): number | null {
  return metricDelta(entity, availablePrimaryCostMetricName(entity, interpretation, decisionContext));
}

export function buildMetrics(entity: EvaluatedEntity, metrics: InsightMetricName[]): InsightMetrics {
  const metricNames = new Set(metrics);

  if (metricNames.has('instagramProfileVisits')) {
    metricNames.add('instagramFollows');
  }

  return Array.from(metricNames).reduce<InsightMetrics>((result, metricName) => {
    result[metricName] = entity.metrics[metricName];
    return result;
  }, {});
}

export function computeConfidence(
  entity: EvaluatedEntity,
  requiredMetrics: InsightMetricName[],
  options: { baselineOptional?: boolean } = {},
): number {
  const confidenceSpendThreshold = Math.max(adaptiveSpendThreshold(entity), insightsConfig.campaignDecision.stable.minSpend);
  const baselineClicks = entity.selectedBaseline?.window.metrics.clicks || 0;
  const meaningfulClicks = clamp(
    round(baselineClicks * insightsConfig.signalModel.readiness.baselineClickRatio, 0),
    insightsConfig.signalModel.readiness.minClicks,
    insightsConfig.signalModel.readiness.maxMeaningfulClicks,
  );
  const minTrendDays = entity.windows.current.totalDays <= insightsConfig.signalModel.readiness.minTrendDaysShortRange
    ? Math.max(entity.windows.current.totalDays, 1)
    : insightsConfig.signalModel.readiness.minTrendDays;
  const currentCoverage = clamp(entity.windows.current.daysWithData / Math.max(entity.windows.current.totalDays, 1), 0, 1);
  const baselineCoverage = entity.selectedBaseline
    ? clamp(entity.selectedBaseline.window.daysWithData / Math.max(entity.selectedBaseline.window.totalDays, 1), 0, 1)
    : 0;
  const activeDayCoverage = clamp(entity.windows.current.daysWithData / Math.max(minTrendDays, 1), 0, 1);
  const spendVolume = clamp(entity.windows.current.metrics.spend / Math.max(confidenceSpendThreshold, 1), 0, 1.4) / 1.4;
  const clickVolume = clamp(entity.windows.current.metrics.clicks / Math.max(meaningfulClicks, 1), 0, 1.35) / 1.35;
  const conversionVolume = clamp(
    Math.max(
      entity.windows.current.metrics.conversions || 0,
      entity.windows.current.metrics.instagramFollows || 0,
      entity.windows.current.metrics.instagramProfileVisits || 0,
    )
      / insightsConfig.signalModel.readiness.minConversions,
    0,
    1.2,
  ) / 1.2;
  const completeness = metricCoverage(entity, requiredMetrics);
  const baselineWeight = options.baselineOptional ? 0.12 : 0.22;
  const rawConfidence = 0.16
    + currentCoverage * 0.18
    + activeDayCoverage * 0.14
    + baselineCoverage * baselineWeight
    + spendVolume * 0.14
    + clickVolume * 0.1
    + conversionVolume * 0.04
    + completeness * 0.18;

  return round(clamp(rawConfidence, 0.15, 0.99), 2);
}

function resolveSignalThresholds(entity: EvaluatedEntity, meaningfulSpend: number) {
  const baselineClicks = entity.selectedBaseline?.window.metrics.clicks || 0;
  const meaningfulClicks = clamp(
    round(baselineClicks * insightsConfig.signalModel.readiness.baselineClickRatio, 0),
    insightsConfig.signalModel.readiness.minClicks,
    insightsConfig.signalModel.readiness.maxMeaningfulClicks,
  );
  const lowVolumeClicks = Math.max(
    insightsConfig.signalModel.lowVolume.minClicks,
    Math.round(meaningfulClicks * insightsConfig.signalModel.lowVolume.relativeClickRatio),
  );

  return {
    lowVolumeClicks,
    lowVolumeImpressions: insightsConfig.signalModel.lowVolume.minImpressions,
    lowVolumeSpend: Math.max(
      insightsConfig.signalModel.lowVolume.minSpend,
      Math.round(meaningfulSpend * insightsConfig.signalModel.lowVolume.relativeSpendRatio),
    ),
    meaningfulClicks,
    meaningfulSpend: Math.max(meaningfulSpend, insightsConfig.campaignDecision.stable.minSpend),
    minConversions: insightsConfig.signalModel.readiness.minConversions,
    minTrendDays: entity.windows.current.totalDays <= insightsConfig.signalModel.readiness.minTrendDaysShortRange
      ? Math.max(entity.windows.current.totalDays, 1)
      : insightsConfig.signalModel.readiness.minTrendDays,
  };
}

function pluralize(value: number, singular: string): string {
  return `${value} ${singular}${value === 1 ? '' : 's'}`;
}

function resolveEarlySignalStrength(
  entity: EvaluatedEntity,
  thresholds: RecentSignalAssessment['thresholds'],
  interpretation?: ResolvedAccountInterpretation,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): EarlySignalStrength {
  const spend = metricCurrent(entity, 'spend') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const reportedConversions = primaryResultCurrent(entity, interpretation, decisionContext);
  const conversions = reportedConversions ?? 0;
  const roas = metricCurrent(entity, 'roas');
  const hasMeaningfulTraffic = spend >= thresholds.meaningfulSpend || clicks >= thresholds.meaningfulClicks;

  if (
    (roas !== null && roas >= 1.5 && conversions >= thresholds.minConversions)
    || (roas === null && conversions >= Math.max(thresholds.minConversions + 1, 3))
  ) {
    return 'strong';
  }

  if ((roas !== null && roas < 1) || (hasMeaningfulTraffic && reportedConversions === 0)) {
    return 'weak';
  }

  return 'meaningful';
}

function buildMeaningfulNewCampaignReason(activeDays: number, strength: EarlySignalStrength): string {
  if (activeDays <= 1) {
    return `Only ${pluralize(activeDays, 'active day')}, so trend confidence is low despite meaningful first-day volume`;
  }

  if (strength === 'strong') {
    return `Only ${pluralize(activeDays, 'active day')}, but early efficiency is strong`;
  }

  if (strength === 'weak') {
    return `Only ${pluralize(activeDays, 'active day')}, so early efficiency needs more proof`;
  }

  return `Only ${pluralize(activeDays, 'active day')}, but early volume is already meaningful`;
}

function hasMixedRecentMovement(entity: EvaluatedEntity): boolean {
  const threshold = insightsConfig.signalModel.mixedSignalDeltaPct;
  const positiveDeltas = [
    metricDelta(entity, 'conversions'),
    metricDelta(entity, 'instagramFollows'),
    metricDelta(entity, 'instagramProfileVisits'),
    metricDelta(entity, 'revenue'),
    metricDelta(entity, 'roas'),
    metricDelta(entity, 'ctr'),
    metricDelta(entity, 'conversionRate'),
  ].some((delta) => delta !== null && delta >= threshold);
  const negativeDeltas = [
    metricDelta(entity, 'conversions'),
    metricDelta(entity, 'instagramFollows'),
    metricDelta(entity, 'instagramProfileVisits'),
    metricDelta(entity, 'revenue'),
    metricDelta(entity, 'roas'),
    metricDelta(entity, 'ctr'),
    metricDelta(entity, 'conversionRate'),
  ].some((delta) => delta !== null && delta <= threshold * -1);
  const positiveCostDeltas = [metricDelta(entity, 'cpa'), metricDelta(entity, 'costPerInstagramFollow'), metricDelta(entity, 'costPerInstagramProfileVisit'), metricDelta(entity, 'cpc'), metricDelta(entity, 'cpm')]
    .some((delta) => delta !== null && delta <= threshold * -1);
  const negativeCostDeltas = [metricDelta(entity, 'cpa'), metricDelta(entity, 'costPerInstagramFollow'), metricDelta(entity, 'costPerInstagramProfileVisit'), metricDelta(entity, 'cpc'), metricDelta(entity, 'cpm')]
    .some((delta) => delta !== null && delta >= threshold);

  return (positiveDeltas || positiveCostDeltas) && (negativeDeltas || negativeCostDeltas);
}

export function assessRecentSignal(
  entity: EvaluatedEntity,
  meaningfulSpend: number,
  interpretation?: ResolvedAccountInterpretation,
  decisionContext?: Pick<CampaignDecisionContext, 'primaryGoal'> | null,
): RecentSignalAssessment {
  const spend = metricCurrent(entity, 'spend') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const impressions = metricCurrent(entity, 'impressions') || 0;
  const conversions = primaryResultCurrent(entity, interpretation, decisionContext) || 0;
  const activeDays = entity.windows.current.daysWithData;
  const thresholds = resolveSignalThresholds(entity, meaningfulSpend);
  const hasMeaningfulTraffic = spend >= thresholds.meaningfulSpend || clicks >= thresholds.meaningfulClicks;
  const hasBaselineContext = Boolean(entity.selectedBaseline?.window.daysWithData);

  if (
    spend <= thresholds.lowVolumeSpend
    && clicks <= thresholds.lowVolumeClicks
    && impressions <= thresholds.lowVolumeImpressions
  ) {
    return {
      bucket: 'low_volume',
      label: 'Low volume',
      reason: clicks > 0
        ? `Only ${pluralize(Math.round(clicks), 'click')} so far`
        : impressions > 0
          ? `Only ${pluralize(Math.round(impressions), 'impression')} so far`
          : 'Too little activity to judge yet',
      thresholds,
    };
  }

  if (!hasMeaningfulTraffic) {
    return {
      bucket: 'low_volume',
      label: 'Low volume',
      reason: clicks > 0
        ? `Only ${pluralize(Math.round(clicks), 'click')} so far`
        : spend > 0
          ? 'Spend is still too light to judge'
          : 'Too little activity to judge yet',
      thresholds,
    };
  }

  if (activeDays <= 1 && (!hasBaselineContext || entity.windows.current.totalDays > 1)) {
    return {
      bucket: 'too_new',
      label: 'Too new',
      reason: buildMeaningfulNewCampaignReason(activeDays, resolveEarlySignalStrength(entity, thresholds, interpretation, decisionContext)),
      thresholds,
    };
  }

  if (hasMeaningfulTraffic && activeDays < thresholds.minTrendDays) {
    return {
      bucket: 'limited_trend',
      label: 'Limited trend data',
      reason: buildMeaningfulNewCampaignReason(activeDays, resolveEarlySignalStrength(entity, thresholds, interpretation, decisionContext)),
      thresholds,
    };
  }

  if (hasMeaningfulTraffic && conversions < thresholds.minConversions) {
    const resultMetric = availablePrimaryResultMetricName(entity, interpretation, decisionContext);
    const sparseOutcomeLabel = resultMetric === 'instagramProfileVisits'
      ? 'profile visits'
      : resultMetric === 'instagramFollows'
        ? 'followers'
        : interpretation?.usesCustomPrimaryResultLabels
          ? interpretation.primaryResultPlural
          : 'business outcomes';
    const zeroOutcomeReason = interpretation?.delayedMonetization
      ? `Traffic is meaningful, but ${sparseOutcomeLabel} have not landed yet`
      : interpretation?.usesCustomPrimaryResultLabels || resultMetric === 'instagramProfileVisits' || resultMetric === 'instagramFollows'
        ? `Traffic is meaningful and ${sparseOutcomeLabel} are still zero`
        : 'Traffic is meaningful and outcomes are still zero';

    return {
      bucket: 'sparse_outcomes',
      label: 'Sparse outcomes',
      reason: conversions > 0
        ? `Clicks are meaningful, but ${sparseOutcomeLabel} are still sparse`
        : zeroOutcomeReason,
      thresholds,
    };
  }

  if (hasMeaningfulTraffic && hasMixedRecentMovement(entity)) {
    return {
      bucket: 'mixed_signal',
      label: 'Mixed signal',
      reason: 'Enough volume, but results are still mixed',
      thresholds,
    };
  }

  return {
    bucket: 'ready',
    label: 'Enough signal',
    reason: 'Enough recent signal to judge',
    thresholds,
  };
}

export function hasStableMetricMovement(entity: EvaluatedEntity): boolean {
  const spendDelta = metricDelta(entity, 'spend');
  const ctrDelta = metricDelta(entity, 'ctr');
  const cpaDelta = metricDelta(entity, 'cpa');
  const costPerInstagramFollowDelta = metricDelta(entity, 'costPerInstagramFollow');
  const costPerInstagramProfileVisitDelta = metricDelta(entity, 'costPerInstagramProfileVisit');
  const roasDelta = metricDelta(entity, 'roas');
  const conversionRateDelta = metricDelta(entity, 'conversionRate');
  const efficiencyDeltas = [cpaDelta, costPerInstagramFollowDelta, costPerInstagramProfileVisitDelta, roasDelta, conversionRateDelta]
    .filter((delta): delta is number => delta !== null);

  if (spendDelta === null || Math.abs(spendDelta) > insightsConfig.stableFallback.spendTolerancePct) {
    return false;
  }

  if (efficiencyDeltas.length > 0) {
    return efficiencyDeltas.every((delta) => Math.abs(delta) <= insightsConfig.stableFallback.efficiencyTolerancePct);
  }

  return ctrDelta !== null && Math.abs(ctrDelta) <= insightsConfig.stableFallback.ctrTolerancePct;
}

export function hasEnoughSignalForStableAssessment(
  entity: EvaluatedEntity,
  confidence: number,
  meaningfulSpend: number,
): boolean {
  const signal = assessRecentSignal(entity, meaningfulSpend);

  return signal.bucket === 'ready' && confidence >= 0.6;
}

export function scoreInsight(
  entity: EvaluatedEntity,
  options: {
    primaryDelta: number | null;
    threshold: number;
    confidence: number;
    priority: number;
    supportingBonus?: number;
  },
): number {
  const baseline = entity.selectedBaseline?.window.metrics;
  const referenceSpend = Math.max(entity.windows.current.metrics.spend, baseline?.spend || 0);
  const referenceConversions = Math.max(
    entity.windows.current.metrics.conversions || 0,
    entity.windows.current.metrics.instagramFollows || 0,
    baseline?.conversions || 0,
    baseline?.instagramFollows || 0,
  );
  const referenceRevenue = Math.max(entity.windows.current.metrics.revenue || 0, baseline?.revenue || 0);
  const spendImpact = clamp(referenceSpend / 500, 0, 1) * 22;
  const conversionImpact = clamp(referenceConversions / 15, 0, 1) * 18;
  const revenueImpact = clamp(referenceRevenue / 1500, 0, 1) * 10;
  const magnitudeScore = options.primaryDelta === null
    ? 0
    : clamp(Math.abs(options.primaryDelta) / Math.max(options.threshold, 1), 0, 3) * 12;

  return Math.round(
    clamp(
      options.priority
      + spendImpact
      + conversionImpact
      + revenueImpact
      + magnitudeScore
      + options.confidence * 20
      + scopeBonus(entity)
      + (options.supportingBonus || 0),
      0,
      100,
    ),
  );
}

export function buildInsight(
  entity: EvaluatedEntity,
  context: RuleEvaluationContext,
  input: {
    type: DailyInsight['type'];
    whatHappened: string;
    why: string;
    action: string;
    confidence: number;
    score: number;
    signalBucket?: DailyInsight['signalBucket'];
    signalReason?: DailyInsight['signalReason'];
    evidenceStrength?: DailyInsight['evidenceStrength'];
    decisionReadiness?: DailyInsight['decisionReadiness'];
    actionability?: DailyInsight['actionability'];
    isProvisional?: boolean;
    statusLabel?: DailyInsight['statusLabel'];
    priorityGroup?: DailyInsight['priorityGroup'];
    metrics?: InsightMetricName[];
    forceCritical?: boolean;
    copyContext?: DailyInsight['copyContext'];
  },
): DailyInsight {
  const entityScopeKey = buildInsightEntityScopeKey({
    platform: entity.platform,
    accountId: entity.accountId,
    entityLevel: entity.entityLevel,
    entityId: entity.entityId,
  });
  const decisionContext = context.decisionContexts?.get(entity.key);
  const recommendationPolicy = context.recommendationPolicies?.get(entity.key);

  return {
    id: `${input.type}:${entityScopeKey}:${context.currentRange.start}:${context.currentRange.end}`,
    type: input.type,
      severity: chooseSeverity(input.score, input.forceCritical),
      score: input.score,
      confidence: input.confidence,
      signalBucket: input.signalBucket,
      signalReason: input.signalReason,
      evidenceStrength: input.evidenceStrength,
      decisionReadiness: input.decisionReadiness,
      actionability: input.actionability,
      isProvisional: input.isProvisional,
      statusLabel: input.statusLabel || getInsightStatusLabel(input.type),
      priorityGroup: input.priorityGroup || getInsightPriorityGroup(input.type, {
        actionability: input.actionability,
        isProvisional: input.isProvisional,
      }),
      platform: entity.platform,
    entityLevel: entity.entityLevel,
    entityLabel: resolveInsightEntityLabel(entity.platform, entity.entityLevel),
    entityId: entity.entityId,
    entityName: entity.entityName,
    ...(entity.parentCampaignId ? { parentCampaignId: entity.parentCampaignId } : {}),
    ...(entity.parentCampaignName ? { parentCampaignName: entity.parentCampaignName } : {}),
    accountId: entity.accountId,
    accountName: entity.accountName,
    observedAt: entity.latestObservedDate,
    whatHappened: input.whatHappened,
    why: input.why,
    action: input.action,
    copyContext: input.copyContext,
    ...(decisionContext ? { context: summarizeCampaignDecisionContext(decisionContext) } : {}),
    ...(recommendationPolicy ? { policy: summarizeRecommendationPolicy(recommendationPolicy) } : {}),
    ...(input.metrics?.length ? { metrics: buildMetrics(entity, input.metrics) } : {}),
    ...(context.includeDebug
      ? {
          debug: {
            ruleTriggered: input.type,
            baselineWindow: {
              key: entity.selectedBaseline?.key || null,
              label: entity.selectedBaseline?.label || null,
              start: entity.selectedBaseline?.window.range.start || null,
              end: entity.selectedBaseline?.window.range.end || null,
            },
            deltaPercentages: Object.fromEntries(
              Object.entries(entity.metrics).map(([metricName, details]) => [metricName, details.deltaPercentage]),
            ),
            confidenceInputs: {
              currentDaysWithData: entity.windows.current.daysWithData,
              currentWindowDays: entity.windows.current.totalDays,
              baselineDaysWithData: entity.selectedBaseline?.window.daysWithData || 0,
              spend: entity.windows.current.metrics.spend,
              impressions: entity.windows.current.metrics.impressions,
              clicks: entity.windows.current.metrics.clicks,
              conversions: entity.windows.current.metrics.conversions,
              instagramFollows: entity.windows.current.metrics.instagramFollows,
            },
          },
        }
      : {}),
  };
}

export function withInsightScore(insight: DailyInsight, score: number): DailyInsight {
  const nextScore = Math.max(0, Math.round(score));

  return {
    ...insight,
    score: nextScore,
    severity: chooseSeverity(nextScore),
  };
}

export function rangesOverlap(parent: DailyInsight, candidate: DailyInsight): boolean {
  if (parent.accountId === null && parent.entityLevel === 'account') {
    return true;
  }

  if (isLeafLevel(parent.entityLevel) && isLeafLevel(candidate.entityLevel)) {
    return buildLeafInsightScopeKey(parent) === buildLeafInsightScopeKey(candidate);
  }

  if (isLeafLevel(parent.entityLevel) || isLeafLevel(candidate.entityLevel)) {
    return parent.accountId !== null && parent.accountId === candidate.accountId;
  }

  if (parent.accountId === null || candidate.accountId === null) {
    return true;
  }

  return parent.accountId === candidate.accountId;
}

export function insightsOverlap(left: DailyInsight, right: DailyInsight): boolean {
  return rangesOverlap(left, right) || rangesOverlap(right, left);
}

function hasExactInsightScope(left: DailyInsight, right: DailyInsight): boolean {
  return left.platform === right.platform
    && left.accountId === right.accountId
    && left.entityLevel === right.entityLevel
    && left.entityId === right.entityId;
}

function hasCrossLevelCampaignScope(left: DailyInsight, right: DailyInsight): boolean {
  const levels = new Set([left.entityLevel, right.entityLevel]);
  if (!levels.has('campaign') || !levels.has('adset')) {
    return false;
  }

  const leftCampaignScopeId = getInsightCampaignScopeId(left);
  const rightCampaignScopeId = getInsightCampaignScopeId(right);

  return Boolean(
    leftCampaignScopeId
    && rightCampaignScopeId
    && left.platform === right.platform
    && left.accountId === right.accountId
    && leftCampaignScopeId === rightCampaignScopeId,
  );
}

function resolveInsightPriorityRank(insight: DailyInsight): number {
  return insightPriorityRank(getEffectiveInsightPriorityGroup(insight));
}

export function hasEquivalentCrossLevelCampaignInsight(left: DailyInsight, right: DailyInsight): boolean {
  const levels = new Set([left.entityLevel, right.entityLevel]);
  if (!levels.has('campaign') || !levels.has('adset')) {
    return false;
  }

  const leftCampaignScopeId = getInsightCampaignScopeId(left);
  const rightCampaignScopeId = getInsightCampaignScopeId(right);

  if (!leftCampaignScopeId || !rightCampaignScopeId) {
    return false;
  }

  return left.type === right.type
    && left.platform === right.platform
    && left.accountId === right.accountId
    && leftCampaignScopeId === rightCampaignScopeId
    && normalizeInsightCopy(left.whatHappened) === normalizeInsightCopy(right.whatHappened)
    && normalizeInsightCopy(left.why) === normalizeInsightCopy(right.why)
    && normalizeInsightCopy(left.action) === normalizeInsightCopy(right.action);
}

function canKeepSupportingLeafInsight(selected: DailyInsight[], overlapping: DailyInsight[], candidate: DailyInsight) {
  if (!isLeafLevel(candidate.entityLevel)) {
    return false;
  }

  if (overlapping.some((insight) => isLeafLevel(insight.entityLevel))) {
    return false;
  }

  return !selected.some(
    (insight) => insight.type === candidate.type && isLeafLevel(insight.entityLevel) && insight.accountId === candidate.accountId,
  );
}

export function makeGroupedInsights(insights: DailyInsight[]): Record<DailyInsight['severity'], DailyInsight[]> {
  return {
    critical: insights.filter((insight) => insight.severity === 'critical'),
    high: insights.filter((insight) => insight.severity === 'high'),
    medium: insights.filter((insight) => insight.severity === 'medium'),
    low: insights.filter((insight) => insight.severity === 'low'),
  };
}

export function filterTopInsights(insights: DailyInsight[], limit: number): DailyInsight[] {
  const selected: DailyInsight[] = [];

  for (const insight of insights) {
    const crossLevelCampaignMatch = selected.find((existing) => hasCrossLevelCampaignScope(existing, insight));
    if (crossLevelCampaignMatch) {
      const existingPriorityRank = resolveInsightPriorityRank(crossLevelCampaignMatch);
      const candidatePriorityRank = resolveInsightPriorityRank(insight);

      if (existingPriorityRank > candidatePriorityRank) {
        continue;
      }

      if (candidatePriorityRank > existingPriorityRank) {
        const existingIndex = selected.findIndex((existing) => existing.id === crossLevelCampaignMatch.id);
        if (existingIndex >= 0) {
          selected.splice(existingIndex, 1, insight);
        }
        continue;
      }
    }

    const overlappingSameType = selected.filter((existing) => existing.type === insight.type && insightsOverlap(existing, insight));

    if (selected.some((existing) => hasEquivalentCrossLevelCampaignInsight(existing, insight))) {
      continue;
    }

    if (overlappingSameType.length === 0) {
      selected.push(insight);
      if (selected.length >= limit) {
        break;
      }

      continue;
    }

    if (overlappingSameType.some((existing) => hasExactInsightScope(existing, insight))) {
      continue;
    }

    // Keep one concrete campaign/ad set example alongside a broader account issue.
    if (canKeepSupportingLeafInsight(selected, overlappingSameType, insight)) {
      selected.push(insight);
      if (selected.length >= limit) {
        break;
      }
    }
  }

  return selected;
}

export function hasCurrentActivity(entity: EvaluatedEntity): boolean {
  return entity.windows.current.metrics.spend > 0
    || entity.windows.current.metrics.clicks > 0
    || entity.windows.current.metrics.impressions > 0;
}
