import { insightsConfig } from '../config';
import { resolveScaleOpportunityStatusLabel } from '../positiveLabeling';
import {
  buildInsight,
  computeConfidence,
  isStable,
  metricCurrent,
  metricDelta,
  availablePrimaryCostMetricName,
  availablePrimaryResultMetricName,
  primaryCostDelta,
  primaryResultCurrent,
  primaryResultDelta,
  scoreInsight,
} from '../ruleUtils';
import type { InsightRule } from '../types';

export const evaluateScalingOpportunity: InsightRule = (entity, context) => {
  if (!entity.selectedBaseline) {
    return null;
  }

  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const conversions = primaryResultCurrent(entity, context.interpretation, decisionContext) || 0;
  const roas = metricCurrent(entity, 'roas');
  const conversionsDelta = primaryResultDelta(entity, context.interpretation, decisionContext);
  const cpaDelta = primaryCostDelta(entity, context.interpretation, decisionContext);
  const roasDelta = metricDelta(entity, 'roas');
  const spendDelta = metricDelta(entity, 'spend');
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const costMetric = availablePrimaryCostMetricName(entity, context.interpretation, decisionContext);
  const confidence = computeConfidence(entity, ['spend', resultMetric, costMetric, 'roas']);
  const policy = context.recommendationPolicies?.get(entity.key);

  if (spend < insightsConfig.thresholds.scalingOpportunity.minSpend) {
    return null;
  }

  const hasSignal = (
    cpaDelta !== null
    && cpaDelta <= -insightsConfig.thresholds.scalingOpportunity.cpaDropPct
    && conversions >= insightsConfig.thresholds.scalingOpportunity.minConversions
  ) || (
    roasDelta !== null
    && roasDelta >= insightsConfig.thresholds.scalingOpportunity.roasRisePct
    && conversions > 0
  ) || (
    conversionsDelta !== null
    && conversionsDelta >= insightsConfig.thresholds.scalingOpportunity.conversionsRisePct
    && (spendDelta === null || spendDelta <= insightsConfig.thresholds.scalingOpportunity.maxSpendIncreasePct)
  );

  if (!hasSignal) {
    return null;
  }

  if (confidence < 0.7 || conversions < insightsConfig.thresholds.scalingOpportunity.minConversions || (roas !== null && roas < 1.5)) {
    return null;
  }

  const policyAllowsScale = !decisionContext && !policy
    ? true
    : Boolean(
      decisionContext
      && policy
      && !policy.shouldShowWaitForMoreData
      && (policy.strengthCap === 'soft_action' || policy.strengthCap === 'action' || policy.strengthCap === 'urgent_action')
      && !policy.forbiddenActions.includes('scale')
      && (decisionContext.lifecycleStage === 'stable' || decisionContext.lifecycleStage === 'stabilizing')
      && (decisionContext.evidenceQuality === 'moderate' || decisionContext.evidenceQuality === 'strong'),
    );

  let whatHappened = `This part of the account is doing better than usual.`;
  let why = `It is getting results more efficiently without a big spend jump.`;
  let primaryDelta = conversionsDelta;

  if (cpaDelta !== null && cpaDelta <= -insightsConfig.thresholds.scalingOpportunity.cpaDropPct) {
    whatHappened = `${context.interpretation.costMetricLabel} is much lower than usual.`;
    primaryDelta = cpaDelta;
  } else if (roasDelta !== null && roasDelta >= insightsConfig.thresholds.scalingOpportunity.roasRisePct) {
    whatHappened = `You are getting more back for the money spent.`;
    primaryDelta = roasDelta;
  } else if (conversionsDelta !== null) {
    whatHappened = `${context.interpretation.primaryResultPlural} are rising without the same jump in spend.`;
    primaryDelta = conversionsDelta;
  }

  if (spendDelta !== null && isStable(spendDelta, insightsConfig.thresholds.performanceDrop.spendFlatTolerancePct)) {
    why = `Spend stayed close to normal while results improved.`;
  }

  return buildInsight(entity, context, {
    type: policyAllowsScale ? 'scaling_opportunity' : 'positive_spike',
    statusLabel: policyAllowsScale ? resolveScaleOpportunityStatusLabel(context.interpretation) : 'Early positive signal',
    whatHappened,
    why,
    action: policyAllowsScale ? 'Increase this budget by 20%.' : 'Keep this running and recheck before scaling.',
    confidence,
    score: scoreInsight(entity, {
      primaryDelta,
      threshold: insightsConfig.thresholds.scalingOpportunity.roasRisePct,
      confidence,
      priority: policyAllowsScale ? 22 : 16,
      supportingBonus: conversions >= 5 ? 4 : 0,
    }),
    priorityGroup: policyAllowsScale ? 'opportunity' : 'watch',
    metrics: ['spend', resultMetric, costMetric, 'roas'],
  });
};
