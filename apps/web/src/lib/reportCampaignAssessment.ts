import type { CampaignRow, ConversionBreakdownSummary } from './types';
import { supportsBreakEvenFraming, type ResolvedAccountInterpretation } from './accountInterpretation';
import type { CampaignEfficiencySignals, ReportBenchmarks } from './reportBenchmarks';
import { usesAudienceGrowthMetric } from './audienceGrowthMetrics';
import { getCostOutcomeValue, getPrimaryOutcomeValue, resolveReportOutcomeMetricSelection } from './reportMetricModel';
import type { CampaignTriageState } from './reportTriage';
import { getPlatformLabel } from './reportTable';
import { formatCount, formatMoney, formatNumber } from './formatters';
import type { ConversionOutcomeInterpretation } from './conversionOutcomeInterpretation';
import { formatPrimaryResults, lowerCaseFirst } from './reportNarrativeText';
import { isOutcomeDataUnavailable } from './reportNarrativeContext';

export function formatPerformanceDetail(
  row: CampaignRow,
  currency = 'EUR',
  interpretation?: ResolvedAccountInterpretation,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: interpretation, audienceGrowthMetric, rows: [row] });
  const costMetricLabel = metricSelection.costLabel;
  const costMetricValue = getCostOutcomeValue(row, metricSelection);
  const parts = [`${getPlatformLabel(row.platform)} · ${formatMoney(row.spend, currency)} spend`];

  if (!interpretation || !usesAudienceGrowthMetric(interpretation)) {
    if (row.roas !== null) {
      parts.push(`ROAS ${formatNumber(row.roas)}`);
    }

    if ((row.revenue ?? 0) > 0) {
      parts.push(`${formatMoney(row.revenue, currency)} revenue`);
    }
  }

  if (costMetricValue !== null) {
    parts.push(`${costMetricLabel} ${formatMoney(costMetricValue, currency)}`);
  }

  return parts.join(' · ');
}

export function buildStrongestCampaignCaveat(
  row: CampaignRow,
  interpretation: ResolvedAccountInterpretation,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: interpretation, audienceGrowthMetric, rows: [row] });
  const primaryResults = getPrimaryOutcomeValue(row, metricSelection) ?? 0;
  const costMetricValue = getCostOutcomeValue(row, metricSelection);

  if (usesAudienceGrowthMetric(interpretation)) {
    if (primaryResults <= 2) {
      return `Only ${formatPrimaryResults(interpretation, primaryResults, audienceGrowthMetric)} are recorded so far.`;
    }

    if (costMetricValue !== null) {
      return `${metricSelection.costLabel} is directionally encouraging, but it still needs a bit more signal.`;
    }

    return 'Audience-growth signal is still limited, so keep this as a current leader rather than a firm scale call.';
  }

  if (row.roas !== null && row.roas < 1) {
    if (shouldUseIndirectOutcomeLanguage(interpretation, outcomeInterpretation)) {
      return buildNeutralEfficiencyVerdict(interpretation, outcomeInterpretation);
    }

    return `ROAS ${formatNumber(row.roas)} is still weak in absolute terms.`;
  }

  if (row.roas !== null && row.roas < 1.5 && (row.conversions ?? 0) >= 3) {
    if (shouldUseIndirectOutcomeLanguage(interpretation, outcomeInterpretation)) {
      return buildNeutralEfficiencyVerdict(interpretation, outcomeInterpretation);
    }

    return `ROAS ${formatNumber(row.roas)} is positive, but still only modest in absolute terms.`;
  }

  if (isOutcomeDataUnavailable(row, metricSelection)) {
    return 'Outcome data is not available in this range yet.';
  }

  if (primaryResults <= 2) {
    return `Only ${formatCount(primaryResults)} ${metricSelection.primaryLabel.toLowerCase()} ${primaryResults === 1 ? 'is' : 'are'} recorded so far.`;
  }

  return 'It is still better described as the current visible leader than as a scale-ready winner.';
}

