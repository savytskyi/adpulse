import type { InsightCardActionLabel, InsightCardActionType, InsightCardViewModel, InsightRowViewModel } from '../../components/insights/CommandCenter';
import { buildRevenueCard } from '../../components/insights/insightsRevenueCard';
import { formatCount, formatMoney, formatNumber } from '../formatters';
import { buildInsightReportHref } from '../insightsPresentation';
import type { InsightsResponse, PaymentsReportResponse } from '../types';
import {
  type CompiledInsightEntity,
  type CompiledInsightSelections,
  formatSignedPercent,
  formatUnsignedPercent,
  MIN_ACTIVE_DAYS_FOR_FIRM_DECISION,
  type MixedTrafficSelection,
  type TrafficEfficiencyMetric,
  type TrafficImpactMetric,
} from './compiledInsight';
import { formatItemCount, shortenVisibleText } from './insightMetrics';
import {
  buildCompiledRowDeclineReason,
  isCreativeTrafficFatigue,
  sameCompiledEntity,
  selectMaxEntity,
  trafficEfficiencyLabel,
  trafficEfficiencyValue,
  trafficImpactValue,
} from './selections';

function buildEntityDeltaChip(label: string, delta: number | null, lowerIsBetter = false): NonNullable<InsightCardViewModel['chips']>[number] | null {
  if (delta === null) {
    return null;
  }

  const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'neutral';
  const isPositive = lowerIsBetter ? delta < 0 : delta > 0;
  const sentiment = delta === 0 ? 'neutral' : isPositive ? 'positive' : 'negative';

  return {
    direction,
    label: `${label} ${formatSignedPercent(delta)}`,
    sentiment,
  };
}

function buildMetricValueChip(label: string, value: string): NonNullable<InsightCardViewModel['chips']>[number] {
  return {
    direction: 'neutral',
    label: `${label} ${value}`,
    sentiment: 'neutral',
  };
}

function getMixedTrafficSelections(selections: CompiledInsightSelections) {
  const mixedSelections: MixedTrafficSelection[] = [];
  const { trafficEfficiency, trafficImpact } = selections;
  const addMixedSelection = (entity: CompiledInsightEntity) => {
    if (!entity.isDeclining || mixedSelections.some((selection) => sameCompiledEntity(selection.entity, entity))) {
      return;
    }

    const mixedSelection: MixedTrafficSelection = { entity };
    if (trafficImpact && sameCompiledEntity(entity, trafficImpact.entity)) {
      mixedSelection.trafficImpact = trafficImpact;
    }
    if (trafficEfficiency && sameCompiledEntity(entity, trafficEfficiency.entity)) {
      mixedSelection.trafficEfficiency = trafficEfficiency;
    }
    if (mixedSelection.trafficImpact || mixedSelection.trafficEfficiency) {
      mixedSelections.push(mixedSelection);
    }
  };

  if (trafficImpact) addMixedSelection(trafficImpact.entity);
  if (trafficEfficiency?.metric === 'profileVisitCost') addMixedSelection(trafficEfficiency.entity);

  return mixedSelections;
}

function buildCompiledCard(input: {
  actionLabel: InsightCardActionLabel;
  actionType: InsightCardActionType;
  chips?: NonNullable<InsightCardViewModel['chips']>;
  entity: CompiledInsightEntity;
  evidence?: string[];
  id: string;
  metricLabel: string;
  metricValue: string;
  reportRange: InsightsResponse['range'];
  shortWhy: string;
  title: string;
  type: InsightCardViewModel['type'];
  verdict: string;
}): InsightCardViewModel {
  return {
    actionLabel: input.actionLabel,
    actionType: input.actionType,
    chips: input.chips?.filter(Boolean).slice(0, 3),
    entityName: input.entity.name,
    entityType: input.entity.entityType,
    id: input.id,
    info: {
      evidence: input.evidence,
      shortWhy: input.shortWhy,
    },
    platform: input.entity.platform,
    primaryMetric: { label: input.metricLabel, value: input.metricValue },
    reportHref: buildInsightReportHref(input.entity.insight, input.reportRange),
    title: input.title,
    type: input.type,
    verdict: input.verdict,
  };
}

