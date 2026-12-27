import type { InsightQueueActionLabel, InsightRowMetricKey, InsightRowMetricTrend, InsightRowStatus, InsightRowViewModel } from '../../components/insights/CommandCenter';
import { formatCount, formatMoney, formatNumber } from '../formatters';
import {
  buildInsightCardAction,
  buildInsightEvidenceSummary,
  buildInsightReportHref,
  filterPrimaryInsightSignals,
  formatInsightScope,
  getInsightConfidencePresentation,
  getInsightPriorityPresentation,
  getInsightReportCtaLabel,
  getInsightStatusLabel,
} from '../insightsPresentation';
import { percentChange } from '../percentChange';
import type { InsightItem, InsightsResponse } from '../types';
import {
  type CompiledInsightEntity,
  type CompiledInsightSelections,
  derivedCostPerResult,
  formatSignedPercent,
  MIN_ACTIVE_DAYS_FOR_FIRM_DECISION,
  MIN_AUDIENCE_RESULTS_FOR_DECISION,
  MIN_CLICKS_FOR_DECISION,
  MIN_MEANINGFUL_SPEND,
  type TrafficEfficiencyMetric,
} from './compiledInsight';
import { firstNonEmpty, firstRuntimeMetricBaseline, firstRuntimeMetricDelta, metricBaseline, shortenVisibleText, uniqueNonEmptyStrings } from './insightMetrics';
import {
  buildCompiledRowDeclineReason,
  duplicateRollupBadge,
  type DuplicateRollupRelationship,
  getDuplicateRollupRelationship,
  isCreativeTrafficFatigue,
  orderDuplicateRollupEntities,
  sameCompiledEntity,
  trafficEfficiencyLabel,
  trafficImpactLabel,
} from './selections';

function resolveCompiledRowStatus(entity: CompiledInsightEntity, selections: CompiledInsightSelections): InsightRowStatus {
  if (entity.isTrackingIssue) return 'data-issue';
  if (entity.insight.context?.deliveryStatus === 'paused') return 'paused';
  if (entity.isDeclining) {
    if (!entity.hasFirmDecline) return 'weakening';
    return entity.insight.type === 'traffic_without_results' || entity.insight.type === 'traffic_quality_issue' || entity.insight.type === 'wasted_spend' ? 'problem' : 'declining';
  }
  if (sameCompiledEntity(entity, selections.scaleCandidate)) return 'rising';
  if (entity.isEmerging) return 'emerging';
  if (entity.isLearning) return 'learning';
  if (sameCompiledEntity(entity, selections.trafficEfficiency?.entity) || sameCompiledEntity(entity, selections.trafficImpact?.entity)) return 'winning';
  if (entity.insight.type === 'scaling_opportunity') return 'rising';
  if (entity.insight.comparativeState === 'confirmed_leader' || entity.insight.comparativeState === 'provisional_leader') return 'winning';
  return 'watch';
}

const recommendationLabels: Record<NonNullable<InsightsResponse['primaryRecommendation']>['action'], InsightQueueActionLabel> = {
  pause: 'Pause',
  reduce_budget: 'Hold / review',
  refresh_creative: 'Review creative',
  wait: 'Wait',
  monitor: 'Watch',
  increase_budget: 'Scale',
  investigate: 'Review',
  validate: 'Review tracking',
};

