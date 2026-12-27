import { percentChange } from './percentChange';
import type { GroupedTrendBucket } from './reportsDashboard';
import { formatMoney, formatNumber } from './formatters';
import { getInsightConfidencePresentation } from './insightsPresentation';
import { formatReportDateLabel } from './reportDateRange';
import { getPlatformLabel } from './reportTable';
import type { ChangeExperimentState, ChangeMarker, ChangeMarkerCategory, ChangeMarkerEvaluationStatus, ChangeMarkerType, InsightRelatedChange, MetricSummary } from './types';

export const changeMarkerNoteMaxLength = 160;

export const changeMarkerTypeOptions: Array<{ value: ChangeMarkerType; label: string }> = [
  { value: 'changed_landing_page', label: 'Changed landing page' },
  { value: 'updated_creative', label: 'Updated creative' },
  { value: 'changed_targeting', label: 'Changed targeting' },
  { value: 'increased_budget', label: 'Increased budget' },
  { value: 'decreased_budget', label: 'Decreased budget' },
  { value: 'paused_campaign', label: 'Paused campaign' },
  { value: 'resumed_campaign', label: 'Resumed campaign' },
  { value: 'changed_bidding', label: 'Changed bidding' },
  { value: 'changed_offer', label: 'Changed offer' },
  { value: 'other', label: 'Other' },
];

export const changeMarkerCategoryOptions: Array<{ value: ChangeMarkerCategory; label: string }> = [
  { value: 'marketing', label: 'Marketing' },
  { value: 'product', label: 'Product' },
  { value: 'sales', label: 'Sales' },
  { value: 'audience', label: 'Audience' },
  { value: 'operations', label: 'Operations' },
  { value: 'lifestyle', label: 'Lifestyle' },
  { value: 'team', label: 'Team' },
  { value: 'experiment', label: 'Experiment' },
  { value: 'other', label: 'Other' },
];



const marketingChangeTypes = new Set<ChangeMarkerType>([
  'changed_landing_page',
  'updated_creative',
  'changed_targeting',
  'increased_budget',
  'decreased_budget',
  'paused_campaign',
  'resumed_campaign',
  'changed_bidding',
  'changed_offer',
]);

export function inferChangeMarkerCategoryFromType(type: ChangeMarkerType): ChangeMarkerCategory | '' {
  return marketingChangeTypes.has(type) ? 'marketing' : '';
}

export const changeMarkerStatusLabels: Record<ChangeMarkerEvaluationStatus, string> = {
  improved: 'Likely helped',
  worsened: 'Likely hurt',
  inconclusive: 'Inconclusive',
  neutral: 'Neutral',
  too_early: 'Too early',
  insufficient_data: 'Insufficient data',
};

export interface ReportChartChangeMarkerGroup {
  id: string;
  bucketIndex: number;
  count: number;
  positionRatio: number;
  title: string;
  markers: ChangeMarker[];
}

export interface InsightChangeOutcome {
  id: string;
  date: string;
  createdAt: string;
  dateLabel: string;
  severity: 'grow' | 'urgent' | 'watch';
  status: ChangeMarkerEvaluationStatus;
  experimentState: ChangeExperimentState;
  groupKey: InsightChangeOutcomeGroupKey;
  markerLabel: string;
  outcomeLine: string;
  statusLabel: string;
  confidenceLabel: string;
  confidenceNote: string | null;
  relevanceScore: number;
  relatedChangeSummary: string | null;
  scopeLabel: string | null;
  comparisonLabel: string | null;
  limitationLabels: string[];
  metricSnapshots: ChangeMarkerMetricSnapshot[];
  action: string | null;
  baselineSummary: string | null;
  readinessSummary: string | null;
  summary: string;
  title: string;
}

export type InsightChangeOutcomeGroupKey = 'helped' | 'hurt' | 'active_experiments' | 'no_clear_effect';

export interface InsightChangeOutcomeGroup {
  key: InsightChangeOutcomeGroupKey;
  label: string;
  description: string;
  outcomes: InsightChangeOutcome[];
}

export interface ChangeMarkerMetricSnapshot {
  key: ChangeMarkerMetricKey;
  label: string;
  beforeValue: number | null;
  afterValue: number | null;
  beforeLabel: string;
  afterLabel: string;
  deltaLabel: string | null;
  summary: string;
  tone: 'positive' | 'negative' | 'neutral';
}

