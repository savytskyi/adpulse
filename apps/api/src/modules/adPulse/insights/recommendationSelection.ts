import { getEffectiveInsightPriorityGroup, insightPriorityRank, isInsightAlreadyStopped } from './classification';
import { resolvePositivePerformanceStrength } from './performanceStrength';
import type { DailyInsight } from './types';

export type RecommendationInsightLike = Pick<
DailyInsight,
| 'action'
| 'actionability'
| 'confidence'
| 'context'
| 'decisionReadiness'
| 'evidenceStrength'
| 'isProvisional'
| 'type'
> & Partial<Pick<
DailyInsight,
| 'id'
| 'entityLevel'
| 'entityLabel'
| 'entityName'
| 'metrics'
| 'platform'
| 'priority'
| 'priorityGroup'
| 'score'
>>;

export type RecommendationSelection<T extends RecommendationInsightLike> = {
  accountInsights: T[];
  campaignInsights: T[];
  complexAccount: boolean;
  fixCount: number;
  lowSignalCount: number;
  lowSignalHeavy: boolean;
  obviousLoser: T | null;
  recheckLabel: string | null;
  relativeLeaderCount: number;
  secondRelativeLeader: T | null;
  topAbsoluteWinner: T | null;
  topAccountFix: T | null;
  topEmergingWinner: T | null;
  topFix: T | null;
  topIssue: T | null;
  topOpportunity: T | null;
  topRelativeWinner: T | null;
};

function resolvePriorityGroup(insight: RecommendationInsightLike) {
  return getEffectiveInsightPriorityGroup(insight);
}

function priorityScore(insight: RecommendationInsightLike) {
  return insight.priority?.score ?? insight.score ?? 0;
}

export function compareRecommendationInsights<T extends RecommendationInsightLike>(left: T, right: T): number {
  const scoreDifference = priorityScore(right) - priorityScore(left);
  if (scoreDifference !== 0) {
    return scoreDifference;
  }

  const tierDifference = insightPriorityRank(resolvePriorityGroup(right)) - insightPriorityRank(resolvePriorityGroup(left));
  if (tierDifference !== 0) {
    return tierDifference;
  }

  if (right.confidence !== left.confidence) {
    return right.confidence - left.confidence;
  }

  return (right.score ?? 0) - (left.score ?? 0);
}

