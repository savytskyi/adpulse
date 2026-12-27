import { percentChange } from '../../money/percentChange';
import type { ChangeMarkerCategorySlug, ChangeMarkerEvaluationStatus, ChangeMarkerMetricKey, ChangeMarkerTypeSlug } from './changeMarkerTypes';
import { getChangeMarkerMetricPriority } from './changeMarkerTypes';
import type { ReportSummary } from '../../types';

export type ChangeMarkerMetricDirection = 'improved' | 'worsened';
export type ChangeMarkerEvaluationGoal = 'standard' | 'audience_growth';

export interface ChangeMarkerMetricDefinition {
  key: ChangeMarkerMetricKey;
  label: string;
  weight: number;
  priority: 'primary' | 'secondary' | 'other';
  betterWhenHigher: boolean;
  scoreImpact: boolean;
}

export interface ChangeMarkerMetricChange extends ChangeMarkerMetricDefinition {
  beforeValue: number | null;
  afterValue: number | null;
  /** Null for growth from zero, which has no percentage. */
  delta: number | null;
  direction: ChangeMarkerMetricDirection;
}

const meaningfulChangeThreshold = 10;

const budgetSensitiveTypes = new Set<ChangeMarkerTypeSlug>([
  'increased_budget',
  'decreased_budget',
  'paused_campaign',
  'resumed_campaign',
]);

const baseMetricDefinitions: Array<Pick<ChangeMarkerMetricDefinition, 'key' | 'label' | 'weight'>> = [
  { key: 'conversions', label: 'conversions', weight: 3 },
  { key: 'conversionRate', label: 'conversion rate', weight: 3 },
  { key: 'revenue', label: 'revenue', weight: 3 },
  { key: 'roas', label: 'ROAS', weight: 3 },
  { key: 'cpa', label: 'CPA', weight: 3 },
  { key: 'newAudience', label: 'new audience', weight: 3 },
  { key: 'costPerNewAudience', label: 'cost/new audience member', weight: 3 },
  { key: 'audienceLoss', label: 'audience loss', weight: 3 },
  { key: 'audienceLeakRate', label: 'audience leak rate', weight: 3 },
  { key: 'audiencePaybackRatio', label: 'audience payback', weight: 3 },
  { key: 'instagramFollows', label: 'audience growth', weight: 3 },
  { key: 'costPerInstagramFollow', label: 'cost/new audience member', weight: 3 },
  { key: 'instagramProfileVisits', label: 'profile visits', weight: 2 },
  { key: 'costPerInstagramProfileVisit', label: 'cost/profile visit', weight: 2 },
  { key: 'ctr', label: 'CTR', weight: 2 },
  { key: 'cpc', label: 'CPC', weight: 2 },
  { key: 'clicks', label: 'clicks', weight: 1 },
  { key: 'spend', label: 'spend', weight: 1 },
];

const audienceGrowthPrimaryMetrics: ChangeMarkerMetricKey[] = [
  'newAudience',
  'costPerNewAudience',
  'audienceLoss',
  'audienceLeakRate',
  'audiencePaybackRatio',
  'instagramFollows',
  'costPerInstagramFollow',
  'instagramProfileVisits',
  'costPerInstagramProfileVisit',
];

const lowerIsBetterMetrics = new Set<ChangeMarkerMetricKey>([
  'cpa',
  'cpc',
  'costPerNewAudience',
  'audienceLoss',
  'audienceLeakRate',
  'costPerInstagramFollow',
  'costPerInstagramProfileVisit',
]);

function metricBetterWhenHigher(type: ChangeMarkerTypeSlug | null | undefined, key: ChangeMarkerMetricKey, defaultValue: boolean) {
  if (key !== 'spend') {
    return defaultValue;
  }

  if (type === 'decreased_budget' || type === 'paused_campaign') {
    return false;
  }

  return true;
}

function metricCountsTowardVerdict(type: ChangeMarkerTypeSlug | null | undefined, key: ChangeMarkerMetricKey) {
  if (key !== 'spend') {
    return true;
  }

  return Boolean(type && budgetSensitiveTypes.has(type));
}

export function percentDelta(afterValue: number | null, beforeValue: number | null): number | null {
  return percentChange(afterValue, beforeValue);
}

export function getChangeMarkerMetricDefinitions(
  type?: ChangeMarkerTypeSlug | null,
  goal: ChangeMarkerEvaluationGoal = 'standard',
  category?: ChangeMarkerCategorySlug | null,
): ChangeMarkerMetricDefinition[] {
  if (!type) {
    return baseMetricDefinitions.map((metric) => ({
      ...metric,
      priority: 'other',
      betterWhenHigher: metricBetterWhenHigher(type, metric.key, !lowerIsBetterMetrics.has(metric.key)),
      scoreImpact: metricCountsTowardVerdict(type, metric.key),
    }));
  }

  const priority = getChangeMarkerMetricPriority(type, category);
  const primary = goal === 'audience_growth'
    ? Array.from(new Set([
      ...audienceGrowthPrimaryMetrics,
      ...(budgetSensitiveTypes.has(type) ? ['spend' as ChangeMarkerMetricKey] : []),
    ]))
    : priority.primary;
  const secondary = goal === 'audience_growth'
    ? Array.from(new Set([
      ...priority.primary,
      ...priority.secondary,
      'conversionRate' as ChangeMarkerMetricKey,
      'revenue' as ChangeMarkerMetricKey,
      'roas' as ChangeMarkerMetricKey,
      'cpa' as ChangeMarkerMetricKey,
    ])).filter((metricKey) => !primary.includes(metricKey))
    : priority.secondary;
  const primaryKeys = new Set(primary);
  const secondaryKeys = new Set(secondary);

  return baseMetricDefinitions
    .map((metric) => {
      const metricPriority = primaryKeys.has(metric.key)
        ? 'primary'
        : secondaryKeys.has(metric.key)
          ? 'secondary'
          : 'other';

      return {
        ...metric,
        priority: metricPriority,
        betterWhenHigher: metricBetterWhenHigher(type, metric.key, !lowerIsBetterMetrics.has(metric.key)),
        scoreImpact: metricCountsTowardVerdict(type, metric.key),
        weight: metricPriority === 'primary'
          ? metric.weight + 3
          : metricPriority === 'secondary'
            ? metric.weight + 1
            : metric.weight,
      } satisfies ChangeMarkerMetricDefinition;
    })
    .sort((left, right) => right.weight - left.weight);
}

