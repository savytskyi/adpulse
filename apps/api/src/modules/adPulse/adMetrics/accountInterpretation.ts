import {
  classifyCampaignGoal,
  resolveObservedAccountInterpretation as resolveWithPolicy,
  type AccountInterpretationSummary,
  type CampaignGoalEvidence,
  type ResolvedAccountInterpretation,
} from '../accountInterpretationPolicy';

export * from '../accountInterpretationPolicy';

export function resolveObservedAccountInterpretation(
  input?: Parameters<typeof resolveWithPolicy>[0],
  observation?: Parameters<typeof resolveWithPolicy>[1],
): ResolvedAccountInterpretation {
  // Daily rows for a campaign repeat the same evidence. Cache only within this resolution.
  const goalByEvidence = new Map<string, ReturnType<typeof classifyCampaignGoal>>();
  return resolveWithPolicy(input, observation, (evidence: CampaignGoalEvidence) => {
    const key = JSON.stringify(Object.values(evidence));
    const knownGoal = goalByEvidence.get(key);
    if (knownGoal !== undefined) return knownGoal;
    const goal = classifyCampaignGoal(evidence);
    goalByEvidence.set(key, goal);
    return goal;
  });
}

export function toAccountInterpretationSummary(
  interpretation: ResolvedAccountInterpretation,
): AccountInterpretationSummary {
  return {
    funnelType: interpretation.funnelType,
    funnelTypeLabel: interpretation.funnelTypeLabel,
    primaryKpi: interpretation.primaryKpi,
    primaryKpiLabel: interpretation.primaryKpiLabel,
    narrative: interpretation.narrative,
    detail: interpretation.detail,
    delayedMonetization: interpretation.delayedMonetization,
    audienceBuildingMode: interpretation.audienceBuildingMode,
    engagementSignalsCountAsSuccess: interpretation.engagementSignalsCountAsSuccess,
    creativeFatigueSensitive: interpretation.creativeFatigueSensitive,
    ...(interpretation.observedGoalType ? { observedGoalType: interpretation.observedGoalType } : {}),
    ...(interpretation.attributionQuality ? { attributionQuality: interpretation.attributionQuality } : {}),
    ...(interpretation.primaryVisibleKpi ? { primaryVisibleKpi: interpretation.primaryVisibleKpi } : {}),
    ...(interpretation.classificationReasons?.length ? { classificationReasons: interpretation.classificationReasons } : {}),
  };
}

export function formatNoPrimaryResults(interpretation: ResolvedAccountInterpretation): string {
  return interpretation.usesCustomPrimaryResultLabels
    ? `no ${interpretation.primaryResultPlural}`
    : 'no attributed conversions';
}
