import { buildConfidenceProgression } from './confidenceProgression';
import { buildInsightConfidenceBreakdown } from './confidenceModel';
import { buildContextualInterpretation } from './contextualInterpretation';
import { buildGlobalRecommendationTrustExplanation, buildInsightTrustExplanation } from './explanation';
import { buildFinancialImpactEstimate, type FinancialImpactEstimate } from './impactEstimation';
import { getEffectiveInsightPriorityGroup } from './classification';
import { consolidateInsightPresentation } from './presentationConsolidation';
import type { DailyInsight, DailyInsightsResponse, InsightPriorityGroup, InsightTrustExplanation } from './types';

export interface OperationalPriority {
  id: string;
  title: string;
  shortReason: string;
  category: 'fix_now' | 'monitor' | 'opportunity' | 'learning' | 'stable';
  urgencyScore: number;
  estimatedImpactMinor: number | null;
  confidence: 'low' | 'medium' | 'high';
  action: 'pause' | 'reduce_budget' | 'refresh_creative' | 'wait' | 'monitor' | 'increase_budget' | 'investigate' | 'validate';
  entityLevel: 'account_total' | 'account' | 'campaign' | 'adset';
  entityId: string;
  explanation: string;
  whyNow: string;
  trustExplanation?: InsightTrustExplanation;
  suggestedNextCheckHours: number | null;
}

function priorityTier(insight: DailyInsight): InsightPriorityGroup {
  return getEffectiveInsightPriorityGroup(insight);
}

function confidenceLabel(insight: DailyInsight): OperationalPriority['confidence'] {
  if (insight.confidenceBreakdown?.recommendation.level) return insight.confidenceBreakdown.recommendation.level;
  if (insight.priority?.confidenceLevel) return insight.priority.confidenceLevel;
  if (insight.confidence >= 0.8) return 'high';
  if (insight.confidence >= 0.55) return 'medium';
  return 'low';
}

function normalizeConfidenceReason(reason: string, recommendationLabel: string) {
  if (reason === 'High confidence' || reason === 'Moderate confidence' || reason === 'Low confidence' || reason === 'Limited data') {
    return recommendationLabel;
  }

  return reason;
}

function normalizeInsightPriorityConfidence(insight: DailyInsight): DailyInsight['priority'] {
  if (!insight.priority || !insight.confidenceBreakdown) {
    return insight.priority;
  }

  return {
    ...insight.priority,
    confidenceLevel: insight.confidenceBreakdown.recommendation.level,
    confidenceLabel: insight.confidenceBreakdown.recommendation.label,
    reasons: insight.priority.reasons.map((reason) => normalizeConfidenceReason(reason, insight.confidenceBreakdown?.recommendation.label || reason)),
  };
}

function actionFromInsight(insight: DailyInsight): OperationalPriority['action'] {
  const action = insight.action.trim().toLowerCase();
  if (action.startsWith('pause')) return 'pause';
  if (action.startsWith('reduce')) return 'reduce_budget';
  if (action.includes('refresh creative') || insight.type === 'engagement_drop') return 'refresh_creative';
  if (action.startsWith('increase') || insight.type === 'scaling_opportunity') return 'increase_budget';
  if (action.includes('wait') || action.includes('let this run') || insight.type === 'early_learning') return 'wait';
  if (action.includes('inspect') || action.includes('review') || action.includes('investigate') || action.includes('tracking')) return 'investigate';
  if (insight.type === 'positive_spike' || insight.type === 'change_improved') return 'validate';
  return 'monitor';
}

function categoryFromInsight(insight: DailyInsight): OperationalPriority['category'] {
  if (insight.type === 'stable_performance') return 'stable';
  if (insight.context?.deliveryStatus === 'paused' || insight.context?.deliveryStatus === 'removed') return 'monitor';
  const tier = priorityTier(insight);
  if (tier === 'opportunity') return 'opportunity';
  if (tier === 'learning') return 'learning';
  if (tier === 'fix_now') return 'fix_now';
  return 'monitor';
}

function impactValue(estimate: FinancialImpactEstimate | undefined) {
  if (!estimate) return null;
  return Math.max(
    estimate.estimatedWasteMinor || 0,
    estimate.estimatedRecoverableMinor || 0,
    estimate.estimatedUpsideMinor || 0,
  ) || null;
}

function impactScore(estimatedImpactMinor: number | null) {
  if (!estimatedImpactMinor) return 0;
  const amount = estimatedImpactMinor / 100;
  if (amount >= 1000) return 18;
  if (amount >= 300) return 12;
  if (amount >= 100) return 8;
  if (amount >= 25) return 4;
  return 1;
}

