import type { CampaignDecisionContextSummary } from './context';
import { buildEvidenceThresholdSentence } from './evidenceThresholdCopy';
import type { InsightMetrics } from './types';

const baseContext: CampaignDecisionContextSummary = {
  primaryGoal: 'purchases',
  funnelType: 'direct_response',
  attributionQuality: 'partial',
  lifecycleStage: 'learning',
  spendTier: 'small',
  evidenceQuality: 'weak',
  recommendationStrengthCap: 'monitor',
  activeDaysInWindow: 1,
};

function metric(current: number): NonNullable<InsightMetrics['clicks']> {
  return { current, baseline: null, deltaPercentage: null, comparison: null };
}

describe('buildEvidenceThresholdSentence', () => {
  it('names the exact moderate-evidence threshold and current gap for purchase recommendations', () => {
    const sentence = buildEvidenceThresholdSentence({
      context: baseContext,
      metrics: {
        clicks: metric(8),
        conversions: metric(0),
      },
      suggestedEvidenceNeeded: {
        activeDays: 2,
        clicks: 32,
        conversions: 3,
      },
      purpose: 'recommendation',
    });

    expect(sentence).toBe('This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before this recommendation should be treated as firm. Current gap: 2 more active days and either 32 more clicks or 3 more purchase-quality results.');
  });

  it('does not ask for result volume when click volume already satisfies the either/or threshold', () => {
    const sentence = buildEvidenceThresholdSentence({
      context: { ...baseContext, activeDaysInWindow: 2 },
      metrics: {
        clicks: metric(45),
        conversions: metric(0),
      },
      suggestedEvidenceNeeded: {
        activeDays: 1,
        conversions: 3,
      },
      purpose: 'recommendation',
    });

    expect(sentence).toBe('This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before this recommendation should be treated as firm. Current gap: 1 more active day.');
  });

  it('uses lead-quality result wording for lead goals', () => {
    const sentence = buildEvidenceThresholdSentence({
      context: {
        ...baseContext,
        primaryGoal: 'leads',
        funnelType: 'leadgen',
        activeDaysInWindow: 3,
      },
      metrics: {
        clicks: metric(10),
        conversions: metric(1),
      },
      purpose: 'financial_impact',
    });

    expect(sentence).toBe('This range needs at least 3 active days and either 40 clicks or 3 lead-quality results before estimating financial impact. Current gap: either 30 more clicks or 2 more lead-quality results.');
  });

  it('uses profile visits or follows as the outcome threshold for audience goals', () => {
    const sentence = buildEvidenceThresholdSentence({
      context: {
        ...baseContext,
        primaryGoal: 'audience_growth',
        funnelType: 'creator',
        activeDaysInWindow: 1,
      },
      metrics: {
        clicks: metric(12),
        instagramProfileVisits: metric(1),
        instagramFollows: metric(0),
      },
      purpose: 'recommendation',
    });

    expect(sentence).toBe('This range needs at least 3 active days and either 40 clicks or 3 profile visits or follows before this recommendation should be treated as firm. Current gap: 2 more active days and either 28 more clicks or 2 more profile visits or follows.');
  });

  it('still states the threshold when a legacy snapshot has no current gap data', () => {
    const sentence = buildEvidenceThresholdSentence({
      context: null,
      metrics: null,
      purpose: 'financial_impact',
    });

    expect(sentence).toBe('This range needs at least 3 active days and 40 clicks before estimating financial impact.');
  });
});
