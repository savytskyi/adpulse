import { platformAccountIdsMatch } from '../../adMetrics/accountIds';
import {
  changeMarkerTypeLabels,
  getChangeMarkerMetricPriority,
  globalChangeMarkerAccountId,
  type ChangeEvaluationReadiness,
  type ChangeExperimentState,
  type ChangeMarkerEvaluation,
  type ChangeMarkerEvaluationStatus,
  type ChangeMarkerCategorySlug,
  type ChangeMarkerMetricKey,
  type ChangeMarkerTypeSlug,
} from './changeMarkerTypes';
import type { AdPlatformSlug, DateRange, ReportSummary } from '../../types';

export type ChangeInfluenceLevel =
  | 'strong_possible_influence'
  | 'possible_influence'
  | 'weak_possible_influence'
  | 'unlikely_related'
  | 'unknown';

export type ChangeInfluenceRelationship =
  | 'supports_current_signal'
  | 'may_explain_drop'
  | 'may_explain_improvement'
  | 'experiment_failed'
  | 'experiment_still_running'
  | 'not_relevant';

export type ChangeScopeMatch = 'exact' | 'parent' | 'sibling' | 'account' | 'global' | 'none';
export type ChangeTimeProximity = 'very_close' | 'close' | 'stale' | 'too_old';
export type ChangeCurrentSignal = 'positive' | 'negative' | 'neutral' | 'learning' | 'unknown';

export type { ChangeEvaluationReadiness, ChangeExperimentState };

export type ChangeInfluence = {
  markerId: string;
  relevanceScore: number;
  influence: ChangeInfluenceLevel;
  relationship: ChangeInfluenceRelationship;
  scopeMatch: ChangeScopeMatch;
  timeProximity: ChangeTimeProximity;
  confidenceAdjustment: number;
  explanation: string;
  caveats: string[];
};

export type InsightRelatedChange = {
  markerId: string;
  type: ChangeMarkerTypeSlug;
  date: string;
  status: ChangeMarkerEvaluationStatus;
  experimentState: ChangeExperimentState;
  influence: ChangeInfluenceLevel;
  relationship: ChangeInfluenceRelationship;
  relevanceScore: number;
  summary: string;
  caveats: string[];
};

export type EvaluatedChangeMarkerForInfluence = {
  id: string;
  accountId: string | null;
  platform: AdPlatformSlug | null;
  campaignId: string | null;
  subcampaignId: string | null;
  date: Date | string;
  type: ChangeMarkerTypeSlug;
  category?: ChangeMarkerCategorySlug | null;
  note?: string | null;
  evaluation: ChangeMarkerEvaluation | null;
};

export type ChangeInfluenceContext = {
  platform?: AdPlatformSlug | null;
  accountId?: string | null;
  externalAccountId?: string | null;
  campaignId?: string | null;
  subcampaignId?: string | null;
  entityLevel?: 'account' | 'campaign' | 'adset' | null;
  entityId?: string | null;
  dateRange: DateRange;
  currentSignal?: ChangeCurrentSignal;
  primaryMetricKeys?: ChangeMarkerMetricKey[];
  attributionQuality?: string | null;
  primaryGoal?: string | null;
  relevanceWindowDays?: number;
  staleAfterDays?: number;
};

type MetricFamily = 'traffic' | 'audience' | 'conversion' | 'revenue' | 'spend' | 'efficiency' | 'unknown';

const defaultRelevanceWindowDays = 45;
const defaultStaleAfterDays = 21;

const budgetIncreaseTypes = new Set<ChangeMarkerTypeSlug>(['increased_budget', 'resumed_campaign']);
const budgetDecreaseTypes = new Set<ChangeMarkerTypeSlug>(['decreased_budget', 'paused_campaign']);
const weakAttributionValues = new Set(['weak', 'none', 'partial']);

function round(value: number, precision = 2): number {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function toDateString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  return value.slice(0, 10);
}

function daysBetween(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
  const end = new Date(`${endDate}T00:00:00.000Z`).getTime();
  return Math.round((end - start) / 86400000);
}

