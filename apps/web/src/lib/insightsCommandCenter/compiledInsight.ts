import type { InsightRowViewModel } from '../../components/insights/CommandCenter';
import { formatNumber } from '../formatters';
import type { InsightItem } from '../types';
import {
  firstRuntimeMetricBaseline,
  firstRuntimeMetricCurrent,
  getInsightCurrency,
  getInsightPlatformLabel,
  isLearningInsight,
  metricBaseline,
  metricCurrent,
  metricDelta,
  trafficProblemTypes,
} from './insightMetrics';

export const MIN_ACTIVE_DAYS_FOR_FIRM_DECISION = 3;
export const MIN_AUDIENCE_RESULTS_FOR_DECISION = 10;
export const MIN_CLICKS_FOR_DECISION = 40;
const HIGH_AUDIENCE_RESULTS_FOR_EARLY_DECISION = 100;
const HIGH_CLICKS_FOR_EARLY_DECISION = 200;
export const MIN_MEANINGFUL_SPEND = 30;
type CompiledEntityType = 'account' | 'campaign' | 'adSet';
export type TrafficImpactMetric = 'profileVisits' | 'follows' | 'audienceGrowth';
export type TrafficEfficiencyMetric = 'profileVisitCost' | 'followCost' | 'clickCost';

export type CompiledInsightEntity = {
  activeDays: number | null;
  audienceGrowth: number | null;
  audienceResults: number | null;
  clickCost: number | null;
  clicks: number | null;
  confidence: InsightRowViewModel['confidence'];
  conversions: number | null;
  costPerMessage: number | null;
  currency: string;
  deltas: {
    clickCost: number | null;
    clicks: number | null;
    ctr: number | null;
    followCost: number | null;
    follows: number | null;
    profileVisitCost: number | null;
    profileVisits: number | null;
    revenue: number | null;
    roas: number | null;
    spend: number | null;
  };
  entityType: CompiledEntityType;
  followCost: number | null;
  follows: number | null;
  hasFirmDecline: boolean;
  id: string;
  impressions: number | null;
  insight: InsightItem;
  isEarlyWindow: boolean;
  isDeclining: boolean;
  isEmerging: boolean;
  isLearning: boolean;
  isRevenueReliable: boolean;
  isScaleCandidate: boolean;
  isTrackingIssue: boolean;
  key: string;
  messages: number | null;
  name: string;
  parentName?: string;
  platform?: string;
  profileVisitCost: number | null;
  profileVisits: number | null;
  revenue: number | null;
  revenueAttributionWeak: boolean;
  roas: number | null;
  spend: number | null;
  ctr: number | null;
};

export type CompiledInsightSelections = {
  declining?: CompiledInsightEntity;
  emerging?: CompiledInsightEntity;
  messageLeader?: CompiledInsightEntity;
  salesLeader?: CompiledInsightEntity;
  scaleCandidate?: CompiledInsightEntity;
  trackingIssue?: CompiledInsightEntity;
  trafficEfficiency?: { entity: CompiledInsightEntity; metric: TrafficEfficiencyMetric };
  trafficImpact?: { entity: CompiledInsightEntity; metric: TrafficImpactMetric };
};

export type MixedTrafficSelection = {
  entity: CompiledInsightEntity;
  trafficEfficiency?: NonNullable<CompiledInsightSelections['trafficEfficiency']>;
  trafficImpact?: NonNullable<CompiledInsightSelections['trafficImpact']>;
};

function runtimeEntityLevel(insight: InsightItem) {
  return String(insight.entityLevel || '').trim().toLowerCase();
}

function isAccountAggregateInsight(insight: InsightItem) {
  const level = runtimeEntityLevel(insight);
  return level === 'account' || level === 'account_total' || level === 'business';
}

function isChildDeliveryInsight(insight: InsightItem) {
  const level = runtimeEntityLevel(insight);
  return level === 'campaign' || level === 'adset';
}

function getCompiledEntityType(insight: InsightItem): CompiledEntityType {
  const level = runtimeEntityLevel(insight);
  if (level === 'adset') return 'adSet';
  if (level === 'campaign') return 'campaign';
  return 'account';
}

export function derivedCostPerResult(explicitCost: number | null, spend: number | null, resultCount: number | null) {
  if (explicitCost !== null && explicitCost > 0) {
    return explicitCost;
  }

  if (spend !== null && spend > 0 && resultCount !== null && resultCount > 0) {
    return spend / resultCount;
  }

  return null;
}

