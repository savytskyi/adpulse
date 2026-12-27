import { insightsConfig } from './config';
import type { RecommendationStrength } from './context';
import { buildEvidenceThresholdSentence } from './evidenceThresholdCopy';
import type { DailyInsight, InsightConfidenceAssessment, InsightConfidenceBreakdown, InsightConfidenceLevel } from './types';

const softOutcomeGoals = new Set(['audience_growth', 'engagement', 'traffic', 'awareness']);

function metricCurrent(insight: DailyInsight, metric: keyof NonNullable<DailyInsight['metrics']>) {
  return insight.metrics?.[metric]?.current ?? null;
}

function clampScore(value: number) {
  return Math.max(0.05, Math.min(0.99, Math.round(value * 100) / 100));
}

function levelFromScore(score: number): InsightConfidenceLevel {
  if (score >= 0.8) return 'high';
  if (score >= 0.55) return 'medium';
  return 'low';
}

function levelLabel(level: InsightConfidenceLevel) {
  if (level === 'high') return 'High';
  if (level === 'medium') return 'Moderate';
  return 'Low';
}

function scoreFromLevel(level: InsightConfidenceLevel) {
  if (level === 'high') return 0.84;
  if (level === 'medium') return 0.64;
  return 0.42;
}

function fallbackLevel(insight: DailyInsight): InsightConfidenceLevel {
  return insight.priority?.confidenceLevel || levelFromScore(insight.confidence);
}

function capLegacyBusinessOutcomeLevel(insight: DailyInsight, level: InsightConfidenceLevel): InsightConfidenceLevel {
  if (level === 'low') {
    return 'low';
  }

  if (!insight.context || hasSoftOutcomeGoal(insight) || insight.context.attributionQuality === 'weak' || insight.context.attributionQuality === 'none') {
    return 'low';
  }

  return 'medium';
}

function buildAssessment(
  scope: 'traffic-signal' | 'business-outcome' | 'recommendation',
  score: number,
  reason: string,
): InsightConfidenceAssessment {
  const normalizedScore = clampScore(score);
  const level = levelFromScore(normalizedScore);

  return {
    level,
    label: `${levelLabel(level)} ${scope} confidence`,
    score: normalizedScore,
    reason,
  };
}

function buildFallbackAssessment(
  level: InsightConfidenceLevel,
  scope: 'traffic-signal' | 'business-outcome' | 'recommendation',
  reason: string,
): InsightConfidenceAssessment {
  return {
    level,
    label: `${levelLabel(level)} ${scope} confidence`,
    score: scoreFromLevel(level),
    reason,
  };
}

function hasSoftOutcomeGoal(insight: DailyInsight) {
  return Boolean(insight.context?.primaryGoal && softOutcomeGoals.has(insight.context.primaryGoal));
}

function hasHardBusinessGoal(insight: DailyInsight) {
  return insight.context?.primaryGoal === 'profit'
    || insight.context?.primaryGoal === 'purchases'
    || insight.context?.primaryGoal === 'leads'
    || insight.context?.primaryGoal === 'mixed';
}

function isSmallSpend(insight: DailyInsight, spend: number) {
  return insight.context?.spendTier === 'micro'
    || (spend > 0 && spend < insightsConfig.campaignDecision.noConversion.meaningfulSpend);
}

function isMonitorOnlyAction(insight: DailyInsight) {
  const action = insight.action.trim().toLowerCase();

  return insight.priorityGroup === 'learning'
    || insight.priority?.tier === 'learning'
    || action.includes('monitor')
    || action.includes('wait')
    || action.includes('let this')
    || action.includes('keep this running')
    || action.includes('recheck')
    || action.includes('review again');
}

function isHardBudgetAction(insight: DailyInsight) {
  const action = insight.action.trim().toLowerCase();

  return action.startsWith('pause')
    || action.startsWith('reduce')
    || action.startsWith('increase')
    || insight.type === 'scaling_opportunity';
}

function isNegativeBusinessOutcomeRead(insight: DailyInsight) {
  return insight.type === 'wasted_spend'
    || insight.type === 'traffic_without_results'
    || insight.type === 'funnel_mismatch'
    || insight.type === 'performance_drop'
    || insight.type === 'cost_increase';
}

