import {
  hasObservedAccountGoalEvidence,
  resolveAccountInterpretation,
  resolveObservedAccountInterpretation,
  type AccountInterpretationConfig,
} from './accountInterpretation';
import type { CampaignRow, ConversionBreakdownSummary } from './types';
import {
  buildAccountModeMismatchNote,
  buildConversionOutcomeCardContext,
  interpretVisibleCampaignOutcomes,
  type ConversionOutcomeInterpretation,
} from './conversionOutcomeInterpretation';
import { attachAudienceGrowthMetricToBreakdownSummary } from './audienceGrowthMetrics';
import { buildCampaignLabelMap } from './reportCampaignDistribution';
import { buildReportBenchmarks } from './reportBenchmarks';
import { buildComparisonNarrative } from './reportNarrativeText';
import { buildMetricDeltas, summarizeCampaignRows, type ReportMetricSummary } from './reportMetrics';
import { getCostOutcomeValue, getPrimaryOutcomeValue, resolveReportOutcomeMetricSelection, type ReportOutcomeMetricSelection } from './reportMetricModel';

export function resolveReportInterpretation(
  input: AccountInterpretationConfig | null | undefined,
  rows: CampaignRow[],
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  const allowNameSignals = !input?.funnelType || input.funnelType === 'directResponse';

  if (!hasObservedAccountGoalEvidence(rows, { allowNameSignals })) {
    return resolveAccountInterpretation(input || undefined);
  }

  return resolveObservedAccountInterpretation(input || undefined, {
    rows,
    conversionOutcomeMode: outcomeInterpretation?.mode || null,
    hasPrimaryBusinessOutcomes: outcomeInterpretation?.hasPrimaryBusinessOutcomes ?? null,
  });
}

export function buildReportNarrativeContext(
  currentRows: CampaignRow[],
  previousRows: CampaignRow[] | null,
  conversionBreakdown: ConversionBreakdownSummary | null | undefined,
  accountConfig: AccountInterpretationConfig | null | undefined,
) {
  const outcomeInterpretation = interpretVisibleCampaignOutcomes(conversionBreakdown, currentRows);
  const accountInterpretation = resolveReportInterpretation(accountConfig, currentRows, outcomeInterpretation);
  const currentSummary = summarizeCampaignRows(currentRows);
  const previousSummary = previousRows ? summarizeCampaignRows(previousRows) : null;
  const audienceGrowthMetric = attachAudienceGrowthMetricToBreakdownSummary(
    conversionBreakdown || null,
    currentSummary.spend,
    accountInterpretation,
  )?.audienceGrowthMetric || null;
  const outcomeMetricSelection = resolveReportOutcomeMetricSelection({
    interpretationInput: accountInterpretation,
    audienceGrowthMetric,
    rows: currentRows,
  });

  return {
    accountInterpretation,
    audienceGrowthMetric,
    outcomeInterpretation,
    outcomeMetricSelection,
    currentSummary,
    previousSummary,
    benchmarks: buildReportBenchmarks(currentRows, accountInterpretation),
    campaignLabels: buildCampaignLabelMap([...currentRows, ...(previousRows || [])]),
    metricDeltas: buildMetricDeltas(currentSummary, previousSummary),
    roasNarrative: previousSummary
      ? buildComparisonNarrative('roas', currentSummary.roas, previousSummary.roas, currentSummary)
      : null,
    outcomeCardContext: buildConversionOutcomeCardContext(outcomeInterpretation, accountInterpretation),
    mismatchNote: buildAccountModeMismatchNote(outcomeInterpretation, accountInterpretation, currentSummary),
  };
}

export type ReportNarrativeContext = ReturnType<typeof buildReportNarrativeContext>;

export function isOutcomeDataUnavailable(
  source: Pick<ReportMetricSummary, 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'revenue' | 'roas' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit'>,
  metricSelection: ReportOutcomeMetricSelection,
) {
  return getPrimaryOutcomeValue(source, metricSelection) === null
    && source.revenue === null
    && source.roas === null
    && getCostOutcomeValue(source, metricSelection) === null;
}
