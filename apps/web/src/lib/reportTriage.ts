import {
  buildReportBenchmarks,
  getCampaignEfficiencySignals,
  hasNegativeDelta,
  hasImprovingMomentum,
  hasPositiveDelta,
  hasSofteningMomentum,
  isStableDelta,
  isMaterialSpendRow,
  isZeroConversionRisk,
  type ReportBenchmarks,
} from './reportBenchmarks';
import { formatCount } from './formatters';
import {
  getCostOutcomeValue,
  getPrimaryOutcomeValue,
  resolveReportOutcomeMetricSelection,
} from './reportMetricModel';
import {
  resolveAccountInterpretation,
  type AccountInterpretationConfig,
  type AccountInterpretationSummary,
} from './accountInterpretation';
import type { ConversionOutcomeInterpretation } from './conversionOutcomeInterpretation';
import type { CampaignRow } from './types';

export type CampaignTriageKey = 'wastingSpend' | 'atRisk' | 'scaling' | 'relativeLeader' | 'recovering' | 'stable' | 'lowSignal';
export type CampaignTriageTone = 'danger' | 'warning' | 'success' | 'info' | 'neutral';
export type CampaignTriageGroupFilter = 'fixNow' | 'watch' | 'scalingCandidates' | 'stable' | 'unproven';
export type CampaignTriageFilter = 'all' | CampaignTriageGroupFilter | CampaignTriageKey;

type BusinessOutcomeCertainty = 'high' | 'medium' | 'low';
type EarlySignalStrength = 'strong' | 'weak' | 'meaningful';
type CampaignObjective = 'sales' | 'leads' | 'traffic' | 'audience_growth' | 'awareness' | 'unknown';
type CampaignPrimaryMetricName = 'clicks' | 'conversions' | 'impressions' | 'instagramFollows' | 'instagramProfileVisits';
type CampaignCostMetricName = 'cpa' | 'cpc' | 'cpm' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit';

interface CampaignPrimaryMetricContext {
  objective: CampaignObjective;
  primaryMetric: CampaignPrimaryMetricName;
  primaryValue: number | null;
  costMetric: CampaignCostMetricName;
  costValue: number | null;
  costLabel: string;
  primaryDelta: number | undefined;
  costDelta: number | undefined;
}

export interface CampaignTriageState {
  key: CampaignTriageKey;
  label: string;
  tone: CampaignTriageTone;
  summary: string;
}

export interface CampaignTriageLabelContext {
  accountInterpretation?: AccountInterpretationConfig | AccountInterpretationSummary | null;
  outcomeInterpretation?: ConversionOutcomeInterpretation | null;
}

export interface CampaignTriageContext extends CampaignTriageLabelContext {
  activeDays?: number;
  rangeDays?: number;
}

type CampaignTriageContextResolver = CampaignTriageContext | ((row: CampaignRow) => CampaignTriageContext | undefined);

const baseCampaignTriageStates: Record<Exclude<CampaignTriageKey, 'scaling' | 'relativeLeader'>, CampaignTriageState> = {
  wastingSpend: {
    key: 'wastingSpend',
    label: 'At risk',
    tone: 'danger',
    summary: 'Meaningful spend with no recorded conversions yet',
  },
  atRisk: {
    key: 'atRisk',
    label: 'At risk',
    tone: 'warning',
    summary: 'Efficiency is softer than visible peers on meaningful volume',
  },
  recovering: {
    key: 'recovering',
    label: 'Improving fastest',
    tone: 'info',
    summary: 'Recent deltas are improving again',
  },
  lowSignal: {
    key: 'lowSignal',
    label: 'Most unproven',
    tone: 'neutral',
    summary: 'Not enough recent signal to call this stable yet',
  },
  stable: {
    key: 'stable',
    label: 'Most stable',
    tone: 'neutral',
    summary: 'Enough recent signal to say performance looks steady',
  },
};

const objectiveKeywordMap: Array<{ objective: CampaignObjective; keywords: string[] }> = [
  { objective: 'audience_growth', keywords: ['instagram', 'інста', 'profile', 'profile_visit', 'followers', 'follow', 'audience', 'community', 'telegram', 'tg', 'channel'] },
  { objective: 'traffic', keywords: ['traffic', 'трафік', 'click', 'link_click', 'landing_page_view', 'tof'] },
  { objective: 'leads', keywords: ['lead', 'form', 'signup', 'sign_up', 'registration', 'complete_registration'] },
  { objective: 'sales', keywords: ['purchase', 'sales', 'checkout', 'conversion', 'conversions', 'revenue', 'roas', 'catalog', 'profit'] },
  { objective: 'awareness', keywords: ['reach', 'awareness', 'impression', 'impressions', 'brand', 'video views', 'video_view'] },
];

const campaignTriageGroupDefinitions: Record<CampaignTriageGroupFilter, { label: string; states: CampaignTriageKey[] }> = {
  fixNow: { label: 'Fix now', states: ['wastingSpend', 'atRisk'] },
  watch: { label: 'Watch', states: ['recovering'] },
  scalingCandidates: { label: 'Scaling candidates', states: ['scaling', 'relativeLeader'] },
  stable: { label: 'Stable', states: ['stable'] },
  unproven: { label: 'Unproven', states: ['lowSignal'] },
};

const campaignTriageGroupFilters = new Set<CampaignTriageGroupFilter>(Object.keys(campaignTriageGroupDefinitions) as CampaignTriageGroupFilter[]);

