import { audienceEfficiencyAttributionCopy, type CampaignDecisionContextSummary } from './context';
import { buildEvidenceThresholdSentence } from './evidenceThresholdCopy';
import type { DailyInsight, InsightMetricName, InsightMetrics } from './types';

export interface FinancialImpactEstimate {
  estimatedWasteMinor: number | null;
  estimatedRecoverableMinor: number | null;
  estimatedUpsideMinor: number | null;
  confidence: 'low' | 'medium' | 'high';
  basis: 'cpa_deterioration' | 'roas_drop' | 'conversion_drop' | 'audience_inefficiency' | 'fatigue' | 'blended_signal' | 'directional_only';
  explanation: string;
  directionalOnly: boolean;
}

type FinancialImpactContext = CampaignDecisionContextSummary | null | undefined;

function metric(metrics: InsightMetrics | null | undefined, metricName: InsightMetricName) {
  return metrics?.[metricName] || null;
}

function toMinorUnits(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return null;
  }

  return Math.round(value * 100);
}

function confidenceLevel(input: { confidence?: number; evidenceStrength?: DailyInsight['evidenceStrength']; directionalOnly: boolean }): FinancialImpactEstimate['confidence'] {
  if (input.directionalOnly) return 'low';
  if (input.evidenceStrength === 'strong' || (input.confidence || 0) >= 0.8) return 'high';
  if (input.evidenceStrength === 'moderate' || (input.confidence || 0) >= 0.55) return 'medium';
  return 'low';
}

function isAudienceGoal(context: FinancialImpactContext) {
  return context?.primaryGoal === 'audience_growth' || context?.primaryGoal === 'engagement' || context?.primaryGoal === 'awareness';
}

function isTrafficGoal(context: FinancialImpactContext) {
  return context?.primaryGoal === 'traffic' || context?.funnelType === 'content';
}

function hasWeakRevenueAttribution(context: FinancialImpactContext) {
  return context?.attributionQuality === 'partial' || context?.attributionQuality === 'weak' || context?.attributionQuality === 'none';
}

function financialImpactFallbackExplanation(
  context: FinancialImpactContext,
  metrics: InsightMetrics | null | undefined,
  baselines: { evidenceStrength?: DailyInsight['evidenceStrength'] } | null | undefined,
) {
  if (context?.evidenceQuality === 'insufficient' || context?.evidenceQuality === 'weak' || baselines?.evidenceStrength === 'weak') {
    return `Not enough evidence to estimate financial impact responsibly. ${buildEvidenceThresholdSentence({
      context,
      metrics,
      purpose: 'financial_impact',
    })}`;
  }

  if (isTrafficGoal(context)) {
    return 'No direct revenue estimate yet. Current signal is traffic efficiency.';
  }

  if (isAudienceGoal(context)) {
    return 'Money impact will depend on whether this audience later converts.';
  }

  if (hasWeakRevenueAttribution(context)) {
    return audienceEfficiencyAttributionCopy;
  }

  return 'No CPA deterioration, ROAS drop, revenue drop, or conversion drop is available to estimate financial impact responsibly.';
}

function maxEstimate(...values: Array<number | null | undefined>) {
  const filtered = values.filter((value): value is number => typeof value === 'number' && value > 0);
  return filtered.length > 0 ? Math.max(...filtered) : null;
}

