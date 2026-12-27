import { shouldDeemphasizeRoasForContext, type CampaignDecisionContextSummary } from './context';
import type { DailyInsight, InsightMetricName, InsightMetrics } from './types';

export interface ContextualInterpretation {
  status: 'excellent' | 'strong' | 'stable' | 'mixed' | 'weak' | 'poor' | 'unclear';
  interpretation: string;
  comparedTo: {
    accountAverage?: string;
    previousWindow?: string;
    peerCampaigns?: string;
  };
  caveats: string[];
  directionalOnly: boolean;
}

type ContextualInterpretationContext = CampaignDecisionContextSummary | null | undefined;

function metric(metrics: InsightMetrics | null | undefined, metricName: InsightMetricName) {
  return metrics?.[metricName] || null;
}

function formatDelta(delta: number) {
  const rounded = Math.round(delta * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

function previousWindowComparison(metrics: InsightMetrics | null | undefined, primaryMetric: InsightMetricName) {
  const primary = metric(metrics, primaryMetric);
  if (!primary || primary.deltaPercentage === null || primary.deltaPercentage === undefined) {
    return undefined;
  }

  return `${primaryMetric} ${formatDelta(primary.deltaPercentage)} vs ${primary.comparison === 'trailing_7d_avg' ? 'recent average' : 'previous window'}`;
}

function isAudienceGoal(context: ContextualInterpretationContext) {
  return context?.primaryGoal === 'audience_growth' || context?.primaryGoal === 'engagement' || context?.primaryGoal === 'awareness';
}

function resolvePrimaryMetric(context: ContextualInterpretationContext, metrics: InsightMetrics | null | undefined): InsightMetricName {
  if (shouldDeemphasizeRoasForContext(context)) {
    if (metric(metrics, 'costPerInstagramProfileVisit')) return 'costPerInstagramProfileVisit';
    if (metric(metrics, 'instagramProfileVisits')) return 'instagramProfileVisits';
    if (metric(metrics, 'costPerInstagramFollow')) return 'costPerInstagramFollow';
    if (metric(metrics, 'instagramFollows')) return 'instagramFollows';
    if (metric(metrics, 'cpc')) return 'cpc';
    if (metric(metrics, 'clicks')) return 'clicks';
  }

  if (isAudienceGoal(context)) {
    return metric(metrics, 'costPerInstagramFollow') ? 'costPerInstagramFollow' : 'instagramFollows';
  }

  if (metric(metrics, 'roas')) return 'roas';
  if (metric(metrics, 'cpa')) return 'cpa';
  return 'conversions';
}

function resolveStatus(insightType: DailyInsight['type'] | undefined, context: ContextualInterpretationContext): ContextualInterpretation['status'] {
  if (context?.evidenceQuality === 'insufficient') return 'unclear';
  if (insightType === 'wasted_spend') return 'poor';
  if (insightType === 'performance_drop' || insightType === 'cost_increase' || insightType === 'traffic_quality_issue') return 'weak';
  if (insightType === 'engagement_drop') return 'mixed';
  if (insightType === 'scaling_opportunity') return context?.evidenceQuality === 'strong' ? 'excellent' : 'strong';
  if (insightType === 'positive_spike') return 'strong';
  if (insightType === 'stable_performance') return 'stable';
  if (insightType === 'early_learning') return 'unclear';
  return 'mixed';
}

function buildInterpretation(input: {
  context: ContextualInterpretationContext;
  status: ContextualInterpretation['status'];
  insightType?: DailyInsight['type'];
  directionalOnly: boolean;
}) {
  if (isAudienceGoal(input.context)) {
    if (input.status === 'poor' || input.status === 'weak') {
      return 'Audience growth efficiency is weakening, but revenue impact should not be judged by ROAS alone.';
    }

    if (input.status === 'strong' || input.status === 'excellent') {
      return 'Audience acquisition efficiency is improving relative to the visible account signals.';
    }

    return 'Audience growth is still a directional read, so judge it on cost per audience member and retention signals first.';
  }

  if (input.directionalOnly) {
    return 'Performance is directionally interpretable, but attribution quality limits how definitive this recommendation should be.';
  }

  switch (input.status) {
    case 'excellent':
      return 'This is one of the strongest visible performers and has enough evidence for a measured budget test.';
    case 'strong':
      return 'Performance is ahead of the recent baseline, but it still deserves a controlled next step.';
    case 'stable':
      return 'Performance is stable enough to keep running, with no urgent intervention needed.';
    case 'poor':
      return 'Spend is not translating into enough business outcomes, so this is the clearest downside risk.';
    case 'weak':
      return 'Efficiency is weaker than the recent baseline and should be reviewed before more budget is added.';
    case 'unclear':
      return 'The campaign is not proven yet; wait for more evidence before making an aggressive change.';
    default:
      return 'Signals are mixed, so use this as guidance rather than a final verdict.';
  }
}

export function buildContextualInterpretation(
  context: ContextualInterpretationContext,
  metrics: InsightMetrics | null | undefined,
  baselines?: { insightType?: DailyInsight['type']; peerSummary?: string | null } | null,
): ContextualInterpretation {
  const directionalOnly = Boolean(
    context?.attributionQuality === 'weak'
    || context?.attributionQuality === 'none'
    || context?.evidenceQuality === 'weak'
    || context?.evidenceQuality === 'insufficient'
    || context?.lifecycleStage === 'new'
    || isAudienceGoal(context),
  );
  const status = resolveStatus(baselines?.insightType, context);
  const primaryMetric = resolvePrimaryMetric(context, metrics);
  const caveats = [
    directionalOnly ? 'Directional only' : null,
    context?.lifecycleStage === 'new' ? 'New campaign' : null,
    context?.attributionQuality === 'weak' || context?.attributionQuality === 'none' ? 'Attribution quality is limited' : null,
    isAudienceGoal(context) ? 'Use audience efficiency before ROAS' : null,
    shouldDeemphasizeRoasForContext(context) ? 'Revenue attribution is limited; evaluate audience efficiency first' : null,
  ].filter((value): value is string => Boolean(value));

  return {
    status,
    interpretation: buildInterpretation({ context, status, insightType: baselines?.insightType, directionalOnly }),
    comparedTo: {
      previousWindow: previousWindowComparison(metrics, primaryMetric),
      ...(baselines?.peerSummary ? { peerCampaigns: baselines.peerSummary } : {}),
    },
    caveats: Array.from(new Set(caveats)),
    directionalOnly,
  };
}
