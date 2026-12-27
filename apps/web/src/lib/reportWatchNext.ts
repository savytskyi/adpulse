import type { ResolvedAccountInterpretation } from './accountInterpretation';
import type { ConversionOutcomeInterpretation } from './conversionOutcomeInterpretation';
import { formatCount, formatMoney, formatNumber } from './formatters';
import type { ReportBenchmarks } from './reportBenchmarks';
import {
  buildEmergingReadTitle,
  canUseBreakEvenLanguage,
  formatPerformanceDetail,
  isEmergingMeaningfulRead,
  shouldUseIndirectOutcomeLanguage,
} from './reportCampaignAssessment';
import { getHighestSpendRow } from './reportCampaignSelection';
import { buildPlatformDistribution, getCampaignLabel } from './reportCampaignDistribution';
import { getCampaignSelectionId } from './reportCampaignIdentity';
import { getPrimaryOutcomeValue, resolveReportOutcomeMetricSelection } from './reportMetricModel';
import { round } from './reportMetrics';
import { formatExistingMoverChange, hasMeaningfulMoverSignal, type ReportMover } from './reportMovers';
import { isOutcomeDataUnavailable, type ReportNarrativeContext } from './reportNarrativeContext';
import type { ComparisonNarrative, ReportNarrativeMessage } from './reportNarrativeText';
import { getPlatformLabel } from './reportTable';
import type { CampaignTriageState } from './reportTriage';
import type { CampaignRow } from './types';

interface WatchNextInput {
  context: ReportNarrativeContext;
  currentRows: CampaignRow[];
  currency: string;
  fastestGainer: ReportMover | null;
  fastestGainerNarrative: ComparisonNarrative | null;
  fastestDecliner: ReportMover | null;
  fastestDeclinerNarrative: ComparisonNarrative | null;
  decisiveRiskId: string | null;
  winnerId: string | null;
  hasPeerComparison: boolean;
  triage: (row: CampaignRow) => CampaignTriageState;
}

export function buildWatchNext(input: WatchNextInput): ReportNarrativeMessage {
  if (input.context.mismatchNote) {
    return {
      tone: 'watch',
      title: 'Configured goal may not match the current tracked outcomes.',
      detail: input.context.mismatchNote,
    };
  }

  return selectWatchCandidate(collectWatchCandidates(input))?.item ?? {
    tone: 'watch',
    title: 'No secondary watch item is strong enough to call yet.',
    detail: 'Visible campaigns are either low-volume or broadly stable, so there is no specific next checkpoint beyond the main headlines yet.',
  };
}

function selectWatchCandidate(candidates: WatchNextCandidate[]): WatchNextCandidate | undefined {
  const minimumScore = 45;
  // Stable sorting preserves candidate order when scores tie.
  const ranked = [...candidates].sort((left, right) => right.score - left.score);
  return ranked.find((candidate) => !candidate.duplicatesPrimary && candidate.score >= minimumScore)
    ?? ranked.find((candidate) => candidate.score >= minimumScore);
}

function collectWatchCandidates({
  context, currentRows, currency, fastestGainer, fastestGainerNarrative, fastestDecliner, fastestDeclinerNarrative,
  decisiveRiskId, winnerId, hasPeerComparison, triage,
}: WatchNextInput): WatchNextCandidate[] {
  const { accountInterpretation, benchmarks, campaignLabels, currentSummary, outcomeInterpretation } = context;
  const isPrimary = (id: string) => id === decisiveRiskId || id === winnerId;
  const campaignCandidates = currentRows.flatMap((row) => {
    const rowId = getCampaignSelectionId(row);
    if (rowId === decisiveRiskId) {
      return [];
    }

    const candidate = buildWatchCampaignCandidate({
      row,
      campaignLabel: getCampaignLabel(row, campaignLabels),
      benchmarks,
      currency,
      interpretation: accountInterpretation,
      outcomeInterpretation,
      triageState: triage(row),
      hasPeerComparison,
      isCurrentLeader: rowId === winnerId,
    });
    return candidate ? [candidate] : [];
  });
  const { meaningfulSpend } = buildWatchThresholds(benchmarks);
  const spendLeader = getHighestSpendRow(currentRows);

  return [
    buildMixedMovementWatchCandidate(fastestGainer, fastestGainerNarrative, fastestDecliner, fastestDeclinerNarrative, benchmarks, currency),
    ...campaignCandidates,
    buildWatchMoverCandidate(fastestDecliner, fastestDeclinerNarrative, currency, 'decliner', Boolean(fastestDecliner && isPrimary(fastestDecliner.id))),
    buildWatchMoverCandidate(fastestGainer, fastestGainerNarrative, currency, 'gainer', Boolean(fastestGainer && isPrimary(fastestGainer.id))),
    buildPlatformConcentrationCandidate(currentRows, currentSummary.spend, meaningfulSpend),
    buildBudgetLeaderCandidate(spendLeader, meaningfulSpend, currency, Boolean(spendLeader && isPrimary(getCampaignSelectionId(spendLeader)))),
  ].filter((candidate): candidate is WatchNextCandidate => candidate !== null);
}

