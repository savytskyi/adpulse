import { buildOperationalPriorities, decorateInsightsResponse } from './prioritization';
import type { DailyInsight, DailyInsightsResponse } from './types';

function buildInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'wasted_spend',
    severity: 'critical',
    score: 90,
    confidence: 0.9,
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
    whatHappened: 'Spend rose without enough outcomes.',
    why: 'People clicked, but none turned into results.',
    action: 'Pause this campaign.',
    priority: {
      score: 90,
      tier: 'fix_now',
      tierLabel: 'Fix now',
      confidenceLevel: 'high',
      confidenceLabel: 'High recommendation confidence',
      summary: 'High spend + no conversions',
      explanation: 'Priority is highest because waste is clear.',
      reasons: ['High spend', 'No conversions'],
    },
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
      spend: { current: 360, baseline: 240, deltaPercentage: 50, comparison: 'previous_window' },
      clicks: { current: 66, baseline: 42, deltaPercentage: 57.1, comparison: 'previous_window' },
      conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' },
    },
    ...overrides,
  };
}

function buildResponse(insights: DailyInsight[]): DailyInsightsResponse {
  return {
    range: { start: '2026-04-10', end: '2026-04-12' },
    summary: 'Review the top issue first.',
    brief: 'Review the top issue first.',
    globalRecommendation: {
      summary: 'Review the top issue first.',
      steps: ['Pause the clearest waste first.'],
    },
    insights,
    groupedBySeverity: {
      critical: insights.filter((insight) => insight.severity === 'critical'),
      high: insights.filter((insight) => insight.severity === 'high'),
      medium: insights.filter((insight) => insight.severity === 'medium'),
      low: insights.filter((insight) => insight.severity === 'low'),
    },
    meta: {
      selectedAccountId: null,
      selectedPlatform: null,
      returnedInsights: insights.length,
      evaluatedEntities: insights.length,
      availableDataDays: 3,
      latestDataDate: '2026-04-12',
    },
  };
}