function coalesceMetric(values: Array<number | null>) {
  return values.find((value) => value !== null) ?? null;
}

export function formatSignedPercent(value: number) {
  return `${value > 0 ? '+' : ''}${formatNumber(value, Math.abs(value) < 10 ? 1 : 0)}%`;
}

export function formatUnsignedPercent(value: number) {
  return `${formatNumber(Math.abs(value), Math.abs(value) < 10 ? 1 : 0)}%`;
}

function hasWeakRevenueAttributionForInsight(insight: InsightItem) {
  const attributionQuality = insight.context?.attributionQuality;
  const caveatText = [
    ...(insight.sharedCaveats || []),
    ...(insight.trustExplanation?.caveats || []),
    ...(insight.narrative?.trustExplanation?.caveats || []),
  ].join(' ');

  return attributionQuality === 'weak'
    || attributionQuality === 'none'
    || attributionQuality === 'partial'
    || insight.attributionMode === 'audience_efficiency'
    || insight.attributionMode === 'unattributed'
    || /revenue attribution|attribution is weak|ad attribution|revenue impact is not reliable/i.test(caveatText);
}

function isRevenueAttributionReliable(insight: InsightItem) {
  const attributionQuality = insight.context?.attributionQuality;
  if (attributionQuality === 'weak' || attributionQuality === 'none' || attributionQuality === 'partial') {
    return false;
  }

  if (insight.attributionMode === 'audience_efficiency' || insight.attributionMode === 'unattributed') {
    return false;
  }

  if (attributionQuality === 'strong' || insight.attributionMode === 'revenue_attributed') {
    return true;
  }

  if (insight.type === 'wasted_spend' && !hasWeakRevenueAttributionForInsight(insight)) {
    return true;
  }

  return !hasWeakRevenueAttributionForInsight(insight) && ((metricCurrent(insight, 'revenue') || 0) > 0 || (metricCurrent(insight, 'roas') || 0) > 0);
}

function getActiveDays(insight: InsightItem) {
  if (typeof insight.context?.activeDaysInWindow === 'number') {
    return insight.context.activeDaysInWindow;
  }

  if (typeof insight.context?.daysSinceStart === 'number') {
    return insight.context.daysSinceStart;
  }

  return null;
}

function hasPriorReporting(insight: InsightItem) {
  return [
    metricBaseline(insight, 'spend'),
    metricBaseline(insight, 'impressions'),
    metricBaseline(insight, 'clicks'),
    metricBaseline(insight, 'instagramProfileVisits'),
    metricBaseline(insight, 'instagramFollows'),
    firstRuntimeMetricBaseline(insight, ['messages', 'conversations', 'messengerConversations', 'messageConversations']),
    firstRuntimeMetricBaseline(insight, ['purchases', 'purchaseCount']),
    metricBaseline(insight, 'conversions'),
    metricBaseline(insight, 'revenue'),
  ].some((value) => value !== null && value > 0);
}

function isTrackingDataIssue(insight: InsightItem) {
  if (insight.type === 'data_tracking_issue' || insight.operatorAction === 'investigate_tracking') {
    return true;
  }

  const spend = metricCurrent(insight, 'spend');
  const impressions = metricCurrent(insight, 'impressions');
  const clicks = metricCurrent(insight, 'clicks');
  const profileVisits = metricCurrent(insight, 'instagramProfileVisits');
  const follows = metricCurrent(insight, 'instagramFollows');
  const messages = firstRuntimeMetricCurrent(insight, ['messages', 'conversations', 'messengerConversations', 'messageConversations']);
  const purchases = firstRuntimeMetricCurrent(insight, ['purchases', 'purchaseCount']);
  const revenue = metricCurrent(insight, 'revenue');
  const knownDeliveryValues = [impressions, clicks, profileVisits, follows, messages];
  const deliveryExplicitlyZero = knownDeliveryValues.some((value) => value === 0)
    && knownDeliveryValues.every((value) => value === null || value === 0);
  const currentReportingValues = [spend, impressions, clicks, profileVisits, follows, messages, purchases, revenue];
  const currentReportingExplicitlyZero = currentReportingValues.some((value) => value === 0)
    && currentReportingValues.every((value) => value === null || value === 0);

  return Boolean(
    (spend !== null && spend > 0 && deliveryExplicitlyZero)
    || (hasPriorReporting(insight) && currentReportingExplicitlyZero),
  );
}