function lifecyclePenalty(insight: DailyInsight) {
  const lifecycle = insight.context?.lifecycleStage;
  if (lifecycle === 'new') return 14;
  if (lifecycle === 'learning') return 10;
  if (insight.isProvisional) return 8;
  return 0;
}

function canBeFixNow(insight: DailyInsight, priority: OperationalPriority) {
  if (priority.category !== 'fix_now') return false;
  if (insight.financialImpactEstimate?.directionalOnly) return false;
  if (insight.context?.lifecycleStage === 'new' && priority.estimatedImpactMinor !== null && priority.estimatedImpactMinor < 10_000) return false;
  if (insight.decisionReadiness === 'too_early' || insight.evidenceStrength === 'weak') return false;
  if (priority.confidence === 'low') return false;
  return true;
}

function demoteFixNowPriority(insight: DailyInsight, priority: OperationalPriority): OperationalPriority {
  const hardBudgetAction = priority.action === 'pause' || priority.action === 'reduce_budget';

  return {
    ...priority,
    category: 'monitor',
    action: hardBudgetAction ? 'monitor' : priority.action,
    title: hardBudgetAction ? `Monitor ${insight.entityName}` : priority.title,
    whyNow: insight.policy?.shouldShowWaitForMoreData
      ? 'More evidence is needed before a hard budget decision.'
      : priority.whyNow,
  };
}

function compareOperationalPriorities(left: OperationalPriority, right: OperationalPriority) {
  const categoryRank: Record<OperationalPriority['category'], number> = {
    fix_now: 5,
    opportunity: 4,
    monitor: 3,
    learning: 2,
    stable: 1,
  };
  const categoryDifference = categoryRank[right.category] - categoryRank[left.category];

  return categoryDifference || right.urgencyScore - left.urgencyScore;
}

function entityLevel(insight: DailyInsight): OperationalPriority['entityLevel'] {
  if (insight.entityLevel === 'account' && !insight.accountId) return 'account_total';
  return insight.entityLevel;
}

function buildLifecycleStageLabel(insight: DailyInsight): string {
  if (insight.context?.attributionQuality === 'weak' || insight.context?.attributionQuality === 'none') return 'Directional only';
  if (insight.type === 'wasted_spend' || insight.type === 'traffic_without_results') return 'Waste risk';
  if (insight.type === 'funnel_mismatch' || insight.type === 'traffic_quality_issue' || insight.type === 'data_tracking_issue') return 'Needs review';
  if (insight.type === 'scaling_opportunity') return 'Scaling candidate';
  if (insight.type === 'positive_spike') return 'Early positive signal';
  if (insight.type === 'engagement_drop' || insight.context?.lifecycleStage === 'fatiguing') return 'Fatiguing';
  if (insight.type === 'performance_drop' || insight.context?.lifecycleStage === 'declining') return 'Declining';
  if (insight.context?.lifecycleStage === 'new') return 'New';
  if (insight.context?.lifecycleStage === 'learning' || insight.type === 'early_learning') return 'Learning';
  if (insight.type === 'stable_performance' && insight.confidence >= 0.75) return 'Stable winner';
  if (insight.type === 'stable_performance') return 'Stable';
  if (insight.isProvisional || insight.decisionReadiness === 'too_early') return 'Unproven';
  if (insight.context?.lifecycleStage === 'stable') return 'Stable winner';
  return 'Directional only';
}

function buildPriority(insight: DailyInsight): OperationalPriority {
  const estimatedImpactMinor = impactValue(insight.financialImpactEstimate);
  const baseScore = insight.priority?.score ?? insight.score ?? 0;
  const urgencyScore = Math.max(0, Math.min(100, Math.round(
    baseScore
      + impactScore(estimatedImpactMinor)
      + (insight.isOngoing ? 4 : 0)
      - lifecyclePenalty(insight),
  )));
  const confidenceRecheckDays = insight.confidenceProgression?.estimatedTimeToModerateDays ?? null;
  const nextCheckDays = insight.policy?.suggestedRecheckDays
    ?? (confidenceRecheckDays && confidenceRecheckDays > 0 ? confidenceRecheckDays : null);
  const title = insight.action.trim().replace(/[.]+$/, '') || insight.statusLabel || insight.whatHappened;

  return {
    id: insight.id,
    title,
    shortReason: insight.priority?.summary || insight.signalReason || insight.whatHappened,
    category: categoryFromInsight(insight),
    urgencyScore,
    estimatedImpactMinor,
    confidence: confidenceLabel(insight),
    action: actionFromInsight(insight),
    entityLevel: entityLevel(insight),
    entityId: insight.entityId,
    explanation: insight.contextualInterpretation?.interpretation || insight.why || insight.priority?.explanation || '',
    whyNow: insight.financialImpactEstimate?.explanation || insight.priority?.explanation || insight.why,
    ...(insight.trustExplanation ? { trustExplanation: insight.trustExplanation } : {}),
    suggestedNextCheckHours: nextCheckDays === null ? null : Math.max(1, Math.round(nextCheckDays * 24)),
  };
}