type ChangeMarkerMetricKey = 'conversions' | 'conversionRate' | 'revenue' | 'roas' | 'cpa' | 'ctr' | 'cpc' | 'clicks' | 'spend' | 'instagramFollows' | 'costPerInstagramFollow' | 'instagramProfileVisits' | 'costPerInstagramProfileVisit' | 'newAudience' | 'costPerNewAudience' | 'audienceLoss' | 'audienceLeakRate' | 'audiencePaybackRatio';

type ChangeMarkerMetricPriority = {
  primary: ChangeMarkerMetricKey[];
  secondary: ChangeMarkerMetricKey[];
};

const insightChangeOutcomePriority: Record<ChangeMarkerEvaluationStatus, number> = {
  worsened: 6,
  improved: 5,
  inconclusive: 4,
  neutral: 3,
  too_early: 2,
  insufficient_data: 1,
};

const outcomeGroupLabels: Record<InsightChangeOutcomeGroupKey, { label: string; description: string }> = {
  helped: {
    label: 'What historically helped',
    description: 'Logged decisions and events with the strongest positive read so far.',
  },
  hurt: {
    label: 'What historically hurt',
    description: 'Logged decisions and events that line up with weaker results afterward.',
  },
  active_experiments: {
    label: 'Active experiments',
    description: 'Changes still waiting for enough post-change signal.',
  },
  no_clear_effect: {
    label: 'No clear effect yet',
    description: 'Changes with neutral, inconclusive, or insufficient evidence.',
  },
};

const changeMarkerMetricPriorities: Record<ChangeMarkerType, ChangeMarkerMetricPriority> = {
  changed_landing_page: {
    primary: ['conversionRate', 'cpa', 'roas', 'revenue'],
    secondary: ['conversions', 'clicks', 'cpc'],
  },
  updated_creative: {
    primary: ['ctr', 'cpc'],
    secondary: ['cpa', 'roas', 'clicks', 'conversions'],
  },
  changed_targeting: {
    primary: ['cpa', 'conversions', 'costPerNewAudience', 'newAudience', 'audienceLoss', 'costPerInstagramFollow', 'instagramFollows'],
    secondary: ['roas', 'ctr', 'cpc', 'clicks', 'audienceLeakRate', 'audiencePaybackRatio', 'costPerInstagramProfileVisit', 'instagramProfileVisits'],
  },
  increased_budget: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  decreased_budget: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  paused_campaign: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  resumed_campaign: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  changed_bidding: {
    primary: ['cpa', 'roas', 'cpc'],
    secondary: ['conversionRate', 'clicks', 'conversions', 'spend'],
  },
  changed_offer: {
    primary: ['conversionRate', 'revenue', 'roas', 'cpa'],
    secondary: ['conversions', 'clicks', 'ctr', 'cpc'],
  },
  other: {
    primary: ['conversions', 'conversionRate', 'roas', 'cpa'],
    secondary: ['revenue', 'clicks', 'ctr', 'cpc'],
  },
};

const broadBusinessMetrics: ChangeMarkerMetricKey[] = ['revenue', 'conversionRate', 'conversions', 'roas', 'cpa', 'newAudience', 'instagramFollows'];

const changeMarkerCategoryMetricPriorities: Record<ChangeMarkerCategory, ChangeMarkerMetricPriority> = {
  marketing: {
    primary: ['cpa', 'roas', 'revenue', 'ctr', 'cpc', 'conversions'],
    secondary: ['conversionRate', 'clicks', 'spend', 'newAudience', 'costPerNewAudience'],
  },
  product: {
    primary: ['conversionRate', 'revenue', 'conversions'],
    secondary: ['roas', 'cpa', 'newAudience', 'instagramFollows', 'clicks'],
  },
  sales: {
    primary: ['revenue', 'conversions', 'conversionRate'],
    secondary: ['roas', 'cpa', 'clicks'],
  },
  audience: {
    primary: ['newAudience', 'instagramFollows', 'instagramProfileVisits', 'costPerNewAudience', 'costPerInstagramFollow', 'costPerInstagramProfileVisit'],
    secondary: ['audienceLoss', 'audienceLeakRate', 'audiencePaybackRatio', 'conversionRate', 'revenue'],
  },
  operations: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
  lifestyle: {
    primary: ['revenue', 'newAudience', 'instagramFollows', 'conversions', 'conversionRate', 'roas'],
    secondary: ['cpa', 'instagramProfileVisits', 'costPerNewAudience', 'audienceLoss', 'ctr', 'cpc'],
  },
  team: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
  experiment: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
  other: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
};