function resolveCompiledRowActionLabel(
  entity: CompiledInsightEntity,
  status: InsightRowStatus,
  recommendation?: InsightsResponse['primaryRecommendation'],
): InsightQueueActionLabel {
  if (recommendation?.id === entity.insight.id) return recommendationLabels[recommendation.action];
  if (status === 'data-issue') return 'Review tracking';
  if (status === 'learning') return 'Wait';
  if (status === 'emerging') return 'Keep live, recheck';
  if (status === 'winning') return 'Keep live';
  if (status === 'rising') return entity.isScaleCandidate ? 'Scale' : 'Hold';
  if (status === 'weakening' || status === 'declining') return isCreativeTrafficFatigue(entity) ? 'Review creative' : 'Hold, do not scale';
  if (status === 'problem') return /pause/i.test(entity.insight.action || entity.insight.narrative?.primaryAction || '') ? 'Pause candidate' : 'Review';
  if (status === 'paused') return 'Watch';

  switch (entity.insight.operatorAction) {
    case 'scale_budget_cautiously':
    case 'test_small_budget_increase':
      return 'Scale';
    case 'reduce_budget':
    case 'pause_campaign':
      return 'Pause candidate';
    case 'investigate_tracking':
      return 'Review tracking';
    case 'fix_landing_page':
      return 'Review';
    case 'refresh_creative':
      return 'Review creative';
    case 'monitor_cpa_roas':
      return 'Review';
    case 'keep_learning_until_min_days':
    case 'recheck_in_2_days':
    case 'do_not_scale_yet':
      return 'Wait';
    case 'hold_budget_flat':
    case 'compare_primary_kpi':
    case 'pause_only_if_efficiency_breaks':
    case 'rotate_creative_if_ctr_or_cpc_worsens':
    case 'split_winner_vs_challenger':
      return 'Hold';
    default:
      return 'Watch';
  }
}

function buildCompiledLearningReason(entity: CompiledInsightEntity, _response: InsightsResponse | null) {
  if (entity.activeDays !== null && entity.activeDays < MIN_ACTIVE_DAYS_FOR_FIRM_DECISION) {
    return `Only ${formatCount(entity.activeDays, 0)} active ${entity.activeDays === 1 ? 'day' : 'days'}`;
  }

  if (entity.clicks !== null && entity.clicks < MIN_CLICKS_FOR_DECISION) {
    return `Needs ${formatCount(MIN_CLICKS_FOR_DECISION - entity.clicks, 0)} more clicks`;
  }

  if ((entity.audienceResults || 0) < MIN_AUDIENCE_RESULTS_FOR_DECISION) {
    return 'Result volume too low';
  }

  if (entity.spend !== null && entity.spend < MIN_MEANINGFUL_SPEND) {
    return 'Spend too low for decision';
  }

  return 'Needs more signal';
}

function isUnsupportedEfficiencyWeaknessText(value: string | null | undefined) {
  const text = value || '';
  return /\b(?:early\s+)?efficiency is weak\b/i.test(text)
    && !/\b(?:benchmark|baseline|historical|account average|account avg|account-average)\b/i.test(text);
}

function isGenericRowText(value: string | null | undefined) {
  return /revenue attribution|revenue impact is not reliable|evaluated on audience efficiency|directional guidance|more data lands|treat(?:ed)? as firm|the other on .* may relate/i.test(value || '')
    || isUnsupportedEfficiencyWeaknessText(value);
}

function isLowValueEvidenceText(value: string | null | undefined) {
  return /^(?:profile visits|instagram profile visits|clicks|impressions|spend|revenue|roas|cpc|cpv|cost per profile visit|followers|messages|conversions)\s+(?:is|are|was|were|reached)\s+(?:[A-Z]{3}\s*)?[-€$£\d.,x%\s]+\.?$/i.test(value?.trim() || '');
}

function buildEarlyTrafficEfficiencyEvidence(metric: TrafficEfficiencyMetric) {
  if (metric === 'profileVisitCost') return 'Best CPV among current campaigns, but still early.';
  if (metric === 'followCost') return 'Best cost per follow among current campaigns, but still early.';
  return 'Best CPC among current campaigns, but still early.';
}

function buildEarlyTrafficEfficiencyResultEvidence(entity: CompiledInsightEntity, metric: TrafficEfficiencyMetric) {
  if (metric === 'profileVisitCost' && entity.profileVisits !== null) {
    return entity.clicks !== null
      ? `Generated ${formatCount(entity.profileVisits, 0)} profile visits from ${formatCount(entity.clicks, 0)} clicks.`
      : `Generated ${formatCount(entity.profileVisits, 0)} profile visits.`;
  }

  if (metric === 'followCost' && entity.follows !== null) {
    return entity.clicks !== null
      ? `Generated ${formatCount(entity.follows, 0)} followers from ${formatCount(entity.clicks, 0)} clicks.`
      : `Generated ${formatCount(entity.follows, 0)} followers.`;
  }

  if (metric === 'clickCost' && entity.clicks !== null) {
    return `Generated ${formatCount(entity.clicks, 0)} clicks.`;
  }

  return null;
}

