import { getEffectiveInsightPriorityGroup } from './classification';
import { insightsConfig } from './config';
import { buildEvidenceThresholdSentence } from './evidenceThresholdCopy';
import { buildRecommendationSelection } from './recommendationSelection';
import type {
  DailyInsight,
  InsightAttributionMode,
  InsightComparativeState,
  InsightMetricName,
  InsightOperatorAction,
  InsightProofLevel,
} from './types';

export type CampaignRole =
  | 'current_leader'
  | 'emerging_candidate'
  | 'watch'
  | 'learning'
  | 'at_risk'
  | 'historical_benchmark'
  | 'low_volume'
  | 'no_clear_role';

export type ConsolidationReadiness =
  | 'not_applicable'
  | 'too_early'
  | 'watch_candidates'
  | 'ready_to_compare'
  | 'ready_to_consolidate';

export type AccountPrimaryAction =
  | 'wait'
  | 'monitor'
  | 'continue_test'
  | 'compare'
  | 'consolidate_later'
  | 'consolidate_now'
  | 'reduce_budget'
  | 'pause'
  | 'scale_cautiously';

export interface CampaignRoleAssignment {
  campaignId: string;
  campaignName: string;
  comparableGroupKey: string;
  role: CampaignRole;
  comparativeState?: InsightComparativeState;
  roleReason: string;
  supportingSignals: string[];
  consolidationReadiness: ConsolidationReadiness;
  isCurrentLeader: boolean;
  isConsolidationTarget: boolean;
  primaryDecisionMetric?: string;
  proofLevel?: InsightProofLevel;
}

export interface AccountGroupDecision {
  id: string;
  label: string;
  comparableGroupKey: string;
  primaryDecisionMetric: string;
  attributionMode: InsightAttributionMode;
  proofLevel: InsightProofLevel;
  provisionalLeader: { campaignId: string; campaignName: string } | null;
  confirmedLeader: { campaignId: string; campaignName: string } | null;
  emergingChallenger: { campaignId: string; campaignName: string } | null;
  watchers: Array<{ campaignId: string; campaignName: string }>;
  currentAction: InsightOperatorAction[];
  actionSummary: string;
  decisionRule: string;
  sharedCaveats: string[];
}

export interface AccountDecisionSummary {
  accountNarrative: string;
  primaryRecommendation: string;
  primaryAction: AccountPrimaryAction;
  currentLeaderCampaignId: string | null;
  noClearLeaderReason: string | null;
  nextDecisionCondition: string;
  recheckInDays: number | null;
  sharedCaveats: string[];
  supportingSignals: string[];
  consolidationReadiness: ConsolidationReadiness;
  campaignRoles: CampaignRoleAssignment[];
  groupDecisions?: AccountGroupDecision[];
}

type CampaignFunnelStage = 'tof' | 'mof' | 'bof' | 'unknown';
type EfficiencyMetric = 'profile_visit' | 'follow' | 'conversion' | 'click';

interface EfficiencyProfile {
  metric: EfficiencyMetric;
  label: string;
  cost: number | null;
  volume: number;
}

interface RoleCandidate {
  insight: DailyInsight;
  groupKey: string;
  stage: CampaignFunnelStage;
  efficiency: EfficiencyProfile;
  evidenceScore: number;
  lowVolume: boolean;
  earlyOrLowSpend: boolean;
}

interface RoleGroup {
  key: string;
  stage: CampaignFunnelStage;
  candidates: RoleCandidate[];
  sortedCandidates: RoleCandidate[];
  readiness: ConsolidationReadiness;
  leader: RoleCandidate | null;
}

const trafficLikeGoals = new Set(['traffic', 'audience_growth', 'awareness', 'engagement']);
const weakAttributionValues = new Set(['partial', 'weak', 'none']);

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

function inferCampaignFunnelStage(insight: DailyInsight): CampaignFunnelStage {
  const normalizedName = ` ${normalizedWords(insight.entityName)} `;

  if (/\b(tof|prospecting|cold|broad)\b/.test(normalizedName) || /\btop (of )?funnel\b/.test(normalizedName)) {
    return 'tof';
  }

  if (/\b(mof|warm|consideration)\b/.test(normalizedName) || /\bmiddle (of )?funnel\b/.test(normalizedName)) {
    return 'mof';
  }

  if (/\b(bof|retargeting|retarget|remarketing|remarket)\b/.test(normalizedName) || /\bbottom (of )?funnel\b/.test(normalizedName)) {
    return 'bof';
  }

  return trafficLikeGoals.has(insight.context?.primaryGoal || '') ? 'tof' : 'unknown';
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

  if (primaryGoal === 'leads') return 'lead';
  if (primaryGoal === 'profit' || primaryGoal === 'purchases') return 'purchase';
  return insight.context?.conversionQualityTier || primaryGoal || efficiencyMetric;
}

function buildComparableGroupKey(insight: DailyInsight, stage: CampaignFunnelStage, efficiencyMetric: EfficiencyMetric) {
  const objectiveKey = normalizeKey(insight.context?.objective) || `goal_${insight.context?.primaryGoal || 'unknown'}`;
  const optimizationKey = normalizeKey(insight.context?.optimizationGoal) || objectiveKey;

  return [
    insight.platform || 'all',
    insight.accountId || 'all',
    objectiveKey,
    optimizationKey,
    stage,
    resolveKpiKey(insight, efficiencyMetric),
  ].join(':');
}

