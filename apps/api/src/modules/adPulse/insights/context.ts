import { resolveAccountInterpretation, type ResolvedAccountInterpretation } from '../adMetrics/accountInterpretation';
import { normalizeReportCampaignStatus } from '../reportContract/reportRequestFilters';
import type { ConversionQualityTier, ConversionStrength, DateRange } from '../types';
import { insightsConfig } from './config';
import { dayCount, dayDifference } from './math';
import type { EvaluatedEntity, InsightDeliveryStatus } from './types';

export type PrimaryGoal =
  | 'profit'
  | 'purchases'
  | 'leads'
  | 'audience_growth'
  | 'engagement'
  | 'traffic'
  | 'awareness'
  | 'mixed';

export type FunnelType =
  | 'direct_response'
  | 'ecommerce'
  | 'leadgen'
  | 'creator'
  | 'community'
  | 'content'
  | 'messy'
  | 'unknown';

export type AttributionQuality = 'strong' | 'partial' | 'weak' | 'none';
export type OptimizationStyle = 'maximize_profit' | 'efficient_growth' | 'maximize_scale' | 'audience_building' | 'learning' | 'unknown';
export type SpendTier = 'micro' | 'small' | 'medium' | 'large' | 'enterprise';
export type LifecycleStage = 'new' | 'learning' | 'testing' | 'stabilizing' | 'stable' | 'scaling' | 'fatiguing' | 'declining' | 'unknown';
export type EvidenceQuality = 'insufficient' | 'weak' | 'moderate' | 'strong';
export type RecommendationStrength = 'wait' | 'monitor' | 'soft_action' | 'action' | 'urgent_action';

export interface CampaignDecisionContext {
  entityId: string;
  entityLevel: 'account_total' | 'account' | 'campaign' | 'adset';
  platform: string | null;
  primaryGoal: PrimaryGoal;
  funnelType: FunnelType;
  attributionQuality: AttributionQuality;
  optimizationStyle: OptimizationStyle;
  lifecycleStage: LifecycleStage;
  spendTier: SpendTier;
  evidenceQuality: EvidenceQuality;
  recommendationStrengthCap: RecommendationStrength;
  deliveryStatus: InsightDeliveryStatus;
  rawStatus: string | null;
  daysSinceStart: number | null;
  daysInWindow: number;
  activeDaysInWindow: number;
  dailyBudgetMinor: number | null;
  lifetimeBudgetMinor: number | null;
  averageDailySpendMinor: number;
  totalSpendMinor: number;
  objective: string | null;
  optimizationGoal: string | null;
  bidStrategy: string | null;
  hasPurchaseSignal: boolean;
  hasRevenueSignal: boolean;
  hasLeadSignal: boolean;
  hasAudienceSignal: boolean;
  hasProfileVisitSignal: boolean;
  hasEngagementSignal: boolean;
  conversionQualityTier: ConversionQualityTier;
  conversionStrength: ConversionStrength;
  conversionQualityReason: string;
  conversions: number;
  revenueMinor: number;
  clicks: number;
  impressions: number;
  audienceNew: number;
  profileVisits: number;
  audienceLost: number;
  payments: number;
  reasons: string[];
}

export interface CampaignDecisionContextSummary {
  primaryGoal: PrimaryGoal;
  funnelType: FunnelType;
  attributionQuality: AttributionQuality;
  lifecycleStage: LifecycleStage;
  spendTier: SpendTier;
  evidenceQuality: EvidenceQuality;
  recommendationStrengthCap: RecommendationStrength;
  objective?: string | null;
  optimizationGoal?: string | null;
  daysSinceStart?: number | null;
  activeDaysInWindow?: number;
  conversionQualityTier?: ConversionQualityTier;
  conversionStrength?: ConversionStrength;
  deliveryStatus?: InsightDeliveryStatus;
}