function buildEarlyActiveDaysEvidence(entity: CompiledInsightEntity) {
  if (entity.activeDays === null) return null;
  return `Only ${formatCount(entity.activeDays, 0)} active ${entity.activeDays === 1 ? 'day' : 'days'}.`;
}

function buildCompiledRowReason(entity: CompiledInsightEntity, selections: CompiledInsightSelections, response: InsightsResponse | null, status: InsightRowStatus) {
  if (status === 'data-issue') {
    return entity.clicks === 0 || entity.clicks === null ? 'No clicks reported' : 'Reporting stopped';
  }

  if (entity.isDeclining) {
    const isTrafficImpactLeader = sameCompiledEntity(entity, selections.trafficImpact?.entity);
    const isTrafficEfficiencyLeader = sameCompiledEntity(entity, selections.trafficEfficiency?.entity);
    if (isTrafficImpactLeader && isTrafficEfficiencyLeader) {
      return `Best volume and ${selections.trafficEfficiency ? trafficEfficiencyLabel(selections.trafficEfficiency.metric) : 'efficiency'}, but weakening`;
    }
    if (isTrafficImpactLeader) {
      return 'Largest volume, but weakening';
    }
    if (isTrafficEfficiencyLeader) {
      return `Best ${selections.trafficEfficiency ? trafficEfficiencyLabel(selections.trafficEfficiency.metric) : 'efficiency'}, but weakening`;
    }
  }

  if (status === 'declining' || status === 'problem' || status === 'weakening') {
    return buildCompiledRowDeclineReason(entity);
  }

  if (sameCompiledEntity(entity, selections.scaleCandidate)) {
    return 'Ready for small scale test';
  }

  if (sameCompiledEntity(entity, selections.trafficEfficiency?.entity)) {
    const metricLabel = selections.trafficEfficiency ? trafficEfficiencyLabel(selections.trafficEfficiency.metric) : 'efficiency';
    return entity.isEmerging || entity.isLearning || entity.isEarlyWindow ? `Best early ${metricLabel}` : `Best ${metricLabel}`;
  }

  if (sameCompiledEntity(entity, selections.trafficImpact?.entity) && selections.trafficImpact) {
    return `Largest ${trafficImpactLabel(selections.trafficImpact.metric)} volume`;
  }

  if (status === 'emerging') {
    return buildCompiledLearningReason(entity, response) || 'Good early traffic efficiency';
  }

  if (status === 'learning') {
    return buildCompiledLearningReason(entity, response);
  }

  if (sameCompiledEntity(entity, selections.salesLeader)) {
    return 'Most attributed revenue';
  }

  if (sameCompiledEntity(entity, selections.messageLeader)) {
    return 'Most messages';
  }

  return shortenVisibleText(firstNonEmpty([
    buildInsightEvidenceSummary(entity.insight),
    entity.insight.priority?.summary,
    entity.insight.signalReason,
    entity.insight.whatHappened,
  ].filter((value) => !isGenericRowText(value))), 'Watch next complete window');
}

