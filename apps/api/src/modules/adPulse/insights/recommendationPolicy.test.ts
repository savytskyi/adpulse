import { buildRecommendationPolicy } from './recommendationPolicy';
import type { CampaignDecisionContext } from './context';

function buildContext(overrides: Partial<CampaignDecisionContext> = {}): CampaignDecisionContext {
  return {
    entityId: 'campaign-1',
    entityLevel: 'campaign',
    platform: 'meta',
    primaryGoal: 'purchases',
    funnelType: 'direct_response',
    attributionQuality: 'partial',
    optimizationStyle: 'efficient_growth',
    lifecycleStage: 'stabilizing',
    spendTier: 'medium',
    evidenceQuality: 'moderate',
    recommendationStrengthCap: 'soft_action',
    deliveryStatus: 'enabled',
    rawStatus: 'ACTIVE',
    daysSinceStart: 8,
    daysInWindow: 3,
    activeDaysInWindow: 3,
    dailyBudgetMinor: null,
    lifetimeBudgetMinor: null,
    averageDailySpendMinor: 4000,
    totalSpendMinor: 12000,
    objective: null,
    optimizationGoal: null,
    bidStrategy: null,
    hasPurchaseSignal: false,
    hasRevenueSignal: false,
    hasLeadSignal: false,
    hasAudienceSignal: false,
    hasProfileVisitSignal: false,
    hasEngagementSignal: false,
    conversionQualityTier: 'unknown',
    conversionStrength: 'diagnostic',
    conversionQualityReason: 'No conversion event quality is available yet',
    conversions: 0,
    revenueMinor: 0,
    clicks: 60,
    impressions: 12000,
    audienceNew: 0,
    profileVisits: 0,
    audienceLost: 0,
    payments: 0,
    reasons: [],
    ...overrides,
  };
}