const roasDeemphasizedGoalOrFunnelValues = new Set(['audience_growth', 'traffic', 'community', 'creator', 'messy']);
const limitedAttributionValues = new Set<AttributionQuality>(['partial', 'weak', 'none']);
const conversionStrengthByTier: Record<ConversionQualityTier, ConversionStrength> = {
  purchase: 'hard',
  paid_subscription: 'hard',
  trial: 'medium',
  lead: 'medium',
  signup: 'medium',
  audience_join: 'soft',
  profile_visit: 'soft',
  engagement: 'diagnostic',
  traffic_click: 'diagnostic',
  unknown: 'diagnostic',
};

export function shouldDeemphasizeRoasForContext(
  context: Pick<CampaignDecisionContextSummary, 'primaryGoal' | 'funnelType' | 'attributionQuality'> | null | undefined,
): boolean {
  if (!context || !limitedAttributionValues.has(context.attributionQuality)) {
    return false;
  }

  return roasDeemphasizedGoalOrFunnelValues.has(context.primaryGoal)
    || roasDeemphasizedGoalOrFunnelValues.has(context.funnelType);
}

export const audienceEfficiencyAttributionCopy = 'Revenue impact is not reliable yet, so this is evaluated on audience efficiency.';

const objectiveKeywordMap: Array<{ goal: PrimaryGoal; keywords: string[] }> = [
  { goal: 'audience_growth', keywords: ['instagram', 'інста', 'profile', 'profile_visit', 'followers', 'follow', 'audience', 'community', 'telegram', 'tg', 'channel'] },
  { goal: 'traffic', keywords: ['traffic', 'трафік', 'click', 'link_click', 'landing_page_view', 'tof'] },
  { goal: 'leads', keywords: ['lead', 'form', 'signup', 'sign_up', 'registration', 'complete_registration'] },
  { goal: 'profit', keywords: ['roas', 'value', 'profit'] },
  { goal: 'purchases', keywords: ['purchase', 'sales', 'checkout', 'conversion', 'conversions', 'revenue', 'catalog'] },
  { goal: 'awareness', keywords: ['reach', 'awareness', 'impression', 'impressions', 'brand', 'video views', 'video_view'] },
  { goal: 'engagement', keywords: ['engagement', 'message', 'conversation', 'like', 'comment'] },
];

export interface NormalizedCampaignMetadata {
  platform?: string | null;
  campaignId?: string | null;
  adsetId?: string | null;
  campaignName?: string | null;
  objective?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  status?: string | null;
  raw?: Record<string, unknown> | null;
}

export interface BuildCampaignDecisionContextInput {
  entity: EvaluatedEntity;
  currentRange: DateRange;
  interpretation?: ResolvedAccountInterpretation | null;
  metadata?: NormalizedCampaignMetadata | null;
  explicitPrimaryGoal?: PrimaryGoal | null;
  explicitFunnelType?: FunnelType | null;
  explicitOptimizationStyle?: OptimizationStyle | null;
}

function uniqueReasons(reasons: Array<string | null | undefined>) {
  return Array.from(new Set(reasons.filter((reason): reason is string => Boolean(reason))));
}

function normalizeToken(value: string | null | undefined) {
  return String(value || '').trim().toLowerCase();
}

function matchesAny(value: string, tokens: string[]) {
  return tokens.some((token) => value.includes(token));
}

function toMinorUnits(value: number | null | undefined) {
  return Math.round(Math.max(0, value || 0) * 100);
}

function countActiveDays(entity: EvaluatedEntity, range: DateRange) {
  return Array.from(entity.daily.entries()).filter(([date, totals]) => (
    date >= range.start
    && date <= range.end
    && (totals.spend > 0 || totals.impressions > 0 || totals.clicks > 0)
  )).length;
}

function firstActiveDate(entity: EvaluatedEntity) {
  return Array.from(entity.daily.entries())
    .filter(([, totals]) => totals.spend > 0 || totals.impressions > 0 || totals.clicks > 0)
    .map(([date]) => date)
    .sort()[0] || null;
}