function hasCurrentActivity(insight: DailyInsight) {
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

function isLowVolume(insight: DailyInsight, efficiency: EfficiencyProfile) {
  const spend = metricCurrent(insight, 'spend') || 0;
  const clicks = metricCurrent(insight, 'clicks') || 0;
  const impressions = metricCurrent(insight, 'impressions') || 0;

  return insight.signalBucket === 'low_volume'
    || insight.statusLabel === 'Low volume'
    || (spend <= insightsConfig.signalModel.lowVolume.minSpend && clicks <= insightsConfig.signalModel.lowVolume.minClicks)
    || (spend > 0 && clicks === 0 && efficiency.volume === 0)
    || (spend > 0 && impressions > 0 && impressions < 500 && efficiency.volume < lowVolumeThreshold(efficiency.metric));
}

function isEarlyOrLowSpend(insight: DailyInsight, efficiency: EfficiencyProfile) {
  const spend = metricCurrent(insight, 'spend') || 0;
  const activeDays = insight.context?.activeDaysInWindow || 0;
  const earlyLifecycle = insight.context?.lifecycleStage === 'new' || insight.context?.lifecycleStage === 'learning';

  return spend < insightsConfig.campaignDecision.scaling.minSpend
    || activeDays < insightsConfig.decisionContext.evidence.minActiveDaysModerate
    || insight.decisionReadiness === 'too_early'
    || insight.evidenceStrength === 'weak'
    || insight.isProvisional
    || (efficiency.volume > 0 && efficiency.volume < lowVolumeThreshold(efficiency.metric))
    || earlyLifecycle;
}

function buildRoleCandidate(insight: DailyInsight): RoleCandidate | null {
  if (insight.entityLevel !== 'campaign' || !insight.context) {
    return null;
  }

  const stage = inferCampaignFunnelStage(insight);
  const efficiency = resolveEfficiencyProfile(insight);

  return {
    insight,
    groupKey: buildComparableGroupKey(insight, stage, efficiency.metric),
    stage,
    efficiency,
    evidenceScore: evidenceScore(insight),
    lowVolume: isLowVolume(insight, efficiency),
    earlyOrLowSpend: isEarlyOrLowSpend(insight, efficiency),
  };
}

function compareCandidates(left: RoleCandidate, right: RoleCandidate) {
  const leftCost = left.efficiency.cost;
  const rightCost = right.efficiency.cost;

  if (leftCost !== null && rightCost !== null && leftCost !== rightCost) {
    return leftCost - rightCost;
  }

  if (leftCost !== null && rightCost === null) return -1;
  if (leftCost === null && rightCost !== null) return 1;

  return right.efficiency.volume - left.efficiency.volume
    || right.evidenceScore - left.evidenceScore
    || (right.insight.priority?.score || right.insight.score || 0) - (left.insight.priority?.score || left.insight.score || 0)
    || right.insight.confidence - left.insight.confidence;
}

function groupHasEnoughVolume(candidates: RoleCandidate[]) {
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

function resolveCostMedian(candidates: RoleCandidate[]) {
  const costs = candidates
    .map((candidate) => candidate.efficiency.cost)
    .filter((cost): cost is number => cost !== null && cost > 0)
    .sort((left, right) => left - right);

  if (costs.length < 2) return null;
  return costs[Math.floor(costs.length / 2)];
}

function hasClearEfficiencyGap(topCandidate: RoleCandidate, candidates: RoleCandidate[]) {
  const topCost = topCandidate.efficiency.cost;
  const medianCost = resolveCostMedian(candidates);

  return topCost !== null && medianCost !== null && topCost <= medianCost * 0.8;
}

function hasComparableSecondLeader(topCandidate: RoleCandidate, secondCandidate: RoleCandidate | null) {
  if (!secondCandidate || secondCandidate.lowVolume || secondCandidate.evidenceScore === 0) {
    return false;
  }

  const topCost = topCandidate.efficiency.cost;
  const secondCost = secondCandidate.efficiency.cost;
  if (topCost !== null && secondCost !== null) {
    return secondCost <= topCost * 1.25;
  }

  return secondCandidate.efficiency.volume >= topCandidate.efficiency.volume * 0.8;
}

function hasEnoughProofForLeader(candidate: RoleCandidate) {
  return !candidate.lowVolume && !candidate.earlyOrLowSpend && candidate.evidenceScore >= 1;
}

function resolveLeaderCandidate(sortedCandidates: RoleCandidate[]) {
  const topCandidate = sortedCandidates[0] || null;
  const secondCandidate = sortedCandidates[1] || null;
  if (!topCandidate) {
    return null;
  }

  if (hasEnoughProofForLeader(topCandidate)) {
    const comparableSecondHasSimilarProof = secondCandidate
      && hasEnoughProofForLeader(secondCandidate)
      && hasComparableSecondLeader(topCandidate, secondCandidate);
    return comparableSecondHasSimilarProof ? null : topCandidate;
  }

  // When a cheaper challenger is still young, keep the strongest proven campaign
  // as the provisional leader instead of leaving operators with no benchmark.
  if (topCandidate.earlyOrLowSpend || topCandidate.evidenceScore === 0) {
    return sortedCandidates.find(hasEnoughProofForLeader) || null;
  }

  return null;
}

function resolveGroupReadiness(candidates: RoleCandidate[], sortedCandidates: RoleCandidate[], leader: RoleCandidate | null): ConsolidationReadiness {
  if (candidates.length < 3 || candidates[0]?.stage === 'unknown') {
    return 'not_applicable';
  }

  const activeCandidates = candidates.filter((candidate) => hasCurrentActivity(candidate.insight));
  if (activeCandidates.length < 3) {
    return 'not_applicable';
  }

  const allTooEarly = activeCandidates.every((candidate) => candidate.evidenceScore === 0 || candidate.earlyOrLowSpend || candidate.lowVolume);
  if (allTooEarly) {
    return 'too_early';
  }

  const comparableCandidates = activeCandidates.filter((candidate) => candidate.evidenceScore >= 1 && !candidate.lowVolume && !candidate.earlyOrLowSpend);
  if (comparableCandidates.length < 2 || !groupHasEnoughVolume(activeCandidates)) {
    return 'watch_candidates';
  }

  if (leader && leader.evidenceScore >= 2 && hasClearEfficiencyGap(leader, sortedCandidates)) {
    return 'ready_to_consolidate';
  }

  return 'ready_to_compare';
}

function resolveGroup(candidates: RoleCandidate[]): RoleGroup {
  const sortedCandidates = [...candidates].sort(compareCandidates);
  const leader = resolveLeaderCandidate(sortedCandidates);
  const readiness = resolveGroupReadiness(candidates, sortedCandidates, leader);

  return {
    key: candidates[0]?.groupKey || 'unknown',
    stage: candidates[0]?.stage || 'unknown',
    candidates,
    sortedCandidates,
    readiness,
    leader,
  };
}

function primaryDecisionMetricLabel(efficiency: EfficiencyProfile) {
  switch (efficiency.metric) {
    case 'profile_visit':
      return 'profile-visit cost';
    case 'follow':
      return 'cost per follow';
    case 'conversion':
      return 'CPA';
    case 'click':
    default:
      return 'CPC';
  }
}

function resolveProofLevel(candidate: RoleCandidate, group: RoleGroup): InsightProofLevel {
  if (
    group.readiness === 'ready_to_consolidate'
    && candidate.evidenceScore >= 2
    && candidate.insight.context?.evidenceQuality === 'strong'
    && (candidate.insight.context.activeDaysInWindow || 0) >= insightsConfig.decisionContext.evidence.minActiveDaysStrong
  ) {
    return 'confirmed';
  }

  if (candidate.evidenceScore >= 2 || candidate.insight.decisionReadiness === 'actionable') {
    return 'actionable';
  }

  if (candidate.evidenceScore >= 1 || candidate.insight.decisionReadiness === 'directional') {
    return 'directional';
  }

  return 'learning';
}

function resolveComparativeState(role: CampaignRole, candidate: RoleCandidate, group: RoleGroup): InsightComparativeState {
  if (role === 'current_leader') {
    return resolveProofLevel(candidate, group) === 'confirmed' ? 'confirmed_leader' : 'provisional_leader';
  }

  if (role === 'emerging_candidate') {
    return 'emerging_challenger';
  }

  if (role === 'learning' || role === 'low_volume') {
    return 'learning_low_volume';
  }

  if (role === 'at_risk') {
    return 'underperforming_candidate';
  }

  return 'comparable_watcher';
}

function roleReason(role: CampaignRole, candidate: RoleCandidate, group: RoleGroup, comparativeState: InsightComparativeState) {
  switch (role) {
    case 'current_leader':
      return comparativeState === 'confirmed_leader'
        ? `${candidate.insight.entityName} is the confirmed leader for ${candidate.efficiency.label} in this comparable group.`
        : `${candidate.insight.entityName} is the provisional leader for ${candidate.efficiency.label} in this comparable group.`;
    case 'emerging_candidate':
      return `${candidate.insight.entityName} is the emerging challenger, but spend or active days are still too light for a budget target.`;
    case 'low_volume':
      return `${candidate.insight.entityName} does not have enough volume to compare yet.`;
    case 'learning':
      return `${candidate.insight.entityName} is still learning; wait for more signal before judging it.`;
    case 'at_risk':
      return `${candidate.insight.entityName} is the clearest risk in its current state.`;
    case 'historical_benchmark':
      return `${candidate.insight.entityName} is paused or removed, so use it only as historical context.`;
    case 'watch':
      return group.readiness === 'ready_to_compare'
        ? `${candidate.insight.entityName} is a comparable watcher, not a clear winner or loser yet.`
        : `${candidate.insight.entityName} is worth watching while the group matures.`;
    default:
      return `${candidate.insight.entityName} does not have a clear role yet.`;
  }
}

function buildSupportingSignals(candidate: RoleCandidate, group: RoleGroup): string[] {
  const signals: string[] = [];
  const profileVisitCost = metricCurrent(candidate.insight, 'costPerInstagramProfileVisit');
  const profileVisits = metricCurrent(candidate.insight, 'instagramProfileVisits') || 0;
  const clicks = metricCurrent(candidate.insight, 'clicks') || 0;

  if (group.sortedCandidates[0] === candidate) {
    signals.push('Strongest traffic signal in its comparable group.');
  }

  if (group.leader === candidate && group.sortedCandidates[0] !== candidate) {
    signals.push('Strongest proven audience-efficiency signal in its comparable group.');
  }

  if (profileVisitCost !== null && profileVisits > 0) {
    signals.push(`Profile visit cost is competitive at ${profileVisitCost.toFixed(profileVisitCost < 1 ? 2 : 1)}.`);
  }

  if (!candidate.lowVolume && !candidate.earlyOrLowSpend) {
    signals.push('Enough volume to compare directionally.');
  }

  if (clicks > 0 && profileVisits > 0) {
    signals.push(`${profileVisits} profile visits from ${clicks} clicks.`);
  }

  return Array.from(new Set(signals)).slice(0, 4);
}

function resolveCandidateRole(candidate: RoleCandidate, group: RoleGroup): CampaignRole {
  if (candidate.insight.context?.deliveryStatus === 'paused' || candidate.insight.context?.deliveryStatus === 'removed') {
    return 'historical_benchmark';
  }

  if (getEffectiveInsightPriorityGroup(candidate.insight) === 'fix_now') {
    return 'at_risk';
  }

  if (candidate.lowVolume) {
    return 'low_volume';
  }

  if (group.leader?.insight.id === candidate.insight.id) {
    return 'current_leader';
  }

  if (group.sortedCandidates[0]?.insight.id === candidate.insight.id && candidate.earlyOrLowSpend) {
    return 'emerging_candidate';
  }

  if (getEffectiveInsightPriorityGroup(candidate.insight) === 'learning' || candidate.insight.type === 'early_learning') {
    return 'learning';
  }

  if (candidate.evidenceScore >= 1 || getEffectiveInsightPriorityGroup(candidate.insight) === 'watch') {
    return 'watch';
  }

  return 'no_clear_role';
}

function buildAssignments(groups: RoleGroup[]): CampaignRoleAssignment[] {
  return groups.flatMap((group) => group.candidates.map((candidate) => {
    const role = resolveCandidateRole(candidate, group);
    const isCurrentLeader = role === 'current_leader';
    const comparativeState = resolveComparativeState(role, candidate, group);

    return {
      campaignId: candidate.insight.entityId,
      campaignName: candidate.insight.entityName,
      comparableGroupKey: group.key,
      role,
      comparativeState,
      roleReason: roleReason(role, candidate, group, comparativeState),
      supportingSignals: buildSupportingSignals(candidate, group),
      consolidationReadiness: group.readiness,
      isCurrentLeader,
      isConsolidationTarget: isCurrentLeader && group.readiness === 'ready_to_consolidate',
      primaryDecisionMetric: primaryDecisionMetricLabel(candidate.efficiency),
      proofLevel: resolveProofLevel(candidate, group),
    };
  }));
}

function formatStage(stage: CampaignFunnelStage) {
  return stage === 'unknown' ? 'campaign' : stage.toUpperCase();
}

function pickPrimaryGroup(groups: RoleGroup[], preferredCampaignId: string | null): RoleGroup | null {
  if (preferredCampaignId) {
    const matchingGroup = groups.find((group) => group.candidates.some((candidate) => candidate.insight.entityId === preferredCampaignId));
    if (matchingGroup) return matchingGroup;
  }

  const readinessRank: Record<ConsolidationReadiness, number> = {
    ready_to_consolidate: 5,
    ready_to_compare: 4,
    watch_candidates: 3,
    too_early: 2,
    not_applicable: 1,
  };

  return [...groups].sort((left, right) => (
    readinessRank[right.readiness] - readinessRank[left.readiness]
    || right.candidates.length - left.candidates.length
    || (right.sortedCandidates[0]?.insight.priority?.score || right.sortedCandidates[0]?.insight.score || 0)
      - (left.sortedCandidates[0]?.insight.priority?.score || left.sortedCandidates[0]?.insight.score || 0)
  ))[0] || null;
}

function buildSharedCaveats(insights: DailyInsight[]) {
  const weakRevenueAttribution = insights.some((insight) => weakAttributionValues.has(insight.context?.attributionQuality || 'none'));
  const audienceOrTraffic = insights.some((insight) => trafficLikeGoals.has(insight.context?.primaryGoal || '') || insight.context?.funnelType === 'messy' || insight.context?.funnelType === 'creator' || insight.context?.funnelType === 'community');

  return Array.from(new Set([
    weakRevenueAttribution && audienceOrTraffic
      ? 'Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'
      : weakRevenueAttribution
        ? 'Campaign-level revenue attribution is weak.'
        : null,
    weakRevenueAttribution && audienceOrTraffic
      ? 'Enough for directional audience-efficiency comparison, not enough for revenue conclusions.'
      : weakRevenueAttribution
        ? 'Revenue impact is directional until attribution improves.'
        : null,
  ].filter((value): value is string => Boolean(value))));
}

function buildNoClearLeaderReason(primaryGroup: RoleGroup | null) {
  if (!primaryGroup) {
    return 'No comparable campaign group has enough signal yet.';
  }

  if (primaryGroup.readiness === 'too_early') {
    return `Several ${formatStage(primaryGroup.stage)} tests are comparable, but it is too early to name a current leader.`;
  }

  if (primaryGroup.readiness === 'watch_candidates') {
    const names = primaryGroup.sortedCandidates.slice(0, 2).map((candidate) => candidate.insight.entityName).join(' and ');
    return names
      ? `Watch ${names} as emerging candidates; neither is a budget target yet.`
      : 'Comparable campaigns are still watch candidates, not budget targets yet.';
  }

  if (primaryGroup.readiness === 'ready_to_compare') {
    return 'Comparable data exists, but no campaign has a sustained enough edge yet.';
  }

  return 'No clear leader yet.';
}

function buildConsolidationCondition(primaryGroup: RoleGroup | null) {
  if (!primaryGroup || primaryGroup.readiness === 'not_applicable') {
    return 'Keep monitoring until comparable campaigns have enough shared signal.';
  }

  const topCandidate = primaryGroup.sortedCandidates[0] || null;
  const leaderName = primaryGroup.leader?.insight.entityName || topCandidate?.insight.entityName || 'the strongest candidate';
  const metricLabel = primaryDecisionMetricLabel((topCandidate || primaryGroup.leader)?.efficiency || { metric: 'click', label: 'traffic efficiency', cost: null, volume: 0 });

  switch (primaryGroup.readiness) {
    case 'too_early':
      return `Several ${formatStage(primaryGroup.stage)} tests are comparable, but it is too early to consolidate.`;
    case 'watch_candidates': {
      const names = primaryGroup.sortedCandidates.slice(0, 2).map((candidate) => candidate.insight.entityName).join(' and ');
      return names ? `Watch ${names} as challengers before consolidating.` : 'Watch the leading candidates before consolidating.';
    }
    case 'ready_to_compare': {
      const challenger = topCandidate && primaryGroup.leader && topCandidate !== primaryGroup.leader ? topCandidate : null;
      return challenger
        ? `If ${challenger.insight.entityName} keeps better ${metricLabel} for 2 more complete days, compare it against ${leaderName} before moving budget.`
        : `Confirm ${leaderName} holds its ${metricLabel} edge for 2 more complete days before moving budget.`;
    }
    case 'ready_to_consolidate':
      return `Ready to consolidate: shift budget toward ${leaderName} because it has a sustained efficiency advantage.`;
    default:
      return 'Keep monitoring until comparable campaigns have enough shared signal.';
  }
}

function roleReference(role: CampaignRoleAssignment | null | undefined) {
  return role ? { campaignId: role.campaignId, campaignName: role.campaignName } : null;
}

function groupUsesAudienceEfficiency(group: RoleGroup) {
  return group.candidates.some((candidate) => (
    candidate.efficiency.metric === 'profile_visit'
    || candidate.efficiency.metric === 'follow'
    || candidate.insight.context?.primaryGoal === 'audience_growth'
    || candidate.insight.context?.funnelType === 'creator'
    || candidate.insight.context?.funnelType === 'community'
    || candidate.insight.context?.funnelType === 'messy'
  ));
}

function resolveGroupAttributionMode(group: RoleGroup): InsightAttributionMode {
  if (groupUsesAudienceEfficiency(group) && group.candidates.some((candidate) => weakAttributionValues.has(candidate.insight.context?.attributionQuality || 'none'))) {
    return 'audience_efficiency';
  }

  if (group.candidates.some((candidate) => candidate.insight.context?.attributionQuality === 'strong')) {
    return 'revenue_attributed';
  }

  if (group.candidates.some((candidate) => weakAttributionValues.has(candidate.insight.context?.attributionQuality || 'none'))) {
    return 'unattributed';
  }

  return 'mixed';
}

function resolveGroupProofLevel(group: RoleGroup): InsightProofLevel {
  if (group.readiness === 'ready_to_consolidate') return 'confirmed';
  if (group.readiness === 'ready_to_compare') return 'directional';
  if (group.readiness === 'watch_candidates') return 'directional';
  return 'learning';
}

function buildGroupLabel(group: RoleGroup, primaryDecisionMetric: string) {
  const stage = formatStage(group.stage);
  if (groupUsesAudienceEfficiency(group)) {
    return `${stage} audience-growth test`;
  }

  if (primaryDecisionMetric === 'CPC') {
    return `${stage} traffic test`;
  }

  return `${stage} comparable test`;
}

function resolveGroupActions(input: {
  group: RoleGroup;
  leaderRole: CampaignRoleAssignment | null;
  challengerRole: CampaignRoleAssignment | null;
  attributionMode: InsightAttributionMode;
}): InsightOperatorAction[] {
  if (input.attributionMode === 'audience_efficiency') {
    if (input.group.readiness === 'ready_to_consolidate') {
      return ['consolidate_to_top_2', 'test_small_budget_increase'];
    }

    if (input.leaderRole && input.challengerRole) {
      return ['hold_budget_flat', 'recheck_in_2_days', 'compare_primary_kpi', 'do_not_scale_yet', 'split_winner_vs_challenger'];
    }

    if (input.group.readiness === 'too_early') {
      return ['hold_budget_flat', 'keep_learning_until_min_days', 'do_not_scale_yet'];
    }

    return ['hold_budget_flat', 'compare_primary_kpi', 'do_not_scale_yet'];
  }

  if (input.group.readiness === 'ready_to_consolidate') {
    return ['scale_budget_cautiously', 'monitor_cpa_roas'];
  }

  return ['monitor_cpa_roas'];
}

function buildGroupActionSummary(input: {
  primaryDecisionMetric: string;
  leaderRole: CampaignRoleAssignment | null;
  challengerRole: CampaignRoleAssignment | null;
  confirmedLeader: CampaignRoleAssignment | null;
}) {
  if (input.confirmedLeader) {
    return `Consolidate gradually toward ${input.confirmedLeader.campaignName}; keep the top 2 live while weaker tests are capped.`;
  }

  if (input.leaderRole && input.challengerRole) {
    return `Hold budgets flat, keep ${input.leaderRole.campaignName} and ${input.challengerRole.campaignName} live, and compare ${input.primaryDecisionMetric} after 2 complete days.`;
  }

  if (input.leaderRole) {
    return `Hold budgets flat and treat ${input.leaderRole.campaignName} as the provisional benchmark.`;
  }

  return `Hold budgets flat and compare ${input.primaryDecisionMetric} after the next complete check.`;
}

function buildGroupDecisionRule(input: {
  primaryDecisionMetric: string;
  leaderRole: CampaignRoleAssignment | null;
  challengerRole: CampaignRoleAssignment | null;
  confirmedLeader: CampaignRoleAssignment | null;
  group: RoleGroup;
}) {
  if (input.confirmedLeader) {
    return `Shift budget gradually toward ${input.confirmedLeader.campaignName} while monitoring whether ${input.primaryDecisionMetric} stays stable.`;
  }

  if (input.leaderRole && input.challengerRole) {
    return `If ${input.challengerRole.campaignName} keeps better ${input.primaryDecisionMetric} for 2 complete days, compare it against ${input.leaderRole.campaignName} and move budget gradually.`;
  }

  if (input.group.readiness === 'too_early') {
    return `Keep learning until campaigns have at least ${insightsConfig.decisionContext.evidence.minActiveDaysModerate} active days and enough KPI volume.`;
  }

  return `Do not scale aggressively until one campaign holds a clear ${input.primaryDecisionMetric} edge with more active days.`;
}

function buildGroupDecisions(
  groups: RoleGroup[],
  campaignRoles: CampaignRoleAssignment[],
  sharedCaveats: string[],
): AccountGroupDecision[] {
  return groups
    .filter((group) => group.candidates.length >= 2 && group.stage !== 'unknown')
    .map((group) => {
      const groupRoles = campaignRoles.filter((role) => role.comparableGroupKey === group.key);
      const leaderRole = groupRoles.find((role) => role.role === 'current_leader') || null;
      const confirmedLeader = leaderRole?.comparativeState === 'confirmed_leader' ? leaderRole : null;
      const provisionalLeader = leaderRole?.comparativeState === 'provisional_leader' ? leaderRole : null;
      const challengerRole = group.sortedCandidates
        .map((candidate) => groupRoles.find((role) => role.campaignId === candidate.insight.entityId))
        .find((role) => role?.comparativeState === 'emerging_challenger') || null;
      const watchers = groupRoles
        .filter((role) => role.campaignId !== leaderRole?.campaignId && role.campaignId !== challengerRole?.campaignId)
        .filter((role) => role.comparativeState === 'comparable_watcher' || role.comparativeState === 'learning_low_volume')
        .map(roleReference)
        .filter((role): role is { campaignId: string; campaignName: string } => Boolean(role));
      const primaryDecisionMetric = primaryDecisionMetricLabel(group.sortedCandidates[0]?.efficiency || group.candidates[0].efficiency);
      const attributionMode = resolveGroupAttributionMode(group);
      const actionInput = { group, leaderRole, challengerRole, attributionMode };
      const actionSummary = buildGroupActionSummary({ primaryDecisionMetric, leaderRole, challengerRole, confirmedLeader });

      return {
        id: group.key,
        label: buildGroupLabel(group, primaryDecisionMetric),
        comparableGroupKey: group.key,
        primaryDecisionMetric,
        attributionMode,
        proofLevel: resolveGroupProofLevel(group),
        provisionalLeader: roleReference(provisionalLeader),
        confirmedLeader: roleReference(confirmedLeader),
        emergingChallenger: roleReference(challengerRole),
        watchers,
        currentAction: resolveGroupActions(actionInput),
        actionSummary,
        decisionRule: buildGroupDecisionRule({ primaryDecisionMetric, leaderRole, challengerRole, confirmedLeader, group }),
        sharedCaveats: attributionMode === 'audience_efficiency' ? sharedCaveats : [],
      };
    });
}

function buildFixDecision(input: {
  topFix: DailyInsight | null;
  obviousLoser: DailyInsight | null;
  currentLeaderRole: CampaignRoleAssignment | null;
  sharedCaveats: string[];
  campaignRoles: CampaignRoleAssignment[];
  primaryGroup: RoleGroup | null;
  groupDecisions: AccountGroupDecision[];
}): AccountDecisionSummary | null {
  const source = input.obviousLoser || input.topFix;
  if (!source) return null;

  const action = source.action.trim().toLowerCase();
  const primaryAction: AccountPrimaryAction = action.startsWith('pause')
    ? 'pause'
    : action.startsWith('reduce')
      ? 'reduce_budget'
      : 'monitor';
  const primaryRecommendation = primaryAction === 'pause'
    ? `Pause ${source.entityName} first before making bigger moves elsewhere.`
    : primaryAction === 'reduce_budget'
      ? `Reduce budget on ${source.entityName} first before making bigger moves elsewhere.`
      : `Review ${source.entityName} first before making bigger moves elsewhere.`;
  const leaderClause = input.currentLeaderRole
    ? ` ${input.currentLeaderRole.campaignName} is the ${input.currentLeaderRole.comparativeState === 'confirmed_leader' ? 'confirmed' : 'provisional'} leader, but treat it as secondary until the risk is handled.`
    : '';

  return {
    accountNarrative: `${primaryRecommendation}${leaderClause}`,
    primaryRecommendation,
    primaryAction,
    currentLeaderCampaignId: input.currentLeaderRole?.campaignId || null,
    noClearLeaderReason: input.currentLeaderRole ? null : buildNoClearLeaderReason(input.primaryGroup),
    nextDecisionCondition: source.policy?.shouldShowWaitForMoreData
      ? buildEvidenceThresholdSentence({
          context: source.context,
          metrics: source.metrics,
          suggestedEvidenceNeeded: source.policy.suggestedEvidenceNeeded,
          purpose: 'recommendation',
        })
      : 'Resolve the risk first, then compare candidates again.',
    recheckInDays: source.policy?.suggestedRecheckDays ?? null,
    sharedCaveats: input.sharedCaveats,
    supportingSignals: input.currentLeaderRole?.supportingSignals || [],
    consolidationReadiness: input.primaryGroup?.readiness || 'not_applicable',
    campaignRoles: input.campaignRoles,
    groupDecisions: input.groupDecisions,
  };
}

function buildLeaderDecision(input: {
  currentLeaderRole: CampaignRoleAssignment | null;
  emergingRole: CampaignRoleAssignment | null;
  primaryGroup: RoleGroup | null;
  sharedCaveats: string[];
  campaignRoles: CampaignRoleAssignment[];
  groupDecisions: AccountGroupDecision[];
  hasFreshData: boolean;
}): AccountDecisionSummary {
  if (!input.hasFreshData) {
    return {
      accountNarrative: 'No fresh ad activity landed in this range yet.',
      primaryRecommendation: 'Wait for fresh data before changing budgets.',
      primaryAction: 'wait',
      currentLeaderCampaignId: null,
      noClearLeaderReason: 'No fresh campaign activity is available.',
      nextDecisionCondition: 'Refresh after the next complete data sync.',
      recheckInDays: 1,
      sharedCaveats: input.sharedCaveats,
      supportingSignals: [],
      consolidationReadiness: 'not_applicable',
      campaignRoles: input.campaignRoles,
      groupDecisions: input.groupDecisions,
    };
  }

  if (input.primaryGroup?.readiness === 'ready_to_consolidate' && input.currentLeaderRole) {
    const recommendation = buildConsolidationCondition(input.primaryGroup);
    return {
      accountNarrative: `${input.currentLeaderRole.campaignName} is the confirmed leader. ${recommendation}`,
      primaryRecommendation: recommendation,
      primaryAction: 'consolidate_now',
      currentLeaderCampaignId: input.currentLeaderRole.campaignId,
      noClearLeaderReason: null,
      nextDecisionCondition: 'Recheck after the next complete range to confirm the advantage holds.',
      recheckInDays: 2,
      sharedCaveats: input.sharedCaveats,
      supportingSignals: input.currentLeaderRole.supportingSignals,
      consolidationReadiness: input.primaryGroup.readiness,
      campaignRoles: input.campaignRoles,
      groupDecisions: input.groupDecisions,
    };
  }

  if (input.currentLeaderRole) {
    const metricLabel = input.currentLeaderRole.primaryDecisionMetric || 'efficiency';
    const isAudienceRead = input.groupDecisions.some((decision) => decision.comparableGroupKey === input.currentLeaderRole?.comparableGroupKey && decision.attributionMode === 'audience_efficiency');
    const challengerClause = input.emergingRole
      ? ` ${input.emergingRole.campaignName} is the emerging challenger; confirm it after 2 more complete days if ${metricLabel} holds.`
      : '';
    const accountContext = isAudienceRead
      ? `This account is behaving like an audience-growth funnel, so decisions should be based on ${metricLabel} before ROAS. `
      : '';
    const recommendation = input.emergingRole
      ? `Hold budgets flat for now. Treat ${input.currentLeaderRole.campaignName} as the provisional leader and keep ${input.emergingRole.campaignName} live as the challenger.`
      : `Hold budgets flat. Treat ${input.currentLeaderRole.campaignName} as the provisional leader; do not scale aggressively yet.`;
    const nextDecisionCondition = input.emergingRole
      ? `If ${input.emergingRole.campaignName} still beats ${metricLabel} after 2 more complete days, compare it against ${input.currentLeaderRole.campaignName} and move budget gradually.`
      : input.primaryGroup ? buildConsolidationCondition(input.primaryGroup) : 'Confirm the provisional leader holds for the next complete range.';
    return {
      accountNarrative: `${accountContext}${input.currentLeaderRole.campaignName} is the provisional leader.${challengerClause || ` ${nextDecisionCondition}`}`,
      primaryRecommendation: recommendation,
      primaryAction: input.primaryGroup?.readiness === 'ready_to_compare' ? 'compare' : 'monitor',
      currentLeaderCampaignId: input.currentLeaderRole.campaignId,
      noClearLeaderReason: null,
      nextDecisionCondition,
      recheckInDays: 2,
      sharedCaveats: input.sharedCaveats,
      supportingSignals: input.currentLeaderRole.supportingSignals,
      consolidationReadiness: input.primaryGroup?.readiness || 'not_applicable',
      campaignRoles: input.campaignRoles,
      groupDecisions: input.groupDecisions,
    };
  }

  if (input.emergingRole) {
    const noClearLeaderReason = buildNoClearLeaderReason(input.primaryGroup);
    return {
      accountNarrative: `No clear leader yet. ${input.emergingRole.campaignName} is emerging, but it is not a budget target yet.`,
      primaryRecommendation: `Continue testing ${input.emergingRole.campaignName}; do not consolidate or scale it until volume improves.`,
      primaryAction: 'continue_test',
      currentLeaderCampaignId: null,
      noClearLeaderReason,
      nextDecisionCondition: input.primaryGroup ? buildConsolidationCondition(input.primaryGroup) : 'Recheck after more active days and traffic volume.',
      recheckInDays: 2,
      sharedCaveats: input.sharedCaveats,
      supportingSignals: input.emergingRole.supportingSignals,
      consolidationReadiness: input.primaryGroup?.readiness || 'not_applicable',
      campaignRoles: input.campaignRoles,
      groupDecisions: input.groupDecisions,
    };
  }

  const noClearLeaderReason = buildNoClearLeaderReason(input.primaryGroup);
  return {
    accountNarrative: `No clear leader yet. ${noClearLeaderReason}`,
    primaryRecommendation: input.primaryGroup?.readiness === 'ready_to_compare'
      ? buildConsolidationCondition(input.primaryGroup)
      : 'Keep testing, but avoid scaling until a stronger pattern forms.',
    primaryAction: input.primaryGroup?.readiness === 'ready_to_compare' ? 'compare' : 'monitor',
    currentLeaderCampaignId: null,
    noClearLeaderReason,
    nextDecisionCondition: input.primaryGroup ? buildConsolidationCondition(input.primaryGroup) : 'Recheck after more comparable data lands.',
    recheckInDays: 2,
    sharedCaveats: input.sharedCaveats,
    supportingSignals: [],
    consolidationReadiness: input.primaryGroup?.readiness || 'not_applicable',
    campaignRoles: input.campaignRoles,
    groupDecisions: input.groupDecisions,
  };
}

function buildGroups(campaignInsights: DailyInsight[]): RoleGroup[] {
  const candidateGroups = new Map<string, RoleCandidate[]>();

  campaignInsights
    .map(buildRoleCandidate)
    .filter((candidate): candidate is RoleCandidate => Boolean(candidate))
    .forEach((candidate) => {
      candidateGroups.set(candidate.groupKey, [...(candidateGroups.get(candidate.groupKey) || []), candidate]);
    });

  return Array.from(candidateGroups.values()).map(resolveGroup);
}

export function buildCampaignRoleModel(input: {
  hasFreshData: boolean;
  campaignInsights: DailyInsight[];
  accountInsights?: DailyInsight[];
}): AccountDecisionSummary {
  const groups = buildGroups(input.campaignInsights);
  const campaignRoles = buildAssignments(groups);
  const selection = buildRecommendationSelection({
    campaignInsights: input.campaignInsights,
    accountInsights: input.accountInsights,
  });
  const preferredCampaignId = selection.topAbsoluteWinner?.entityId
    || selection.topRelativeWinner?.entityId
    || selection.topEmergingWinner?.entityId
    || null;
  const primaryGroup = pickPrimaryGroup(groups, preferredCampaignId);
  const currentLeaderRole = campaignRoles.find((role) => role.isCurrentLeader && (!primaryGroup || role.comparableGroupKey === primaryGroup.key))
    || campaignRoles.find((role) => role.isCurrentLeader)
    || null;
  const emergingRole = campaignRoles.find((role) => role.role === 'emerging_candidate' && (!primaryGroup || role.comparableGroupKey === primaryGroup.key))
    || campaignRoles.find((role) => role.role === 'emerging_candidate')
    || null;
  const sharedCaveats = buildSharedCaveats(input.campaignInsights);
  const groupDecisions = buildGroupDecisions(groups, campaignRoles, sharedCaveats);
  const fixDecision = buildFixDecision({
    topFix: selection.topFix,
    obviousLoser: selection.obviousLoser,
    currentLeaderRole,
    sharedCaveats,
    campaignRoles,
    primaryGroup,
    groupDecisions,
  });

  return fixDecision || buildLeaderDecision({
    currentLeaderRole,
    emergingRole,
    primaryGroup,
    sharedCaveats,
    campaignRoles,
    groupDecisions,
    hasFreshData: input.hasFreshData,
  });
}

export function applyCampaignRolesToInsights(insights: DailyInsight[], accountDecisionSummary: AccountDecisionSummary): DailyInsight[] {
  const rolesByCampaignId = new Map(accountDecisionSummary.campaignRoles.map((role) => [role.campaignId, role]));

  return insights.map((insight) => {
    const campaignRole = insight.entityLevel === 'campaign' ? rolesByCampaignId.get(insight.entityId) : null;
    return campaignRole ? {
      ...insight,
      campaignRole,
      comparativeState: campaignRole.comparativeState,
      primaryDecisionMetric: campaignRole.primaryDecisionMetric,
      proofLevel: campaignRole.proofLevel,
    } : insight;
  });
}