function trafficImpactMetricLabel(metric: TrafficImpactMetric) {
  if (metric === 'profileVisits') return 'Profile visits';
  if (metric === 'follows') return 'Followers';
  return 'Audience growth';
}

function trafficEfficiencyResultLabel(metric: TrafficEfficiencyMetric) {
  if (metric === 'profileVisitCost') return 'profile visits';
  if (metric === 'followCost') return 'followers';
  return 'clicks';
}

function trafficEfficiencyEvidenceLabel(metric: TrafficEfficiencyMetric) {
  if (metric === 'profileVisitCost') return 'Lowest CPV among active items';
  if (metric === 'followCost') return 'Lowest cost per follow among active items';
  return 'Lowest CPC among active items';
}

function daysNeededForFirmDecision(entity: CompiledInsightEntity, response: InsightsResponse | null) {
  if (entity.activeDays !== null && entity.activeDays < MIN_ACTIVE_DAYS_FOR_FIRM_DECISION) {
    return Math.max(1, Math.ceil(MIN_ACTIVE_DAYS_FOR_FIRM_DECISION - entity.activeDays));
  }

  return response?.accountDecisionSummary?.recheckInDays || null;
}

function buildTrackingCard(selection: CompiledInsightEntity | undefined, reportRange: InsightsResponse['range']) {
  if (!selection) return null;

  return buildCompiledCard({
    actionLabel: 'Review tracking',
    actionType: 'review',
    entity: selection,
    evidence: ['No clicks reported in the latest complete window'],
    id: `tracking-issue:${selection.key}`,
    metricLabel: selection.clicks === 0 || selection.clicks === null ? 'clicks reported' : 'reporting issue',
    metricValue: selection.clicks === null ? '0' : formatCount(selection.clicks, 0),
    reportRange,
    shortWhy: 'Reporting stopped or delivery metrics are zero.',
    title: 'Reporting issue',
    type: 'tracking-issue',
    verdict: 'Data stopped reporting. Review connection/tracking.',
  });
}

function buildScaleCard(selection: CompiledInsightEntity | undefined, reportRange: InsightsResponse['range']) {
  if (!selection) return null;
  const metricValue = selection.roas !== null
    ? `${formatNumber(selection.roas, 2)}x`
    : selection.revenue !== null
      ? formatMoney(selection.revenue, selection.currency)
      : formatCount(selection.profileVisits || 0, 0);
  const metricLabel = selection.roas !== null ? 'ROAS' : selection.revenue !== null ? 'revenue' : 'profile visits';

  return buildCompiledCard({
    actionLabel: 'Scale gradually',
    actionType: 'scale',
    chips: [
      buildEntityDeltaChip('ROAS', selection.deltas.roas),
      buildEntityDeltaChip('Revenue', selection.deltas.revenue),
    ].filter((chip): chip is NonNullable<InsightCardViewModel['chips']>[number] => Boolean(chip)),
    entity: selection,
    evidence: ['Enough runtime and volume for a cautious test'],
    id: `scale:${selection.key}`,
    metricLabel,
    metricValue,
    reportRange,
    shortWhy: 'Strong volume and efficiency signal.',
    title: 'Ready to scale',
    type: 'sales-scale-candidate',
    verdict: 'Test a small increase; keep the next check tight.',
  });
}