const cappedSuperlativeLabels: Record<string, string> = {
  'Most expensive traffic': 'Expensive traffic',
  'Most stable': 'Stable',
  'Most unproven': 'Unproven',
};

export function getCampaignTriageGroupFilter(key: CampaignTriageKey): CampaignTriageGroupFilter {
  return (Object.entries(campaignTriageGroupDefinitions).find(([, definition]) => definition.states.includes(key))?.[0] || 'unproven') as CampaignTriageGroupFilter;
}

function normalizeToken(value: string | null | undefined) {
  return String(value || '').trim().toLowerCase();
}

function isStoppedCampaign(row: CampaignRow) {
  const status = normalizeToken(row.status);
  return status.includes('pause')
    || status.includes('disable')
    || status.includes('remove')
    || status.includes('delete')
    || status.includes('archive');
}

export function inferCampaignObjective(row: CampaignRow, context?: CampaignTriageLabelContext): CampaignObjective {
  const explicit = `${normalizeToken(row.objective)} ${normalizeToken(row.optimizationGoal)} ${normalizeToken(row.bidStrategy)}`;
  const named = normalizeToken(row.campaignName);
  const matchedExplicit = objectiveKeywordMap.find((item) => item.keywords.some((keyword) => explicit.includes(keyword)));
  if (matchedExplicit) {
    return matchedExplicit.objective;
  }

  const matchedName = objectiveKeywordMap.find((item) => item.keywords.some((keyword) => named.includes(keyword)));
  if (matchedName) {
    return matchedName.objective;
  }

  const interpretation = resolveAccountInterpretation(context?.accountInterpretation || undefined);
  if (interpretation.primaryKpi === 'lead' || interpretation.primaryKpi === 'signup') return 'leads';
  if (interpretation.audienceBuildingMode || ['costPerFollower', 'audienceGrowth', 'engagement', 'messagingConversation'].includes(interpretation.primaryKpi)) return 'audience_growth';
  if (interpretation.primaryKpi === 'purchase') return 'sales';
  return 'unknown';
}

export function isSoftObjective(objective: CampaignObjective) {
  return objective === 'traffic' || objective === 'audience_growth' || objective === 'awareness';
}

function resolveCampaignPrimaryMetric(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageLabelContext): CampaignPrimaryMetricContext {
  const objective = inferCampaignObjective(row, context);
  if (objective === 'audience_growth') {
    if (row.instagramFollows !== null && row.instagramFollows !== undefined) {
      return {
        objective,
        primaryMetric: 'instagramFollows',
        primaryValue: row.instagramFollows,
        costMetric: 'costPerInstagramFollow',
        costValue: row.costPerInstagramFollow ?? null,
        costLabel: 'Cost per Instagram follow',
        primaryDelta: row.deltas.instagramFollows,
        costDelta: row.deltas.costPerInstagramFollow,
      };
    }

    if (row.instagramProfileVisits !== null && row.instagramProfileVisits !== undefined) {
      return {
        objective,
        primaryMetric: 'instagramProfileVisits',
        primaryValue: row.instagramProfileVisits,
        costMetric: 'costPerInstagramProfileVisit',
        costValue: row.costPerInstagramProfileVisit ?? null,
        costLabel: 'Cost per profile visit',
        primaryDelta: row.deltas.instagramProfileVisits,
        costDelta: row.deltas.costPerInstagramProfileVisit,
      };
    }
  }

  if (objective === 'traffic') {
    return {
      objective,
      primaryMetric: 'clicks',
      primaryValue: row.clicks,
      costMetric: 'cpc',
      costValue: row.cpc,
      costLabel: 'CPC',
      primaryDelta: row.deltas.clicks,
      costDelta: row.deltas.cpc,
    };
  }

  if (objective === 'awareness') {
    return {
      objective,
      primaryMetric: 'impressions',
      primaryValue: row.impressions,
      costMetric: 'cpm',
      costValue: row.cpm,
      costLabel: 'CPM',
      primaryDelta: row.deltas.impressions,
      costDelta: row.deltas.cpm,
    };
  }

  if (objective === 'sales' || objective === 'leads') {
    return {
      objective,
      primaryMetric: 'conversions',
      primaryValue: row.conversions ?? null,
      costMetric: 'cpa',
      costValue: row.cpa ?? null,
      costLabel: 'CPA',
      primaryDelta: row.deltas.conversions,
      costDelta: row.deltas.cpa,
    };
  }

  const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: context?.accountInterpretation, rows: [row] });
  return {
    objective,
    primaryMetric: metricSelection.primaryMetric,
    primaryValue: getPrimaryOutcomeValue(row, metricSelection) ?? null,
    costMetric: metricSelection.costMetric,
    costValue: getCostOutcomeValue(row, metricSelection),
    costLabel: metricSelection.costLabel,
    primaryDelta: metricSelection.primaryMetric === 'instagramFollows' ? row.deltas.instagramFollows : metricSelection.primaryMetric === 'instagramProfileVisits' ? row.deltas.instagramProfileVisits : row.deltas.conversions,
    costDelta: metricSelection.costMetric === 'costPerInstagramFollow' ? row.deltas.costPerInstagramFollow : metricSelection.costMetric === 'costPerInstagramProfileVisit' ? row.deltas.costPerInstagramProfileVisit : row.deltas.cpa,
  };
}