function hasIndirectOutcomeWeight(
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  if (!outcomeInterpretation) {
    return false;
  }

  return outcomeInterpretation.mode === 'intent_heavy'
    || outcomeInterpretation.mode === 'engagement_heavy'
    || outcomeInterpretation.mode === 'noisy_heavy'
    || (outcomeInterpretation.mode === 'mixed' && !outcomeInterpretation.hasPrimaryBusinessOutcomes);
}

export function canUseBreakEvenLanguage(
  row: Pick<CampaignRow, 'revenue' | 'roas'>,
  interpretation: ResolvedAccountInterpretation,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  return supportsBreakEvenFraming(interpretation, row) && !hasIndirectOutcomeWeight(outcomeInterpretation);
}

export function shouldUseIndirectOutcomeLanguage(
  interpretation: ResolvedAccountInterpretation,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  return interpretation.delayedMonetization
    || interpretation.audienceBuildingMode
    || interpretation.engagementSignalsCountAsSuccess
    || hasIndirectOutcomeWeight(outcomeInterpretation);
}

function buildNeutralEfficiencyVerdict(
  interpretation: ResolvedAccountInterpretation,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  return shouldUseIndirectOutcomeLanguage(interpretation, outcomeInterpretation)
    ? 'Results are still indirect relative to business outcomes.'
    : 'Efficiency is still unproven.';
}

function buildStrongestCampaignLeadTitle(
  row: CampaignRow,
  campaignLabel: string,
  hasPeerComparison: boolean,
  interpretation: ResolvedAccountInterpretation,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: interpretation, audienceGrowthMetric, rows: [row] });

  if (usesAudienceGrowthMetric(interpretation)) {
    return hasPeerComparison
      ? `${campaignLabel} is the cheapest current way to grow audience.`
      : `${campaignLabel} is active, but still needs more audience-growth signal.`;
  }

  if (isOutcomeDataUnavailable(row, metricSelection)) {
    return hasPeerComparison
      ? `${campaignLabel} is active, but no clear winner is proven yet.`
      : `${campaignLabel} is active, but outcome data is limited.`;
  }

  if (row.roas !== null && row.roas < 1) {
    return hasPeerComparison
      ? `${campaignLabel} is ahead of peers, but results are still weak.`
      : `${campaignLabel} is the only active campaign, and results are still weak.`;
  }

  if (row.roas !== null && row.roas < 1.5 && (row.conversions ?? 0) >= 3) {
    return `${campaignLabel} is converting, but it is not a clear win yet.`;
  }

  if (row.conversions === null) {
    return `${campaignLabel} is active, but its conversions were not reported.`;
  }

  if (row.conversions <= 2) {
    return hasPeerComparison
      ? `${campaignLabel} is leading so far, but the sample is still thin.`
      : `${campaignLabel} is active, but the sample is still thin.`;
  }

  return hasPeerComparison
    ? `${campaignLabel} is the current leader, but not a decisive winner yet.`
    : `${campaignLabel} is active, but not a decisive winner yet.`;
}

export function buildPositiveCampaignTitle(
  row: CampaignRow,
  campaignLabel: string,
  triageState: CampaignTriageState | null,
  hasPeerComparison: boolean,
  interpretation: ResolvedAccountInterpretation,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  if (!triageState || (triageState.key !== 'scaling' && triageState.key !== 'relativeLeader')) {
    return buildStrongestCampaignLeadTitle(row, campaignLabel, hasPeerComparison, interpretation, audienceGrowthMetric);
  }

  if (triageState.key === 'scaling') {
    if (triageState.label === 'Best audience efficiency') {
      return `${campaignLabel} has the best current audience efficiency.`;
    }

    if (triageState.label === 'Best traffic efficiency') {
      return `${campaignLabel} has the best current traffic efficiency.`;
    }

    if (triageState.label === 'Best current performer') {
      return `${campaignLabel} is the best current performer.`;
    }

    return `${campaignLabel} is the ${lowerCaseFirst(triageState.label)}.`;
  }

  if (triageState.label !== 'Best current performer') {
    if (triageState.label === 'Best audience efficiency') {
      return `${campaignLabel} has the best current audience efficiency.`;
    }

    if (triageState.label === 'Best traffic efficiency') {
      return `${campaignLabel} has the best current traffic efficiency.`;
    }

    return `${campaignLabel} is the ${lowerCaseFirst(triageState.label)}.`;
  }

  return buildStrongestCampaignLeadTitle(row, campaignLabel, hasPeerComparison, interpretation, audienceGrowthMetric);
}