describe('decision metadata prioritization', () => {
  it('decorates insights and keeps only the clearest actionable issue as fix-now', () => {
    const strongWaste = buildInsight({ id: 'strong-waste', entityId: 'campaign-strong' });
    const earlyWeakWaste = buildInsight({
      id: 'early-weak-waste',
      entityId: 'campaign-weak',
      score: 95,
      confidence: 0.42,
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
      metrics: {
        spend: { current: 35, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        clicks: { current: 18, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
      },
      priority: {
        score: 95,
        tier: 'fix_now',
        tierLabel: 'Fix now',
        confidenceLevel: 'low',
        confidenceLabel: 'Low recommendation confidence',
        summary: 'Early zero-result spend',
        explanation: 'The signal is still early.',
        reasons: ['No conversions'],
      },
    });

    const response = decorateInsightsResponse(buildResponse([earlyWeakWaste, strongWaste]));
    const priorities = buildOperationalPriorities(response.insights);

    expect(response.primaryRecommendation?.id).toBe('strong-waste');
    expect(response.topPriority?.category).toBe('fix_now');
    expect(priorities.filter((priority) => priority.category === 'fix_now')).toHaveLength(1);
    expect(priorities.find((priority) => priority.id === 'early-weak-waste')).toEqual(expect.objectContaining({
      action: 'monitor',
      category: 'monitor',
      title: 'Monitor Retargeting',
    }));
    expect(priorities.find((priority) => priority.id === 'strong-waste')?.suggestedNextCheckHours).toBeNull();
    expect(response.insights.find((insight) => insight.id === 'strong-waste')).toEqual(expect.objectContaining({
      confidenceProgression: expect.objectContaining({ current: 'strong' }),
      contextualInterpretation: expect.objectContaining({ status: 'poor' }),
      financialImpactEstimate: expect.objectContaining({ estimatedWasteMinor: 36000 }),
      lifecycleStageLabel: 'Waste risk',
      trustExplanation: expect.objectContaining({
        why: 'People clicked, but none turned into results.',
        confidenceReason: 'High recommendation confidence because traffic and business-outcome evidence both support action.',
        missingEvidence: ['No major missing evidence was flagged by the available data checks.'],
      }),
    }));
    expect(response.primaryRecommendation).toEqual(expect.objectContaining({
      trustExplanation: expect.objectContaining({
        expectedOutcome: 'Reducing exposure should limit inefficient spend if the visible pattern continues.',
      }),
    }));
    expect(response.globalRecommendation?.trustExplanation).toEqual(expect.objectContaining({
      why: expect.any(String),
      evidence: expect.arrayContaining([expect.stringContaining('recommendations are based on the selected reporting range')]),
    }));
  });

  it('uses audience-growth outcomes for directional audience efficiency impact', () => {
    const response = decorateInsightsResponse(buildResponse([buildInsight({
      id: 'audience-cost',
      type: 'cost_increase',
      severity: 'medium',
      score: 72,
      confidence: 0.62,
      evidenceStrength: 'moderate',
      decisionReadiness: 'directional',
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
        spend: { current: 100, baseline: 80, deltaPercentage: 25, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
        instagramFollows: { current: 20, baseline: 40, deltaPercentage: -50, comparison: 'previous_window' },
        costPerInstagramFollow: { current: 5, baseline: 2, deltaPercentage: 150, comparison: 'previous_window' },
      },
    })]));

    expect(response.insights[0]?.financialImpactEstimate).toEqual(expect.objectContaining({
      basis: 'audience_inefficiency',
      directionalOnly: true,
      estimatedRecoverableMinor: 2500,
    }));
    expect(response.primaryRecommendation).toEqual(expect.objectContaining({
      action: 'monitor',
      category: 'monitor',
      title: 'Monitor Retargeting',
    }));
    expect(response.insights[0]?.contextualInterpretation).toEqual(expect.objectContaining({
      directionalOnly: true,
      interpretation: expect.stringContaining('Audience growth efficiency'),
    }));
  });

  it('keeps a real opportunity above a high-score demoted directional fix', () => {
    const directionalFix = buildInsight({
      id: 'directional-fix',
      score: 99,
      confidence: 0.9,
      context: {
        primaryGoal: 'audience_growth',
        funnelType: 'creator',
        attributionQuality: 'weak',
        lifecycleStage: 'stabilizing',
        spendTier: 'medium',
        evidenceQuality: 'moderate',
        recommendationStrengthCap: 'soft_action',
      },
    });
    const opportunity = buildInsight({
      id: 'opportunity',
      type: 'scaling_opportunity',
      score: 70,
      severity: 'medium',
      action: 'Increase budget by 10%.',
      priority: {
        score: 70,
        tier: 'opportunity',
        tierLabel: 'Opportunity',
        confidenceLevel: 'medium',
        confidenceLabel: 'Moderate recommendation confidence',
        summary: 'Efficient winner',
        explanation: 'Performance is ahead of the baseline.',
        reasons: ['Efficient'],
      },
      context: {
        primaryGoal: 'purchases',
        funnelType: 'direct_response',
        attributionQuality: 'strong',
        lifecycleStage: 'stable',
        spendTier: 'medium',
        evidenceQuality: 'moderate',
        recommendationStrengthCap: 'action',
      },
      metrics: {
        spend: { current: 100, baseline: 80, deltaPercentage: 25, comparison: 'previous_window' },
        conversions: { current: 8, baseline: 4, deltaPercentage: 100, comparison: 'previous_window' },
        roas: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
      },
    });

    const response = decorateInsightsResponse(buildResponse([directionalFix, opportunity]));

    expect(response.primaryRecommendation).toEqual(expect.objectContaining({
      id: 'opportunity',
      category: 'opportunity',
    }));
  });
});
