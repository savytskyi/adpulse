import { describe, expect, it } from 'vitest';
import { resolveObservedAccountInterpretation } from './accountInterpretation';

describe('resolveObservedAccountInterpretation', () => {
  it('classifies TOF profile-visit spend as audience growth instead of purchase-first', () => {
    const interpretation = resolveObservedAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }, {
      rows: [
        {
          platform: 'meta',
          accountId: 'account-1',
          campaignId: 'tof-profile',
          campaignName: 'Instagram profile visits TOF',
          objective: 'PROFILE_VISITS',
          spend: 120,
          clicks: 320,
          instagramProfileVisits: 180,
          conversions: 0,
          revenue: 0,
        },
      ],
    });

    expect(interpretation.observedGoalType).toBe('audience_growth');
    expect(interpretation.funnelType).toBe('audienceGrowth');
    expect(interpretation.narrative).toBe('This account is currently behaving like an audience-growth funnel.');
    expect(interpretation.detail).toContain('Primary visible KPI: profile visits / audience efficiency.');
  });

  it('keeps ROAS out of the primary framing when revenue attribution is weak', () => {
    const interpretation = resolveObservedAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }, {
      rows: [
        {
          platform: 'meta',
          accountId: 'account-1',
          campaignId: 'tof-profile',
          campaignName: 'TOF traffic instagram',
          objective: 'LINK_CLICKS',
          optimizationGoal: 'PROFILE_VISITS',
          spend: 80,
          clicks: 240,
          instagramProfileVisits: 120,
          conversions: 0,
          revenue: 0,
        },
        {
          platform: 'meta',
          accountId: 'account-1',
          campaignId: 'retargeting-purchase',
          campaignName: 'Purchase retargeting',
          objective: 'PURCHASE',
          spend: 20,
          clicks: 20,
          conversions: 1,
          revenue: 75,
          roas: 3.75,
        },
      ],
    });

    expect(interpretation.observedGoalType).toBe('audience_growth');
    expect(interpretation.funnelType).not.toBe('directResponse');
    expect(interpretation.detail).toContain('Payments exist, but campaign-level revenue attribution is weak.');
    expect(interpretation.primaryVisibleKpi).not.toContain('revenue');
  });
});