function certaintyRank(certainty: BusinessOutcomeCertainty) {
  switch (certainty) {
    case 'high':
      return 3;
    case 'medium':
      return 2;
    default:
      return 1;
  }
}

function minCertainty(left: BusinessOutcomeCertainty, right: BusinessOutcomeCertainty): BusinessOutcomeCertainty {
  return certaintyRank(left) <= certaintyRank(right) ? left : right;
}

function resolveBaseBusinessOutcomeCertainty(context?: CampaignTriageLabelContext): BusinessOutcomeCertainty {
  const interpretation = resolveAccountInterpretation(context?.accountInterpretation || undefined);

  switch (interpretation.primaryKpi) {
    case 'purchase':
      return interpretation.delayedMonetization ? 'medium' : 'high';
    case 'lead':
    case 'signup':
      return interpretation.delayedMonetization ? 'medium' : 'high';
    case 'messagingConversation':
      return 'medium';
    case 'costPerFollower':
    case 'engagement':
    case 'audienceGrowth':
      return 'low';
    default:
      return interpretation.delayedMonetization ? 'medium' : 'high';
  }
}

function resolveOutcomeCertainty(outcomeInterpretation?: ConversionOutcomeInterpretation | null): BusinessOutcomeCertainty | null {
  if (!outcomeInterpretation) {
    return null;
  }

  if (outcomeInterpretation.mode === 'business_heavy') {
    return 'high';
  }

  if (outcomeInterpretation.hasPrimaryBusinessOutcomes) {
    return 'medium';
  }

  if (outcomeInterpretation.mode === 'intent_heavy') {
    return 'medium';
  }

  return 'low';
}

function resolveBusinessOutcomeCertainty(context?: CampaignTriageLabelContext, objective?: CampaignObjective): BusinessOutcomeCertainty {
  const baseCertainty = objective === 'sales'
    ? 'high'
    : objective === 'leads'
      ? 'medium'
      : resolveBaseBusinessOutcomeCertainty(context);
  const outcomeCertainty = resolveOutcomeCertainty(context?.outcomeInterpretation);

  return outcomeCertainty ? minCertainty(baseCertainty, outcomeCertainty) : baseCertainty;
}

function resolvePortfolioObjective(objective: CampaignObjective | null | undefined, context?: CampaignTriageLabelContext): CampaignObjective {
  const interpretation = resolveAccountInterpretation(context?.accountInterpretation || undefined);
  if (objective === 'sales' || objective === 'leads') {
    return objective;
  }

  if (interpretation.primaryKpi === 'engagement' || interpretation.primaryKpi === 'messagingConversation') {
    return 'traffic';
  }

  if (objective && objective !== 'unknown') {
    return objective;
  }

  if (interpretation.audienceBuildingMode || interpretation.primaryKpi === 'costPerFollower' || interpretation.primaryKpi === 'audienceGrowth') {
    return 'audience_growth';
  }

  if (interpretation.primaryKpi === 'lead' || interpretation.primaryKpi === 'signup') {
    return 'leads';
  }

  if (interpretation.primaryKpi === 'purchase') {
    return 'sales';
  }

  return 'unknown';
}

function buildPositiveTriageState(
  key: Extract<CampaignTriageKey, 'scaling' | 'relativeLeader'>,
  context?: CampaignTriageLabelContext,
  objective?: CampaignObjective,
): CampaignTriageState {
  const portfolioObjective = resolvePortfolioObjective(objective, context);
  const certainty = resolveBusinessOutcomeCertainty(context, portfolioObjective);
  const tone = key === 'scaling' ? 'success' : 'info';

  if (portfolioObjective === 'audience_growth') {
    return {
      key,
      label: 'Best audience efficiency',
      tone,
      summary: key === 'scaling'
        ? 'Audience cost is ahead of visible peers with enough audience volume to use as the active benchmark'
        : 'Audience cost is ahead of visible peers, but audience volume still needs confirmation',
    };
  }

  if (portfolioObjective === 'traffic' || portfolioObjective === 'awareness') {
    return {
      key,
      label: 'Best traffic efficiency',
      tone,
      summary: key === 'scaling'
        ? 'Traffic cost is ahead of visible peers with enough volume to use as the active benchmark'
        : 'Traffic cost is ahead of visible peers, but downstream outcome quality still needs confirmation',
    };
  }

  if (certainty === 'high') {
    return {
      key,
      label: 'Best current performer',
      tone,
      summary: key === 'scaling'
        ? 'CPA, ROAS, or revenue is ahead of visible peers with enough outcome depth to scale carefully'
        : 'CPA, ROAS, or revenue is ahead of visible peers, but not with enough outcome depth to scale yet',
    };
  }

  if (certainty === 'medium') {
    return {
      key,
      label: 'Best current performer',
      tone,
      summary: key === 'scaling'
        ? 'CPA or result cost is ahead of visible peers, but the tracked result is still a softer or delayed outcome'
        : 'CPA or result cost is ahead of visible peers, but the tracked result is still a softer or delayed proof point',
    };
  }

  return {
    key,
    label: 'Best current performer',
    tone,
    summary: key === 'scaling'
      ? 'Efficiency is ahead of visible peers, but business impact is still indirect'
      : 'Efficiency is ahead of visible peers, but business impact still needs confirmation',
  };
}

