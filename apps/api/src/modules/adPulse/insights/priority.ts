import { clamp } from './math';
import { getEffectiveInsightPriorityGroup, insightPriorityRank } from './classification';
import type {
  DailyInsight,
  InsightConfidenceLevel,
  InsightMetricName,
  InsightPriority,
  InsightPriorityGroup,
} from './types';

type SpendBucket = 'none' | 'low' | 'meaningful' | 'high' | 'very_high';

type SpendThresholds = {
  meaningful: number;
  high: number;
  veryHigh: number;
};

type InsightPriorityOptions = {
  spendThresholds?: SpendThresholds;
};

type PrioritySignal = {
  points: number;
  reason: string;
  summaryLabel: string;
  explanation: string;
};

type ConfidenceSignal = {
  level: InsightConfidenceLevel;
  label: string;
  points: number;
  explanation: string;
};

const tierBaseScore: Record<InsightPriorityGroup, number> = {
  fix_now: 34,
  opportunity: 22,
  watch: 14,
  learning: 6,
};

const tierLabels: Record<InsightPriorityGroup, string> = {
  fix_now: 'Fix now',
  opportunity: 'Opportunity',
  watch: 'Monitor',
  learning: 'Learning',
};

const spendBucketScores: Record<SpendBucket, number> = {
  none: 0,
  low: 4,
  meaningful: 10,
  high: 16,
  very_high: 24,
};

const defaultSpendThresholds: SpendThresholds = {
  meaningful: 30,
  high: 75,
  veryHigh: 150,
};

function currentMetric(insight: DailyInsight, metric: InsightMetricName): number | null {
  return insight.metrics?.[metric]?.current ?? null;
}

function baselineMetric(insight: DailyInsight, metric: InsightMetricName): number | null {
  return insight.metrics?.[metric]?.baseline ?? null;
}

function deltaMetric(insight: DailyInsight, metric: InsightMetricName): number | null {
  return insight.metrics?.[metric]?.deltaPercentage ?? null;
}

function worseningMagnitude(delta: number | null): number {
  return delta !== null && delta < 0 ? Math.abs(delta) : 0;
}

function worseningCostMagnitude(delta: number | null): number {
  return delta !== null && delta > 0 ? delta : 0;
}

function improvingMagnitude(delta: number | null): number {
  return delta !== null && delta > 0 ? delta : 0;
}

function improvingCostMagnitude(delta: number | null): number {
  return delta !== null && delta < 0 ? Math.abs(delta) : 0;
}

function normalizeSpendThresholds(thresholds: SpendThresholds): SpendThresholds {
  const meaningful = Math.max(1, Math.round(thresholds.meaningful));
  const high = Math.max(meaningful + 1, Math.round(thresholds.high));
  const veryHigh = Math.max(high + 1, Math.round(thresholds.veryHigh));

  return {
    meaningful,
    high,
    veryHigh,
  };
}

function resolveSpendBucket(spend: number, thresholds: SpendThresholds): SpendBucket {
  if (spend >= thresholds.veryHigh) {
    return 'very_high';
  }

  if (spend >= thresholds.high) {
    return 'high';
  }

  if (spend >= thresholds.meaningful) {
    return 'meaningful';
  }

  if (spend > 0) {
    return 'low';
  }

  return 'none';
}

function resolveSpendReason(bucket: SpendBucket): string | null {
  switch (bucket) {
    case 'meaningful':
      return 'Meaningful spend';
    case 'high':
    case 'very_high':
      return 'High spend';
    case 'low':
      return 'Small sample';
    default:
      return null;
  }
}

function resolveConfidenceSignal(confidence: number): ConfidenceSignal {
  if (confidence >= 0.8) {
    return {
      level: 'high',
      label: 'High recommendation confidence',
      points: 12,
      explanation: 'the data behind this is strong',
    };
  }

  if (confidence >= 0.55) {
    return {
      level: 'medium',
      label: 'Moderate recommendation confidence',
      points: 7,
      explanation: 'there is enough data to trust this directionally',
    };
  }

  return {
    level: 'low',
    label: 'Low recommendation confidence',
    points: 0,
    explanation: 'the sample is still limited',
  };
}

function strongestNegativeDelta(insight: DailyInsight): number {
  return Math.max(
    worseningMagnitude(deltaMetric(insight, 'conversions')),
    worseningMagnitude(deltaMetric(insight, 'revenue')),
    worseningMagnitude(deltaMetric(insight, 'roas')),
    worseningMagnitude(deltaMetric(insight, 'ctr')),
    worseningMagnitude(deltaMetric(insight, 'conversionRate')),
    worseningCostMagnitude(deltaMetric(insight, 'cpa')),
    worseningCostMagnitude(deltaMetric(insight, 'cpc')),
    worseningCostMagnitude(deltaMetric(insight, 'cpm')),
  );
}

