import { insightsConfig } from './config';
import { buildInsightReadinessMetadata } from './evidence';
import { buildCampaignBenchmarks, type CampaignBenchmarks } from './campaignBenchmarks';
import {
  assessRecentSignal,
  availablePrimaryCostMetricName,
  availablePrimaryResultMetricName,
  buildInsight,
  computeConfidence,
  hasCurrentActivity,
  hasEnoughSignalForStableAssessment,
  hasStableMetricMovement,
  isStable,
  metricCurrent,
  metricDelta,
  primaryCostCurrent,
  primaryCostDelta,
  primaryResultCurrent,
  primaryResultDelta,
  scoreInsight,
} from './ruleUtils';
import { evaluateCostIncrease } from './rules/costInflation';
import { evaluateEngagementDrop } from './rules/creativeFatigue';
import { evaluatePerformanceDrop } from './rules/performanceDrop';
import { evaluatePositiveSpike } from './rules/positiveAnomaly';
import { evaluateTrafficQualityIssue } from './rules/targetingOrTrafficQualityIssue';
import { evaluateDataTrackingIssue } from './rules/trackingOrDataAnomaly';
import { resolveScaleOpportunityStatusLabel } from './positiveLabeling';
import type { DailyInsight, EvaluatedEntity, InsightRule, RuleEvaluationContext } from './types';

function pickBestInsight(insights: DailyInsight[]): DailyInsight | null {
  if (insights.length === 0) {
    return null;
  }

  return [...insights].sort((left, right) => right.score - left.score)[0];
}

function isBestCurrentRoas(entity: EvaluatedEntity, benchmarks: CampaignBenchmarks) {
  const roas = metricCurrent(entity, 'roas');
  return roas !== null && benchmarks.maxRoas !== null && roas >= benchmarks.maxRoas;
}

function isBestCurrentCpa(entity: EvaluatedEntity, benchmarks: CampaignBenchmarks) {
  const cpa = primaryCostCurrent(entity, null);
  return cpa !== null && benchmarks.minCpa !== null && cpa <= benchmarks.minCpa;
}

function hasHealthyClickSignal(entity: EvaluatedEntity): boolean {
  const ctr = metricCurrent(entity, 'ctr') || 0;
  const baselineCtr = entity.selectedBaseline?.window.metrics.ctr || null;

  return ctr >= insightsConfig.campaignDecision.noConversion.healthyCtr
    || (baselineCtr !== null && ctr >= baselineCtr * 0.85);
}