function buildTrafficEfficiencyCard(selection: CompiledInsightSelections['trafficEfficiency'], scaleCandidate: CompiledInsightEntity | undefined, reportRange: InsightsResponse['range']) {
  if (!selection) return null;
  const value = trafficEfficiencyValue(selection.entity, selection.metric);
  if (value === null) return null;
  // The scale card already says this campaign has enough proof, so this card must not say the opposite.
  const isChosenToScale = sameCompiledEntity(selection.entity, scaleCandidate);
  const isEarlySignal = !isChosenToScale && (selection.entity.isEarlyWindow || selection.entity.isEmerging || selection.entity.isLearning);
  const isLowProof = isEarlySignal || (!isChosenToScale && !selection.entity.isScaleCandidate);
  const metricLabel = trafficEfficiencyLabel(selection.metric);
  const resultLabel = trafficEfficiencyResultLabel(selection.metric);
  const verdict = isEarlySignal
    ? selection.metric === 'profileVisitCost'
      ? 'Cheapest current profile visits, but not enough proof to scale.'
      : `Best ${metricLabel} among current campaigns, but still early.`
    : isLowProof
      ? `Best ${metricLabel}, not enough proof to scale.`
    : `Best ${metricLabel} in this window.`;

  return buildCompiledCard({
    actionLabel: isLowProof ? 'Keep live, recheck' : 'Keep live',
    actionType: 'keep-live',
    chips: [
      buildEntityDeltaChip(metricLabel, selection.metric === 'clickCost' ? selection.entity.deltas.clickCost : selection.metric === 'followCost' ? selection.entity.deltas.followCost : selection.entity.deltas.profileVisitCost, true),
      buildEntityDeltaChip(resultLabel, selection.metric === 'profileVisitCost' ? selection.entity.deltas.profileVisits : selection.metric === 'followCost' ? selection.entity.deltas.follows : selection.entity.deltas.clicks),
    ].filter((chip): chip is NonNullable<InsightCardViewModel['chips']>[number] => Boolean(chip)),
    entity: selection.entity,
    evidence: [trafficEfficiencyEvidenceLabel(selection.metric)],
    id: `traffic-efficiency:${selection.entity.key}`,
    metricLabel,
    metricValue: formatMoney(value, selection.entity.currency),
    reportRange,
    shortWhy: isEarlySignal ? verdict : isLowProof ? `Best current ${metricLabel}, not enough proof to scale.` : `Best current ${metricLabel}.`,
    title: isEarlySignal ? `Best early ${metricLabel}` : `Best ${metricLabel}`,
    type: 'traffic-efficiency-leader',
    verdict,
  });
}

function buildTrafficImpactCard(selection: CompiledInsightSelections['trafficImpact'], reportRange: InsightsResponse['range']) {
  if (!selection) return null;
  const value = trafficImpactValue(selection.entity, selection.metric);
  if (value === null) return null;

  return buildCompiledCard({
    actionLabel: 'Keep live',
    actionType: 'keep-live',
    chips: [
      buildEntityDeltaChip(trafficImpactMetricLabel(selection.metric), selection.metric === 'profileVisits' ? selection.entity.deltas.profileVisits : selection.metric === 'follows' ? selection.entity.deltas.follows : null),
      buildEntityDeltaChip(selection.metric === 'profileVisits' ? 'CPV' : selection.metric === 'follows' ? 'Cost per follow' : 'Cost', selection.metric === 'profileVisits' ? selection.entity.deltas.profileVisitCost : selection.metric === 'follows' ? selection.entity.deltas.followCost : null, true),
    ].filter((chip): chip is NonNullable<InsightCardViewModel['chips']>[number] => Boolean(chip)),
    entity: selection.entity,
    evidence: ['Highest audience result in this window'],
    id: `traffic-impact:${selection.entity.key}`,
    metricLabel: trafficImpactMetricLabel(selection.metric),
    metricValue: formatCount(value, 0),
    reportRange,
    shortWhy: 'Largest audience signal this window.',
    title: 'Largest volume',
    type: 'traffic-impact-leader',
    verdict: 'Highest audience result in this window.',
  });
}

