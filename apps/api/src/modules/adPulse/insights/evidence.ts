import { insightsConfig } from './config';
import { clamp } from './math';
import { adaptiveSpendThreshold, averageDailySpend } from './ruleUtils';
import type {
  DailyInsight,
  EvaluatedEntity,
  InsightActionability,
  InsightDecisionReadiness,
  InsightEvidenceStrength,
} from './types';

export interface EvidenceAssessment {
  strength: InsightEvidenceStrength;
  readiness: InsightDecisionReadiness;
  actionability: InsightActionability;
  isProvisional: boolean;
  spendThresholds: {
    directional: number;
    actionable: number;
  };
  clickThresholds: {
    directional: number;
    actionable: number;
  };
}

function downgradeReadiness(readiness: InsightDecisionReadiness): InsightDecisionReadiness {
  if (readiness === 'actionable') {
    return 'directional';
  }

  return 'too_early';
}

function upgradeReadiness(readiness: InsightDecisionReadiness): InsightDecisionReadiness {
  if (readiness === 'too_early') {
    return 'directional';
  }

  return 'actionable';
}

function readinessToStrength(readiness: InsightDecisionReadiness): InsightEvidenceStrength {
  if (readiness === 'actionable') {
    return 'strong';
  }

  if (readiness === 'directional') {
    return 'moderate';
  }

  return 'weak';
}

function readinessToActionability(readiness: InsightDecisionReadiness): InsightActionability {
  if (readiness === 'actionable') {
    return 'act';
  }

  if (readiness === 'directional') {
    return 'review';
  }

  return 'watch';
}

export function buildInsightReadinessMetadata(readiness: InsightDecisionReadiness): Pick<
DailyInsight,
'evidenceStrength' | 'decisionReadiness' | 'actionability' | 'isProvisional'
> {
  return {
    evidenceStrength: readinessToStrength(readiness),
    decisionReadiness: readiness,
    actionability: readinessToActionability(readiness),
    isProvisional: readiness === 'too_early',
  };
}

export function downgradeInsightReadiness(
  insight: DailyInsight,
  steps: number = 1,
): DailyInsight {
  let readiness = insight.decisionReadiness || 'directional';

  for (let index = 0; index < steps; index += 1) {
    readiness = downgradeReadiness(readiness);
  }

  return {
    ...insight,
    ...buildInsightReadinessMetadata(readiness),
  };
}

export function upgradeInsightReadiness(
  insight: DailyInsight,
  steps: number = 1,
): DailyInsight {
  let readiness = insight.decisionReadiness || 'directional';

  for (let index = 0; index < steps; index += 1) {
    readiness = upgradeReadiness(readiness);
  }

  return {
    ...insight,
    ...buildInsightReadinessMetadata(readiness),
  };
}

export function assessEvidence(entity: EvaluatedEntity): EvidenceAssessment {
  const spend = entity.windows.current.metrics.spend;
  const clicks = entity.windows.current.metrics.clicks;
  const conversions = entity.windows.current.metrics.conversions || 0;
  const currentDays = entity.windows.current.daysWithData;
  const baselineDays = entity.selectedBaseline?.window.daysWithData || 0;
  const baselineConversions = entity.selectedBaseline?.window.metrics.conversions || 0;
  const averageSpend = averageDailySpend(entity);
  const lowVolumeBias = averageSpend <= insightsConfig.evidence.lowBudgetAverageDailySpend
    || baselineConversions < insightsConfig.evidence.lowConversionBaselineConversions;
  const spendThresholdBase = Math.max(adaptiveSpendThreshold(entity), insightsConfig.evidence.minDirectionalSpendFloor);
  const entityMultiplier = entity.entityLevel === 'account' ? 1.15 : 1;
  const directionalSpend = Math.round(spendThresholdBase * entityMultiplier);
  const actionableSpend = Math.max(
    directionalSpend + insightsConfig.evidence.actionableSpendStep,
    Math.round(directionalSpend * insightsConfig.evidence.actionableSpendMultiplier),
  );
  const directionalClicks = Math.max(
    insightsConfig.guards.minClicks,
    insightsConfig.evidence.directionalClicks,
  );
  const actionableClicks = Math.max(directionalClicks + 10, insightsConfig.evidence.actionableClicks);

  let readiness: InsightDecisionReadiness = 'too_early';

  if (
    spend >= actionableSpend
    && clicks >= actionableClicks
    && currentDays >= insightsConfig.evidence.minActionableDataDays
    && baselineDays >= insightsConfig.guards.minBaselineDays
  ) {
    readiness = 'actionable';
  } else if (
    spend >= directionalSpend
    && clicks >= directionalClicks
    && currentDays >= insightsConfig.evidence.minDirectionalDataDays
  ) {
    readiness = 'directional';
  }

  if (conversions <= 1 && lowVolumeBias) {
    readiness = downgradeReadiness(readiness);
  }

  if (
    readiness === 'directional'
    && spend >= actionableSpend * 1.35
    && clicks >= actionableClicks * 1.35
    && currentDays >= insightsConfig.evidence.minActionableDataDays
  ) {
    readiness = 'actionable';
  }

  return {
    strength: readinessToStrength(readiness),
    readiness,
    actionability: readinessToActionability(readiness),
    isProvisional: readiness === 'too_early',
    spendThresholds: {
      directional: clamp(directionalSpend, directionalSpend, actionableSpend),
      actionable: actionableSpend,
    },
    clickThresholds: {
      directional: directionalClicks,
      actionable: actionableClicks,
    },
  };
}
