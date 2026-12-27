import { buildGlobalRecommendationTrustExplanation, buildInsightTrustExplanation } from './explanation';
import type { DailyInsight } from './types';

function buildInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'wasted_spend',
    severity: 'critical',
    score: 92,
    confidence: 0.89,
    evidenceStrength: 'strong',
    decisionReadiness: 'actionable',
    actionability: 'act',
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Retargeting',
    accountId: 'account-1',
    accountName: 'Growth Account',
    currency: 'EUR',
    whatHappened: 'Spend rose while conversions fell to zero.',
    why: 'CPA rose while conversion volume disappeared.',
    action: 'Pause Retargeting.',
    context: {
      primaryGoal: 'purchases',
      funnelType: 'direct_response',
      attributionQuality: 'strong',
      lifecycleStage: 'stable',
      spendTier: 'medium',
      evidenceQuality: 'strong',
      recommendationStrengthCap: 'urgent_action',
    },
    metrics: {
      spend: { current: 180, baseline: 120, deltaPercentage: 50, comparison: 'previous_window' },
      clicks: { current: 90, baseline: 60, deltaPercentage: 50, comparison: 'previous_window' },
      conversions: { current: 0, baseline: 5, deltaPercentage: -100, comparison: 'previous_window' },
      cpa: { current: 0, baseline: 24, deltaPercentage: -100, comparison: 'previous_window' },
    },
    ...overrides,
  };
}