export function buildCampaignTriageOptions(
  context?: CampaignTriageLabelContext,
): Array<{ value: CampaignTriageFilter; label: string }> {
  void context;
  return [
    { value: 'all', label: 'All groups' },
    { value: 'fixNow', label: campaignTriageGroupDefinitions.fixNow.label },
    { value: 'watch', label: campaignTriageGroupDefinitions.watch.label },
    { value: 'scalingCandidates', label: campaignTriageGroupDefinitions.scalingCandidates.label },
    { value: 'stable', label: campaignTriageGroupDefinitions.stable.label },
    { value: 'unproven', label: campaignTriageGroupDefinitions.unproven.label },
  ];
}


export function formatCampaignTriageCountSummary(
  key: Exclude<CampaignTriageFilter, 'all'>,
  count: number,
  context?: CampaignTriageLabelContext,
) {
  if (count <= 0) {
    return null;
  }

  switch (key) {
    case 'fixNow':
      return `${count} ${count === 1 ? 'campaign needs' : 'campaigns need'} fixing now`;
    case 'watch':
      return `${count} ${count === 1 ? 'campaign needs' : 'campaigns need'} watching`;
    case 'scalingCandidates':
      return `${count} scaling candidate${count === 1 ? '' : 's'}`;
    case 'wastingSpend':
      return `${count} likely wasting spend`;
    case 'atRisk':
      return `${count} directional risk`;
    case 'scaling': {
      const label = buildPositiveTriageState('scaling', context).label;
      return formatPositiveRankingCount(label, count);
    }
    case 'relativeLeader': {
      const label = buildPositiveTriageState('relativeLeader', context).label;
      return formatPositiveRankingCount(label, count);
    }
    case 'recovering':
      return `${count} improving fastest`;
    case 'lowSignal':
    case 'unproven':
      return `${count} unproven`;
    case 'stable':
      return `${count} stable`;
    default:
      return null;
  }
}

function pluralize(value: number, singular: string) {
  return `${value} ${singular}${value === 1 ? '' : 's'}`;
}

function capitalizeFirst(value: string) {
  return value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : value;
}

function formatPositiveRankingCount(label: string, count: number) {
  if (label === 'Best audience efficiency') {
    return `${count} best audience-efficiency performer${count === 1 ? '' : 's'}`;
  }

  if (label === 'Best traffic efficiency') {
    return `${count} best traffic-efficiency performer${count === 1 ? '' : 's'}`;
  }

  return `${count} best current performer${count === 1 ? '' : 's'}`;
}

function resolveOutcomeSummaryLabels(context?: CampaignTriageLabelContext) {
  const outcomeMetricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: context?.accountInterpretation });
  if (outcomeMetricSelection.usesInstagramFollows) {
    return {
      singular: 'Instagram follow',
      plural: 'Instagram follows',
    };
  }

  if (outcomeMetricSelection.usesInstagramProfileVisits) {
    return {
      singular: 'profile visit',
      plural: 'profile visits',
    };
  }

  const interpretation = resolveAccountInterpretation(context?.accountInterpretation || undefined);

  if (interpretation.usesCustomPrimaryResultLabels) {
    return {
      singular: interpretation.primaryResultSingular,
      plural: interpretation.primaryResultPlural,
    };
  }

  return {
    singular: 'business outcome',
    plural: 'business outcomes',
  };
}

function buildSparseOutcomeSummary(primaryResults: number | null | undefined, context?: CampaignTriageLabelContext) {
  const normalizedConversions = Math.max(0, primaryResults || 0);
  const outcomeLabels = resolveOutcomeSummaryLabels(context);

  if (normalizedConversions > 0) {
    const formattedConversions = formatCount(normalizedConversions, 1);
    const outcomeLabel = normalizedConversions === 1 ? outcomeLabels.singular : outcomeLabels.plural;

    return `Traffic is meaningful, but only ${formattedConversions} ${outcomeLabel} so far`;
  }

  return `Traffic is meaningful, but no ${outcomeLabels.plural} yet`;
}

function buildWeakOutcomeSummary(context?: CampaignTriageLabelContext) {
  return `Volume is there, but ${resolveOutcomeSummaryLabels(context).plural} are still thin for the spend`;
}

function getPrimaryBenchmarkMedian(benchmarks: ReportBenchmarks, metricName: CampaignPrimaryMetricName) {
  switch (metricName) {
    case 'clicks':
      return benchmarks.medianClicks;
    case 'impressions':
      return benchmarks.medianImpressions;
    case 'instagramFollows':
      return benchmarks.medianInstagramFollows;
    case 'instagramProfileVisits':
      return benchmarks.medianInstagramProfileVisits;
    case 'conversions':
    default:
      return benchmarks.medianConversions;
  }
}

function getCostBenchmarkMedian(benchmarks: ReportBenchmarks, metricName: CampaignCostMetricName) {
  switch (metricName) {
    case 'cpc':
      return benchmarks.medianCpc;
    case 'cpm':
      return benchmarks.medianCpm;
    case 'costPerInstagramFollow':
      return benchmarks.medianCostPerInstagramFollow;
    case 'costPerInstagramProfileVisit':
      return benchmarks.medianCostPerInstagramProfileVisit;
    case 'cpa':
    default:
      return benchmarks.medianCpa;
  }
}