function normalizeInsightEntity(insight: InsightItem): CompiledInsightEntity {
  const spend = metricCurrent(insight, 'spend');
  const impressions = metricCurrent(insight, 'impressions');
  const clicks = metricCurrent(insight, 'clicks');
  const ctr = metricCurrent(insight, 'ctr');
  const profileVisits = metricCurrent(insight, 'instagramProfileVisits');
  const follows = metricCurrent(insight, 'instagramFollows');
  const audienceGrowth = firstRuntimeMetricCurrent(insight, ['newAudience', 'audienceGrowth', 'followers', 'audienceResults']);
  const messages = firstRuntimeMetricCurrent(insight, ['messages', 'conversations', 'messengerConversations', 'messageConversations']);
  const conversions = metricCurrent(insight, 'conversions');
  const revenue = metricCurrent(insight, 'revenue');
  const roas = metricCurrent(insight, 'roas');
  const cpc = derivedCostPerResult(metricCurrent(insight, 'cpc'), spend, clicks);
  const profileVisitCost = derivedCostPerResult(metricCurrent(insight, 'costPerInstagramProfileVisit'), spend, profileVisits);
  const followCost = derivedCostPerResult(metricCurrent(insight, 'costPerInstagramFollow'), spend, follows);
  const explicitMessageCost = firstRuntimeMetricCurrent(insight, ['costPerMessage', 'costPerConversation', 'costPerMessagingConversation']);
  const costPerMessage = derivedCostPerResult(explicitMessageCost, spend, messages);
  const audienceResults = coalesceMetric([profileVisits, follows, audienceGrowth]);
  const activeDays = getActiveDays(insight);
  const revenueAttributionWeak = hasWeakRevenueAttributionForInsight(insight);
  const isRevenueReliable = isRevenueAttributionReliable(insight);
  const isTrackingIssue = isTrackingDataIssue(insight);
  const resultVolume = Math.max(profileVisits || 0, follows || 0, messages || 0, conversions || 0, clicks || 0);
  const hasPromisingTraffic = ((profileVisits || 0) > 0 && (profileVisitCost || 0) > 0)
    || ((follows || 0) > 0 && (followCost || 0) > 0)
    || ((clicks || 0) > 0 && (cpc || 0) > 0);
  const isEmerging = !isTrackingIssue
    && hasPromisingTraffic
    && (
      insight.comparativeState === 'emerging_challenger'
      || insight.campaignRole?.role === 'emerging_candidate'
      || ((activeDays !== null && activeDays < MIN_ACTIVE_DAYS_FOR_FIRM_DECISION) && resultVolume >= MIN_AUDIENCE_RESULTS_FOR_DECISION)
    );
  const isLearning = !isTrackingIssue && (
    isLearningInsight(insight)
    || insight.decisionReadiness === 'too_early'
    || insight.signalBucket === 'too_new'
    || insight.signalBucket === 'low_volume'
    || (activeDays !== null && activeDays < 2)
    || ((spend || 0) > 0 && (spend || 0) < MIN_MEANINGFUL_SPEND && resultVolume < MIN_AUDIENCE_RESULTS_FOR_DECISION)
  );
  const profileVisitDelta = metricDelta(insight, 'instagramProfileVisits');
  const profileVisitCostDelta = metricDelta(insight, 'costPerInstagramProfileVisit');
  const followDelta = metricDelta(insight, 'instagramFollows');
  const followCostDelta = metricDelta(insight, 'costPerInstagramFollow');
  const clickDelta = metricDelta(insight, 'clicks');
  const clickCostDelta = metricDelta(insight, 'cpc');
  const ctrDelta = metricDelta(insight, 'ctr');
  const resultCollapse = (spend || 0) > 0 && (
    (profileVisits === 0 && (metricBaseline(insight, 'instagramProfileVisits') || 0) > 0)
    || (clicks === 0 && (metricBaseline(insight, 'clicks') || 0) > 0)
  );
  const materialWeakening = (
    (profileVisitDelta !== null && profileVisitDelta <= -50)
    || (profileVisitCostDelta !== null && profileVisitCostDelta >= 50)
    || (followDelta !== null && followDelta <= -50)
    || (followCostDelta !== null && followCostDelta >= 50)
    || (clickCostDelta !== null && clickCostDelta >= 50)
    || (ctrDelta !== null && ctrDelta <= -20)
    || resultCollapse
    || trafficProblemTypes.has(insight.type)
    || insight.type === 'performance_drop'
    || insight.type === 'cost_increase'
    || insight.type === 'engagement_drop'
    || insight.type === 'change_worsened'
    || (insight.type === 'wasted_spend' && isRevenueReliable)
  );
  const isEarlyWindow = activeDays !== null && activeDays < MIN_ACTIVE_DAYS_FOR_FIRM_DECISION;
  const hasHighEarlyVolume = (profileVisits || 0) >= HIGH_AUDIENCE_RESULTS_FOR_EARLY_DECISION
    || (follows || 0) >= HIGH_AUDIENCE_RESULTS_FOR_EARLY_DECISION
    || (audienceGrowth || 0) >= HIGH_AUDIENCE_RESULTS_FOR_EARLY_DECISION
    || (clicks || 0) >= HIGH_CLICKS_FOR_EARLY_DECISION;
  const hasSevereSufficientDrop = resultCollapse
    || (
      profileVisitDelta !== null
      && profileVisitDelta <= -90
      && Math.max(profileVisits || 0, metricBaseline(insight, 'instagramProfileVisits') || 0) >= HIGH_AUDIENCE_RESULTS_FOR_EARLY_DECISION
    )
    || (
      clickDelta !== null
      && clickDelta <= -90
      && Math.max(clicks || 0, metricBaseline(insight, 'clicks') || 0) >= HIGH_CLICKS_FOR_EARLY_DECISION
    );
  const isDeclining = !isTrackingIssue && materialWeakening;
  const hasFirmDecline = isDeclining && (!isEarlyWindow || hasHighEarlyVolume || hasSevereSufficientDrop);
  const hasEnoughRuntimeForScale = activeDays === null ? insight.type === 'scaling_opportunity' && insight.confidence >= 0.7 : activeDays >= MIN_ACTIVE_DAYS_FOR_FIRM_DECISION;
  const hasStrongRevenueSignal = isRevenueReliable && (((roas || 0) >= 1.5) || ((revenue || 0) > 0 && (conversions || 0) >= 3));
  const hasStrongTrafficSignal = !isRevenueReliable && (profileVisits || 0) >= 50 && (profileVisitCost || 0) > 0;
  const isScaleCandidate = !isTrackingIssue
    && !isLearning
    && hasEnoughRuntimeForScale
    && insight.confidence >= 0.55
    && (
      insight.type === 'scaling_opportunity'
      || insight.operatorAction === 'scale_budget_cautiously'
      || insight.operatorAction === 'test_small_budget_increase'
    )
    && (hasStrongRevenueSignal || hasStrongTrafficSignal);

  return {
    activeDays,
    audienceGrowth,
    audienceResults,
    clickCost: cpc,
    clicks,
    confidence: resolveRowConfidence(insight),
    conversions,
    costPerMessage,
    currency: getInsightCurrency(insight),
    deltas: {
      clickCost: clickCostDelta,
      clicks: clickDelta,
      ctr: ctrDelta,
      followCost: followCostDelta,
      follows: followDelta,
      profileVisitCost: profileVisitCostDelta,
      profileVisits: profileVisitDelta,
      revenue: metricDelta(insight, 'revenue'),
      roas: metricDelta(insight, 'roas'),
      spend: metricDelta(insight, 'spend'),
    },
    entityType: getCompiledEntityType(insight),
    followCost,
    follows,
    hasFirmDecline,
    id: insight.entityId || insight.id,
    impressions,
    insight,
    isEarlyWindow,
    isDeclining,
    isEmerging,
    isLearning,
    isRevenueReliable,
    isScaleCandidate,
    isTrackingIssue,
    key: `${getCompiledEntityType(insight)}:${insight.entityId || insight.id}`,
    messages,
    name: insight.entityName || insight.accountName || insight.entityLabel,
    parentName: insight.parentCampaignName || undefined,
    platform: getInsightPlatformLabel(insight),
    profileVisitCost,
    profileVisits,
    revenue,
    revenueAttributionWeak,
    roas,
    spend,
    ctr,
  };
}

