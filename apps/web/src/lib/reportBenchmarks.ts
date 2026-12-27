import type { CampaignRow } from './types';
import type {
  AccountInterpretationConfig,
  AccountInterpretationSummary,
  ResolvedAccountInterpretation,
} from './accountInterpretation';
import {
  getCostOutcomeDelta,
  getCostOutcomeValue,
  getPrimaryOutcomeDelta,
  getPrimaryOutcomeValue,
  resolveReportOutcomeMetricSelection,
  type ReportCostOutcomeMetric,
  type ReportPrimaryOutcomeMetric,
} from './reportMetricModel';

type DeltaThreshold = 'stable' | 'material' | 'strong';

const deltaThresholds: Record<DeltaThreshold, number> = {
  stable: 8,
  material: 12,
  strong: 18,
};

const efficiencyRatios = {
  expensiveCpa: 1.25,
  efficientCpa: 0.8,
  mixedSpread: 2.5,
  strongConversions: 1.25,
  strongRoas: 1.2,
  weakRoas: 0.75,
} as const;

const spendRatios = {
  averageWeight: 0.6,
  medianWeight: 0.75,
} as const;

export interface ReportBenchmarks {
  averageSpend: number;
  costMetric: ReportCostOutcomeMetric;
  materialSpend: number;
  medianConversions: number | null;
  medianCostPerInstagramFollow: number | null;
  medianCostPerInstagramProfileVisit: number | null;
  medianCpc: number | null;
  medianCpm: number | null;
  medianCostMetric: number | null;
  medianCpa: number | null;
  medianClicks: number | null;
  medianImpressions: number | null;
  medianInstagramFollows: number | null;
  medianInstagramProfileVisits: number | null;
  medianPrimaryResults: number | null;
  medianPositiveConversions: number | null;
  medianRevenue: number | null;
  primaryMetric: ReportPrimaryOutcomeMetric;
  medianRoas: number | null;
  medianSpend: number;
  rowCount: number;
  totalSpend: number;
}

export interface CampaignEfficiencySignals {
  expensiveCpa: boolean;
  efficientCpa: boolean;
  strongConversions: boolean;
  strongEfficiency: boolean;
  strongReturn: boolean;
  weakEfficiency: boolean;
  weakReturn: boolean;
}

function getMedian(values: number[]) {
  if (values.length === 0) {
    return null;
  }

  const sortedValues = [...values].sort((left, right) => left - right);
  const middleIndex = Math.floor(sortedValues.length / 2);

  if (sortedValues.length % 2 === 0) {
    return (sortedValues[middleIndex - 1] + sortedValues[middleIndex]) / 2;
  }

  return sortedValues[middleIndex];
}

type InterpretationInput = AccountInterpretationConfig | AccountInterpretationSummary | ResolvedAccountInterpretation | null | undefined;

function getPositiveMetricMedian(
  rows: CampaignRow[],
  metric: ReportPrimaryOutcomeMetric | ReportCostOutcomeMetric | 'clicks' | 'cpc' | 'cpm' | 'impressions' | 'revenue' | 'roas',
) {
  return getMedian(
    rows
      .map((row) => row[metric])
      .filter((value): value is number => value !== null && value !== undefined && value > 0),
  );
}

function getNullableMetricMedian(rows: CampaignRow[], metric: 'roas') {
  return getMedian(
    rows
      .map((row) => row[metric])
      .filter((value): value is number => value !== null),
  );
}

export function buildReportBenchmarks(rows: CampaignRow[], interpretationInput?: InterpretationInput): ReportBenchmarks {
  const positiveSpendRows = rows.filter((row) => row.spend > 0);
  const totalSpend = positiveSpendRows.reduce((sum, row) => sum + row.spend, 0);
  const averageSpend = positiveSpendRows.length > 0 ? totalSpend / positiveSpendRows.length : 0;
  const medianSpend = getMedian(positiveSpendRows.map((row) => row.spend)) || 0;
  const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput, rows: positiveSpendRows });
  const medianCostMetric = getPositiveMetricMedian(positiveSpendRows, metricSelection.costMetric);
  const medianPrimaryResults = getPositiveMetricMedian(positiveSpendRows, metricSelection.primaryMetric);

  return {
    averageSpend,
    costMetric: metricSelection.costMetric,
    materialSpend: positiveSpendRows.length > 0
      ? Math.max(medianSpend * spendRatios.medianWeight, averageSpend * spendRatios.averageWeight)
      : 0,
    medianConversions: getPositiveMetricMedian(positiveSpendRows, 'conversions'),
    medianCostPerInstagramFollow: getPositiveMetricMedian(positiveSpendRows, 'costPerInstagramFollow'),
    medianCostPerInstagramProfileVisit: getPositiveMetricMedian(positiveSpendRows, 'costPerInstagramProfileVisit'),
    medianCpc: getPositiveMetricMedian(positiveSpendRows, 'cpc'),
    medianCpm: getPositiveMetricMedian(positiveSpendRows, 'cpm'),
    medianCostMetric,
    medianCpa: getPositiveMetricMedian(positiveSpendRows, 'cpa'),
    medianClicks: getMedian(positiveSpendRows.map((row) => row.clicks).filter((value) => value > 0)),
    medianImpressions: getPositiveMetricMedian(positiveSpendRows, 'impressions'),
    medianInstagramFollows: getPositiveMetricMedian(positiveSpendRows, 'instagramFollows'),
    medianInstagramProfileVisits: getPositiveMetricMedian(positiveSpendRows, 'instagramProfileVisits'),
    medianPrimaryResults,
    medianPositiveConversions: medianPrimaryResults,
    medianRevenue: getPositiveMetricMedian(positiveSpendRows, 'revenue'),
    primaryMetric: metricSelection.primaryMetric,
    medianRoas: getNullableMetricMedian(positiveSpendRows, 'roas'),
    medianSpend,
    rowCount: rows.length,
    totalSpend,
  };
}

