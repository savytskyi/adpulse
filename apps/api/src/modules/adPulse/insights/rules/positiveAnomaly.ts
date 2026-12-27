import { insightsConfig } from '../config';
import {
  buildInsight,
  computeConfidence,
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

export const evaluatePositiveSpike: InsightRule = (entity, context) => {
  if (!entity.selectedBaseline) {
    return null;
  }

  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const conversions = primaryResultCurrent(entity, context.interpretation, decisionContext) || 0;
  const conversionsDelta = primaryResultDelta(entity, context.interpretation, decisionContext);
  const cpaDelta = primaryCostDelta(entity, context.interpretation, decisionContext);
  const roasDelta = metricDelta(entity, 'roas');
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const costMetric = availablePrimaryCostMetricName(entity, context.interpretation, decisionContext);
  const confidence = computeConfidence(entity, ['spend', resultMetric, costMetric, 'roas']);

  if (spend < insightsConfig.thresholds.positiveSpike.minSpend) {
    return null;
  }

  const hasSignal = (
    conversionsDelta !== null && conversionsDelta >= insightsConfig.thresholds.positiveSpike.conversionsRisePct
  ) || (
    cpaDelta !== null && cpaDelta <= -insightsConfig.thresholds.positiveSpike.cpaDropPct && conversions > 0
  ) || (
    roasDelta !== null && roasDelta >= insightsConfig.thresholds.positiveSpike.roasRisePct && conversions > 0
  );

  if (!hasSignal) {
    return null;
  }

  return buildInsight(entity, context, {
    type: 'positive_spike',
    whatHappened: conversionsDelta !== null && conversionsDelta >= insightsConfig.thresholds.positiveSpike.conversionsRisePct
      ? 'Results improved sharply.'
      : cpaDelta !== null && cpaDelta <= -insightsConfig.thresholds.positiveSpike.cpaDropPct
        ? `${context.interpretation.costMetricLabel} improved sharply.`
        : 'You are getting much more back from the same spend.',
    why: `This is much better than the recent average.` ,
    action: 'Watch this closely and scale it carefully if it holds.',
    confidence,
    score: scoreInsight(entity, {
      primaryDelta: conversionsDelta !== null ? conversionsDelta : cpaDelta !== null ? cpaDelta : roasDelta,
      threshold: insightsConfig.thresholds.positiveSpike.conversionsRisePct,
      confidence,
      priority: 18,
    }),
    metrics: ['spend', resultMetric, costMetric, 'roas'],
  });
};