describe('trust explanations', () => {
  it('builds a plain-English explanation from real insight metrics', () => {
    const explanation = buildInsightTrustExplanation(buildInsight());

    expect(explanation.why).toBe('CPA rose while conversion volume disappeared.');
    expect(explanation.evidence).toEqual(expect.arrayContaining([
      'Spend rose while conversions fell to zero.',
      'Spend rose 50% versus the previous window.',
      'Clicks rose 50% versus the previous window.',
    ]));
    expect(explanation.missingEvidence).toEqual(['No major missing evidence was flagged by the available data checks.']);
    expect(explanation.confidenceReason).toBe('High recommendation confidence because traffic and business-outcome evidence both support action.');
    expect(explanation.expectedOutcome).toBe('Reducing exposure should limit inefficient spend if the visible pattern continues.');
    expect(explanation.whatWouldChangeThis).toBe('If results recover or costs return to baseline in the next complete range, downgrade this to monitor.');
  });

  it('marks weak evidence and attribution limits clearly', () => {
    const explanation = buildInsightTrustExplanation(buildInsight({
      confidence: 0.38,
      evidenceStrength: 'weak',
      decisionReadiness: 'too_early',
      isProvisional: true,
      context: {
        primaryGoal: 'purchases',
        funnelType: 'direct_response',
        attributionQuality: 'partial',
        lifecycleStage: 'new',
        spendTier: 'small',
        evidenceQuality: 'weak',
        recommendationStrengthCap: 'monitor',
      },
      policy: {
        strengthCap: 'monitor',
        shouldAvoidDefinitiveLanguage: true,
        shouldPreferDirectionalLanguage: true,
        shouldShowWaitForMoreData: true,
        suggestedRecheckDays: 2,
        suggestedEvidenceNeeded: {
          clicks: 32,
          conversions: 3,
          activeDays: 2,
        },
      },
      metrics: {
        spend: { current: 18, baseline: 12, deltaPercentage: 50, comparison: 'previous_window' },
        clicks: { current: 8, baseline: 6, deltaPercentage: 33.3, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
      },
      contextualInterpretation: {
        status: 'unclear',
        interpretation: 'The campaign is not proven yet.',
        comparedTo: {},
        caveats: ['Directional only', 'New campaign'],
        directionalOnly: true,
      },
    }));

    expect(explanation.confidenceReason).toBe('Recommendation confidence is low. This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before this recommendation should be treated as firm. Current gap: 2 more active days and either 32 more clicks or 3 more purchase-quality results.');
    expect(explanation.missingEvidence).toEqual(expect.arrayContaining([
      'Post-purchase revenue attribution is partial.',
      'This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before this recommendation should be treated as firm. Current gap: 2 more active days and either 32 more clicks or 3 more purchase-quality results.',
    ]));
    expect(explanation.caveats).toEqual(expect.arrayContaining([
      'Directional only',
      'New campaign',
      'Use this as directional guidance, not a guaranteed outcome.',
      'Signal is provisional.',
    ]));
  });

  it('does not imply causality for change-marker reads', () => {
    const explanation = buildInsightTrustExplanation(buildInsight({
      type: 'change_worsened',
      whatHappened: 'CPA worsened after the creative update.',
      why: 'The timing lines up with this creative update marker.',
      action: 'Roll back this change first.',
      metrics: {
        cpa: { current: 42, baseline: 30, deltaPercentage: 40, comparison: null },
        conversions: { current: 3, baseline: 5, deltaPercentage: -40, comparison: null },
      },
    }));

    expect(explanation.missingEvidence).toContain('A controlled holdout is not available, so causality is not proven.');
    expect(explanation.caveats).toContain('Before-and-after timing does not prove causality.');
    expect(explanation.expectedOutcome).toBe('Rolling back or isolating the change can show whether performance recovers.');
    expect(explanation.whatWouldChangeThis).toBe('If performance reverses or another change overlaps the read, downgrade this before acting on it.');
  });

  it('separates traffic-signal confidence from weak revenue attribution', () => {
    const explanation = buildInsightTrustExplanation(buildInsight({
      type: 'early_learning',
      confidence: 0.72,
      evidenceStrength: 'moderate',
      decisionReadiness: 'directional',
      actionability: 'watch',
      action: 'Keep this running and recheck tomorrow.',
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
        spend: { current: 28, baseline: 24, deltaPercentage: 16.7, comparison: 'previous_window' },
        clicks: { current: 140, baseline: 90, deltaPercentage: 55.6, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
      },
    }));

    expect(explanation.confidenceReason).toBe('High confidence in traffic efficiency; low confidence in revenue impact.');
  });

  it('evaluates weak-attribution audience reads on audience efficiency instead of ROAS', () => {
    const explanation = buildInsightTrustExplanation(buildInsight({
      type: 'stable_performance',
      why: 'Audience efficiency is the primary read.',
      context: {
        primaryGoal: 'audience_growth',
        funnelType: 'creator',
        attributionQuality: 'weak',
        lifecycleStage: 'stabilizing',
        spendTier: 'small',
        evidenceQuality: 'moderate',
        recommendationStrengthCap: 'soft_action',
      },
      metrics: {
        roas: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
        instagramProfileVisits: { current: 84, baseline: 60, deltaPercentage: 40, comparison: 'previous_window' },
        costPerInstagramProfileVisit: { current: 0.42, baseline: 0.53, deltaPercentage: -20.8, comparison: 'previous_window' },
        clicks: { current: 160, baseline: 120, deltaPercentage: 33.3, comparison: 'previous_window' },
      },
    }));

    expect(explanation.evidence).toEqual(expect.arrayContaining([
      'Revenue impact is not reliable yet, so this is evaluated on audience efficiency.',
      'Profile visits rose 40% versus the previous window.',
      'Cost per profile visit fell 20.8% versus the previous window.',
    ]));
    expect(explanation.evidence.join(' ')).not.toContain('ROAS is 0');
  });

  it('caps recommendation confidence when spend is still small', () => {
    const explanation = buildInsightTrustExplanation(buildInsight({
      confidence: 0.91,
      action: 'Keep this running and recheck tomorrow.',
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

    expect(explanation.confidenceReason).toBe('Moderate recommendation confidence. Spend is still small, so avoid scaling yet.');
    expect(explanation.confidenceReason).not.toMatch(/high confidence.*small spend|small spend.*high confidence/i);
  });

  it('builds an account-level explanation without hiding weak signals', () => {
    const strongInsight = buildInsight({ trustExplanation: buildInsightTrustExplanation(buildInsight()) });
    const weakInsight = buildInsight({
      id: 'weak-1',
      evidenceStrength: 'weak',
      decisionReadiness: 'too_early',
      trustExplanation: buildInsightTrustExplanation(buildInsight({
        id: 'weak-1',
        confidence: 0.36,
        evidenceStrength: 'weak',
        decisionReadiness: 'too_early',
      })),
    });

    const explanation = buildGlobalRecommendationTrustExplanation({
      recommendation: {
        summary: 'Pause Retargeting first, then recheck weak signals.',
        steps: ['Pause Retargeting first.'],
      },
      insights: [strongInsight, weakInsight],
      primaryRecommendation: {
        id: strongInsight.id,
        category: 'fix_now',
        confidence: 'high',
        shortReason: 'Spend is not creating outcomes.',
        whyNow: 'The waste signal is the clearest issue.',
        trustExplanation: strongInsight.trustExplanation,
      },
    });

    expect(explanation).toEqual(expect.objectContaining({
      why: 'Pause Retargeting first, then recheck weak signals.',
      expectedOutcome: 'Following the plan should address the clearest visible risk before bigger budget moves.',
      whatWouldChangeThis: strongInsight.trustExplanation?.whatWouldChangeThis,
    }));
    expect(explanation?.evidence).toEqual(expect.arrayContaining([
      'Spend rose while conversions fell to zero.',
      '2 recommendations are based on the selected reporting range.',
    ]));
    expect(explanation?.missingEvidence).toContain('1 signal is still marked as weak or too early.');
    expect(explanation?.missingEvidence).not.toContain('No major missing evidence was flagged by the available data checks.');
  });
});