function strongestPositiveDelta(insight: DailyInsight): number {
  return Math.max(
    improvingMagnitude(deltaMetric(insight, 'conversions')),
    improvingMagnitude(deltaMetric(insight, 'revenue')),
    improvingMagnitude(deltaMetric(insight, 'roas')),
    improvingMagnitude(deltaMetric(insight, 'ctr')),
    improvingMagnitude(deltaMetric(insight, 'conversionRate')),
    improvingCostMagnitude(deltaMetric(insight, 'cpa')),
    improvingCostMagnitude(deltaMetric(insight, 'cpc')),
    improvingCostMagnitude(deltaMetric(insight, 'cpm')),
  );
}

function resolveTrendSignal(insight: DailyInsight): PrioritySignal | null {
  const negativeMagnitude = strongestNegativeDelta(insight);
  const positiveMagnitude = strongestPositiveDelta(insight);

  if (['wasted_spend', 'traffic_without_results', 'funnel_mismatch', 'performance_drop', 'cost_increase', 'engagement_drop', 'traffic_quality_issue', 'change_worsened'].includes(insight.type)) {
    if (negativeMagnitude >= 60) {
      return {
        points: 16,
        reason: 'Deteriorating fast',
        summaryLabel: 'deteriorating results',
        explanation: 'recent performance deteriorated sharply versus baseline',
      };
    }

    if (negativeMagnitude >= 30) {
      return {
        points: 10,
        reason: 'Deteriorating',
        summaryLabel: 'deteriorating results',
        explanation: 'recent performance deteriorated versus baseline',
      };
    }

    if (negativeMagnitude >= 15) {
      return {
        points: 6,
        reason: 'Softening',
        summaryLabel: 'softening results',
        explanation: 'results are slipping versus baseline',
      };
    }
  }

  if (['scaling_opportunity', 'positive_spike', 'change_improved'].includes(insight.type)) {
    if (positiveMagnitude >= 60) {
      return {
        points: 12,
        reason: 'Improving fast',
        summaryLabel: 'improving',
        explanation: 'recent performance improved sharply versus baseline',
      };
    }

    if (positiveMagnitude >= 30) {
      return {
        points: 8,
        reason: 'Improving',
        summaryLabel: 'improving',
        explanation: 'recent performance improved versus baseline',
      };
    }

    if (positiveMagnitude >= 15) {
      return {
        points: 5,
        reason: 'Early improvement',
        summaryLabel: 'improving',
        explanation: 'results are moving in the right direction',
      };
    }
  }

  return null;
}

function resolveResultSignal(insight: DailyInsight, spendScore: number): PrioritySignal | null {
  const spend = currentMetric(insight, 'spend') || 0;
  const conversions = currentMetric(insight, 'conversions');
  const baselineConversions = baselineMetric(insight, 'conversions');
  const conversionRateDelta = deltaMetric(insight, 'conversionRate');
  const roasDelta = deltaMetric(insight, 'roas');
  const cpaDelta = deltaMetric(insight, 'cpa');

  if (insight.type === 'data_tracking_issue') {
    return {
      points: 18,
      reason: 'Tracking risk',
      summaryLabel: 'tracking risk',
      explanation: 'tracking or reporting may be unreliable',
    };
  }

  if (spend > 0 && conversions === 0 && ['early_learning', 'traffic_without_results', 'funnel_mismatch', 'wasted_spend'].includes(insight.type)) {
    return {
      points: 6 + Math.round(spendScore * 0.5),
      reason: 'No conversions',
      summaryLabel: 'no conversions',
      explanation: 'no conversions have landed yet',
    };
  }

  if (baselineConversions !== null && baselineConversions > 0 && conversions !== null) {
    const conversionRatio = conversions / baselineConversions;

    if (conversionRatio <= 0.4) {
      return {
        points: 14,
        reason: 'Weak conversions',
        summaryLabel: 'weak conversions',
        explanation: 'conversion volume is materially below baseline',
      };
    }

    if (conversionRatio <= 0.75) {
      return {
        points: 8,
        reason: 'Softer conversions',
        summaryLabel: 'softer conversions',
        explanation: 'conversion volume is trending below baseline',
      };
    }
  }

  if (conversionRateDelta !== null && conversionRateDelta <= -25) {
    return {
      points: 10,
      reason: 'Weak conversion rate',
      summaryLabel: 'weak conversion rate',
      explanation: 'a smaller share of clicks is turning into results',
    };
  }

  if (['scaling_opportunity', 'positive_spike', 'change_improved'].includes(insight.type)) {
    if ((roasDelta !== null && roasDelta >= 25) || (cpaDelta !== null && cpaDelta <= -20)) {
      return {
        points: 14,
        reason: 'Improving efficiency',
        summaryLabel: 'improving results',
        explanation: 'efficiency improved versus the recent baseline',
      };
    }

    if (strongestPositiveDelta(insight) >= 15) {
      return {
        points: 8,
        reason: 'Improving results',
        summaryLabel: 'improving results',
        explanation: 'results improved versus the recent baseline',
      };
    }
  }

  return null;
}

