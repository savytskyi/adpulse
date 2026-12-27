import { buildInsightConfidenceBreakdown } from './confidenceModel';
import type { DailyInsight } from './types';

function buildInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'early_learning',
    severity: 'medium',
    score: 70,
    confidence: 0.72,
    evidenceStrength: 'moderate',
    decisionReadiness: 'directional',
    actionability: 'review',
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Creator Growth',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'Traffic is arriving, but revenue is not attributed yet.',
    why: 'Traffic efficiency is measurable, but business outcome is unproven.',
    action: 'Keep this running and recheck tomorrow.',
    ...overrides,
  };
}

describe('insight confidence model', () => {
  it('allows high traffic-signal confidence without high business-outcome confidence', () => {
    const breakdown = buildInsightConfidenceBreakdown(buildInsight({
      context: {
        primaryGoal: 'traffic',
        funnelType: 'content',
        attributionQuality: 'weak',
        lifecycleStage: 'stabilizing',
        spendTier: 'small',
        evidenceQuality: 'moderate',
        recommendationStrengthCap: 'soft_action',
      },
      metrics: {
        spend: { current: 75, baseline: 60, deltaPercentage: 25, comparison: 'previous_window' },
        clicks: { current: 180, baseline: 100, deltaPercentage: 80, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
      },
    }));

    expect(breakdown.signal.level).toBe('high');
    expect(breakdown.businessOutcome.level).toBe('low');
    expect(breakdown.summary).toBe('High confidence in traffic efficiency; low confidence in revenue impact.');
  });

  it('caps recommendation confidence when spend is small and volume is not strong', () => {
    const breakdown = buildInsightConfidenceBreakdown(buildInsight({
      confidence: 0.91,
      context: {
        primaryGoal: 'purchases',
        funnelType: 'direct_response',
        attributionQuality: 'strong',
        lifecycleStage: 'testing',
        spendTier: 'micro',
        evidenceQuality: 'moderate',
        recommendationStrengthCap: 'soft_action',
      },
      metrics: {
        spend: { current: 12, baseline: 10, deltaPercentage: 20, comparison: 'previous_window' },
        clicks: { current: 18, baseline: 12, deltaPercentage: 50, comparison: 'previous_window' },
        conversions: { current: 1, baseline: 1, deltaPercentage: 0, comparison: 'previous_window' },
      },
    }));

    expect(breakdown.recommendation.level).toBe('medium');
    expect(breakdown.recommendation.reason).toBe('Moderate recommendation confidence. Spend is still small, so avoid scaling yet.');
  });

  it('caps business-outcome and recommendation confidence for soft conversions', () => {
    const breakdown = buildInsightConfidenceBreakdown(buildInsight({
      confidence: 0.91,
      action: 'Review profile visit quality before changing budget.',
      context: {
        primaryGoal: 'purchases',
        funnelType: 'direct_response',
        attributionQuality: 'strong',
        lifecycleStage: 'stable',
        spendTier: 'medium',
        evidenceQuality: 'strong',
        recommendationStrengthCap: 'soft_action',
        conversionQualityTier: 'profile_visit',
        conversionStrength: 'soft',
      },
      metrics: {
        spend: { current: 300, baseline: 240, deltaPercentage: 25, comparison: 'previous_window' },
        clicks: { current: 260, baseline: 180, deltaPercentage: 44, comparison: 'previous_window' },
        conversions: { current: 40, baseline: 24, deltaPercentage: 67, comparison: 'previous_window' },
      },
    }));

    expect(breakdown.businessOutcome.level).toBe('low');
    expect(breakdown.businessOutcome.reason).toBe('Current conversions are soft outcomes, so they do not prove purchase or profit impact.');
    expect(breakdown.recommendation.score).toBeLessThanOrEqual(0.58);
  });

  it('keeps recommendation confidence low for diagnostic conversions', () => {
    const breakdown = buildInsightConfidenceBreakdown(buildInsight({
      confidence: 0.91,
      action: 'Monitor until the conversion event is verified.',
      context: {
        primaryGoal: 'purchases',
        funnelType: 'direct_response',
        attributionQuality: 'strong',
        lifecycleStage: 'stable',
        spendTier: 'medium',
        evidenceQuality: 'strong',
        recommendationStrengthCap: 'monitor',
        conversionQualityTier: 'unknown',
        conversionStrength: 'diagnostic',
      },
      metrics: {
        spend: { current: 300, baseline: 240, deltaPercentage: 25, comparison: 'previous_window' },
        clicks: { current: 260, baseline: 180, deltaPercentage: 44, comparison: 'previous_window' },
        conversions: { current: 40, baseline: 24, deltaPercentage: 67, comparison: 'previous_window' },
      },
    }));

    expect(breakdown.businessOutcome.reason).toBe('Current conversions are diagnostic or unknown events, so they are not treated as purchase-quality.');
    expect(breakdown.recommendation.score).toBeLessThanOrEqual(0.48);
  });

  it('explains the exact threshold when confidence waits for more evidence', () => {
    const breakdown = buildInsightConfidenceBreakdown(buildInsight({
      confidence: 0.72,
      evidenceStrength: 'weak',
      decisionReadiness: 'too_early',
      context: {
        primaryGoal: 'purchases',
        funnelType: 'direct_response',
        attributionQuality: 'partial',
        lifecycleStage: 'learning',
        spendTier: 'small',
        evidenceQuality: 'weak',
        recommendationStrengthCap: 'monitor',
        activeDaysInWindow: 1,
      },
      policy: {
        strengthCap: 'monitor',
        shouldAvoidDefinitiveLanguage: true,
        shouldPreferDirectionalLanguage: true,
        shouldShowWaitForMoreData: true,
        suggestedRecheckDays: 2,
        suggestedEvidenceNeeded: {
          activeDays: 2,
          clicks: 32,
          conversions: 3,
        },
      },
      metrics: {
        spend: { current: 18, baseline: 12, deltaPercentage: 50, comparison: 'previous_window' },
        clicks: { current: 8, baseline: 6, deltaPercentage: 33.3, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
      },
    }));

    expect(breakdown.recommendation.reason).toBe('Recommendation confidence is low. This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before this recommendation should be treated as firm. Current gap: 2 more active days and either 32 more clicks or 3 more purchase-quality results.');
  });

  it('does not invent high business-outcome confidence for legacy snapshots without metrics', () => {
    const breakdown = buildInsightConfidenceBreakdown(buildInsight({
      confidence: 0.92,
      context: {
        primaryGoal: 'audience_growth',
        funnelType: 'creator',
        attributionQuality: 'weak',
        lifecycleStage: 'stabilizing',
        spendTier: 'small',
        evidenceQuality: 'moderate',
        recommendationStrengthCap: 'soft_action',
      },
      priority: {
        score: 90,
        tier: 'opportunity',
        tierLabel: 'Opportunity',
        confidenceLevel: 'high',
        confidenceLabel: 'High confidence',
        summary: 'Audience traffic is strong',
        explanation: 'Stored recommendation from an older snapshot.',
        reasons: ['High confidence'],
      },
      metrics: undefined,
    }));

    expect(breakdown.recommendation.level).toBe('high');
    expect(breakdown.businessOutcome.level).toBe('low');
    expect(breakdown.summary).toContain('detailed signal and business-outcome confidence was unavailable');
  });
});
