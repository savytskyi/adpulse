import {
  appendSentence,
  formatPrimaryResults,
  lowerCaseFirst,
  type ReportNarrativeTone,
} from './reportNarrativeText';
import type { CampaignRow, ConversionBreakdownSummary } from './types';
import type { AccountInterpretationConfig } from './accountInterpretation';
import { buildReportNarrativeContext } from './reportNarrativeContext';
import { hasNegativeDelta, hasPositiveDelta } from './reportBenchmarks';
import { usesAudienceGrowthMetric } from './audienceGrowthMetrics';
import { getPrimaryOutcomeValue } from './reportMetricModel';
import { getCampaignLabel } from './reportCampaignDistribution';
import { formatCount, formatMoney, formatNumber } from './formatters';
import {
  buildStrongestCampaignCaveat,
  formatPerformanceDetail,
} from './reportCampaignAssessment';
import { getStrongestEfficiencyRow, getZeroConversionRows } from './reportCampaignSelection';
import { getPlatformLabel } from './reportTable';
import { getCampaignTriageState } from './reportTriage';

export interface ReportInsightCard {
  id: string;
  tone: ReportNarrativeTone;
  title: string;
  description: string;
}

export function buildInsightCards(
  currentRows: CampaignRow[],
  previousRows: CampaignRow[] | null,
  currency = 'EUR',
  conversionBreakdownSummary?: ConversionBreakdownSummary | null,
  accountInterpretationInput?: AccountInterpretationConfig | null,
): ReportInsightCard[] {
  const context = buildReportNarrativeContext(currentRows, previousRows, conversionBreakdownSummary, accountInterpretationInput);
  const {
    accountInterpretation, audienceGrowthMetric, benchmarks, campaignLabels, currentSummary, previousSummary,
    outcomeInterpretation, outcomeMetricSelection, metricDeltas, roasNarrative, outcomeCardContext, mismatchNote,
  } = context;
  const currentPrimaryResults = getPrimaryOutcomeValue(currentSummary, outcomeMetricSelection);
  const previousPrimaryResults = previousSummary ? getPrimaryOutcomeValue(previousSummary, outcomeMetricSelection) : null;
  const primaryResultsLabel = formatPrimaryResults(accountInterpretation, currentPrimaryResults, audienceGrowthMetric);
  const cards: ReportInsightCard[] = [];

  if (accountInterpretation.delayedMonetization && currentSummary.spend > 0) {
    cards.push({
      id: 'delayed-funnel-context',
      tone: 'watch',
      title: accountInterpretation.narrative,
      description: appendSentence(appendSentence(accountInterpretation.detail, outcomeCardContext), mismatchNote),
    });
  }

  if (previousSummary && previousSummary.spend > 0 && currentPrimaryResults !== null && previousPrimaryResults !== null) {
    if (hasPositiveDelta(metricDeltas.spend) && hasNegativeDelta(metricDeltas[outcomeMetricSelection.primaryMetric])) {
      cards.push({
        id: 'spend-up-conversions-down',
        tone: 'urgent',
        title: 'Review the spend increase before scaling further.',
        description: appendSentence(
          usesAudienceGrowthMetric(accountInterpretation)
            ? `Spend climbed from ${formatMoney(previousSummary.spend, currency)} to ${formatMoney(currentSummary.spend, currency)} while ${primaryResultsLabel} softened versus the previous period.`
            : `Spend climbed from ${formatMoney(previousSummary.spend, currency)} to ${formatMoney(currentSummary.spend, currency)} while ${outcomeMetricSelection.primaryLabel.toLowerCase()} fell from ${formatCount(previousPrimaryResults)} to ${formatCount(currentPrimaryResults)}.`,
          outcomeCardContext,
        ),
      });
    }

    if (hasNegativeDelta(metricDeltas.ctr)) {
      cards.push({
        id: 'ctr-down-sharply',
        tone: 'fix',
        title: accountInterpretation.creativeFatigueSensitive ? 'Creative likely fatigued after the launch window.' : 'Refresh creative or tighten targeting.',
        description: accountInterpretation.creativeFatigueSensitive
          ? `CTR dropped from ${formatNumber(previousSummary.ctr)}% to ${formatNumber(currentSummary.ctr)}% while CPC moved from ${formatMoney(previousSummary.cpc, currency)} to ${formatMoney(currentSummary.cpc, currency)}. Refresh creative before scaling harder.`
          : `CTR dropped from ${formatNumber(previousSummary.ctr)}% to ${formatNumber(currentSummary.ctr)}%, which usually points to softer traffic quality or creative fatigue.`,
      });
    }
  }

  if (!accountInterpretation.delayedMonetization) {
    getZeroConversionRows(currentRows, context, 2).forEach((row) => {
      cards.push({
        id: `zero-conversions-${row.campaignId}`,
        tone: 'fix',
        title: `Audit ${getCampaignLabel(row, campaignLabels)} before it spends more.`,
        description: appendSentence(
          `${getPlatformLabel(row.platform)} · ${formatMoney(row.spend, currency)} spend, ${formatNumber(row.clicks, 0)} clicks, and no ${outcomeMetricSelection.primaryLabel.toLowerCase()} in the selected period.`,
          outcomeCardContext,
        ),
      });
    });
  }

  if (
    previousSummary
    && previousSummary.spend > 0
    && (hasPositiveDelta(metricDeltas.roas) || (roasNarrative?.direction === 'up' && roasNarrative.specialHandling))
    && !hasNegativeDelta(metricDeltas[outcomeMetricSelection.primaryMetric], 'stable')
  ) {
      cards.push({
        id: 'roas-improving',
        tone: roasNarrative?.lowSignal ? 'watch' : 'grow',
        title: roasNarrative?.lowSignal
          ? 'Results improved, but it is still too early to scale hard.'
          : 'Shift a little more budget toward the strongest campaigns.',
        description: appendSentence(
          `${roasNarrative?.detail || `ROAS improved from ${formatNumber(previousSummary.roas)} to ${formatNumber(currentSummary.roas)}`} across the selected range.`,
          outcomeCardContext,
        ),
      });
  }

  if (cards.length === 0) {
    const strongestRow = getStrongestEfficiencyRow(currentRows, context);
    const strongestTriage = strongestRow
      ? getCampaignTriageState(strongestRow, benchmarks, {
          accountInterpretation,
          outcomeInterpretation,
        })
      : null;

    if (strongestRow) {
      cards.push({
        id: 'benchmark-strongest-campaign',
        tone: strongestTriage?.key === 'scaling' ? 'grow' : 'watch',
        title: strongestTriage?.key === 'scaling'
          ? `Use ${getCampaignLabel(strongestRow, campaignLabels)} as the benchmark before you scale other campaigns.`
          : strongestTriage?.key === 'relativeLeader'
            ? `Use ${getCampaignLabel(strongestRow, campaignLabels)} as the current benchmark before you scale anything else.`
            : strongestTriage?.key === 'stable'
              ? `Use ${getCampaignLabel(strongestRow, campaignLabels)} as the current benchmark before changing budgets.`
              : 'No campaign is clearly earning more budget yet.',
        description: strongestTriage?.key === 'scaling' || strongestTriage?.key === 'relativeLeader'
          ? appendSentence(formatPerformanceDetail(strongestRow, currency, accountInterpretation, audienceGrowthMetric), outcomeCardContext)
          : appendSentence(
            `${getCampaignLabel(strongestRow, campaignLabels)} is the best current performer among the visible campaigns, but ${lowerCaseFirst(buildStrongestCampaignCaveat(strongestRow, accountInterpretation, outcomeInterpretation, audienceGrowthMetric))}`,
            outcomeCardContext,
          ),
      });
    }
  }

  return cards.slice(0, 4);
}