export function isMaterialSpendRow(row: CampaignRow, benchmarks: ReportBenchmarks) {
  return row.spend > 0 && row.spend >= benchmarks.materialSpend;
}

export function getCampaignEfficiencySignals(row: CampaignRow, benchmarks: ReportBenchmarks): CampaignEfficiencySignals {
  const rowCostMetric = getCostOutcomeValue(row, benchmarks);
  const rowPrimaryMetric = getPrimaryOutcomeValue(row, benchmarks);
  const strongReturn = row.roas !== null
    && benchmarks.medianRoas !== null
    && benchmarks.medianRoas > 0
    && row.roas >= benchmarks.medianRoas * efficiencyRatios.strongRoas;
  const weakReturn = row.roas !== null
    && benchmarks.medianRoas !== null
    && benchmarks.medianRoas > 0
    && row.roas <= benchmarks.medianRoas * efficiencyRatios.weakRoas;
  const efficientCpa = rowCostMetric !== null
    && benchmarks.medianCostMetric !== null
    && benchmarks.medianCostMetric > 0
    && rowCostMetric <= benchmarks.medianCostMetric * efficiencyRatios.efficientCpa;
  const expensiveCpa = rowCostMetric !== null
    && benchmarks.medianCostMetric !== null
    && benchmarks.medianCostMetric > 0
    && rowCostMetric >= benchmarks.medianCostMetric * efficiencyRatios.expensiveCpa;
  const strongConversions = rowPrimaryMetric !== null
    && benchmarks.medianPrimaryResults !== null
    && benchmarks.medianPrimaryResults > 0
    && rowPrimaryMetric >= benchmarks.medianPrimaryResults * efficiencyRatios.strongConversions;

  return {
    expensiveCpa,
    efficientCpa,
    strongConversions,
    strongEfficiency: strongReturn || efficientCpa || strongConversions,
    strongReturn,
    weakEfficiency: weakReturn || expensiveCpa,
    weakReturn,
  };
}


export function hasPositiveDelta(value: number | undefined, threshold: DeltaThreshold = 'material') {
  return value !== undefined && value >= deltaThresholds[threshold];
}

export function hasNegativeDelta(value: number | undefined, threshold: DeltaThreshold = 'material') {
  return value !== undefined && value <= deltaThresholds[threshold] * -1;
}

export function isStableDelta(value: number | undefined, threshold: DeltaThreshold = 'stable') {
  return value === undefined || Math.abs(value) <= deltaThresholds[threshold];
}

export function hasImprovingMomentum(row: CampaignRow, benchmarks = buildReportBenchmarks([row])) {
  return hasPositiveDelta(row.deltas.roas, 'strong')
    || hasPositiveDelta(getPrimaryOutcomeDelta(row.deltas, benchmarks), 'strong')
    || hasNegativeDelta(getCostOutcomeDelta(row.deltas, benchmarks), 'strong');
}

export function hasSofteningMomentum(row: CampaignRow, benchmarks = buildReportBenchmarks([row])) {
  return hasNegativeDelta(row.deltas.roas)
    || hasNegativeDelta(getPrimaryOutcomeDelta(row.deltas, benchmarks), 'strong')
    || hasPositiveDelta(getCostOutcomeDelta(row.deltas, benchmarks), 'strong');
}

export function isZeroConversionRisk(row: CampaignRow, benchmarks: ReportBenchmarks) {
  return isMaterialSpendRow(row, benchmarks)
    && row.clicks > 0
    && getPrimaryOutcomeValue(row, benchmarks) === 0;
}

export function hasMixedEfficiencySpread(strongestRow: CampaignRow | null, weakestRow: CampaignRow | null) {
  return Boolean(
    strongestRow
    && weakestRow
    && strongestRow.roas !== null
    && weakestRow.roas !== null
    && weakestRow.roas > 0
    && strongestRow.roas >= weakestRow.roas * efficiencyRatios.mixedSpread,
  );
}
