import { insightsConfig } from './config';
import type { CampaignDecisionContextSummary } from './context';
import type { InsightMetrics } from './types';

type EvidenceNeeded = {
  clicks?: number;
  conversions?: number;
  activeDays?: number;
};

type ThresholdPurpose = 'recommendation' | 'financial_impact';

function metricCurrent(metrics: InsightMetrics | null | undefined, metricName: keyof InsightMetrics) {
  return metrics?.[metricName]?.current ?? null;
}

function positiveGap(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

function thresholdGap(threshold: number, current: number | null | undefined) {
  if (typeof current !== 'number' || !Number.isFinite(current)) {
    return null;
  }

  return positiveGap(threshold - current);
}

function plural(value: number, singular: string, pluralLabel = `${singular}s`) {
  return `${value} ${value === 1 ? singular : pluralLabel}`;
}

function joinParts(parts: string[]) {
  if (parts.length <= 1) return parts[0] || '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function resultLabels(goal: CampaignDecisionContextSummary['primaryGoal'] | null | undefined) {
  if (goal === 'audience_growth' || goal === 'engagement') return { singular: 'profile visit or follow', plural: 'profile visits or follows' };
  if (goal === 'leads') return { singular: 'lead-quality result', plural: 'lead-quality results' };
  if (goal === 'profit' || goal === 'purchases') return { singular: 'purchase-quality result', plural: 'purchase-quality results' };
  if (goal === 'mixed') return { singular: 'business result', plural: 'business results' };
  return null;
}

function currentResultVolume(goal: CampaignDecisionContextSummary['primaryGoal'] | null | undefined, metrics: InsightMetrics | null | undefined) {
  if (goal === 'audience_growth' || goal === 'engagement') {
    const profileVisits = metricCurrent(metrics, 'instagramProfileVisits');
    const follows = metricCurrent(metrics, 'instagramFollows');
    if (profileVisits === null && follows === null) return null;
    return Math.max(profileVisits || 0, follows || 0);
  }

  return metricCurrent(metrics, 'conversions');
}

export function buildEvidenceThresholdSentence(input: {
  context: CampaignDecisionContextSummary | null | undefined;
  metrics: InsightMetrics | null | undefined;
  suggestedEvidenceNeeded?: EvidenceNeeded | null;
  purpose: ThresholdPurpose;
}) {
  const thresholds = insightsConfig.decisionContext.evidence;
  const resultNoun = resultLabels(input.context?.primaryGoal);
  const volumeTarget = resultNoun
    ? `either ${thresholds.minModerateClicks} clicks or ${thresholds.minModerateConversions} ${resultNoun.plural}`
    : `${thresholds.minModerateClicks} clicks`;
  const currentClicks = metricCurrent(input.metrics, 'clicks');
  const currentResults = currentResultVolume(input.context?.primaryGoal, input.metrics);
  const activeDayGap = positiveGap(input.suggestedEvidenceNeeded?.activeDays)
    ?? thresholdGap(thresholds.minActiveDaysModerate, input.context?.activeDaysInWindow);
  const clickGap = positiveGap(input.suggestedEvidenceNeeded?.clicks)
    ?? thresholdGap(thresholds.minModerateClicks, currentClicks);
  const resultGap = resultNoun
    ? positiveGap(input.suggestedEvidenceNeeded?.conversions) ?? thresholdGap(thresholds.minModerateConversions, currentResults)
    : null;
  const volumeGap = resultNoun
    ? clickGap && resultGap
      ? `either ${plural(clickGap, 'more click')} or ${plural(resultGap, `more ${resultNoun.singular}`, `more ${resultNoun.plural}`)}`
      : null
    : clickGap
      ? plural(clickGap, 'more click')
      : null;
  const gapParts = [
    activeDayGap ? plural(activeDayGap, 'more active day') : null,
    volumeGap,
  ].filter((part): part is string => Boolean(part));
  const targetSentence = `This range needs at least ${thresholds.minActiveDaysModerate} active days and ${volumeTarget}`;
  const purposeClause = input.purpose === 'financial_impact'
    ? 'before estimating financial impact'
    : 'before this recommendation should be treated as firm';
  const gapSentence = gapParts.length > 0 ? ` Current gap: ${joinParts(gapParts)}.` : '';

  return `${targetSentence} ${purposeClause}.${gapSentence}`;
}
