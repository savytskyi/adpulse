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

export const evaluateTrafficQualityIssue: InsightRule = (entity, context) => {
  if (!entity.selectedBaseline) {
    return null;
  }

  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const conversions = primaryResultCurrent(entity, context.interpretation, decisionContext) || 0;
  const conversionsDelta = primaryResultDelta(entity, context.interpretation, decisionContext);
  const conversionRateDelta = metricDelta(entity, 'conversionRate');
  const clicksDelta = metricDelta(entity, 'clicks');
  const ctrDelta = metricDelta(entity, 'ctr');
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const confidence = computeConfidence(entity, ['spend', 'clicks', resultMetric, 'conversionRate']);
  const evidence = assessEvidence(entity);
  const policy = context.recommendationPolicies?.get(entity.key);

  if (conversions === 0) {
    return null;
  }

  if (
    spend < insightsConfig.thresholds.trafficQuality.minSpend
    || clicks < insightsConfig.thresholds.trafficQuality.minClicks
    || conversions > 0 && (conversionRateDelta === null || conversionRateDelta > -insightsConfig.thresholds.trafficQuality.conversionRateDropPct)
  ) {
    return null;
  }

  const trafficHeldUp = (clicksDelta === null || clicksDelta >= -insightsConfig.thresholds.trafficQuality.clicksStableTolerancePct)
    && (ctrDelta === null || ctrDelta >= -insightsConfig.thresholds.trafficQuality.ctrStableTolerancePct);

  if (!trafficHeldUp || conversionRateDelta === null || conversionRateDelta > -insightsConfig.thresholds.trafficQuality.conversionRateDropPct) {
    return null;
  }

  if (decisionContext?.lifecycleStage === 'new' || policy?.shouldShowWaitForMoreData) {
    return buildInsight(entity, context, {
      type: 'early_learning',
      statusLabel: decisionContext?.lifecycleStage === 'new' ? 'Early volatility' : 'Limited traffic-quality signal',
      priorityGroup: 'learning',
      signalBucket: decisionContext?.lifecycleStage === 'new' ? 'too_new' : 'limited_trend',
      signalReason: decisionContext?.lifecycleStage === 'new'
        ? 'Traffic quality is moving around, but this is newly active'
        : 'Traffic quality softened, but evidence is not strong enough for a hard action',
      whatHappened: 'Early traffic quality is moving around.',
      why: 'The campaign is still too early or too thin to call this a durable traffic-quality issue.',
      action: 'Keep this running and recheck after more data lands.',
      confidence,
      evidenceStrength: evidence.strength,
      decisionReadiness: 'too_early',
      actionability: 'watch',
      isProvisional: true,
      score: scoreInsight(entity, {
        primaryDelta: conversionRateDelta,
        threshold: insightsConfig.thresholds.trafficQuality.conversionRateDropPct,
        confidence,
        priority: 12,
      }),
      metrics: ['spend', 'clicks', resultMetric, 'conversionRate'],
    });
  }

  return buildInsight(entity, context, {
    type: 'traffic_quality_issue',
    whatHappened: `People are clicking your ads, but not converting.` ,
    why: `Click volume held up, but the share of clicks turning into results dropped.` ,
    action: ctrDelta !== null && ctrDelta >= 0 ? 'Check tracking.' : 'Narrow the audience.',
    confidence,
    evidenceStrength: evidence.strength,
    decisionReadiness: evidence.readiness,
    actionability: evidence.actionability,
    isProvisional: evidence.isProvisional,
    score: scoreInsight(entity, {
      primaryDelta: conversionRateDelta,
      threshold: insightsConfig.thresholds.trafficQuality.conversionRateDropPct,
      confidence,
      priority: 20,
      supportingBonus: conversionsDelta !== null && conversionsDelta < 0 ? 3 : 0,
    }),
    metrics: ['spend', 'clicks', resultMetric, 'conversionRate'],
  });
};