export function compileInsightEntities(insights: InsightItem[]) {
  return insights.map(normalizeInsightEntity);
}

export function hasTrafficResult(entity: CompiledInsightEntity) {
  return (entity.profileVisits || 0) > 0 || (entity.follows || 0) > 0 || (entity.clicks || 0) > 0;
}

export function hasAudienceResult(entity: CompiledInsightEntity) {
  return (entity.profileVisits || 0) > 0 || (entity.follows || 0) > 0 || (entity.audienceGrowth || 0) > 0;
}

function hasCurrentDeliveryData(entity: CompiledInsightEntity) {
  const purchases = firstRuntimeMetricCurrent(entity.insight, ['purchases', 'purchaseCount']);

  return [
    entity.spend,
    entity.impressions,
    entity.clicks,
    entity.profileVisits,
    entity.follows,
    entity.messages,
    purchases,
    entity.conversions,
    entity.revenue,
  ].some((value) => value !== null && value > 0);
}

export function sameInsightPlatform(left: InsightItem, right: InsightItem) {
  return !left.platform || !right.platform || left.platform === right.platform;
}

export function isSameInsightAccount(left: InsightItem, right: InsightItem) {
  if (left.accountId && right.accountId) {
    return left.accountId === right.accountId;
  }

  if (left.externalAccountId && right.externalAccountId) {
    return left.externalAccountId === right.externalAccountId && sameInsightPlatform(left, right);
  }

  if (left.accountName && right.accountName) {
    return left.accountName === right.accountName && sameInsightPlatform(left, right);
  }

  return false;
}