function getGoalAwareEfficiencySignals(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageLabelContext) {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  const defaultSignals = getCampaignEfficiencySignals(row, benchmarks);
  const defaultSignalsMatchPrimaryMetric = benchmarks.primaryMetric === primaryMetric.primaryMetric
    && benchmarks.costMetric === primaryMetric.costMetric;
  const baseSignals = defaultSignalsMatchPrimaryMetric
    ? defaultSignals
    : {
        expensiveCpa: false,
        efficientCpa: false,
        strongConversions: false,
        strongEfficiency: defaultSignals.strongReturn,
        strongReturn: defaultSignals.strongReturn,
        weakEfficiency: defaultSignals.weakReturn,
        weakReturn: defaultSignals.weakReturn,
      };
  const primaryMedian = getPrimaryBenchmarkMedian(benchmarks, primaryMetric.primaryMetric);
  const costMedian = getCostBenchmarkMedian(benchmarks, primaryMetric.costMetric);
  const costValue = primaryMetric.costValue;
  const primaryValue = primaryMetric.primaryValue;
  const efficientCost = costValue !== null && costMedian !== null && costMedian > 0 && costValue <= costMedian * 0.8;
  const expensiveCost = costValue !== null && costMedian !== null && costMedian > 0 && costValue >= costMedian * 1.25;
  const strongPrimary = primaryValue !== null && primaryMedian !== null && primaryMedian > 0 && primaryValue >= primaryMedian * 1.25;
  const strongRevenue = !isSoftObjective(primaryMetric.objective)
    && row.revenue !== null
    && benchmarks.medianRevenue !== null
    && benchmarks.medianRevenue > 0
    && row.revenue >= benchmarks.medianRevenue * 1.25;

  if (!isSoftObjective(primaryMetric.objective)) {
    return {
      ...baseSignals,
      expensiveCpa: baseSignals.expensiveCpa || expensiveCost,
      efficientCpa: baseSignals.efficientCpa || efficientCost,
      strongConversions: baseSignals.strongConversions || strongPrimary || strongRevenue,
      strongEfficiency: baseSignals.strongEfficiency || efficientCost || strongPrimary || strongRevenue,
      weakEfficiency: baseSignals.weakEfficiency || expensiveCost,
    };
  }

  const improvingCost = hasNegativeDelta(primaryMetric.costDelta, 'strong');
  const worseningCost = hasPositiveDelta(primaryMetric.costDelta, 'strong');
  const improvingVolume = hasPositiveDelta(primaryMetric.primaryDelta, 'strong');

  return {
    expensiveCpa: expensiveCost || worseningCost,
    efficientCpa: efficientCost || improvingCost,
    strongConversions: strongPrimary || improvingVolume,
    strongEfficiency: (efficientCost || strongPrimary || (improvingCost && (primaryValue ?? 0) > 0)) && !expensiveCost,
    strongReturn: false,
    weakEfficiency: expensiveCost || worseningCost,
    weakReturn: false,
  };
}

function hasGoalImprovingMomentum(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageLabelContext) {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  if (!isSoftObjective(primaryMetric.objective)) {
    return hasImprovingMomentum(row, benchmarks);
  }

  return hasPositiveDelta(primaryMetric.primaryDelta, 'strong')
    || hasNegativeDelta(primaryMetric.costDelta, 'strong');
}

function hasGoalSofteningMomentum(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageLabelContext) {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  if (!isSoftObjective(primaryMetric.objective)) {
    return hasSofteningMomentum(row, benchmarks);
  }

  return hasNegativeDelta(primaryMetric.primaryDelta, 'strong')
    || hasPositiveDelta(primaryMetric.costDelta, 'strong');
}

function buildAtRiskState(
  row: CampaignRow,
  benchmarks: ReportBenchmarks,
  context?: CampaignTriageLabelContext,
): CampaignTriageState {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  const efficiencySignals = getGoalAwareEfficiencySignals(row, benchmarks, context);

  if (isSoftObjective(primaryMetric.objective) && efficiencySignals.expensiveCpa) {
    return {
      ...baseCampaignTriageStates.atRisk,
      label: 'Most expensive traffic',
      summary: `${capitalizeFirst(primaryMetric.costLabel)} is above visible peers on meaningful volume`,
    };
  }

  if (efficiencySignals.weakReturn) {
    return {
      ...baseCampaignTriageStates.atRisk,
      summary: 'ROAS is trailing visible peers on meaningful volume',
    };
  }

  if (efficiencySignals.expensiveCpa) {
    return {
      ...baseCampaignTriageStates.atRisk,
      summary: `${capitalizeFirst(primaryMetric.costLabel)} is above visible peers on meaningful volume`,
    };
  }

  if (hasGoalSofteningMomentum(row, benchmarks, context)) {
    return {
      ...baseCampaignTriageStates.atRisk,
      summary: isSoftObjective(primaryMetric.objective)
        ? 'Recent traffic efficiency is softening against this campaign\'s baseline'
        : 'Recent efficiency is softening against this campaign\'s baseline',
    };
  }

  if (hasWeakAbsoluteOutcome(row, benchmarks)) {
    return {
      ...baseCampaignTriageStates.atRisk,
      summary: buildWeakOutcomeSummary(context),
    };
  }

  return baseCampaignTriageStates.atRisk;
}

