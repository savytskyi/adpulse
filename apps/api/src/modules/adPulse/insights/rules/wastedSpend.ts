import { insightsConfig } from '../config';
import { assessEvidence } from '../evidence';
import {
  adaptiveSpendThreshold,
  availablePrimaryCostMetricName,
  availablePrimaryResultMetricName,
  buildInsight,
  computeConfidence,
  metricCurrent,
  primaryCostCurrent,
  primaryResultCurrent,
  scoreInsight,
} from '../ruleUtils';
import type { DailyInsight, InsightRule } from '../types';

function hasHealthyClickSignal(entity: Parameters<InsightRule>[0]): boolean {
  const ctr = metricCurrent(entity, 'ctr') || 0;
  const cpc = metricCurrent(entity, 'cpc') || 0;
  const baselineCtr = entity.selectedBaseline?.window.metrics.ctr || null;
  const baselineCpc = entity.selectedBaseline?.window.metrics.cpc || null;

  const ctrHealthy = ctr >= insightsConfig.thresholds.wastedSpend.healthyCtr
    || baselineCtr === null
    || ctr >= baselineCtr * 0.85;
  const cpcHealthy = cpc <= 0
    || baselineCpc === null
    || cpc <= baselineCpc * 1.2;

  return ctrHealthy && cpcHealthy;
}

export const evaluateWastedSpend: InsightRule = (entity, context) => {
  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const conversions = primaryResultCurrent(entity, context.interpretation, decisionContext);
  const currentCpa = primaryCostCurrent(entity, context.interpretation, decisionContext);
  const costMetric = availablePrimaryCostMetricName(entity, context.interpretation, decisionContext);
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const baselineCpa = entity.selectedBaseline?.window.metrics[costMetric] || null;
  const spendThreshold = adaptiveSpendThreshold(entity);
  const confidence = computeConfidence(entity, ['spend', 'clicks', resultMetric], { baselineOptional: true });
  const evidence = assessEvidence(entity);
  const healthyClickSignal = hasHealthyClickSignal(entity);
  const delayedMonetization = context.interpretation.delayedMonetization
    || decisionContext?.primaryGoal === 'traffic'
    || decisionContext?.primaryGoal === 'audience_growth'
    || decisionContext?.primaryGoal === 'awareness'
    || decisionContext?.primaryGoal === 'engagement';
  const policy = context.recommendationPolicies?.get(entity.key);
  const shouldStayDirectional = Boolean(
    policy?.shouldShowWaitForMoreData
    || policy?.forbiddenActions.includes('pause')
    || policy?.forbiddenActions.includes('roas_based_pause'),
  );

  if (spend > 0 && conversions === 0 && spend >= spendThreshold) {
    let type: DailyInsight['type'] = delayedMonetization && healthyClickSignal
      ? evidence.readiness === 'too_early'
        ? 'early_learning'
        : 'traffic_without_results'
      : evidence.readiness === 'too_early'
      ? 'early_learning'
      : healthyClickSignal && evidence.readiness === 'directional'
        ? 'traffic_without_results'
        : healthyClickSignal
          ? 'funnel_mismatch'
        : evidence.readiness === 'directional'
          ? 'traffic_without_results'
          : 'wasted_spend';

    if (shouldStayDirectional && type === 'wasted_spend') {
      type = policy?.shouldShowWaitForMoreData || evidence.readiness === 'too_early'
        ? 'early_learning'
        : 'traffic_without_results';
    }

    const priority = type === 'wasted_spend' ? 34 : type === 'funnel_mismatch' ? 26 : type === 'traffic_without_results' ? 22 : 18;

    return buildInsight(entity, context, {
      type,
      whatHappened: type === 'early_learning'
        ? 'Traffic is coming in, but it is still early.'
        : type === 'funnel_mismatch'
          ? 'People are clicking, but very few are turning into results.'
          : type === 'traffic_without_results'
            ? 'You are paying for traffic without enough results yet.'
            : 'Spend is likely being wasted.' ,
      why: type === 'early_learning'
        ? 'There is some traffic, but not enough evidence yet for a hard call.'
        : type === 'funnel_mismatch'
          ? 'Click-side engagement looks healthy enough, so the bottleneck may be after the click.'
          : type === 'traffic_without_results'
            ? delayedMonetization && healthyClickSignal
              ? 'Enough traffic landed to review this, but the selected KPI can still materialize later in a longer journey.'
              : 'Enough traffic landed to review this, but the problem may still be in the funnel or tracking.'
            : 'There is enough evidence that this spend is not turning into acceptable results.' ,
      action: type === 'early_learning'
        ? 'Let this run a bit longer before deciding.'
        : type === 'funnel_mismatch'
          ? 'Review the landing page and conversion path before changing budgets.'
          : type === 'traffic_without_results'
            ? delayedMonetization && healthyClickSignal
              ? 'Review audience quality, creative, and primary KPI efficiency before pausing.'
              : 'Inspect the funnel and search terms before pausing.'
          : entity.entityLevel !== 'account'
              ? 'Pause this campaign.'
              : 'Reduce spend by 30%.',
      confidence,
      evidenceStrength: evidence.strength,
      decisionReadiness: evidence.readiness,
      actionability: evidence.actionability,
      isProvisional: evidence.isProvisional,
      score: scoreInsight(entity, {
        primaryDelta: 100,
        threshold: 30,
        confidence,
        priority,
        supportingBonus: type === 'wasted_spend' ? 10 : healthyClickSignal ? 4 : 6,
      }),
      metrics: ['spend', 'clicks', resultMetric, costMetric, 'ctr', 'cpc', 'conversionRate'],
      forceCritical: type === 'wasted_spend',
    });
  }

  if (
    spend <= 0
    || (conversions ?? 0) > 0
    || currentCpa === null
    || baselineCpa === null
    || baselineCpa <= 0
    || spend < Math.max(insightsConfig.guards.minSpend, adaptiveSpendThreshold(entity, insightsConfig.adaptiveSpend.meaningfulActivityRatio))
  ) {
    return null;
  }

  const cpaRatio = currentCpa / baselineCpa;
  if (cpaRatio < insightsConfig.thresholds.wastedSpend.severeCpaRatio) {
    return null;
  }

  const type = shouldStayDirectional ? 'performance_drop' : 'wasted_spend';

  return buildInsight(entity, context, {
    type,
    whatHappened: `${context.interpretation.costMetricLabel} is far above normal.` ,
    why: shouldStayDirectional
      ? `Each result is costing more than usual, but the evidence does not justify a hard stop yet.`
      : `You are paying much more for each result than your recent average.` ,
    action: entity.entityLevel !== 'account'
      ? shouldStayDirectional ? 'Review this budget before making another change.' : 'Reduce this budget by 30%.'
      : 'Reduce spend by 20%.',
    confidence,
    evidenceStrength: evidence.strength,
    decisionReadiness: evidence.readiness,
    actionability: evidence.actionability,
    isProvisional: evidence.isProvisional,
    score: scoreInsight(entity, {
      primaryDelta: (cpaRatio - 1) * 100,
      threshold: 60,
      confidence,
      priority: shouldStayDirectional ? 22 : 32,
    }),
    metrics: ['spend', resultMetric, costMetric],
  });
};
