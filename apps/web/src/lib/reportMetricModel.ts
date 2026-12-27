import {
  resolveAccountInterpretation,
  type AccountInterpretationConfig,
  type AccountInterpretationSummary,
  type ResolvedAccountInterpretation,
} from './accountInterpretation';
import type { AudienceGrowthMetricSummary } from './audienceGrowthMetrics';
import type { CampaignRow } from './types';

export type ReportPrimaryOutcomeMetric = 'conversions' | 'instagramFollows' | 'instagramProfileVisits';
export type ReportCostOutcomeMetric = 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit';

type InterpretationInput = AccountInterpretationConfig | AccountInterpretationSummary | ResolvedAccountInterpretation | null | undefined;

type OutcomeMetricSource = {
  conversions?: number | null;
  instagramFollows?: number | null;
  instagramProfileVisits?: number | null;
  cpa?: number | null;
  costPerInstagramFollow?: number | null;
  costPerInstagramProfileVisit?: number | null;
};

export interface ReportOutcomeMetricSelection {
  primaryMetric: ReportPrimaryOutcomeMetric;
  costMetric: ReportCostOutcomeMetric;
  primaryLabel: string;
  costLabel: string;
  usesInstagramFollows: boolean;
  usesInstagramProfileVisits: boolean;
}

function isExactInstagramFollowMetric(audienceGrowthMetric?: Pick<AudienceGrowthMetricSummary, 'family' | 'kind'> | null) {
  return audienceGrowthMetric?.family === 'followers' && audienceGrowthMetric.kind === 'exact';
}

export function hasMetricValue(value: number | null | undefined) {
  return value !== null && value !== undefined;
}


export function resolveReportOutcomeMetricSelection({
  audienceGrowthMetric,
  interpretationInput,
  rows = [],
}: {
  audienceGrowthMetric?: Pick<AudienceGrowthMetricSummary, 'family' | 'kind'> | null;
  interpretationInput?: InterpretationInput;
  rows?: Array<Pick<CampaignRow, 'instagramFollows' | 'costPerInstagramFollow' | 'instagramProfileVisits' | 'costPerInstagramProfileVisit'>>;
}): ReportOutcomeMetricSelection {
  const interpretation = resolveAccountInterpretation(interpretationInput);
  const usesInstagramFollows = isExactInstagramFollowMetric(audienceGrowthMetric)
    || (
      !audienceGrowthMetric
      && interpretation.primaryKpi === 'costPerFollower'
      && rows.some((row) => hasMetricValue(row.instagramFollows) || hasMetricValue(row.costPerInstagramFollow))
    );
  const usesInstagramProfileVisits = !usesInstagramFollows
    && (interpretation.audienceBuildingMode || ['audienceGrowth', 'engagement'].includes(interpretation.primaryKpi))
    && rows.some((row) => hasMetricValue(row.instagramProfileVisits) || hasMetricValue(row.costPerInstagramProfileVisit));

  return {
    primaryMetric: usesInstagramFollows ? 'instagramFollows' : usesInstagramProfileVisits ? 'instagramProfileVisits' : 'conversions',
    costMetric: usesInstagramFollows ? 'costPerInstagramFollow' : usesInstagramProfileVisits ? 'costPerInstagramProfileVisit' : 'cpa',
    primaryLabel: usesInstagramFollows ? 'Instagram follows' : usesInstagramProfileVisits ? 'Profile visits' : 'Conversions',
    costLabel: usesInstagramFollows ? 'Cost per Instagram follow' : usesInstagramProfileVisits ? 'Cost per profile visit' : 'CPA',
    usesInstagramFollows,
    usesInstagramProfileVisits,
  };
}

export function getPrimaryOutcomeValue(source: OutcomeMetricSource, selection: Pick<ReportOutcomeMetricSelection, 'primaryMetric'>) {
  return selection.primaryMetric === 'instagramFollows'
    ? source.instagramFollows ?? null
    : selection.primaryMetric === 'instagramProfileVisits'
      ? source.instagramProfileVisits ?? null
    : source.conversions ?? null;
}

export function getCostOutcomeValue(source: OutcomeMetricSource, selection: Pick<ReportOutcomeMetricSelection, 'costMetric'>) {
  return selection.costMetric === 'costPerInstagramFollow'
    ? source.costPerInstagramFollow ?? null
    : selection.costMetric === 'costPerInstagramProfileVisit'
      ? source.costPerInstagramProfileVisit ?? null
    : source.cpa ?? null;
}

export function getPrimaryOutcomeDelta(
  deltas: CampaignRow['deltas'],
  selection: Pick<ReportOutcomeMetricSelection, 'primaryMetric'>,
) {
  return selection.primaryMetric === 'instagramFollows'
    ? deltas.instagramFollows
    : selection.primaryMetric === 'instagramProfileVisits'
      ? deltas.instagramProfileVisits
    : deltas.conversions;
}

export function getCostOutcomeDelta(
  deltas: CampaignRow['deltas'],
  selection: Pick<ReportOutcomeMetricSelection, 'costMetric'>,
) {
  return selection.costMetric === 'costPerInstagramFollow'
    ? deltas.costPerInstagramFollow
    : selection.costMetric === 'costPerInstagramProfileVisit'
      ? deltas.costPerInstagramProfileVisit
    : deltas.cpa;
}
