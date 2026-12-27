import { formatCount, formatMoney, formatNumber } from './formatters';
import { buildReportAccountSelection } from './reportAccounts';
import { formatReportDateLabel } from './reportDateRange';
import { getPlatformLabel } from './reportTable';
import type { AccountDecisionSummary, AccountGroupDecision, InsightConfidenceLevel, InsightItem, InsightsResponse } from './types';

type InsightMetricName = keyof NonNullable<InsightItem['metrics']>;

export type InsightSectionKey = 'fixNow' | 'opportunities' | 'keepWatching' | 'stillLearning';

export interface InsightConfidencePresentation {
  label: string;
  note: string | null;
}




export type AccountSynthesisGroupKey = 'groupDecision' | 'currentLeader' | 'supportingSignals' | 'watchLearning' | 'bestTrafficSignal' | 'profileVisits' | 'mostUnproven' | 'atRisk' | 'lowVolume';

export interface AccountSynthesisGroup {
  key: AccountSynthesisGroupKey;
  label: string;
  summary: string;
  insightIds: string[];
  representativeInsightId: string | null;
  campaignNames: string[];
  details: string[];
  caveats: string[];
}

export interface AccountSynthesis {
  headline: string;
  groups: AccountSynthesisGroup[];
  sharedCaveats: string[];
  collapsedInsightIds: string[];
}


const priorityGroupRank = {
  fix_now: 4,
  opportunity: 3,
  watch: 2,
  learning: 1,
};

const priorityTierLabels = {
  fix_now: 'Fix now',
  opportunity: 'Opportunity',
  watch: 'Monitor',
  learning: 'Learning',
};


const severityRank: Record<InsightItem['severity'], number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const metricLabels: Record<InsightMetricName, string> = {
  spend: 'Spend',
  impressions: 'Impressions',
  clicks: 'Clicks',
  conversions: 'Conversions',
  instagramFollows: 'Instagram follows',
  instagramProfileVisits: 'Profile visits',
  revenue: 'Revenue',
  ctr: 'CTR',
  cpc: 'CPC',
  cpm: 'CPM',
  cpa: 'CPA',
  costPerInstagramFollow: 'Cost/follow',
  costPerInstagramProfileVisit: 'Cost/profile visit',
  roas: 'ROAS',
  frequency: 'Frequency',
  conversionRate: 'Conv. rate',
};

const evidencePriorityByType: Record<InsightItem['type'], InsightMetricName[]> = {
  performance_drop: ['roas', 'revenue', 'conversions', 'ctr', 'spend'],
  early_learning: ['clicks', 'spend', 'ctr', 'instagramProfileVisits', 'conversions'],
  traffic_without_results: ['clicks', 'instagramProfileVisits', 'conversions', 'conversionRate', 'spend'],
  funnel_mismatch: ['ctr', 'clicks', 'conversionRate', 'conversions'],
  wasted_spend: ['spend', 'conversions', 'cpa', 'ctr'],
  scaling_opportunity: ['roas', 'revenue', 'conversions', 'spend'],
  cost_increase: ['cpa', 'cpc', 'cpm', 'spend'],
  engagement_drop: ['ctr', 'clicks', 'conversions', 'spend'],
  traffic_quality_issue: ['conversionRate', 'conversions', 'ctr', 'clicks'],
  positive_spike: ['revenue', 'roas', 'conversions', 'spend'],
  data_tracking_issue: ['conversions', 'revenue', 'clicks', 'spend'],
  change_improved: ['roas', 'revenue', 'conversions', 'cpa'],
  change_worsened: ['cpa', 'roas', 'conversions', 'revenue'],
  stable_performance: ['roas', 'conversions', 'spend', 'ctr'],
};

const compactEvidencePriorityByType: Record<InsightItem['type'], InsightMetricName[]> = {
  performance_drop: ['roas', 'cpa', 'conversions'],
  early_learning: ['spend', 'clicks', 'instagramProfileVisits', 'conversions'],
  traffic_without_results: ['spend', 'clicks', 'instagramProfileVisits', 'conversions'],
  funnel_mismatch: ['clicks', 'conversionRate', 'conversions'],
  wasted_spend: ['spend', 'clicks', 'conversions'],
  scaling_opportunity: ['roas', 'revenue', 'conversions'],
  cost_increase: ['cpa', 'cpm', 'spend'],
  engagement_drop: ['ctr', 'clicks', 'spend'],
  traffic_quality_issue: ['conversionRate', 'clicks', 'conversions'],
  positive_spike: ['revenue', 'roas', 'conversions'],
  data_tracking_issue: ['spend', 'clicks', 'conversions'],
  change_improved: ['roas', 'revenue', 'conversions'],
  change_worsened: ['cpa', 'roas', 'conversions'],
  stable_performance: ['roas', 'conversions', 'spend'],
};

const fallbackEvidencePriority: InsightMetricName[] = ['roas', 'revenue', 'conversions', 'instagramProfileVisits', 'cpa', 'costPerInstagramProfileVisit', 'ctr', 'clicks', 'cpc', 'spend', 'impressions'];
const compactEvidenceFallbackPriority: InsightMetricName[] = ['spend', 'revenue', 'clicks', 'conversions', 'instagramProfileVisits', 'roas', 'cpa', 'costPerInstagramProfileVisit', 'ctr', 'cpc', 'cpm', 'conversionRate', 'impressions', 'frequency'];
const audienceEfficiencyEvidencePriority: InsightMetricName[] = [
  'instagramProfileVisits',
  'costPerInstagramProfileVisit',
  'clicks',
  'ctr',
  'cpc',
  'instagramFollows',
  'costPerInstagramFollow',
  'conversions',
];
const roasDeemphasizedGoalOrFunnelValues = new Set(['audience_growth', 'traffic', 'community', 'creator', 'messy']);
const limitedAttributionValues = new Set(['partial', 'weak', 'none']);
const roasPattern = /\broas\b/i;

const repetitiveCardCopyPatterns = [
  /encouraging early signal/i,
  /needs? more data/i,
  /more data lands/i,
  /directional(?: guidance| signal| read)?/i,
  /recheck tomorrow/i,
  /still too new/i,
  /too early/i,
  /treat(?:ed)? as firm/i,
  /campaign-level revenue attribution is weak/i,
  /evaluate this account on audience efficiency first/i,
  /revenue impact is directional/i,
];

const trafficCampaignNamePattern = /(^|\b)(tof|top[-\s]?of[-\s]?funnel|prospecting|cold|broad|awareness|traffic|instagram|ig|profile)(\b|$)/i;

function isRepetitiveCardCopy(value: string | null | undefined) {
  const trimmed = value?.trim();
  return Boolean(trimmed && repetitiveCardCopyPatterns.some((pattern) => pattern.test(trimmed)));
}


function shouldDeemphasizeRoasForInsight(insight: InsightItem) {
  if (insight.attributionMode === 'audience_efficiency') {
    return true;
  }

  const context = insight.context;
  if (!context || !limitedAttributionValues.has(context.attributionQuality)) {
    return false;
  }

  const primaryDecisionMetric = insight.primaryDecisionMetric?.toLowerCase() || '';
  if (/profile|follow|audience/.test(primaryDecisionMetric)) {
    return true;
  }

  return roasDeemphasizedGoalOrFunnelValues.has(context.primaryGoal)
    || roasDeemphasizedGoalOrFunnelValues.has(context.funnelType);
}


function primaryMetricPriority(insight: InsightItem, compact = false) {
  const typePriority = compact ? compactEvidencePriorityByType[insight.type] : evidencePriorityByType[insight.type];
  const fallbackPriority = compact ? compactEvidenceFallbackPriority : fallbackEvidencePriority;
  const priority = shouldDeemphasizeRoasForInsight(insight)
    ? [
        ...audienceEfficiencyEvidencePriority,
        ...typePriority.filter((metricName) => metricName !== 'roas'),
        ...fallbackPriority.filter((metricName) => metricName !== 'roas'),
      ]
    : [...typePriority, ...fallbackPriority];

  return priority;
}