function buildSignalConfidence(insight: DailyInsight, input: {
  spend: number;
  clicks: number;
  profileVisits: number;
  follows: number;
  conversions: number;
}): InsightConfidenceAssessment {
  const trafficVolume = Math.max(input.clicks, input.profileVisits);
  const strongTrafficVolume = trafficVolume >= insightsConfig.decisionContext.evidence.minStrongClicks;
  const moderateTrafficVolume = trafficVolume >= insightsConfig.decisionContext.evidence.minModerateClicks;
  const strongSoftVolume = Math.max(input.profileVisits, input.follows) >= insightsConfig.decisionContext.evidence.minStrongClicks;
  const strongOutcomeVolume = input.conversions >= insightsConfig.decisionContext.evidence.minStrongConversions;
  const smallSpend = isSmallSpend(insight, input.spend);
  let score = insight.confidence;
  let reason = 'Traffic volume is still too light for a firm signal.';

  if (strongTrafficVolume || strongSoftVolume) {
    score = Math.max(score, 0.84);
    reason = input.profileVisits >= insightsConfig.decisionContext.evidence.minStrongClicks
      ? 'High profile-visit volume makes the traffic-efficiency signal reliable.'
      : 'High click volume makes the traffic-efficiency signal reliable.';
  } else if (moderateTrafficVolume || insight.signalBucket === 'ready' || insight.signalBucket === 'mixed_signal' || insight.signalBucket === 'sparse_outcomes') {
    score = Math.max(score, 0.62);
    reason = 'Traffic volume is meaningful enough for a directional efficiency read.';
  } else if (insight.signalBucket === 'too_new' || insight.signalBucket === 'limited_trend') {
    score = Math.min(Math.max(score, 0.5), 0.68);
    reason = 'Traffic volume is emerging, but the trend still needs more active days.';
  } else {
    score = Math.min(score, 0.52);
  }

  if (smallSpend && !strongTrafficVolume && !strongSoftVolume && !strongOutcomeVolume) {
    score = Math.min(score, 0.68);
    reason = 'Spend is still small, so the traffic signal stays capped until volume is stronger.';
  }

  return buildAssessment('traffic-signal', score, reason);
}