function safeMetric(entity: EvaluatedEntity, metric: keyof EvaluatedEntity['windows']['current']['metrics']) {
  return entity.windows.current.metrics[metric] || 0;
}

export function inferPrimaryGoal(input: {
  explicitPrimaryGoal?: PrimaryGoal | null;
  interpretation?: ResolvedAccountInterpretation | null;
  objective?: string | null;
  optimizationGoal?: string | null;
  campaignName?: string | null;
  hasPurchaseSignal?: boolean;
  hasRevenueSignal?: boolean;
  hasAudienceSignal?: boolean;
}): PrimaryGoal {
  if (input.explicitPrimaryGoal) {
    return input.explicitPrimaryGoal;
  }

  const combinedGoal = `${normalizeToken(input.objective)} ${normalizeToken(input.optimizationGoal)}`;
  if (combinedGoal.trim()) {
    const match = objectiveKeywordMap.find((candidate) => matchesAny(combinedGoal, candidate.keywords));
    if (match) return match.goal;
  }

  const campaignName = normalizeToken(input.campaignName);
  if (campaignName) {
    const match = objectiveKeywordMap.find((candidate) => matchesAny(campaignName, candidate.keywords));
    if (match) return match.goal;
  }

  const interpretation = input.interpretation || resolveAccountInterpretation();
  if (interpretation.primaryKpi === 'purchase') return input.hasRevenueSignal ? 'profit' : 'purchases';
  if (interpretation.primaryKpi === 'lead' || interpretation.primaryKpi === 'signup') return 'leads';
  if (interpretation.primaryKpi === 'costPerFollower' || interpretation.primaryKpi === 'audienceGrowth' || interpretation.audienceBuildingMode) return 'audience_growth';
  if (interpretation.primaryKpi === 'engagement' || interpretation.primaryKpi === 'messagingConversation') return 'engagement';

  if ((input.hasRevenueSignal || input.hasPurchaseSignal) && input.hasAudienceSignal) return 'mixed';
  if (input.hasRevenueSignal || input.hasPurchaseSignal) return 'purchases';
  if (input.hasAudienceSignal) return 'audience_growth';
  return 'mixed';
}

export function inferFunnelType(input: {
  explicitFunnelType?: FunnelType | null;
  interpretation?: ResolvedAccountInterpretation | null;
  primaryGoal: PrimaryGoal;
  hasPurchaseSignal: boolean;
  hasRevenueSignal: boolean;
  hasLeadSignal: boolean;
  hasAudienceSignal: boolean;
}): FunnelType {
  if (input.explicitFunnelType) {
    return input.explicitFunnelType;
  }

  const interpretation = input.interpretation || resolveAccountInterpretation();
  if (input.hasPurchaseSignal && input.hasRevenueSignal) {
    return input.primaryGoal === 'profit' ? 'ecommerce' : 'direct_response';
  }
  if (input.hasLeadSignal || interpretation.funnelType === 'leadGenDelayedConversion') return 'leadgen';
  if (interpretation.funnelType === 'audienceGrowth' || input.primaryGoal === 'audience_growth') return 'creator';
  if (input.hasAudienceSignal && (input.hasRevenueSignal || input.hasPurchaseSignal)) return 'messy';
  if (input.primaryGoal === 'engagement' || input.primaryGoal === 'awareness') return 'content';
  return interpretation.funnelType === 'directResponse' ? 'direct_response' : 'unknown';
}

