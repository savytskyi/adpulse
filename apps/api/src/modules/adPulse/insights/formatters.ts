import type { DateRange } from '../types';
import type { ResolvedAccountInterpretation } from '../adMetrics/accountInterpretation';
import { getEffectiveInsightPriorityGroup, insightPriorityRank, isInsightAlreadyStopped } from './classification';
import { isMeasuredScaleCandidateLabel } from './positiveLabeling';
import { resolvePositivePerformanceStrength } from './performanceStrength';
import { compareInsightsByPriority } from './priority';
import type { DailyInsight } from './types';
import { formatRangeLabel } from './rangeLabel';
import { hasEquivalentCrossLevelCampaignInsight } from './ruleUtils';

function normalizeSummaryNarrative(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function pickDistinctNarrativeInsights(insights: DailyInsight[]): DailyInsight[] {
  const distinctInsights: DailyInsight[] = [];

  insights.forEach((insight) => {
    if (distinctInsights.some((existing) => {
      return hasEquivalentCrossLevelCampaignInsight(existing, insight)
        || normalizeSummaryNarrative(existing.whatHappened) === normalizeSummaryNarrative(insight.whatHappened);
    })) {
      return;
    }

    distinctInsights.push(insight);
  });

  return distinctInsights;
}

function formatSummaryWithExamples(lead: string, insights: DailyInsight[]): string {
  const [primaryInsight, secondaryInsight] = insights;

  if (!primaryInsight) {
    return lead;
  }

  return secondaryInsight
    ? `${lead} ${primaryInsight.whatHappened} Also: ${secondaryInsight.whatHappened}`
    : `${lead} ${primaryInsight.whatHappened}`;
}

function resolvePriorityGroup(insight: DailyInsight) {
  return getEffectiveInsightPriorityGroup(insight);
}

function sortForSummary(insights: DailyInsight[]) {
  return [...insights].sort((left, right) => compareInsightsByPriority(left, right)
    || insightPriorityRank(resolvePriorityGroup(right)) - insightPriorityRank(resolvePriorityGroup(left)));
}

function pluralizeCampaign(count: number) {
  return count === 1 ? 'campaign' : 'campaigns';
}

function lowerCaseFirst(value: string) {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

function removeUnsupportedEfficiencyWeakness(reason: string) {
  if (/\b(?:benchmark|baseline|historical|account average|account avg|account-average)\b/i.test(reason)) {
    return reason;
  }

  return reason
    .replace(/,\s*and early efficiency is weak/i, ', so early efficiency needs more proof')
    .replace(/\s+and early efficiency is weak/i, ' and early efficiency needs more proof')
    .replace(/\bearly efficiency is weak\b/i, 'early efficiency needs more proof');
}

function buildEarlySignalLearningSentence(insight: DailyInsight, learningCount: number) {
  const reason = insight.signalReason?.trim();

  if (!reason || !reason.startsWith('Only ') || !reason.includes('active day')) {
    return null;
  }

  const safeReason = removeUnsupportedEfficiencyWeakness(reason);

  if (learningCount === 1) {
    return `${insight.entityName} has ${lowerCaseFirst(safeReason)}.`;
  }

  if (safeReason.includes('meaningful first-day volume')) {
    return `${learningCount} campaigns are still too new for a firm trend call, but at least one already has meaningful first-day volume.`;
  }

  if (safeReason.includes('early efficiency is strong')) {
    return `${learningCount} campaigns still need more trend history, but at least one already has a promising early efficiency read.`;
  }

  if (safeReason.includes('early efficiency needs more proof')) {
    return `${learningCount} campaigns still need more trend history, and at least one needs more proof before a scale call.`;
  }

  return `${learningCount} campaigns still need more trend history, but early activity is already meaningful.`;
}

function buildOpportunitySentence(insight: DailyInsight, opportunityCount: number) {
  const strength = resolvePositivePerformanceStrength(insight);

  if (strength !== 'absolute') {
    return opportunityCount > 1
      ? `${opportunityCount} campaigns are leading this account right now. ${insight.entityName} is the best current performer, but none is proven scale-ready yet.`
      : `${insight.entityName} is the best current performer in this account right now, but it is not proven scale-ready yet.`;
  }

  if (isMeasuredScaleCandidateLabel(insight.statusLabel)) {
    return opportunityCount > 1
      ? `${opportunityCount} campaigns are showing strong current efficiency. ${insight.entityName} is the clearest measured scale candidate right now.`
      : `${insight.entityName} is the clearest measured scale candidate right now.`;
  }

  return opportunityCount > 1
    ? `${opportunityCount} campaigns look scale-ready. ${insight.entityName} is the clearest one for the next budget test.`
    : `${insight.entityName} looks scale-ready right now.`;
}

function buildWatchSentence(insight: DailyInsight, watchCount: number) {
  const strength = resolvePositivePerformanceStrength(insight);

  if ((insight.type === 'positive_spike' || insight.type === 'change_improved') && strength !== 'absolute') {
    return watchCount > 1
      ? `${watchCount} campaigns are ahead of the rest of the account right now, but the proof is still early. ${insight.entityName} is the best current performer right now.`
      : `${insight.entityName} is the best current performer in this account right now, but it still needs more proof.`;
  }

  if (insight.type === 'change_worsened' || insight.type === 'change_improved') {
    return watchCount > 1
      ? `${watchCount} campaigns need watching after recent movement. ${insight.entityName} is the clearest one to keep an eye on.`
      : `Keep watching ${insight.entityName} after the recent change.`;
  }

  return watchCount > 1
    ? `${watchCount} campaigns are worth watching.`
    : `${insight.entityName} is worth watching.`;
}

function buildLearningSentence(
  insight: DailyInsight,
  learningCount: number,
  interpretation?: ResolvedAccountInterpretation,
) {
  if (insight.signalBucket === 'low_volume' || insight.statusLabel === 'Low volume') {
    return learningCount > 1
      ? `${learningCount} campaigns are low volume right now, so wait for more activity before judging them.`
      : `${insight.entityName} is low volume right now, so wait for more activity before judging it.`;
  }

  if (insight.signalBucket === 'too_new' || insight.statusLabel === 'Too new') {
    const earlySignalSentence = buildEarlySignalLearningSentence(insight, learningCount);

    if (earlySignalSentence) {
      return earlySignalSentence;
    }

    return learningCount > 1
      ? `${learningCount} campaigns are still too new to judge firmly.`
      : `${insight.entityName} is still too new to judge firmly.`;
  }

  if (insight.signalBucket === 'limited_trend' || insight.statusLabel === 'Limited trend data' || insight.statusLabel === 'Limited recent signal') {
    const earlySignalSentence = buildEarlySignalLearningSentence(insight, learningCount);

    if (earlySignalSentence) {
      return earlySignalSentence;
    }

    return learningCount > 1
      ? `${learningCount} campaigns have enough activity, but recent trend data is still thin.`
      : `${insight.entityName} has enough activity, but recent trend data is still thin.`;
  }

  if (insight.signalBucket === 'sparse_outcomes' || insight.statusLabel === 'Sparse outcomes') {
    if (insight.context?.primaryGoal === 'traffic') {
      return learningCount > 1
        ? `${learningCount} campaigns have measurable traffic, but revenue is not attributed yet.`
        : `${insight.entityName} has measurable traffic, but revenue is not attributed yet.`;
    }

    if (insight.context?.primaryGoal === 'audience_growth') {
      return learningCount > 1
        ? `${learningCount} campaigns have measurable audience activity, but purchases are not connected yet.`
        : `${insight.entityName} has measurable audience activity, but purchases are not connected yet.`;
    }

    const sparseOutcomeLabel = interpretation?.usesCustomPrimaryResultLabels
      ? interpretation.primaryResultPlural
      : 'business outcomes';

    return learningCount > 1
      ? `${learningCount} campaigns are getting clicks, but ${sparseOutcomeLabel} are still sparse.`
      : `${insight.entityName} is getting clicks, but ${sparseOutcomeLabel} are still sparse.`;
  }

  if (insight.signalBucket === 'mixed_signal' || insight.statusLabel === 'Mixed signal') {
    return learningCount > 1
      ? `${learningCount} campaigns have meaningful volume, but the signal is still mixed.`
      : `${insight.entityName} has meaningful volume, but the signal is still mixed.`;
  }

  return learningCount > 1
    ? `${learningCount} campaigns are still learning, so avoid changing them too early.`
    : `${insight.entityName} is still learning, so avoid changing it too early.`;
}

export function formatPercent(value: number | null): string {
  return `${Math.abs(Math.round(value || 0))}%`;
}

export function buildInsightsBrief(
  insights: DailyInsight[],
  range: DateRange,
  interpretation?: ResolvedAccountInterpretation,
): string {
  const summary = buildInsightsSituationSummary(insights, interpretation);
  if (summary) {
    return summary;
  }

  return `No major issues were detected ${formatRangeLabel(range)}.`;
}

export function buildInsightsSituationSummary(
  insights: DailyInsight[],
  interpretation?: ResolvedAccountInterpretation,
): string | null {
  const activeInsights = insights.filter((insight) => !isInsightAlreadyStopped(insight));

  if (activeInsights.length === 0) {
    return null;
  }

  const distinctInsights = pickDistinctNarrativeInsights(sortForSummary(activeInsights));
  const fixNowInsights = distinctInsights.filter((insight) => resolvePriorityGroup(insight) === 'fix_now');
  const opportunityInsights = distinctInsights.filter((insight) => resolvePriorityGroup(insight) === 'opportunity');
  const watchInsights = distinctInsights.filter((insight) => resolvePriorityGroup(insight) === 'watch' && insight.type !== 'stable_performance');
  const learningInsights = distinctInsights.filter((insight) => resolvePriorityGroup(insight) === 'learning');
  const stableInsights = distinctInsights.filter((insight) => insight.type === 'stable_performance');
  const parts: string[] = [];

  if (fixNowInsights.length > 0) {
    parts.push(
      fixNowInsights.length === 1
        ? `${fixNowInsights[0].entityName} needs attention first.`
        : `${fixNowInsights.length} ${pluralizeCampaign(fixNowInsights.length)} need attention. ${fixNowInsights[0].entityName} is the clearest issue right now.`,
    );
  }

  if (opportunityInsights.length > 0) {
    parts.push(buildOpportunitySentence(opportunityInsights[0], opportunityInsights.length));
  }

  if (watchInsights.length > 0) {
    parts.push(buildWatchSentence(watchInsights[0], watchInsights.length));
  }

  if (learningInsights.length > 0) {
    parts.push(buildLearningSentence(learningInsights[0], learningInsights.length, interpretation));
  }

  if (parts.length > 0) {
    return parts.join(' ');
  }

  if (stableInsights.length > 0) {
    return stableInsights.length === 1
      ? `${stableInsights[0].entityName} held close to its recent baseline.`
      : 'Most active campaigns held close to their recent baseline.';
  }

  return formatSummaryWithExamples(`${insights.length} ${pluralizeCampaign(insights.length)} stand out.`, distinctInsights);
}