function buildPlatformConcentrationCandidate(rows: CampaignRow[], totalSpend: number, meaningfulSpend: number): WatchNextCandidate | null {
  const minimumSpend = Math.max(meaningfulSpend * 2, 60);
  if (!(totalSpend >= minimumSpend)) {
    return null;
  }
  const distribution = buildPlatformDistribution(rows);
  const leadingPlatform = distribution[0];
  const leadingShare = leadingPlatform && totalSpend > 0 ? leadingPlatform.value / totalSpend : 0;
  if (distribution.length <= 1 || !(leadingShare >= 0.65)) {
    return null;
  }

  return {
    item: {
      tone: 'watch',
      title: `${leadingPlatform.label} is driving most of the total result.`,
      detail: `${formatNumber(leadingShare * 100, 0)}% of spend is concentrated there, so performance on that platform will move the report fastest.`,
    },
    score: 30 + Math.min(10, round(leadingShare * 10)) + Math.min(8, round((totalSpend / minimumSpend) * 6)),
    duplicatesPrimary: false,
  };
}

function buildBudgetLeaderCandidate(
  row: CampaignRow | null,
  meaningfulSpend: number,
  currency: string,
  duplicatesPrimary: boolean,
): WatchNextCandidate | null {
  if (!row || !(row.spend >= meaningfulSpend)) {
    return null;
  }

  return {
    item: {
      tone: 'watch',
      title: `${row.campaignName} is carrying the most budget.`,
      detail: `${getPlatformLabel(row.platform)} · ${formatMoney(row.spend, currency)} spend in the selected range.`,
    },
    score: 32 + Math.min(12, round((row.spend / meaningfulSpend) * 6)) - (duplicatesPrimary ? 8 : 0),
    duplicatesPrimary,
  };
}

type WatchNextCandidate = {
  item: ReportNarrativeMessage;
  score: number;
  duplicatesPrimary: boolean;
};

function buildWatchThresholds(benchmarks: ReportBenchmarks) {
  return {
    meaningfulSpend: Math.max(benchmarks.materialSpend, 18),
    meaningfulClicks: Math.max(benchmarks.medianClicks || 0, 25),
    highTrafficClicks: Math.max(40, benchmarks.medianClicks || 0),
  };
}

interface WatchCampaignInput {
  row: CampaignRow;
  campaignLabel: string;
  benchmarks: ReportBenchmarks;
  currency: string;
  interpretation: ResolvedAccountInterpretation;
  outcomeInterpretation: ConversionOutcomeInterpretation | null;
  triageState: CampaignTriageState;
  hasPeerComparison: boolean;
  isCurrentLeader: boolean;
}