function buildZeroConversionInsight(
  entity: EvaluatedEntity,
  context: RuleEvaluationContext,
  benchmarks: CampaignBenchmarks,
): DailyInsight {
  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const ctr = metricCurrent(entity, 'ctr') || 0;
  const baselineConversionRate = entity.selectedBaseline?.window.metrics.conversionRate || null;
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const confidence = computeConfidence(entity, ['spend', 'impressions', 'clicks', resultMetric, 'ctr'], {
    baselineOptional: true,
  });
  const budgetMeaningfulSpend = decisionContext?.dailyBudgetMinor
    ? (decisionContext.dailyBudgetMinor / 100) * Math.max(decisionContext.activeDaysInWindow || 1, 1)
    : 0;
  const meaningfulSpend = Math.max(benchmarks.materialSpend, insightsConfig.campaignDecision.noConversion.meaningfulSpend, budgetMeaningfulSpend);
  const severeSpend = Math.max(meaningfulSpend, insightsConfig.campaignDecision.noConversion.severeSpend);
  const severeClicks = insightsConfig.campaignDecision.noConversion.severeClicks;
  const signal = assessRecentSignal(entity, meaningfulSpend, context.interpretation, decisionContext);
  const policy = context.recommendationPolicies?.get(entity.key);
  const softOutcomeGoal = decisionContext?.primaryGoal === 'traffic'
    || decisionContext?.primaryGoal === 'audience_growth'
    || decisionContext?.primaryGoal === 'awareness'
    || decisionContext?.primaryGoal === 'engagement';
  const policyBlocksHardStop = Boolean(
    policy?.shouldShowWaitForMoreData
    || policy?.forbiddenActions.includes('pause')
    || policy?.forbiddenActions.includes('roas_based_pause'),
  );
  const meaningfulZeroResultClicks = Math.max(
    signal.thresholds.meaningfulClicks,
    insightsConfig.campaignDecision.noConversion.meaningfulClicks,
  );
  const earlyEscalationClicks = Math.max(
    severeClicks,
    signal.thresholds.meaningfulClicks + insightsConfig.campaignDecision.noConversion.earlyEscalationClickBuffer,
  );
  const earlyEscalationSpend = Math.max(
    severeSpend,
    Math.round(signal.thresholds.meaningfulSpend * insightsConfig.campaignDecision.noConversion.earlyEscalationSpendMultiplier),
  );
  const directResponseLikelyWaste = !softOutcomeGoal && !context.interpretation.delayedMonetization && (
    clicks >= earlyEscalationClicks
    || (spend >= earlyEscalationSpend && clicks >= meaningfulZeroResultClicks)
  );
  const zeroOutcomeLabel = resultMetric === 'instagramProfileVisits'
    ? 'profile visits'
    : resultMetric === 'instagramFollows'
      ? 'followers'
      : context.interpretation.primaryResultPlural;
  const zeroOutcomeSignalReason = !softOutcomeGoal && !context.interpretation.delayedMonetization
    ? clicks >= earlyEscalationClicks
      ? 'Enough clicks have landed to flag this as a likely waste case'
      : context.interpretation.usesCustomPrimaryResultLabels || resultMetric === 'instagramProfileVisits' || resultMetric === 'instagramFollows'
        ? `Traffic is meaningful and ${zeroOutcomeLabel} are still zero`
        : 'Traffic is meaningful and outcomes are still zero'
    : null;
  const sparseOutcomesStayLearning = signal.bucket === 'sparse_outcomes' && (
    context.interpretation.delayedMonetization
      ? spend < severeSpend && clicks < severeClicks
      : softOutcomeGoal || (spend <= severeSpend && clicks < meaningfulZeroResultClicks)
  );
  const treatAsLearning = signal.bucket === 'low_volume'
    || (!directResponseLikelyWaste && (signal.bucket === 'too_new' || signal.bucket === 'limited_trend'))
    || sparseOutcomesStayLearning
    || (policyBlocksHardStop && signal.bucket !== 'ready');
  const suspiciousMissingResults = spend >= insightsConfig.campaignDecision.noConversion.trackingSpend
    && clicks >= insightsConfig.campaignDecision.noConversion.trackingClicks
    && hasHealthyClickSignal(entity)
    && (
      (baselineConversionRate !== null && baselineConversionRate >= insightsConfig.campaignDecision.noConversion.baselineConversionRateFloor)
      || ctr >= insightsConfig.campaignDecision.noConversion.healthyCtr
    );

  if (treatAsLearning) {
    return buildInsight(entity, context, {
      type: 'early_learning',
      whatHappened: '',
      why: '',
      action: '',
      confidence,
      score: signal.bucket === 'sparse_outcomes' ? 56 : signal.bucket === 'limited_trend' ? 53 : 52,
      statusLabel: signal.label,
      signalBucket: signal.bucket,
      signalReason: signal.reason,
      priorityGroup: 'learning',
      metrics: ['spend', 'impressions', 'clicks', resultMetric, 'ctr'],
      ...buildInsightReadinessMetadata('too_early'),
    });
  }

  if ((softOutcomeGoal || context.interpretation.delayedMonetization) && hasHealthyClickSignal(entity)) {
    const readiness = spend >= severeSpend || clicks >= severeClicks ? 'directional' : 'too_early';
    const keepSoftCampaignLearning = softOutcomeGoal && !context.interpretation.delayedMonetization;
    const type: DailyInsight['type'] = readiness === 'directional' && !keepSoftCampaignLearning ? 'traffic_without_results' : 'early_learning';

    return buildInsight(entity, context, {
      type,
      whatHappened: '',
      why: '',
      action: '',
      confidence,
      score: scoreInsight(entity, {
        primaryDelta: 100,
        threshold: 30,
        confidence,
        priority: type === 'traffic_without_results' ? 24 : 18,
        supportingBonus: 3,
      }),
      statusLabel: type === 'traffic_without_results' ? 'Spending without results' : 'Still learning',
      priorityGroup: type === 'traffic_without_results' ? 'watch' : 'learning',
      metrics: ['spend', 'clicks', resultMetric, 'ctr', 'conversionRate'],
      ...(type === 'early_learning'
        ? {
            signalBucket: 'sparse_outcomes' as const,
            signalReason: context.interpretation.usesCustomPrimaryResultLabels
              ? `Clicks are meaningful, but ${context.interpretation.primaryResultPlural} are still sparse`
              : resultMetric === 'instagramProfileVisits'
                ? 'Profile-visit efficiency is measurable, but purchases are not connected to this campaign'
                : softOutcomeGoal
                  ? 'Traffic efficiency is measurable, but revenue is not attributed yet'
                  : 'Clicks are meaningful, but business outcomes are still sparse',
          }
        : {}),
      ...buildInsightReadinessMetadata(readiness),
    });
  }

  if (suspiciousMissingResults && !policyBlocksHardStop) {
    const readiness = spend >= severeSpend || clicks >= severeClicks ? 'actionable' : 'directional';

    return buildInsight(entity, context, {
      type: 'funnel_mismatch',
      whatHappened: '',
      why: '',
      action: '',
      confidence,
      score: scoreInsight(entity, {
        primaryDelta: 100,
        threshold: 30,
        confidence,
        priority: readiness === 'actionable' ? 34 : 30,
        supportingBonus: clicks >= severeClicks ? 4 : 0,
      }),
      statusLabel: 'Check tracking',
      signalReason: zeroOutcomeSignalReason || undefined,
      priorityGroup: 'fix_now',
      metrics: ['spend', 'clicks', resultMetric, 'ctr', 'conversionRate'],
      ...buildInsightReadinessMetadata(readiness),
    });
  }

  const readiness = entity.windows.current.daysWithData >= 2
    || spend >= severeSpend * 1.5
    || clicks >= severeClicks
    ? 'actionable'
    : 'directional';
  const type: DailyInsight['type'] = !policyBlocksHardStop && readiness === 'actionable' && (spend >= severeSpend || entity.windows.current.daysWithData >= 2)
    ? 'wasted_spend'
    : 'traffic_without_results';

  return buildInsight(entity, context, {
    type,
    whatHappened: '',
    why: '',
    action: '',
    confidence,
    score: scoreInsight(entity, {
      primaryDelta: 100,
      threshold: 30,
      confidence,
      priority: type === 'wasted_spend' ? 36 : 30,
      supportingBonus: spend >= severeSpend || clicks >= severeClicks ? 6 : 2,
    }),
    statusLabel: type === 'wasted_spend' ? 'Wasting spend' : 'Spending without results',
    signalReason: zeroOutcomeSignalReason || undefined,
    priorityGroup: type === 'wasted_spend' ? 'fix_now' : policyBlocksHardStop ? 'watch' : 'fix_now',
    metrics: ['spend', 'clicks', resultMetric, 'ctr', 'conversionRate'],
    forceCritical: type === 'wasted_spend',
    ...buildInsightReadinessMetadata(readiness),
  });
}