function buildMixedTrafficCard(selection: MixedTrafficSelection, reportRange: InsightsResponse['range']) {
  const { entity, trafficEfficiency, trafficImpact } = selection;
  const impactValue = trafficImpact ? trafficImpactValue(entity, trafficImpact.metric) : null;
  const efficiencyValue = trafficEfficiency ? trafficEfficiencyValue(entity, trafficEfficiency.metric) : null;
  const usesImpactPrimary = impactValue !== null;
  if (!usesImpactPrimary && efficiencyValue === null) return null;

  const efficiencyLabel = trafficEfficiency ? trafficEfficiencyLabel(trafficEfficiency.metric) : null;
  const efficiencyDelta = trafficEfficiency
    ? trafficEfficiency.metric === 'profileVisitCost'
      ? entity.deltas.profileVisitCost
      : trafficEfficiency.metric === 'followCost'
        ? entity.deltas.followCost
        : entity.deltas.clickCost
    : trafficImpact?.metric === 'profileVisits'
      ? entity.deltas.profileVisitCost
      : trafficImpact?.metric === 'follows'
        ? entity.deltas.followCost
        : null;
  const resultLabel = trafficImpact
    ? trafficImpactMetricLabel(trafficImpact.metric)
    : trafficEfficiency?.metric === 'profileVisitCost'
      ? 'Profile visits'
      : trafficEfficiency?.metric === 'followCost'
        ? 'Followers'
        : 'Clicks';
  const resultDelta = trafficImpact
    ? trafficImpact.metric === 'profileVisits'
      ? entity.deltas.profileVisits
      : trafficImpact.metric === 'follows'
        ? entity.deltas.follows
        : null
    : trafficEfficiency?.metric === 'profileVisitCost'
      ? entity.deltas.profileVisits
      : trafficEfficiency?.metric === 'followCost'
        ? entity.deltas.follows
        : entity.deltas.clicks;
  const title = trafficImpact && trafficEfficiency
    ? `Best volume and ${efficiencyLabel}, but weakening`
    : trafficImpact
      ? 'Largest volume, but weakening'
      : `Best ${efficiencyLabel}, but weakening`;
  const verdict = trafficImpact && trafficEfficiency
    ? 'Strongest current audience result, but efficiency worsened.'
    : trafficImpact
      ? 'Largest audience result, but efficiency worsened.'
      : `Best current ${efficiencyLabel}, but the trend weakened.`;

  return buildCompiledCard({
    actionLabel: 'Hold, do not scale',
    actionType: 'hold',
    chips: [
      usesImpactPrimary && efficiencyLabel && efficiencyValue !== null ? buildMetricValueChip(efficiencyLabel, formatMoney(efficiencyValue, entity.currency)) : null,
      efficiencyLabel ? buildEntityDeltaChip(efficiencyLabel, efficiencyDelta, true) : null,
      buildEntityDeltaChip(resultLabel, resultDelta),
    ].filter((chip): chip is NonNullable<InsightCardViewModel['chips']>[number] => Boolean(chip)),
    entity,
    evidence: [buildCompiledRowDeclineReason(entity)],
    id: `traffic-mixed:${entity.key}`,
    metricLabel: usesImpactPrimary && trafficImpact ? trafficImpactMetricLabel(trafficImpact.metric) : efficiencyLabel || 'traffic metric',
    metricValue: usesImpactPrimary ? formatCount(impactValue, 0) : formatMoney(efficiencyValue, entity.currency),
    reportRange,
    shortWhy: trafficImpact ? 'Strong current audience result, but the trend weakened.' : `Best current ${efficiencyLabel}, but the trend weakened.`,
    title,
    type: 'traffic-worst',
    verdict,
  });
}

function buildDecliningVerdict(entity: CompiledInsightEntity) {
  if (entity.insight.type === 'wasted_spend' && entity.isRevenueReliable) {
    return 'No attributed revenue despite meaningful spend.';
  }

  if (isCreativeTrafficFatigue(entity)) {
    return 'Traffic got more expensive and less responsive.';
  }

  const profileDelta = entity.deltas.profileVisits;
  const costDelta = entity.deltas.profileVisitCost ?? entity.deltas.clickCost;
  if (profileDelta !== null && profileDelta <= -50 && costDelta !== null && costDelta >= 50) {
    return `Profile visits fell while CPV rose ${formatUnsignedPercent(costDelta)}.`;
  }

  if (profileDelta !== null && profileDelta <= -50) {
    return 'Profile visits fell versus the previous window.';
  }

  if (costDelta !== null && costDelta >= 50) {
    return entity.deltas.profileVisitCost !== null ? 'CPV rose materially.' : 'CPC rose materially.';
  }

  return 'Traffic results are weakening.';
}