function formatWatchCampaign(
  { row, campaignLabel, currency, interpretation, outcomeInterpretation, triageState, hasPeerComparison, isCurrentLeader }: WatchCampaignInput,
  { primaryResults, primaryLabel, outcomeDataUnavailable, highTrafficClicks }: {
    primaryResults: number;
    primaryLabel: string;
    outcomeDataUnavailable: boolean;
    highTrafficClicks: number;
  },
): ReportNarrativeMessage {
  const performance = formatPerformanceDetail(row, currency, interpretation);

  if (isEmergingMeaningfulRead(triageState)) {
    return {
      tone: 'watch',
      title: buildEmergingReadTitle(campaignLabel, triageState, 'watch-next'),
      detail: `${performance}. ${triageState.summary}.`,
    };
  }

  if (outcomeDataUnavailable) {
    return {
      tone: 'watch',
      title: `${campaignLabel} needs outcome data before it can be judged clearly.`,
      detail: `${performance}. Conversion and return data are unavailable in this range.`,
    };
  }

  if (row.roas !== null && row.roas < 1) {
    if (!canUseBreakEvenLanguage(row, interpretation, outcomeInterpretation)) {
      const usesIndirectOutcomeLanguage = shouldUseIndirectOutcomeLanguage(interpretation, outcomeInterpretation);
      const leaderDetail = usesIndirectOutcomeLanguage
        ? hasPeerComparison
          ? 'It is leading this view relative to peers, but results are still indirect relative to business outcomes.'
          : 'It is the only active campaign in view, but results are still indirect relative to business outcomes.'
        : hasPeerComparison
          ? 'It is leading this view relative to peers, but efficiency is still unproven.'
          : 'It is the only active campaign in view, but efficiency is still unproven.';
      const candidateDetail = usesIndirectOutcomeLanguage
        ? 'Results are still indirect relative to business outcomes, so this needs stronger confirmation before it becomes a reliable upside read.'
        : 'Efficiency is still unproven, so this needs stronger confirmation before it becomes a reliable upside read.';

      return {
        tone: 'watch',
        title: isCurrentLeader
          ? `${campaignLabel} needs stronger confirmation before scaling.`
          : `${campaignLabel} is spending enough to matter, but efficiency is still unproven.`,
        detail: `${performance}. ${isCurrentLeader ? leaderDetail : candidateDetail}`,
      };
    }

    return {
      tone: 'watch',
      title: isCurrentLeader
        ? `${campaignLabel} still needs profitable return.`
        : `${campaignLabel} is spending enough to matter, but return is still unproven.`,
      detail: `${performance}. ${isCurrentLeader
        ? hasPeerComparison
          ? 'It is leading this view relative to peers, but return is still below break-even.'
          : 'It is the only active campaign in view, but return is still below break-even.'
        : 'The next few conversions need to push it above break-even before it becomes a reliable upside read.'}`,
    };
  }

  if (primaryResults <= 2) {
    return {
      tone: 'watch',
      title: isCurrentLeader
        ? `${campaignLabel} needs more ${primaryLabel} before budget moves.`
        : `${campaignLabel} is promising, but ${primaryLabel} are still thin.`,
      detail: `${performance}. Only ${formatCount(primaryResults)} ${primaryLabel} ${primaryResults === 1 ? 'is' : 'are'} recorded so far${isCurrentLeader ? '.' : ', so the next few outcomes will decide whether it becomes a real scale option.'}`,
    };
  }

  if (row.clicks >= highTrafficClicks && primaryResults <= 3) {
    return {
      tone: 'watch',
      title: isCurrentLeader
        ? `${campaignLabel} is getting traffic; confirm it keeps turning into ${primaryLabel}.`
        : `${campaignLabel} is pulling traffic; confirm it keeps turning into ${primaryLabel}.`,
      detail: `${formatNumber(row.clicks, 0)} clicks have landed on ${formatMoney(row.spend, currency)} spend so far, with ${formatCount(primaryResults)} ${primaryLabel} recorded.`,
    };
  }

  if (row.roas !== null && row.roas < 1.5) {
    if (shouldUseIndirectOutcomeLanguage(interpretation, outcomeInterpretation)) {
      return {
        tone: 'watch',
        title: isCurrentLeader
          ? `${campaignLabel} needs stronger confirmation before scaling.`
          : `${campaignLabel} is promising, but efficiency is still unproven.`,
        detail: `${performance}. ${isCurrentLeader
          ? 'It is the best current performer in view, but results are still indirect relative to business outcomes.'
          : 'The early read is constructive, but results are still indirect relative to business outcomes.'}`,
      };
    }

    return {
      tone: 'watch',
      title: isCurrentLeader
        ? `${campaignLabel} is converting, but return still needs proving.`
        : `${campaignLabel} is converting, but stronger return proof is still needed.`,
      detail: `${performance}. ${isCurrentLeader
        ? 'It is the best current performer in view, but the absolute return is still modest.'
        : 'The early read is constructive, but the absolute return is still modest.'}`,
    };
  }

  return {
    tone: 'watch',
    title: isCurrentLeader
      ? `${campaignLabel} is the current leader; confirm it holds as spend grows.`
      : `${campaignLabel} is the next meaningful campaign to validate.`,
    detail: `${performance}. ${isCurrentLeader
      ? 'The current edge looks real, but it still needs to hold as more budget goes through it.'
      : 'The current read is useful, but it still needs to hold as more budget goes through it.'}`,
  };
}

