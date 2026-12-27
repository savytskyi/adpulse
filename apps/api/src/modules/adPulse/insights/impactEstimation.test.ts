import type { CampaignDecisionContextSummary } from './context';
import { buildFinancialImpactEstimate } from './impactEstimation';
import type { InsightMetricDetails, InsightMetrics } from './types';

function metric(current: number | null, baseline: number | null = null): InsightMetricDetails {
  return { current, baseline, deltaPercentage: null, comparison: baseline === null ? null : 'previous_window' };
}

const baseContext: CampaignDecisionContextSummary = {
  primaryGoal: 'purchases',
  funnelType: 'direct_response',
  attributionQuality: 'strong',
  lifecycleStage: 'stabilizing',
  spendTier: 'small',
  evidenceQuality: 'moderate',
  recommendationStrengthCap: 'monitor',
};

function context(overrides: Partial<CampaignDecisionContextSummary> = {}): CampaignDecisionContextSummary {
  return { ...baseContext, ...overrides };
}

describe('financial impact estimate fallback copy', () => {
  it('uses audience-efficiency copy when revenue attribution is weak', () => {
    const estimate = buildFinancialImpactEstimate(
      context({ attributionQuality: 'weak' }),
      {},
      { evidenceStrength: 'moderate' },
    );

    expect(estimate.explanation).toBe('Revenue impact is not reliable yet, so this is evaluated on audience efficiency.');
    expect(estimate.directionalOnly).toBe(true);
  });

  it('uses traffic-efficiency copy for traffic campaigns without direct revenue estimates', () => {
    const metrics: InsightMetrics = {
      spend: metric(80, 60),
      clicks: metric(140, 100),
      conversions: metric(0, 0),
    };

    const estimate = buildFinancialImpactEstimate(
      context({ primaryGoal: 'traffic', funnelType: 'content' }),
      metrics,
      { evidenceStrength: 'moderate' },
    );

    expect(estimate.explanation).toBe('No direct revenue estimate yet. Current signal is traffic efficiency.');
    expect(estimate.estimatedWasteMinor).toBeNull();
    expect(estimate.estimatedRecoverableMinor).toBeNull();
  });

  it('uses conversion-dependency copy for audience campaigns', () => {
    const estimate = buildFinancialImpactEstimate(
      context({
        primaryGoal: 'audience_growth',
        funnelType: 'creator',
        attributionQuality: 'weak',
      }),
      {},
      { evidenceStrength: 'moderate' },
    );

    expect(estimate.explanation).toBe('Money impact will depend on whether this audience later converts.');
    expect(estimate.directionalOnly).toBe(true);
  });

  it('uses responsible low-evidence copy when context evidence is weak', () => {
    const metrics: InsightMetrics = {
      clicks: metric(8),
      conversions: metric(0),
    };

    const estimate = buildFinancialImpactEstimate(
      context({ evidenceQuality: 'weak', activeDaysInWindow: 1 }),
      metrics,
      { evidenceStrength: 'moderate' },
    );

    expect(estimate.explanation).toBe('Not enough evidence to estimate financial impact responsibly. This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before estimating financial impact. Current gap: 2 more active days and either 32 more clicks or 3 more purchase-quality results.');
    expect(estimate.directionalOnly).toBe(true);
  });

  it('uses responsible low-evidence copy when insight evidence is weak', () => {
    const estimate = buildFinancialImpactEstimate(
      context(),
      {},
      { evidenceStrength: 'weak' },
    );

    expect(estimate.explanation).toBe('Not enough evidence to estimate financial impact responsibly. This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before estimating financial impact.');
  });

  it('names the missing financial basis when volume evidence exists but money impact cannot be calculated', () => {
    const estimate = buildFinancialImpactEstimate(
      context({ evidenceQuality: 'moderate', activeDaysInWindow: 3 }),
      {
        clicks: metric(90, 60),
        conversions: metric(4, 4),
      },
      { evidenceStrength: 'moderate' },
    );

    expect(estimate.explanation).toBe('No CPA deterioration, ROAS drop, revenue drop, or conversion drop is available to estimate financial impact responsibly.');
  });
});