export function filterPrimaryInsightSignals(insight: InsightItem, signals: string[]) {
  if (!shouldDeemphasizeRoasForInsight(insight)) {
    return signals;
  }

  return signals.filter((signal) => !roasPattern.test(signal));
}


function metricValue(insight: InsightItem, metricName: InsightMetricName) {
  const currentValue = insight.metrics?.[metricName]?.current;
  return currentValue === null || currentValue === undefined ? null : currentValue;
}

function sumMetric(insights: InsightItem[], metricName: InsightMetricName) {
  return insights.reduce((total, insight) => total + (metricValue(insight, metricName) || 0), 0);
}

function profileVisitCost(insight: InsightItem) {
  const explicitCost = metricValue(insight, 'costPerInstagramProfileVisit');
  if (explicitCost !== null && explicitCost > 0) {
    return explicitCost;
  }

  const profileVisits = metricValue(insight, 'instagramProfileVisits') || 0;
  const spend = metricValue(insight, 'spend') || 0;
  return profileVisits > 0 && spend > 0 ? spend / profileVisits : null;
}

function insightCurrency(insights: InsightItem[]) {
  return insights.find((insight) => insight.currency)?.currency || 'EUR';
}

function uniqueStrings(values: Array<string | null | undefined>, limit = Number.POSITIVE_INFINITY) {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    const trimmed = value?.trim();
    if (!trimmed) {
      return;
    }

    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    result.push(trimmed);
  });

  return result.slice(0, limit);
}

function campaignNameList(insights: InsightItem[], limit = 4) {
  return uniqueStrings(insights.map((insight) => insight.entityName), limit);
}

function insightIdsForCampaignNames(insights: InsightItem[], names: string[]) {
  const nameSet = new Set(names.map((name) => name.trim().toLowerCase()));
  return insights
    .filter((insight) => nameSet.has((insight.entityName || '').trim().toLowerCase()))
    .map((insight) => insight.id);
}

function campaignIdsForGroupDecision(decision: AccountGroupDecision) {
  return uniqueStrings([
    decision.confirmedLeader?.campaignId,
    decision.provisionalLeader?.campaignId,
    decision.emergingChallenger?.campaignId,
    ...decision.watchers.map((watcher) => watcher.campaignId),
  ], 8);
}

function insightIdsForCampaignIds(insights: InsightItem[], campaignIds: string[]) {
  const campaignIdSet = new Set(campaignIds);
  return insights
    .filter((insight) => campaignIdSet.has(insight.entityId))
    .map((insight) => insight.id);
}

function campaignNamesForGroupDecision(decision: AccountGroupDecision) {
  return uniqueStrings([
    decision.confirmedLeader?.campaignName,
    decision.provisionalLeader?.campaignName,
    decision.emergingChallenger?.campaignName,
    ...decision.watchers.map((watcher) => watcher.campaignName),
  ], 8);
}

export function selectPrimaryGroupDecision(decision: AccountDecisionSummary | null | undefined) {
  const groupDecisions = decision?.groupDecisions || [];
  if (groupDecisions.length === 0) return null;

  const leaderRole = decision?.currentLeaderCampaignId
    ? decision.campaignRoles.find((role) => role.campaignId === decision.currentLeaderCampaignId) || null
    : null;

  return groupDecisions.find((groupDecision) => (
    leaderRole?.comparableGroupKey === groupDecision.comparableGroupKey
    || groupDecision.provisionalLeader?.campaignId === decision?.currentLeaderCampaignId
    || groupDecision.confirmedLeader?.campaignId === decision?.currentLeaderCampaignId
  )) || groupDecisions[0];
}

function formatNameList(names: string[], limit = 3) {
  const visibleNames = names.slice(0, limit);
  const extraCount = names.length - visibleNames.length;
  return extraCount > 0 ? `${visibleNames.join(', ')} + ${extraCount} more` : visibleNames.join(', ');
}

