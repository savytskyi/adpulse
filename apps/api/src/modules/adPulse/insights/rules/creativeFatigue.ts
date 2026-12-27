import { finalizeMoneyMetrics, mergeMetricAccumulators, createMetricAccumulator } from '../../reportMetricPolicy';
import { insightsConfig } from '../config';
import { assessEvidence } from '../evidence';
import { buildInsight, computeConfidence, metricCurrent, metricDelta, scoreInsight } from '../ruleUtils';
import type { InsightRule } from '../types';

function buildDailySignals(entity: Parameters<InsightRule>[0], range: Parameters<InsightRule>[1]['currentRange']) {
  return Array.from(entity.daily.entries())
    .filter(([date, totals]) => date >= range.start && date <= range.end && (totals.impressions > 0 || totals.clicks > 0 || totals.spend > 0))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, totals]) => ({ date, totals, ...finalizeMoneyMetrics(totals) }));
}

function summarizeWindow(window: ReturnType<typeof buildDailySignals>) {
  const aggregate = createMetricAccumulator();
  for (const { totals } of window) mergeMetricAccumulators(aggregate, totals);
  return finalizeMoneyMetrics(aggregate);
}

function resolveCreativeFatigueAfterDays(entity: Parameters<InsightRule>[0], context: Parameters<InsightRule>[1]) {
  if (!context.interpretation.creativeFatigueSensitive) {
    return null;
  }

  const signals = buildDailySignals(entity, context.currentRange);
  if (signals.length < 4) {
    return null;
  }

  const { ctr: earlyCtr, cpc: earlyCpc, conversionRate: earlyConversionRate } = summarizeWindow(signals.slice(0, 2));
  const { ctr: lateCtr, cpc: lateCpc, conversionRate: lateConversionRate } = summarizeWindow(signals.slice(-2));

  const ctrDropped = earlyCtr !== null && lateCtr !== null && lateCtr <= earlyCtr * 0.75;
  const cpcRose = earlyCpc !== null && lateCpc !== null && lateCpc >= earlyCpc * 1.18;
  const efficiencySoftened = earlyConversionRate !== null
    && lateConversionRate !== null
    && lateConversionRate <= earlyConversionRate * 0.75;

  if (!ctrDropped || (!cpcRose && !efficiencySoftened)) {
    return null;
  }

  const triggerIndex = signals.findIndex((signal, index) => {
    if (index < 2) {
      return false;
    }

    return (signal.ctr !== null && earlyCtr !== null && signal.ctr <= earlyCtr * 0.8)
      || (cpcRose && signal.cpc !== null && earlyCpc !== null && signal.cpc >= earlyCpc * 1.12)
      || (efficiencySoftened && signal.conversionRate !== null && earlyConversionRate !== null && signal.conversionRate <= earlyConversionRate * 0.8);
  });

  return triggerIndex >= 0 ? triggerIndex + 1 : 4;
}

export const evaluateEngagementDrop: InsightRule = (entity, context) => {
  const impressions = metricCurrent(entity, 'impressions') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const ctrDelta = metricDelta(entity, 'ctr');
  const cpcDelta = metricDelta(entity, 'cpc');
  const cpaDelta = metricDelta(entity, 'cpa');
  const roasDelta = metricDelta(entity, 'roas');
  const fatigueAfterDays = resolveCreativeFatigueAfterDays(entity, context);
  const confidence = computeConfidence(entity, ['impressions', 'clicks', 'ctr'], { baselineOptional: true });
  const evidence = assessEvidence(entity);
  const decisionContext = context.decisionContexts?.get(entity.key);

  if (
    impressions < insightsConfig.thresholds.engagementDrop.minImpressions
    || clicks < insightsConfig.thresholds.engagementDrop.minClicks
    || ctrDelta === null
    || ctrDelta > -insightsConfig.thresholds.engagementDrop.ctrDropPct
  ) {
    return null;
  }

  if (
    (decisionContext?.primaryGoal === 'profit' || decisionContext?.primaryGoal === 'purchases')
    && !(cpaDelta !== null && cpaDelta >= insightsConfig.thresholds.performanceDrop.cpaRisePct)
    && !(roasDelta !== null && roasDelta <= -insightsConfig.thresholds.performanceDrop.roasDropPct)
  ) {
    return null;
  }

  return buildInsight(entity, context, {
    type: 'engagement_drop',
    whatHappened: `Fewer people clicked your ads than usual.` ,
    why: cpcDelta !== null && cpcDelta >= insightsConfig.thresholds.engagementDrop.cpcRisePct
      ? `Click costs went up while interest fell.`
      : `Your ads are getting less response than they did recently.` ,
    action: 'Refresh the creative.',
    confidence,
    evidenceStrength: evidence.strength,
    decisionReadiness: evidence.readiness,
    actionability: evidence.actionability,
    isProvisional: evidence.isProvisional,
    score: scoreInsight(entity, {
      primaryDelta: ctrDelta,
      threshold: insightsConfig.thresholds.engagementDrop.ctrDropPct,
      confidence,
        priority: decisionContext?.primaryGoal === 'audience_growth' || decisionContext?.primaryGoal === 'engagement'
          ? fatigueAfterDays ? 26 : 22
          : fatigueAfterDays ? 22 : 18,
      supportingBonus: (cpcDelta !== null && cpcDelta > 0 ? 3 : 0) + (fatigueAfterDays ? 3 : 0),
    }),
    metrics: ['impressions', 'clicks', 'ctr', 'cpc'],
    copyContext: fatigueAfterDays ? { creativeFatigueAfterDays: fatigueAfterDays } : undefined,
  });
};
