import type { ResolvedAccountInterpretation } from './accountInterpretation';
import { usesAudienceGrowthMetric } from './audienceGrowthMetrics';
import { isMaterialSpendRow, isZeroConversionRisk, type ReportBenchmarks } from './reportBenchmarks';
import { getCostOutcomeValue, getPrimaryOutcomeValue, type ReportOutcomeMetricSelection } from './reportMetricModel';
import { inferCampaignObjective, isSoftObjective } from './reportTriage';
import type { CampaignRow } from './types';

interface CampaignSelectionContext {
  accountInterpretation: ResolvedAccountInterpretation;
  benchmarks: ReportBenchmarks;
  outcomeMetricSelection: ReportOutcomeMetricSelection;
}

function getComparableRows(rows: CampaignRow[], benchmarks: ReportBenchmarks) {
  const comparableRows = rows.filter((row) => isMaterialSpendRow(row, benchmarks));
  return comparableRows.length >= 2 ? comparableRows : rows.filter((row) => row.spend > 0);
}

export function getHighestSpendRow(rows: CampaignRow[]) {
  return [...rows].sort((left, right) => right.spend - left.spend)[0] || null;
}

function getHighestRevenueRow(rows: CampaignRow[]) {
  return [...rows]
    .filter((row) => (row.revenue ?? 0) > 0)
    .sort((left, right) => (right.revenue ?? 0) - (left.revenue ?? 0) || right.spend - left.spend)[0] || null;
}

export function getStrongestEfficiencyRow(
  rows: CampaignRow[],
  { accountInterpretation, benchmarks, outcomeMetricSelection }: CampaignSelectionContext,
) {
  const prioritizeCost = usesAudienceGrowthMetric(accountInterpretation);
  const cost = (row: CampaignRow) => getCostOutcomeValue(row, outcomeMetricSelection);
  const results = (row: CampaignRow) => getPrimaryOutcomeValue(row, outcomeMetricSelection);
  return getComparableRows(rows, benchmarks)
    .filter((row) => row.roas !== null || cost(row) !== null || (row.revenue ?? 0) > 0)
    .sort(
      (left, right) => prioritizeCost
        ? (cost(left) ?? Number.POSITIVE_INFINITY) - (cost(right) ?? Number.POSITIVE_INFINITY)
          || (results(right) ?? 0) - (results(left) ?? 0)
          || (right.roas ?? Number.NEGATIVE_INFINITY) - (left.roas ?? Number.NEGATIVE_INFINITY)
        : (right.roas ?? Number.NEGATIVE_INFINITY) - (left.roas ?? Number.NEGATIVE_INFINITY)
          || (cost(left) ?? Number.POSITIVE_INFINITY) - (cost(right) ?? Number.POSITIVE_INFINITY)
          || (right.revenue ?? 0) - (left.revenue ?? 0)
          || (results(right) ?? 0) - (results(left) ?? 0)
          || right.spend - left.spend,
    )[0] || getHighestRevenueRow(rows) || getHighestSpendRow(rows);
}

export function getWeakestEfficiencyRow(
  rows: CampaignRow[],
  { accountInterpretation, benchmarks, outcomeMetricSelection }: CampaignSelectionContext,
) {
  const prioritizeCost = usesAudienceGrowthMetric(accountInterpretation);
  const cost = (row: CampaignRow) => getCostOutcomeValue(row, outcomeMetricSelection);
  const results = (row: CampaignRow) => getPrimaryOutcomeValue(row, outcomeMetricSelection);
  return getComparableRows(rows, benchmarks)
    .filter((row) => row.roas !== null || cost(row) !== null)
    .sort(
      (left, right) => prioritizeCost
        ? (cost(right) ?? Number.NEGATIVE_INFINITY) - (cost(left) ?? Number.NEGATIVE_INFINITY)
          || (results(left) ?? Number.POSITIVE_INFINITY) - (results(right) ?? Number.POSITIVE_INFINITY)
          || (left.roas ?? Number.NEGATIVE_INFINITY) - (right.roas ?? Number.NEGATIVE_INFINITY)
        : (left.roas ?? Number.NEGATIVE_INFINITY) - (right.roas ?? Number.NEGATIVE_INFINITY)
          || (cost(right) ?? Number.NEGATIVE_INFINITY) - (cost(left) ?? Number.NEGATIVE_INFINITY)
          || right.spend - left.spend,
    )[0] || getHighestSpendRow(rows);
}

export function getZeroConversionRows(
  rows: CampaignRow[],
  { accountInterpretation, benchmarks, outcomeMetricSelection }: CampaignSelectionContext,
  limit: number,
) {

  return rows
    .filter((row) => isZeroConversionRisk(row, benchmarks) && !isSoftObjective(inferCampaignObjective(row, { accountInterpretation })))
    .sort((left, right) => right.spend - left.spend)
    .sort((left, right) => (getPrimaryOutcomeValue(left, outcomeMetricSelection) ?? 0) - (getPrimaryOutcomeValue(right, outcomeMetricSelection) ?? 0) || right.spend - left.spend)
    .slice(0, limit);
}
