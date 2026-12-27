import { resolveObservedAccountInterpretation } from './accountInterpretation';

describe('resolveObservedAccountInterpretation', () => {
  it('classifies majority profile-visit spend as audience growth instead of purchase-first', () => {
    const interpretation = resolveObservedAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }, {
      rows: [
        {
          date: '2026-04-10',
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
      currentRange: { start: '2026-04-10', end: '2026-04-10' },
    });

    expect(interpretation).toEqual(expect.objectContaining({
      observedGoalType: 'audience_growth',
      funnelType: 'audienceGrowth',
      primaryKpi: 'audienceGrowth',
      attributionQuality: 'weak',
      narrative: 'This account is currently behaving like an audience-growth funnel.',
      primaryVisibleKpi: 'profile visits / audience efficiency',
    }));
    expect(interpretation.detail).toContain('Primary visible KPI: profile visits / audience efficiency.');
    expect(interpretation.detail).not.toContain('ROAS');
  });

  it('does not classify weak campaign-level revenue attribution as direct response when payments exist', () => {
    const interpretation = resolveObservedAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }, {
      rows: [
        {
          date: '2026-04-10',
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
          date: '2026-04-10',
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
      currentRange: { start: '2026-04-10', end: '2026-04-10' },
    });

    expect(interpretation.observedGoalType).toBe('audience_growth');
    expect(interpretation.funnelType).not.toBe('directResponse');
    expect(interpretation.detail).toContain('Payments exist, but campaign-level revenue attribution is weak.');
  });
});
