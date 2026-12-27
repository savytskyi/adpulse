import type { DailyInsight, DailyInsightsResponse, InsightMetricName } from './types';
import type { AccountDecisionSummary } from './campaignRoleModel';
import { isMeasuredScaleCandidateLabel } from './positiveLabeling';
import { hasWeakAbsolutePerformance } from './performanceStrength';
import { buildRecommendationSelection } from './recommendationSelection';

type GlobalRecommendation = NonNullable<DailyInsightsResponse['globalRecommendation']>;
type CampaignFunnelStage = 'tof' | 'mof' | 'bof';
type ConsolidationConfidence = 'weak' | 'moderate' | 'strong';
type EfficiencyMetric = 'profile_visit' | 'follow' | 'conversion' | 'click';

type EfficiencyProfile = {
  metric: EfficiencyMetric;
  label: string;
  cost: number | null;
  volume: number;
};

type CampaignConsolidationCandidate = {
  insight: DailyInsight;
  stage: CampaignFunnelStage;
  groupKey: string;
  audienceTokens: string[];
  daysSinceStart: number | null;
  efficiency: EfficiencyProfile;
  evidenceScore: number;
  lowVolume: boolean;
};

type CampaignConsolidationRecommendation = {
  confidence: ConsolidationConfidence;
  groupSize: number;
  summary: string;
  step: string;
  topCampaignNames: string[];
  weakCampaignNames: string[];
};

const trafficLikeGoals = new Set(['traffic', 'audience_growth', 'awareness', 'engagement']);
const genericCampaignNameTokens = new Set([
  'ad',
  'ads',
  'audience',
  'campaign',
  'campaigns',
  'click',
  'clicks',
  'conversion',
  'conversions',
  'facebook',
  'funnel',
  'growth',
  'ig',
  'instagram',
  'launch',
  'link',
  'meta',
  'new',
  'of',
  'profile',
  'test',
  'tests',
  'tof',
  'top',
  'traffic',
  'visit',
  'visits',
]);

function metricCurrent(insight: DailyInsight, metricName: InsightMetricName) {
  return insight.metrics?.[metricName]?.current ?? null;
}