function buildBusinessOutcomeConfidence(insight: DailyInsight, input: {
  spend: number;
  clicks: number;
  conversions: number;
  revenue: number;
}): InsightConfidenceAssessment {
  const attributionQuality = insight.context?.attributionQuality;
  const evidenceQuality = insight.context?.evidenceQuality;
  const conversionStrength = insight.context?.conversionStrength;
  const softOutcomeGoal = hasSoftOutcomeGoal(insight);
  const trafficVolume = input.clicks;
  const baselineConversions = insight.metrics?.conversions?.baseline || 0;
  const strongBusinessVolume = input.conversions >= insightsConfig.decisionContext.evidence.minStrongConversions;
  const moderateBusinessVolume = input.conversions >= insightsConfig.decisionContext.evidence.minModerateConversions;
  const missingExpectedOutcomes = insight.metrics?.conversions?.current === 0
    && baselineConversions >= insightsConfig.decisionContext.evidence.minModerateConversions
    && input.spend >= insightsConfig.campaignDecision.noConversion.severeSpend;
  const strongNegativeOutcomeRead = isNegativeBusinessOutcomeRead(insight)
    && hasHardBusinessGoal(insight)
    && (trafficVolume >= insightsConfig.campaignDecision.noConversion.severeClicks || missingExpectedOutcomes)
    && input.spend >= insightsConfig.campaignDecision.noConversion.severeSpend;
  let score = 0.28;
  let reason = 'Business outcome confidence is low because revenue or purchase outcomes are not proven yet.';

  if (input.conversions > 0 && (conversionStrength === 'soft' || conversionStrength === 'diagnostic')) {
    return buildAssessment(
      'business-outcome',
      conversionStrength === 'soft' ? 0.38 : 0.3,
      conversionStrength === 'soft'
        ? 'Current conversions are soft outcomes, so they do not prove purchase or profit impact.'
        : 'Current conversions are diagnostic or unknown events, so they are not treated as purchase-quality.',
    );
  }

  if (input.conversions > 0 && conversionStrength === 'medium' && (insight.context?.primaryGoal === 'profit' || insight.context?.primaryGoal === 'purchases')) {
    return buildAssessment(
      'business-outcome',
      0.5,
      'Current conversions are medium-quality outcomes, so purchase or profit impact still needs confirmation.',
    );
  }

  if (attributionQuality === 'weak' || attributionQuality === 'none') {
    return buildAssessment('business-outcome', 0.34, 'Business impact is capped because attribution is weak.');
  }

  if (softOutcomeGoal) {
    const hasVisibleBusinessOutcome = input.conversions > 0 || input.revenue > 0;
    return buildAssessment(
      'business-outcome',
      hasVisibleBusinessOutcome && attributionQuality === 'partial' ? 0.5 : 0.36,
      'This is a traffic or audience campaign, so soft conversions do not prove revenue/profit impact.',
    );
  }

  if (attributionQuality === 'partial') {
    score = moderateBusinessVolume || strongNegativeOutcomeRead ? 0.62 : 0.48;
    reason = 'Business outcome confidence is capped because attribution or outcome volume is incomplete.';
  }

  if (attributionQuality === 'strong') {
    if ((strongBusinessVolume && input.revenue > 0 && evidenceQuality === 'strong') || (strongNegativeOutcomeRead && evidenceQuality === 'strong')) {
      score = 0.86;
      reason = strongNegativeOutcomeRead
        ? 'Primary business-outcome attribution is strong enough to trust the missing-outcome read.'
        : 'Primary business-outcome attribution and outcome volume are strong enough for a business read.';
    } else if (moderateBusinessVolume || strongNegativeOutcomeRead || evidenceQuality === 'moderate') {
      score = 0.65;
      reason = 'Business outcomes are visible enough for a directional read, but not a high-confidence business call.';
    }
  }

  if (isSmallSpend(insight, input.spend) && !strongBusinessVolume && !strongNegativeOutcomeRead) {
    score = Math.min(score, 0.52);
    reason = 'Spend is still small, so business-outcome confidence stays capped until volume is stronger.';
  }

  return buildAssessment('business-outcome', score, reason);
}

function capByStrength(score: number, cap: RecommendationStrength | null | undefined) {
  if (!cap) {
    return score;
  }

  if (cap === 'wait') return Math.min(score, 0.44);
  if (cap === 'monitor') return Math.min(score, 0.74);
  if (cap === 'soft_action') return Math.min(score, 0.72);
  return score;
}

function buildRecommendationConfidence(
  insight: DailyInsight,
  signal: InsightConfidenceAssessment,
  businessOutcome: InsightConfidenceAssessment,
  input: {
    spend: number;
    clicks: number;
    conversions: number;
    profileVisits: number;
  },
): InsightConfidenceAssessment {
  const monitorOnly = isMonitorOnlyAction(insight);
  const hardBudgetAction = isHardBudgetAction(insight);
  const strongVolume = Math.max(input.clicks, input.profileVisits) >= insightsConfig.decisionContext.evidence.minStrongClicks
    || input.conversions >= insightsConfig.decisionContext.evidence.minStrongConversions;
  const smallSpend = isSmallSpend(insight, input.spend);
  let score = Math.min(signal.score, hardBudgetAction ? businessOutcome.score : Math.max(signal.score - 0.08, 0.4));
  let reason = 'Recommendation confidence follows the weakest relevant proof point.';

  if (monitorOnly) {
    score = Math.min(Math.max(signal.score - 0.08, 0.56), 0.74);
    reason = 'Moderate recommendation confidence because the right action is to monitor while proof builds.';
  }

  if (signal.level === 'high' && businessOutcome.level === 'low') {
    score = Math.min(score, monitorOnly ? 0.7 : 0.58);
    reason = 'Strong traffic signal, but business outcome is still unproven.';
  }

  if (hardBudgetAction && businessOutcome.level === 'low') {
    score = Math.min(score, 0.52);
    reason = 'Recommendation confidence is low because business outcome impact is not proven enough for a hard budget move.';
  }

  if (input.conversions > 0 && (insight.context?.conversionStrength === 'soft' || insight.context?.conversionStrength === 'diagnostic')) {
    score = Math.min(score, insight.context.conversionStrength === 'soft' ? 0.58 : 0.48);
    reason = insight.context.conversionStrength === 'soft'
      ? 'Recommendation confidence is capped because current conversions are soft outcomes, not purchase-quality.'
      : 'Recommendation confidence is low because current conversions are diagnostic or unknown events.';
  }

  if (smallSpend && !strongVolume) {
    score = Math.min(score, 0.68);
    reason = 'Moderate recommendation confidence. Spend is still small, so avoid scaling yet.';
  }

  if (insight.decisionReadiness === 'too_early' || insight.evidenceStrength === 'weak' || insight.isProvisional) {
    score = Math.min(score, 0.48);
    reason = 'Recommendation confidence is low because the sample is still too early.';
  } else if (insight.decisionReadiness === 'actionable' && signal.level === 'high' && businessOutcome.level === 'high') {
    score = Math.max(score, 0.84);
    reason = 'High recommendation confidence because traffic and business-outcome evidence both support action.';
  }

  if (insight.policy?.shouldShowWaitForMoreData) {
    score = Math.min(score, 0.54);
    reason = `Recommendation confidence is low. ${buildEvidenceThresholdSentence({
      context: insight.context,
      metrics: insight.metrics,
      suggestedEvidenceNeeded: insight.policy.suggestedEvidenceNeeded,
      purpose: 'recommendation',
    })}`;
  }

  score = capByStrength(score, insight.context?.recommendationStrengthCap);

  return buildAssessment('recommendation', score, reason);
}

