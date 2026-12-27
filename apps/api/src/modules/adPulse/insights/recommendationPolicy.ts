import { insightsConfig } from './config';
import type { CampaignDecisionContext, RecommendationStrength } from './context';

export interface RecommendationPolicy {
  allowedActions: string[];
  forbiddenActions: string[];
  strengthCap: RecommendationStrength;
  shouldAvoidDefinitiveLanguage: boolean;
  shouldPreferDirectionalLanguage: boolean;
  shouldShowWaitForMoreData: boolean;
  suggestedRecheckDays: number | null;
  suggestedEvidenceNeeded: {
    clicks?: number;
    conversions?: number;
    spendMinor?: number;
    activeDays?: number;
  };
  reasons: string[];
}

export interface RecommendationPolicySummary {
  strengthCap: RecommendationStrength;
  shouldAvoidDefinitiveLanguage: boolean;
  shouldPreferDirectionalLanguage: boolean;
  shouldShowWaitForMoreData: boolean;
  suggestedRecheckDays: number | null;
  suggestedEvidenceNeeded: RecommendationPolicy['suggestedEvidenceNeeded'];
}

const strengthRank: Record<RecommendationStrength, number> = {
  wait: 0,
  monitor: 1,
  soft_action: 2,
  action: 3,
  urgent_action: 4,
};

function minStrength(left: RecommendationStrength, right: RecommendationStrength): RecommendationStrength {
  return strengthRank[left] <= strengthRank[right] ? left : right;
}