describe('buildRecommendationPolicy', () => {
  it('blocks hard actions for new campaigns and asks for more evidence', () => {
    const policy = buildRecommendationPolicy(buildContext({
      lifecycleStage: 'new',
      evidenceQuality: 'insufficient',
      recommendationStrengthCap: 'monitor',
      activeDaysInWindow: 1,
      clicks: 8,
    }));

    expect(policy.strengthCap).toBe('monitor');
    expect(policy.shouldShowWaitForMoreData).toBe(true);
    expect(policy.forbiddenActions).toEqual(expect.arrayContaining(['pause', 'scale', 'large_budget_change']));
    expect(policy.suggestedEvidenceNeeded).toEqual(expect.objectContaining({ activeDays: 2, clicks: 32 }));
  });

  it('does not judge audience-growth campaigns by ROAS alone', () => {
    const policy = buildRecommendationPolicy(buildContext({
      primaryGoal: 'audience_growth',
      funnelType: 'creator',
      attributionQuality: 'weak',
      optimizationStyle: 'audience_building',
      evidenceQuality: 'moderate',
      recommendationStrengthCap: 'soft_action',
      hasAudienceSignal: true,
      audienceNew: 15,
    }));

    expect(policy.strengthCap).toBe('soft_action');
    expect(policy.forbiddenActions).toEqual(expect.arrayContaining(['roas_based_pause', 'roas_based_scale']));
    expect(policy.allowedActions).toEqual(expect.arrayContaining(['review_audience_efficiency']));
    expect(policy.shouldPreferDirectionalLanguage).toBe(true);
  });

  it('allows measured audience-growth scale tests from soft conversions without allowing ROAS-based scaling', () => {
    const policy = buildRecommendationPolicy(buildContext({
      primaryGoal: 'audience_growth',
      funnelType: 'creator',
      attributionQuality: 'weak',
      optimizationStyle: 'audience_building',
      evidenceQuality: 'moderate',
      recommendationStrengthCap: 'soft_action',
      hasAudienceSignal: true,
      conversionQualityTier: 'audience_join',
      conversionStrength: 'soft',
      conversionQualityReason: 'Visible results are audience joins or follows, which are soft conversions',
      conversions: 9,
      clicks: 120,
      activeDaysInWindow: 4,
    }));

    expect(policy.strengthCap).toBe('soft_action');
    expect(policy.forbiddenActions).toEqual(expect.arrayContaining(['roas_based_scale', 'large_budget_change']));
    expect(policy.forbiddenActions).not.toContain('scale');
    expect(policy.shouldPreferDirectionalLanguage).toBe(true);
  });

  it('allows stronger budget actions only when profit evidence is strong', () => {
    const policy = buildRecommendationPolicy(buildContext({
      primaryGoal: 'profit',
      funnelType: 'ecommerce',
      attributionQuality: 'strong',
      evidenceQuality: 'strong',
      recommendationStrengthCap: 'urgent_action',
      conversionQualityTier: 'purchase',
      conversionStrength: 'hard',
      conversionQualityReason: 'Conversions have revenue signal, so they count as hard conversions',
      conversions: 18,
      revenueMinor: 450000,
      clicks: 240,
      activeDaysInWindow: 7,
    }));

    expect(policy.strengthCap).toBe('urgent_action');
    expect(policy.allowedActions).toEqual(expect.arrayContaining(['pause', 'reduce_budget', 'scale_10_20']));
    expect(policy.shouldShowWaitForMoreData).toBe(false);
    expect(policy.shouldAvoidDefinitiveLanguage).toBe(false);
  });

  it('caps profit-style actions when conversions are soft outcomes', () => {
    const policy = buildRecommendationPolicy(buildContext({
      primaryGoal: 'profit',
      funnelType: 'direct_response',
      attributionQuality: 'strong',
      evidenceQuality: 'strong',
      recommendationStrengthCap: 'urgent_action',
      conversionQualityTier: 'profile_visit',
      conversionStrength: 'soft',
      conversionQualityReason: 'Visible results are profile visits, which are soft conversions',
      conversions: 24,
      clicks: 240,
      activeDaysInWindow: 7,
    }));

    expect(policy.strengthCap).toBe('soft_action');
    expect(policy.allowedActions).not.toEqual(expect.arrayContaining(['scale_10_20']));
    expect(policy.forbiddenActions).toEqual(expect.arrayContaining(['roas_based_pause', 'roas_based_scale', 'large_budget_change', 'scale']));
    expect(policy.shouldAvoidDefinitiveLanguage).toBe(true);
  });

  it('keeps unknown conversion events at monitor strength', () => {
    const policy = buildRecommendationPolicy(buildContext({
      primaryGoal: 'purchases',
      funnelType: 'direct_response',
      attributionQuality: 'strong',
      evidenceQuality: 'strong',
      recommendationStrengthCap: 'urgent_action',
      conversionQualityTier: 'unknown',
      conversionStrength: 'diagnostic',
      conversionQualityReason: 'Conversion event quality is unknown, so it is not treated as purchase-quality',
      conversions: 18,
      clicks: 240,
      activeDaysInWindow: 7,
    }));

    expect(policy.strengthCap).toBe('monitor');
    expect(policy.allowedActions).not.toEqual(expect.arrayContaining(['scale_10_20']));
    expect(policy.forbiddenActions).toEqual(expect.arrayContaining(['roas_based_pause', 'roas_based_scale', 'large_budget_change', 'scale']));
    expect(policy.reasons).toEqual(expect.arrayContaining(['Conversion event quality is unknown, so it is not treated as purchase-quality; avoid profit-style decisions from this conversion count']));
  });

  it('does not recommend turning off a campaign that is already paused', () => {
    const policy = buildRecommendationPolicy(buildContext({
      primaryGoal: 'profit',
      funnelType: 'ecommerce',
      attributionQuality: 'strong',
      evidenceQuality: 'strong',
      recommendationStrengthCap: 'urgent_action',
      deliveryStatus: 'paused',
      rawStatus: 'PAUSED',
      conversions: 0,
      revenueMinor: 0,
      clicks: 240,
      activeDaysInWindow: 7,
    }));

    expect(policy.strengthCap).toBe('monitor');
    expect(policy.allowedActions).not.toEqual(expect.arrayContaining(['pause']));
    expect(policy.forbiddenActions).toEqual(expect.arrayContaining(['pause', 'roas_based_pause', 'scale', 'reduce_budget']));
  });
});