function normalizeKey(value: string | null | undefined) {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizedWords(value: string | null | undefined) {
  return (value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');
}

function inferCampaignFunnelStage(name: string): CampaignFunnelStage | null {
  const normalizedName = ` ${normalizedWords(name)} `;

  if (/\b(tof|prospecting|cold|broad)\b/.test(normalizedName) || /\btop (of )?funnel\b/.test(normalizedName)) {
    return 'tof';
  }

  if (/\b(mof|warm|consideration)\b/.test(normalizedName) || /\bmiddle (of )?funnel\b/.test(normalizedName)) {
    return 'mof';
  }

  if (/\b(bof|retargeting|retarget|remarketing|remarket)\b/.test(normalizedName) || /\bbottom (of )?funnel\b/.test(normalizedName)) {
    return 'bof';
  }

  return null;
}

function audienceTokens(name: string) {
  return normalizedWords(name)
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !genericCampaignNameTokens.has(token));
}

function hasSharedAudienceToken(candidates: CampaignConsolidationCandidate[]) {
  for (let leftIndex = 0; leftIndex < candidates.length; leftIndex += 1) {
    const leftTokens = new Set(candidates[leftIndex].audienceTokens);
    if (leftTokens.size === 0) {
      continue;
    }

    for (let rightIndex = leftIndex + 1; rightIndex < candidates.length; rightIndex += 1) {
      if (candidates[rightIndex].audienceTokens.some((token) => leftTokens.has(token))) {
        return true;
      }
    }
  }

  return false;
}

function stageLabel(stage: CampaignFunnelStage) {
  return stage.toUpperCase();
}

function formatConsolidationNames(names: string[]) {
  if (names.length <= 1) {
    return names[0] || 'the current leader';
  }

  return `${names[0]} and ${names[1]}`;
}

function safeCost(spend: number, volume: number, explicitCost: number | null) {
  if (explicitCost !== null && explicitCost > 0) {
    return explicitCost;
  }

  return spend > 0 && volume > 0 ? spend / volume : null;
}

function resolveEfficiencyProfile(insight: DailyInsight): EfficiencyProfile {
  const spend = metricCurrent(insight, 'spend') || 0;
  const profileVisits = metricCurrent(insight, 'instagramProfileVisits') || 0;
  const follows = metricCurrent(insight, 'instagramFollows') || 0;
  const conversions = metricCurrent(insight, 'conversions') || 0;
  const clicks = metricCurrent(insight, 'clicks') || 0;

  if (profileVisits > 0 || insight.context?.conversionQualityTier === 'profile_visit') {
    return {
      metric: 'profile_visit',
      label: 'profile-visit efficiency',
      cost: safeCost(spend, profileVisits, metricCurrent(insight, 'costPerInstagramProfileVisit')),
      volume: profileVisits,
    };
  }

  if (follows > 0 || insight.context?.conversionQualityTier === 'audience_join') {
    return {
      metric: 'follow',
      label: 'follower efficiency',
      cost: safeCost(spend, follows, metricCurrent(insight, 'costPerInstagramFollow')),
      volume: follows,
    };
  }

  if (conversions > 0) {
    return {
      metric: 'conversion',
      label: 'conversion efficiency',
      cost: safeCost(spend, conversions, metricCurrent(insight, 'cpa')),
      volume: conversions,
    };
  }

  return {
    metric: 'click',
    label: 'click efficiency',
    cost: safeCost(spend, clicks, metricCurrent(insight, 'cpc')),
    volume: clicks,
  };
}

function resolveKpiKey(insight: DailyInsight, efficiencyMetric: EfficiencyMetric) {
  const primaryGoal = insight.context?.primaryGoal;
  if (primaryGoal && trafficLikeGoals.has(primaryGoal)) {
    return efficiencyMetric;
  }

  if (primaryGoal === 'leads') {
    return 'lead';
  }

  if (primaryGoal === 'profit' || primaryGoal === 'purchases') {
    return 'purchase';
  }

  return insight.context?.conversionQualityTier || primaryGoal || efficiencyMetric;
}

function hasCurrentActivityForConsolidation(insight: DailyInsight) {
  const deliveryStatus = insight.context?.deliveryStatus;
  if (deliveryStatus === 'paused' || deliveryStatus === 'removed') {
    return false;
  }

  return (metricCurrent(insight, 'spend') || 0) > 0
    || (metricCurrent(insight, 'impressions') || 0) > 0
    || (metricCurrent(insight, 'clicks') || 0) > 0;
}

function evidenceScore(insight: DailyInsight) {
  if (insight.evidenceStrength === 'strong' || insight.context?.evidenceQuality === 'strong') {
    return 2;
  }

  if (insight.decisionReadiness === 'actionable' && insight.confidence >= 0.7) {
    return 2;
  }

  if (insight.evidenceStrength === 'moderate' || insight.context?.evidenceQuality === 'moderate') {
    return 1;
  }

  if (insight.decisionReadiness === 'directional' && insight.confidence >= 0.55) {
    return 1;
  }

  return 0;
}

function lowVolumeThreshold(metric: EfficiencyMetric) {
  switch (metric) {
    case 'profile_visit':
      return 5;
    case 'follow':
      return 3;
    case 'conversion':
      return 2;
    case 'click':
    default:
      return 20;
  }
}

function isLowVolumeConsolidationCandidate(insight: DailyInsight, efficiency: EfficiencyProfile) {
  const spend = metricCurrent(insight, 'spend') || 0;
  const clicks = metricCurrent(insight, 'clicks') || 0;
  const impressions = metricCurrent(insight, 'impressions') || 0;

  return efficiency.volume < lowVolumeThreshold(efficiency.metric)
    || (spend > 0 && clicks < 20)
    || (spend > 0 && impressions > 0 && impressions < 500)
    || insight.signalBucket === 'low_volume'
    || insight.statusLabel === 'Low volume';
}

function buildConsolidationCandidate(insight: DailyInsight): CampaignConsolidationCandidate | null {
  if (insight.entityLevel !== 'campaign' || !insight.context) {
    return null;
  }

  if (!hasCurrentActivityForConsolidation(insight)) {
    return null;
  }

  const stage = inferCampaignFunnelStage(insight.entityName);
  if (!stage) {
    return null;
  }

  const objectiveKey = normalizeKey(insight.context.objective) || `goal_${insight.context.primaryGoal}`;
  const optimizationKey = normalizeKey(insight.context.optimizationGoal) || objectiveKey;
  const efficiency = resolveEfficiencyProfile(insight);
  const kpiKey = resolveKpiKey(insight, efficiency.metric);

  return {
    insight,
    stage,
    groupKey: [
      insight.platform || 'all',
      insight.accountId || 'all',
      objectiveKey,
      optimizationKey,
      stage,
      kpiKey,
    ].join(':'),
    audienceTokens: audienceTokens(insight.entityName),
    daysSinceStart: insight.context.daysSinceStart ?? null,
    efficiency,
    evidenceScore: evidenceScore(insight),
    lowVolume: isLowVolumeConsolidationCandidate(insight, efficiency),
  };
}

function hasLaunchDateProximity(candidates: CampaignConsolidationCandidate[]) {
  const knownDays = candidates
    .map((candidate) => candidate.daysSinceStart)
    .filter((value): value is number => value !== null && Number.isFinite(value));

  if (knownDays.length < 2) {
    return true;
  }

  return Math.max(...knownDays) - Math.min(...knownDays) <= 14;
}

function hasEnoughNameSimilarity(candidates: CampaignConsolidationCandidate[]) {
  if (hasSharedAudienceToken(candidates)) {
    return true;
  }

  return candidates[0]?.stage === 'tof'
    && candidates.every((candidate) => trafficLikeGoals.has(candidate.insight.context?.primaryGoal || 'mixed'));
}

function compareConsolidationCandidates(left: CampaignConsolidationCandidate, right: CampaignConsolidationCandidate) {
  const leftCost = left.efficiency.cost;
  const rightCost = right.efficiency.cost;

  if (leftCost !== null && rightCost !== null && leftCost !== rightCost) {
    return leftCost - rightCost;
  }

  if (leftCost !== null && rightCost === null) {
    return -1;
  }

  if (leftCost === null && rightCost !== null) {
    return 1;
  }

  return right.efficiency.volume - left.efficiency.volume
    || right.evidenceScore - left.evidenceScore
    || right.insight.confidence - left.insight.confidence;
}

function groupHasEnoughVolume(candidates: CampaignConsolidationCandidate[]) {
  const metric = candidates[0]?.efficiency.metric || 'click';
  const totalVolume = candidates.reduce((total, candidate) => total + candidate.efficiency.volume, 0);

  switch (metric) {
    case 'profile_visit':
      return totalVolume >= 25;
    case 'follow':
      return totalVolume >= 10;
    case 'conversion':
      return totalVolume >= 6;
    case 'click':
    default:
      return totalVolume >= 100;
  }
}

function resolveCostMedian(candidates: CampaignConsolidationCandidate[]) {
  const costs = candidates
    .map((candidate) => candidate.efficiency.cost)
    .filter((cost): cost is number => cost !== null && cost > 0)
    .sort((left, right) => left - right);

  if (costs.length < 2) {
    return null;
  }

  return costs[Math.floor(costs.length / 2)];
}

function hasClearEfficiencyGap(topCandidate: CampaignConsolidationCandidate, candidates: CampaignConsolidationCandidate[]) {
  const topCost = topCandidate.efficiency.cost;
  const medianCost = resolveCostMedian(candidates);

  return topCost !== null && medianCost !== null && topCost <= medianCost * 0.8;
}

function resolveConsolidationConfidence(
  candidates: CampaignConsolidationCandidate[],
  sortedCandidates: CampaignConsolidationCandidate[],
): ConsolidationConfidence {
  const topCandidate = sortedCandidates[0];
  if (!topCandidate || topCandidate.lowVolume || !groupHasEnoughVolume(candidates)) {
    return 'weak';
  }

  const moderateOrStrongCandidates = candidates.filter((candidate) => candidate.evidenceScore >= 1 && !candidate.lowVolume);
  if (moderateOrStrongCandidates.length === 0) {
    return 'weak';
  }

  const clearEfficiencyGap = hasClearEfficiencyGap(topCandidate, candidates);
  if (topCandidate.evidenceScore >= 2 && moderateOrStrongCandidates.length >= 2 && clearEfficiencyGap) {
    return 'strong';
  }

  if (topCandidate.evidenceScore >= 1 && (moderateOrStrongCandidates.length >= 2 || clearEfficiencyGap)) {
    return 'moderate';
  }

  return 'weak';
}

function isComparableSecondLeader(topCandidate: CampaignConsolidationCandidate, secondCandidate: CampaignConsolidationCandidate) {
  if (secondCandidate.lowVolume || secondCandidate.evidenceScore === 0) {
    return false;
  }

  const topCost = topCandidate.efficiency.cost;
  const secondCost = secondCandidate.efficiency.cost;
  if (topCost !== null && secondCost !== null) {
    return secondCost <= topCost * 1.25;
  }

  return secondCandidate.efficiency.volume >= topCandidate.efficiency.volume * 0.8;
}

function isWeakOrLowVolumeComparedToLeader(topCandidate: CampaignConsolidationCandidate, candidate: CampaignConsolidationCandidate) {
  if (candidate.lowVolume || candidate.evidenceScore === 0) {
    return true;
  }

  const topCost = topCandidate.efficiency.cost;
  const candidateCost = candidate.efficiency.cost;
  if (topCost !== null && candidateCost !== null && candidateCost >= topCost * 2) {
    return true;
  }

  return candidate.efficiency.volume <= topCandidate.efficiency.volume * 0.35;
}

function buildConsolidationRecommendationForGroup(candidates: CampaignConsolidationCandidate[]): CampaignConsolidationRecommendation | null {
  if (candidates.length < 3 || !hasLaunchDateProximity(candidates) || !hasEnoughNameSimilarity(candidates)) {
    return null;
  }

  const sortedCandidates = [...candidates].sort(compareConsolidationCandidates);
  const topCandidate = sortedCandidates[0];
  if (!topCandidate) {
    return null;
  }

  const confidence = resolveConsolidationConfidence(candidates, sortedCandidates);
  const secondLeader = sortedCandidates.find((candidate) => candidate !== topCandidate && isComparableSecondLeader(topCandidate, candidate));
  const topCampaignNames = [topCandidate, ...(confidence === 'weak' || !secondLeader ? [] : [secondLeader])]
    .map((candidate) => candidate.insight.entityName);
  const weakCampaignNames = sortedCandidates
    .filter((candidate) => !topCampaignNames.includes(candidate.insight.entityName))
    .filter((candidate) => isWeakOrLowVolumeComparedToLeader(topCandidate, candidate))
    .map((candidate) => candidate.insight.entityName)
    .slice(0, 2);
  const formattedTopNames = formatConsolidationNames(topCampaignNames);
  const formattedWeakNames = formatConsolidationNames(weakCampaignNames);
  const stage = stageLabel(topCandidate.stage);
  const summary = confidence === 'weak'
    ? `Several ${stage} tests are competing for similar traffic. Keep collecting data, then move budget toward the top 1-2 campaigns.`
    : `Consolidation candidate: ${topCampaignNames[0]} has stronger ${topCandidate.efficiency.label} than similar ${stage} tests.`;
  const step = confidence === 'weak'
    ? `Keep collecting data across ${candidates.length} similar ${stage} tests before consolidating; use ${formattedTopNames} as the benchmark.`
    : weakCampaignNames.length > 0
      ? `Consolidate budget toward ${formattedTopNames}; keep ${formattedWeakNames} capped until volume improves.`
      : `Consolidate budget toward ${formattedTopNames} and trim duplicate ${stage} tests after the next check.`;

  return {
    confidence,
    groupSize: candidates.length,
    summary,
    step,
    topCampaignNames,
    weakCampaignNames,
  };
}

function confidenceRank(confidence: ConsolidationConfidence) {
  if (confidence === 'strong') return 2;
  if (confidence === 'moderate') return 1;
  return 0;
}

function findCampaignConsolidationRecommendation(insights: DailyInsight[]): CampaignConsolidationRecommendation | null {
  const groups = new Map<string, CampaignConsolidationCandidate[]>();

  insights.forEach((insight) => {
    const candidate = buildConsolidationCandidate(insight);
    if (!candidate) {
      return;
    }

    groups.set(candidate.groupKey, [...(groups.get(candidate.groupKey) || []), candidate]);
  });

  const recommendations = Array.from(groups.values())
    .map(buildConsolidationRecommendationForGroup)
    .filter((recommendation): recommendation is CampaignConsolidationRecommendation => Boolean(recommendation));

  return recommendations.sort((left, right) => (
    confidenceRank(right.confidence) - confidenceRank(left.confidence)
    || right.groupSize - left.groupSize
    || right.topCampaignNames.length - left.topCampaignNames.length
  ))[0] || null;
}

function buildLeadOpportunity(
  selection: ReturnType<typeof buildRecommendationSelection>,
  useMeasuredBudgetTestForRelativeWinner: boolean,
): GlobalRecommendation['leadOpportunity'] {
  if (selection.topAbsoluteWinner?.entityName?.trim()) {
    return {
      entityName: selection.topAbsoluteWinner.entityName.trim(),
      mode: 'measured_budget_test',
    };
  }

  if (selection.topRelativeWinner?.entityName?.trim()) {
    return {
      entityName: selection.topRelativeWinner.entityName.trim(),
      mode: useMeasuredBudgetTestForRelativeWinner ? 'measured_budget_test' : 'current_efficiency_winner',
    };
  }

  return undefined;
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function normalizeAction(value: string) {
  return value.trim().replace(/[.]+$/, '').toLowerCase();
}

function isPauseCandidate(insight: DailyInsight) {
  return insight.decisionReadiness === 'actionable'
    && insight.evidenceStrength === 'strong'
    && normalizeAction(insight.action).startsWith('pause');
}

function buildAccountStep(insight: DailyInsight) {
  switch (insight.type) {
    case 'data_tracking_issue':
    case 'funnel_mismatch':
      return 'Check tracking before changing budgets.';
    case 'change_worsened':
      return 'Review the recent account-level change first.';
    default:
      return 'Review the account-level issue first.';
  }
}

function buildAccountSummary(insight: DailyInsight, lowSignalHeavy: boolean) {
  switch (insight.type) {
    case 'data_tracking_issue':
    case 'funnel_mismatch':
      return lowSignalHeavy
        ? 'Check tracking first. Most campaigns are still low signal.'
        : 'Check tracking first before making bigger campaign moves.';
    case 'change_worsened':
      return lowSignalHeavy
        ? 'Review the recent account-level change first. Most campaigns are still low signal.'
        : 'Review the recent account-level change before making bigger campaign moves.';
    default:
      return lowSignalHeavy
        ? 'Review the account-level issue first. Most campaigns are still low signal.'
        : 'Review the account-level issue first before making bigger campaign moves.';
  }
}

function buildFixStep(input: {
  topFix: DailyInsight | null;
  obviousLoser: DailyInsight | null;
  fixCount: number;
}) {
  if (input.obviousLoser && isPauseCandidate(input.obviousLoser)) {
    return `Pause ${input.obviousLoser.entityName} first.`;
  }

  if (!input.topFix) {
    return null;
  }

  if (input.fixCount === 1) {
    return isPauseCandidate(input.topFix)
      ? `Pause ${input.topFix.entityName} first.`
      : `Review ${input.topFix.entityName} first.`;
  }

  if (input.topFix.entityName?.trim()) {
    return `Start with ${input.topFix.entityName}, then review ${input.fixCount - 1} more ${pluralize(input.fixCount - 1, 'campaign')}.`;
  }

  return `Review ${input.fixCount} campaigns first.`;
}

function buildLearningStep(recheckLabel: string | null) {
  if (!recheckLabel) {
    return null;
  }

  return `Recheck ${recheckLabel} in 2 days.`;
}

function shouldUseMeasuredBudgetTest(insight: DailyInsight | null) {
  return Boolean(insight && isMeasuredScaleCandidateLabel(insight.statusLabel));
}

function isExplicitPositiveSignal(insight: DailyInsight) {
  const priorityGroup = insight.priority?.tier || insight.priorityGroup;
  return priorityGroup === 'opportunity'
    || insight.type === 'positive_spike'
    || insight.type === 'change_improved'
    || insight.type === 'scaling_opportunity';
}

function shouldUseMeasuredBudgetTestForRelativeWinner(input: {
  topAbsoluteWinner: DailyInsight | null;
  topRelativeWinner: DailyInsight | null;
  secondRelativeLeader: DailyInsight | null;
}) {
  if (input.topAbsoluteWinner || !input.topRelativeWinner || input.secondRelativeLeader) {
    return false;
  }

  if (input.topRelativeWinner.decisionReadiness === 'too_early' || input.topRelativeWinner.evidenceStrength === 'weak') {
    return false;
  }

  if (!isExplicitPositiveSignal(input.topRelativeWinner)) {
    return false;
  }

  return !hasWeakAbsolutePerformance(input.topRelativeWinner);
}

function buildOpportunityStep(input: {
  topAbsoluteWinner: DailyInsight | null;
  topRelativeWinner: DailyInsight | null;
  secondRelativeLeader: DailyInsight | null;
  lowSignalHeavy: boolean;
  complexAccount: boolean;
  useMeasuredBudgetTestForRelativeWinner: boolean;
}) {
  const topOpportunity = input.topAbsoluteWinner || input.topRelativeWinner;
  if (!topOpportunity) {
    return null;
  }

  if (input.topAbsoluteWinner) {
    return input.lowSignalHeavy || input.complexAccount || shouldUseMeasuredBudgetTest(input.topAbsoluteWinner)
      ? `Use ${topOpportunity.entityName} for the next measured budget test.`
      : `Test the next budget increase on ${topOpportunity.entityName}.`;
  }

  if (input.useMeasuredBudgetTestForRelativeWinner && input.topRelativeWinner) {
    return `Use ${input.topRelativeWinner.entityName} for the next measured budget test.`;
  }

  if (input.secondRelativeLeader && !input.complexAccount && !input.lowSignalHeavy) {
    return `Recheck ${topOpportunity.entityName} and ${input.secondRelativeLeader.entityName} before scaling.`;
  }

  return `Keep ${topOpportunity.entityName} as the benchmark while more data builds.`;
}

function buildCautionStep(hasFreshData: boolean) {
  return hasFreshData
    ? 'Avoid scaling until a stronger pattern forms.'
    : 'Wait for more data before changing budgets.';
}

function uniqueSteps(values: Array<string | null | undefined>) {
  const seen = new Set<string>();
  const steps: string[] = [];

  values.forEach((value) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    steps.push(trimmed);
  });

  return steps;
}

function firstActionStep(decision: AccountDecisionSummary) {
  if (!/\bfirst\b/i.test(decision.primaryRecommendation)) {
    return null;
  }

  return `${decision.primaryRecommendation.replace(/\s+before making bigger moves elsewhere\.?$/i, '').replace(/[.]+$/, '')}.`;
}

function selectPrimaryGroupDecision(decision: AccountDecisionSummary) {
  const groupDecisions = decision.groupDecisions || [];
  if (groupDecisions.length === 0) return null;

  const leaderRole = decision.currentLeaderCampaignId
    ? decision.campaignRoles.find((role) => role.campaignId === decision.currentLeaderCampaignId) || null
    : null;

  return groupDecisions.find((groupDecision) => (
    leaderRole?.comparableGroupKey === groupDecision.comparableGroupKey
    || groupDecision.provisionalLeader?.campaignId === decision.currentLeaderCampaignId
    || groupDecision.confirmedLeader?.campaignId === decision.currentLeaderCampaignId
  )) || groupDecisions[0];
}

function buildGroupPlanSteps(groupDecision: NonNullable<AccountDecisionSummary['groupDecisions']>[number]) {
  const leader = groupDecision.confirmedLeader || groupDecision.provisionalLeader;
  const leaderLabel = groupDecision.confirmedLeader ? 'confirmed leader' : 'provisional leader';
  const challenger = groupDecision.emergingChallenger;

  if (groupDecision.attributionMode !== 'audience_efficiency') {
    return uniqueSteps([
      groupDecision.actionSummary,
      groupDecision.decisionRule,
    ]).slice(0, 4);
  }

  return uniqueSteps([
    'Hold budgets flat.',
    leader ? `Treat ${leader.campaignName} as the ${leaderLabel}.` : null,
    challenger ? `Keep ${challenger.campaignName} live as challenger for 2 complete days.` : null,
    challenger ? `If ${challenger.campaignName} still beats ${groupDecision.primaryDecisionMetric}, shift budget gradually.` : groupDecision.decisionRule,
  ]).slice(0, 4);
}

function buildGlobalRecommendationFromDecision(decision: AccountDecisionSummary): GlobalRecommendation {
  const leaderRole = decision.currentLeaderCampaignId
    ? decision.campaignRoles.find((role) => role.campaignId === decision.currentLeaderCampaignId) || null
    : null;
  const primaryGroupDecision = selectPrimaryGroupDecision(decision);
  const shouldLeadWithFix = decision.primaryAction === 'pause'
    || decision.primaryAction === 'reduce_budget'
    || Boolean(firstActionStep(decision));
  const steps = shouldLeadWithFix
    ? uniqueSteps([
        firstActionStep(decision) || decision.nextDecisionCondition,
        decision.nextDecisionCondition,
        primaryGroupDecision?.actionSummary,
      ]).slice(0, 4)
    : primaryGroupDecision
      ? buildGroupPlanSteps(primaryGroupDecision)
      : uniqueSteps([
          decision.nextDecisionCondition,
          decision.supportingSignals[0] ? `Confirm: ${decision.supportingSignals[0]}` : null,
        ]).slice(0, 4);

  if (steps.length === 0) {
    steps.push(decision.primaryRecommendation);
  }

  return {
    summary: !shouldLeadWithFix && primaryGroupDecision ? primaryGroupDecision.label : decision.primaryRecommendation,
    steps,
    ...(leaderRole && (decision.primaryAction === 'scale_cautiously' || decision.primaryAction === 'consolidate_now' || decision.primaryAction === 'compare')
      ? {
          leadOpportunity: {
            entityName: leaderRole.campaignName,
            mode: decision.primaryAction === 'scale_cautiously' || decision.primaryAction === 'consolidate_now'
              ? 'measured_budget_test' as const
              : 'current_efficiency_winner' as const,
          },
        }
      : {}),
  };
}

function buildSummary(input: {
  hasFreshData: boolean;
  complexAccount: boolean;
  accountFix: DailyInsight | null;
  topFix: DailyInsight | null;
  obviousLoser: DailyInsight | null;
  topAbsoluteWinner: DailyInsight | null;
  topRelativeWinner: DailyInsight | null;
  secondRelativeLeader: DailyInsight | null;
  fixCount: number;
  relativeLeaderCount: number;
  lowSignalCount: number;
  lowSignalHeavy: boolean;
  recheckLabel: string | null;
  campaignConsolidation: CampaignConsolidationRecommendation | null;
  useMeasuredBudgetTestForRelativeWinner: boolean;
}) {
  if (!input.hasFreshData) {
    return 'No fresh ad activity landed in this range yet.';
  }

  if (input.accountFix) {
    return buildAccountSummary(input.accountFix, input.lowSignalHeavy);
  }

  if (input.obviousLoser && input.topAbsoluteWinner) {
    return `Pause ${input.obviousLoser.entityName} first. ${input.topAbsoluteWinner.entityName} is the clearest current winner.`;
  }

  if (input.obviousLoser && input.topRelativeWinner) {
    if (input.useMeasuredBudgetTestForRelativeWinner) {
      return `Pause ${input.obviousLoser.entityName} first. ${input.topRelativeWinner.entityName} is the clearest current winner after that.`;
    }

    return `Pause ${input.obviousLoser.entityName} first. Strongest current efficiency is ${input.topRelativeWinner.entityName}, but confirmation is still needed.`;
  }

  if (input.obviousLoser && input.recheckLabel) {
    return `Pause ${input.obviousLoser.entityName} first, then recheck ${input.recheckLabel}.`;
  }

  if (input.obviousLoser) {
    return `Pause ${input.obviousLoser.entityName} first before making bigger moves elsewhere.`;
  }

  if (input.fixCount > 0 && input.topAbsoluteWinner && input.topFix) {
    return `Start with ${input.topFix.entityName}, then use ${input.topAbsoluteWinner.entityName} for the next measured budget test.`;
  }

  if (input.fixCount > 0 && input.topRelativeWinner && input.topFix) {
    if (input.useMeasuredBudgetTestForRelativeWinner) {
      return `Start with ${input.topFix.entityName}, then use ${input.topRelativeWinner.entityName} for the next measured budget test.`;
    }

    return `Start with ${input.topFix.entityName}, then keep ${input.topRelativeWinner.entityName} as the benchmark while more signal builds.`;
  }

  if (input.fixCount > 0 && input.topFix) {
    return input.lowSignalHeavy
      ? `Start with ${input.topFix.entityName}, then keep the rest of the account measured.`
      : `Start with ${input.topFix.entityName} before making bigger moves.`;
  }

  if (input.campaignConsolidation) {
    return input.campaignConsolidation.summary;
  }

  if (input.topAbsoluteWinner) {
    return input.lowSignalHeavy
      ? `${input.topAbsoluteWinner.entityName} is the clearest current winner, but most of the account still needs more proof.`
      : `No urgent fix stands out. ${input.topAbsoluteWinner.entityName} is the clearest current winner.`;
  }

  if (input.topRelativeWinner) {
    if (input.useMeasuredBudgetTestForRelativeWinner) {
      if (input.lowSignalHeavy) {
        return `${input.topRelativeWinner.entityName} is the clearest current winner, but most of the account still needs more proof.`;
      }

      if (input.complexAccount) {
        return `${input.topRelativeWinner.entityName} is the clearest current winner, but the rest of the account is still mixed.`;
      }

      return `${input.topRelativeWinner.entityName} is the clearest current winner, but the read is still relative.`;
    }

    if (input.lowSignalHeavy || input.complexAccount) {
      return `Keep testing, but avoid scaling until a stronger pattern forms. Strongest current efficiency is ${input.topRelativeWinner.entityName}.`;
    }

    if (input.relativeLeaderCount > 1 && input.secondRelativeLeader) {
      return `Strongest current efficiency is ${input.topRelativeWinner.entityName}, with ${input.secondRelativeLeader.entityName} also worth rechecking.`;
    }

    return `Strongest current efficiency is ${input.topRelativeWinner.entityName}, but confirmation is still needed.`;
  }

  if (input.lowSignalHeavy || input.lowSignalCount > 0) {
    return 'Keep testing, but avoid scaling until a stronger pattern forms.';
  }

  return 'Nothing urgent stands out. Keep the account steady and monitor the next range.';
}

export function buildGlobalRecommendation(input: {
  hasFreshData: boolean;
  campaignInsights: DailyInsight[];
  accountInsights?: DailyInsight[];
  accountDecisionSummary?: AccountDecisionSummary;
}): GlobalRecommendation {
  if (input.accountDecisionSummary?.groupDecisions?.length) {
    return buildGlobalRecommendationFromDecision(input.accountDecisionSummary);
  }

  const selection = buildRecommendationSelection({
    campaignInsights: input.campaignInsights,
    accountInsights: input.accountInsights,
  });
  const useMeasuredBudgetTestForRelativeWinner = shouldUseMeasuredBudgetTestForRelativeWinner({
    topAbsoluteWinner: selection.topAbsoluteWinner,
    topRelativeWinner: selection.topRelativeWinner,
    secondRelativeLeader: selection.secondRelativeLeader,
  });
  const campaignConsolidation = findCampaignConsolidationRecommendation(selection.campaignInsights);
  const summary = buildSummary({
    hasFreshData: input.hasFreshData,
    complexAccount: selection.complexAccount,
    accountFix: selection.topAccountFix,
    topFix: selection.topFix,
    obviousLoser: selection.obviousLoser,
    topAbsoluteWinner: selection.topAbsoluteWinner,
    topRelativeWinner: selection.topRelativeWinner,
    secondRelativeLeader: selection.secondRelativeLeader,
    fixCount: selection.fixCount,
    relativeLeaderCount: selection.relativeLeaderCount,
    lowSignalCount: selection.lowSignalCount,
    lowSignalHeavy: selection.lowSignalHeavy,
    recheckLabel: selection.recheckLabel,
    campaignConsolidation,
    useMeasuredBudgetTestForRelativeWinner,
  });
  const steps = [
    selection.topAccountFix ? buildAccountStep(selection.topAccountFix) : null,
    buildFixStep({
      topFix: selection.topFix,
      obviousLoser: selection.obviousLoser,
      fixCount: selection.fixCount,
    }),
    campaignConsolidation?.step || null,
    buildLearningStep(selection.recheckLabel),
    campaignConsolidation ? null : buildOpportunityStep({
      topAbsoluteWinner: selection.topAbsoluteWinner,
      topRelativeWinner: selection.topRelativeWinner,
      secondRelativeLeader: selection.secondRelativeLeader,
      lowSignalHeavy: selection.lowSignalHeavy,
      complexAccount: selection.complexAccount,
      useMeasuredBudgetTestForRelativeWinner,
    }),
  ].filter((step): step is string => Boolean(step));

  if (steps.length === 0) {
    steps.push(buildCautionStep(input.hasFreshData));
  }

  const leadOpportunity = buildLeadOpportunity(selection, useMeasuredBudgetTestForRelativeWinner);

  return {
    summary,
    steps: steps.slice(0, 4),
    ...(leadOpportunity ? { leadOpportunity } : {}),
  };
}
