import { insightsConfig } from './config';
import type { CampaignDecisionContextSummary } from './context';
import type { DailyInsight, InsightMetrics } from './types';

export interface ConfidenceProgression {
  current: 'insufficient' | 'weak' | 'moderate' | 'strong';
  confidenceScore: number;
  reasons: string[];
  nextMilestone: 'more_clicks' | 'more_conversions' | 'more_runtime' | 'more_spend' | 'stable_trend' | 'none';
  estimatedAdditional: {
    clicks?: number;
    conversions?: number;
    spendMinor?: number;
    activeDays?: number;
  };
  estimatedTimeToModerateDays: number | null;
  estimatedTimeToStrongDays: number | null;
  volatility: 'very_high' | 'high' | 'moderate' | 'stable';
  explanation: string;
}

type ConfidenceProgressionContext = CampaignDecisionContextSummary | null | undefined;
type ConfidenceProgressionPolicy = DailyInsight['policy'] | null | undefined;

function roundScore(confidence: number) {
  return Math.max(0, Math.min(100, Math.round(confidence * 100)));
}

function currentMetric(metrics: InsightMetrics | null | undefined, metricName: keyof InsightMetrics) {
  return metrics?.[metricName]?.current ?? null;
}

function strongestAbsoluteDelta(metrics: InsightMetrics | null | undefined) {
  return Math.max(
    ...Object.values(metrics || {})
      .map((metric) => Math.abs(metric?.deltaPercentage ?? 0))
      .filter((value) => Number.isFinite(value)),
    0,
  );
}

function resolveCurrent(context: ConfidenceProgressionContext, confidence: number): ConfidenceProgression['current'] {
  if (context?.evidenceQuality) {
    if (context.attributionQuality === 'weak' && context.evidenceQuality === 'strong') {
      return 'moderate';
    }

    return context.evidenceQuality;
  }

  if (confidence >= 0.8) return 'strong';
  if (confidence >= 0.55) return 'moderate';
  if (confidence >= 0.35) return 'weak';
  return 'insufficient';
}

function resolveNextMilestone(needed: ConfidenceProgression['estimatedAdditional']): ConfidenceProgression['nextMilestone'] {
  if (needed.activeDays && needed.activeDays > 0) return 'more_runtime';
  if (needed.conversions && needed.conversions > 0) return 'more_conversions';
  if (needed.clicks && needed.clicks > 0) return 'more_clicks';
  if (needed.spendMinor && needed.spendMinor > 0) return 'more_spend';
  return 'none';
}

function estimateTimeToMilestone(
  current: ConfidenceProgression['current'],
  policy: ConfidenceProgressionPolicy,
  target: 'moderate' | 'strong',
) {
  const rank = { insufficient: 0, weak: 1, moderate: 2, strong: 3 }[current];
  const targetRank = target === 'moderate' ? 2 : 3;

  if (rank >= targetRank) {
    return 0;
  }

  if (target === 'moderate') {
    return policy?.suggestedRecheckDays ?? 2;
  }

  return Math.max(policy?.suggestedRecheckDays ?? 2, insightsConfig.decisionContext.evidence.minActiveDaysStrong - insightsConfig.decisionContext.evidence.minActiveDaysModerate);
}

function resolveVolatility(
  current: ConfidenceProgression['current'],
  context: ConfidenceProgressionContext,
  metrics: InsightMetrics | null | undefined,
): ConfidenceProgression['volatility'] {
  if (current === 'insufficient') return 'very_high';
  if (current === 'weak') return 'high';
  if (context?.lifecycleStage === 'new' || context?.lifecycleStage === 'learning') return 'high';

  const swing = strongestAbsoluteDelta(metrics);
  if (swing >= 60) return 'high';
  if (swing >= 25) return 'moderate';
  return current === 'strong' ? 'stable' : 'moderate';
}