function buildCompiledKeyNumbers(entity: CompiledInsightEntity): InsightRowViewModel['detail']['keyNumbers'] {
  return [
    entity.activeDays !== null ? { label: 'Active days', value: formatCount(entity.activeDays, 0) } : null,
    entity.spend !== null ? { label: 'Spend', value: formatMoney(entity.spend, entity.currency) } : null,
    entity.clicks !== null ? { label: 'Clicks', value: formatCount(entity.clicks, 0) } : null,
    entity.clickCost !== null ? { label: 'CPC', value: formatMoney(entity.clickCost, entity.currency) } : null,
    entity.ctr !== null ? { label: 'CTR', value: `${formatNumber(entity.ctr, 2)}%` } : null,
    entity.profileVisits !== null ? { label: 'Profile visits', value: formatCount(entity.profileVisits, 0) } : null,
    entity.profileVisitCost !== null ? { label: 'CPV', value: formatMoney(entity.profileVisitCost, entity.currency) } : null,
    entity.follows !== null ? { label: 'Followers', value: formatCount(entity.follows, 0) } : null,
    entity.followCost !== null ? { label: 'Cost per follow', value: formatMoney(entity.followCost, entity.currency) } : null,
    entity.messages !== null ? { label: 'Messages', value: formatCount(entity.messages, 0) } : null,
    entity.costPerMessage !== null ? { label: 'Cost/message', value: formatMoney(entity.costPerMessage, entity.currency) } : null,
    entity.revenue !== null ? { label: entity.isRevenueReliable ? 'Attributed revenue' : 'Reported revenue', value: formatMoney(entity.revenue, entity.currency) } : null,
    entity.roas !== null ? { label: 'ROAS', value: `${formatNumber(entity.roas, 2)}x` } : null,
  ].filter((item): item is { label: string; value: string } => Boolean(item)).slice(0, 10);
}

function buildRowMetricTrend(input: {
  baseline: number | null;
  current: number | null;
  delta: number | null;
  formatValue: (value: number) => string;
  lowerIsBetter?: boolean;
}): InsightRowMetricTrend | undefined {
  if (input.current === null || input.baseline === null) {
    return undefined;
  }

  const delta = input.delta ?? percentChange(input.current, input.baseline) ?? null;
  if (input.current === input.baseline && delta === null) {
    return undefined;
  }

  const sentiment = delta === null || delta === 0
    ? 'neutral'
    : input.lowerIsBetter
      ? delta < 0 ? 'positive' : 'negative'
      : delta > 0 ? 'positive' : 'negative';

  return {
    currentValue: input.formatValue(input.current),
    percentChange: delta !== null ? formatSignedPercent(delta) : undefined,
    previousValue: input.formatValue(input.baseline),
    sentiment,
  };
}