function formatChangeDate(value: Date | string) {
  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${toDateString(value)}T00:00:00.000Z`));
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function changeNoun(type: ChangeMarkerTypeSlug) {
  switch (type) {
    case 'updated_creative':
      return 'creative update';
    case 'changed_landing_page':
      return 'landing page change';
    case 'changed_targeting':
      return 'targeting change';
    case 'increased_budget':
      return 'budget increase';
    case 'decreased_budget':
      return 'budget decrease';
    case 'paused_campaign':
      return 'pause';
    case 'resumed_campaign':
      return 'resume';
    case 'changed_bidding':
      return 'bidding change';
    case 'changed_offer':
      return 'offer change';
    default:
      return changeMarkerTypeLabels[type].toLowerCase();
  }
}

function metricFamily(metricKey: ChangeMarkerMetricKey): MetricFamily {
  if (metricKey === 'clicks' || metricKey === 'ctr' || metricKey === 'cpc') {
    return 'traffic';
  }

  if (
    metricKey === 'instagramFollows'
    || metricKey === 'costPerInstagramFollow'
    || metricKey === 'instagramProfileVisits'
    || metricKey === 'costPerInstagramProfileVisit'
    || metricKey === 'newAudience'
    || metricKey === 'costPerNewAudience'
    || metricKey === 'audienceLoss'
    || metricKey === 'audienceLeakRate'
    || metricKey === 'audiencePaybackRatio'
  ) {
    return 'audience';
  }

  if (metricKey === 'conversions' || metricKey === 'conversionRate') {
    return 'conversion';
  }

  if (metricKey === 'revenue' || metricKey === 'roas') {
    return 'revenue';
  }

  if (metricKey === 'spend') {
    return 'spend';
  }

  if (metricKey === 'cpa') {
    return 'efficiency';
  }

  return 'unknown';
}

function hasSharedFamily(left: Set<MetricFamily>, right: Set<MetricFamily>) {
  return Array.from(left).some((family) => family !== 'unknown' && right.has(family));
}

function kpiFamilyScore(type: ChangeMarkerTypeSlug, category: ChangeMarkerCategorySlug | null | undefined, currentMetricKeys: ChangeMarkerMetricKey[] | undefined) {
  if (!currentMetricKeys || currentMetricKeys.length === 0) {
    return 4;
  }

  const currentFamilies = new Set(currentMetricKeys.map(metricFamily));
  const priority = getChangeMarkerMetricPriority(type, category);
  const primaryFamilies = new Set(priority.primary.map(metricFamily));
  const secondaryFamilies = new Set(priority.secondary.map(metricFamily));

  if (hasSharedFamily(primaryFamilies, currentFamilies)) {
    return 15;
  }

  if (hasSharedFamily(secondaryFamilies, currentFamilies)) {
    return 8;
  }

  return 0;
}

function isGlobalMarker(marker: Pick<EvaluatedChangeMarkerForInfluence, 'accountId' | 'platform' | 'campaignId' | 'subcampaignId'>) {
  return marker.accountId === globalChangeMarkerAccountId
    || (!marker.accountId && !marker.platform && !marker.campaignId && !marker.subcampaignId);
}

function accountMatches(marker: EvaluatedChangeMarkerForInfluence, context: ChangeInfluenceContext) {
  if (!marker.platform) {
    return !context.platform;
  }

  if (context.platform && marker.platform !== context.platform) {
    return false;
  }

  const contextAccountId = context.externalAccountId || context.accountId;
  if (!marker.accountId || !contextAccountId) {
    return false;
  }

  return platformAccountIdsMatch(marker.platform, marker.accountId, contextAccountId);
}

export function resolveChangeScopeMatch(marker: EvaluatedChangeMarkerForInfluence, context: ChangeInfluenceContext): ChangeScopeMatch {
  if (isGlobalMarker(marker)) {
    return 'global';
  }

  if (!accountMatches(marker, context)) {
    return 'none';
  }

  const contextCampaignId = context.campaignId || (context.entityLevel === 'campaign' ? context.entityId : null);
  const contextSubcampaignId = context.subcampaignId || (context.entityLevel === 'adset' ? context.entityId : null);

  if (marker.subcampaignId) {
    if (contextSubcampaignId === marker.subcampaignId) {
      return 'exact';
    }

    if (contextCampaignId === marker.campaignId) {
      return contextSubcampaignId ? 'sibling' : 'parent';
    }

    return contextCampaignId ? 'sibling' : 'account';
  }

  if (marker.campaignId) {
    if (contextCampaignId === marker.campaignId) {
      return contextSubcampaignId ? 'parent' : 'exact';
    }

    return contextCampaignId ? 'sibling' : 'account';
  }

  return 'account';
}

export function resolveChangeTimeProximity(markerDate: Date | string, rangeEnd: string, options: { staleAfterDays?: number; relevanceWindowDays?: number } = {}): ChangeTimeProximity {
  const ageDays = Math.max(0, daysBetween(toDateString(markerDate), rangeEnd));
  const staleAfterDays = options.staleAfterDays ?? defaultStaleAfterDays;
  const relevanceWindowDays = options.relevanceWindowDays ?? defaultRelevanceWindowDays;

  if (ageDays <= 3) {
    return 'very_close';
  }

  if (ageDays <= 14) {
    return 'close';
  }

  if (ageDays <= Math.max(staleAfterDays, relevanceWindowDays)) {
    return 'stale';
  }

  return 'too_old';
}

function metricTotal(evaluation: ChangeMarkerEvaluation, key: keyof ReportSummary) {
  const beforeDays = evaluation.beforeDays || evaluation.windowDays || 0;
  const afterDays = evaluation.afterDays || evaluation.windowDays || 0;
  const beforeValue = evaluation.beforeMetrics?.[key];
  const afterValue = evaluation.afterMetrics?.[key];

  return (typeof beforeValue === 'number' ? beforeValue * beforeDays : 0)
    + (typeof afterValue === 'number' ? afterValue * afterDays : 0);
}

function hasEnoughEvaluationVolume(evaluation: ChangeMarkerEvaluation) {
  return metricTotal(evaluation, 'clicks') >= 60
    || metricTotal(evaluation, 'spend') >= 60
    || metricTotal(evaluation, 'conversions') >= 2
    || metricTotal(evaluation, 'revenue') >= 80
    || metricTotal(evaluation, 'instagramProfileVisits') >= 40
    || metricTotal(evaluation, 'instagramFollows') >= 3
    || metricTotal(evaluation, 'newAudience') >= 3;
}

export function deriveChangeExperimentState(evaluation: Pick<ChangeMarkerEvaluation, 'status' | 'confidence' | 'beforeMetrics' | 'afterMetrics' | 'windowDays' | 'beforeDays' | 'afterDays'>): ChangeExperimentState {
  switch (evaluation.status) {
    case 'too_early':
      return 'active_waiting_for_data';
    case 'improved':
      return evaluation.confidence >= 0.68 && hasEnoughEvaluationVolume(evaluation as ChangeMarkerEvaluation)
        ? 'likely_helped'
        : 'promising';
    case 'worsened':
      return 'likely_hurt';
    case 'neutral':
      return evaluation.beforeMetrics && evaluation.afterMetrics && evaluation.windowDays
        ? 'failed_to_move_metric'
        : 'inconclusive';
    case 'inconclusive':
      return 'inconclusive';
    case 'insufficient_data':
    default:
      return 'not_enough_data';
  }
}

function postChangeActiveDays(evaluation: ChangeMarkerEvaluation, markerPlatform?: AdPlatformSlug | null) {
  const coverage = evaluation.platformCoverage || [];
  const scopedCoverage = markerPlatform
    ? coverage.find((item) => item.platform === markerPlatform && item.isMarkerScope)
    : null;

  if (scopedCoverage) {
    return scopedCoverage.activityDaysAfterChange;
  }

  return coverage.reduce((maxDays, item) => Math.max(maxDays, item.activityDaysAfterChange), 0);
}

function getChangeEvaluationReadinessNeeds(type: ChangeMarkerTypeSlug | null | undefined, goal?: 'standard' | 'audience_growth') {
  if (goal === 'audience_growth') {
    return { activeDays: 2, profileVisits: 20, audienceEvents: 2 } satisfies ChangeEvaluationReadiness['needed'];
  }

  switch (type) {
    case 'updated_creative':
    case 'changed_targeting':
    case 'changed_bidding':
      return { activeDays: 2, clicks: 30, profileVisits: 20 } satisfies ChangeEvaluationReadiness['needed'];
    case 'changed_landing_page':
    case 'changed_offer':
      return { activeDays: 3, clicks: 50, conversions: 2 } satisfies ChangeEvaluationReadiness['needed'];
    case 'increased_budget':
    case 'decreased_budget':
    case 'paused_campaign':
    case 'resumed_campaign':
      return { activeDays: 3, clicks: 40, conversions: 1, spendMinor: 3000 } satisfies ChangeEvaluationReadiness['needed'];
    default:
      return { activeDays: 3, clicks: 40, conversions: 1 } satisfies ChangeEvaluationReadiness['needed'];
  }
}

export function resolveChangeEvaluationReadiness(input: {
  marker?: { platform?: AdPlatformSlug | null; type?: ChangeMarkerTypeSlug | null } | null;
  evaluation: ChangeMarkerEvaluation;
  elapsedPostChangeDays?: number;
  postChangeActiveDays?: number;
  goal?: 'standard' | 'audience_growth';
  attributionQuality?: string | null;
}): ChangeEvaluationReadiness {
  const neededDefaults = getChangeEvaluationReadinessNeeds(input.marker?.type, input.goal);
  const activeDays = input.postChangeActiveDays ?? postChangeActiveDays(input.evaluation, input.marker?.platform || null);

  if (input.evaluation.status === 'too_early') {
    const requiredActiveDays = neededDefaults.activeDays || 3;
    const observedDays = input.elapsedPostChangeDays ?? activeDays;
    const neededActiveDays = Math.max(1, requiredActiveDays - observedDays);
    const dayTypeLabel = input.elapsedPostChangeDays === undefined ? 'active' : 'full reporting';
    return {
      readiness: observedDays > 0 ? 'needs_more_active_days' : 'too_early',
      estimatedReadyInDays: neededActiveDays,
      needed: { ...neededDefaults, activeDays: neededActiveDays },
      explanation: `Needs ${neededActiveDays} more ${dayTypeLabel} ${pluralize(neededActiveDays, 'day')} before this change can be judged.`,
    };
  }

  if (input.evaluation.status === 'insufficient_data') {
    const hasWindowMetrics = Boolean(input.evaluation.beforeMetrics || input.evaluation.afterMetrics);
    return hasWindowMetrics
      ? {
          readiness: 'needs_more_volume',
          estimatedReadyInDays: null,
          needed: neededDefaults,
          explanation: 'Needs more post-change volume before evaluation is reliable.',
        }
      : {
          readiness: 'window_too_sparse',
          estimatedReadyInDays: null,
          needed: neededDefaults,
          explanation: 'Consistent daily reporting is still too sparse around this change to compare both sides cleanly.',
        };
  }

  if (input.goal === 'audience_growth' && weakAttributionValues.has(input.attributionQuality || '')) {
    return {
      readiness: 'ready',
      estimatedReadyInDays: null,
      needed: {},
      explanation: 'Ready for audience-efficiency read; not ready for revenue impact.',
    };
  }

  return {
    readiness: 'ready',
    estimatedReadyInDays: null,
    needed: {},
    explanation: 'Ready for a cautious before-and-after read.',
  };
}

function baselineSuggestsBroaderMovement(summary: string | null | undefined) {
  return Boolean(summary && /(also saw|same way|broader scope movement|broader account movement|moved the same way)/i.test(summary));
}

function baselineSuggestsSpecificMovement(summary: string | null | undefined) {
  return Boolean(summary && /(stayed flatter|stand out more|more specific|moved the other way)/i.test(summary));
}

function resolveInfluenceLevel(score: number, marker: EvaluatedChangeMarkerForInfluence, scopeMatch: ChangeScopeMatch, timeProximity: ChangeTimeProximity): ChangeInfluenceLevel {
  if (!marker.evaluation) {
    return 'unknown';
  }

  if (timeProximity === 'too_old' || scopeMatch === 'none') {
    return 'unlikely_related';
  }

  if (marker.evaluation.status === 'insufficient_data' && score < 35) {
    return 'unknown';
  }

  if (score >= 75) {
    return 'strong_possible_influence';
  }

  if (score >= 55) {
    return 'possible_influence';
  }

  if (score >= 35) {
    return 'weak_possible_influence';
  }

  return 'unlikely_related';
}

function resolveRelationship(input: {
  evaluation: ChangeMarkerEvaluation | null;
  experimentState: ChangeExperimentState;
  currentSignal: ChangeCurrentSignal;
  scopeMatch: ChangeScopeMatch;
  timeProximity: ChangeTimeProximity;
  score: number;
}): ChangeInfluenceRelationship {
  if (!input.evaluation || input.scopeMatch === 'none' || input.timeProximity === 'too_old' || input.score < 30) {
    return 'not_relevant';
  }

  if (input.evaluation.status === 'too_early') {
    return 'experiment_still_running';
  }

  if (input.experimentState === 'failed_to_move_metric') {
    return 'experiment_failed';
  }

  if (input.evaluation.status === 'worsened') {
    return input.currentSignal === 'negative' ? 'supports_current_signal' : 'may_explain_drop';
  }

  if (input.evaluation.status === 'improved') {
    return input.currentSignal === 'positive' ? 'supports_current_signal' : 'may_explain_improvement';
  }

  return 'not_relevant';
}

function hasAudienceEfficiencyContext(context: ChangeInfluenceContext) {
  return context.primaryGoal === 'audience_growth'
    || (context.primaryMetricKeys || []).some((metricKey) => metricFamily(metricKey) === 'audience');
}

function buildInfluenceExplanation(input: {
  marker: EvaluatedChangeMarkerForInfluence;
  evaluation: ChangeMarkerEvaluation | null;
  readiness: ChangeEvaluationReadiness | null;
  context: ChangeInfluenceContext;
  broaderMovement: boolean;
}) {
  const noun = changeNoun(input.marker.type);
  const dateLabel = formatChangeDate(input.marker.date);
  const status = input.evaluation?.status;

  if (!input.evaluation) {
    return 'This change has not been evaluated yet.';
  }

  if (status === 'too_early') {
    return input.readiness?.explanation || 'Too early to judge this change; keep watching for more active days.';
  }

  if (status === 'insufficient_data') {
    return input.readiness?.explanation || 'Needs more post-change volume before evaluation is reliable.';
  }

  if (status === 'neutral') {
    if (budgetIncreaseTypes.has(input.marker.type)) {
      return 'Budget increase added spend without clear efficiency improvement.';
    }

    if (budgetDecreaseTypes.has(input.marker.type)) {
      return 'Budget decrease did not materially improve efficiency yet.';
    }

    return 'This change did not materially move the target metric.';
  }

  if (status === 'inconclusive') {
    return `The ${noun} on ${dateLabel} has not produced a clean read yet.`;
  }

  if (status === 'improved') {
    if (hasAudienceEfficiencyContext(input.context) && weakAttributionValues.has(input.context.attributionQuality || '')) {
      return `The ${noun} on ${dateLabel} may relate to stronger audience efficiency, but revenue impact is still unproven.`;
    }

    if (input.broaderMovement) {
      return `Performance improved after the ${noun}, but other account movement also contributed.`;
    }

    return `This may be connected to the ${noun} on ${dateLabel}.`;
  }

  if (input.broaderMovement) {
    return `Performance weakened after the ${noun}; this may explain the current drop, but the rest of the account also softened.`;
  }

  return `Performance weakened after the ${noun}; this may explain the current drop, but it is not proof of cause.`;
}

export function scoreChangeInfluence(marker: EvaluatedChangeMarkerForInfluence, context: ChangeInfluenceContext): ChangeInfluence {
  const evaluation = marker.evaluation;
  const scopeMatch = resolveChangeScopeMatch(marker, context);
  const timeProximity = resolveChangeTimeProximity(marker.date, context.dateRange.end, {
    relevanceWindowDays: context.relevanceWindowDays,
    staleAfterDays: context.staleAfterDays,
  });
  const experimentState = evaluation ? deriveChangeExperimentState(evaluation) : 'not_enough_data';
  const readiness = evaluation ? resolveChangeEvaluationReadiness({
    marker,
    evaluation,
    goal: context.primaryGoal === 'audience_growth' ? 'audience_growth' : 'standard',
    attributionQuality: context.attributionQuality,
  }) : null;
  const caveats: string[] = [];
  let score = 0;
  let confidenceAdjustment = 0;

  switch (scopeMatch) {
    case 'exact':
      score += 42;
      break;
    case 'parent':
      score += 32;
      break;
    case 'account':
      score += 22;
      break;
    case 'global':
      score += 16;
      break;
    case 'sibling':
      score += 12;
      break;
    default:
      score += 0;
      break;
  }

  switch (timeProximity) {
    case 'very_close':
      score += 24;
      break;
    case 'close':
      score += 16;
      break;
    case 'stale':
      score += 5;
      break;
    case 'too_old':
      score -= 30;
      caveats.push('This change is outside the current relevance window.');
      break;
    default:
      break;
  }

  if (evaluation) {
    if (evaluation.status === 'improved' || evaluation.status === 'worsened') {
      score += 18;
    } else if (evaluation.status === 'neutral') {
      score += 9;
    } else if (evaluation.status === 'too_early') {
      score += 8;
    } else if (evaluation.status === 'inconclusive') {
      score += 4;
    }

    score += Math.round((evaluation.confidence || 0) * 12);
    score += kpiFamilyScore(marker.type, marker.category, context.primaryMetricKeys);

    if ((evaluation.overlappingMarkerCount || 0) > 0) {
      const overlapPenalty = Math.min(25, (evaluation.overlappingMarkerCount || 0) * 10);
      score -= overlapPenalty;
      confidenceAdjustment -= Math.min(0.25, (evaluation.overlappingMarkerCount || 0) * 0.08);
      caveats.push((evaluation.overlappingMarkerCount || 0) === 1
        ? 'Another logged change overlaps this read, so treat it as directional.'
        : 'Multiple logged changes overlap this read, so treat it as directional.');
    }

    if (evaluation.usesPartialData) {
      score -= 5;
      confidenceAdjustment -= 0.05;
      caveats.push('The before/after window is partially sparse.');
    }

    if (baselineSuggestsBroaderMovement(evaluation.baselineSummary)) {
      score -= 15;
      confidenceAdjustment -= 0.15;
      caveats.push('The rest of the account moved similarly, so broader movement may explain part of this.');
    } else if (baselineSuggestsSpecificMovement(evaluation.baselineSummary)) {
      score += 5;
    }

    if (evaluation.status === 'insufficient_data') {
      score = Math.min(score, 32);
    }

    if (evaluation.status === 'too_early') {
      score = Math.min(score, 52);
    }
  }

  if (scopeMatch === 'none') {
    score = Math.min(score, 10);
  }

  if (timeProximity === 'too_old') {
    score = Math.min(score, 20);
  }

  if (hasAudienceEfficiencyContext(context) && weakAttributionValues.has(context.attributionQuality || '')) {
    caveats.push('Ready for audience-efficiency read; not ready for revenue impact.');
  }

  if (evaluation && (evaluation.status === 'improved' || evaluation.status === 'worsened')) {
    caveats.push('This is a before-and-after correlation, not proof the change caused the result.');
  }

  const relevanceScore = clamp(Math.round(score), 0, 100);
  const relationship = resolveRelationship({
    evaluation,
    experimentState,
    currentSignal: context.currentSignal || 'unknown',
    scopeMatch,
    timeProximity,
    score: relevanceScore,
  });
  const influence = resolveInfluenceLevel(relevanceScore, marker, scopeMatch, timeProximity);
  const explanation = buildInfluenceExplanation({
    marker,
    evaluation,
    readiness,
    context,
    broaderMovement: baselineSuggestsBroaderMovement(evaluation?.baselineSummary),
  });

  return {
    markerId: marker.id,
    relevanceScore,
    influence,
    relationship,
    scopeMatch,
    timeProximity,
    confidenceAdjustment: round(confidenceAdjustment),
    explanation,
    caveats: Array.from(new Set(caveats)),
  };
}

export function shouldShowRelatedChange(influence: ChangeInfluence) {
  if (influence.relationship === 'not_relevant') {
    return false;
  }

  if (influence.influence === 'unknown' || influence.influence === 'unlikely_related') {
    return false;
  }

  return influence.relevanceScore >= 45;
}

export function buildInsightRelatedChange(marker: EvaluatedChangeMarkerForInfluence, influence: ChangeInfluence): InsightRelatedChange | null {
  if (!marker.evaluation) {
    return null;
  }

  return {
    markerId: marker.id,
    type: marker.type,
    date: toDateString(marker.date),
    status: marker.evaluation.status,
    experimentState: marker.evaluation.experimentState || deriveChangeExperimentState(marker.evaluation),
    influence: influence.influence,
    relationship: influence.relationship,
    relevanceScore: influence.relevanceScore,
    summary: influence.explanation,
    caveats: influence.caveats.slice(0, 4),
  };
}