function hasWeakAbsoluteOutcome(roas: number | null, conversions: number, spend: number, meaningfulSpend: number) {
  if (roas !== null && roas < 1) {
    return true;
  }

  return spend >= meaningfulSpend && conversions <= 1;
}

function isScaleReadyCampaign(roas: number | null, conversions: number, confidence: number, spend: number, meaningfulSpend: number) {
  if (confidence < 0.7 || hasWeakAbsoluteOutcome(roas, conversions, spend, meaningfulSpend)) {
    return false;
  }

  if (conversions < Math.max(insightsConfig.campaignDecision.scaling.minConversions, 3)) {
    return false;
  }

  return roas === null || roas >= 1.5;
}

function buildOpportunityMetadata(isScaleReady: boolean) {
  if (isScaleReady) {
    return {
      evidenceStrength: 'strong' as const,
      decisionReadiness: 'actionable' as const,
      actionability: 'review' as const,
      isProvisional: false,
    };
  }

  return {
    evidenceStrength: 'moderate' as const,
    decisionReadiness: 'directional' as const,
    actionability: 'review' as const,
    isProvisional: false,
  };
}

function evaluateScalingCandidate(
  entity: EvaluatedEntity,
  context: RuleEvaluationContext,
  benchmarks: CampaignBenchmarks,
): DailyInsight | null {
  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const conversions = primaryResultCurrent(entity, context.interpretation, decisionContext) || 0;
  const roas = metricCurrent(entity, 'roas');
  const cpa = primaryCostCurrent(entity, context.interpretation, decisionContext);
  const roasDelta = metricDelta(entity, 'roas');
  const cpaDelta = primaryCostDelta(entity, context.interpretation, decisionContext);
  const conversionsDelta = primaryResultDelta(entity, context.interpretation, decisionContext);
  const spendDelta = metricDelta(entity, 'spend');
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const costMetric = availablePrimaryCostMetricName(entity, context.interpretation, decisionContext);
  const confidence = computeConfidence(entity, ['spend', 'clicks', resultMetric, costMetric, 'roas'], {
    baselineOptional: true,
  });
  const meaningfulSpend = Math.max(benchmarks.materialSpend, insightsConfig.campaignDecision.scaling.minSpend);
  const baselineImproved = (
    cpaDelta !== null
    && cpaDelta <= -insightsConfig.campaignDecision.scaling.baselineCpaDropPct
  ) || (
    roasDelta !== null
    && roasDelta >= insightsConfig.campaignDecision.scaling.baselineRoasRisePct
  ) || (
    conversionsDelta !== null
    && conversionsDelta >= insightsConfig.campaignDecision.scaling.baselineConversionsRisePct
    && (spendDelta === null || spendDelta <= insightsConfig.campaignDecision.scaling.maxSpendIncreasePct)
  );
  const strongVsPeers = (
    roas !== null
    && benchmarks.medianRoas !== null
    && benchmarks.medianRoas > 0
    && roas >= benchmarks.medianRoas * insightsConfig.campaignDecision.scaling.peerRoasMultiplier
  ) || (
    cpa !== null
    && benchmarks.medianCpa !== null
    && benchmarks.medianCpa > 0
    && cpa <= benchmarks.medianCpa * insightsConfig.campaignDecision.scaling.peerCpaMultiplier
  );
  const bestCurrentPerformer = benchmarks.positiveCampaignCount >= 2 && (isBestCurrentRoas(entity, benchmarks) || isBestCurrentCpa(entity, benchmarks));

  if (conversions <= 0 || spend < meaningfulSpend || clicks <= 0) {
    return null;
  }

  if (!baselineImproved && !strongVsPeers && !bestCurrentPerformer) {
    return null;
  }

  const isFullScalingSignal = (strongVsPeers || baselineImproved || bestCurrentPerformer)
    && isScaleReadyCampaign(roas, conversions, confidence, spend, meaningfulSpend);
  const policy = context.recommendationPolicies?.get(entity.key);
  const policyAllowsScale = Boolean(
    isFullScalingSignal
    && decisionContext
    && policy
    && !policy.shouldShowWaitForMoreData
    && (policy.strengthCap === 'soft_action' || policy.strengthCap === 'action' || policy.strengthCap === 'urgent_action')
    && !policy.forbiddenActions.includes('scale')
    && (decisionContext.lifecycleStage === 'stable' || decisionContext.lifecycleStage === 'stabilizing')
    && (decisionContext.evidenceQuality === 'moderate' || decisionContext.evidenceQuality === 'strong'),
  );
  const opportunityMetadata = buildOpportunityMetadata(policyAllowsScale);

  return buildInsight(entity, context, {
    type: policyAllowsScale ? 'scaling_opportunity' : 'positive_spike',
    whatHappened: '',
    why: '',
    action: '',
    confidence,
    score: scoreInsight(entity, {
      primaryDelta: roasDelta ?? (cpaDelta !== null ? Math.abs(cpaDelta) : conversionsDelta),
      threshold: insightsConfig.campaignDecision.scaling.baselineRoasRisePct,
      confidence,
      priority: isFullScalingSignal ? 26 : 20,
      supportingBonus: bestCurrentPerformer ? 4 : 0,
    }),
    statusLabel: policyAllowsScale ? resolveScaleOpportunityStatusLabel(context.interpretation) : 'Early positive signal',
    priorityGroup: policyAllowsScale ? 'opportunity' : 'watch',
    metrics: ['spend', 'clicks', resultMetric, costMetric, 'roas'],
    ...opportunityMetadata,
  });
}

