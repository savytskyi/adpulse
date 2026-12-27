import { insightsConfig } from './config';
import type { DailyInsight, InsightMetricName } from './types';

export type PositivePerformanceStrength = 'absolute' | 'relative' | 'insufficient';

type PositivePerformanceInsightLike = Pick<
DailyInsight,
| 'debug'
| 'decisionReadiness'
| 'evidenceStrength'
| 'metrics'
| 'priority'
| 'priorityGroup'
| 'type'
> & Partial<Pick<DailyInsight, 'entityLabel' | 'entityLevel'>>;

const explicitPositiveSignalTypes = new Set<DailyInsight['type']>([
  'scaling_opportunity',
  'positive_spike',
  'change_improved',
]);

function currentMetric(insight: PositivePerformanceInsightLike, metric: InsightMetricName) {
  return insight.metrics?.[metric]?.current ?? null;
}

function resolvePriorityGroup(insight: PositivePerformanceInsightLike) {
  return insight.priority?.tier || insight.priorityGroup || null;
}

function isAccountLevelInsight(insight: PositivePerformanceInsightLike) {
  return insight.entityLevel === 'account' || insight.entityLabel?.trim().toLowerCase() === 'account';
}

function isExplicitPositiveSignal(insight: PositivePerformanceInsightLike) {
  return resolvePriorityGroup(insight) === 'opportunity' || explicitPositiveSignalTypes.has(insight.type);
}

function hasPerformanceMetrics(insight: PositivePerformanceInsightLike) {
  return Boolean(insight.metrics && Object.keys(insight.metrics).length > 0);
}

function resolveMeaningfulSpendFloor(insight: PositivePerformanceInsightLike) {
  const priorityFloor = insight.priority?.inputs?.spendThresholds?.meaningful || 0;
  return Math.max(
    insightsConfig.evidence.minDirectionalSpendFloor,
    insightsConfig.campaignDecision.scaling.minSpend,
    priorityFloor,
  );
}

function hasUsablePositivePerformanceEvidence(insight: PositivePerformanceInsightLike) {
  if (!hasPerformanceMetrics(insight)) {
    return isExplicitPositiveSignal(insight);
  }

  const spend = currentMetric(insight, 'spend') || 0;
  const clicks = currentMetric(insight, 'clicks') || 0;
  const conversions = currentMetric(insight, 'conversions');
  const roas = currentMetric(insight, 'roas');
  const cpa = currentMetric(insight, 'cpa');

  if (conversions !== null && conversions > 0) {
    return true;
  }

  if (roas !== null && roas > 0) {
    return true;
  }

  if (cpa !== null && spend >= resolveMeaningfulSpendFloor(insight)) {
    return true;
  }

  return spend >= resolveMeaningfulSpendFloor(insight) && clicks >= insightsConfig.evidence.directionalClicks;
}

export function hasWeakAbsolutePerformance(insight: PositivePerformanceInsightLike) {
  if (!hasPerformanceMetrics(insight)) {
    return false;
  }

  const spend = currentMetric(insight, 'spend') || 0;
  const conversions = currentMetric(insight, 'conversions') || 0;
  const roas = currentMetric(insight, 'roas');

  if (roas !== null && roas < 1) {
    return true;
  }

  return spend >= resolveMeaningfulSpendFloor(insight) && conversions <= 1;
}

function hasEnoughOutcomeVolume(insight: PositivePerformanceInsightLike) {
  return (currentMetric(insight, 'conversions') || 0) >= Math.max(insightsConfig.thresholds.scalingOpportunity.minConversions, 3);
}

function hasEnoughSpend(insight: PositivePerformanceInsightLike) {
  return (currentMetric(insight, 'spend') || 0) >= resolveMeaningfulSpendFloor(insight);
}

function hasEnoughActiveDays(insight: PositivePerformanceInsightLike) {
  const activeDays = insight.debug?.confidenceInputs.currentDaysWithData;
  if (typeof activeDays === 'number') {
    return activeDays >= insightsConfig.evidence.minActionableDataDays;
  }

  return insight.decisionReadiness === 'actionable';
}

function hasAcceptableEfficiency(insight: PositivePerformanceInsightLike) {
  const roas = currentMetric(insight, 'roas');
  const cpa = currentMetric(insight, 'cpa');
  const conversions = currentMetric(insight, 'conversions') || 0;

  if (roas !== null) {
    return roas >= 1.5;
  }

  return cpa !== null && conversions >= 4;
}

export function resolvePositivePerformanceStrength(insight: PositivePerformanceInsightLike): PositivePerformanceStrength {
  if (
    isAccountLevelInsight(insight)
    || resolvePriorityGroup(insight) === 'fix_now'
    || resolvePriorityGroup(insight) === 'learning'
    || !hasUsablePositivePerformanceEvidence(insight)
  ) {
    return 'insufficient';
  }

  if (hasWeakAbsolutePerformance(insight)) {
    return isExplicitPositiveSignal(insight) ? 'insufficient' : 'relative';
  }

  if (!hasPerformanceMetrics(insight)) {
    return insight.type === 'scaling_opportunity' ? 'absolute' : 'relative';
  }

  if (
    isExplicitPositiveSignal(insight)
    && insight.decisionReadiness === 'actionable'
    && insight.evidenceStrength === 'strong'
    && hasEnoughSpend(insight)
    && hasEnoughOutcomeVolume(insight)
    && hasEnoughActiveDays(insight)
    && hasAcceptableEfficiency(insight)
  ) {
    return 'absolute';
  }

  return 'relative';
}