function resolveReadinessPoints(insight: DailyInsight): number {
  switch (insight.decisionReadiness) {
    case 'actionable':
      return 8;
    case 'directional':
      return 3;
    case 'too_early':
      return -6;
    default:
      return 0;
  }
}

function resolveEvidencePoints(insight: DailyInsight): number {
  switch (insight.evidenceStrength) {
    case 'strong':
      return 4;
    case 'moderate':
      return 1;
    case 'weak':
      return -3;
    default:
      return 0;
  }
}

function buildPrioritySummary(input: {
  tier: InsightPriorityGroup;
  confidence: ConfidenceSignal;
  spendReason: string | null;
  resultSignal: PrioritySignal | null;
  trendSignal: PrioritySignal | null;
  signalReason: string | null;
}): string {
  if (input.tier === 'learning') {
    if (input.signalReason) {
      return input.signalReason;
    }

    return input.confidence.level === 'low' || input.spendReason === 'Small sample'
      ? 'Low recommendation confidence, still gathering data'
      : 'Still learning, gathering data';
  }

  if (
    input.confidence.level === 'low'
    && (input.resultSignal?.summaryLabel === 'improving results' || input.trendSignal?.summaryLabel === 'improving')
  ) {
    return 'Improving, but still a small sample';
  }

  if (input.spendReason && input.resultSignal?.summaryLabel) {
    return `${input.spendReason} + ${input.resultSignal.summaryLabel}`;
  }

  if (input.spendReason && input.trendSignal?.summaryLabel) {
    return `${input.spendReason} + ${input.trendSignal.summaryLabel}`;
  }

  if (input.confidence.level === 'low') {
    return 'Low recommendation confidence, keep monitoring';
  }

  if (input.resultSignal?.summaryLabel) {
    return `${input.resultSignal.reason}`;
  }

  if (input.trendSignal?.summaryLabel === 'improving') {
    return 'Improving, keep monitoring';
  }

  if (input.trendSignal?.summaryLabel) {
    return 'Deteriorating, keep monitoring';
  }

  return tierLabels[input.tier];
}