function resolveEarlySignalStrength(
  row: CampaignRow,
  thresholds: ReturnType<typeof resolveSignalThresholds>,
  benchmarks: ReportBenchmarks,
  context?: CampaignTriageLabelContext,
): EarlySignalStrength {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  const reportedConversions = primaryMetric.primaryValue;
  const conversions = reportedConversions ?? 0;
  const hasMeaningfulTraffic = row.spend >= thresholds.meaningfulSpend || row.clicks >= thresholds.meaningfulClicks;

  if (
    (row.roas !== null && row.roas >= 1.5 && conversions >= thresholds.minConversions)
    || (row.roas === null && conversions >= Math.max(thresholds.minConversions + 1, 3))
  ) {
    return 'strong';
  }

  if ((row.roas !== null && row.roas < 1) || (hasMeaningfulTraffic && reportedConversions === 0)) {
    return 'weak';
  }

  return 'meaningful';
}

function buildMeaningfulNewCampaignSummary(activeDays: number, strength: EarlySignalStrength) {
  if (activeDays <= 1) {
    return `Only ${pluralize(activeDays, 'active day')}, so this is a first read, not a trusted trend yet`;
  }

  if (strength === 'strong') {
    return `Only ${pluralize(activeDays, 'active day')}, so the trend is still thin even though early efficiency is strong`;
  }

  if (strength === 'weak') {
    return `Only ${pluralize(activeDays, 'active day')}, so the trend is still thin and early efficiency needs more proof`;
  }

  return `Only ${pluralize(activeDays, 'active day')}, so the trend is still thin even though volume is already meaningful`;
}

function resolveSignalThresholds(benchmarks: ReportBenchmarks) {
  const meaningfulSpend = Math.max(benchmarks.materialSpend, 18);
  const meaningfulClicks = Math.max(20, Math.min(120, Math.round((benchmarks.medianClicks || 0) * 0.6)));

  return {
    lowVolumeClicks: Math.max(12, Math.round(meaningfulClicks * 0.6)),
    lowVolumeImpressions: 1200,
    lowVolumeSpend: Math.max(10, Math.round(meaningfulSpend * 0.5)),
    meaningfulClicks,
    meaningfulSpend,
    minConversions: 2,
  };
}

function hasEnoughSignalForStableState(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageContext) {
  const thresholds = resolveSignalThresholds(benchmarks);
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  const activeDays = typeof context?.activeDays === 'number' ? context.activeDays : null;
  const enoughActiveDays = activeDays === null
    || activeDays >= Math.min(Math.max(context?.rangeDays || activeDays || 1, 1), 3);

  return (row.spend >= thresholds.meaningfulSpend || row.clicks >= thresholds.meaningfulClicks)
    && enoughActiveDays
    && row.clicks >= thresholds.meaningfulClicks
    && (primaryMetric.primaryValue ?? 0) >= (isSoftObjective(primaryMetric.objective) ? 1 : 2)
    && (row.roas !== null || primaryMetric.costValue !== null || isSoftObjective(primaryMetric.objective));
}

function hasMeaningfulRecentMovement(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageLabelContext) {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  if (isSoftObjective(primaryMetric.objective)) {
    return !isStableDelta(primaryMetric.primaryDelta, 'material')
      || !isStableDelta(primaryMetric.costDelta, 'material')
      || !isStableDelta(row.deltas.spend, 'material');
  }

  return !isStableDelta(row.deltas.roas)
    || !isStableDelta(primaryMetric.primaryDelta, 'material')
    || !isStableDelta(primaryMetric.costDelta, 'material')
    || !isStableDelta(row.deltas.spend, 'material');
}

function hasMixedSignal(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageLabelContext) {
  const efficiencySignals = getGoalAwareEfficiencySignals(row, benchmarks, context);

  return (efficiencySignals.strongReturn || efficiencySignals.efficientCpa || efficiencySignals.strongConversions)
    && (efficiencySignals.weakReturn || efficiencySignals.expensiveCpa);
}

function hasWeakAbsoluteOutcome(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageLabelContext) {
  const thresholds = resolveSignalThresholds(benchmarks);
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);

  if (isSoftObjective(primaryMetric.objective)) {
    return row.spend >= thresholds.meaningfulSpend && (primaryMetric.primaryValue ?? 0) <= 0;
  }

  if (row.roas !== null && row.roas < 1) {
    return true;
  }

  return row.spend >= thresholds.meaningfulSpend && (primaryMetric.primaryValue ?? 0) <= 1;
}

function hasScaleReadyEvidence(
  row: CampaignRow,
  benchmarks: ReportBenchmarks,
  context?: CampaignTriageContext,
) {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  if (!hasEnoughSignalForStableState(row, benchmarks, context) || hasWeakAbsoluteOutcome(row, benchmarks, context)) {
    return false;
  }

  if ((primaryMetric.primaryValue ?? 0) < (isSoftObjective(primaryMetric.objective) ? 8 : 3)) {
    return false;
  }

  if (isSoftObjective(primaryMetric.objective)) {
    return primaryMetric.costValue !== null && (primaryMetric.primaryValue ?? 0) >= 8;
  }

  if (row.roas !== null) {
    return row.roas >= 1.5;
  }

  return primaryMetric.costValue !== null && (primaryMetric.primaryValue ?? 0) >= (isSoftObjective(primaryMetric.objective) ? 8 : 4);
}