function pluralizeLabel(count: number, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function formatDays(count: number) {
  return count === 1 ? '1 day' : `${count} days`;
}

function isCampaignSynthesisCandidate(insight: InsightItem) {
  return insight.entityLevel === 'campaign' || insight.entityLevel === 'adset';
}

function isTopOfFunnelCampaign(insight: InsightItem) {
  return trafficCampaignNamePattern.test(insight.entityName || '')
    || insight.context?.primaryGoal === 'traffic'
    || insight.context?.primaryGoal === 'audience_growth'
    || insight.context?.primaryGoal === 'engagement'
    || insight.context?.primaryGoal === 'awareness';
}

function normalizeInsightMetadataKey(value: string | null | undefined) {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function consolidationKpiKey(insight: InsightItem) {
  if ((metricValue(insight, 'instagramProfileVisits') || 0) > 0 || insight.context?.conversionQualityTier === 'profile_visit') {
    return 'profile_visit';
  }

  if ((metricValue(insight, 'instagramFollows') || 0) > 0 || insight.context?.conversionQualityTier === 'audience_join') {
    return 'follow';
  }

  if ((metricValue(insight, 'conversions') || 0) > 0) {
    return 'conversion';
  }

  return 'click';
}

function consolidationScopeKey(insight: InsightItem) {
  const objectiveKey = normalizeInsightMetadataKey(insight.context?.objective) || `goal_${insight.context?.primaryGoal || 'unknown'}`;
  const optimizationKey = normalizeInsightMetadataKey(insight.context?.optimizationGoal) || objectiveKey;

  return [
    insight.platform || 'all',
    insight.accountId || 'all',
    objectiveKey,
    optimizationKey,
    consolidationKpiKey(insight),
  ].join(':');
}

function isActiveConsolidationInsight(insight: InsightItem) {
  return insight.context?.deliveryStatus !== 'paused' && insight.context?.deliveryStatus !== 'removed';
}

function findSimilarTofConsolidationInsights(trafficInsights: InsightItem[]) {
  const groups = new Map<string, InsightItem[]>();

  trafficInsights
    .filter((insight) => isTopOfFunnelCampaign(insight) && isActiveConsolidationInsight(insight))
    .forEach((insight) => {
      const key = consolidationScopeKey(insight);
      groups.set(key, [...(groups.get(key) || []), insight]);
    });

  return Array.from(groups.values())
    .filter((group) => group.length >= 3)
    .map((group) => [...group].sort(compareTrafficSignals))
    .sort((left, right) => right.length - left.length || trafficSignalScore(right[0]) - trafficSignalScore(left[0]))[0] || null;
}

function trafficSignalScore(insight: InsightItem) {
  const clicks = metricValue(insight, 'clicks') || 0;
  const profileVisits = metricValue(insight, 'instagramProfileVisits') || 0;
  const ctr = metricValue(insight, 'ctr') || 0;
  const cpc = metricValue(insight, 'cpc') || 0;
  const profileCost = profileVisitCost(insight) || 0;
  const efficiencyPenalty = Math.min(cpc || profileCost || 0, 20);

  return profileVisits * 4 + clicks + ctr * 8 - efficiencyPenalty;
}

function isTrafficSignalCandidate(insight: InsightItem) {
  if (!isCampaignSynthesisCandidate(insight)) {
    return false;
  }

  const clicks = metricValue(insight, 'clicks') || 0;
  const profileVisits = metricValue(insight, 'instagramProfileVisits') || 0;
  const ctr = metricValue(insight, 'ctr') || 0;
  const hasTraffic = clicks >= 20 || profileVisits >= 5 || ctr > 0;

  if (!hasTraffic) {
    return false;
  }

  return isTopOfFunnelCampaign(insight)
    || insight.type === 'early_learning'
    || insight.type === 'traffic_without_results'
    || insight.type === 'traffic_quality_issue'
    || insight.type === 'positive_spike'
    || insight.type === 'scaling_opportunity'
    || insight.signalBucket === 'sparse_outcomes'
    || insight.signalBucket === 'mixed_signal'
    || insight.signalBucket === 'ready';
}

function isWeakAttributionRead(insight: InsightItem) {
  return insight.context?.attributionQuality === 'weak'
    || insight.context?.attributionQuality === 'none'
    || insight.context?.attributionQuality === 'partial'
    || insight.decisionReadiness === 'too_early'
    || insight.evidenceStrength === 'weak'
    || Boolean(insight.isProvisional);
}

function hasModerateOrStrongEvidence(insight: InsightItem) {
  return insight.evidenceStrength === 'moderate'
    || insight.evidenceStrength === 'strong'
    || insight.context?.evidenceQuality === 'moderate'
    || insight.context?.evidenceQuality === 'strong'
    || insight.decisionReadiness === 'directional'
    || insight.decisionReadiness === 'actionable';
}

function compareTrafficSignals(left: InsightItem, right: InsightItem) {
  return trafficSignalScore(right) - trafficSignalScore(left)
    || getInsightPriorityScoreValue(right) - getInsightPriorityScoreValue(left)
    || right.confidence - left.confidence;
}

function compareProfileVisitEfficiency(left: InsightItem, right: InsightItem) {
  const leftCost = profileVisitCost(left);
  const rightCost = profileVisitCost(right);
  if (leftCost !== null && rightCost !== null && leftCost !== rightCost) {
    return leftCost - rightCost;
  }

  if (leftCost !== null && rightCost === null) {
    return -1;
  }

  if (leftCost === null && rightCost !== null) {
    return 1;
  }

  return (metricValue(right, 'instagramProfileVisits') || 0) - (metricValue(left, 'instagramProfileVisits') || 0);
}

function isUnprovenInsight(insight: InsightItem) {
  return isCampaignSynthesisCandidate(insight)
    && (
      insight.isProvisional
      || insight.decisionReadiness === 'too_early'
      || insight.evidenceStrength === 'weak'
      || resolveInsightPriorityGroup(insight) === 'learning'
      || insight.context?.lifecycleStage === 'new'
      || insight.context?.lifecycleStage === 'learning'
    );
}

function isLowVolumeInsight(insight: InsightItem) {
  const clicks = metricValue(insight, 'clicks') || 0;
  const impressions = metricValue(insight, 'impressions') || 0;
  const spend = metricValue(insight, 'spend') || 0;

  return isCampaignSynthesisCandidate(insight)
    && (
      insight.signalBucket === 'low_volume'
      || insight.statusLabel === 'Low volume'
      || (spend > 0 && clicks > 0 && clicks < 20)
      || (spend > 0 && impressions > 0 && impressions < 500)
    );
}

function isAtRiskInsight(insight: InsightItem) {
  return isCampaignSynthesisCandidate(insight)
    && (
      resolveInsightPriorityGroup(insight) === 'fix_now'
      || insight.type === 'wasted_spend'
      || insight.type === 'traffic_without_results'
      || insight.type === 'funnel_mismatch'
      || insight.type === 'performance_drop'
      || insight.type === 'cost_increase'
      || insight.type === 'engagement_drop'
      || insight.type === 'traffic_quality_issue'
      || insight.type === 'change_worsened'
    );
}

function buildSharedCaveats(insights: InsightItem[]) {
  const weakCount = insights.filter((insight) => insight.evidenceStrength === 'weak' || insight.decisionReadiness === 'too_early' || insight.isProvisional).length;
  const attributionLimitedCount = insights.filter((insight) => insight.context?.attributionQuality === 'weak' || insight.context?.attributionQuality === 'none' || insight.context?.attributionQuality === 'partial').length;
  const repeatedCaveats = new Map<string, { value: string; count: number }>();

  insights.forEach((insight) => {
    [
      ...(insight.trustExplanation?.caveats || []),
      ...(insight.trustExplanation?.missingEvidence || []),
    ].forEach((caveat) => {
      if (!isRepetitiveCardCopy(caveat)) {
        return;
      }

      const key = caveat.trim().toLowerCase();
      const existing = repeatedCaveats.get(key);
      repeatedCaveats.set(key, { value: caveat.trim(), count: (existing?.count || 0) + 1 });
    });
  });

  return uniqueStrings([
    attributionLimitedCount > 1 ? `Revenue attribution is limited across ${attributionLimitedCount} reads, so traffic efficiency is not the same as proven revenue.` : null,
    weakCount > 1 ? `${weakCount} insights still need more data; treat those recommendations as directional until volume improves.` : null,
    ...Array.from(repeatedCaveats.values())
      .filter((entry) => entry.count > 1)
      .map((entry) => entry.value),
  ], 3);
}

function buildCanonicalAccountSynthesis(insights: InsightItem[], decision: AccountDecisionSummary): AccountSynthesis | null {
  const campaignInsights = insights.filter(isCampaignSynthesisCandidate);
  const primaryGroupDecision = selectPrimaryGroupDecision(decision);
  const currentLeaderRole = decision.currentLeaderCampaignId
    ? decision.campaignRoles.find((role) => role.campaignId === decision.currentLeaderCampaignId) || null
    : null;
  const currentLeaderInsight = currentLeaderRole
    ? campaignInsights.find((insight) => insight.entityId === currentLeaderRole.campaignId) || null
    : null;
  const watchRoles = decision.campaignRoles.filter((role) => (
    role.role === 'emerging_candidate'
    || role.role === 'watch'
    || role.role === 'learning'
    || role.role === 'low_volume'
  ) && role.campaignId !== decision.currentLeaderCampaignId);
  const atRiskRoles = decision.campaignRoles.filter((role) => role.role === 'at_risk');
  const groupDecisionNames = primaryGroupDecision ? campaignNamesForGroupDecision(primaryGroupDecision) : [];
  const groupDecisionIds = primaryGroupDecision ? campaignIdsForGroupDecision(primaryGroupDecision) : [];
  const groupDecisionInsightIds = primaryGroupDecision
    ? uniqueStrings([
        ...insightIdsForCampaignIds(campaignInsights, groupDecisionIds),
        ...insightIdsForCampaignNames(campaignInsights, groupDecisionNames),
      ])
    : [];
  const currentLeaderSummary = currentLeaderRole
    ? currentLeaderRole.comparativeState === 'confirmed_leader'
      ? `${currentLeaderRole.campaignName} is the confirmed leader for its comparable group.`
      : `${currentLeaderRole.campaignName} is the provisional leader for its comparable group.`
    : decision.noClearLeaderReason || 'No clear leader is visible yet.';
  const groupDecisionGroup = primaryGroupDecision
    ? {
        key: 'groupDecision' as const,
        label: primaryGroupDecision.label,
        summary: `Decision: ${primaryGroupDecision.actionSummary}`,
        insightIds: groupDecisionInsightIds,
        representativeInsightId: groupDecisionInsightIds[0] || null,
        campaignNames: groupDecisionNames,
        details: uniqueStrings([
          primaryGroupDecision.confirmedLeader ? `Confirmed leader: ${primaryGroupDecision.confirmedLeader.campaignName}.` : null,
          primaryGroupDecision.provisionalLeader ? `Provisional leader: ${primaryGroupDecision.provisionalLeader.campaignName}.` : null,
          primaryGroupDecision.emergingChallenger ? `Emerging challenger: ${primaryGroupDecision.emergingChallenger.campaignName}.` : null,
          primaryGroupDecision.watchers.length ? `Watchers: ${formatNameList(primaryGroupDecision.watchers.map((watcher) => watcher.campaignName), 5)}.` : null,
          `Decision rule: ${primaryGroupDecision.decisionRule}`,
        ], 6),
        caveats: [],
      }
    : null;
  const shouldLeadWithGroup = primaryGroupDecision && decision.primaryAction !== 'pause' && decision.primaryAction !== 'reduce_budget';

  if (shouldLeadWithGroup && groupDecisionGroup) {
    return {
      headline: decision.accountNarrative,
      groups: [groupDecisionGroup],
      sharedCaveats: uniqueStrings([...decision.sharedCaveats, ...primaryGroupDecision.sharedCaveats], 4),
      collapsedInsightIds: groupDecisionInsightIds,
    };
  }

  const groups = ([
    groupDecisionGroup,
    {
      key: 'currentLeader',
      label: currentLeaderRole
        ? currentLeaderRole.comparativeState === 'confirmed_leader' ? 'Confirmed leader' : 'Provisional leader'
        : 'No clear leader',
      summary: currentLeaderSummary,
      insightIds: currentLeaderInsight ? [currentLeaderInsight.id] : [],
      representativeInsightId: currentLeaderInsight?.id || null,
      campaignNames: currentLeaderRole ? [currentLeaderRole.campaignName] : [],
      details: uniqueStrings([
        decision.primaryRecommendation,
        decision.nextDecisionCondition,
        ...(currentLeaderRole?.supportingSignals || []),
      ], 5),
      caveats: [],
    },
    decision.supportingSignals.length > 0
      ? {
          key: 'supportingSignals',
          label: 'Supporting signals',
          summary: decision.supportingSignals.slice(0, 2).join(' '),
          insightIds: currentLeaderInsight ? [currentLeaderInsight.id] : [],
          representativeInsightId: currentLeaderInsight?.id || null,
          campaignNames: currentLeaderRole ? [currentLeaderRole.campaignName] : [],
          details: decision.supportingSignals,
          caveats: [],
        }
      : null,
    watchRoles.length > 0
      ? {
          key: 'watchLearning',
          label: 'Watch / learning',
          summary: `${watchRoles.length} ${pluralizeLabel(watchRoles.length, 'campaign')} should stay in watch or learning mode before budget decisions.`,
          insightIds: insightIdsForCampaignNames(campaignInsights, watchRoles.map((role) => role.campaignName)),
          representativeInsightId: insightIdsForCampaignNames(campaignInsights, watchRoles.map((role) => role.campaignName))[0] || null,
          campaignNames: uniqueStrings(watchRoles.map((role) => role.campaignName), 8),
          details: uniqueStrings(watchRoles.map((role) => role.roleReason), 5),
          caveats: [],
        }
      : null,
    atRiskRoles.length > 0
      ? {
          key: 'atRisk',
          label: 'At risk',
          summary: `${atRiskRoles[0].campaignName} is the clearest risk right now.`,
          insightIds: insightIdsForCampaignNames(campaignInsights, atRiskRoles.map((role) => role.campaignName)),
          representativeInsightId: insightIdsForCampaignNames(campaignInsights, atRiskRoles.map((role) => role.campaignName))[0] || null,
          campaignNames: uniqueStrings(atRiskRoles.map((role) => role.campaignName), 8),
          details: uniqueStrings(atRiskRoles.map((role) => role.roleReason), 5),
          caveats: [],
        }
      : null,
  ] as Array<AccountSynthesisGroup | null>).filter((group): group is AccountSynthesisGroup => Boolean(group));
  const collapsedInsightIds = groups
    .filter((group) => group.key === 'watchLearning')
    .flatMap((group) => group.insightIds.filter((insightId) => insightId !== group.representativeInsightId));

  return {
    headline: decision.accountNarrative,
    groups,
    sharedCaveats: decision.sharedCaveats,
    collapsedInsightIds: uniqueStrings(collapsedInsightIds),
  };
}

function buildTrafficSynthesisGroup(campaignInsights: InsightItem[]): AccountSynthesisGroup | null {
  const trafficInsights = campaignInsights.filter(isTrafficSignalCandidate).sort(compareTrafficSignals);
  const topInsight = trafficInsights[0];
  if (!topInsight) {
    return null;
  }

  const names = campaignNameList(trafficInsights, 8);
  const count = trafficInsights.length;
  const totalProfileVisits = sumMetric(trafficInsights, 'instagramProfileVisits');
  const totalClicks = sumMetric(trafficInsights, 'clicks');
  const weakAttributionHeavy = trafficInsights.filter(isWeakAttributionRead).length >= Math.max(1, Math.ceil(count / 2));
  const tofCount = trafficInsights.filter(isTopOfFunnelCampaign).length;
  const similarTofInsights = findSimilarTofConsolidationInsights(trafficInsights);
  const consolidationTopInsight = similarTofInsights?.[0] || topInsight;
  const campaignLabel = tofCount >= Math.max(2, Math.ceil(count / 2)) ? 'TOF campaigns' : pluralizeLabel(count, 'campaign');
  const signalLabel = totalProfileVisits > 0 ? 'Instagram traffic' : 'traffic';
  const attributionClause = weakAttributionHeavy ? ', but revenue attribution is weak' : '';
  const hasSimilarTofTests = Boolean(similarTofInsights);
  const hasConsolidationEvidence = (similarTofInsights || []).filter(hasModerateOrStrongEvidence).length >= 2;
  const summary = hasSimilarTofTests && !hasConsolidationEvidence
    ? 'Several TOF tests are competing for similar traffic. Keep collecting data, then move budget toward the top 1-2 campaigns.'
    : hasSimilarTofTests
      ? `Consolidation candidate: ${consolidationTopInsight.entityName} has stronger ${totalProfileVisits > 0 ? 'profile-visit efficiency' : 'traffic efficiency'} than similar TOF tests.`
      : count > 1
        ? `${count} ${campaignLabel} are showing the best current ${signalLabel} signal${attributionClause}. Keep comparing before moving budget.`
        : `${topInsight.entityName} has the best current ${signalLabel} signal${attributionClause}. Keep it measured until the next check.`;

  return {
    key: 'bestTrafficSignal',
    label: 'Best current traffic signal',
    summary,
    insightIds: trafficInsights.map((insight) => insight.id),
    representativeInsightId: topInsight.id,
    campaignNames: names,
    details: uniqueStrings([
      names.length > 0 ? `Grouped campaigns: ${formatNameList(names, 5)}.` : null,
      totalProfileVisits > 0 ? `${formatCount(totalProfileVisits)} profile visits across the group.` : null,
      totalClicks > 0 ? `${formatCount(totalClicks)} clicks across the group.` : null,
      `Current traffic leader: ${topInsight.entityName}.`,
    ], 4),
    caveats: weakAttributionHeavy ? ['Traffic efficiency is directional until downstream revenue or conversion attribution strengthens.'] : [],
  };
}

function buildProfileVisitSynthesisGroup(campaignInsights: InsightItem[]): AccountSynthesisGroup | null {
  const profileVisitInsights = campaignInsights
    .filter((insight) => (metricValue(insight, 'instagramProfileVisits') || 0) > 0)
    .sort(compareProfileVisitEfficiency);
  const topInsight = profileVisitInsights[0];
  if (!topInsight) {
    return null;
  }

  const profileVisits = metricValue(topInsight, 'instagramProfileVisits') || 0;
  const cost = profileVisitCost(topInsight);
  const costLabel = cost !== null ? `${formatMoney(cost, topInsight.currency || insightCurrency(profileVisitInsights))}/profile visit` : `${formatCount(profileVisits)} profile visits`;

  return {
    key: 'profileVisits',
    label: 'Most efficient profile visit campaign',
    summary: `${topInsight.entityName}: ${costLabel}.`,
    insightIds: [topInsight.id],
    representativeInsightId: topInsight.id,
    campaignNames: [topInsight.entityName],
    details: uniqueStrings([
      `${formatCount(profileVisits)} profile visits recorded.`,
      cost !== null ? `Current cost per profile visit is ${formatMoney(cost, topInsight.currency || insightCurrency(profileVisitInsights))}.` : null,
    ], 3),
    caveats: isWeakAttributionRead(topInsight) ? ['Profile-visit efficiency is not yet proven revenue efficiency.'] : [],
  };
}

function buildUnprovenSynthesisGroup(campaignInsights: InsightItem[]): AccountSynthesisGroup | null {
  const unprovenInsights = campaignInsights
    .filter(isUnprovenInsight)
    .sort((left, right) => getInsightPriorityScoreValue(right) - getInsightPriorityScoreValue(left) || right.confidence - left.confidence);
  const topInsight = unprovenInsights[0];
  if (!topInsight) {
    return null;
  }

  const names = campaignNameList(unprovenInsights, 8);
  const count = unprovenInsights.length;
  const suggestedRecheckDays = topInsight.policy?.suggestedRecheckDays;
  const recheckLabel = suggestedRecheckDays ? ` Recheck in ${formatDays(suggestedRecheckDays)}.` : '';
  const summary = count > 1
    ? `${count} campaigns are still unproven. ${topInsight.entityName} has the clearest early read, but wait for more active days or results before moving budget.${recheckLabel}`
    : `${topInsight.entityName} is still unproven; wait for more active days or results before moving budget.${recheckLabel}`;

  return {
    key: 'mostUnproven',
    label: 'Most unproven',
    summary,
    insightIds: unprovenInsights.map((insight) => insight.id),
    representativeInsightId: topInsight.id,
    campaignNames: names,
    details: uniqueStrings([
      names.length > 1 ? `Unproven group: ${formatNameList(names, 5)}.` : null,
      topInsight.signalReason,
      topInsight.policy?.suggestedEvidenceNeeded.clicks ? `Needs about ${topInsight.policy.suggestedEvidenceNeeded.clicks} more clicks for a firmer read.` : null,
      topInsight.policy?.suggestedEvidenceNeeded.activeDays ? `Needs ${formatDays(topInsight.policy.suggestedEvidenceNeeded.activeDays)} more active data.` : null,
    ], 4),
    caveats: ['Avoid hard budget moves until these signals have more evidence.'],
  };
}

function buildAtRiskSynthesisGroup(campaignInsights: InsightItem[]): AccountSynthesisGroup | null {
  const riskInsights = campaignInsights
    .filter(isAtRiskInsight)
    .sort((left, right) => getInsightPriorityScoreValue(right) - getInsightPriorityScoreValue(left) || severityRank[right.severity] - severityRank[left.severity]);
  const topInsight = riskInsights[0];
  if (!topInsight) {
    return null;
  }

  const names = campaignNameList(riskInsights, 8);
  const count = riskInsights.length;
  const summary = count > 1
    ? `${topInsight.entityName} is the clearest risk; ${count - 1} more ${pluralizeLabel(count - 1, 'campaign')} need review after that.`
    : `${topInsight.entityName} is the clearest risk right now.`;

  return {
    key: 'atRisk',
    label: 'At risk',
    summary,
    insightIds: riskInsights.map((insight) => insight.id),
    representativeInsightId: topInsight.id,
    campaignNames: names,
    details: uniqueStrings([
      topInsight.whatHappened,
      topInsight.why,
      topInsight.action ? `Next action: ${topInsight.action}` : null,
    ], 3),
    caveats: isWeakAttributionRead(topInsight) ? ['Risk level is directional until the next complete range confirms it.'] : [],
  };
}

function buildLowVolumeSynthesisGroup(campaignInsights: InsightItem[]): AccountSynthesisGroup | null {
  const lowVolumeInsights = campaignInsights.filter(isLowVolumeInsight).sort(compareActionCenterInsights);
  const topInsight = lowVolumeInsights[0];
  if (!topInsight) {
    return null;
  }

  const names = campaignNameList(lowVolumeInsights, 8);
  const count = lowVolumeInsights.length;
  const summary = count > 1
    ? `${count} campaigns are low volume. Keep them out of budget decisions until traffic picks up.`
    : `${topInsight.entityName} is low volume. Keep it out of budget decisions until traffic picks up.`;

  return {
    key: 'lowVolume',
    label: 'Low volume',
    summary,
    insightIds: lowVolumeInsights.map((insight) => insight.id),
    representativeInsightId: topInsight.id,
    campaignNames: names,
    details: uniqueStrings([
      names.length > 1 ? `Low-volume campaigns: ${formatNameList(names, 5)}.` : null,
      topInsight.signalReason,
      `${formatCount(sumMetric(lowVolumeInsights, 'clicks'))} clicks across the low-volume group.`,
    ], 3),
    caveats: ['Low-volume reads should stay in monitor mode until activity improves.'],
  };
}

function resolveInsightPriorityGroup(insight: InsightItem): NonNullable<InsightItem['priorityGroup']> {
  if (insight.priority?.tier) {
    return insight.priority.tier;
  }

  if (insight.priorityGroup) {
    return insight.priorityGroup;
  }

  if (insight.type === 'early_learning' || insight.isProvisional) {
    return 'learning';
  }

  if (insight.type === 'scaling_opportunity') {
    return 'opportunity';
  }

  if (insight.type === 'change_worsened') {
    return 'fix_now';
  }

  if (insight.type === 'positive_spike' || insight.type === 'change_improved' || insight.type === 'stable_performance') {
    return 'watch';
  }

  return 'fix_now';
}

export function getInsightStatusLabel(insight: InsightItem) {
  switch (insight.comparativeState) {
    case 'confirmed_leader':
      return 'Confirmed leader';
    case 'provisional_leader':
      return 'Provisional leader';
    case 'emerging_challenger':
      return 'Emerging challenger';
    case 'comparable_watcher':
      return 'Watcher';
    case 'learning_low_volume':
      return 'Learning';
    case 'underperforming_candidate':
      return 'Underperforming candidate';
    default:
      break;
  }

  if (insight.statusLabel) {
    return insight.statusLabel;
  }

  switch (insight.type) {
    case 'wasted_spend':
      return 'Wasting spend';
    case 'traffic_without_results':
      return 'Spending without results';
    case 'funnel_mismatch':
      return 'Check tracking';
    case 'data_tracking_issue':
      return 'Check tracking';
    case 'scaling_opportunity':
      return 'Scale-ready';
    case 'positive_spike':
      return 'Early positive signal';
    case 'early_learning':
      return 'Still learning';
    case 'performance_drop':
      return 'Performance slipped';
    case 'cost_increase':
      return 'Costs are rising';
    case 'engagement_drop':
      return 'Creative fatigue';
    case 'traffic_quality_issue':
      return 'Traffic quality issue';
    case 'change_worsened':
    case 'change_improved':
      return 'Monitor after recent change';
    case 'stable_performance':
      return 'Stable';
    default:
      return 'Insight';
  }
}






export function getInsightReportCtaLabel(insight: InsightItem) {
  if (insight.type === 'data_tracking_issue' || insight.type === 'funnel_mismatch') {
    return 'Check tracking setup';
  }

  if (insight.type === 'wasted_spend') {
    return 'Inspect wasted spend';
  }

  if (insight.type === 'engagement_drop') {
    return 'Review CTR and frequency';
  }

  if (insight.signalBucket === 'low_volume' || insight.statusLabel === 'Low volume') {
    return 'Check volume trend';
  }

  switch (insight.context?.primaryGoal) {
    case 'profit':
    case 'purchases':
      return 'Inspect ROAS and CPA';
    case 'leads':
      return 'Compare lead cost';
    case 'traffic':
      return 'Compare traffic efficiency';
    case 'audience_growth':
    case 'engagement':
      return 'Compare profile visit cost';
    case 'awareness':
      return 'Review reach and frequency';
    default:
      return 'Inspect in reports';
  }
}

function formatInsightDate(value: string) {
  return formatReportDateLabel(value, 'Unknown date');
}

function getInsightObservedAtValue(insight: InsightItem) {
  if (!insight.observedAt) {
    return Number.NEGATIVE_INFINITY;
  }

  const timestamp = Date.parse(`${insight.observedAt}T00:00:00.000Z`);
  return Number.isNaN(timestamp) ? Number.NEGATIVE_INFINITY : timestamp;
}

function getPlatformScopeLabel(platform: InsightItem['platform']) {
  if (!platform) {
    return null;
  }

  return `${getPlatformLabel(platform)} Ads`;
}

function buildInsightCampaignFamilyKey(insight: InsightItem, value: string | null | undefined, kind: 'id' | 'name') {
  const normalizedValue = kind === 'name' ? normalizeInsightMetadataKey(value) : value?.trim();
  if (!normalizedValue) {
    return null;
  }

  return [insight.platform || 'all', insight.accountId || insight.externalAccountId || 'all', kind, normalizedValue].join(':');
}

function getInsightCampaignFamilyKeys(insight: InsightItem) {
  if (insight.entityLevel === 'campaign') {
    const idKey = buildInsightCampaignFamilyKey(insight, insight.entityId, 'id');
    return idKey ? [idKey] : uniqueStrings([
      buildInsightCampaignFamilyKey(insight, insight.entityName, 'name'),
    ]);
  }

  if (insight.entityLevel === 'adset' && insight.parentCampaignId) {
    return uniqueStrings([
      buildInsightCampaignFamilyKey(insight, insight.parentCampaignId, 'id'),
    ]);
  }

  if (insight.entityLevel === 'adset' && insight.parentCampaignName) {
    return uniqueStrings([
      buildInsightCampaignFamilyKey(insight, insight.parentCampaignName, 'name'),
    ]);
  }

  return [];
}

function isCrossLevelCampaignPair(left: InsightItem, right: InsightItem) {
  const levels = new Set([left.entityLevel, right.entityLevel]);
  if (!levels.has('campaign') || !levels.has('adset')) {
    return false;
  }

  const rightFamilyKeys = new Set(getInsightCampaignFamilyKeys(right));
  if (getInsightCampaignFamilyKeys(left).some((familyKey) => rightFamilyKeys.has(familyKey))) {
    return true;
  }

  const campaignInsight = left.entityLevel === 'campaign' ? left : right;
  const adSetInsight = campaignInsight === left ? right : left;
  return !adSetInsight.parentCampaignId
    && Boolean(adSetInsight.parentCampaignName)
    && campaignInsight.platform === adSetInsight.platform
    && (campaignInsight.accountId || campaignInsight.externalAccountId || null) === (adSetInsight.accountId || adSetInsight.externalAccountId || null)
    && normalizeInsightMetadataKey(campaignInsight.entityName) === normalizeInsightMetadataKey(adSetInsight.parentCampaignName);
}

const mirroredRollupMetrics: InsightMetricName[] = [
  'spend',
  'impressions',
  'clicks',
  'ctr',
  'cpc',
  'cpm',
  'conversions',
  'cpa',
  'conversionRate',
  'instagramProfileVisits',
  'costPerInstagramProfileVisit',
  'instagramFollows',
  'costPerInstagramFollow',
  'revenue',
  'roas',
  'frequency',
];

function insightMetricCurrent(insight: InsightItem, metricName: InsightMetricName) {
  const value = insight.metrics?.[metricName]?.current;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function insightMetricDelta(insight: InsightItem, metricName: InsightMetricName) {
  const value = insight.metrics?.[metricName]?.deltaPercentage;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nearSameMetric(left: number, right: number) {
  const difference = Math.abs(left - right);
  const tolerance = Math.max(0.01, Math.max(Math.abs(left), Math.abs(right)) * 0.01);
  return difference <= tolerance;
}

function insightMetricsMirror(left: InsightItem, right: InsightItem) {
  let mirroredMetricCount = 0;

  for (const metricName of mirroredRollupMetrics) {
    const leftCurrent = insightMetricCurrent(left, metricName);
    const rightCurrent = insightMetricCurrent(right, metricName);

    if (leftCurrent !== null && rightCurrent !== null) {
      if (!nearSameMetric(leftCurrent, rightCurrent)) {
        return false;
      }

      mirroredMetricCount += 1;
    }

    const leftDelta = insightMetricDelta(left, metricName);
    const rightDelta = insightMetricDelta(right, metricName);
    if (leftDelta !== null && rightDelta !== null && !nearSameMetric(leftDelta, rightDelta)) {
      return false;
    }
  }

  return mirroredMetricCount >= 2;
}

function isMirroredCampaignAdSetRollup(left: InsightItem, right: InsightItem) {
  return isCrossLevelCampaignPair(left, right) && insightMetricsMirror(left, right);
}

function getEntityTypeLabel(insight: InsightItem) {
  if (insight.entityLabel) {
    return insight.entityLabel;
  }

  if (insight.entityLevel === 'account') {
    return 'account';
  }

  if (insight.entityLevel === 'campaign') {
    return 'campaign';
  }

  if (insight.platform === 'google') {
    return 'ad group';
  }

  if (insight.platform === 'linkedin') {
    return 'creative';
  }

  return 'ad set';
}

function getParentCampaignScopeLabel(insight: InsightItem) {
  if (insight.entityLevel !== 'adset' || !insight.parentCampaignName?.trim()) {
    return null;
  }

  return appendEntitySuffix(insight.parentCampaignName, 'campaign');
}

function appendEntitySuffix(entityName: string, entityTypeLabel: string) {
  const normalizedEntityName = entityName.trim().toLowerCase();
  const normalizedEntityType = entityTypeLabel.trim().toLowerCase();
  if (!normalizedEntityName) {
    return entityTypeLabel;
  }

  return normalizedEntityName.includes(normalizedEntityType)
    ? entityName
    : `${entityName} ${normalizedEntityType}`;
}




function formatCurrentMetric(metricName: InsightMetricName, insight: InsightItem, currentValue: number) {
  if (
    metricName === 'spend'
    || metricName === 'revenue'
    || metricName === 'cpc'
    || metricName === 'cpm'
    || metricName === 'cpa'
    || metricName === 'costPerInstagramFollow'
    || metricName === 'costPerInstagramProfileVisit'
  ) {
    return formatMoney(currentValue, insight.currency || 'EUR');
  }

  if (metricName === 'ctr' || metricName === 'conversionRate') {
    return `${formatNumber(currentValue, 1)}%`;
  }

  if (metricName === 'roas' || metricName === 'frequency') {
    return formatNumber(currentValue, 2);
  }

  if (metricName === 'conversions') {
    return formatCount(currentValue);
  }

  if (metricName === 'clicks' || metricName === 'impressions') {
    return formatNumber(currentValue, 0);
  }

  return formatNumber(currentValue, 0);
}

function metricLabelForInsight(metricName: InsightMetricName, insight: InsightItem) {
  if (metricName === 'conversions' && shouldDeemphasizeRoasForInsight(insight)) {
    return 'Soft/diagnostic conversions';
  }

  return metricLabels[metricName];
}


function formatCompactEvidenceValue(metricName: InsightMetricName, insight: InsightItem, currentValue: number) {
  const formattedValue = formatCurrentMetric(metricName, insight, currentValue);
  const metricLabel = metricLabelForInsight(metricName, insight);

  switch (metricName) {
    case 'spend':
    case 'revenue':
    case 'clicks':
    case 'conversions':
    case 'impressions':
    case 'instagramProfileVisits':
    case 'instagramFollows':
      return `${formattedValue} ${metricLabel.toLowerCase()}`;
    case 'ctr':
    case 'cpc':
    case 'cpm':
    case 'cpa':
    case 'costPerInstagramFollow':
    case 'costPerInstagramProfileVisit':
    case 'roas':
    case 'frequency':
    case 'conversionRate':
      return `${metricLabel} ${formattedValue}`;
    default:
      return formattedValue;
  }
}


function appendInsightFocusSearchParams(searchParams: URLSearchParams, insight: InsightItem) {
  if (insight.entityLevel === 'account') {
    return;
  }

  searchParams.set('focusEntityLevel', insight.entityLevel);
  searchParams.set('focusEntityId', insight.entityId);
  searchParams.set('focusEntityName', insight.entityName);

  if (insight.entityLevel === 'adset' && insight.parentCampaignId) {
    searchParams.set('focusCampaignId', insight.parentCampaignId);

    if (insight.parentCampaignName) {
      searchParams.set('focusCampaignName', insight.parentCampaignName);
    }
  }
}


function hasExplicitPriority(insight: InsightItem) {
  return Boolean(insight.priority);
}

function getInsightPriorityScoreValue(insight: InsightItem) {
  return insight.priority?.score ?? insight.score;
}

function compareLegacyRank(left: InsightItem, right: InsightItem) {
  const priorityDifference = priorityGroupRank[resolveInsightPriorityGroup(right)] - priorityGroupRank[resolveInsightPriorityGroup(left)];
  if (priorityDifference !== 0) {
    return priorityDifference;
  }

  if (right.score !== left.score) {
    return right.score - left.score;
  }

  if (right.confidence !== left.confidence) {
    return right.confidence - left.confidence;
  }

  if (severityRank[right.severity] !== severityRank[left.severity]) {
    return severityRank[right.severity] - severityRank[left.severity];
  }

  return getInsightObservedAtValue(right) - getInsightObservedAtValue(left);
}

export function normalizeConfidenceLabel(label: string | null | undefined, fallbackLevel?: InsightConfidenceLevel) {
  if (label === 'High confidence' || fallbackLevel === 'high') return 'High recommendation confidence';
  if (label === 'Moderate confidence' || fallbackLevel === 'medium') return 'Moderate recommendation confidence';
  if (label === 'Low confidence' || label === 'Limited data' || fallbackLevel === 'low') return 'Low recommendation confidence';
  return label || null;
}

export function getInsightPriorityPresentation(insight: InsightItem) {
  const tier = resolveInsightPriorityGroup(insight);
  const confidence = getInsightConfidencePresentation(insight.confidence);
  const priorityConfidenceLabel = normalizeConfidenceLabel(insight.priority?.confidenceLabel, insight.priority?.confidenceLevel);

  return {
    score: getInsightPriorityScoreValue(insight),
    tier,
    tierLabel: insight.priority?.tierLabel || priorityTierLabels[tier],
    confidenceLabel: priorityConfidenceLabel || insight.confidenceBreakdown?.recommendation.label || confidence.label,
    summary: insight.priority?.summary || null,
    explanation: insight.priority?.explanation || null,
  };
}







export function rankInsights(insights: InsightItem[]) {
  return [...insights].sort((left, right) => {
    if (!hasExplicitPriority(left) && !hasExplicitPriority(right)) {
      return compareLegacyRank(left, right);
    }

    if (getInsightPriorityScoreValue(right) !== getInsightPriorityScoreValue(left)) {
      return getInsightPriorityScoreValue(right) - getInsightPriorityScoreValue(left);
    }

    const priorityDifference = priorityGroupRank[resolveInsightPriorityGroup(right)] - priorityGroupRank[resolveInsightPriorityGroup(left)];
    if (priorityDifference !== 0) {
      return priorityDifference;
    }

    if (severityRank[right.severity] !== severityRank[left.severity]) {
      return severityRank[right.severity] - severityRank[left.severity];
    }

    return getInsightObservedAtValue(right) - getInsightObservedAtValue(left);
  });
}

function compareActionCenterInsights(left: InsightItem, right: InsightItem) {
  if (!hasExplicitPriority(left) && !hasExplicitPriority(right)) {
    const priorityDifference = priorityGroupRank[resolveInsightPriorityGroup(right)] - priorityGroupRank[resolveInsightPriorityGroup(left)];
    if (priorityDifference !== 0) {
      return priorityDifference;
    }

    if (Boolean(left.isProvisional) !== Boolean(right.isProvisional)) {
      return Number(Boolean(left.isProvisional)) - Number(Boolean(right.isProvisional));
    }

    if (right.score !== left.score) {
      return right.score - left.score;
    }

    if (right.confidence !== left.confidence) {
      return right.confidence - left.confidence;
    }

    if (severityRank[right.severity] !== severityRank[left.severity]) {
      return severityRank[right.severity] - severityRank[left.severity];
    }

    const recencyDifference = getInsightObservedAtValue(right) - getInsightObservedAtValue(left);
    if (recencyDifference !== 0) {
      return recencyDifference;
    }

    return getInsightStatusLabel(right).localeCompare(getInsightStatusLabel(left));
  }

  if (getInsightPriorityScoreValue(right) !== getInsightPriorityScoreValue(left)) {
    return getInsightPriorityScoreValue(right) - getInsightPriorityScoreValue(left);
  }

  const priorityDifference = priorityGroupRank[resolveInsightPriorityGroup(right)] - priorityGroupRank[resolveInsightPriorityGroup(left)];
  if (priorityDifference !== 0) {
    return priorityDifference;
  }

  if (Boolean(left.isProvisional) !== Boolean(right.isProvisional)) {
    return Number(Boolean(left.isProvisional)) - Number(Boolean(right.isProvisional));
  }

  if (right.score !== left.score) {
    return right.score - left.score;
  }

  if (right.confidence !== left.confidence) {
    return right.confidence - left.confidence;
  }

  if (severityRank[right.severity] !== severityRank[left.severity]) {
    return severityRank[right.severity] - severityRank[left.severity];
  }

  const recencyDifference = getInsightObservedAtValue(right) - getInsightObservedAtValue(left);
  if (recencyDifference !== 0) {
    return recencyDifference;
  }

  return getInsightStatusLabel(right).localeCompare(getInsightStatusLabel(left));
}

export function buildActionCenterInsights(insights: InsightItem[], limit = 4) {
  const familyRepresentatives = new Map<string, InsightItem>();
  const standaloneInsights: InsightItem[] = [];

  [...insights]
    .sort(compareActionCenterInsights)
    .forEach((insight) => {
      const familyKeys = getInsightCampaignFamilyKeys(insight);
      if (familyKeys.length === 0) {
        standaloneInsights.push(insight);
        return;
      }

      const existing = familyKeys.map((familyKey) => familyRepresentatives.get(familyKey)).find(Boolean)
        || [...new Set(familyRepresentatives.values())].find((representative) => isCrossLevelCampaignPair(representative, insight));
      if (!existing) {
        familyKeys.forEach((familyKey) => familyRepresentatives.set(familyKey, insight));
        return;
      }

      const sharedFamilyKeys = uniqueStrings([
        ...getInsightCampaignFamilyKeys(existing),
        ...familyKeys,
      ]);

      const setRepresentative = (representative: InsightItem) => {
        sharedFamilyKeys.forEach((familyKey) => familyRepresentatives.set(familyKey, representative));
      };

      if (!isCrossLevelCampaignPair(existing, insight)) {
        setRepresentative(compareActionCenterInsights(existing, insight) <= 0 ? existing : insight);
        return;
      }

      const campaignInsight = existing.entityLevel === 'campaign' ? existing : insight;
      const childInsight = campaignInsight === existing ? insight : existing;
      if (isMirroredCampaignAdSetRollup(campaignInsight, childInsight)) {
        setRepresentative(campaignInsight);
        return;
      }

      const campaignTierRank = priorityGroupRank[resolveInsightPriorityGroup(campaignInsight)];
      const childTierRank = priorityGroupRank[resolveInsightPriorityGroup(childInsight)];

      if (campaignTierRank > childTierRank) {
        setRepresentative(campaignInsight);
        return;
      }

      if (childTierRank > campaignTierRank) {
        setRepresentative(childInsight);
        return;
      }

      setRepresentative(
        getInsightPriorityScoreValue(childInsight) >= getInsightPriorityScoreValue(campaignInsight) + 12
          ? childInsight
          : campaignInsight,
      );
    });

  return [...standaloneInsights, ...new Set(familyRepresentatives.values())]
    .sort(compareActionCenterInsights)
    .slice(0, limit);
}


export function buildAccountSynthesis(insights: InsightItem[], decision?: AccountDecisionSummary | null, hasServerRanking = false): AccountSynthesis | null {
  if (decision) {
    return buildCanonicalAccountSynthesis(insights, decision);
  }

  if (hasServerRanking) return null;

  const rankedInsights = rankInsights(insights);
  const campaignInsights = rankedInsights.filter(isCampaignSynthesisCandidate);
  if (campaignInsights.length === 0) {
    return null;
  }

  const groups = [
    buildTrafficSynthesisGroup(campaignInsights),
    buildProfileVisitSynthesisGroup(campaignInsights),
    buildUnprovenSynthesisGroup(campaignInsights),
    buildAtRiskSynthesisGroup(campaignInsights),
    buildLowVolumeSynthesisGroup(campaignInsights),
  ].filter((group): group is AccountSynthesisGroup => Boolean(group));

  if (groups.length === 0) {
    return null;
  }

  const trafficGroup = groups.find((group) => group.key === 'bestTrafficSignal');
  const atRiskGroup = groups.find((group) => group.key === 'atRisk');
  const unprovenGroup = groups.find((group) => group.key === 'mostUnproven');
  const leadingGroup = trafficGroup || atRiskGroup || unprovenGroup || groups[0];
  const headline = trafficGroup && atRiskGroup && !trafficGroup.insightIds.includes(atRiskGroup.representativeInsightId || '')
    ? `${trafficGroup.summary} Watch ${atRiskGroup.campaignNames[0]} as the clearest risk.`
    : leadingGroup.summary;
  const collapsedInsightIds = groups.flatMap((group) => {
    if (group.insightIds.length <= 1 || !group.representativeInsightId) {
      return [];
    }

    if (group.key !== 'bestTrafficSignal' && group.key !== 'mostUnproven' && group.key !== 'lowVolume') {
      return [];
    }

    return group.insightIds.filter((insightId) => insightId !== group.representativeInsightId);
  });

  return {
    headline,
    groups,
    sharedCaveats: buildSharedCaveats(campaignInsights),
    collapsedInsightIds: uniqueStrings(collapsedInsightIds),
  };
}


export function getInsightConfidencePresentation(confidence: number): InsightConfidencePresentation {
  if (confidence >= 0.8) {
    return { label: 'High signal confidence', note: null };
  }

  if (confidence >= 0.55) {
    return { label: 'Moderate signal confidence', note: null };
  }

  return {
    label: 'Low signal confidence',
    note: 'Use this as a directional signal until more data lands.',
  };
}

export function getInsightSectionKey(insight: InsightItem): InsightSectionKey {
  const priorityGroup = resolveInsightPriorityGroup(insight);
  if (priorityGroup === 'opportunity') {
    return 'opportunities';
  }

  if (priorityGroup === 'learning') {
    return 'stillLearning';
  }

  if (priorityGroup === 'watch') {
    return 'keepWatching';
  }

  return 'fixNow';
}


export function formatInsightScope(insight: InsightItem, options?: { showAccountContext?: boolean }) {
  const showAccountContext = Boolean(options?.showAccountContext);
  const platformLabel = getPlatformScopeLabel(insight.platform);
  const accountLabel = showAccountContext ? insight.accountName : null;

  if (insight.entityLevel === 'account') {
    return [platformLabel, insight.entityName || insight.accountName || 'Account-wide'].filter(Boolean).join(' - ');
  }

  const entityTypeLabel = getEntityTypeLabel(insight);
  const entityLabel = appendEntitySuffix(insight.entityName, entityTypeLabel);
  const parentCampaignLabel = getParentCampaignScopeLabel(insight);

  return [platformLabel, accountLabel, parentCampaignLabel, entityLabel].filter(Boolean).join(' - ');
}




export function buildInsightEvidenceSummary(insight: InsightItem) {
  if (insight.narrative?.supportingSignals.length) {
    const conciseSignals = filterPrimaryInsightSignals(insight, insight.narrative.supportingSignals)
      .filter((signal) => !isRepetitiveCardCopy(signal))
      .slice(0, 3);

    if (conciseSignals.length > 0) {
      return conciseSignals.join(', ');
    }
  }

  if (
    insight.narrative?.explanation
    && !isRepetitiveCardCopy(insight.narrative.explanation)
    && (!shouldDeemphasizeRoasForInsight(insight) || !roasPattern.test(insight.narrative.explanation))
  ) {
    return insight.narrative.explanation;
  }

  const metricPriority = primaryMetricPriority(insight, true);
  const seenMetrics = new Set<InsightMetricName>();
  const fragments: string[] = [];

  for (const metricName of metricPriority) {
    if (seenMetrics.has(metricName)) {
      continue;
    }

    seenMetrics.add(metricName);
    const currentValue = insight.metrics?.[metricName]?.current;
    if (currentValue === null || currentValue === undefined) {
      continue;
    }

    fragments.push(formatCompactEvidenceValue(metricName, insight, currentValue));
    if (fragments.length === 3) {
      break;
    }
  }

  if (fragments.length > 0) {
    return fragments.join(', ');
  }

  return [insight.whatHappened, insight.action].find((value) => value && !isRepetitiveCardCopy(value) && (!shouldDeemphasizeRoasForInsight(insight) || !roasPattern.test(value))) || getInsightStatusLabel(insight);
}

export function buildInsightCardAction(insight: InsightItem) {
  if (insight.operatorAction) {
    const metric = insight.primaryDecisionMetric || 'the primary KPI';
    switch (insight.operatorAction) {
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
        break;
    }
  }

  const action = (insight.narrative?.primaryAction || insight.action || '').trim();
  if (!action) {
    return action;
  }

  const normalizedAction = action.toLowerCase();
  const recheckDays = insight.policy?.suggestedRecheckDays || null;

  if (normalizedAction.includes('recheck tomorrow')) {
    return 'Keep running until the next check.';
  }

  if (
    insight.policy?.shouldShowWaitForMoreData
    || insight.type === 'early_learning'
    || normalizedAction.includes('needs more data')
    || normalizedAction.includes('wait for more')
  ) {
    return recheckDays ? `Wait for more signal, then recheck in ${formatDays(recheckDays)}.` : 'Wait for more signal.';
  }

  return action;
}


export function buildInsightFreshnessLabel(insights: InsightsResponse) {
  if (!insights.meta.latestDataDate) {
    return 'No recent updates yet';
  }

  const formattedLatestDate = formatInsightDate(insights.meta.latestDataDate);
  if (formattedLatestDate === 'Unknown date') {
    return 'No recent updates yet';
  }

  return `Updated through ${formattedLatestDate}`;
}

export function buildInsightCoverageLabel(insights: InsightsResponse) {
  if (insights.meta.availableDataDays <= 0) {
    return 'No selected-range data yet';
  }

  return insights.meta.availableDataDays === 1
    ? '1 day in range with data'
    : `${formatNumber(insights.meta.availableDataDays, 0)} days in range with data`;
}

export function buildInsightReportHref(insight: InsightItem, range: InsightsResponse['range']) {
  const searchParams = new URLSearchParams({
    startDate: range.start,
    endDate: range.end,
  });

  if (insight.platform) {
    searchParams.set('selectedPlatform', insight.platform);
  }

  if (insight.platform && insight.externalAccountId) {
    searchParams.set('selectedAccountId', buildReportAccountSelection(insight.platform, insight.externalAccountId));
  }

  appendInsightFocusSearchParams(searchParams, insight);

  return `/app/reports/business?${searchParams.toString()}`;
}
