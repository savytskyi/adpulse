import { audienceEfficiencyAttributionCopy, shouldDeemphasizeRoasForContext } from './context';
import { formatDecimal } from './numberFormat';
import type {
  DailyInsight,
  DailyInsightsResponse,
  InsightAttributionMode,
  InsightComparativeState,
  InsightMetricName,
  InsightOperatorAction,
  InsightProofLevel,
} from './types';

const limitedAttributionValues = new Set(['partial', 'weak', 'none']);

function unique(values: Array<string | null | undefined>, limit = Number.POSITIVE_INFINITY) {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(trimmed);
  });

  return result.slice(0, limit);
}

function metricCurrent(insight: DailyInsight, metricName: InsightMetricName) {
  return insight.metrics?.[metricName]?.current ?? null;
}

function formatNumber(value: number, maximumFractionDigits = 1) {
  return formatDecimal(value, maximumFractionDigits);
}

function sentenceKey(value: string) {
  return value.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').toLowerCase();
}

function dedupeSentences(value: string) {
  const sentences = value.match(/.+?(?:[.!?]+(?=\s|$)|$)/g) || [value];
  const seen = new Set<string>();
  const kept: string[] = [];

  sentences.forEach((sentence) => {
    const trimmed = sentence.trim();
    if (!trimmed) return;
    const key = sentenceKey(trimmed);
    if (seen.has(key)) return;
    seen.add(key);
    kept.push(/[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`);
  });

  return kept.join(' ');
}

function usesAudienceEfficiency(insight: DailyInsight) {
  return shouldDeemphasizeRoasForContext(insight.context)
    || insight.attributionMode === 'audience_efficiency'
    || insight.context?.primaryGoal === 'audience_growth'
    || insight.context?.conversionQualityTier === 'profile_visit'
    || insight.context?.conversionQualityTier === 'audience_join';
}

function resolveAttributionMode(insight: DailyInsight): InsightAttributionMode {
  if (usesAudienceEfficiency(insight)) return 'audience_efficiency';
  if (insight.context?.attributionQuality === 'strong') return 'revenue_attributed';
  if (insight.context?.attributionQuality && limitedAttributionValues.has(insight.context.attributionQuality)) return 'unattributed';
  return 'mixed';
}

function resolvePrimaryDecisionMetric(insight: DailyInsight) {
  if (usesAudienceEfficiency(insight)) {
    if ((metricCurrent(insight, 'instagramProfileVisits') || 0) > 0 || insight.context?.conversionQualityTier === 'profile_visit') {
      return 'profile visits / profile-visit cost';
    }

    if ((metricCurrent(insight, 'instagramFollows') || 0) > 0 || insight.context?.conversionQualityTier === 'audience_join') {
      return 'followers / cost per follow';
    }

    return 'clicks / CPC';
  }

  if (insight.context?.primaryGoal === 'leads') return 'leads / CPA';
  return 'ROAS / CPA / revenue';
}

function resolveProofLevel(insight: DailyInsight): InsightProofLevel {
  if (insight.proofLevel) return insight.proofLevel;
  if (insight.comparativeState === 'confirmed_leader') return 'confirmed';
  if (insight.context?.evidenceQuality === 'strong' && insight.decisionReadiness === 'actionable') return 'actionable';
  if (insight.evidenceStrength === 'weak' || insight.decisionReadiness === 'too_early' || insight.context?.evidenceQuality === 'weak') return 'learning';
  return 'directional';
}

function resolveOperatorAction(insight: DailyInsight, attributionMode: InsightAttributionMode): InsightOperatorAction {
  if (attributionMode === 'audience_efficiency') {
    if (insight.type === 'engagement_drop') return 'rotate_creative_if_ctr_or_cpc_worsens';

    switch (insight.comparativeState) {
      case 'confirmed_leader':
        return 'test_small_budget_increase';
      case 'provisional_leader':
        return 'hold_budget_flat';
      case 'emerging_challenger':
        return 'recheck_in_2_days';
      case 'learning_low_volume':
        return 'keep_learning_until_min_days';
      case 'underperforming_candidate':
        return 'pause_only_if_efficiency_breaks';
      case 'comparable_watcher':
      default:
        return 'compare_primary_kpi';
    }
  }

  if (insight.type === 'scaling_opportunity') return 'scale_budget_cautiously';
  if (insight.type === 'wasted_spend' && insight.decisionReadiness === 'actionable') return 'pause_campaign';
  if (insight.type === 'performance_drop' || insight.type === 'cost_increase') return 'reduce_budget';
  if (insight.type === 'data_tracking_issue') return 'investigate_tracking';
  if (insight.type === 'funnel_mismatch' || insight.type === 'traffic_quality_issue') return 'fix_landing_page';
  if (insight.type === 'engagement_drop') return 'refresh_creative';
  return 'monitor_cpa_roas';
}

function actionCopy(action: InsightOperatorAction, metric: string) {
  switch (action) {
    case 'hold_budget_flat':
      return 'Keep running. Do not scale aggressively yet.';
    case 'recheck_in_2_days':
      return `Keep live for 2 more complete days, then compare ${metric}.`;
    case 'compare_primary_kpi':
      return `Keep budget flat and compare ${metric} after the next complete check.`;
    case 'keep_learning_until_min_days':
      return 'Keep learning until it has more active days before changing budget.';
    case 'pause_only_if_efficiency_breaks':
      return `Pause only if ${metric} breaks again after the next check.`;
    case 'test_small_budget_increase':
      return 'Test only a small budget increase if the next check confirms this.';
    default:
      return '';
  }
}

function audienceWhyForState(state: InsightComparativeState | undefined) {
  switch (state) {
    case 'confirmed_leader':
      return 'Strongest confirmed audience-efficiency signal in its comparable group.';
    case 'provisional_leader':
      return 'Strongest proven audience-efficiency signal in its comparable group.';
    case 'emerging_challenger':
      return 'Better early audience-efficiency signal, but less proof than the leader.';
    case 'learning_low_volume':
      return 'Not enough active days or KPI volume for a budget decision.';
    case 'underperforming_candidate':
      return 'Audience efficiency is weaker than comparable campaigns, but pause only after confirmation.';
    case 'comparable_watcher':
      return 'Comparable, but not clearly winning or losing yet.';
    default:
      return null;
  }
}

function audienceProofSentence(insight: DailyInsight) {
  const profileVisits = metricCurrent(insight, 'instagramProfileVisits') || 0;
  const clicks = metricCurrent(insight, 'clicks') || 0;
  const cost = metricCurrent(insight, 'costPerInstagramProfileVisit');

  if (profileVisits > 0 && clicks > 0) {
    const costClause = cost !== null && cost > 0
      ? `; profile-visit cost around ${formatNumber(cost, cost < 1 ? 2 : 1)}`
      : '';
    return `Generated ${formatNumber(profileVisits, 0)} profile visits from ${formatNumber(clicks, 0)} clicks${costClause}.`;
  }

  const follows = metricCurrent(insight, 'instagramFollows') || 0;
  if (follows > 0 && clicks > 0) {
    return `Generated ${formatNumber(follows, 0)} follows from ${formatNumber(clicks, 0)} clicks.`;
  }

  return null;
}

function buildHiddenRepeatedCaveats(insight: DailyInsight, sharedCaveats: string[]) {
  const hasSharedAttributionCaveat = sharedCaveats.some((caveat) => /revenue attribution|revenue conclusions|audience efficiency/i.test(caveat));
  const hasSharedLearningCaveat = sharedCaveats.some((caveat) => /directional|not enough|more data|complete days/i.test(caveat));

  return unique([
    ...(insight.hiddenRepeatedCaveats || []),
    hasSharedAttributionCaveat ? audienceEfficiencyAttributionCopy : null,
    hasSharedAttributionCaveat ? 'Revenue attribution is limited for this read.' : null,
    hasSharedAttributionCaveat ? 'Use this as directional guidance, not a guaranteed outcome.' : null,
    hasSharedLearningCaveat ? 'More active days or result volume are needed before treating this as firm.' : null,
    hasSharedLearningCaveat ? 'Signal is provisional.' : null,
  ]);
}

function removeRepeatedCaveatSentences(value: string, hiddenCaveats: string[]) {
  if (!value.trim() || hiddenCaveats.length === 0) return value;
  const hiddenKeys = new Set(hiddenCaveats.map(sentenceKey));
  const sentences = value.match(/.+?(?:[.!?]+(?=\s|$)|$)/g) || [value];
  const kept = sentences.filter((sentence) => !hiddenKeys.has(sentenceKey(sentence)));
  return kept.join(' ').trim() || value;
}

function selectPrimaryGroupDecision(summary: DailyInsightsResponse['accountDecisionSummary']) {
  const groupDecisions = summary?.groupDecisions || [];
  if (groupDecisions.length === 0) return undefined;

  const leaderRole = summary?.currentLeaderCampaignId
    ? summary.campaignRoles.find((role) => role.campaignId === summary.currentLeaderCampaignId) || null
    : null;

  return groupDecisions.find((groupDecision) => (
    leaderRole?.comparableGroupKey === groupDecision.comparableGroupKey
    || groupDecision.provisionalLeader?.campaignId === summary?.currentLeaderCampaignId
    || groupDecision.confirmedLeader?.campaignId === summary?.currentLeaderCampaignId
  )) || groupDecisions[0];
}

function consolidateInsight(insight: DailyInsight, sharedCaveats: string[]): DailyInsight {
  const attributionMode = insight.attributionMode || resolveAttributionMode(insight);
  const primaryDecisionMetric = insight.primaryDecisionMetric || resolvePrimaryDecisionMetric(insight);
  const proofLevel = resolveProofLevel(insight);
  const operatorAction = insight.operatorAction || resolveOperatorAction(insight, attributionMode);
  const hiddenRepeatedCaveats = buildHiddenRepeatedCaveats(insight, sharedCaveats);
  let whatHappened = removeRepeatedCaveatSentences(insight.whatHappened, hiddenRepeatedCaveats);
  let why = removeRepeatedCaveatSentences(insight.why, hiddenRepeatedCaveats);
  let action = insight.action;
  const hasComparablePortfolioState = Boolean(
    insight.comparativeState
      && (!insight.campaignRole || insight.campaignRole.consolidationReadiness !== 'not_applicable'),
  );

  if (attributionMode === 'audience_efficiency') {
    const proof = audienceProofSentence(insight);

    if (proof && (/\b(roas|revenue)\b/i.test(whatHappened) || insight.comparativeState || insight.type === 'early_learning')) {
      whatHappened = proof;
    }

    if (hasComparablePortfolioState) {
      const stateWhy = insight.type === 'engagement_drop' ? null : audienceWhyForState(insight.comparativeState);
      const nextAction = actionCopy(operatorAction, primaryDecisionMetric);

      if (stateWhy) {
        why = stateWhy;
      }

      if (nextAction) {
        action = nextAction;
      }
    }
  }

  return {
    ...insight,
    whatHappened: dedupeSentences(whatHappened),
    why: dedupeSentences(why),
    action: dedupeSentences(action),
    operatorAction,
    sharedCaveats: sharedCaveats.length > 0 ? sharedCaveats : insight.sharedCaveats,
    hiddenRepeatedCaveats,
    primaryDecisionMetric,
    attributionMode,
    proofLevel,
    nextCheckReason: insight.nextCheckReason
      || (insight.policy?.suggestedRecheckDays
        ? `Recheck after ${insight.policy.suggestedRecheckDays} complete days or when the primary KPI changes materially.`
        : undefined),
  };
}

function buildResponseSharedCaveats(response: DailyInsightsResponse) {
  const decisionCaveats = response.accountDecisionSummary?.sharedCaveats || [];
  const audienceWeakCount = response.insights.filter((insight) => usesAudienceEfficiency(insight) && limitedAttributionValues.has(insight.context?.attributionQuality || 'none')).length;

  return unique([
    ...decisionCaveats,
    audienceWeakCount > 1 ? 'Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.' : null,
    audienceWeakCount > 1 ? 'Enough for directional audience-efficiency comparison, not enough for revenue conclusions.' : null,
  ], 4);
}

export function consolidateInsightPresentation(response: DailyInsightsResponse): DailyInsightsResponse {
  const sharedCaveats = buildResponseSharedCaveats(response);
  const insights = response.insights.map((insight) => consolidateInsight(insight, sharedCaveats));
  const insightsById = new Map(insights.map((insight) => [insight.id, insight]));
  const groupDecisions = response.accountDecisionSummary?.groupDecisions?.map((groupDecision) => ({
    ...groupDecision,
    sharedCaveats: groupDecision.attributionMode === 'audience_efficiency' ? sharedCaveats : groupDecision.sharedCaveats,
  }));
  const accountDecisionSummary = response.accountDecisionSummary
    ? {
        ...response.accountDecisionSummary,
        accountNarrative: dedupeSentences(response.accountDecisionSummary.accountNarrative),
        primaryRecommendation: dedupeSentences(response.accountDecisionSummary.primaryRecommendation),
        nextDecisionCondition: dedupeSentences(response.accountDecisionSummary.nextDecisionCondition),
        sharedCaveats,
        groupDecisions,
      }
    : response.accountDecisionSummary;
  const groupDecision = selectPrimaryGroupDecision(accountDecisionSummary);

  return {
    ...response,
    summary: dedupeSentences(response.summary),
    brief: dedupeSentences(response.brief),
    sharedCaveats,
    groupDecision,
    accountDecisionSummary,
    insights,
    groupedBySeverity: {
      critical: response.groupedBySeverity.critical.map((insight) => insightsById.get(insight.id) || insight),
      high: response.groupedBySeverity.high.map((insight) => insightsById.get(insight.id) || insight),
      medium: response.groupedBySeverity.medium.map((insight) => insightsById.get(insight.id) || insight),
      low: response.groupedBySeverity.low.map((insight) => insightsById.get(insight.id) || insight),
    },
  };
}