function buildLowSignalState(row: CampaignRow, benchmarks: ReportBenchmarks, context?: CampaignTriageContext): CampaignTriageState {
  const thresholds = resolveSignalThresholds(benchmarks);
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);
  const activeDays = typeof context?.activeDays === 'number' ? context.activeDays : null;
  const rangeDays = Math.max(context?.rangeDays || activeDays || 1, 1);
  const minTrendDays = rangeDays <= 2 ? Math.max(rangeDays, 1) : 3;
  const hasMeaningfulTraffic = row.spend >= thresholds.meaningfulSpend || row.clicks >= thresholds.meaningfulClicks;

  if (
    row.spend <= thresholds.lowVolumeSpend
    && row.clicks <= thresholds.lowVolumeClicks
    && row.impressions <= thresholds.lowVolumeImpressions
  ) {
    return {
      ...baseCampaignTriageStates.lowSignal,
      label: 'Low volume',
      summary: row.clicks > 0
        ? `Only ${pluralize(Math.round(row.clicks), 'click')} so far, so volume is still too light to compare`
        : row.impressions > 0
          ? `Only ${pluralize(Math.round(row.impressions), 'impression')} so far, so volume is still too light to compare`
          : 'Too little activity to compare yet',
    };
  }

  if (!hasMeaningfulTraffic) {
    return {
      ...baseCampaignTriageStates.lowSignal,
      label: 'Low volume',
      summary: row.clicks > 0
        ? `Only ${pluralize(Math.round(row.clicks), 'click')} so far, so volume is still too light to compare`
        : row.spend > 0
          ? 'Spend is still too light to compare'
          : 'Too little activity to compare yet',
    };
  }

  if (activeDays !== null && activeDays <= 1) {
    return {
      ...baseCampaignTriageStates.lowSignal,
      label: 'Most unproven',
      summary: buildMeaningfulNewCampaignSummary(activeDays, resolveEarlySignalStrength(row, thresholds, benchmarks, context)),
    };
  }

  if (activeDays !== null && hasMeaningfulTraffic && activeDays < minTrendDays) {
    return {
      ...baseCampaignTriageStates.lowSignal,
      label: 'Most unproven',
      summary: buildMeaningfulNewCampaignSummary(activeDays, resolveEarlySignalStrength(row, thresholds, benchmarks, context)),
    };
  }

  if (hasMeaningfulTraffic && (primaryMetric.primaryValue ?? 0) < (isSoftObjective(primaryMetric.objective) ? 1 : thresholds.minConversions)) {
    return {
      ...baseCampaignTriageStates.lowSignal,
      label: 'Most unproven',
      summary: isSoftObjective(primaryMetric.objective)
        ? `${capitalizeFirst(primaryMetric.costLabel)} is measurable, but downstream sales attribution is not connected yet`
        : buildSparseOutcomeSummary(primaryMetric.primaryValue, context),
    };
  }

  if (hasMeaningfulTraffic && hasMixedSignal(row, benchmarks, context)) {
    return {
      ...baseCampaignTriageStates.lowSignal,
      label: 'Most unproven',
      summary: 'Enough volume, but results are still mixed',
    };
  }

  if (activeDays !== null && hasMeaningfulTraffic && !hasMeaningfulRecentMovement(row, benchmarks, context)) {
    return {
      ...baseCampaignTriageStates.lowSignal,
      label: 'Most unproven',
      summary: 'Volume is meaningful, but the recent trend is still too quiet to trust',
    };
  }

  return baseCampaignTriageStates.lowSignal;
}

export function getCampaignTriageState(
  row: CampaignRow,
  benchmarks?: ReportBenchmarks,
  context?: CampaignTriageContext,
): CampaignTriageState {
  const resolvedBenchmarks = benchmarks || buildReportBenchmarks([row], context?.accountInterpretation);
  const primaryMetric = resolveCampaignPrimaryMetric(row, resolvedBenchmarks, context);
  const materialSpend = isMaterialSpendRow(row, resolvedBenchmarks);
  const enoughSignalForStableState = hasEnoughSignalForStableState(row, resolvedBenchmarks, context);
  const efficiencySignals = getGoalAwareEfficiencySignals(row, resolvedBenchmarks, context);
  const improvingMomentum = hasGoalImprovingMomentum(row, resolvedBenchmarks, context);
  const softeningMomentum = hasGoalSofteningMomentum(row, resolvedBenchmarks, context);
  const weakAbsoluteOutcome = hasWeakAbsoluteOutcome(row, resolvedBenchmarks, context);
  const stoppedCampaign = isStoppedCampaign(row);

  if (!isSoftObjective(primaryMetric.objective) && isZeroConversionRisk(row, resolvedBenchmarks)) {
    const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: context?.accountInterpretation, rows: [row] });
    return {
      ...baseCampaignTriageStates.wastingSpend,
      summary: metricSelection.usesInstagramFollows
        ? 'Meaningful spend with no recorded Instagram follows yet'
        : metricSelection.usesInstagramProfileVisits
          ? 'Meaningful spend with no recorded profile visits yet'
          : baseCampaignTriageStates.wastingSpend.summary,
    };
  }

  if (stoppedCampaign) {
    if (materialSpend && (efficiencySignals.weakEfficiency || softeningMomentum || (enoughSignalForStableState && weakAbsoluteOutcome))) {
      return buildAtRiskState(row, resolvedBenchmarks, context);
    }

    if (!enoughSignalForStableState) {
      return buildLowSignalState(row, resolvedBenchmarks, context);
    }

    return {
      ...baseCampaignTriageStates.stable,
      summary: 'Paused or removed historical benchmark; not an active budget recommendation',
    };
  }

  if (materialSpend && efficiencySignals.strongEfficiency && !softeningMomentum && hasScaleReadyEvidence(row, resolvedBenchmarks, context)) {
    return buildPositiveTriageState('scaling', context, primaryMetric.objective);
  }

  if (materialSpend && enoughSignalForStableState && efficiencySignals.strongEfficiency && !softeningMomentum && !weakAbsoluteOutcome) {
    return buildPositiveTriageState('relativeLeader', context, primaryMetric.objective);
  }

  if (materialSpend && improvingMomentum && !efficiencySignals.weakEfficiency && !weakAbsoluteOutcome) {
    return baseCampaignTriageStates.recovering;
  }

  if (materialSpend && (efficiencySignals.weakEfficiency || softeningMomentum || (enoughSignalForStableState && weakAbsoluteOutcome))) {
    return buildAtRiskState(row, resolvedBenchmarks, context);
  }

  if (!enoughSignalForStableState) {
    return buildLowSignalState(row, resolvedBenchmarks, context);
  }

  return baseCampaignTriageStates.stable;
}