function buildWatchCampaignCandidate(input: WatchCampaignInput): WatchNextCandidate | null {
  const { row, benchmarks, interpretation, triageState, isCurrentLeader } = input;
  const { meaningfulSpend, meaningfulClicks, highTrafficClicks } = buildWatchThresholds(benchmarks);
  const metricSelection = resolveReportOutcomeMetricSelection({ interpretationInput: interpretation, rows: [row] });
  const primaryResults = getPrimaryOutcomeValue(row, metricSelection) ?? 0;
  const hasMeaningfulSpend = row.spend >= meaningfulSpend;
  const hasWatchableSpend = row.spend >= meaningfulSpend * 0.6;
  const hasWatchableTraffic = row.clicks >= meaningfulClicks * 0.6;
  const triageKey = triageState.key;
  const outcomeDataUnavailable = isOutcomeDataUnavailable(row, metricSelection);

  if (!hasWatchableSpend && !hasWatchableTraffic && primaryResults === 0 && !isCurrentLeader) {
    return null;
  }

  let baseScore: number;
  if (outcomeDataUnavailable) {
    baseScore = hasMeaningfulSpend ? 34 : 22;
  } else if (row.roas !== null && row.roas < 1) {
    baseScore = hasMeaningfulSpend ? 30 : 24;
  } else if (primaryResults <= 2 && (hasWatchableSpend || hasWatchableTraffic)) {
    baseScore = 28;
  } else if (triageKey === 'recovering') {
    baseScore = 26;
  } else if (row.roas !== null && row.roas < 1.5) {
    baseScore = 24;
  } else if (triageKey === 'lowSignal' && (hasWatchableSpend || hasWatchableTraffic)) {
    baseScore = 18;
  } else if (isCurrentLeader) {
    baseScore = 20;
  } else {
    return null;
  }

  const spendScore = hasWatchableSpend ? Math.min(26, round((row.spend / meaningfulSpend) * 16)) : 0;
  const clicksScore = hasWatchableTraffic ? Math.min(18, round((row.clicks / meaningfulClicks) * 10)) : 0;
  const conversionsScore = Math.min(12, primaryResults * 4);
  const leaderBonus = isCurrentLeader ? 4 : 0;
  const duplicatePenalty = isCurrentLeader ? 12 : 0;

  return {
    item: formatWatchCampaign(input, {
      primaryResults,
      primaryLabel: metricSelection.primaryLabel.toLowerCase(),
      outcomeDataUnavailable,
      highTrafficClicks,
    }),
    score: baseScore + spendScore + clicksScore + conversionsScore + leaderBonus - duplicatePenalty,
    duplicatesPrimary: isCurrentLeader,
  };
}

function buildMoverWatchItem(
  mover: ReportMover,
  narrative: ComparisonNarrative | null,
  currency: string,
  mode: 'gainer' | 'decliner',
  duplicate = false,
): ReportNarrativeMessage {
  if (mover.comparisonState === 'newlyActive') {
    return {
      tone: 'watch',
      title: `${mover.campaignName} is newly active in this range; watch the first read.`,
      detail: `${getPlatformLabel(mover.platform)} · ${formatMoney(mover.currentSpend, currency)} spend in the selected range. No prior baseline is available yet.`,
    };
  }

  if (mover.comparisonState === 'inactiveNow') {
    return {
      tone: 'watch',
      title: `${mover.campaignName} is no longer active in this range; confirm the pullback is intentional.`,
      detail: `${getPlatformLabel(mover.platform)} · ${formatMoney(mover.previousSpend, currency)} spent in the comparison period, with no spend recorded now.`,
    };
  }

  const detail = `${getPlatformLabel(mover.platform)} · ${formatExistingMoverChange(mover, narrative, currency)} versus the comparison period.`;

  if (mode === 'gainer') {
    return {
      tone: duplicate || narrative?.lowSignal ? 'watch' : 'grow',
      title: narrative?.lowSignal
        ? `${mover.campaignName} recovered, but the signal is still thin.`
        : `${mover.campaignName} improved the fastest; confirm the lift holds.`,
      detail,
    };
  }

  return {
    tone: 'watch',
    title: narrative?.lowSignal
      ? `${mover.campaignName} slipped and still looks fragile.`
      : `${mover.campaignName} weakened the fastest; confirm the drop is contained.`,
    detail,
  };
}