function buildSummary(input: {
  signal: InsightConfidenceAssessment;
  businessOutcome: InsightConfidenceAssessment;
  recommendation: InsightConfidenceAssessment;
}) {
  if (input.recommendation.reason.includes('Spend is still small')) {
    return input.recommendation.reason;
  }

  if (input.signal.level === 'high' && input.businessOutcome.level === 'low') {
    return 'High confidence in traffic efficiency; low confidence in revenue impact.';
  }

  if (input.signal.level === 'high' && input.businessOutcome.level === 'medium') {
    return 'High confidence in traffic efficiency; moderate confidence in revenue impact.';
  }

  if (input.signal.level === 'medium' && input.businessOutcome.level === 'low') {
    return 'Moderate confidence in traffic signal; low confidence in revenue impact.';
  }

  return input.recommendation.reason;
}

export function buildInsightConfidenceBreakdown(insight: DailyInsight): InsightConfidenceBreakdown {
  if (!insight.metrics || Object.keys(insight.metrics).length === 0) {
    const level = fallbackLevel(insight);
    const reason = 'Stored snapshot did not include separated confidence inputs.';
    const businessOutcomeLevel = capLegacyBusinessOutcomeLevel(insight, level);
    const signal = buildFallbackAssessment(level, 'traffic-signal', reason);
    const businessOutcome = buildFallbackAssessment(businessOutcomeLevel, 'business-outcome', 'Stored snapshot did not include separated business-outcome confidence inputs.');
    const recommendation = buildFallbackAssessment(level, 'recommendation', reason);

    return {
      signal,
      businessOutcome,
      recommendation,
      summary: `${recommendation.label} from the stored snapshot; detailed signal and business-outcome confidence was unavailable.`,
    };
  }

  const spend = metricCurrent(insight, 'spend') || 0;
  const clicks = metricCurrent(insight, 'clicks') || 0;
  const conversions = metricCurrent(insight, 'conversions') || 0;
  const revenue = metricCurrent(insight, 'revenue') || 0;
  const follows = metricCurrent(insight, 'instagramFollows') || 0;
  const profileVisits = metricCurrent(insight, 'instagramProfileVisits') || 0;
  const signal = buildSignalConfidence(insight, { spend, clicks, profileVisits, follows, conversions });
  const businessOutcome = buildBusinessOutcomeConfidence(insight, { spend, clicks, conversions, revenue });
  const recommendation = buildRecommendationConfidence(insight, signal, businessOutcome, { spend, clicks, conversions, profileVisits });

  return {
    signal,
    businessOutcome,
    recommendation,
    summary: buildSummary({ signal, businessOutcome, recommendation }),
  };
}