function buildFallbackCampaignInsight(
  entity: EvaluatedEntity,
  context: RuleEvaluationContext,
  benchmarks: CampaignBenchmarks,
): DailyInsight {
  const decisionContext = context.decisionContexts?.get(entity.key);
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const costMetric = availablePrimaryCostMetricName(entity, context.interpretation, decisionContext);
  const confidence = computeConfidence(entity, ['spend', 'clicks', resultMetric, costMetric, 'roas'], {
    baselineOptional: true,
  });
  const meaningfulSpend = Math.max(benchmarks.materialSpend, insightsConfig.campaignDecision.stable.minSpend);
  const signal = assessRecentSignal(entity, meaningfulSpend, context.interpretation, decisionContext);
  const enoughToJudgeAsStable = hasEnoughSignalForStableAssessment(entity, confidence, meaningfulSpend)
    && hasStableMetricMovement(entity);

  if (enoughToJudgeAsStable) {
    return buildInsight(entity, context, {
      type: 'stable_performance',
      whatHappened: '',
      why: '',
      action: '',
      confidence,
      signalBucket: 'ready',
      signalReason: 'Enough recent signal to judge',
      score: 54,
      statusLabel: 'Stable',
      priorityGroup: 'watch',
      metrics: ['spend', 'clicks', resultMetric, costMetric, 'roas'],
      ...buildInsightReadinessMetadata(isStable(metricDelta(entity, 'spend')) ? 'actionable' : 'directional'),
    });
  }

  const fallbackSignal = signal.bucket === 'ready'
    ? {
        bucket: 'mixed_signal' as const,
        label: 'Mixed signal',
        reason: 'Enough volume, but results are still mixed',
      }
    : signal;

  return buildInsight(entity, context, {
    type: 'early_learning',
    whatHappened: '',
    why: '',
    action: '',
    confidence,
    score: fallbackSignal.bucket === 'mixed_signal' ? 56 : fallbackSignal.bucket === 'sparse_outcomes' ? 55 : 50,
    statusLabel: fallbackSignal.label,
    signalBucket: fallbackSignal.bucket,
    signalReason: fallbackSignal.reason,
    priorityGroup: 'learning',
    metrics: ['spend', 'impressions', 'clicks', resultMetric],
    ...buildInsightReadinessMetadata('too_early'),
  });
}