function buildCompiledRowMetricTrends(entity: CompiledInsightEntity): InsightRowViewModel['metricTrends'] {
  const insight = entity.insight;
  const baselineSpend = metricBaseline(insight, 'spend');
  const baselineClicks = metricBaseline(insight, 'clicks');
  const baselineFollows = metricBaseline(insight, 'instagramFollows');
  const baselineProfileVisits = metricBaseline(insight, 'instagramProfileVisits');
  const messageMetricNames = ['messages', 'conversations', 'messengerConversations', 'messageConversations'];
  const costPerMessageMetricNames = ['costPerMessage', 'costPerConversation', 'costPerMessagingConversation'];
  const baselineMessages = firstRuntimeMetricBaseline(insight, messageMetricNames);
  const trends: Partial<Record<InsightRowMetricKey, InsightRowMetricTrend>> = {};
  const money = (value: number) => formatMoney(value, entity.currency);
  const count = (value: number) => formatCount(value, 0);
  const addTrend = (key: InsightRowMetricKey, trend: InsightRowMetricTrend | undefined) => {
    if (trend) {
      trends[key] = trend;
    }
  };

  addTrend('messages', buildRowMetricTrend({
    baseline: baselineMessages,
    current: entity.messages,
    delta: firstRuntimeMetricDelta(insight, messageMetricNames),
    formatValue: count,
  }));
  addTrend('profileVisits', buildRowMetricTrend({
    baseline: baselineProfileVisits,
    current: entity.profileVisits,
    delta: entity.deltas.profileVisits,
    formatValue: count,
  }));
  addTrend('follows', buildRowMetricTrend({
    baseline: baselineFollows,
    current: entity.follows,
    delta: entity.deltas.follows,
    formatValue: count,
  }));
  addTrend('clicks', buildRowMetricTrend({
    baseline: baselineClicks,
    current: entity.clicks,
    delta: entity.deltas.clicks,
    formatValue: count,
  }));
  addTrend('spend', buildRowMetricTrend({
    baseline: baselineSpend,
    current: entity.spend,
    delta: entity.deltas.spend,
    formatValue: money,
    lowerIsBetter: true,
  }));
  addTrend('costPerMessage', buildRowMetricTrend({
    baseline: derivedCostPerResult(firstRuntimeMetricBaseline(insight, costPerMessageMetricNames), baselineSpend, baselineMessages),
    current: entity.costPerMessage,
    delta: firstRuntimeMetricDelta(insight, costPerMessageMetricNames),
    formatValue: money,
    lowerIsBetter: true,
  }));
  addTrend('profileVisitCost', buildRowMetricTrend({
    baseline: derivedCostPerResult(metricBaseline(insight, 'costPerInstagramProfileVisit'), baselineSpend, baselineProfileVisits),
    current: entity.profileVisitCost,
    delta: entity.deltas.profileVisitCost,
    formatValue: money,
    lowerIsBetter: true,
  }));
  addTrend('followCost', buildRowMetricTrend({
    baseline: derivedCostPerResult(metricBaseline(insight, 'costPerInstagramFollow'), baselineSpend, baselineFollows),
    current: entity.followCost,
    delta: entity.deltas.followCost,
    formatValue: money,
    lowerIsBetter: true,
  }));
  addTrend('clickCost', buildRowMetricTrend({
    baseline: derivedCostPerResult(metricBaseline(insight, 'cpc'), baselineSpend, baselineClicks),
    current: entity.clickCost,
    delta: entity.deltas.clickCost,
    formatValue: money,
    lowerIsBetter: true,
  }));
  addTrend('roas', buildRowMetricTrend({
    baseline: metricBaseline(insight, 'roas'),
    current: entity.roas,
    delta: entity.deltas.roas,
    formatValue: (value) => `${formatNumber(value, 2)}x`,
  }));

  return Object.keys(trends).length > 0 ? trends : undefined;
}

function buildCompiledRowActionText(entity: CompiledInsightEntity, actionLabel: InsightQueueActionLabel, status: InsightRowStatus) {
  if (status === 'data-issue') return 'Review tracking and connection before judging campaign performance.';
  if (actionLabel === 'Scale') return 'Test a small budget increase and check the next complete window.';
  if (actionLabel === 'Keep live') return 'Keep live at current budget; do not scale until the next check confirms it.';
  if (actionLabel === 'Keep live, recheck') return 'Keep live at current budget and recheck after the next complete data window.';
  if (actionLabel === 'Hold, do not scale') return 'Hold current budget and do not scale until the weakening signal recovers.';
  if (actionLabel === 'Hold / review') return 'Hold budget and review the traffic drop or cost increase.';
  if (actionLabel === 'Review creative') return 'Review creative, hook, and audience response before changing budget.';
  if (actionLabel === 'Recheck') return 'Recheck after the next complete data window.';
  if (actionLabel === 'Wait') return 'Wait for enough active days, clicks, or result volume before moving budget.';
  if (actionLabel === 'Pause' || actionLabel === 'Pause candidate') return 'Pause only if the next check does not recover.';
  if (actionLabel === 'Review') return 'Review the campaign setup and recent changes.';

  return buildInsightCardAction(entity.insight);
}

function buildCompiledWhatWouldChangeThis(entity: CompiledInsightEntity, status: InsightRowStatus) {
  const trustExplanation = entity.insight.trustExplanation || entity.insight.narrative?.trustExplanation || null;
  if (trustExplanation?.whatWouldChangeThis) {
    return trustExplanation.whatWouldChangeThis;
  }

  if (status === 'data-issue') {
    return 'Fresh clicks or result data in the next complete window would move this back into performance review.';
  }

  if (status === 'learning' || status === 'emerging') {
    return 'At least 3 active days plus enough clicks or audience results would make this decision-ready.';
  }

  if (status === 'declining' || status === 'problem' || status === 'weakening') {
    return 'Profile visits recovering or CPV/CPC returning near the prior window would remove the hold.';
  }

  return entity.insight.nextCheckReason || undefined;
}

