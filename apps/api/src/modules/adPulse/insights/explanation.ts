import type { DailyInsight, InsightMetricName, InsightTrustExplanation } from './types';
import { buildInsightConfidenceBreakdown } from './confidenceModel';
import { audienceEfficiencyAttributionCopy, shouldDeemphasizeRoasForContext } from './context';
import { buildEvidenceThresholdSentence } from './evidenceThresholdCopy';
import { formatDecimal } from './numberFormat';

type MinimalOperationalPriority = {
  id: string;
  category: 'fix_now' | 'monitor' | 'opportunity' | 'learning' | 'stable';
  confidence: 'low' | 'medium' | 'high';
  shortReason?: string;
  whyNow?: string;
  trustExplanation?: InsightTrustExplanation;
};

type MinimalGlobalRecommendation = {
  summary: string;
  steps: string[];
};

const countMetrics = new Set<InsightMetricName>([
  'impressions',
  'clicks',
  'conversions',
  'instagramFollows',
  'instagramProfileVisits',
  'frequency',
]);

const moneyMetrics = new Set<InsightMetricName>([
  'spend',
  'revenue',
  'cpc',
  'cpm',
  'cpa',
  'costPerInstagramFollow',
  'costPerInstagramProfileVisit',
]);

const percentMetrics = new Set<InsightMetricName>(['ctr', 'conversionRate']);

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
  costPerInstagramFollow: 'Cost per follow',
  costPerInstagramProfileVisit: 'Cost per profile visit',
  roas: 'ROAS',
  frequency: 'Frequency',
  conversionRate: 'Conversion rate',
};

const metricOrderByType: Partial<Record<DailyInsight['type'], InsightMetricName[]>> = {
  wasted_spend: ['spend', 'clicks', 'conversions', 'cpa', 'roas'],
  traffic_without_results: ['clicks', 'conversions', 'spend', 'cpa'],
  funnel_mismatch: ['clicks', 'conversions', 'conversionRate', 'spend'],
  performance_drop: ['conversions', 'cpa', 'roas', 'revenue', 'spend'],
  cost_increase: ['cpa', 'cpc', 'cpm', 'spend', 'conversions'],
  engagement_drop: ['ctr', 'cpc', 'clicks', 'impressions'],
  traffic_quality_issue: ['clicks', 'conversionRate', 'conversions', 'cpa'],
  scaling_opportunity: ['conversions', 'cpa', 'roas', 'revenue', 'spend'],
  positive_spike: ['conversions', 'roas', 'revenue', 'cpa', 'spend'],
  stable_performance: ['spend', 'conversions', 'cpa', 'roas'],
  change_improved: ['conversions', 'roas', 'revenue', 'cpa', 'spend'],
  change_worsened: ['conversions', 'cpa', 'roas', 'revenue', 'spend'],
  early_learning: ['spend', 'clicks', 'conversions'],
  data_tracking_issue: ['clicks', 'conversions', 'revenue'],
};

const audienceEfficiencyMetricOrder: InsightMetricName[] = [
  'instagramProfileVisits',
  'costPerInstagramProfileVisit',
  'instagramFollows',
  'costPerInstagramFollow',
  'clicks',
  'cpc',
  'spend',
  'conversions',
  'revenue',
];