function unique(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

function buildEvidenceNeeded(context: CampaignDecisionContext): RecommendationPolicy['suggestedEvidenceNeeded'] {
  const evidence = insightsConfig.decisionContext.evidence;
  const needed: RecommendationPolicy['suggestedEvidenceNeeded'] = {};

  if (context.clicks < evidence.minModerateClicks) {
    needed.clicks = evidence.minModerateClicks - context.clicks;
  }

  if (context.primaryGoal === 'profit' || context.primaryGoal === 'purchases' || context.primaryGoal === 'leads') {
    if (context.conversions < evidence.minModerateConversions) {
      needed.conversions = evidence.minModerateConversions - context.conversions;
    }
  }

  if (context.activeDaysInWindow < evidence.minActiveDaysModerate) {
    needed.activeDays = evidence.minActiveDaysModerate - context.activeDaysInWindow;
  }

  return needed;
}

export function buildRecommendationPolicy(context: CampaignDecisionContext): RecommendationPolicy {
  const isEarly = context.lifecycleStage === 'new'
    || context.lifecycleStage === 'learning'
    || context.evidenceQuality === 'insufficient';
  const isAudienceGoal = context.primaryGoal === 'audience_growth'
    || context.primaryGoal === 'engagement'
    || context.primaryGoal === 'awareness';
  const weakAttribution = context.attributionQuality === 'weak' || context.attributionQuality === 'none';
  const strongProfitRead = (context.primaryGoal === 'profit' || context.primaryGoal === 'purchases')
    && context.attributionQuality === 'strong'
    && context.evidenceQuality === 'strong';
  const hasNonHardConversions = context.conversions > 0
    && (context.conversionStrength === 'medium' || context.conversionStrength === 'soft' || context.conversionStrength === 'diagnostic');
  const microBudget = context.spendTier === 'micro';
  const isAlreadyOff = context.deliveryStatus === 'paused' || context.deliveryStatus === 'removed';
  let strengthCap = context.recommendationStrengthCap;
  const allowedActions = new Set<string>(['monitor', 'wait', 'collect_evidence', 'inspect']);
  const forbiddenActions = new Set<string>();
  const reasons: string[] = [...context.reasons];

  if (isAlreadyOff) {
    strengthCap = minStrength(strengthCap, 'monitor');
    forbiddenActions.add('pause');
    forbiddenActions.add('roas_based_pause');
    forbiddenActions.add('scale');
    forbiddenActions.add('large_budget_change');
    forbiddenActions.add('reduce_budget');
    reasons.push(context.deliveryStatus === 'paused'
      ? 'Campaign is already paused, so do not recommend pausing it again'
      : 'Campaign is already removed, so do not recommend turning it off again');
  }

  if (isEarly) {
    strengthCap = minStrength(strengthCap, 'monitor');
    forbiddenActions.add('pause');
    forbiddenActions.add('scale');
    forbiddenActions.add('large_budget_change');
    reasons.push('Campaign is too early or evidence is insufficient for a hard budget call');
  }

  if (microBudget && context.evidenceQuality !== 'strong') {
    strengthCap = minStrength(strengthCap, 'soft_action');
    forbiddenActions.add('pause');
    forbiddenActions.add('large_budget_change');
    reasons.push('Micro-budget campaigns need more repeated evidence before aggressive action');
  }

  if (isAudienceGoal && weakAttribution) {
    strengthCap = minStrength(strengthCap, 'soft_action');
    forbiddenActions.add('roas_based_pause');
    forbiddenActions.add('roas_based_scale');
    allowedActions.add('review_audience_efficiency');
    reasons.push('Audience-growth campaigns should not be judged by ROAS alone');
  }

  if (hasNonHardConversions) {
    strengthCap = minStrength(strengthCap, context.conversionStrength === 'diagnostic' ? 'monitor' : 'soft_action');
    forbiddenActions.add('roas_based_pause');
    forbiddenActions.add('roas_based_scale');
    forbiddenActions.add('large_budget_change');
    if (context.conversionStrength === 'diagnostic' || (context.conversionStrength === 'soft' && !isAudienceGoal)) {
      forbiddenActions.add('scale');
    }
    allowedActions.add('inspect');
    reasons.push(`${context.conversionQualityReason}; avoid profit-style decisions from this conversion count`);
  }

  if (context.lifecycleStage === 'fatiguing') {
    forbiddenActions.add('pause_before_creative_review');
    allowedActions.add('refresh_creative');
    reasons.push('Fatigue signals should trigger creative review before a hard stop');
  }

  if (context.lifecycleStage === 'scaling') {
    forbiddenActions.add('large_budget_change');
    allowedActions.add('cautious_scale');
    reasons.push('Recent scaling calls for cautious follow-up, not another big increase');
  }

  if (strongProfitRead && !hasNonHardConversions && !isAlreadyOff) {
    allowedActions.add('pause');
    allowedActions.add('reduce_budget');
    allowedActions.add('scale_10_20');
  } else if (!isEarly && !isAlreadyOff) {
    allowedActions.add('soft_budget_adjustment');
    allowedActions.add('review_creative');
  }

  if (context.spendTier === 'large' || context.spendTier === 'enterprise') {
    allowedActions.add('impact_alert');
    reasons.push('High spend means issues should be surfaced quickly, but action still depends on evidence quality');
  }

  return {
    allowedActions: Array.from(allowedActions),
    forbiddenActions: Array.from(forbiddenActions),
    strengthCap,
    shouldAvoidDefinitiveLanguage: isEarly || weakAttribution || hasNonHardConversions || context.evidenceQuality === 'weak' || context.evidenceQuality === 'insufficient',
    shouldPreferDirectionalLanguage: weakAttribution
      || isAudienceGoal
      || hasNonHardConversions
      || context.funnelType === 'messy'
      || context.evidenceQuality === 'weak'
      || context.evidenceQuality === 'insufficient',
    shouldShowWaitForMoreData: isEarly || context.evidenceQuality === 'insufficient' || context.evidenceQuality === 'weak',
    suggestedRecheckDays: isEarly ? 2 : context.evidenceQuality === 'weak' ? 1 : null,
    suggestedEvidenceNeeded: buildEvidenceNeeded(context),
    reasons: unique(reasons),
  };
}

export function summarizeRecommendationPolicy(policy: RecommendationPolicy): RecommendationPolicySummary {
  return {
    strengthCap: policy.strengthCap,
    shouldAvoidDefinitiveLanguage: policy.shouldAvoidDefinitiveLanguage,
    shouldPreferDirectionalLanguage: policy.shouldPreferDirectionalLanguage,
    shouldShowWaitForMoreData: policy.shouldShowWaitForMoreData,
    suggestedRecheckDays: policy.suggestedRecheckDays,
    suggestedEvidenceNeeded: policy.suggestedEvidenceNeeded,
  };
}
