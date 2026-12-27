import { insightsConfig } from '../config';
import { assessEvidence } from '../evidence';
import {
  availablePrimaryResultMetricName,
  buildInsight,
  computeConfidence,
  metricCurrent,
  metricDelta,
  primaryResultCurrent,
  primaryResultDelta,
  scoreInsight,
} from '../ruleUtils';
import type { InsightRule } from '../types';

export const evaluateCostIncrease: InsightRule = (entity, context) => {
  if (!entity.selectedBaseline) {
    return null;
  }

  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const impressions = metricCurrent(entity, 'impressions') || 0;
  const conversions = primaryResultCurrent(entity, context.interpretation, decisionContext) || 0;
  const ctrDelta = metricDelta(entity, 'ctr');
  const cpcDelta = metricDelta(entity, 'cpc');
  const cpmDelta = metricDelta(entity, 'cpm');
  const conversionsDelta = primaryResultDelta(entity, context.interpretation, decisionContext);
  const roasDelta = metricDelta(entity, 'roas');
  const confidence = computeConfidence(entity, ['spend', 'clicks', 'impressions', 'cpc', 'cpm']);
  const evidence = assessEvidence(entity);
  const policy = context.recommendationPolicies?.get(entity.key);
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);

  if (
    spend < insightsConfig.thresholds.costIncrease.minSpend
    || clicks < insightsConfig.thresholds.costIncrease.minClicks
    || impressions < insightsConfig.thresholds.costIncrease.minImpressions
    || (ctrDelta !== null && ctrDelta <= -insightsConfig.thresholds.engagementDrop.ctrDropPct)
  ) {
    return null;
  }

  const costJump = (cpcDelta !== null && cpcDelta >= insightsConfig.thresholds.costIncrease.cpcRisePct)
    || (cpmDelta !== null && cpmDelta >= insightsConfig.thresholds.costIncrease.cpmRisePct);
  const resultsNotBetter = (conversionsDelta === null || conversionsDelta <= insightsConfig.thresholds.costIncrease.resultsFlatTolerancePct)
    && (conversions === 0 || roasDelta === null || roasDelta <= insightsConfig.thresholds.costIncrease.resultsFlatTolerancePct);

  if (!costJump || !resultsNotBetter) {
    return null;
  }

  if (decisionContext?.lifecycleStage === 'new' || policy?.shouldShowWaitForMoreData) {
    return buildInsight(entity, context, {
      type: 'early_learning',
      statusLabel: decisionContext?.lifecycleStage === 'new' ? 'Early volatility' : 'Limited cost signal',
      priorityGroup: 'learning',
      signalBucket: decisionContext?.lifecycleStage === 'new' ? 'too_new' : 'limited_trend',
      signalReason: decisionContext?.lifecycleStage === 'new'
        ? 'Costs are moving around, but this is newly active'
        : 'Costs rose, but evidence is not strong enough for a budget action',
      whatHappened: 'Early costs are moving around.',
      why: 'The campaign is still too early or too thin to call this a durable cost increase.',
      action: 'Keep this running and recheck after more data lands.',
      confidence,
      evidenceStrength: evidence.strength,
      decisionReadiness: 'too_early',
      actionability: 'watch',
      isProvisional: true,
      score: scoreInsight(entity, {
        primaryDelta: cpcDelta !== null && cpcDelta >= insightsConfig.thresholds.costIncrease.cpcRisePct ? cpcDelta : cpmDelta,
        threshold: insightsConfig.thresholds.costIncrease.cpcRisePct,
        confidence,
        priority: 12,
      }),
      metrics: ['spend', 'clicks', 'impressions', 'cpc', 'cpm', resultMetric],
    });
  }

  return buildInsight(entity, context, {
    type: 'cost_increase',
    whatHappened: cpcDelta !== null && cpcDelta >= insightsConfig.thresholds.costIncrease.cpcRisePct
      ? 'Each click is costing more than usual.'
      : 'Reach is costing more than usual.',
    why: `Costs rose, but results did not improve with them.` ,
    action: entity.entityLevel !== 'account'
      ? 'Reduce bids on this campaign.'
      : 'Move budget to the cheaper campaigns.',
    confidence,
    evidenceStrength: evidence.strength,
    decisionReadiness: evidence.readiness,
    actionability: evidence.actionability,
    isProvisional: evidence.isProvisional,
    score: scoreInsight(entity, {
      primaryDelta: cpcDelta !== null && cpcDelta >= insightsConfig.thresholds.costIncrease.cpcRisePct ? cpcDelta : cpmDelta,
      threshold: insightsConfig.thresholds.costIncrease.cpcRisePct,
      confidence,
      priority: 18,
    }),
    metrics: ['spend', 'clicks', 'impressions', 'cpc', 'cpm', resultMetric],
  });
};
