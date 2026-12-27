import { padDatePart } from './reportTrendCharts';
import type { ReportHourlyCell } from './types';
import { reportMetricMeta, summarizeCampaignRows, type ReportMetricSummary } from './reportMetrics';
import { getCostOutcomeValue, type ReportCostOutcomeMetric } from './reportMetricModel';
import { formatMoney, formatNumber } from './formatters';

export interface ReportDiagnosticNarrative {
  title: string;
  detail: string;
}

function formatHourLabel(hour: number) {
  return `${padDatePart(hour)}:00`;
}

export function buildHeatmapNarrative(
  cells: ReportHourlyCell[],
  currentSummary: ReportMetricSummary,
  currency = 'EUR',
  options?: {
    costMetric?: ReportCostOutcomeMetric;
    costMetricLabel?: string;
    prioritizeCostMetric?: boolean;
  },
): ReportDiagnosticNarrative | null {
  if (cells.length === 0 || currentSummary.spend <= 0) {
    return null;
  }

  const peakCell = cells.reduce((bestCell, cell) => (cell.summary.spend > bestCell.summary.spend ? cell : bestCell), cells[0]);
  const lateNightSummary = summarizeCampaignRows(
    cells
      .filter((cell) => cell.hour < 6 || cell.hour >= 22)
      .flatMap((cell) => cell.rows),
  );
  const costMetric = options?.costMetric || 'cpa';
  const costMetricLabel = options?.costMetricLabel || reportMetricMeta[costMetric].label;
  const currentCostMetric = getCostOutcomeValue(currentSummary, { costMetric });
  const lateNightCostMetric = getCostOutcomeValue(lateNightSummary, { costMetric });
  const prioritizeCostMetric = options?.prioritizeCostMetric || false;

  if (lateNightSummary.spend >= currentSummary.spend * 0.12) {
    if (prioritizeCostMetric && currentCostMetric !== null && lateNightCostMetric !== null && lateNightCostMetric > currentCostMetric * 1.25) {
      return {
        title: 'Late-night spend is costing more than average.',
        detail: `Overnight hours used ${formatMoney(lateNightSummary.spend, currency)} at ${formatMoney(lateNightCostMetric, currency)} ${costMetricLabel} versus ${formatMoney(currentCostMetric, currency)} overall.`,
      };
    }

    if (currentSummary.roas !== null && lateNightSummary.roas !== null && lateNightSummary.roas < currentSummary.roas * 0.75) {
      return {
        title: 'Late-night spend is less efficient than average.',
        detail: `Overnight hours used ${formatMoney(lateNightSummary.spend, currency)} and returned ROAS ${formatNumber(lateNightSummary.roas)} versus ${formatNumber(currentSummary.roas)} overall.`,
      };
    }

    if (currentCostMetric !== null && lateNightCostMetric !== null && lateNightCostMetric > currentCostMetric * 1.25) {
      return {
        title: 'Late-night spend is costing more than average.',
        detail: `Overnight hours used ${formatMoney(lateNightSummary.spend, currency)} at ${formatMoney(lateNightCostMetric, currency)} ${costMetricLabel} versus ${formatMoney(currentCostMetric, currency)} overall.`,
      };
    }
  }

  if (peakCell.summary.spend >= currentSummary.spend * 0.18) {
    return {
      title: `${peakCell.dayLabel} around ${formatHourLabel(peakCell.hour)} carries the biggest spend pulse.`,
      detail: `${formatMoney(peakCell.summary.spend, currency)} landed in that slot, so it is the first place to confirm whether your strongest hours are getting budget.`,
    };
  }

  return {
    title: 'Delivery is fairly spread across the week.',
    detail: 'No single hour dominates the selected range, so use the heatmap to confirm smaller timing patterns rather than one major spike.',
  };
}