export function evaluateCampaignInsight(
  entity: EvaluatedEntity,
  context: RuleEvaluationContext,
  benchmarks: CampaignBenchmarks,
): DailyInsight | null {
  if (!hasCurrentActivity(entity)) {
    return null;
  }

  const trackingIssue = evaluateDataTrackingIssue(entity, context);
  if (trackingIssue) {
    return trackingIssue;
  }

  const decisionContext = context.decisionContexts?.get(entity.key);
  if ((primaryResultCurrent(entity, context.interpretation, decisionContext) || 0) === 0 && (metricCurrent(entity, 'spend') || 0) > 0) {
    return buildZeroConversionInsight(entity, context, benchmarks);
  }

  const negativeCandidate = pickBestInsight(
    [
      evaluatePerformanceDrop(entity, context),
      evaluateTrafficQualityIssue(entity, context),
      evaluateEngagementDrop(entity, context),
      evaluateCostIncrease(entity, context),
    ].filter((insight): insight is DailyInsight => Boolean(insight)),
  );
  const positiveCandidate = evaluateScalingCandidate(entity, context, benchmarks)
    || evaluatePositiveSpike(entity, context)
    || null;

  if (negativeCandidate && (!positiveCandidate || negativeCandidate.score >= positiveCandidate.score - 8)) {
    return negativeCandidate;
  }

  if (positiveCandidate) {
    return positiveCandidate;
  }

  return buildFallbackCampaignInsight(entity, context, benchmarks);
}

export function evaluateCampaignInsights(
  entities: EvaluatedEntity[],
  context: RuleEvaluationContext,
): DailyInsight[] {
  const campaignEntities = entities.filter((entity) => entity.seriesLevel === 'campaign');
  const benchmarks = buildCampaignBenchmarks(campaignEntities);

  return campaignEntities
    .map((entity) => evaluateCampaignInsight(entity, context, benchmarks))
    .filter((insight): insight is DailyInsight => Boolean(insight));
}

export const accountLevelInsightRules: InsightRule[] = [evaluateDataTrackingIssue];