function buildCompiledRowCaveat(entity: CompiledInsightEntity, response: InsightsResponse | null) {
  return firstNonEmpty([
    ...(entity.insight.trustExplanation?.caveats || []),
    ...(entity.insight.narrative?.trustExplanation?.caveats || []),
    ...(entity.insight.sharedCaveats || []),
    ...(response?.sharedCaveats || []),
  ].filter((value) => !isGenericRowText(value))) || undefined;
}

function buildCompiledRelatedChange(entity: CompiledInsightEntity) {
  const relatedChange = entity.insight.relatedChanges?.find((change) => (
    change.relevanceScore >= 0.7
    && change.relationship !== 'not_relevant'
    && change.influence !== 'unlikely_related'
    && !isGenericRowText(change.summary)
  ));

  return relatedChange?.summary;
}

function normalizeDetailTextKey(value: string | null | undefined) {
  return (value || '').trim().replace(/[.!?]+$/, '').toLowerCase();
}

function uniqueDetailStrings(values: Array<string | null | undefined>, limit = 4) {
  const seen = new Set<string>();
  const uniqueValues: string[] = [];

  values.forEach((value) => {
    const trimmedValue = value?.trim();
    const key = normalizeDetailTextKey(trimmedValue);
    if (!trimmedValue || !key || seen.has(key)) {
      return;
    }

    seen.add(key);
    uniqueValues.push(trimmedValue);
  });

  return uniqueValues.slice(0, limit);
}

function hasPurchaseConversionSignal(entity: CompiledInsightEntity) {
  const primaryGoal = entity.insight.context?.primaryGoal;
  return (entity.conversions || 0) > 0 && (
    entity.isRevenueReliable
    || (entity.revenue || 0) > 0
    || entity.insight.attributionMode === 'revenue_attributed'
    || primaryGoal === 'profit'
    || primaryGoal === 'purchases'
    || primaryGoal === 'leads'
  );
}

function metricSpecificResultPhrase(entity: CompiledInsightEntity) {
  const contributorMetric = String(entity.insight.contributor?.metric || '');
  if (contributorMetric === 'instagramProfileVisits') return 'profile visits';
  if (contributorMetric === 'clicks') return 'clicks';
  if (contributorMetric === 'instagramFollows') return 'audience results';
  if (contributorMetric === 'conversions') return hasPurchaseConversionSignal(entity) ? 'conversions' : 'reported results';

  if ((entity.profileVisits || 0) > 0) return 'profile visits';
  if ((entity.clicks || 0) > 0) return 'clicks';
  if ((entity.follows || 0) > 0 || (entity.audienceGrowth || 0) > 0) return 'audience results';
  if ((entity.conversions || 0) > 0) return hasPurchaseConversionSignal(entity) ? 'conversions' : 'reported results';
  return 'reported results';
}

function normalizeDetailMetricWording(entity: CompiledInsightEntity, value: string | null | undefined) {
  if (!value) {
    return undefined;
  }

  return value.replace(/\b[Mm]ost conversions came from\b/g, (match) => {
    const phrase = metricSpecificResultPhrase(entity);
    return match.startsWith('M') ? `Most ${phrase} came from` : `most ${phrase} came from`;
  });
}

function buildInsightDetailTextKeys(insight: InsightItem) {
  const trustExplanation = insight.trustExplanation || insight.narrative?.trustExplanation || null;
  return new Set(uniqueNonEmptyStrings([
    insight.whatHappened,
    insight.why,
    insight.action,
    insight.narrative?.mainDiagnosis,
    insight.narrative?.primaryAction,
    ...(insight.narrative?.supportingSignals || []),
    ...(trustExplanation?.evidence || []),
    trustExplanation?.why,
  ]).map(normalizeDetailTextKey));
}