function resolveChangeMarkerMetricPriority(type: ChangeMarkerType, category?: ChangeMarkerCategory | null): ChangeMarkerMetricPriority {
  const typePriority = changeMarkerMetricPriorities[type];
  if (!category) {
    return typePriority;
  }

  const categoryPriority = changeMarkerCategoryMetricPriorities[category];
  const primary = category === 'marketing'
    ? Array.from(new Set([...categoryPriority.primary, ...typePriority.primary]))
    : categoryPriority.primary;
  const secondary = Array.from(new Set([...categoryPriority.secondary, ...typePriority.primary, ...typePriority.secondary]))
    .filter((metricKey) => !primary.includes(metricKey));

  return { primary, secondary };
}

const allChangeMarkerMetricKeys: ChangeMarkerMetricKey[] = ['conversions', 'conversionRate', 'revenue', 'roas', 'cpa', 'ctr', 'clicks', 'cpc', 'spend', 'newAudience', 'costPerNewAudience', 'audienceLoss', 'audienceLeakRate', 'audiencePaybackRatio', 'instagramFollows', 'costPerInstagramFollow', 'instagramProfileVisits', 'costPerInstagramProfileVisit'];

const changeMarkerMetricLabels: Record<ChangeMarkerMetricKey, string> = {
  conversions: 'Conversions',
  conversionRate: 'Conversion rate',
  revenue: 'Revenue',
  roas: 'ROAS',
  cpa: 'CPA',
  ctr: 'CTR',
  clicks: 'Clicks',
  cpc: 'CPC',
  spend: 'Spend',
  newAudience: 'New audience',
  costPerNewAudience: 'Cost/new audience member',
  audienceLoss: 'Audience loss',
  audienceLeakRate: 'Audience leak rate',
  audiencePaybackRatio: 'Audience payback',
  instagramFollows: 'Audience growth',
  costPerInstagramFollow: 'Cost/new audience member',
  instagramProfileVisits: 'Profile visits',
  costPerInstagramProfileVisit: 'Cost/profile visit',
};

function formatMarkerDate(value: string) {
  return formatReportDateLabel(value);
}

function getInsightChangeOutcomeSeverity(status: ChangeMarkerEvaluationStatus): InsightChangeOutcome['severity'] {
  if (status === 'worsened') {
    return 'urgent';
  }

  if (status === 'improved') {
    return 'grow';
  }

  return 'watch';
}

function buildOutcomeScopeLabel(marker: ChangeMarker) {
  if (!marker.platform && !marker.accountId && !marker.campaignId && !marker.subcampaignId) {
    return 'Global';
  }

  if (marker.subcampaignId) {
    return 'Ad set scoped';
  }

  if (marker.campaignId) {
    return 'Campaign scoped';
  }

  return marker.accountId ? 'Account scoped' : null;
}

function buildMarkerContextLabel(marker: ChangeMarker) {
  const note = marker.note?.trim();
  return note || marker.typeLabel;
}

function formatMetricNameForOutcome(label: string) {
  return label.replace(/\/day$/i, '').toLowerCase();
}

function getMetricDeltaMagnitudeLabel(deltaLabel: string | null) {
  return deltaLabel?.replace(/^[+-]/, '') || null;
}

function buildOutcomeLine(marker: ChangeMarker, experimentState: ChangeExperimentState, metricSnapshots: ChangeMarkerMetricSnapshot[]) {
  const status = marker.evaluation?.status || 'insufficient_data';
  const windowLabel = marker.evaluation?.windowDays ? ` over next ${marker.evaluation.windowDays} days` : '';

  if (status === 'improved' || experimentState === 'likely_helped' || experimentState === 'promising') {
    const metric = metricSnapshots.find((snapshot) => snapshot.tone === 'positive');
    return metric?.deltaLabel
      ? `${metric.deltaLabel} ${formatMetricNameForOutcome(metric.label)}${windowLabel}`
      : 'Likely helped after the change';
  }

  if (status === 'worsened' || experimentState === 'likely_hurt') {
    const metric = metricSnapshots.find((snapshot) => snapshot.tone === 'negative');
    const magnitude = getMetricDeltaMagnitudeLabel(metric?.deltaLabel || null);
    return metric && magnitude
      ? `${metric.label.replace(/\/day$/i, '')} worsened by ${magnitude}`
      : 'Results worsened after the change';
  }

  if (status === 'too_early' || experimentState === 'active_waiting_for_data') {
    return 'Early signal, needs more data';
  }

  if (status === 'insufficient_data') {
    return 'Needs more data to judge';
  }

  return 'No measurable effect yet';
}

