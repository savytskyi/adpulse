import type { InsightItem, InsightsResponse } from '../types';
import {
  type CompiledInsightEntity,
  type CompiledInsightSelections,
  formatUnsignedPercent,
  hasAudienceResult,
  hasTrafficResult,
  isSameInsightAccount,
  sameInsightPlatform,
  type TrafficEfficiencyMetric,
  type TrafficImpactMetric,
} from './compiledInsight';
import { metricBaseline, trafficProblemTypes } from './insightMetrics';

export function trafficImpactValue(entity: CompiledInsightEntity, metric: TrafficImpactMetric) {
  if (metric === 'profileVisits') return entity.profileVisits;
  if (metric === 'follows') return entity.follows;
  return entity.audienceGrowth;
}

export function trafficEfficiencyValue(entity: CompiledInsightEntity, metric: TrafficEfficiencyMetric) {
  if (metric === 'profileVisitCost') return entity.profileVisitCost;
  if (metric === 'followCost') return entity.followCost;
  return entity.clickCost;
}

export function selectMaxEntity(entities: CompiledInsightEntity[], valueForEntity: (entity: CompiledInsightEntity) => number | null) {
  return entities.reduce<CompiledInsightEntity | undefined>((bestEntity, entity) => {
    const value = valueForEntity(entity);
    if (value === null || value <= 0) {
      return bestEntity;
    }

    const bestValue = bestEntity ? valueForEntity(bestEntity) : null;
    return bestValue === null || value > bestValue ? entity : bestEntity;
  }, undefined);
}

function selectMinPositiveEntity(entities: CompiledInsightEntity[], valueForEntity: (entity: CompiledInsightEntity) => number | null, resultForEntity: (entity: CompiledInsightEntity) => number | null) {
  return entities.reduce<CompiledInsightEntity | undefined>((bestEntity, entity) => {
    const value = valueForEntity(entity);
    const result = resultForEntity(entity);
    if (value === null || value <= 0 || result === null || result <= 0) {
      return bestEntity;
    }

    const bestValue = bestEntity ? valueForEntity(bestEntity) : null;
    return bestValue === null || value < bestValue ? entity : bestEntity;
  }, undefined);
}

export function sameCompiledEntity(left: CompiledInsightEntity | undefined, right: CompiledInsightEntity | undefined) {
  return Boolean(left && right && left.key === right.key);
}

export type DuplicateRollupRelationship = {
  counterpart: CompiledInsightEntity;
  role: 'campaignSummary' | 'adSetDriver';
};

function nearSameNumberMetric(left: number, right: number) {
  const difference = Math.abs(left - right);
  const tolerance = Math.max(0.01, Math.max(Math.abs(left), Math.abs(right)) * 0.01);
  return difference <= tolerance;
}

function compiledMetricConflict(left: number | null, right: number | null) {
  return left !== null && right !== null && !nearSameNumberMetric(left, right);
}

function compiledMetricMirrors(left: number | null, right: number | null) {
  return left !== null && right !== null && nearSameNumberMetric(left, right);
}

function sameEntityName(left: string | null | undefined, right: string | null | undefined) {
  const normalizedLeft = left?.trim().toLowerCase();
  const normalizedRight = right?.trim().toLowerCase();
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
}

function hasInsightAccountScope(insight: InsightItem) {
  return Boolean(insight.accountId || insight.externalAccountId || insight.accountName);
}

function sameInsightAccountScope(left: InsightItem, right: InsightItem) {
  return isSameInsightAccount(left, right) || (!hasInsightAccountScope(left) && !hasInsightAccountScope(right));
}