function buildDecliningCard(selection: CompiledInsightEntity | undefined, reportRange: InsightsResponse['range']) {
  if (!selection) return null;
  const isWastedSpend = selection.insight.type === 'wasted_spend' && selection.isRevenueReliable;
  const isCreativeFatigue = isCreativeTrafficFatigue(selection);
  const profileDelta = selection.deltas.profileVisits;
  const costDelta = selection.deltas.profileVisitCost ?? selection.deltas.clickCost;
  const usesProfileDelta = !isWastedSpend && profileDelta !== null && profileDelta <= -50;
  const metricValue = isCreativeFatigue && selection.deltas.clickCost !== null
    ? formatSignedPercent(selection.deltas.clickCost)
    : usesProfileDelta
    ? formatSignedPercent(profileDelta)
    : !isWastedSpend && costDelta !== null
      ? formatSignedPercent(costDelta)
      : selection.spend !== null
        ? formatMoney(selection.spend, selection.currency)
        : 'Review';
  const metricLabel = isCreativeFatigue ? 'CPC' : usesProfileDelta ? 'Profile visits' : !isWastedSpend && costDelta !== null ? (selection.deltas.profileVisitCost !== null ? 'CPV' : 'CPC') : 'Spend at risk';

  return buildCompiledCard({
    actionLabel: isWastedSpend ? 'Pause candidate' : isCreativeFatigue ? 'Review creative' : 'Hold, do not scale',
    actionType: isWastedSpend ? 'pause-candidate' : isCreativeFatigue ? 'review' : 'hold',
    chips: [
      isCreativeFatigue ? buildEntityDeltaChip('CTR', selection.deltas.ctr) : buildEntityDeltaChip('Profile visits', profileDelta),
      isCreativeFatigue ? buildEntityDeltaChip('Clicks', selection.deltas.clicks) : buildEntityDeltaChip(selection.deltas.profileVisitCost !== null ? 'CPV' : 'CPC', costDelta, true),
    ].filter((chip): chip is NonNullable<InsightCardViewModel['chips']>[number] => Boolean(chip)),
    entity: selection,
    evidence: [buildCompiledRowDeclineReason(selection)],
    id: `traffic-declining:${selection.key}`,
    metricLabel,
    metricValue,
    reportRange,
    shortWhy: isWastedSpend ? 'Spend is not turning into attributed revenue.' : isCreativeFatigue ? 'CPC rose while CTR fell.' : 'Traffic result is weakening.',
    title: isWastedSpend ? 'Spend wasting' : isCreativeFatigue ? 'Creative / traffic fatigue' : 'Traffic slipping',
    type: isWastedSpend ? 'sales-worst' : 'traffic-worst',
    verdict: buildDecliningVerdict(selection),
  });
}

function buildEmergingCard(selection: CompiledInsightEntity | undefined, response: InsightsResponse | null, reportRange: InsightsResponse['range']) {
  if (!selection) return null;
  const neededDays = daysNeededForFirmDecision(selection, response);

  return buildCompiledCard({
    actionLabel: 'Keep live, recheck',
    actionType: 'wait',
    chips: [
      buildEntityDeltaChip('Profile visits', selection.deltas.profileVisits),
      buildEntityDeltaChip('CPV', selection.deltas.profileVisitCost, true),
    ].filter((chip): chip is NonNullable<InsightCardViewModel['chips']>[number] => Boolean(chip)),
    entity: selection,
    evidence: ['Early signal needs more proof'],
    id: `traffic-emerging:${selection.key}`,
    metricLabel: neededDays ? 'more needed' : 'early signal',
    metricValue: neededDays ? `${neededDays} ${neededDays === 1 ? 'day' : 'days'}` : formatCount(selection.audienceResults || selection.clicks || 0, 0),
    reportRange,
    shortWhy: 'Promising, but not proven enough to scale.',
    title: 'Emerging, not scale-ready',
    type: 'traffic-emerging',
    verdict: 'Good early signal, not enough proof to scale.',
  });
}

function buildSalesLeaderCard(selection: CompiledInsightEntity | undefined, reportRange: InsightsResponse['range']) {
  if (!selection || selection.revenue === null) return null;

  return buildCompiledCard({
    actionLabel: 'Keep live',
    actionType: 'keep-live',
    chips: [
      buildEntityDeltaChip('Revenue', selection.deltas.revenue),
      buildEntityDeltaChip('ROAS', selection.deltas.roas),
    ].filter((chip): chip is NonNullable<InsightCardViewModel['chips']>[number] => Boolean(chip)),
    entity: selection,
    evidence: ['Revenue attribution is strong enough for a sales read'],
    id: `sales-leader:${selection.key}`,
    metricLabel: 'attributed revenue',
    metricValue: formatMoney(selection.revenue, selection.currency),
    reportRange,
    shortWhy: 'Most reliably attributed revenue.',
    title: 'Sales leader',
    type: 'sales-impact-leader',
    verdict: 'Most reliably attributed revenue in this window.',
  });
}