export function inferAttributionQuality(input: {
  primaryGoal: PrimaryGoal;
  hasPurchaseSignal: boolean;
  hasRevenueSignal: boolean;
  hasAudienceSignal: boolean;
  conversions: number;
  activeDaysInWindow: number;
}): AttributionQuality {
  const strongConversionVolume = input.conversions >= insightsConfig.decisionContext.evidence.minStrongConversions;
  const moderateConversionVolume = input.conversions >= insightsConfig.decisionContext.evidence.minModerateConversions;

  if ((input.hasRevenueSignal || input.hasPurchaseSignal) && strongConversionVolume && input.activeDaysInWindow >= insightsConfig.decisionContext.evidence.minActiveDaysStrong) {
    return 'strong';
  }

  if ((input.hasRevenueSignal || input.hasPurchaseSignal) && moderateConversionVolume) {
    return 'partial';
  }

  if (input.hasRevenueSignal || input.hasPurchaseSignal) {
    return 'partial';
  }

  if (input.hasAudienceSignal || input.primaryGoal === 'audience_growth' || input.primaryGoal === 'engagement') {
    return 'weak';
  }

  return 'none';
}

export function inferOptimizationStyle(input: {
  explicitOptimizationStyle?: OptimizationStyle | null;
  primaryGoal: PrimaryGoal;
  objective?: string | null;
  optimizationGoal?: string | null;
  attributionQuality: AttributionQuality;
}): OptimizationStyle {
  if (input.explicitOptimizationStyle) {
    return input.explicitOptimizationStyle;
  }

  const combinedGoal = `${normalizeToken(input.objective)} ${normalizeToken(input.optimizationGoal)}`;
  if (matchesAny(combinedGoal, ['value', 'roas', 'profit'])) return 'maximize_profit';
  if (input.primaryGoal === 'profit') return 'maximize_profit';
  if (input.primaryGoal === 'audience_growth' || input.primaryGoal === 'engagement') return 'audience_building';
  if (input.primaryGoal === 'traffic' || input.primaryGoal === 'awareness') return 'maximize_scale';
  if (input.attributionQuality === 'none' || input.attributionQuality === 'weak') return 'learning';
  return 'efficient_growth';
}

export function classifySpendTier(averageDailySpendMinor: number): SpendTier {
  const thresholds = insightsConfig.decisionContext.spendTierDailyMinor;
  if (averageDailySpendMinor < thresholds.microMax) return 'micro';
  if (averageDailySpendMinor < thresholds.smallMax) return 'small';
  if (averageDailySpendMinor < thresholds.mediumMax) return 'medium';
  if (averageDailySpendMinor < thresholds.largeMax) return 'large';
  return 'enterprise';
}

export function classifyEvidenceQuality(input: {
  daysSinceStart: number | null;
  activeDaysInWindow: number;
  clicks: number;
  conversions: number;
  attributionQuality: AttributionQuality;
  spendTier: SpendTier;
}): EvidenceQuality {
  const thresholds = insightsConfig.decisionContext.evidence;
  const runtimeDays = input.daysSinceStart ?? input.activeDaysInWindow;

  if (runtimeDays <= 1 && input.clicks < thresholds.minModerateClicks && input.conversions < thresholds.minModerateConversions) {
    return 'insufficient';
  }

  const hasModerateVolume = input.clicks >= thresholds.minModerateClicks || input.conversions >= thresholds.minModerateConversions;
  const hasStrongVolume = input.clicks >= thresholds.minStrongClicks && input.conversions >= thresholds.minStrongConversions;
  const hasEnoughRuntimeForSingleWindowRead = runtimeDays > insightsConfig.decisionContext.lifecycle.learningDaysMax;
  let quality: EvidenceQuality = 'weak';

  if (hasStrongVolume && (input.activeDaysInWindow >= thresholds.minActiveDaysStrong || runtimeDays >= thresholds.minActiveDaysStrong)) {
    quality = 'strong';
  } else if (hasModerateVolume && (input.activeDaysInWindow >= thresholds.minActiveDaysModerate || hasEnoughRuntimeForSingleWindowRead)) {
    quality = 'moderate';
  }

  if (input.attributionQuality === 'strong' && quality === 'moderate') return 'strong';
  if (input.attributionQuality === 'none' && quality === 'strong') return 'moderate';
  if (input.attributionQuality === 'weak' && quality === 'strong') return 'moderate';
  if (input.spendTier === 'micro' && quality === 'strong' && input.conversions < thresholds.minStrongConversions * 2) return 'moderate';
  return quality;
}