function isDuplicateAdSetRollup(adSet: CompiledInsightEntity, campaign: CompiledInsightEntity) {
  if (adSet.entityType !== 'adSet' || campaign.entityType !== 'campaign') {
    return false;
  }

  if (!sameInsightPlatform(adSet.insight, campaign.insight) || !sameInsightAccountScope(adSet.insight, campaign.insight)) {
    return false;
  }

  const sameParent = adSet.insight.parentCampaignId
    ? adSet.insight.parentCampaignId === campaign.id
    : sameEntityName(adSet.parentName, campaign.name);
  if (!sameParent) {
    return false;
  }

  const metricPairs: Array<[number | null, number | null]> = [
    [adSet.spend, campaign.spend],
    [adSet.impressions, campaign.impressions],
    [adSet.clicks, campaign.clicks],
    [adSet.clickCost, campaign.clickCost],
    [adSet.profileVisits, campaign.profileVisits],
    [adSet.profileVisitCost, campaign.profileVisitCost],
    [adSet.follows, campaign.follows],
    [adSet.followCost, campaign.followCost],
    [adSet.messages, campaign.messages],
    [adSet.costPerMessage, campaign.costPerMessage],
    [adSet.revenue, campaign.revenue],
    [adSet.roas, campaign.roas],
  ];
  const deltaPairs: Array<[number | null, number | null]> = [
    [adSet.deltas.spend, campaign.deltas.spend],
    [adSet.deltas.clicks, campaign.deltas.clicks],
    [adSet.deltas.profileVisits, campaign.deltas.profileVisits],
    [adSet.deltas.profileVisitCost, campaign.deltas.profileVisitCost],
    [adSet.deltas.follows, campaign.deltas.follows],
    [adSet.deltas.followCost, campaign.deltas.followCost],
    [adSet.deltas.revenue, campaign.deltas.revenue],
    [adSet.deltas.roas, campaign.deltas.roas],
  ];

  if (metricPairs.some(([left, right]) => compiledMetricConflict(left, right))) {
    return false;
  }

  if (deltaPairs.some(([left, right]) => compiledMetricConflict(left, right))) {
    return false;
  }

  return metricPairs.filter(([left, right]) => compiledMetricMirrors(left, right)).length >= 2;
}

export function getDuplicateRollupRelationship(entity: CompiledInsightEntity, entities: CompiledInsightEntity[]): DuplicateRollupRelationship | null {
  if (entity.entityType === 'campaign') {
    const adSet = entities.find((candidate) => isDuplicateAdSetRollup(candidate, entity));
    return adSet ? { counterpart: adSet, role: 'campaignSummary' } : null;
  }

  if (entity.entityType === 'adSet') {
    const campaign = entities.find((candidate) => isDuplicateAdSetRollup(entity, candidate));
    return campaign ? { counterpart: campaign, role: 'adSetDriver' } : null;
  }

  return null;
}

export function duplicateRollupBadge(entity: CompiledInsightEntity, entities: CompiledInsightEntity[]) {
  const relationship = getDuplicateRollupRelationship(entity, entities);
  if (relationship?.role === 'campaignSummary') return 'Campaign summary';
  if (relationship?.role === 'adSetDriver') return 'Ad set driver';
  return null;
}

function compareCompiledEntitiesBySpendDesc(left: CompiledInsightEntity, right: CompiledInsightEntity) {
  const leftSpend = left.spend ?? Number.NEGATIVE_INFINITY;
  const rightSpend = right.spend ?? Number.NEGATIVE_INFINITY;

  return rightSpend - leftSpend || left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
}

function dedupeTopInsightEntities(entities: CompiledInsightEntity[]) {
  const campaigns = entities.filter((entity) => entity.entityType === 'campaign');
  return entities.filter((entity) => !campaigns.some((campaign) => isDuplicateAdSetRollup(entity, campaign)));
}

export function orderDuplicateRollupEntities(entities: CompiledInsightEntity[], preserveOrder: boolean) {
  const nestedAdSetKeys = new Set<string>();
  const orderedEntities: CompiledInsightEntity[] = [];
  const sortedEntities = preserveOrder ? entities : [...entities].sort(compareCompiledEntitiesBySpendDesc);

  sortedEntities.forEach((entity) => {
    if (entity.entityType === 'adSet' && getDuplicateRollupRelationship(entity, entities)?.role === 'adSetDriver') {
      nestedAdSetKeys.add(entity.key);
      return;
    }

    orderedEntities.push(entity);
    if (entity.entityType !== 'campaign') {
      return;
    }

    entities
      .filter((candidate) => isDuplicateAdSetRollup(candidate, entity))
      .sort(compareCompiledEntitiesBySpendDesc)
      .forEach((adSet) => {
        nestedAdSetKeys.add(adSet.key);
        orderedEntities.push(adSet);
      });
  });

  sortedEntities.forEach((entity) => {
    if (!nestedAdSetKeys.has(entity.key) && !orderedEntities.some((orderedEntity) => orderedEntity.key === entity.key)) {
      orderedEntities.push(entity);
    }
  });

  return orderedEntities;
}