function buildMessageLeaderCard(selection: CompiledInsightEntity | undefined, reportRange: InsightsResponse['range']) {
  if (!selection || selection.messages === null) return null;

  return buildCompiledCard({
    actionLabel: 'Keep live',
    actionType: 'keep-live',
    entity: selection,
    evidence: ['Messages are connected for this item'],
    id: `message-leader:${selection.key}`,
    metricLabel: selection.costPerMessage !== null ? `at ${formatMoney(selection.costPerMessage, selection.currency)}/message` : 'messages',
    metricValue: formatCount(selection.messages, 0),
    reportRange,
    shortWhy: 'Highest message volume.',
    title: 'Messages leader',
    type: 'message-impact-leader',
    verdict: 'Most conversations in this window.',
  });
}

function buildLearningCard(rows: InsightRowViewModel[], response: InsightsResponse | null): InsightCardViewModel | null {
  const learningRows = rows.filter((row) => !row.isNested && (row.status === 'learning' || row.status === 'emerging'));
  if (learningRows.length === 0) {
    return null;
  }

  const recheckDays = response?.accountDecisionSummary?.recheckInDays;
  const verdict = recheckDays
    ? `No scale move yet. Recheck in ${recheckDays === 1 ? '1 day' : `${recheckDays} days`}.`
    : 'Not enough active days for firm budget moves.';

  return {
    actionLabel: 'Wait',
    actionType: 'wait',
    entityName: learningRows.length === 1 ? learningRows[0].name : `${learningRows.length} items`,
    entityType: learningRows.length === 1 ? learningRows[0].entityType : 'group',
    id: 'learning-summary',
    info: {
      shortWhy: 'Active days, spend, clicks, or result volume is still too low for a firm budget move.',
    },
    primaryMetric: { label: 'items', value: formatCount(learningRows.length, 0) },
    title: 'Still learning',
    type: 'learning',
    verdict: shortenVisibleText(verdict, 'Not enough active days for firm budget moves.'),
  };
}

function buildNoScaleMoveCard(entities: CompiledInsightEntity[], response: InsightsResponse | null): InsightCardViewModel | null {
  if (entities.length === 0) {
    return null;
  }

  const nonAccountEntities = entities.filter((entity) => entity.entityType !== 'account');
  const monitoredEntities = nonAccountEntities.length > 0 ? nonAccountEntities : entities;
  const activeDays = monitoredEntities
    .map((entity) => entity.activeDays)
    .filter((value): value is number => value !== null)
    .sort((left, right) => left - right)[0] ?? null;
  const hasLowActiveDays = activeDays !== null && activeDays < MIN_ACTIVE_DAYS_FOR_FIRM_DECISION;
  const topTrafficEntity = selectMaxEntity(monitoredEntities, (entity) => Math.max(entity.profileVisits || 0, entity.follows || 0, entity.audienceGrowth || 0, entity.clicks || 0));
  const bestCampaignIsWeakening = Boolean(topTrafficEntity?.isDeclining);
  const hasWeakening = bestCampaignIsWeakening || monitoredEntities.some((entity) => entity.isDeclining);
  const hasCostWorsening = monitoredEntities.some((entity) => (entity.deltas.profileVisitCost !== null && entity.deltas.profileVisitCost > 0) || (entity.deltas.clickCost !== null && entity.deltas.clickCost > 0));
  const attributionText = [
    response?.summary,
    response?.brief,
    ...(response?.sharedCaveats || []),
    ...(response?.accountDecisionSummary?.sharedCaveats || []),
    ...monitoredEntities.flatMap((entity) => [...(entity.insight.sharedCaveats || []), ...(entity.insight.trustExplanation?.caveats || [])]),
  ].join(' ');
  const hasRevenueAttributionGap = monitoredEntities.some((entity) => entity.revenueAttributionWeak)
    || /revenue attribution|attribution is weak|attribution is partial|revenue impact is not reliable/i.test(attributionText);
  const noScaleVerdict = hasLowActiveDays
    ? 'Not enough active days for a firm budget move.'
    : bestCampaignIsWeakening && hasRevenueAttributionGap
      ? 'Best campaign is weakening; revenue attribution is partial.'
      : bestCampaignIsWeakening && hasCostWorsening
        ? 'Best campaign is weakening; CPV/CPC worsened.'
        : hasWeakening && hasRevenueAttributionGap
          ? 'A leading campaign is weakening; revenue attribution is partial.'
          : hasCostWorsening
            ? 'CPV/CPC worsened; no clean scale candidate.'
          : hasWeakening
            ? 'Best volume/CPV exists, but trend is weakening.'
            : hasRevenueAttributionGap
              ? 'Revenue attribution is partial; no clean scale candidate.'
              : 'No campaign has strong performance and a stable trend.';
  const recheckDays = response?.accountDecisionSummary?.recheckInDays || 2;

  return {
    actionLabel: `Recheck in ${recheckDays === 1 ? '1 day' : `${recheckDays} days`}`,
    actionType: 'wait',
    chips: monitoredEntities.length > 1
      ? [{ direction: 'neutral', label: `${formatItemCount(monitoredEntities.length, 'item')} monitored`, sentiment: 'neutral' }]
      : undefined,
    id: 'no-scale-move',
    info: {
      shortWhy: hasLowActiveDays
        ? 'Active data days are below the firm budget-move threshold.'
        : 'No campaign has both strong performance and a stable or improving trend.',
    },
    primaryMetric: hasLowActiveDays
      ? { label: 'active data days', value: formatCount(activeDays, 0) }
      : { label: 'scale candidates', value: '0' },
    title: 'No scale move yet',
    type: 'learning',
    verdict: noScaleVerdict,
  };
}