function buildWatchMoverCandidate(
  mover: ReportMover | null,
  narrative: ComparisonNarrative | null,
  currency: string,
  mode: 'gainer' | 'decliner',
  duplicatesPrimary: boolean,
): WatchNextCandidate | null {
  if (!mover || !hasMeaningfulMoverSignal(mover)) {
    return null;
  }

  const referenceSpend = mover.comparisonState === 'inactiveNow' ? mover.previousSpend : mover.currentSpend;
  const spendScore = Math.min(24, round((referenceSpend / 20) * 6));
  const movementScore = mover.metric === 'roas'
    ? Math.min(20, Math.abs(mover.delta) / (narrative?.lowSignal ? 6 : 10))
    : Math.min(16, Math.abs((mover.currentValue ?? 0) - (mover.previousValue ?? 0)) / 5);
  const baseScore = mover.comparisonState === 'newlyActive' || mover.comparisonState === 'inactiveNow'
    ? 36
    : narrative?.lowSignal ? 24 : 30;

  return {
    item: buildMoverWatchItem(mover, narrative, currency, mode, duplicatesPrimary),
    score: baseScore + spendScore + movementScore - (duplicatesPrimary ? 10 : 0),
    duplicatesPrimary,
  };
}

function formatWatchMoverDetail(mover: ReportMover, narrative: ComparisonNarrative | null, currency: string) {
  if (mover.comparisonState === 'newlyActive') {
    return `${mover.campaignName} (${getPlatformLabel(mover.platform)}) has ${formatMoney(mover.currentSpend, currency)} spend now with no prior baseline yet.`;
  }

  if (mover.comparisonState === 'inactiveNow') {
    return `${mover.campaignName} (${getPlatformLabel(mover.platform)}) spent ${formatMoney(mover.previousSpend, currency)} in the comparison period and is inactive now.`;
  }

  return `${mover.campaignName} (${getPlatformLabel(mover.platform)}) ${formatExistingMoverChange(mover, narrative, currency)} versus the comparison period.`;
}

function buildMixedMovementWatchCandidate(
  fastestGainer: ReportMover | null,
  fastestGainerNarrative: ComparisonNarrative | null,
  fastestDecliner: ReportMover | null,
  fastestDeclinerNarrative: ComparisonNarrative | null,
  benchmarks: ReportBenchmarks,
  currency: string,
): WatchNextCandidate | null {
  if (
    !fastestGainer
    || !fastestDecliner
    || !hasMeaningfulMoverSignal(fastestGainer)
    || !hasMeaningfulMoverSignal(fastestDecliner)
  ) {
    return null;
  }

  const { meaningfulSpend } = buildWatchThresholds(benchmarks);
  const gainerSpend = fastestGainer.comparisonState === 'inactiveNow' ? fastestGainer.previousSpend : fastestGainer.currentSpend;
  const declinerSpend = fastestDecliner.comparisonState === 'inactiveNow' ? fastestDecliner.previousSpend : fastestDecliner.currentSpend;
  const minimumCombinedSpend = Math.max(meaningfulSpend * 2, 60);
  const combinedSpend = gainerSpend + declinerSpend;

  if (combinedSpend < minimumCombinedSpend) {
    return null;
  }

  return {
    item: {
      tone: 'watch',
      title: `${fastestGainer.campaignName} is improving while ${fastestDecliner.campaignName} softens.`,
      detail: `${formatWatchMoverDetail(fastestGainer, fastestGainerNarrative, currency)} ${formatWatchMoverDetail(fastestDecliner, fastestDeclinerNarrative, currency)} The next comparison read should show whether the upside is strong enough to offset the drag.`,
    },
    score: 68 + Math.min(18, round((combinedSpend / minimumCombinedSpend) * 12)),
    duplicatesPrimary: false,
  };
}