export function classifyLifecycleStage(input: {
  daysSinceStart: number | null;
  evidenceQuality: EvidenceQuality;
  spendDelta: number | null;
  ctrDelta: number | null;
  cpcDelta: number | null;
  cpmDelta: number | null;
  cpaDelta: number | null;
  roasDelta: number | null;
}): LifecycleStage {
  const lifecycle = insightsConfig.decisionContext.lifecycle;
  if (input.daysSinceStart !== null && input.daysSinceStart <= lifecycle.newDaysMax) return 'new';
  if (input.daysSinceStart !== null && input.daysSinceStart <= lifecycle.learningDaysMax) return 'learning';

  const ctrDown = input.ctrDelta !== null && input.ctrDelta <= -insightsConfig.thresholds.engagementDrop.ctrDropPct;
  const costsUp = (input.cpcDelta !== null && input.cpcDelta >= insightsConfig.thresholds.costIncrease.cpcRisePct)
    || (input.cpmDelta !== null && input.cpmDelta >= insightsConfig.thresholds.costIncrease.cpmRisePct)
    || (input.cpaDelta !== null && input.cpaDelta >= insightsConfig.thresholds.performanceDrop.cpaRisePct);
  const efficiencyDown = (input.roasDelta !== null && input.roasDelta <= -insightsConfig.thresholds.performanceDrop.roasDropPct)
    || (input.cpaDelta !== null && input.cpaDelta >= insightsConfig.thresholds.performanceDrop.cpaRisePct);

  if (ctrDown && costsUp) return 'fatiguing';
  if (efficiencyDown) return 'declining';
  if (input.spendDelta !== null && input.spendDelta >= insightsConfig.thresholds.scalingOpportunity.maxSpendIncreasePct && !efficiencyDown) return 'scaling';
  if (input.evidenceQuality === 'strong' && (input.daysSinceStart || 0) >= lifecycle.stableDaysMin) return 'stable';
  if (input.evidenceQuality === 'moderate') return 'stabilizing';
  return 'testing';
}

function buildConversionQualityResult(tier: ConversionQualityTier, reason: string) {
  return {
    conversionQualityTier: tier,
    conversionStrength: conversionStrengthByTier[tier],
    conversionQualityReason: reason,
  };
}

function inferConversionQuality(input: {
  primaryGoal: PrimaryGoal;
  objective?: string | null;
  optimizationGoal?: string | null;
  campaignName?: string | null;
  conversions: number;
  profileVisits: number;
  audienceNew: number;
  hasRevenueSignal: boolean;
  hasLeadSignal: boolean;
  hasEngagementSignal: boolean;
}) {
  const combinedGoal = `${normalizeToken(input.objective)} ${normalizeToken(input.optimizationGoal)} ${normalizeToken(input.campaignName)}`;

  if (matchesAny(combinedGoal, ['trial', 'start_trial'])) {
    return buildConversionQualityResult('trial', 'Visible results are trials, which are medium conversions');
  }

  if (input.primaryGoal === 'leads' || input.hasLeadSignal || matchesAny(combinedGoal, ['lead', 'signup', 'sign_up', 'registration', 'form'])) {
    return buildConversionQualityResult(matchesAny(combinedGoal, ['signup', 'sign_up', 'registration']) ? 'signup' : 'lead', 'Visible results are lead or signup outcomes, which are medium conversions');
  }

  if (input.conversions > 0 && input.hasRevenueSignal && matchesAny(combinedGoal, ['subscription', 'subscribe'])) {
    return buildConversionQualityResult('paid_subscription', 'Conversions have subscription or revenue signal, so they count as hard conversions');
  }

  if (input.conversions > 0 && input.hasRevenueSignal) {
    return buildConversionQualityResult('purchase', 'Conversions have revenue signal, so they count as hard conversions');
  }

  if (input.profileVisits > 0 || matchesAny(combinedGoal, ['profile_visit', 'profile visits', 'profile visit'])) {
    return buildConversionQualityResult('profile_visit', 'Visible results are profile visits, which are soft conversions');
  }

  if (input.audienceNew > 0 || input.primaryGoal === 'audience_growth' || matchesAny(combinedGoal, ['followers', 'follow', 'audience', 'community', 'telegram', 'channel'])) {
    return buildConversionQualityResult('audience_join', 'Visible results are audience joins or follows, which are soft conversions');
  }

  if (input.primaryGoal === 'traffic' || matchesAny(combinedGoal, ['traffic', 'click', 'landing_page_view'])) {
    return buildConversionQualityResult('traffic_click', 'Visible results are traffic actions, which are diagnostic conversions');
  }

  if (input.primaryGoal === 'engagement' || input.primaryGoal === 'awareness' || input.hasEngagementSignal) {
    return buildConversionQualityResult('engagement', 'Visible results are engagement actions, which are diagnostic conversions');
  }

  if (input.conversions > 0) {
    return buildConversionQualityResult('unknown', 'Conversion event quality is unknown, so it is not treated as purchase-quality');
  }

  return buildConversionQualityResult('unknown', 'No conversion event quality is available yet');
}