function buildAdSetSpecificEvidence(entity: CompiledInsightEntity, campaign: CompiledInsightEntity, sources: Array<string | null | undefined>) {
  const campaignTextKeys = buildInsightDetailTextKeys(campaign.insight);
  return uniqueDetailStrings(sources.map((value) => normalizeDetailMetricWording(entity, value)).filter((value) => {
    const textKey = normalizeDetailTextKey(value);
    return textKey
      && !campaignTextKeys.has(textKey)
      && !isGenericRowText(value)
      && !isLowValueEvidenceText(value);
  }), 2);
}

function buildCompiledRowDetail(entity: CompiledInsightEntity, response: InsightsResponse, showAccountContext: boolean, input: { actionLabel: InsightQueueActionLabel; duplicateRelationship?: DuplicateRollupRelationship | null; earlyTrafficEfficiencyMetric?: TrafficEfficiencyMetric; reason: string; status: InsightRowStatus }): InsightRowViewModel['detail'] {
  const insight = entity.insight;
  const trustExplanation = insight.trustExplanation || insight.narrative?.trustExplanation || null;
  const priority = getInsightPriorityPresentation(insight);
  const confidence = getInsightConfidencePresentation(insight.confidence);
  const narrativeSignals = filterPrimaryInsightSignals(insight, insight.narrative?.supportingSignals || trustExplanation?.evidence || []);
  const reportHref = buildInsightReportHref(insight, response.range);
  const evidenceSources = input.earlyTrafficEfficiencyMetric
    ? [
        buildEarlyTrafficEfficiencyEvidence(input.earlyTrafficEfficiencyMetric),
        buildEarlyTrafficEfficiencyResultEvidence(entity, input.earlyTrafficEfficiencyMetric),
        buildEarlyActiveDaysEvidence(entity),
        ...narrativeSignals,
        ...(trustExplanation?.evidence || []),
        insight.whatHappened,
      ]
    : [
        ...narrativeSignals,
        ...(trustExplanation?.evidence || []),
        insight.whatHappened,
        insight.why,
      ];

  if (input.duplicateRelationship?.role === 'adSetDriver') {
    const campaign = input.duplicateRelationship.counterpart;
    const adSetEvidence = buildAdSetSpecificEvidence(entity, campaign, [
      ...narrativeSignals,
      ...(trustExplanation?.evidence || []),
      insight.whatHappened,
      insight.why,
    ]);

    return {
      caveat: buildCompiledRowCaveat(entity, response),
      confidence: priority.confidenceLabel || confidence.label,
      evidence: uniqueDetailStrings([...adSetEvidence, `Nested under ${campaign.name}`, 'Metrics match the campaign summary'], 4),
      keyNumbers: buildCompiledKeyNumbers(entity),
      nextStep: `Use ${campaign.name} for the top-level decision unless this ad set starts diverging.`,
      relatedChange: buildCompiledRelatedChange(entity),
      reportLinks: [{ label: getInsightReportCtaLabel(insight), href: reportHref }],
      verdict: 'Ad set driver under campaign summary.',
      whatWouldChangeThis: 'Ad-set-specific metric divergence or setup evidence would make this a separate decision driver.',
      why: `This ad set mirrors ${campaign.name}, so it is nested instead of counted as another top decision.`,
    };
  }

  const evidence = uniqueDetailStrings(
    evidenceSources
      .map((value) => normalizeDetailMetricWording(entity, value))
      .filter((value) => !isGenericRowText(value) && !isLowValueEvidenceText(value)),
    input.earlyTrafficEfficiencyMetric ? 3 : 4,
  );

  return {
    caveat: buildCompiledRowCaveat(entity, response),
    confidence: priority.confidenceLabel || confidence.label,
    evidence,
    expectedOutcome: trustExplanation?.expectedOutcome || undefined,
    keyNumbers: buildCompiledKeyNumbers(entity),
    missingEvidence: trustExplanation?.missingEvidence.find((item) => item.trim() && !isGenericRowText(item)) || undefined,
    nextStep: buildCompiledRowActionText(entity, input.actionLabel, input.status),
    relatedChange: buildCompiledRelatedChange(entity),
    reportLinks: [{ label: getInsightReportCtaLabel(insight), href: reportHref }],
    verdict: input.earlyTrafficEfficiencyMetric
      ? 'Not enough proof to scale yet.'
      : input.status === 'data-issue'
      ? 'Reporting stopped.'
      : input.status === 'weakening'
        ? 'Weakening signal.'
        : input.status === 'learning' || input.status === 'emerging'
          ? 'Not enough proof to scale yet.'
          : firstNonEmpty([
              insight.narrative?.mainDiagnosis,
              getInsightStatusLabel(insight),
              formatInsightScope(insight, { showAccountContext }),
            ]) || undefined,
    whatWouldChangeThis: buildCompiledWhatWouldChangeThis(entity, input.status),
    why: normalizeDetailMetricWording(entity, input.reason),
  };
}

