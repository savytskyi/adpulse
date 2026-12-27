import {
  normalizeClassificationText,
  type ObservedAccountGoalRow,
} from '../../../api/src/modules/adPulse/accountInterpretationPolicy';

export * from '../../../api/src/modules/adPulse/accountInterpretationPolicy';

const highConfidenceObservedNamePatterns = [
  /\btof\b/,
  /\btop of funnel\b/,
  /\bprofile visits?\b/,
  /\binstagram\b/,
  /\big\b/,
  /\bfollowers?\b/,
  /\bfollows?\b/,
  /\baudience\b/,
  /\bcommunity\b/,
  /\btelegram\b/,
  /\btg\b/,
  /\bchannels?\b/,
  /\blink clicks?\b/,
  /\blanding page views?\b/,
];

export function hasObservedAccountGoalEvidence(rows: ObservedAccountGoalRow[], options: { allowNameSignals?: boolean } = {}) {
  const allowNameSignals = options.allowNameSignals ?? true;

  return rows.some((row) => Boolean(
    row.objective
    || row.optimizationGoal
    || row.instagramFollows !== null && row.instagramFollows !== undefined
    || row.instagramProfileVisits !== null && row.instagramProfileVisits !== undefined
    || (allowNameSignals && highConfidenceObservedNamePatterns.some((pattern) => pattern.test(normalizeClassificationText(row.campaignName)))),
  ));
}