function sortInsights<T extends RecommendationInsightLike>(insights: T[]) {
  return [...insights].sort(compareRecommendationInsights);
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function isAccountLevelInsight(insight: RecommendationInsightLike) {
  return insight.entityLevel === 'account' || insight.entityLabel?.trim().toLowerCase() === 'account';
}

function isLowSignalInsight(insight: RecommendationInsightLike) {
  const group = resolvePriorityGroup(insight);
  return group === 'learning'
    || insight.decisionReadiness === 'too_early'
    || insight.evidenceStrength === 'weak'
    || insight.priority?.confidenceLevel === 'low'
    || insight.confidence < 0.55;
}

function isDecisiveFix(insight: RecommendationInsightLike) {
  return resolvePriorityGroup(insight) === 'fix_now'
    && insight.decisionReadiness === 'actionable'
    && insight.evidenceStrength === 'strong'
    && (insight.priority?.confidenceLevel !== 'low' || insight.confidence >= 0.7);
}

function isPositiveSignal(insight: RecommendationInsightLike) {
  return resolvePriorityGroup(insight) === 'opportunity' || insight.type === 'positive_spike' || insight.type === 'change_improved';
}

function isScaleReadySignal(insight: RecommendationInsightLike) {
  return !isInsightAlreadyStopped(insight)
    && isPositiveSignal(insight)
    && resolvePositivePerformanceStrength(insight) === 'absolute';
}

function isRelativeLeaderCandidate(insight: RecommendationInsightLike) {
  const group = resolvePriorityGroup(insight);
  return !isInsightAlreadyStopped(insight)
    && !isAccountLevelInsight(insight)
    && group !== 'fix_now'
    && group !== 'learning'
    && resolvePositivePerformanceStrength(insight) === 'relative';
}

function isEmergingPositiveCandidate(insight: RecommendationInsightLike) {
  return !isInsightAlreadyStopped(insight)
    && !isAccountLevelInsight(insight)
    && isPositiveSignal(insight)
    && resolvePositivePerformanceStrength(insight) === 'insufficient';
}

function isComplexAccount(campaignInsights: RecommendationInsightLike[]) {
  const platformCount = new Set(
    campaignInsights
      .map((insight) => insight.platform)
      .filter((platform): platform is NonNullable<DailyInsight['platform']> => Boolean(platform)),
  ).size;

  return campaignInsights.length >= 5 || platformCount > 1;
}

function uniqueEntityNames<T extends RecommendationInsightLike>(insights: T[], excludedIds: Set<string> = new Set()) {
  const seen = new Set<string>();

  return insights.reduce<string[]>((names, insight) => {
    if (insight.id && excludedIds.has(insight.id)) {
      return names;
    }

    const entityName = insight.entityName?.trim();
    if (!entityName) {
      return names;
    }

    const normalizedName = entityName.toLowerCase();
    if (seen.has(normalizedName)) {
      return names;
    }

    seen.add(normalizedName);
    names.push(entityName);
    return names;
  }, []);
}

function formatEntityNames(names: string[]) {
  if (names.length === 0) {
    return null;
  }

  if (names.length === 1) {
    return names[0];
  }

  return `${names[0]} and ${names[1]}`;
}

function buildRecheckTargetLabel<T extends RecommendationInsightLike>(
  insights: T[],
  complexAccount: boolean,
  excludedIds: Set<string> = new Set(),
) {
  const names = uniqueEntityNames(insights, excludedIds);
  if (names.length === 0) {
    return null;
  }

  if (!complexAccount && names.length <= 2) {
    return formatEntityNames(names);
  }

  return `${names.length} low-signal ${pluralize(names.length, 'campaign')}`;
}

function resolveObviousLoser<T extends RecommendationInsightLike>(input: {
  campaignCount: number;
  lowSignalCount: number;
  nextFix: T | null;
  topFix: T | null;
}) {
  if (!input.topFix || !isDecisiveFix(input.topFix)) {
    return null;
  }

  if (!input.nextFix) {
    return input.topFix;
  }

  if (!isDecisiveFix(input.nextFix)) {
    return input.topFix;
  }

  if (priorityScore(input.topFix) - priorityScore(input.nextFix) >= 10) {
    return input.topFix;
  }

  return input.lowSignalCount >= Math.max(input.campaignCount - 2, 2)
    ? input.topFix
    : null;
}

export function buildRecommendationSelection<T extends RecommendationInsightLike>(input: {
  accountInsights?: T[];
  campaignInsights: T[];
}): RecommendationSelection<T> {
  const campaignInsights = sortInsights(input.campaignInsights.filter((insight) => !isAccountLevelInsight(insight) && !isInsightAlreadyStopped(insight)));
  const accountInsights = sortInsights((input.accountInsights || []).filter(isAccountLevelInsight));
  const fixInsights = campaignInsights.filter((insight) => resolvePriorityGroup(insight) === 'fix_now');
  const lowSignalInsights = campaignInsights.filter(isLowSignalInsight);
  const scaleReadyInsights = campaignInsights.filter(isScaleReadySignal);
  const relativeLeaderInsights = campaignInsights.filter(isRelativeLeaderCandidate);
  const emergingPositiveInsights = campaignInsights.filter(isEmergingPositiveCandidate);
  const complexAccount = isComplexAccount(campaignInsights);
  const lowSignalHeavy = campaignInsights.length > 0 && lowSignalInsights.length >= Math.ceil(campaignInsights.length * 0.6);
  const topFix = fixInsights[0] || null;
  const obviousLoser = resolveObviousLoser({
    topFix,
    nextFix: fixInsights[1] || null,
    lowSignalCount: lowSignalInsights.length,
    campaignCount: campaignInsights.length,
  });
  const topAccountFix = accountInsights.find((insight) => resolvePriorityGroup(insight) === 'fix_now') || null;
  const topAbsoluteWinner = scaleReadyInsights[0] || null;
  const topRelativeWinner = relativeLeaderInsights[0] || null;
  const topEmergingWinner = emergingPositiveInsights[0] || null;
  const secondRelativeLeader = relativeLeaderInsights[1] || null;
  const topOpportunity = topAbsoluteWinner || topRelativeWinner || topEmergingWinner || null;
  const excludedLowSignalIds = new Set<string>([
    obviousLoser?.id,
    topOpportunity?.id,
  ].filter((id): id is string => Boolean(id)));
  const recheckLabel = buildRecheckTargetLabel(lowSignalInsights, complexAccount, excludedLowSignalIds);

  return {
    accountInsights,
    campaignInsights,
    complexAccount,
    fixCount: fixInsights.length,
    lowSignalCount: lowSignalInsights.length,
    lowSignalHeavy,
    obviousLoser,
    recheckLabel,
    relativeLeaderCount: relativeLeaderInsights.length,
    secondRelativeLeader,
    topAbsoluteWinner,
    topAccountFix,
    topEmergingWinner,
    topFix,
    topIssue: topAccountFix || obviousLoser || topFix || null,
    topOpportunity,
    topRelativeWinner,
  };
}