function resolveCampaignTriageContext(resolver: CampaignTriageContextResolver | undefined, row: CampaignRow) {
  return typeof resolver === 'function' ? resolver(row) : resolver;
}

export function getCampaignTriageSuperlativeLimit(rowCount: number) {
  if (rowCount <= 0) {
    return 0;
  }

  if (rowCount < 10) {
    return 1;
  }

  if (rowCount <= 30) {
    return 3;
  }

  return 5;
}

function finiteMetric(value: number | null | undefined, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function comparePriorityValues(left: number[], right: number[]) {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;
    if (leftValue !== rightValue) {
      return rightValue - leftValue;
    }
  }

  return 0;
}

function getCappedSuperlativePriority(
  row: CampaignRow,
  state: CampaignTriageState,
  benchmarks: ReportBenchmarks,
  context?: CampaignTriageContext,
) {
  const primaryMetric = resolveCampaignPrimaryMetric(row, benchmarks, context);

  if (state.label === 'Most expensive traffic') {
    return [
      finiteMetric(primaryMetric.costValue),
      finiteMetric(row.spend),
      finiteMetric(primaryMetric.primaryValue),
      finiteMetric(row.clicks),
    ];
  }

  if (state.label === 'Most unproven') {
    const activeDays = typeof context?.activeDays === 'number' ? Math.max(0, context.activeDays) : 99;
    return [
      activeDays * -1,
      finiteMetric(row.spend),
      finiteMetric(row.clicks),
      finiteMetric(primaryMetric.primaryValue) * -1,
    ];
  }

  if (state.label === 'Most stable') {
    return [
      isStoppedCampaign(row) ? 0 : 1,
      finiteMetric(row.spend),
      finiteMetric(row.clicks),
    ];
  }

  return [finiteMetric(row.spend), finiteMetric(row.clicks)];
}

export function getCappedCampaignTriageStates(
  rows: CampaignRow[],
  benchmarks?: ReportBenchmarks,
  contextResolver?: CampaignTriageContextResolver,
) {
  const firstContext = rows[0] ? resolveCampaignTriageContext(contextResolver, rows[0]) : undefined;
  const resolvedBenchmarks = benchmarks || buildReportBenchmarks(rows, firstContext?.accountInterpretation);
  const entries = rows.map((row, index) => {
    const context = resolveCampaignTriageContext(contextResolver, row);
    return {
      context,
      index,
      row,
      state: getCampaignTriageState(row, resolvedBenchmarks, context),
    };
  });
  const allowedSuperlativeRows = new Set<CampaignRow>();
  const limit = getCampaignTriageSuperlativeLimit(rows.length);

  Object.keys(cappedSuperlativeLabels).forEach((label) => {
    entries
      .filter((entry) => entry.state.label === label)
      .sort((left, right) => {
        const priorityComparison = comparePriorityValues(
          getCappedSuperlativePriority(left.row, left.state, resolvedBenchmarks, left.context),
          getCappedSuperlativePriority(right.row, right.state, resolvedBenchmarks, right.context),
        );

        if (priorityComparison !== 0) {
          return priorityComparison;
        }

        return left.index - right.index;
      })
      .slice(0, limit)
      .forEach((entry) => allowedSuperlativeRows.add(entry.row));
  });

  return entries.reduce((stateByRow, entry) => {
    const fallbackLabel = cappedSuperlativeLabels[entry.state.label];
    stateByRow.set(
      entry.row,
      fallbackLabel && !allowedSuperlativeRows.has(entry.row)
        ? { ...entry.state, label: fallbackLabel }
        : entry.state,
    );
    return stateByRow;
  }, new Map<CampaignRow, CampaignTriageState>());
}

export function matchesCampaignTriageFilter(
  row: CampaignRow,
  filter: CampaignTriageFilter,
  benchmarks?: ReportBenchmarks,
  context?: CampaignTriageContext,
) {
  if (filter === 'all') {
    return true;
  }

  const stateKey = getCampaignTriageState(row, benchmarks, context).key;
  if (campaignTriageGroupFilters.has(filter as CampaignTriageGroupFilter)) {
    return campaignTriageGroupDefinitions[filter as CampaignTriageGroupFilter].states.includes(stateKey);
  }

  return stateKey === filter;
}