export function buildActionCards(input: {
  entities: CompiledInsightEntity[];
  paymentsError: string | null;
  paymentsReportHref: string;
  paymentsResponse: PaymentsReportResponse | null;
  reportRange: InsightsResponse['range'];
  rows: InsightRowViewModel[];
  response: InsightsResponse | null;
  selections: CompiledInsightSelections;
}) {
  const mixedTrafficSelections = getMixedTrafficSelections(input.selections);
  const mixedTrafficCards = mixedTrafficSelections
    .map((selection) => buildMixedTrafficCard(selection, input.reportRange))
    .filter((card): card is InsightCardViewModel => Boolean(card));
  const hasScaleCandidate = Boolean(input.selections.scaleCandidate);
  const suppressEfficiencyCard = Boolean(input.selections.trafficEfficiency?.entity.isDeclining)
    || mixedTrafficSelections.some((selection) => sameCompiledEntity(selection.entity, input.selections.trafficEfficiency?.entity));
  const suppressImpactCard = mixedTrafficSelections.some((selection) => sameCompiledEntity(selection.entity, input.selections.trafficImpact?.entity));
  const suppressDecliningCard = mixedTrafficSelections.some((selection) => sameCompiledEntity(selection.entity, input.selections.declining));
  const suppressEmerging = sameCompiledEntity(input.selections.emerging, input.selections.trafficEfficiency?.entity)
    || mixedTrafficSelections.some((selection) => sameCompiledEntity(selection.entity, input.selections.emerging));

  return [
    buildTrackingCard(input.selections.trackingIssue, input.reportRange),
    buildScaleCard(input.selections.scaleCandidate, input.reportRange),
    suppressEfficiencyCard ? null : buildTrafficEfficiencyCard(input.selections.trafficEfficiency, input.selections.scaleCandidate, input.reportRange),
    ...mixedTrafficCards,
    suppressImpactCard ? null : buildTrafficImpactCard(input.selections.trafficImpact, input.reportRange),
    suppressDecliningCard ? null : buildDecliningCard(input.selections.declining, input.reportRange),
    suppressEmerging ? null : buildEmergingCard(input.selections.emerging, input.response, input.reportRange),
    buildSalesLeaderCard(input.selections.salesLeader, input.reportRange),
    buildMessageLeaderCard(input.selections.messageLeader, input.reportRange),
    hasScaleCandidate ? null : buildNoScaleMoveCard(input.entities, input.response),
    hasScaleCandidate ? buildLearningCard(input.rows, input.response) : null,
    buildRevenueCard(input.paymentsResponse, input.paymentsError, input.paymentsReportHref),
  ].filter((card): card is InsightCardViewModel => Boolean(card));
}
