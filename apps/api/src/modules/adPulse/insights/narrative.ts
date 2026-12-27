import { compareInsightsByPriority } from './priority';
import { audienceEfficiencyAttributionCopy, shouldDeemphasizeRoasForContext } from './context';
import type { DailyInsight, InsightMetricName, InsightNarrative } from './types';

type NarrativeEntityLevel = DailyInsight['entityLevel'] | 'account_total';

export interface InsightEntityGroup {
  entityKey: string;
  entityLevel: NarrativeEntityLevel;
  entityId: string;
  entityName: string;
  insights: DailyInsight[];
}

const negativeInsightTypes = new Set<DailyInsight['type']>([
  'data_tracking_issue',
  'wasted_spend',
  'traffic_without_results',
  'funnel_mismatch',
  'performance_drop',
  'cost_increase',
  'engagement_drop',
  'traffic_quality_issue',
  'change_worsened',
]);

const positiveInsightTypes = new Set<DailyInsight['type']>([
  'scaling_opportunity',
  'positive_spike',
  'change_improved',
]);

const metricLabels: Partial<Record<InsightMetricName, string>> = {
  ctr: 'CTR',
  cpc: 'CPC',
  cpm: 'CPM',
  cpa: 'CPA',
  costPerInstagramFollow: 'cost per follow',
  costPerInstagramProfileVisit: 'cost per profile visit',
  roas: 'ROAS',
  conversionRate: 'conversion rate',
  conversions: 'conversions',
  clicks: 'clicks',
  instagramFollows: 'follows',
  instagramProfileVisits: 'profile visits',
  revenue: 'revenue',
  frequency: 'frequency',
};

function narrativeEntityLevel(insight: DailyInsight): NarrativeEntityLevel {
  return insight.entityLevel === 'account' && !insight.accountId ? 'account_total' : insight.entityLevel;
}

function entityKey(insight: DailyInsight): string {
  const level = narrativeEntityLevel(insight);
  const platform = insight.platform || 'all';
  const accountId = insight.accountId || 'all';

  if (level === 'adset') {
    return [level, platform, accountId, insight.parentCampaignId || 'no_campaign', insight.entityId].join(':');
  }

  return [level, platform, accountId, insight.entityId].join(':');
}