function buildReasons(input: {
  current: ConfidenceProgression['current'];
  context: ConfidenceProgressionContext;
  policy: ConfidenceProgressionPolicy;
  metrics: InsightMetrics | null | undefined;
}) {
  const spend = currentMetric(input.metrics, 'spend') || 0;
  const clicks = currentMetric(input.metrics, 'clicks') || 0;
  const conversions = currentMetric(input.metrics, 'conversions') || 0;
  const reasons = [
    input.context?.lifecycleStage === 'new' ? 'Campaign is newly active' : null,
    input.context?.lifecycleStage === 'learning' ? 'Campaign is still learning' : null,
    input.context?.attributionQuality === 'weak' || input.context?.attributionQuality === 'none' ? 'Attribution is limited' : null,
    input.policy?.shouldShowWaitForMoreData ? 'More evidence is needed before a hard budget decision' : null,
    clicks > 0 && clicks < insightsConfig.decisionContext.evidence.minModerateClicks ? 'Click volume is still light' : null,
    conversions > 0 && conversions < insightsConfig.decisionContext.evidence.minModerateConversions ? 'Outcome volume is still thin' : null,
    spend > 0 && input.context?.spendTier === 'micro' ? 'Spend is still small' : null,
    input.current === 'strong' ? 'Enough evidence exists to make budget decisions' : null,
  ].filter((reason): reason is string => Boolean(reason));

  return Array.from(new Set(reasons)).slice(0, 4);
}

function buildExplanation(input: {
  current: ConfidenceProgression['current'];
  nextMilestone: ConfidenceProgression['nextMilestone'];
  estimatedAdditional: ConfidenceProgression['estimatedAdditional'];
  volatility: ConfidenceProgression['volatility'];
}) {
  if (input.current === 'strong') {
    return input.volatility === 'stable'
      ? 'Enough evidence exists and performance is stabilizing.'
      : 'Enough evidence exists, but recent movement still deserves monitoring.';
  }

  if (input.nextMilestone === 'more_runtime' && input.estimatedAdditional.activeDays) {
    return `Signal is still early. Needs about ${input.estimatedAdditional.activeDays} more active ${input.estimatedAdditional.activeDays === 1 ? 'day' : 'days'}.`;
  }

  if (input.nextMilestone === 'more_clicks' && input.estimatedAdditional.clicks) {
    return `Needs about ${input.estimatedAdditional.clicks} more clicks before this trend becomes reliable.`;
  }

  if (input.nextMilestone === 'more_conversions' && input.estimatedAdditional.conversions) {
    return `Needs about ${input.estimatedAdditional.conversions} more results before this becomes trustworthy.`;
  }

  return input.volatility === 'very_high' || input.volatility === 'high'
    ? 'Metrics are still volatile, so treat this as directional.'
    : 'The read is improving, but it still needs confirmation.';
}

export function buildConfidenceProgression(
  context: ConfidenceProgressionContext,
  metrics: InsightMetrics | null | undefined,
  baseline?: { confidence?: number; policy?: ConfidenceProgressionPolicy } | null,
): ConfidenceProgression {
  const confidence = baseline?.confidence ?? 0;
  const policy = baseline?.policy;
  const current = resolveCurrent(context, confidence);
  const estimatedAdditional = { ...(policy?.suggestedEvidenceNeeded || {}) };
  const nextMilestone = resolveNextMilestone(estimatedAdditional);
  const volatility = resolveVolatility(current, context, metrics);

  return {
    current,
    confidenceScore: roundScore(confidence),
    reasons: buildReasons({ current, context, policy, metrics }),
    nextMilestone,
    estimatedAdditional,
    estimatedTimeToModerateDays: estimateTimeToMilestone(current, policy, 'moderate'),
    estimatedTimeToStrongDays: estimateTimeToMilestone(current, policy, 'strong'),
    volatility,
    explanation: buildExplanation({ current, nextMilestone, estimatedAdditional, volatility }),
  };
}