export function buildWeakestCampaignContext(
  row: CampaignRow,
  benchmarks: ReportBenchmarks,
  signals: CampaignEfficiencySignals | null,
  currency: string,
  interpretation: ResolvedAccountInterpretation,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: interpretation, audienceGrowthMetric, rows: [row] });
  const primaryResults = getPrimaryOutcomeValue(row, metricSelection) ?? 0;
  const costMetricValue = getCostOutcomeValue(row, metricSelection);

  if (usesAudienceGrowthMetric(interpretation)) {
    if (signals?.expensiveCpa && benchmarks.medianCostMetric !== null && costMetricValue !== null) {
      return `${metricSelection.costLabel} ${formatMoney(costMetricValue, currency)} is above the current account median of ${formatMoney(benchmarks.medianCostMetric, currency)}.`;
    }

    if (primaryResults <= 2) {
      return 'Audience-growth signal is still thin, so keep this on watch before making a hard call.';
    }

    return 'This is the most expensive visible audience-growth path right now.';
  }

  if (isOutcomeDataUnavailable(row, metricSelection)) {
    return 'Outcome data is not available to call a clear downside yet.';
  }

  if (row.roas !== null && row.roas < 1) {
    return canUseBreakEvenLanguage(row, interpretation, outcomeInterpretation)
      ? 'Return is still below break-even.'
      : buildNeutralEfficiencyVerdict(interpretation, outcomeInterpretation);
  }

  if (signals?.weakReturn && benchmarks.medianRoas !== null && row.roas !== null) {
    return `ROAS ${formatNumber(row.roas)} is trailing the current account median of ${formatNumber(benchmarks.medianRoas)}.`;
  }

  if (signals?.expensiveCpa && benchmarks.medianCostMetric !== null && costMetricValue !== null) {
    return `${metricSelection.costLabel} ${formatMoney(costMetricValue, currency)} is above the current account median of ${formatMoney(benchmarks.medianCostMetric, currency)}.`;
  }

  if (primaryResults <= 2) {
    return 'Results are still too thin to call this a decisive downside.';
  }

  return 'It is the softest visible campaign, but the downside is not decisive yet.';
}

export function isEmergingMeaningfulRead(triageState: CampaignTriageState | null) {
  return Boolean(
    triageState
    && triageState.key === 'lowSignal'
    && (triageState.label === 'Too new' || triageState.label === 'Limited trend data')
    && triageState.summary.startsWith('Only '),
  );
}

export function buildEmergingReadTitle(
  campaignLabel: string,
  triageState: CampaignTriageState,
  mode: 'best-current' | 'watch-next',
) {
  if (triageState.label === 'Too new') {
    return mode === 'best-current'
      ? `${campaignLabel} is new, but the first read already matters.`
      : `${campaignLabel} is new, but the first read is already meaningful.`;
  }

  if (triageState.summary.includes('early efficiency is strong')) {
    return `${campaignLabel} is new, but the early read looks promising.`;
  }

  if (triageState.summary.includes('early efficiency needs more proof')) {
    return `${campaignLabel} is new, and the early read still needs caution.`;
  }

  return `${campaignLabel} is new, but the early read already matters.`;
}