export function compileInsightSelections(entities: CompiledInsightEntity[], response: InsightsResponse | null): CompiledInsightSelections {
  const hasCampaignLevelTraffic = entities.some((entity) => entity.entityType !== 'account' && hasTrafficResult(entity));
  const topInsightEntities = dedupeTopInsightEntities(entities);
  const performanceEntities = topInsightEntities.filter((entity) => !entity.isTrackingIssue && (!hasCampaignLevelTraffic || entity.entityType !== 'account'));
  const trafficEntities = performanceEntities.filter(hasTrafficResult);
  const audienceEntities = performanceEntities.filter(hasAudienceResult);
  const trafficImpactMetric: TrafficImpactMetric = audienceEntities.some((entity) => (entity.profileVisits || 0) > 0)
    ? 'profileVisits'
    : audienceEntities.some((entity) => (entity.follows || 0) > 0)
      ? 'follows'
      : 'audienceGrowth';
  const trafficEfficiencyMetric: TrafficEfficiencyMetric = trafficEntities.some((entity) => (entity.profileVisitCost || 0) > 0 && (entity.profileVisits || 0) > 0)
    ? 'profileVisitCost'
    : trafficEntities.some((entity) => (entity.followCost || 0) > 0 && (entity.follows || 0) > 0)
      ? 'followCost'
      : 'clickCost';
  const trafficImpact = selectMaxEntity(audienceEntities, (entity) => trafficImpactValue(entity, trafficImpactMetric));
  const trafficEfficiency = selectMinPositiveEntity(
    trafficEntities,
    (entity) => trafficEfficiencyValue(entity, trafficEfficiencyMetric),
    (entity) => trafficEfficiencyMetric === 'profileVisitCost' ? entity.profileVisits : trafficEfficiencyMetric === 'followCost' ? entity.follows : entity.clicks,
  );
  const emergingCandidates = trafficEntities
    .filter((entity) => entity.isEmerging)
    .sort((left, right) => {
      const leftEfficiency = trafficEfficiencyValue(left, trafficEfficiencyMetric) || Number.POSITIVE_INFINITY;
      const rightEfficiency = trafficEfficiencyValue(right, trafficEfficiencyMetric) || Number.POSITIVE_INFINITY;
      const leftScore = (left.insight.comparativeState === 'emerging_challenger' || left.insight.campaignRole?.role === 'emerging_candidate' ? 1000 : 0)
        + (trafficImpactValue(left, trafficImpactMetric) || 0)
        - leftEfficiency;
      const rightScore = (right.insight.comparativeState === 'emerging_challenger' || right.insight.campaignRole?.role === 'emerging_candidate' ? 1000 : 0)
        + (trafficImpactValue(right, trafficImpactMetric) || 0)
        - rightEfficiency;
      return rightScore - leftScore;
    });
  const decliningEntities = performanceEntities.filter((entity) => entity.isDeclining);
  const mixedImpactEntity = trafficImpact?.isDeclining ? trafficImpact : undefined;
  const declining = selectMaxEntity(decliningEntities.filter((entity) => !sameCompiledEntity(entity, mixedImpactEntity)), (entity) => (
    1
    + Math.abs(Math.min(entity.deltas.profileVisits || 0, 0))
    + Math.max(entity.deltas.profileVisitCost || 0, entity.deltas.clickCost || 0, 0)
    + ((entity.spend || 0) / 10)
    + (trafficProblemTypes.has(entity.insight.type) ? 50 : 0)
  ));

  const serverRecommendation = response?.provenance ? response.primaryRecommendation : null;
  const serverScaleCandidate = serverRecommendation?.action === 'increase_budget'
    ? performanceEntities.find((entity) => entity.insight.id === serverRecommendation.id)
    : undefined;

  return {
    declining: response?.provenance ? decliningEntities.find((entity) => !sameCompiledEntity(entity, mixedImpactEntity)) : declining,
    emerging: emergingCandidates[0],
    messageLeader: selectMaxEntity(performanceEntities.filter((entity) => (entity.messages || 0) > 0), (entity) => entity.messages),
    salesLeader: selectMaxEntity(performanceEntities.filter((entity) => entity.isRevenueReliable && (entity.revenue || 0) > 0), (entity) => entity.revenue),
    scaleCandidate: response?.provenance ? serverScaleCandidate : selectMaxEntity(performanceEntities.filter((entity) => entity.isScaleCandidate), (entity) => (
      ((entity.roas || 0) * 100) + ((entity.revenue || 0) / 10) + (entity.profileVisits || 0)
    )),
    trackingIssue: response?.provenance
      ? topInsightEntities.find((entity) => entity.isTrackingIssue)
      : selectMaxEntity(topInsightEntities.filter((entity) => entity.isTrackingIssue), (entity) => (
        (entity.spend || 0) + (entity.clicks === 0 ? 50 : 0) + (entity.insight.type === 'data_tracking_issue' ? 100 : 0)
      )),
    trafficEfficiency: trafficEfficiency ? { entity: trafficEfficiency, metric: trafficEfficiencyMetric } : undefined,
    trafficImpact: trafficImpact ? { entity: trafficImpact, metric: trafficImpactMetric } : undefined,
  };
}