export function buildFinancialImpactEstimate(
  context: FinancialImpactContext,
  metrics: InsightMetrics | null | undefined,
  baselines?: {
    insightType?: DailyInsight['type'];
    confidence?: number;
    evidenceStrength?: DailyInsight['evidenceStrength'];
  } | null,
): FinancialImpactEstimate {
  const spend = metric(metrics, 'spend')?.current || 0;
  const conversions = metric(metrics, 'conversions')?.current || 0;
  const instagramFollows = metric(metrics, 'instagramFollows')?.current || 0;
  const instagramProfileVisits = metric(metrics, 'instagramProfileVisits')?.current || 0;
  const baselineConversions = metric(metrics, 'conversions')?.baseline || 0;
  const cpa = metric(metrics, 'cpa')?.current ?? null;
  const baselineCpa = metric(metrics, 'cpa')?.baseline ?? null;
  const roas = metric(metrics, 'roas')?.current ?? null;
  const baselineRoas = metric(metrics, 'roas')?.baseline ?? null;
  const revenue = metric(metrics, 'revenue')?.current ?? null;
  const baselineRevenue = metric(metrics, 'revenue')?.baseline ?? null;
  const costPerAudience = metric(metrics, 'costPerInstagramFollow')?.current ?? null;
  const baselineCostPerAudience = metric(metrics, 'costPerInstagramFollow')?.baseline ?? null;
  const costPerProfileVisit = metric(metrics, 'costPerInstagramProfileVisit')?.current ?? null;
  const baselineCostPerProfileVisit = metric(metrics, 'costPerInstagramProfileVisit')?.baseline ?? null;
  const directionalOnly = Boolean(
    context?.attributionQuality === 'weak'
    || context?.attributionQuality === 'none'
    || context?.evidenceQuality === 'insufficient'
    || context?.evidenceQuality === 'weak'
    || isAudienceGoal(context),
  );
  const confidence = confidenceLevel({
    confidence: baselines?.confidence,
    evidenceStrength: baselines?.evidenceStrength,
    directionalOnly,
  });

  if (isAudienceGoal(context)) {
    const currentAudienceCost = costPerAudience ?? costPerProfileVisit;
    const baselineAudienceCost = baselineCostPerAudience ?? baselineCostPerProfileVisit;
    const audienceResults = instagramFollows || instagramProfileVisits;
    const deterioratedAudienceCost = currentAudienceCost !== null
      && baselineAudienceCost !== null
      && baselineAudienceCost > 0
      && currentAudienceCost > baselineAudienceCost;

    return {
      estimatedWasteMinor: null,
      estimatedRecoverableMinor: deterioratedAudienceCost && currentAudienceCost !== null && baselineAudienceCost !== null && audienceResults > 0
        ? toMinorUnits(Math.min(spend * 0.25, (currentAudienceCost - baselineAudienceCost) * audienceResults))
        : null,
      estimatedUpsideMinor: null,
      confidence,
      basis: deterioratedAudienceCost ? 'audience_inefficiency' : 'directional_only',
      explanation: deterioratedAudienceCost
        ? `Audience acquisition efficiency deteriorated materially. ${financialImpactFallbackExplanation(context, metrics, baselines)}`
        : financialImpactFallbackExplanation(context, metrics, baselines),
      directionalOnly: true,
    };
  }

  const cpaWaste = cpa !== null && baselineCpa !== null && baselineCpa > 0 && cpa > baselineCpa && conversions > 0
    ? toMinorUnits(Math.min(spend * 0.5, (cpa - baselineCpa) * conversions))
    : null;
  const revenueGap = revenue !== null && baselineRevenue !== null && baselineRevenue > revenue
    ? toMinorUnits((baselineRevenue - revenue) * 0.5)
    : null;
  const zeroResultWaste = baselines?.insightType === 'wasted_spend' && conversions === 0 && !directionalOnly
    ? toMinorUnits(spend)
    : null;
  const fatigueWaste = baselines?.insightType === 'engagement_drop'
    ? toMinorUnits(spend * 0.2)
    : null;
  const scaleUpside = baselines?.insightType === 'scaling_opportunity' && (roas === null || roas >= 1.5)
    ? toMinorUnits(spend * 0.2)
    : null;
  const conversionDropRecoverable = baselineConversions > conversions && baselineCpa && baselineCpa > 0
    ? toMinorUnits(Math.min(spend * 0.4, (baselineConversions - conversions) * baselineCpa * 0.5))
    : null;
  const roasDrop = roas !== null && baselineRoas !== null && baselineRoas > roas && revenueGap !== null;
  const waste = maxEstimate(zeroResultWaste, cpaWaste);
  const recoverable = maxEstimate(revenueGap, conversionDropRecoverable, fatigueWaste);
  const basis: FinancialImpactEstimate['basis'] = directionalOnly
    ? 'directional_only'
    : zeroResultWaste !== null
      ? 'conversion_drop'
      : cpaWaste !== null
        ? 'cpa_deterioration'
        : roasDrop
          ? 'roas_drop'
          : fatigueWaste !== null
            ? 'fatigue'
            : scaleUpside !== null
              ? 'blended_signal'
              : 'directional_only';

  return {
    estimatedWasteMinor: directionalOnly ? null : waste,
    estimatedRecoverableMinor: directionalOnly ? null : recoverable,
    estimatedUpsideMinor: scaleUpside,
    confidence,
    basis,
    explanation: directionalOnly
      ? financialImpactFallbackExplanation(context, metrics, baselines)
      : waste !== null
        ? 'Estimated inefficient spend is conservative and based on spend that is not producing enough visible outcomes.'
        : recoverable !== null
          ? 'Potential recoverable impact is estimated from the recent deterioration versus baseline.'
          : scaleUpside !== null
            ? 'Potential upside assumes performance remains stable during a small budget test.'
            : financialImpactFallbackExplanation(context, metrics, baselines),
    directionalOnly,
  };
}
