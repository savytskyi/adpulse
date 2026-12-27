import { resolveAudienceGrowthCostMetricLabel, usesAudienceGrowthMetric } from './audienceGrowthMetrics';
import { buildConversionOutcomeNarrativeLines } from './conversionOutcomeInterpretation';
import { formatMoney, formatNumber } from './formatters';
import { hasMixedEfficiencySpread, hasNegativeDelta, hasPositiveDelta, isStableDelta, type ReportBenchmarks } from './reportBenchmarks';
import { getCampaignLabel } from './reportCampaignDistribution';
import { getCostOutcomeValue, getPrimaryOutcomeValue } from './reportMetricModel';
import type { ReportMetricSummary } from './reportMetrics';
import { isOutcomeDataUnavailable, type ReportNarrativeContext } from './reportNarrativeContext';
import {
  appendSentence,
  buildComparisonNarrative,
  buildSpendComparisonNarrative,
  formatChangeDirection,
  formatPrimaryResults,
  lowerCaseFirst,
  type ReportNarrativeMessage,
} from './reportNarrativeText';
import { inferCampaignObjective, isSoftObjective } from './reportTriage';
import type { CampaignRow } from './types';

export function buildOverallVerdict(
  context: ReportNarrativeContext,
  currentRows: CampaignRow[],
  { strongestRow, weakestRow, zeroConversionRow }: {
    strongestRow: CampaignRow | null;
    weakestRow: CampaignRow | null;
    zeroConversionRow: CampaignRow | null;
  },
  currency: string,
): ReportNarrativeMessage {
  const {
    accountInterpretation, audienceGrowthMetric, campaignLabels, currentSummary,
    outcomeInterpretation, outcomeMetricSelection, previousSummary,
  } = context;
  const currentPrimaryResults = getPrimaryOutcomeValue(currentSummary, outcomeMetricSelection);
  const primaryResults = formatPrimaryResults(accountInterpretation, currentPrimaryResults, audienceGrowthMetric);
  const outcomeSummaryLine = buildConversionOutcomeNarrativeLines(outcomeInterpretation, accountInterpretation, currentSummary)[0] || null;
  const comparisonRangeNewlyActive = Boolean(previousSummary && currentSummary.spend > 0 && previousSummary.spend === 0);

  if (usesAudienceGrowthMetric(accountInterpretation) && currentSummary.spend > 0) {
    return buildAudienceGrowthVerdict(context, currency, currentPrimaryResults, primaryResults, outcomeSummaryLine);
  }

  if (accountInterpretation.delayedMonetization && currentSummary.spend > 0 && currentPrimaryResults === 0) {
    return {
      tone: 'watch',
      title: accountInterpretation.narrative,
      detail: appendSentence(
        `${formatMoney(currentSummary.spend, currency)} spend generated ${formatNumber(currentSummary.clicks, 0)} clicks, but this funnel should be judged on ${accountInterpretation.primaryKpiLabel.toLowerCase()} before short-term revenue. ${accountInterpretation.detail}`,
        outcomeSummaryLine,
      ),
    };
  }

  if (currentSummary.spend > 0 && currentPrimaryResults === 0
    && currentRows.every((row) => isSoftObjective(inferCampaignObjective(row, { accountInterpretation })))) {
    return {
      tone: 'watch',
      title: 'Campaigns are delivering, but revenue is not attributed yet.',
      detail: appendSentence(
        `${formatMoney(currentSummary.spend, currency)} spend generated ${formatNumber(currentSummary.clicks, 0)} clicks. Judge this view mainly on traffic, audience, or reach efficiency unless sales tracking is connected.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (currentSummary.spend > 0 && currentPrimaryResults === 0) {
    return {
      tone: 'fix',
      title: 'Spend is active, but conversions are not showing yet.',
      detail: appendSentence(
        `${formatMoney(currentSummary.spend, currency)} spent with ${formatNumber(currentSummary.clicks, 0)} clicks and no attributed conversions.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (currentSummary.spend > 0 && isOutcomeDataUnavailable(currentSummary, outcomeMetricSelection)) {
    return {
      tone: 'watch',
      title: 'Campaigns are delivering, but outcome data is limited.',
      detail: appendSentence(
        comparisonRangeNewlyActive
          ? `${formatMoney(currentSummary.spend, currency)} spend generated ${formatNumber(currentSummary.clicks, 0)} clicks, but conversion and return data are unavailable. No prior baseline is available for comparison.`
          : previousSummary
          ? `${buildSpendComparisonNarrative(currentSummary.spend, previousSummary.spend, currency)} and ${formatNumber(currentSummary.clicks, 0)} clicks landed in the selected range, but conversion and return data are unavailable.`
          : `${formatMoney(currentSummary.spend, currency)} spend generated ${formatNumber(currentSummary.clicks, 0)} clicks, but conversion and return data are unavailable in this range.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (comparisonRangeNewlyActive) {
    return {
      tone: 'watch',
      title: 'Campaigns are newly active in this range.',
      detail: appendSentence(
        `${formatMoney(currentSummary.spend, currency)} spend generated ${formatNumber(currentSummary.clicks, 0)} clicks${currentPrimaryResults !== null ? ` and ${primaryResults}` : ''}. No prior baseline is available for comparison.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (previousSummary) {
    return buildComparedVerdict(context, previousSummary, currentPrimaryResults, primaryResults, outcomeSummaryLine, currency);
  }

  if (zeroConversionRow) {
    return {
      tone: 'fix',
      title: 'One of the main spend drivers is not converting yet.',
      detail: appendSentence(
        `${getCampaignLabel(zeroConversionRow, campaignLabels)} has ${formatMoney(zeroConversionRow.spend, currency)} spend and ${formatNumber(zeroConversionRow.clicks, 0)} clicks without a conversion so far.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (strongestRow && weakestRow && hasMixedEfficiencySpread(strongestRow, weakestRow)) {
    return {
      tone: 'watch',
      title: 'Performance is mixed across the selected range.',
      detail: appendSentence(
        `${getCampaignLabel(strongestRow, campaignLabels)} is materially outperforming ${getCampaignLabel(weakestRow, campaignLabels)}, so validate why the gap is so wide before you shift budget.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (currentSummary.spend > 0) {
    return {
      tone: 'watch',
      title: 'Campaigns are active across the selected range.',
      detail: appendSentence(
        `${formatMoney(currentSummary.spend, currency)} spend generated ${formatNumber(currentSummary.clicks, 0)} clicks${currentPrimaryResults !== null ? ` and ${primaryResults}` : ''}.`,
        outcomeSummaryLine,
      ),
    };
  }

  return buildMixedVerdict(outcomeSummaryLine);
}

function buildAudienceGrowthVerdict(
  context: ReportNarrativeContext,
  currency: string,
  currentPrimaryResults: number | null,
  primaryResults: string,
  outcomeSummaryLine: string | null,
): ReportNarrativeMessage {
  const { accountInterpretation, audienceGrowthMetric, currentSummary, metricDeltas, outcomeMetricSelection, previousSummary } = context;
  const currentCostMetric = getCostOutcomeValue(currentSummary, outcomeMetricSelection);
  const previousCostMetric = previousSummary ? getCostOutcomeValue(previousSummary, outcomeMetricSelection) : null;
  const costMetricLabel = outcomeMetricSelection.usesInstagramFollows || outcomeMetricSelection.usesInstagramProfileVisits
    ? outcomeMetricSelection.costLabel
    : resolveAudienceGrowthCostMetricLabel(accountInterpretation, audienceGrowthMetric);
  const spendAndClicks = `${formatMoney(currentSummary.spend, currency)} spend generated ${formatNumber(currentSummary.clicks, 0)} clicks`;
  const hasMeasuredResults = currentCostMetric !== null && currentPrimaryResults !== null && currentPrimaryResults > 0;
  const resultsDetail = hasMeasuredResults
    ? `${spendAndClicks} and ${primaryResults} at ${formatMoney(currentCostMetric, currency)} ${costMetricLabel}.`
    : `${spendAndClicks}.`;
  const trend = formatAudienceCostTrend(currentCostMetric, previousCostMetric, costMetricLabel, currency);
  const metricSource = audienceGrowthMetric?.kind === 'proxy' ? audienceGrowthMetric.explanation : audienceGrowthMetric?.sourceSummary;
  const withTrend = appendSentence(`${resultsDetail} ${accountInterpretation.detail}`, trend);
  const detail = appendSentence(appendSentence(withTrend, metricSource), outcomeSummaryLine);

  let tone: ReportNarrativeMessage['tone'] = 'watch';
  if (currentCostMetric !== null && previousCostMetric !== null && currentCostMetric > previousCostMetric * 1.15) {
    tone = 'fix';
  } else if (currentCostMetric !== null && previousCostMetric !== null && currentCostMetric < previousCostMetric * 0.85) {
    tone = 'grow';
  } else if (previousSummary && hasNegativeDelta(metricDeltas.ctr) && hasPositiveDelta(metricDeltas.cpc)) {
    tone = 'fix';
  }

  return { tone, title: accountInterpretation.narrative, detail };
}

function formatAudienceCostTrend(current: number | null, previous: number | null, costLabel: string, currency: string) {
  if (current === null || previous === null) {
    return null;
  }

  const label = costLabel.charAt(0).toUpperCase() + costLabel.slice(1);
  const direction = current > previous ? 'rose' : current < previous ? 'improved' : null;
  return direction
    ? `${label} ${direction} from ${formatMoney(previous, currency)} to ${formatMoney(current, currency)} versus the previous period.`
    : `${label} held close to the previous period.`;
}

function buildComparedVerdict(
  context: ReportNarrativeContext,
  previousSummary: ReportMetricSummary,
  currentPrimaryResults: number | null,
  primaryResults: string,
  outcomeSummaryLine: string | null,
  currency: string,
): ReportNarrativeMessage {
  const { benchmarks, currentSummary, metricDeltas, outcomeMetricSelection, roasNarrative } = context;
  const primaryResultsNarrative = buildComparisonNarrative(
    outcomeMetricSelection.primaryMetric === 'instagramFollows' ? 'instagramFollows' : 'conversions',
    currentPrimaryResults,
    getPrimaryOutcomeValue(previousSummary, outcomeMetricSelection),
    currentSummary,
  );

  const resultsDelta = metricDeltas[outcomeMetricSelection.primaryMetric];
  const returnDeclined = hasNegativeDelta(metricDeltas.roas);
  const resultsDeclined = hasNegativeDelta(resultsDelta) || primaryResultsNarrative?.direction === 'down';
  const returnDetail = roasNarrative?.detail || `ROAS is ${formatChangeDirection(metricDeltas.roas || 0)}`;

  if (hasPositiveDelta(metricDeltas.spend) && (resultsDeclined || returnDeclined || roasNarrative?.direction === 'down')) {
    const slippingMetricNarrative = primaryResultsNarrative?.direction === 'down' ? primaryResultsNarrative.detail : returnDetail;
    return {
      tone: 'urgent',
      title: 'Efficiency is slipping versus the previous period.',
      detail: appendSentence(
        `${buildSpendComparisonNarrative(currentSummary.spend, previousSummary.spend, currency)} while ${lowerCaseFirst(slippingMetricNarrative)}.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (returnDeclined || (roasNarrative?.direction === 'down' && roasNarrative.specialHandling)) {
    return {
      tone: roasNarrative?.lowSignal ? 'watch' : 'urgent',
      title: roasNarrative?.lowSignal ? 'Return slipped and remains weak.' : 'Return is down versus the previous period.',
      detail: appendSentence(
        `${returnDetail} across ${formatMoney(currentSummary.spend, currency)} spend.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (
    (hasPositiveDelta(metricDeltas.roas) || (roasNarrative?.direction === 'up' && roasNarrative.specialHandling))
    && !hasNegativeDelta(resultsDelta, 'stable')
  ) {
    return {
      tone: roasNarrative?.lowSignal ? 'watch' : 'grow',
      title: roasNarrative?.lowSignal ? 'Return improved, but the signal is still weak.' : 'Return improved over the previous period.',
      detail: appendSentence(
        `${returnDetail}${currentPrimaryResults !== null && (!roasNarrative?.lowSignal || currentPrimaryResults > 2)
          ? ` with ${primaryResults}`
          : ''} in the selected range.`,
        outcomeSummaryLine,
      ),
    };
  }

  if (
    isStableDelta(metricDeltas.spend)
    && isStableDelta(metricDeltas.roas)
    && isStableDelta(resultsDelta)
  ) {
    const enoughSignal = hasEnoughSignalForStableVerdict(currentSummary, benchmarks);
    return {
      tone: 'watch',
      title: enoughSignal
        ? 'Performance is broadly stable in this range.'
        : 'Performance is quiet, but the signal is still limited.',
      detail: appendSentence(
        enoughSignal
          ? 'Spend, return, and conversion volume stayed close to the comparison period.'
          : 'Spend, return, and conversion volume stayed close to the comparison period, but the sample is still too thin to call this stable.',
        outcomeSummaryLine,
      ),
    };
  }

  return buildMixedVerdict(outcomeSummaryLine);
}

function buildMixedVerdict(outcomeSummaryLine: string | null): ReportNarrativeMessage {
  return {
    tone: 'watch',
    title: 'Performance is mixed across the selected range.',
    detail: appendSentence('Use the highlights below to confirm where results are strongest and weakest before making changes.', outcomeSummaryLine),
  };
}

function hasEnoughSignalForStableVerdict(currentSummary: ReportMetricSummary, benchmarks: ReportBenchmarks) {
  return currentSummary.spend >= benchmarks.materialSpend
    && currentSummary.clicks >= 20
    && (getPrimaryOutcomeValue(currentSummary, benchmarks) ?? 0) >= 2;
}