export function decorateInsightDecisionMetadata(insight: DailyInsight): DailyInsight {
  const confidenceBreakdown = buildInsightConfidenceBreakdown(insight);
  const insightWithConfidenceBreakdown = {
    ...insight,
    confidenceBreakdown,
  };
  const priority = normalizeInsightPriorityConfidence(insightWithConfidenceBreakdown);
  const insightWithNormalizedPriority = {
    ...insightWithConfidenceBreakdown,
    ...(priority ? { priority } : {}),
  };
  const confidenceProgression = buildConfidenceProgression(insightWithNormalizedPriority.context, insightWithNormalizedPriority.metrics, {
    confidence: confidenceBreakdown.recommendation.score,
    policy: insightWithNormalizedPriority.policy,
  });
  const contextualInterpretation = buildContextualInterpretation(insightWithNormalizedPriority.context, insightWithNormalizedPriority.metrics, {
    insightType: insightWithNormalizedPriority.type,
  });
  const financialImpactEstimate = buildFinancialImpactEstimate(insightWithNormalizedPriority.context, insightWithNormalizedPriority.metrics, {
    insightType: insightWithNormalizedPriority.type,
    confidence: confidenceBreakdown.businessOutcome.score,
    evidenceStrength: insightWithNormalizedPriority.evidenceStrength,
  });
  const baseInsight = {
    ...insightWithNormalizedPriority,
    confidenceProgression,
    contextualInterpretation,
    financialImpactEstimate,
    lifecycleStageLabel: buildLifecycleStageLabel(insight),
  };
  const trustExplanation = buildInsightTrustExplanation(baseInsight);
  const narrative = insight.narrative
    ? {
        ...insight.narrative,
        estimatedImpact: insight.narrative.estimatedImpact || financialImpactEstimate,
        trustExplanation,
      }
    : undefined;

  return {
    ...baseInsight,
    narrative,
    trustExplanation,
  };
}

export function buildOperationalPriorities(insights: DailyInsight[]): OperationalPriority[] {
  const priorities = insights
    .map((insight) => {
      const priority = buildPriority(insight);
      return canBeFixNow(insight, priority)
        ? priority
        : priority.category === 'fix_now'
          ? demoteFixNowPriority(insight, priority)
          : priority;
    })
    .sort(compareOperationalPriorities);
  let hasFixNow = false;

  return priorities.map((priority) => {
    const sourceInsight = insights.find((insight) => insight.id === priority.id);
    if (!sourceInsight || priority.category !== 'fix_now') {
      return priority;
    }

    if (hasFixNow) {
      return demoteFixNowPriority(sourceInsight, priority);
    }

    hasFixNow = true;
    return priority;
  }).sort(compareOperationalPriorities);
}

export function decorateInsightsResponse(response: DailyInsightsResponse): DailyInsightsResponse {
  const consolidatedResponse = consolidateInsightPresentation(response);
  const insights = consolidatedResponse.insights.map(decorateInsightDecisionMetadata);
  const priorities = buildOperationalPriorities(insights);
  const topPriority = priorities[0] || null;
  const globalRecommendationTrustExplanation = buildGlobalRecommendationTrustExplanation({
    recommendation: consolidatedResponse.globalRecommendation,
    insights,
    primaryRecommendation: topPriority,
  });

  return {
    ...consolidatedResponse,
    ...(consolidatedResponse.globalRecommendation
      ? {
          globalRecommendation: {
            ...consolidatedResponse.globalRecommendation,
            ...(globalRecommendationTrustExplanation ? { trustExplanation: globalRecommendationTrustExplanation } : {}),
          },
        }
      : {}),
    insights,
    groupedBySeverity: {
      critical: consolidatedResponse.groupedBySeverity.critical.map((insight) => insights.find((candidate) => candidate.id === insight.id) || insight),
      high: consolidatedResponse.groupedBySeverity.high.map((insight) => insights.find((candidate) => candidate.id === insight.id) || insight),
      medium: consolidatedResponse.groupedBySeverity.medium.map((insight) => insights.find((candidate) => candidate.id === insight.id) || insight),
      low: consolidatedResponse.groupedBySeverity.low.map((insight) => insights.find((candidate) => candidate.id === insight.id) || insight),
    },
    topPriority,
    primaryRecommendation: topPriority,
  };
}