function normalized(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function cleanSentence(value: string | null | undefined): string {
  return (value || '').trim().replace(/[.]+$/, '');
}

function ensurePeriod(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return trimmed;
  }

  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function addUniqueSignal(signals: string[], seen: Set<string>, signal: string | null | undefined) {
  const cleanedSignal = cleanSentence(signal);
  if (!cleanedSignal) {
    return;
  }

  const key = normalized(cleanedSignal);
  if (seen.has(key)) {
    return;
  }

  seen.add(key);
  signals.push(cleanedSignal);
}

function formatPercent(value: number): string {
  const absoluteValue = Math.abs(value);
  const rounded = absoluteValue < 10
    ? Math.round(absoluteValue * 10) / 10
    : Math.round(absoluteValue);

  return `${rounded}%`;
}

function metricDelta(insight: DailyInsight, metric: InsightMetricName): number | null {
  return insight.metrics?.[metric]?.deltaPercentage ?? null;
}

function metricCurrent(insight: DailyInsight, metric: InsightMetricName): number | null {
  return insight.metrics?.[metric]?.current ?? null;
}

function addDeltaSignal(
  signals: string[],
  seen: Set<string>,
  insight: DailyInsight,
  metric: InsightMetricName,
  direction: 'up' | 'down',
  verb: string,
) {
  const delta = metricDelta(insight, metric);
  const label = metricLabels[metric];

  if (delta === null || !label) {
    return;
  }

  if (direction === 'up' && delta < 10) {
    return;
  }

  if (direction === 'down' && delta > -10) {
    return;
  }

  addUniqueSignal(signals, seen, `${label} ${verb} ${formatPercent(delta)}`);
}

function addZeroResultSignal(signals: string[], seen: Set<string>, insight: DailyInsight, preferAudienceMetric = false) {
  const spend = metricCurrent(insight, 'spend') || 0;
  if (spend <= 0) {
    return;
  }

  const metricPriority = preferAudienceMetric
    ? (['instagramProfileVisits', 'instagramFollows', 'conversions'] as const)
    : (['conversions', 'instagramFollows', 'instagramProfileVisits'] as const);
  const resultMetric = metricPriority
    .find((metric) => metricCurrent(insight, metric) !== null);

  if (!resultMetric || metricCurrent(insight, resultMetric) !== 0) {
    return;
  }

  addUniqueSignal(signals, seen, `Spend landed with no recorded ${metricLabels[resultMetric]}`);
}

function addTrackingSignals(signals: string[], seen: Set<string>, insight: DailyInsight) {
  const spend = metricCurrent(insight, 'spend') || 0;
  const impressions = metricCurrent(insight, 'impressions') || 0;
  const clicks = metricCurrent(insight, 'clicks') || 0;
  const conversions = metricCurrent(insight, 'conversions') || 0;

  if (spend > 0 && impressions === 0 && clicks === 0) {
    addUniqueSignal(signals, seen, 'Spend was recorded with no impressions or clicks');
  }

  if (clicks > 0 && conversions > clicks) {
    addUniqueSignal(signals, seen, 'Recorded conversions are higher than clicks');
  }
}

function addMetricSignals(signals: string[], seen: Set<string>, insight: DailyInsight, mainType: DailyInsight['type']) {
  const shouldUseAudienceEfficiencyRead = shouldDeemphasizeRoasForContext(insight.context);

  if (shouldUseAudienceEfficiencyRead) {
    addUniqueSignal(signals, seen, audienceEfficiencyAttributionCopy);
  }

  if (mainType === 'data_tracking_issue' || insight.type === 'data_tracking_issue') {
    addTrackingSignals(signals, seen, insight);
  }

  if (negativeInsightTypes.has(mainType)) {
    if (shouldUseAudienceEfficiencyRead) {
      addZeroResultSignal(signals, seen, insight, true);
      addDeltaSignal(signals, seen, insight, 'costPerInstagramProfileVisit', 'up', 'rose');
      addDeltaSignal(signals, seen, insight, 'costPerInstagramFollow', 'up', 'rose');
      addDeltaSignal(signals, seen, insight, 'instagramProfileVisits', 'down', 'fell');
      addDeltaSignal(signals, seen, insight, 'instagramFollows', 'down', 'fell');
      addDeltaSignal(signals, seen, insight, 'clicks', 'down', 'fell');
      addDeltaSignal(signals, seen, insight, 'cpc', 'up', 'rose');
      addDeltaSignal(signals, seen, insight, 'ctr', 'down', 'fell');
      addDeltaSignal(signals, seen, insight, 'conversionRate', 'down', 'fell');
      addDeltaSignal(signals, seen, insight, 'revenue', 'down', 'fell');
      addDeltaSignal(signals, seen, insight, 'frequency', 'up', 'rose');
      return;
    }

    addZeroResultSignal(signals, seen, insight);
    addDeltaSignal(signals, seen, insight, 'ctr', 'down', 'fell');
    addDeltaSignal(signals, seen, insight, 'cpc', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'cpm', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'cpa', 'up', 'worsened');
    addDeltaSignal(signals, seen, insight, 'costPerInstagramFollow', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'costPerInstagramProfileVisit', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'roas', 'down', 'fell');
    addDeltaSignal(signals, seen, insight, 'conversionRate', 'down', 'fell');
    addDeltaSignal(signals, seen, insight, 'conversions', 'down', 'fell');
    addDeltaSignal(signals, seen, insight, 'instagramFollows', 'down', 'fell');
    addDeltaSignal(signals, seen, insight, 'instagramProfileVisits', 'down', 'fell');
    addDeltaSignal(signals, seen, insight, 'revenue', 'down', 'fell');
    addDeltaSignal(signals, seen, insight, 'frequency', 'up', 'rose');
    return;
  }

  if (positiveInsightTypes.has(mainType)) {
    if (shouldUseAudienceEfficiencyRead) {
      addDeltaSignal(signals, seen, insight, 'costPerInstagramProfileVisit', 'down', 'improved');
      addDeltaSignal(signals, seen, insight, 'costPerInstagramFollow', 'down', 'improved');
      addDeltaSignal(signals, seen, insight, 'instagramProfileVisits', 'up', 'rose');
      addDeltaSignal(signals, seen, insight, 'instagramFollows', 'up', 'rose');
      addDeltaSignal(signals, seen, insight, 'clicks', 'up', 'rose');
      addDeltaSignal(signals, seen, insight, 'cpc', 'down', 'improved');
      addDeltaSignal(signals, seen, insight, 'ctr', 'up', 'rose');
      addDeltaSignal(signals, seen, insight, 'revenue', 'up', 'rose');
      return;
    }

    addDeltaSignal(signals, seen, insight, 'cpa', 'down', 'improved');
    addDeltaSignal(signals, seen, insight, 'costPerInstagramFollow', 'down', 'improved');
    addDeltaSignal(signals, seen, insight, 'costPerInstagramProfileVisit', 'down', 'improved');
    addDeltaSignal(signals, seen, insight, 'roas', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'conversions', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'instagramFollows', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'instagramProfileVisits', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'revenue', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'ctr', 'up', 'rose');
    addDeltaSignal(signals, seen, insight, 'cpc', 'down', 'improved');
  }
}

function compareNarrativeMain(left: DailyInsight, right: DailyInsight): number {
  if (left.type === 'data_tracking_issue' && right.type !== 'data_tracking_issue') {
    return -1;
  }

  if (right.type === 'data_tracking_issue' && left.type !== 'data_tracking_issue') {
    return 1;
  }

  return compareInsightsByPriority(left, right) || right.score - left.score || right.confidence - left.confidence;
}

function pickMainInsight(insights: DailyInsight[]): DailyInsight {
  return [...insights].sort(compareNarrativeMain)[0];
}

function mainDiagnosis(insight: DailyInsight): string {
  const entityName = insight.entityName || 'This entity';

  switch (insight.type) {
    case 'data_tracking_issue':
      if ((insight.metrics?.spend?.current || 0) > 0 && (insight.metrics?.impressions?.current || 0) === 0 && (insight.metrics?.clicks?.current || 0) === 0) {
        return `${entityName}: spend recorded but delivery metrics are zero.`;
      }

      if (insight.whatHappened.toLowerCase().includes('stopped reporting')) {
        return `${entityName} stopped reporting data.`;
      }

      if (
        insight.metrics?.conversions?.current !== null
        && insight.metrics?.conversions?.current !== undefined
        && (insight.metrics?.clicks?.current || 0) > 0
        && insight.metrics.conversions.current > (insight.metrics.clicks?.current || 0)
      ) {
        return `${entityName}: conversions exceed clicks.`;
      }

      return `${entityName} has a tracking issue.`;
    case 'engagement_drop':
      return `${entityName} is likely fatiguing.`;
    case 'wasted_spend':
      return `${entityName} is wasting spend.`;
    case 'traffic_without_results':
      return `${entityName} is getting traffic without enough results.`;
    case 'funnel_mismatch':
      return `${entityName} has a post-click bottleneck.`;
    case 'traffic_quality_issue':
      return `${entityName} has a traffic-quality issue.`;
    case 'performance_drop':
      return `${entityName} performance is slipping.`;
    case 'cost_increase':
      return `${entityName} costs are rising.`;
    case 'scaling_opportunity':
      return `${entityName} is a scale candidate.`;
    case 'positive_spike':
      return `${entityName} is showing a positive signal.`;
    case 'change_worsened':
      return `${entityName} worsened after a recent change.`;
    case 'change_improved':
      return `${entityName} improved after a recent change.`;
    case 'stable_performance':
      return `${entityName} is stable.`;
    case 'early_learning':
      return `${entityName} still needs more data.`;
    default:
      return insight.statusLabel ? `${entityName}: ${insight.statusLabel}.` : insight.whatHappened;
  }
}

function buildSupportingSignals(main: DailyInsight, relatedInsights: DailyInsight[]): string[] {
  const signals: string[] = [];
  const seen = new Set<string>();

  main.narrative?.supportingSignals.forEach((signal) => addUniqueSignal(signals, seen, signal));
  addMetricSignals(signals, seen, main, main.type);
  addUniqueSignal(signals, seen, main.signalReason);

  relatedInsights.forEach((insight) => {
    addMetricSignals(signals, seen, insight, main.type);
    addUniqueSignal(signals, seen, insight.signalReason);
    addUniqueSignal(signals, seen, insight.whatHappened);
  });

  if (signals.length === 0) {
    addUniqueSignal(signals, seen, main.whatHappened);
  }

  return signals.slice(0, 5);
}

function buildExplanation(main: DailyInsight, supportingSignals: string[]): string {
  const base = cleanSentence(main.why) || cleanSentence(main.whatHappened) || cleanSentence(main.priority?.summary);
  const support = supportingSignals.slice(0, 3).join(', ');

  if (!base) {
    return ensurePeriod(support || mainDiagnosis(main));
  }

  return support ? `${ensurePeriod(base)} ${ensurePeriod(support)}` : ensurePeriod(base);
}

function buildSuppressedInsightIds(main: DailyInsight, groupInsights: DailyInsight[]): string[] {
  const suppressedIds = new Set<string>();

  groupInsights.forEach((insight) => {
    if (insight.id !== main.id) {
      suppressedIds.add(insight.id);
    }

    insight.narrative?.suppressedInsightIds.forEach((id) => {
      if (id !== main.id) {
        suppressedIds.add(id);
      }
    });
  });

  return Array.from(suppressedIds);
}

function resolveEstimatedImpact(main: DailyInsight, groupInsights: DailyInsight[]): InsightNarrative['estimatedImpact'] {
  return main.financialImpactEstimate
    || groupInsights.find((insight) => insight.financialImpactEstimate)?.financialImpactEstimate
    || null;
}

export function groupInsightsByEntity(insights: DailyInsight[]): InsightEntityGroup[] {
  const groups = new Map<string, InsightEntityGroup>();

  insights.forEach((insight) => {
    const key = entityKey(insight);
    const existing = groups.get(key);

    if (existing) {
      existing.insights.push(insight);
      return;
    }

    groups.set(key, {
      entityKey: key,
      entityLevel: narrativeEntityLevel(insight),
      entityId: insight.entityId,
      entityName: insight.entityName,
      insights: [insight],
    });
  });

  return Array.from(groups.values());
}

export function buildInsightNarrative(group: InsightEntityGroup): InsightNarrative {
  if (group.insights.length === 0) {
    throw new Error('Cannot build an insight narrative without insights.');
  }

  const main = pickMainInsight(group.insights);
  const relatedInsights = group.insights.filter((insight) => insight.id !== main.id);
  const supportingSignals = buildSupportingSignals(main, relatedInsights);

  return {
    entityId: group.entityId,
    entityName: group.entityName,
    mainDiagnosis: mainDiagnosis(main),
    supportingSignals,
    primaryAction: main.action,
    confidence: main.confidence,
    estimatedImpact: resolveEstimatedImpact(main, group.insights),
    explanation: buildExplanation(main, supportingSignals),
    suppressedInsightIds: buildSuppressedInsightIds(main, group.insights),
  };
}

export function mergeRelatedInsights(insights: DailyInsight[]): DailyInsight[] {
  if (insights.length === 0) {
    return [];
  }

  const originalIndexById = new Map(insights.map((insight, index) => [insight.id, index]));

  return groupInsightsByEntity(insights)
    .map((group) => {
      const main = pickMainInsight(group.insights);
      return {
        ...main,
        narrative: buildInsightNarrative(group),
      };
    })
    .sort((left, right) => compareNarrativeMain(left, right)
      || (originalIndexById.get(left.id) || 0) - (originalIndexById.get(right.id) || 0));
}