function resolveOutcomeStatusLabel(groupKey: InsightChangeOutcomeGroupKey, status: ChangeMarkerEvaluationStatus) {
  if (status === 'insufficient_data') {
    return 'Needs data';
  }

  switch (groupKey) {
    case 'helped':
      return 'Helped';
    case 'hurt':
      return 'Hurt';
    case 'active_experiments':
      return 'Testing';
    case 'no_clear_effect':
    default:
      return 'No clear effect';
  }
}

function buildInsightChangeOutcomeTitle(marker: ChangeMarker) {
  const markerContext = buildMarkerContextLabel(marker);
  const status = marker.evaluation?.status || 'insufficient_data';
  const experimentState = resolveChangeExperimentState(marker);

  if (experimentState === 'failed_to_move_metric') {
    return `${markerContext} did not materially move the metric`;
  }

  if (experimentState === 'active_waiting_for_data') {
    return `${markerContext} is still waiting for data`;
  }

  switch (status) {
    case 'worsened':
      return `${markerContext} likely hurt`;
    case 'improved':
      return `${markerContext} likely helped`;
    case 'inconclusive':
      return `${markerContext} is inconclusive`;
    case 'neutral':
      return `${markerContext} looks neutral`;
    case 'too_early':
      return `${markerContext} is too early to judge`;
    case 'insufficient_data':
      return `${markerContext} needs more data`;
    default:
      return markerContext;
  }
}

function resolveChangeExperimentState(marker: ChangeMarker): ChangeExperimentState {
  if (marker.evaluation?.experimentState) {
    return marker.evaluation.experimentState;
  }

  switch (marker.evaluation?.status || 'insufficient_data') {
    case 'too_early':
      return 'active_waiting_for_data';
    case 'improved':
      return (marker.evaluation?.confidence || 0) >= 0.68 ? 'likely_helped' : 'promising';
    case 'worsened':
      return 'likely_hurt';
    case 'neutral':
      return marker.evaluation?.beforeMetrics && marker.evaluation.afterMetrics && marker.evaluation.windowDays
        ? 'failed_to_move_metric'
        : 'inconclusive';
    case 'inconclusive':
      return 'inconclusive';
    case 'insufficient_data':
    default:
      return 'not_enough_data';
  }
}

function buildRelatedChangeMap(relatedChanges: InsightRelatedChange[] = []) {
  const result = new Map<string, InsightRelatedChange>();

  relatedChanges.forEach((change) => {
    const existing = result.get(change.markerId);
    if (!existing || change.relevanceScore > existing.relevanceScore) {
      result.set(change.markerId, change);
    }
  });

  return result;
}

function resolveOutcomeGroup(
  experimentState: ChangeExperimentState,
  status: ChangeMarkerEvaluationStatus,
): InsightChangeOutcomeGroupKey | null {
  if (experimentState === 'likely_hurt' || status === 'worsened') {
    return 'hurt';
  }

  if (experimentState === 'likely_helped' || experimentState === 'promising' || status === 'improved') {
    return 'helped';
  }

  if (experimentState === 'active_waiting_for_data' || status === 'too_early') {
    return 'active_experiments';
  }

  return 'no_clear_effect';
}

function outcomeSortScore(outcome: InsightChangeOutcome) {
  const strongestMetricMovement = Math.max(0, ...outcome.metricSnapshots.map((snapshot) => {
    const beforeValue = snapshot.beforeValue;
    const afterValue = snapshot.afterValue;
    if (beforeValue === null || afterValue === null || beforeValue === 0) {
      return beforeValue === 0 && afterValue !== 0 ? 100 : 0;
    }

    return Math.abs(percentChange(afterValue, beforeValue) ?? 0);
  }));

  if (outcome.groupKey === 'hurt') {
    return 700 + strongestMetricMovement + outcome.relevanceScore;
  }

  if (outcome.groupKey === 'helped') {
    return 600 + strongestMetricMovement + outcome.relevanceScore;
  }

  if (outcome.groupKey === 'active_experiments') {
    return 480 + (outcome.relevanceScore || 0);
  }

  if (outcome.experimentState === 'failed_to_move_metric') {
    return 400 + (outcome.relevanceScore || 0);
  }

  if (outcome.experimentState === 'inconclusive') {
    return 300 + (outcome.relevanceScore || 0);
  }

  return insightChangeOutcomePriority[outcome.status] * 10 + (outcome.relevanceScore || 0);
}