export function trafficImpactLabel(metric: TrafficImpactMetric) {
  if (metric === 'profileVisits') return 'profile visits';
  if (metric === 'follows') return 'followers';
  return 'audience growth';
}

export function trafficEfficiencyLabel(metric: TrafficEfficiencyMetric) {
  if (metric === 'profileVisitCost') return 'CPV';
  if (metric === 'followCost') return 'Cost per follow';
  return 'CPC';
}

export function isCreativeTrafficFatigue(entity: CompiledInsightEntity) {
  return (entity.deltas.clickCost !== null && entity.deltas.clickCost >= 50)
    && (entity.deltas.ctr !== null && entity.deltas.ctr <= -20);
}

function isProfileVolumeEfficiencyWeakening(entity: CompiledInsightEntity) {
  return (entity.deltas.profileVisits !== null && entity.deltas.profileVisits <= -50)
    && (entity.deltas.profileVisitCost !== null && entity.deltas.profileVisitCost >= 50);
}

export function buildCompiledRowDeclineReason(entity: CompiledInsightEntity) {
  if (isCreativeTrafficFatigue(entity)) {
    return `CPC up ${formatUnsignedPercent(entity.deltas.clickCost || 0)}, CTR down ${formatUnsignedPercent(entity.deltas.ctr || 0)}`;
  }

  if (isProfileVolumeEfficiencyWeakening(entity)) {
    return `Profile visits down ${formatUnsignedPercent(entity.deltas.profileVisits || 0)}, CPV up ${formatUnsignedPercent(entity.deltas.profileVisitCost || 0)}`;
  }

  if (entity.deltas.profileVisits !== null && entity.deltas.profileVisits <= -50) {
    return `Profile visits down ${formatUnsignedPercent(entity.deltas.profileVisits)}`;
  }

  const costDelta = entity.deltas.profileVisitCost ?? entity.deltas.clickCost;
  if (costDelta !== null && costDelta >= 50) {
    return `${entity.deltas.profileVisitCost !== null ? 'CPV' : 'CPC'} up ${formatUnsignedPercent(costDelta)}`;
  }

  if (entity.insight.type === 'wasted_spend' && entity.isRevenueReliable) {
    return 'Spend with no attributed revenue';
  }

  if ((entity.spend || 0) > 0 && ((entity.profileVisits === 0 && (metricBaseline(entity.insight, 'instagramProfileVisits') || 0) > 0) || (entity.clicks === 0 && (metricBaseline(entity.insight, 'clicks') || 0) > 0))) {
    return 'Spend continued after results collapsed';
  }

  return 'Traffic result weakening';
}