export function buildInsightRows(entities: CompiledInsightEntity[], response: InsightsResponse, selections: CompiledInsightSelections, showAccountContext: boolean) {
  return orderDuplicateRollupEntities(entities, Boolean(response.provenance)).map((entity) => {
    const status = resolveCompiledRowStatus(entity, selections);
    const actionLabel = resolveCompiledRowActionLabel(entity, status, response.provenance ? response.primaryRecommendation : null);
    const reason = normalizeDetailMetricWording(entity, buildCompiledRowReason(entity, selections, response, status)) || 'Watch next complete window';
    const duplicateRelationship = getDuplicateRollupRelationship(entity, entities);
    const duplicateBadge = duplicateRollupBadge(entity, entities);
    const earlyTrafficEfficiencyMetric = !entity.isDeclining && !sameCompiledEntity(entity, selections.scaleCandidate) && sameCompiledEntity(entity, selections.trafficEfficiency?.entity)
      && (entity.isEarlyWindow || entity.isEmerging || entity.isLearning)
      ? selections.trafficEfficiency?.metric
      : undefined;

    return {
      actionLabel,
      badges: duplicateBadge ? [duplicateBadge] : undefined,
      confidence: entity.confidence,
      detail: buildCompiledRowDetail(entity, response, showAccountContext, { actionLabel, duplicateRelationship, earlyTrafficEfficiencyMetric, reason, status }),
      entityType: entity.entityType,
      id: entity.insight.id,
      isNested: duplicateRelationship?.role === 'adSetDriver' || undefined,
      metrics: {
        clickCost: entity.clickCost !== null ? formatMoney(entity.clickCost, entity.currency) : undefined,
        costPerMessage: entity.costPerMessage !== null ? formatMoney(entity.costPerMessage, entity.currency) : undefined,
        clicks: entity.clicks !== null ? formatCount(entity.clicks, 0) : undefined,
        followCost: entity.followCost !== null ? formatMoney(entity.followCost, entity.currency) : undefined,
        follows: entity.follows !== null ? formatCount(entity.follows, 0) : undefined,
        messages: entity.messages !== null ? formatCount(entity.messages, 0) : undefined,
        profileVisits: entity.profileVisits !== null ? formatCount(entity.profileVisits, 0) : undefined,
        profileVisitCost: entity.profileVisitCost !== null ? formatMoney(entity.profileVisitCost, entity.currency) : undefined,
        revenue: entity.revenue !== null ? formatMoney(entity.revenue, entity.currency) : undefined,
        roas: entity.roas !== null ? `${formatNumber(entity.roas, 2)}x` : undefined,
        spend: entity.spend !== null ? formatMoney(entity.spend, entity.currency) : undefined,
      },
      metricTrends: buildCompiledRowMetricTrends(entity),
      name: entity.name,
      parentName: entity.parentName,
      platform: entity.platform,
      reason,
      reportHref: buildInsightReportHref(entity.insight, response.range),
      status,
    } satisfies InsightRowViewModel;
  });
}