function joinSummaryParts(parts: string[]) {
  if (parts.length <= 1) {
    return parts[0] || '';
  }

  if (parts.length === 2) {
    return `${parts[0]} and ${parts[1]}`;
  }

  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

function buildChangeOutcomeSummaryPart(status: ChangeMarkerEvaluationStatus, count: number) {
  if (count <= 0) {
    return null;
  }

  switch (status) {
    case 'worsened':
      return `${count} likely hurt`;
    case 'improved':
      return `${count} likely helped`;
    case 'inconclusive':
      return count === 1 ? '1 inconclusive result' : `${count} inconclusive results`;
    case 'neutral':
      return count === 1 ? '1 had no clear effect' : `${count} had no clear effect`;
    case 'too_early':
      return count === 1 ? '1 is too early to judge' : `${count} are too early to judge`;
    case 'insufficient_data':
      return count === 1 ? '1 needs more data' : `${count} need more data`;
    default:
      return null;
  }
}

export function buildChangeMarkerTitle(marker: ChangeMarker) {
  return [marker.typeLabel, formatMarkerDate(marker.date), marker.note].filter(Boolean).join(' - ');
}

export function buildChangeMarkerScopeSummary(marker: ChangeMarker, options: {
  accountLabel?: string | null;
  campaignLabel?: string | null;
  subcampaignLabel?: string | null;
} = {}) {
  const isGlobalMarker = !marker.platform && !marker.accountId && !marker.campaignId && !marker.subcampaignId;
  if (isGlobalMarker) {
    return 'Global';
  }

  const parts = [
    marker.platform ? getPlatformLabel(marker.platform) : null,
    options.accountLabel || null,
    options.campaignLabel ? `Campaign: ${options.campaignLabel}` : null,
    options.subcampaignLabel ? `Ad set: ${options.subcampaignLabel}` : null,
  ].filter((part): part is string => Boolean(part));

  return parts.length > 0 ? parts.join(' · ') : null;
}

export function buildChangeMarkerTooltip(marker: ChangeMarker, scopeSummary?: string | null) {
  return [
    formatMarkerDate(marker.date),
    marker.typeLabel,
    marker.note?.trim() ? `Note: ${marker.note.trim()}` : null,
    scopeSummary ? `Scope: ${scopeSummary}` : null,
  ].filter((part): part is string => Boolean(part)).join('\n');
}

export function buildChangeMarkerGroupTooltip(markers: ChangeMarker[], getScopeSummary?: (marker: ChangeMarker) => string | null) {
  if (markers.length === 0) {
    return '';
  }

  return markers
    .map((marker) => buildChangeMarkerTooltip(marker, getScopeSummary?.(marker) || null))
    .join('\n\n');
}

export function getChangeMarkerMetricKeys(type: ChangeMarkerType, category?: ChangeMarkerCategory | null) {
  const priority = resolveChangeMarkerMetricPriority(type, category);
  const included = new Set<ChangeMarkerMetricKey>([...priority.primary, ...priority.secondary]);
  const remaining = allChangeMarkerMetricKeys.filter((metricKey) => !included.has(metricKey));
  return [...priority.primary, ...priority.secondary, ...remaining];
}

export function getChangeMarkerMetricLabel(metricKey: ChangeMarkerMetricKey) {
  return changeMarkerMetricLabels[metricKey];
}

export function getChangeMarkerMetricDirection(metricKey: ChangeMarkerMetricKey) {
  return metricKey === 'cpa'
    || metricKey === 'cpc'
    || metricKey === 'costPerNewAudience'
    || metricKey === 'audienceLoss'
    || metricKey === 'audienceLeakRate'
    || metricKey === 'costPerInstagramFollow'
    || metricKey === 'costPerInstagramProfileVisit'
    ? 'down'
    : 'up';
}

export function getChangeMarkerMetricValue(summary: MetricSummary | null | undefined, metricKey: ChangeMarkerMetricKey) {
  return summary?.[metricKey] ?? null;
}

function percentDelta(afterValue: number | null, beforeValue: number | null) {
  return percentChange(afterValue, beforeValue, 1) ?? null;
}

function formatChangeMetricValue(metricKey: ChangeMarkerMetricKey, value: number | null, currency?: string) {
  if (value === null || value === undefined) {
    return 'n/a';
  }

  if (metricKey === 'ctr' || metricKey === 'conversionRate' || metricKey === 'audienceLeakRate') {
    return `${formatNumber(value, 1)}%`;
  }

  if (metricKey === 'audiencePaybackRatio') {
    return `${formatNumber(value, 2)}x`;
  }

  if (metricKey === 'roas' || metricKey === 'conversions' || metricKey === 'clicks' || metricKey === 'newAudience' || metricKey === 'audienceLoss' || metricKey === 'instagramFollows' || metricKey === 'instagramProfileVisits') {
    return formatNumber(value, metricKey === 'clicks' ? 0 : 2);
  }

  return currency ? formatMoney(value, currency) : formatNumber(value, 2);
}

function getChangeMetricTone(marker: ChangeMarker, metricKey: ChangeMarkerMetricKey, beforeValue: number | null, afterValue: number | null) {
  if (beforeValue === null || afterValue === null || beforeValue === afterValue) {
    return 'neutral';
  }

  if (metricKey === 'spend') {
    if (marker.type === 'decreased_budget' || marker.type === 'paused_campaign') {
      return afterValue < beforeValue ? 'positive' : 'negative';
    }

    if (marker.type === 'increased_budget' || marker.type === 'resumed_campaign') {
      return afterValue > beforeValue ? 'positive' : 'negative';
    }

    return 'neutral';
  }

  const prefersDown = getChangeMarkerMetricDirection(metricKey) === 'down';
  const improved = prefersDown ? afterValue < beforeValue : afterValue > beforeValue;
  return improved ? 'positive' : 'negative';
}

function formatSnapshotDelta(delta: number | null) {
  if (delta === null) {
    return null;
  }

  return `${delta > 0 ? '+' : ''}${formatNumber(delta, Math.abs(delta) >= 10 ? 0 : 1)}%`;
}

export function buildChangeMarkerMetricSnapshots(
  marker: ChangeMarker,
  options: { currency?: string; limit?: number } = {},
): ChangeMarkerMetricSnapshot[] {
  if (!marker.evaluation?.beforeMetrics && !marker.evaluation?.afterMetrics) {
    return [];
  }

  const limit = options.limit ?? 4;
  const metrics = getChangeMarkerMetricKeys(marker.type, marker.category)
    .map((metricKey) => {
      const beforeValue = getChangeMarkerMetricValue(marker.evaluation?.beforeMetrics, metricKey);
      const afterValue = getChangeMarkerMetricValue(marker.evaluation?.afterMetrics, metricKey);

      if (beforeValue === null && afterValue === null) {
        return null;
      }

      const beforeLabel = formatChangeMetricValue(metricKey, beforeValue, options.currency);
      const afterLabel = formatChangeMetricValue(metricKey, afterValue, options.currency);
      const delta = percentDelta(afterValue, beforeValue);

      return {
        key: metricKey,
        label: metricKey === 'conversions'
          ? 'Conversions/day'
          : metricKey === 'newAudience'
            ? 'New audience/day'
            : metricKey === 'audienceLoss'
              ? 'Audience loss/day'
              : metricKey === 'instagramFollows'
                ? 'Audience growth/day'
                : metricKey === 'instagramProfileVisits'
                  ? 'Profile visits/day'
                  : getChangeMarkerMetricLabel(metricKey),
        beforeValue,
        afterValue,
        beforeLabel,
        afterLabel,
        deltaLabel: formatSnapshotDelta(delta),
        summary: `${getChangeMarkerMetricLabel(metricKey)} ${beforeLabel} -> ${afterLabel}`,
        tone: getChangeMetricTone(marker, metricKey, beforeValue, afterValue),
      } satisfies ChangeMarkerMetricSnapshot;
    })
    .filter((metric): metric is ChangeMarkerMetricSnapshot => Boolean(metric));

  const changedMetrics = metrics.filter((metric) => metric.beforeValue !== metric.afterValue);
  const visibleMetrics = changedMetrics.length > 0 ? changedMetrics : metrics;

  return visibleMetrics.slice(0, limit);
}

function buildOutcomeComparisonLabel(marker: ChangeMarker) {
  if (!marker.evaluation?.windowDays) {
    return null;
  }

  const beforeDays = marker.evaluation.beforeDays ?? marker.evaluation.windowDays;
  const afterDays = marker.evaluation.afterDays ?? marker.evaluation.windowDays;

  if (marker.evaluation.usesPartialData) {
    return `Compared ${beforeDays} of ${marker.evaluation.windowDays} reporting days before vs ${afterDays} of ${marker.evaluation.windowDays} after`;
  }

  return `Compared ${marker.evaluation.windowDays} reporting days before vs after`;
}

function buildOutcomeLimitations(marker: ChangeMarker) {
  const limitations: string[] = [];

  if (marker.evaluation?.usesPartialData) {
    limitations.push('Sparse reporting window');
  }

  if ((marker.evaluation?.overlappingMarkerCount || 0) > 0) {
    limitations.push(
      marker.evaluation?.overlappingMarkerCount === 1
        ? '1 overlapping change'
        : `${marker.evaluation?.overlappingMarkerCount} overlapping changes`,
    );
  }

  return limitations;
}

function buildOutcomeSummary(marker: ChangeMarker, experimentState: ChangeExperimentState) {
  const summary = marker.evaluation?.summary || 'This change has not been evaluated yet.';

  if (experimentState !== 'failed_to_move_metric') {
    return summary;
  }

  if (marker.type === 'increased_budget') {
    return 'Budget increase added spend without clear efficiency improvement.';
  }

  if (marker.type === 'decreased_budget') {
    return 'Budget decrease did not materially improve efficiency yet.';
  }

  if (/materially|clear efficiency|did not move/i.test(summary)) {
    return summary;
  }

  return `${summary} This change did not materially move the target metric.`;
}

export function buildInsightChangeOutcomes(
  markers: ChangeMarker[],
  limit = Number.POSITIVE_INFINITY,
  options: { currentContextAvailable?: boolean; relatedChanges?: InsightRelatedChange[]; sortBy?: 'impact' | 'latest' } = {},
): InsightChangeOutcome[] {
  const relatedChangeByMarkerId = buildRelatedChangeMap(options.relatedChanges);

  return markers
    .map((marker) => {
      const confidence = getInsightConfidencePresentation(marker.evaluation?.confidence ?? 0);
      const confidenceLabel = confidence.label.replace('signal', 'change-outcome');
      const experimentState = resolveChangeExperimentState(marker);
      const relatedChange = relatedChangeByMarkerId.get(marker.id);
      const status = marker.evaluation?.status || 'insufficient_data';
      const groupKey = resolveOutcomeGroup(experimentState, status);
      const metricSnapshots = buildChangeMarkerMetricSnapshots(marker, { limit: 3 });
      const shouldShowRelatedChangeSummary = status !== 'too_early' && status !== 'insufficient_data';
      const readinessSummary = status === 'too_early'
        ? null
        : marker.evaluation?.readiness?.explanation || marker.evaluation?.readinessSummary || null;

      if (!groupKey) {
        return null;
      }

      return {
        id: marker.id,
        date: marker.date,
        createdAt: marker.createdAt,
        dateLabel: formatMarkerDate(marker.date),
        severity: getInsightChangeOutcomeSeverity(status),
        status,
        experimentState,
        groupKey,
        markerLabel: buildMarkerContextLabel(marker),
        outcomeLine: buildOutcomeLine(marker, experimentState, metricSnapshots),
        statusLabel: resolveOutcomeStatusLabel(groupKey, status),
        confidenceLabel,
        confidenceNote: confidence.note,
        relevanceScore: relatedChange?.relevanceScore || 0,
        relatedChangeSummary: shouldShowRelatedChangeSummary ? relatedChange?.summary || null : null,
        scopeLabel: buildOutcomeScopeLabel(marker),
        comparisonLabel: buildOutcomeComparisonLabel(marker),
        limitationLabels: buildOutcomeLimitations(marker),
        metricSnapshots,
        action: marker.evaluation?.action || null,
        baselineSummary: marker.evaluation?.baselineSummary || null,
        readinessSummary,
        summary: buildOutcomeSummary(marker, experimentState),
        title: buildInsightChangeOutcomeTitle(marker),
      } satisfies InsightChangeOutcome;
    })
    .filter((outcome): outcome is InsightChangeOutcome => Boolean(outcome))
    .sort((left, right) => {
      if (options.sortBy === 'latest') {
        return right.date.localeCompare(left.date) || right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
      }

      const priorityDifference = outcomeSortScore(right) - outcomeSortScore(left);
      if (priorityDifference !== 0) {
        return priorityDifference;
      }

      if (right.date !== left.date) {
        return right.date.localeCompare(left.date);
      }

      return right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
    })
    .slice(0, limit);
}

export function groupInsightChangeOutcomes(outcomes: InsightChangeOutcome[]): InsightChangeOutcomeGroup[] {
  const order: InsightChangeOutcomeGroupKey[] = ['helped', 'hurt', 'active_experiments', 'no_clear_effect'];

  return order
    .map((key) => {
      const groupOutcomes = outcomes.filter((outcome) => outcome.groupKey === key);
      const labels = outcomeGroupLabels[key];

      return {
        key,
        label: labels.label,
        description: labels.description,
        outcomes: groupOutcomes,
      } satisfies InsightChangeOutcomeGroup;
    })
    .filter((group) => group.outcomes.length > 0);
}

export function buildChangeOutcomeSummary(markers: ChangeMarker[], limit = 3) {
  const outcomes = buildInsightChangeOutcomes(markers, limit);

  if (outcomes.length === 0) {
    return null;
  }

  const counts = outcomes.reduce<Record<InsightChangeOutcome['status'], number>>((result, outcome) => {
    result[outcome.status] += 1;
    return result;
  }, {
    improved: 0,
    worsened: 0,
    inconclusive: 0,
    neutral: 0,
    too_early: 0,
    insufficient_data: 0,
  });

  const parts = [
    buildChangeOutcomeSummaryPart('worsened', counts.worsened),
    buildChangeOutcomeSummaryPart('improved', counts.improved),
    buildChangeOutcomeSummaryPart('inconclusive', counts.inconclusive),
    buildChangeOutcomeSummaryPart('neutral', counts.neutral),
    buildChangeOutcomeSummaryPart('too_early', counts.too_early),
    buildChangeOutcomeSummaryPart('insufficient_data', counts.insufficient_data),
  ].filter((part): part is string => Boolean(part));

  return parts.length > 0 ? `Recent changes: ${joinSummaryParts(parts)}.` : null;
}


export function buildChangeMarkerGroups(markers: ChangeMarker[], buckets: GroupedTrendBucket[]): ReportChartChangeMarkerGroup[] {
  const groups = new Map<string, ReportChartChangeMarkerGroup>();

  const getPositionRatio = (bucket: GroupedTrendBucket, markerDate: string) => {
    if (bucket.startDate === bucket.endDate) {
      return 0.5;
    }

    const start = new Date(`${bucket.startDate}T00:00:00.000Z`).getTime();
    const end = new Date(`${bucket.endDate}T00:00:00.000Z`).getTime();
    const marker = new Date(`${markerDate}T00:00:00.000Z`).getTime();
    const span = end - start;

    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(marker) || span <= 0) {
      return 0.5;
    }

    const ratio = (marker - start) / span;
    return Math.min(1, Math.max(0, ratio));
  };

  markers.forEach((marker) => {
    const bucketIndex = buckets.findIndex((bucket) => marker.date >= bucket.startDate && marker.date <= bucket.endDate);
    if (bucketIndex < 0) {
      return;
    }

    const bucket = buckets[bucketIndex];
    const key = `${bucket.key}:${marker.date}`;
    const existing = groups.get(key);
    if (existing) {
      existing.markers.push(marker);
      existing.count += 1;
      return;
    }

    groups.set(key, {
      id: key,
      bucketIndex,
      count: 1,
      positionRatio: getPositionRatio(bucket, marker.date),
      title: buildChangeMarkerGroupTooltip([marker]),
      markers: [marker],
    });
  });

  groups.forEach((group) => {
    group.title = buildChangeMarkerGroupTooltip(group.markers);
  });

  return Array.from(groups.values()).sort((left, right) => {
    if (left.bucketIndex !== right.bucketIndex) {
      return left.bucketIndex - right.bucketIndex;
    }

    const leftDate = left.markers[0]?.date || '';
    const rightDate = right.markers[0]?.date || '';
    return leftDate.localeCompare(rightDate);
  });
}

export function getChangeMarkerStatusTone(status: ChangeMarkerEvaluationStatus | null | undefined) {
  if (status === 'improved') {
    return 'positive';
  }

  if (status === 'worsened') {
    return 'negative';
  }

  return 'neutral';
}