function normalizeInsightIdentity(value: string | null | undefined) {
  return value?.trim().toLowerCase() || null;
}

function hasMatchingAccountAggregateIdentity(accountInsight: InsightItem, childInsight: InsightItem) {
  const accountIds = [
    accountInsight.accountId,
    accountInsight.externalAccountId,
    isAccountAggregateInsight(accountInsight) ? accountInsight.entityId : null,
  ].map(normalizeInsightIdentity).filter((value): value is string => Boolean(value));
  const childIds = [
    childInsight.accountId,
    childInsight.externalAccountId,
  ].map(normalizeInsightIdentity).filter((value): value is string => Boolean(value));

  return accountIds.some((accountId) => childIds.includes(accountId));
}

function normalizeInsightScopeLabel(value: string | null | undefined) {
  return value?.trim().toLowerCase() || null;
}

function hasMatchingAccountAggregateLabel(accountInsight: InsightItem, childInsight: InsightItem) {
  const accountLabels = [
    accountInsight.accountName,
    isAccountAggregateInsight(accountInsight) ? accountInsight.entityName : null,
  ].map(normalizeInsightScopeLabel).filter((value): value is string => Boolean(value));
  const childLabels = [
    childInsight.accountName,
  ].map(normalizeInsightScopeLabel).filter((value): value is string => Boolean(value));

  return accountLabels.some((accountLabel) => childLabels.includes(accountLabel));
}

function isChildInsightForAccountAggregate(accountInsight: InsightItem, childInsight: InsightItem) {
  return isAccountAggregateInsight(accountInsight)
    && isChildDeliveryInsight(childInsight)
    && sameInsightPlatform(accountInsight, childInsight)
    && (
      isSameInsightAccount(accountInsight, childInsight)
      || hasMatchingAccountAggregateIdentity(accountInsight, childInsight)
      || hasMatchingAccountAggregateLabel(accountInsight, childInsight)
    );
}

function hasChildDeliveryDataForAccount(accountEntity: CompiledInsightEntity, entities: CompiledInsightEntity[]) {
  return entities.some((entity) => (
    entity.entityType !== 'account'
    && isChildInsightForAccountAggregate(accountEntity.insight, entity.insight)
    && hasCurrentDeliveryData(entity)
  ));
}

function shouldSuppressAccountAggregateDataIssue(entity: CompiledInsightEntity, entities: CompiledInsightEntity[]) {
  return isAccountAggregateInsight(entity.insight)
    && entity.isTrackingIssue
    && hasChildDeliveryDataForAccount(entity, entities);
}

export function filterCommandCenterEntities(entities: CompiledInsightEntity[]) {
  return entities.filter((entity) => !shouldSuppressAccountAggregateDataIssue(entity, entities));
}

export function filterAccountAggregateDataIssueInsights(insights: InsightItem[]) {
  const entities = compileInsightEntities(insights);
  const suppressedInsightIds = new Set(
    entities
      .filter((entity) => shouldSuppressAccountAggregateDataIssue(entity, entities))
      .map((entity) => entity.insight.id),
  );

  if (suppressedInsightIds.size === 0) {
    return insights;
  }

  return insights.filter((insight) => !suppressedInsightIds.has(insight.id));
}

function resolveRowConfidence(insight: InsightItem): InsightRowViewModel['confidence'] {
  const confidence = insight.priority?.confidenceLevel;
  if (confidence === 'high') return 'high';
  if (confidence === 'medium') return 'moderate';
  if (confidence === 'low') return 'low';
  if (insight.confidence >= 0.8) return 'high';
  if (insight.confidence >= 0.55) return 'moderate';
  return 'low';
}