export function describeChangeMarkerMetricChange(
  definition: ChangeMarkerMetricDefinition,
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
): ChangeMarkerMetricChange | null {
  const beforeValue = beforeMetrics[definition.key] ?? null;
  const afterValue = afterMetrics[definition.key] ?? null;
  const delta = percentDelta(afterValue, beforeValue);

  if (beforeValue === null || afterValue === null || (delta !== null && Math.abs(delta) < meaningfulChangeThreshold)) {
    return null;
  }

  // Growth from zero has no percentage, but it is still a change in a clear direction.
  const improved = definition.betterWhenHigher ? afterValue > beforeValue : afterValue < beforeValue;

  return {
    ...definition,
    beforeValue,
    afterValue,
    delta,
    direction: improved ? 'improved' : 'worsened',
  };
}

/** Ranks growth from zero like a doubling. */
export function changeSize(change: Pick<ChangeMarkerMetricChange, 'delta'>) {
  return Math.abs(change.delta ?? 100);
}

export function getChangeMarkerMetricChanges(
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
  type?: ChangeMarkerTypeSlug | null,
  goal: ChangeMarkerEvaluationGoal = 'standard',
  category?: ChangeMarkerCategorySlug | null,
): ChangeMarkerMetricChange[] {
  return getChangeMarkerMetricDefinitions(type, goal, category)
    .map((definition) => describeChangeMarkerMetricChange(definition, beforeMetrics, afterMetrics))
    .filter((change): change is ChangeMarkerMetricChange => Boolean(change));
}

function sumSignalWeights(
  signals: ChangeMarkerMetricChange[],
  direction: ChangeMarkerMetricDirection,
  predicate: (signal: ChangeMarkerMetricChange) => boolean = () => true,
) {
  return signals.reduce((total, signal) => {
    if (signal.direction !== direction || !predicate(signal)) {
      return total;
    }

    return total + signal.weight;
  }, 0);
}

function metricPriorityRank(priority: ChangeMarkerMetricDefinition['priority']) {
  if (priority === 'primary') {
    return 0;
  }

  if (priority === 'secondary') {
    return 1;
  }

  return 2;
}

export function determineChangeMarkerStatus(
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
  type?: ChangeMarkerTypeSlug | null,
  goal: ChangeMarkerEvaluationGoal = 'standard',
  category?: ChangeMarkerCategorySlug | null,
): Exclude<ChangeMarkerEvaluationStatus, 'too_early' | 'insufficient_data'> {
  const scoreSignals = getChangeMarkerMetricChanges(beforeMetrics, afterMetrics, type, goal, category)
    .filter((signal) => signal.scoreImpact);

  if (scoreSignals.length === 0) {
    return 'neutral';
  }

  const improvedPrimaryWeight = sumSignalWeights(scoreSignals, 'improved', (signal) => signal.priority === 'primary');
  const worsenedPrimaryWeight = sumSignalWeights(scoreSignals, 'worsened', (signal) => signal.priority === 'primary');
  const improvedWeight = sumSignalWeights(scoreSignals, 'improved');
  const worsenedWeight = sumSignalWeights(scoreSignals, 'worsened');

  if (improvedPrimaryWeight > 0 && worsenedPrimaryWeight > 0) {
    return 'inconclusive';
  }

  if (improvedPrimaryWeight > worsenedPrimaryWeight && improvedWeight >= worsenedWeight + 2) {
    return 'improved';
  }

  if (worsenedPrimaryWeight > improvedPrimaryWeight && worsenedWeight >= improvedWeight + 2) {
    return 'worsened';
  }

  if (improvedPrimaryWeight === 0 && worsenedPrimaryWeight === 0) {
    if (improvedWeight > 0 && worsenedWeight > 0) {
      return 'inconclusive';
    }

    return 'neutral';
  }

  if (improvedWeight >= worsenedWeight + 5) {
    return 'improved';
  }

  if (worsenedWeight >= improvedWeight + 5) {
    return 'worsened';
  }

  if (improvedWeight > 0 && worsenedWeight > 0) {
    return 'inconclusive';
  }

  return 'neutral';
}

export function resolveTopImpactMetricChange(
  type: ChangeMarkerTypeSlug | null | undefined,
  status: Extract<ChangeMarkerEvaluationStatus, 'improved' | 'worsened'>,
  beforeMetrics: ReportSummary,
  afterMetrics: ReportSummary,
  goal: ChangeMarkerEvaluationGoal = 'standard',
  category?: ChangeMarkerCategorySlug | null,
) {
  return getChangeMarkerMetricChanges(beforeMetrics, afterMetrics, type, goal, category)
    .filter((change) => change.scoreImpact && change.direction === status)
    .sort((left, right) => metricPriorityRank(left.priority) - metricPriorityRank(right.priority)
      || right.weight - left.weight
      || changeSize(right) - changeSize(left))[0] || null;
}
