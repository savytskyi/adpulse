import type { ResolvedAccountInterpretation } from '../adMetrics/accountInterpretation';

export type BusinessOutcomeCertainty = 'high' | 'medium' | 'low';

export const measuredScaleCandidateStatusLabel = 'Measured scale candidate';

function certaintyRank(certainty: BusinessOutcomeCertainty) {
  switch (certainty) {
    case 'high':
      return 3;
    case 'medium':
      return 2;
    default:
      return 1;
  }
}

function minCertainty(
  left: BusinessOutcomeCertainty,
  right: BusinessOutcomeCertainty,
): BusinessOutcomeCertainty {
  return certaintyRank(left) <= certaintyRank(right) ? left : right;
}

function resolvePrimaryKpiCertainty(
  interpretation: ResolvedAccountInterpretation,
): BusinessOutcomeCertainty {
  switch (interpretation.primaryKpi) {
    case 'purchase':
      return interpretation.delayedMonetization ? 'medium' : 'high';
    case 'lead':
    case 'signup':
      return interpretation.delayedMonetization ? 'medium' : 'high';
    case 'messagingConversation':
      return 'medium';
    case 'costPerFollower':
    case 'engagement':
    case 'audienceGrowth':
      return 'low';
    default:
      return interpretation.delayedMonetization ? 'medium' : 'high';
  }
}

export function resolveBusinessOutcomeCertainty(
  interpretation: ResolvedAccountInterpretation,
): BusinessOutcomeCertainty {
  const funnelCertainty = interpretation.audienceBuildingMode
    ? 'low'
    : interpretation.delayedMonetization
      ? 'medium'
      : 'high';

  return minCertainty(resolvePrimaryKpiCertainty(interpretation), funnelCertainty);
}

export function resolveScaleOpportunityStatusLabel(
  interpretation: ResolvedAccountInterpretation,
) {
  return resolveBusinessOutcomeCertainty(interpretation) === 'high'
    ? 'Scale-ready'
    : measuredScaleCandidateStatusLabel;
}

export function isMeasuredScaleCandidateLabel(label: string | null | undefined) {
  return label === measuredScaleCandidateStatusLabel;
}
