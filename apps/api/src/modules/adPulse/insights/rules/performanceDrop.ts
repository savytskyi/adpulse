import { insightsConfig } from '../config';
import { assessEvidence } from '../evidence';
import { formatPercent } from '../formatters';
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

export const evaluatePerformanceDrop: InsightRule = (entity, context) => {
  if (!entity.selectedBaseline) {
    return null;
  }

  const decisionContext = context.decisionContexts?.get(entity.key);
  const spend = metricCurrent(entity, 'spend') || 0;
  const conversions = primaryResultCurrent(entity, context.interpretation, decisionContext) || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const ctrDelta = metricDelta(entity, 'ctr');
  const cpcDelta = metricDelta(entity, 'cpc');
  const cpmDelta = metricDelta(entity, 'cpm');
  const conversionsDelta = primaryResultDelta(entity, context.interpretation, decisionContext);
  const cpaDelta = primaryCostDelta(entity, context.interpretation, decisionContext);
  const roasDelta = metricDelta(entity, 'roas');
  const revenueDelta = metricDelta(entity, 'revenue');
  const spendDelta = metricDelta(entity, 'spend');
  const conversionRateDelta = metricDelta(entity, 'conversionRate');
  const clicksDelta = metricDelta(entity, 'clicks');
  const resultMetric = availablePrimaryResultMetricName(entity, context.interpretation, decisionContext);
  const costMetric = availablePrimaryCostMetricName(entity, context.interpretation, decisionContext);
  const confidence = computeConfidence(entity, ['spend', resultMetric, costMetric, 'roas']);
  const evidence = assessEvidence(entity);
  const policy = context.recommendationPolicies?.get(entity.key);

  if (evidence.readiness === 'too_early' && conversions <= 1) {
    return null;
  }

  if (
    spend <= 0
    || (entity.windows.current.totalDays === 1 && clicks < insightsConfig.guards.minClicks && conversions < insightsConfig.guards.minConversions)
  ) {
    return null;
  }

  const likelyEngagementDrop = ctrDelta !== null
    && ctrDelta <= -insightsConfig.thresholds.engagementDrop.ctrDropPct
    && (cpcDelta === null || cpcDelta >= insightsConfig.thresholds.engagementDrop.cpcRisePct);

  if (likelyEngagementDrop) {
    return null;
  }

  const likelyTrafficQualityIssue = clicks >= insightsConfig.thresholds.trafficQuality.minClicks
    && (conversionRateDelta || 0) <= -insightsConfig.thresholds.trafficQuality.conversionRateDropPct
    && (clicksDelta === null || clicksDelta >= -insightsConfig.thresholds.trafficQuality.clicksStableTolerancePct);

  if (likelyTrafficQualityIssue) {
    return null;
  }

  const likelyCostIncrease = cpaDelta !== null
    && cpaDelta >= insightsConfig.thresholds.performanceDrop.cpaRisePct
    && ((cpcDelta !== null && cpcDelta >= insightsConfig.thresholds.costIncrease.cpcRisePct)
      || (cpmDelta !== null && cpmDelta >= insightsConfig.thresholds.costIncrease.cpmRisePct))
    && (conversionsDelta === null || conversionsDelta >= -insightsConfig.thresholds.costIncrease.resultsFlatTolerancePct);

  if (likelyCostIncrease) {
    return null;
  }

  const hasSignal = (
    conversionsDelta !== null && conversionsDelta <= -insightsConfig.thresholds.performanceDrop.conversionsDropPct
  ) || (
    cpaDelta !== null && cpaDelta >= insightsConfig.thresholds.performanceDrop.cpaRisePct
  ) || (
    roasDelta !== null && roasDelta <= -insightsConfig.thresholds.performanceDrop.roasDropPct && conversions > 0
  ) || (
    revenueDelta !== null && revenueDelta <= -insightsConfig.thresholds.performanceDrop.revenueDropPct
  );

  if (!hasSignal) {
    return null;
  }

  if (decisionContext?.lifecycleStage === 'new' || policy?.shouldShowWaitForMoreData) {
    return buildInsight(entity, context, {
      type: 'early_learning',
      statusLabel: decisionContext?.lifecycleStage === 'new' ? 'Early volatility' : 'Still learning',
      priorityGroup: 'learning',
      signalBucket: decisionContext?.lifecycleStage === 'new' ? 'too_new' : 'limited_trend',
      signalReason: decisionContext?.lifecycleStage === 'new'
        ? 'This is newly active, so early swings can be misleading'
        : 'The direction is weaker, but evidence is not strong enough for a hard action',
      whatHappened: 'Early performance is moving around.',
      why: 'The campaign is still too early or too thin to call this a durable performance drop.',
      action: 'Keep this running and recheck after more data lands.',
      confidence,
      evidenceStrength: evidence.strength,
      decisionReadiness: 'too_early',
      actionability: 'watch',
      isProvisional: true,
      score: scoreInsight(entity, {
        primaryDelta: conversionsDelta ?? cpaDelta ?? roasDelta ?? revenueDelta,
        threshold: insightsConfig.thresholds.performanceDrop.conversionsDropPct,
        confidence,
        priority: 14,
      }),
      metrics: ['spend', resultMetric, 'revenue', costMetric, 'roas'],
    });
  }

  let whatHappened = `Results got worse ${context.windowLabel}.`;
  let why = `Costs rose or conversions fell compared with your recent average.`;
  let action = entity.entityLevel !== 'account' ? 'Reduce budget on this campaign.' : 'Reduce spend on the weakest campaigns.';
  let primaryDelta = conversionsDelta;

  if (conversionsDelta !== null && conversionsDelta <= -insightsConfig.thresholds.performanceDrop.conversionsDropPct) {
      whatHappened = `${context.interpretation.primaryResultPlural} dropped ${formatPercent(conversionsDelta)} ${context.windowLabel}.`;
      primaryDelta = conversionsDelta;
    } else if (cpaDelta !== null && cpaDelta >= insightsConfig.thresholds.performanceDrop.cpaRisePct) {
      whatHappened = `${context.interpretation.costMetricLabel} went up ${formatPercent(cpaDelta)} ${context.windowLabel}.`;
      primaryDelta = cpaDelta;
  } else if (roasDelta !== null && roasDelta <= -insightsConfig.thresholds.performanceDrop.roasDropPct) {
    whatHappened = `You got less back for the money spent ${context.windowLabel}.`;
    primaryDelta = roasDelta;
  } else if (revenueDelta !== null) {
    whatHappened = `Revenue dropped ${formatPercent(revenueDelta)} ${context.windowLabel}.`;
    primaryDelta = revenueDelta;
  }

  if (cpaDelta !== null && cpaDelta >= insightsConfig.thresholds.performanceDrop.cpaRisePct && isStable(spendDelta, insightsConfig.thresholds.performanceDrop.spendFlatTolerancePct)) {
    why = `You spent about the same, but each result cost much more.`;
  } else if (roasDelta !== null && roasDelta <= -insightsConfig.thresholds.performanceDrop.roasDropPct) {
    why = `Revenue did not keep up with spend.`;
  } else if (revenueDelta !== null && revenueDelta <= -insightsConfig.thresholds.performanceDrop.revenueDropPct) {
    why = `Sales or lead value fell faster than spend.`;
  }

  if (spendDelta !== null && spendDelta <= -insightsConfig.thresholds.performanceDrop.conversionsDropPct) {
    action = entity.entityLevel !== 'account' ? 'Review this campaign budget.' : 'Review the budget split.';
  }

  return buildInsight(entity, context, {
    type: 'performance_drop',
    whatHappened,
    why,
    action,
    confidence,
    evidenceStrength: evidence.strength,
    decisionReadiness: evidence.readiness,
    actionability: evidence.actionability,
    isProvisional: evidence.isProvisional,
    score: scoreInsight(entity, {
      primaryDelta,
      threshold: insightsConfig.thresholds.performanceDrop.conversionsDropPct,
      confidence,
      priority: 24,
      supportingBonus: cpaDelta !== null && cpaDelta > 0 ? 5 : 0,
    }),
    metrics: ['spend', resultMetric, 'revenue', costMetric, 'roas'],
  });
};