function unique(values: Array<string | null | undefined>, limit = Number.POSITIVE_INFINITY): string[] {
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

function uniqueMetricNames(values: Array<InsightMetricName | string>, limit = Number.POSITIVE_INFINITY): InsightMetricName[] {
  return unique(values, limit) as InsightMetricName[];
}

function ensureSentence(value: string): string {
  const trimmed = value.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function isHiddenRepeatedCaveat(insight: DailyInsight, value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  const normalized = trimmed.replace(/[.!?]+$/, '').toLowerCase();

  return (insight.hiddenRepeatedCaveats || []).some((hidden) => {
    const hiddenNormalized = hidden.trim().replace(/[.!?]+$/, '').toLowerCase();
    return normalized === hiddenNormalized
      || (hiddenNormalized.includes('more active days') && (
        normalized.includes('before this should be treated as firm')
        || normalized.includes('before this recommendation should be treated as firm')
      ));
  });
}

function formatNumber(value: number, maximumFractionDigits = 1): string {
  return formatDecimal(value, maximumFractionDigits);
}

function formatMoney(value: number, currency: string | null | undefined): string {
  if (!currency) {
    return formatNumber(value, Math.abs(value) < 10 ? 2 : 0);
  }

  return formatDecimal(value, Math.abs(value) < 10 ? 2 : 0, currency);
}

function formatMetricValue(metricName: InsightMetricName, value: number, currency: string | null | undefined): string {
  if (moneyMetrics.has(metricName)) {
    return formatMoney(value, currency);
  }

  if (percentMetrics.has(metricName)) {
    return `${formatNumber(value)}%`;
  }

  if (metricName === 'roas') {
    return `${formatNumber(value)} ROAS`;
  }

  if (countMetrics.has(metricName)) {
    return formatNumber(value);
  }

  return formatNumber(value);
}

function comparisonLabel(metric: NonNullable<DailyInsight['metrics']>[InsightMetricName]) {
  if (metric?.comparison === 'trailing_7d_avg') {
    return 'recent average';
  }

  if (!metric?.comparison) {
    return 'baseline';
  }

  return 'previous window';
}

function buildMetricEvidence(insight: DailyInsight): string[] {
  const metrics = insight.metrics || {};
  const shouldUseAudienceEfficiencyRead = shouldDeemphasizeRoasForContext(insight.context);
  const orderedMetricNames = uniqueMetricNames([
    ...(shouldUseAudienceEfficiencyRead ? audienceEfficiencyMetricOrder : []),
    ...(metricOrderByType[insight.type] || []),
    ...Object.keys(metrics),
  ] as InsightMetricName[], shouldUseAudienceEfficiencyRead ? 10 : 6)
    .filter((metricName) => !shouldUseAudienceEfficiencyRead || metricName !== 'roas');

  const metricEvidence = orderedMetricNames
    .map((metricName) => {
      const metric = metrics[metricName];
      if (!metric || metric.current === null || metric.current === undefined) {
        return null;
      }

      const label = metricLabels[metricName];
      const current = formatMetricValue(metricName, metric.current, insight.currency);
      if (metric.baseline === null || metric.baseline === undefined || metric.deltaPercentage === null || metric.deltaPercentage === undefined) {
        return `${label} is ${current}.`;
      }

      const movement = metric.deltaPercentage > 0 ? 'rose' : metric.deltaPercentage < 0 ? 'fell' : 'stayed flat';
      const absoluteDelta = Math.abs(metric.deltaPercentage);
      if (absoluteDelta < 0.1) {
        return `${label} stayed flat versus the ${comparisonLabel(metric)}.`;
      }

      return `${label} ${movement} ${formatNumber(absoluteDelta)}% versus the ${comparisonLabel(metric)}.`;
    })
    .filter((value): value is string => Boolean(value))
    .slice(0, 3);

  return unique([
    shouldUseAudienceEfficiencyRead ? audienceEfficiencyAttributionCopy : null,
    ...metricEvidence,
  ], 3);
}

function formatEvidenceNeeded(insight: DailyInsight): string | null {
  const needed = insight.policy?.suggestedEvidenceNeeded;
  if (!needed) {
    return null;
  }

  if (!needed.activeDays && !needed.clicks && !needed.conversions) {
    return null;
  }

  return buildEvidenceThresholdSentence({
    context: insight.context,
    metrics: insight.metrics,
    suggestedEvidenceNeeded: needed,
    purpose: 'recommendation',
  });
}

function hasBaseline(metrics: DailyInsight['metrics']): boolean {
  return Object.values(metrics || {}).some((metric) => metric?.baseline !== null && metric?.baseline !== undefined);
}

function buildMissingEvidence(insight: DailyInsight): string[] {
  const missing = [
    !insight.metrics || Object.keys(insight.metrics).length === 0
      ? 'No metric breakdown was attached to this recommendation.'
      : null,
    insight.metrics && Object.keys(insight.metrics).length > 0 && !hasBaseline(insight.metrics)
      ? 'A clean previous-period baseline is not available for the key metrics.'
      : null,
    insight.context?.attributionQuality === 'partial'
      ? 'Post-purchase revenue attribution is partial.'
      : null,
    insight.context?.attributionQuality === 'weak' || insight.context?.attributionQuality === 'none'
      ? 'Revenue attribution is limited for this read.'
      : null,
    insight.decisionReadiness === 'too_early' || insight.evidenceStrength === 'weak' || insight.isProvisional
      ? formatEvidenceNeeded(insight) || 'More active days or result volume are needed before treating this as firm.'
      : null,
    insight.type === 'change_improved' || insight.type === 'change_worsened'
      ? 'A controlled holdout is not available, so causality is not proven.'
      : null,
  ];
  const resolved = unique(missing, 4).filter((item) => !isHiddenRepeatedCaveat(insight, item));

  return resolved.length > 0
    ? resolved
    : ['No major missing evidence was flagged by the available data checks.'];
}

function buildConfidenceReason(insight: DailyInsight): string {
  const breakdown = insight.confidenceBreakdown || buildInsightConfidenceBreakdown(insight);

  return ensureSentence(breakdown.summary || breakdown.recommendation.reason);
}

function buildExpectedOutcome(insight: DailyInsight): string {
  const action = insight.action.toLowerCase();

  if (insight.type === 'change_worsened') {
    return 'Rolling back or isolating the change can show whether performance recovers.';
  }

  if (insight.type === 'change_improved') {
    return 'Keeping the change running can confirm whether the improvement holds.';
  }

  if (action.includes('pause') || action.includes('reduce')) {
    return 'Reducing exposure should limit inefficient spend if the visible pattern continues.';
  }

  if (action.includes('refresh') || insight.type === 'engagement_drop') {
    return 'Refreshing creative may reduce CPC or CPA if fatigue is causing the weaker response.';
  }

  if (action.includes('increase') || insight.type === 'scaling_opportunity') {
    return 'A small budget test can show whether efficiency holds with more spend.';
  }

  if (action.includes('wait') || insight.type === 'early_learning') {
    return 'Waiting should avoid overreacting while more complete data lands.';
  }

  if (action.includes('tracking') || action.includes('inspect') || action.includes('review') || insight.type === 'data_tracking_issue') {
    return 'Reviewing the funnel or tracking should make the next recommendation more reliable.';
  }

  if (insight.type === 'positive_spike' || insight.type === 'stable_performance') {
    return 'Keeping this measured should preserve the current signal while more proof builds.';
  }

  return 'Following this action should reduce the main visible risk if the pattern continues.';
}

function buildWhatWouldChangeThis(insight: DailyInsight): string {
  if (insight.type === 'change_improved' || insight.type === 'change_worsened') {
    return 'If performance reverses or another change overlaps the read, downgrade this before acting on it.';
  }

  if (['wasted_spend', 'traffic_without_results', 'funnel_mismatch', 'performance_drop', 'cost_increase', 'engagement_drop', 'traffic_quality_issue'].includes(insight.type)) {
    return 'If results recover or costs return to baseline in the next complete range, downgrade this to monitor.';
  }

  if (['scaling_opportunity', 'positive_spike'].includes(insight.type)) {
    return 'If efficiency falls after the next check or budget test, stop scaling and recheck the cause.';
  }

  if (insight.type === 'early_learning') {
    return 'If more clicks or results land without the same pattern, keep monitoring instead of acting.';
  }

  return 'If the next complete data window points in a different direction, update the recommendation.';
}

function buildCaveats(insight: DailyInsight): string[] {
  return unique([
    ...(insight.contextualInterpretation?.caveats || []),
    insight.financialImpactEstimate?.directionalOnly ? 'Impact estimate is directional.' : null,
    insight.policy?.shouldAvoidDefinitiveLanguage || insight.policy?.shouldPreferDirectionalLanguage
      ? 'Use this as directional guidance, not a guaranteed outcome.'
      : null,
    insight.isProvisional ? 'Signal is provisional.' : null,
    insight.context?.deliveryStatus === 'paused' ? 'Campaign is already paused.' : null,
    insight.context?.deliveryStatus === 'removed' ? 'Campaign is already removed.' : null,
    insight.type === 'change_improved' || insight.type === 'change_worsened'
      ? 'Before-and-after timing does not prove causality.'
      : null,
  ], 5).filter((item) => !isHiddenRepeatedCaveat(insight, item));
}

export function buildInsightTrustExplanation(insight: DailyInsight): InsightTrustExplanation {
  const why = ensureSentence(
    insight.why
    || insight.contextualInterpretation?.interpretation
    || insight.priority?.explanation
    || insight.whatHappened
    || `This recommendation is based on the visible performance signals for ${insight.entityName}.`,
  );
  const evidence = unique([
    insight.whatHappened,
    insight.signalReason,
    ...buildMetricEvidence(insight),
  ], 4);

  return {
    why,
    evidence: evidence.length > 0 ? evidence : [why],
    missingEvidence: buildMissingEvidence(insight),
    confidenceReason: buildConfidenceReason(insight),
    expectedOutcome: buildExpectedOutcome(insight),
    whatWouldChangeThis: buildWhatWouldChangeThis(insight),
    caveats: buildCaveats(insight),
  };
}

export function buildGlobalRecommendationTrustExplanation(input: {
  recommendation: MinimalGlobalRecommendation | null | undefined;
  insights: DailyInsight[];
  primaryRecommendation: MinimalOperationalPriority | null | undefined;
}): InsightTrustExplanation | null {
  if (!input.recommendation || input.insights.length === 0) {
    return null;
  }

  const primaryInsight = input.primaryRecommendation
    ? input.insights.find((insight) => insight.id === input.primaryRecommendation?.id) || null
    : input.insights[0] || null;
  const source = input.primaryRecommendation?.trustExplanation || primaryInsight?.trustExplanation || null;
  const weakCount = input.insights.filter((insight) => insight.evidenceStrength === 'weak' || insight.decisionReadiness === 'too_early').length;
  const sourceMissingEvidence = (source?.missingEvidence || []).filter((item) => (
    weakCount === 0 || item !== 'No major missing evidence was flagged by the available data checks.'
  ));
  const evidence = unique([
    source?.evidence[0],
    `${input.insights.length} ${input.insights.length === 1 ? 'recommendation is' : 'recommendations are'} based on the selected reporting range.`,
  ], 4);
  const missingEvidence = unique([
    ...sourceMissingEvidence,
    weakCount > 0 ? `${weakCount} ${weakCount === 1 ? 'signal is' : 'signals are'} still marked as weak or too early.` : null,
  ], 4);
  const caveats = unique([
    ...(source?.caveats || []),
    weakCount > 0 ? 'Weak signals should stay in monitor mode until more evidence lands.' : null,
  ], 5);

  return {
    why: ensureSentence(input.recommendation.summary || source?.why || 'The plan follows the clearest visible account signal.'),
    evidence,
    missingEvidence: missingEvidence.length > 0
      ? missingEvidence
      : ['No major missing evidence was flagged by the available data checks.'],
    confidenceReason: source?.confidenceReason
      || `${input.primaryRecommendation?.confidence === 'high' ? 'High' : input.primaryRecommendation?.confidence === 'medium' ? 'Moderate' : 'Low'} recommendation confidence because the plan follows the highest-priority visible signal.`,
    expectedOutcome: input.primaryRecommendation?.category === 'opportunity'
      ? 'Following the plan should test upside without treating it as guaranteed scale.'
      : input.primaryRecommendation?.category === 'fix_now'
        ? 'Following the plan should address the clearest visible risk before bigger budget moves.'
        : 'Following the plan should keep decisions measured while more evidence builds.',
    whatWouldChangeThis: source?.whatWouldChangeThis
      || 'If a clearer issue or winner appears in the next complete range, update the plan.',
    caveats,
  };
}