function joinExplanationParts(parts: string[]): string {
  if (parts.length === 0) {
    return 'it surfaced as the clearest item in this range';
  }

  if (parts.length === 1) {
    return parts[0];
  }

  if (parts.length === 2) {
    return `${parts[0]} and ${parts[1]}`;
  }

  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

function buildPriorityExplanation(input: {
  tier: InsightPriorityGroup;
  confidence: ConfidenceSignal;
  spendReason: string | null;
  resultSignal: PrioritySignal | null;
  trendSignal: PrioritySignal | null;
  isOngoing: boolean;
  signalReason: string | null;
}): string {
  const details: string[] = [];

  if (input.tier === 'learning') {
    details.push(input.signalReason ? input.signalReason.toLowerCase() : 'the campaign is still learning');
  } else if (input.signalReason) {
    details.push(input.signalReason.toLowerCase());
  }

  if (input.spendReason === 'High spend') {
    details.push('spend is high');
  } else if (input.spendReason === 'Meaningful spend') {
    details.push('spend is meaningful');
  } else if (input.spendReason === 'Small sample') {
    details.push('spend is still small');
  }

  if (input.resultSignal) {
    details.push(input.resultSignal.explanation);
  } else if (input.trendSignal) {
    details.push(input.trendSignal.explanation);
  }

  details.push(input.confidence.explanation);

  if (input.isOngoing) {
    details.push('the signal is repeating');
  }

  const prefix = input.tier === 'fix_now'
    ? 'High priority because '
    : input.tier === 'opportunity'
      ? 'Showing potential because '
      : input.tier === 'learning'
        ? 'Worth monitoring because '
        : 'Keep watching because ';

  return `${prefix}${joinExplanationParts(details.slice(0, 4))}.`;
}

function buildPriorityReasons(input: {
  spendReason: string | null;
  resultSignal: PrioritySignal | null;
  trendSignal: PrioritySignal | null;
  confidence: ConfidenceSignal;
  tier: InsightPriorityGroup;
  isOngoing: boolean;
  signalLabel: string | null;
}): string[] {
  const reasons = [
    input.spendReason,
    input.resultSignal?.reason || null,
    input.trendSignal?.reason || null,
    input.tier === 'learning' ? input.signalLabel || 'Still learning' : null,
    input.confidence.level === 'low' ? input.confidence.label : null,
    input.isOngoing ? 'Recurring issue' : null,
  ].filter((reason): reason is string => Boolean(reason));

  return Array.from(new Set(reasons)).slice(0, 4);
}

function resolvePriorityTier(insight: DailyInsight): InsightPriorityGroup {
  return getEffectiveInsightPriorityGroup(insight);
}

export function resolveInsightPriorityScore(insight: Pick<DailyInsight, 'priority' | 'score'>): number {
  return insight.priority?.score ?? insight.score ?? 0;
}

export function applyInsightPriority(insight: DailyInsight, options?: InsightPriorityOptions): DailyInsight {
  const tier = resolvePriorityTier(insight);

  if (
    insight.priority
    && typeof insight.priority.summary === 'string'
    && typeof insight.priority.explanation === 'string'
    && typeof insight.priority.tierLabel === 'string'
    && typeof insight.priority.confidenceLabel === 'string'
    && insight.priority.inputs
  ) {
    if (insight.priority.tier === tier) {
      return insight.priorityGroup === tier ? insight : { ...insight, priorityGroup: tier };
    }
  }

  const spend = Math.max(0, currentMetric(insight, 'spend') || 0);
  const spendThresholds = normalizeSpendThresholds(options?.spendThresholds || defaultSpendThresholds);
  const spendBucket = resolveSpendBucket(spend, spendThresholds);
  const spendReason = resolveSpendReason(spendBucket);
  const spendPoints = spendBucketScores[spendBucket];
  const confidence = resolveConfidenceSignal(insight.confidence);
  const resultSignal = resolveResultSignal(insight, spendPoints);
  const trendSignal = resolveTrendSignal(insight);
  const isOngoing = Boolean(insight.isOngoing);
  const computedScore = Math.round(clamp(
    tierBaseScore[tier]
      + spendPoints
      + (resultSignal?.points || 0)
      + (trendSignal?.points || 0)
      + confidence.points
      + resolveReadinessPoints(insight)
      + resolveEvidencePoints(insight)
      + (isOngoing ? 4 : 0)
      + (tier === 'learning' ? -12 : 0)
      + (insight.isProvisional && tier !== 'learning' ? -4 : 0),
    0,
    100,
  ));
  const hasMetrics = Boolean(insight.metrics && Object.keys(insight.metrics).length > 0);
  const score = hasMetrics ? computedScore : Math.max(computedScore, Math.round(clamp(insight.score, 0, 100)));
  const priority: InsightPriority = {
    score,
    tier,
    tierLabel: tierLabels[tier],
    confidenceLevel: confidence.level,
    confidenceLabel: confidence.label,
    summary: buildPrioritySummary({
      tier,
      confidence,
      spendReason,
      resultSignal,
      trendSignal,
      signalReason: insight.signalReason || null,
    }),
    explanation: buildPriorityExplanation({
      tier,
      confidence,
      spendReason,
      resultSignal,
      trendSignal,
      isOngoing,
      signalReason: insight.signalReason || null,
    }),
    reasons: buildPriorityReasons({
      spendReason,
      resultSignal,
      trendSignal,
      confidence,
      tier,
      isOngoing,
      signalLabel: insight.statusLabel || null,
    }),
    inputs: {
      spendBucket,
      spendThresholds,
      spendWeight: spendPoints,
      resultSignal: resultSignal?.reason || null,
      trendSignal: trendSignal?.reason || null,
      confidenceWeight: confidence.points,
      readiness: insight.decisionReadiness || null,
      evidenceStrength: insight.evidenceStrength || null,
      isLearning: tier === 'learning',
      isOngoing,
    },
  };

  return {
    ...insight,
    priorityGroup: tier,
    priority,
  };
}

export function compareInsightsByPriority(left: DailyInsight, right: DailyInsight): number {
  const scoreDifference = resolveInsightPriorityScore(right) - resolveInsightPriorityScore(left);
  if (scoreDifference !== 0) {
    return scoreDifference;
  }

  const tierDifference = insightPriorityRank(resolvePriorityTier(right)) - insightPriorityRank(resolvePriorityTier(left));
  if (tierDifference !== 0) {
    return tierDifference;
  }

  if (right.confidence !== left.confidence) {
    return right.confidence - left.confidence;
  }

  return (right.score ?? 0) - (left.score ?? 0);
}