export function capRecommendationStrength(context: Pick<CampaignDecisionContext, 'primaryGoal' | 'attributionQuality' | 'lifecycleStage' | 'spendTier' | 'evidenceQuality'> & { conversionStrength?: ConversionStrength; conversions?: number }): RecommendationStrength {
  if (context.evidenceQuality === 'insufficient' || context.lifecycleStage === 'new') return 'monitor';
  if (context.evidenceQuality === 'weak' || context.lifecycleStage === 'learning') return 'monitor';
  if ((context.conversions || 0) > 0 && context.conversionStrength === 'diagnostic') return 'monitor';
  if ((context.conversions || 0) > 0 && context.conversionStrength === 'soft') return 'soft_action';
  if (context.spendTier === 'micro' && context.evidenceQuality !== 'strong') return 'soft_action';
  if ((context.primaryGoal === 'audience_growth' || context.primaryGoal === 'awareness' || context.primaryGoal === 'engagement') && context.attributionQuality === 'weak') return 'soft_action';
  if (context.evidenceQuality === 'strong' && context.attributionQuality === 'strong') return 'urgent_action';
  if (context.evidenceQuality === 'strong') return 'action';
  return 'soft_action';
}

export function buildCampaignDecisionContext(input: BuildCampaignDecisionContextInput): CampaignDecisionContext {
  const interpretation = input.interpretation || resolveAccountInterpretation();
  const metrics = input.entity.windows.current.metrics;
  const conversions = Math.max(0, metrics.conversions || 0);
  const audienceNew = Math.max(0, metrics.instagramFollows || 0);
  const profileVisits = Math.max(0, metrics.instagramProfileVisits || 0);
  const revenueMinor = toMinorUnits(metrics.revenue);
  const baselineMetrics = input.entity.selectedBaseline?.window.metrics || null;
  const hasPurchaseSignal = conversions > 0;
  const hasRevenueSignal = revenueMinor > 0 || (metrics.roas !== null && metrics.roas > 0);
  const hasHistoricalPurchaseSignal = hasPurchaseSignal || (baselineMetrics?.conversions || 0) > 0;
  const hasHistoricalRevenueSignal = hasRevenueSignal
    || (baselineMetrics?.revenue || 0) > 0
    || (baselineMetrics?.roas !== null && baselineMetrics?.roas !== undefined && baselineMetrics.roas > 0);
  const metadataObjective = input.metadata?.objective || null;
  const metadataOptimizationGoal = input.metadata?.optimizationGoal || null;
  const metadataName = input.metadata?.campaignName || input.entity.entityName;
  const inferredMetadataGoal = inferPrimaryGoal({
    objective: metadataObjective,
    optimizationGoal: metadataOptimizationGoal,
    campaignName: metadataName,
  });
  const hasAudienceSignal = audienceNew > 0
    || profileVisits > 0
    || inferredMetadataGoal === 'audience_growth'
    || interpretation.audienceBuildingMode
    || interpretation.engagementSignalsCountAsSuccess;
  const hasLeadSignal = interpretation.primaryKpi === 'lead' || interpretation.primaryKpi === 'signup';
  const hasEngagementSignal = interpretation.primaryKpi === 'engagement' || interpretation.primaryKpi === 'messagingConversation';
  const activeDaysInWindow = countActiveDays(input.entity, input.currentRange) || input.entity.windows.current.daysWithData;
  const daysInWindow = dayCount(input.currentRange);
  const firstActive = input.metadata?.startDate || firstActiveDate(input.entity);
  const daysSinceStart = firstActive ? Math.max(1, dayDifference(firstActive, input.currentRange.end) + 1) : null;
  const totalSpendMinor = toMinorUnits(metrics.spend);
  const averageDailySpendMinor = Math.round(totalSpendMinor / Math.max(activeDaysInWindow || daysInWindow, 1));
  const objective = metadataObjective;
  const optimizationGoal = metadataOptimizationGoal;
  const rawStatus = input.metadata?.status || input.entity.status || null;
  const deliveryStatus = normalizeReportCampaignStatus(rawStatus || '') as InsightDeliveryStatus;
  const primaryGoal = inferPrimaryGoal({
    explicitPrimaryGoal: input.explicitPrimaryGoal,
    interpretation,
    objective,
    optimizationGoal,
    campaignName: metadataName,
    hasPurchaseSignal: hasHistoricalPurchaseSignal,
    hasRevenueSignal: hasHistoricalRevenueSignal,
    hasAudienceSignal,
  });
  const primaryOutcomeCount = primaryGoal === 'audience_growth' || primaryGoal === 'engagement'
    ? Math.max(audienceNew, profileVisits)
    : conversions;
  const conversionQuality = inferConversionQuality({
    primaryGoal,
    objective,
    optimizationGoal,
    campaignName: metadataName,
    conversions,
    profileVisits,
    audienceNew,
    hasRevenueSignal,
    hasLeadSignal,
    hasEngagementSignal,
  });
  const funnelType = inferFunnelType({
    explicitFunnelType: input.explicitFunnelType,
    interpretation,
    primaryGoal,
    hasPurchaseSignal: hasHistoricalPurchaseSignal,
    hasRevenueSignal: hasHistoricalRevenueSignal,
    hasLeadSignal,
    hasAudienceSignal,
  });
  const attributionQuality = inferAttributionQuality({
    primaryGoal,
    hasPurchaseSignal: hasHistoricalPurchaseSignal,
    hasRevenueSignal: hasHistoricalRevenueSignal,
    hasAudienceSignal,
    conversions: primaryOutcomeCount,
    activeDaysInWindow,
  });
  const optimizationStyle = inferOptimizationStyle({
    explicitOptimizationStyle: input.explicitOptimizationStyle,
    primaryGoal,
    objective,
    optimizationGoal,
    attributionQuality,
  });
  const dailyBudgetMinor = input.metadata?.dailyBudgetMinor ?? null;
  const spendTier = classifySpendTier(Math.max(averageDailySpendMinor, dailyBudgetMinor || 0));
  const evidenceQuality = classifyEvidenceQuality({
    daysSinceStart,
    activeDaysInWindow,
    clicks: metrics.clicks,
    conversions: primaryOutcomeCount,
    attributionQuality,
    spendTier,
  });
  const lifecycleStage = classifyLifecycleStage({
    daysSinceStart,
    evidenceQuality,
    spendDelta: input.entity.metrics.spend.deltaPercentage,
    ctrDelta: input.entity.metrics.ctr.deltaPercentage,
    cpcDelta: input.entity.metrics.cpc.deltaPercentage,
    cpmDelta: input.entity.metrics.cpm.deltaPercentage,
    cpaDelta: input.entity.metrics.cpa.deltaPercentage,
    roasDelta: input.entity.metrics.roas.deltaPercentage,
  });
  const contextBase = {
    primaryGoal,
    attributionQuality,
    lifecycleStage,
    spendTier,
    evidenceQuality,
    conversionStrength: conversionQuality.conversionStrength,
    conversions,
  } as Pick<CampaignDecisionContext, 'primaryGoal' | 'attributionQuality' | 'lifecycleStage' | 'spendTier' | 'evidenceQuality'> & { conversionStrength: ConversionStrength; conversions: number };
  const recommendationStrengthCap = capRecommendationStrength(contextBase);

  return {
    entityId: input.entity.entityId,
    entityLevel: input.entity.seriesLevel,
    platform: input.entity.platform,
    primaryGoal,
    funnelType,
    attributionQuality,
    optimizationStyle,
    lifecycleStage,
    spendTier,
    evidenceQuality,
    recommendationStrengthCap,
    deliveryStatus,
    rawStatus,
    daysSinceStart,
    daysInWindow,
    activeDaysInWindow,
    dailyBudgetMinor,
    lifetimeBudgetMinor: input.metadata?.lifetimeBudgetMinor ?? null,
    averageDailySpendMinor,
    totalSpendMinor,
    objective,
    optimizationGoal,
    bidStrategy: input.metadata?.bidStrategy || null,
    hasPurchaseSignal,
    hasRevenueSignal,
    hasLeadSignal,
    hasAudienceSignal,
    hasProfileVisitSignal: profileVisits > 0,
    hasEngagementSignal,
    conversionQualityTier: conversionQuality.conversionQualityTier,
    conversionStrength: conversionQuality.conversionStrength,
    conversionQualityReason: conversionQuality.conversionQualityReason,
    conversions,
    revenueMinor,
    clicks: safeMetric(input.entity, 'clicks'),
    impressions: safeMetric(input.entity, 'impressions'),
    audienceNew,
    profileVisits,
    audienceLost: 0,
    payments: revenueMinor > 0 ? conversions : 0,
    reasons: uniqueReasons([
      input.explicitPrimaryGoal ? 'Configured goal was used' : null,
      objective || optimizationGoal ? 'Platform objective informed the goal' : null,
      attributionQuality === 'weak' ? 'Revenue attribution is limited' : null,
      conversionQuality.conversionStrength !== 'hard' && conversions > 0 ? conversionQuality.conversionQualityReason : null,
      evidenceQuality === 'insufficient' || evidenceQuality === 'weak' ? 'Evidence is still early' : null,
      lifecycleStage === 'new' ? 'Campaign is newly active' : null,
      spendTier === 'micro' ? 'Micro-budget campaign' : null,
      deliveryStatus === 'paused' ? 'Campaign is already paused' : null,
      deliveryStatus === 'removed' ? 'Campaign is already removed' : null,
    ]),
  };
}

export function summarizeCampaignDecisionContext(context: CampaignDecisionContext): CampaignDecisionContextSummary {
  return {
    primaryGoal: context.primaryGoal,
    funnelType: context.funnelType,
    attributionQuality: context.attributionQuality,
    lifecycleStage: context.lifecycleStage,
    spendTier: context.spendTier,
    evidenceQuality: context.evidenceQuality,
    recommendationStrengthCap: context.recommendationStrengthCap,
    objective: context.objective,
    optimizationGoal: context.optimizationGoal,
    daysSinceStart: context.daysSinceStart,
    activeDaysInWindow: context.activeDaysInWindow,
    conversionQualityTier: context.conversionQualityTier,
    conversionStrength: context.conversionStrength,
    deliveryStatus: context.deliveryStatus,
  };
}
