import { consolidateInsightPresentation } from './presentationConsolidation';
import type { DailyInsight, DailyInsightsResponse } from './types';

function createInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'positive_spike',
    severity: 'medium',
    score: 70,
    confidence: 0.7,
    evidenceStrength: 'moderate',
    decisionReadiness: 'directional',
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Profile Visits TOF',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'ROAS is 0 ROAS. Spend is US$55. Clicks is 520.',
    why: 'Revenue impact is not reliable yet, so this is evaluated on audience efficiency.',
    action: 'Keep this running and recheck tomorrow.',
    context: {
      primaryGoal: 'audience_growth',
      funnelType: 'creator',
      attributionQuality: 'weak',
      lifecycleStage: 'stabilizing',
      spendTier: 'small',
      evidenceQuality: 'moderate',
      recommendationStrengthCap: 'soft_action',
      conversionQualityTier: 'profile_visit',
      conversionStrength: 'soft',
      deliveryStatus: 'enabled',
    },
    metrics: {
      spend: { current: 54.71, baseline: null, deltaPercentage: null, comparison: null },
      clicks: { current: 520, baseline: null, deltaPercentage: null, comparison: null },
      instagramProfileVisits: { current: 644, baseline: null, deltaPercentage: null, comparison: null },
      costPerInstagramProfileVisit: { current: 0.08, baseline: null, deltaPercentage: null, comparison: null },
      roas: { current: 0, baseline: null, deltaPercentage: null, comparison: null },
    },
    ...overrides,
  };
}

function createResponse(insights: DailyInsight[], overrides: Partial<DailyInsightsResponse> = {}): DailyInsightsResponse {
  return {
    range: { start: '2026-04-10', end: '2026-04-12' },
    summary: 'Profile Visits TOF is the current leader. Profile Visits TOF is the current leader.',
    brief: 'Profile Visits TOF is the current leader. Profile Visits TOF is the current leader.',
    insights,
    groupedBySeverity: {
      critical: [],
      high: [],
      medium: insights,
      low: [],
    },
    accountDecisionSummary: {
      accountNarrative: 'Profile Visits TOF is the provisional leader. Profile Visits TOF is the provisional leader.',
      primaryRecommendation: 'Hold budgets flat for now.',
      primaryAction: 'compare',
      currentLeaderCampaignId: 'campaign-1',
      noClearLeaderReason: null,
      nextDecisionCondition: 'Compare profile-visit cost after 2 complete days.',
      recheckInDays: 2,
      sharedCaveats: ['Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'],
      supportingSignals: ['644 profile visits from 520 clicks.'],
      consolidationReadiness: 'ready_to_compare',
      campaignRoles: [],
    },
    meta: {
      selectedAccountId: null,
      selectedPlatform: null,
      returnedInsights: insights.length,
      evaluatedEntities: insights.length,
      availableDataDays: 3,
      latestDataDate: '2026-04-12',
    },
    ...overrides,
  };
}

describe('consolidateInsightPresentation', () => {
  it('promotes weak-attribution audience caveats and keeps cards focused on profile-visit efficiency', () => {
    const response = consolidateInsightPresentation(createResponse([
      createInsight({ comparativeState: 'provisional_leader' }),
      createInsight({
        id: 'insight-2',
        entityId: 'campaign-2',
        entityName: 'Demo traffic TOF Country',
        comparativeState: 'emerging_challenger',
        metrics: {
          ...createInsight().metrics!,
          spend: { current: 12, baseline: null, deltaPercentage: null, comparison: null },
          clicks: { current: 220, baseline: null, deltaPercentage: null, comparison: null },
          instagramProfileVisits: { current: 210, baseline: null, deltaPercentage: null, comparison: null },
          costPerInstagramProfileVisit: { current: 0.06, baseline: null, deltaPercentage: null, comparison: null },
        },
      }),
    ]));

    expect(response.summary).toBe('Profile Visits TOF is the current leader.');
    expect(response.sharedCaveats).toContain('Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.');
    expect(response.sharedCaveats).toContain('Enough for directional audience-efficiency comparison, not enough for revenue conclusions.');
    expect(response.accountDecisionSummary?.accountNarrative).toBe('Profile Visits TOF is the provisional leader.');
    expect(response.insights[0]).toEqual(expect.objectContaining({
      attributionMode: 'audience_efficiency',
      primaryDecisionMetric: 'profile visits / profile-visit cost',
      operatorAction: 'hold_budget_flat',
      proofLevel: 'directional',
      whatHappened: 'Generated 644 profile visits from 520 clicks; profile-visit cost around 0.08.',
      why: 'Strongest proven audience-efficiency signal in its comparable group.',
      action: 'Keep running. Do not scale aggressively yet.',
    }));
    expect(response.insights[0]?.why).not.toContain('Revenue impact is not reliable yet');
    expect(response.insights[0]?.whatHappened).not.toContain('ROAS is 0');
    expect(response.insights[1]?.operatorAction).toBe('recheck_in_2_days');
    expect(response.insights[1]?.action).toContain('2 more complete days');
  });

  it('cleans old ROAS copy from weak-attribution audience cards even before group roles are attached', () => {
    const response = consolidateInsightPresentation(createResponse([
      createInsight({
        comparativeState: undefined,
        campaignRole: undefined,
        whatHappened: 'ROAS is 0 ROAS. Spend is small, but clicks are building.',
        why: 'Revenue impact is not reliable yet, so this is evaluated on audience efficiency.',
      }),
    ], { accountDecisionSummary: undefined }));

    expect(response.insights[0]).toEqual(expect.objectContaining({
      attributionMode: 'audience_efficiency',
      whatHappened: 'Generated 644 profile visits from 520 clicks; profile-visit cost around 0.08.',
    }));
    expect(response.insights[0]?.whatHappened).not.toContain('ROAS is 0');
  });

  it('selects the group decision that owns the current leader, not the first group in the response', () => {
    const response = consolidateInsightPresentation(createResponse([
      createInsight({ id: 'leader-insight', entityId: 'leader-b', entityName: 'Demo traffic 3 TOF LAL 1% — Copy' }),
    ], {
      accountDecisionSummary: {
        ...createResponse([]).accountDecisionSummary!,
        currentLeaderCampaignId: 'leader-b',
        campaignRoles: [
          {
            campaignId: 'leader-b',
            campaignName: 'Demo traffic 3 TOF LAL 1% — Copy',
            comparableGroupKey: 'group-b',
            role: 'current_leader',
            comparativeState: 'provisional_leader',
            roleReason: 'Demo traffic 3 TOF is the provisional leader.',
            supportingSignals: [],
            consolidationReadiness: 'ready_to_compare',
            isCurrentLeader: true,
            isConsolidationTarget: false,
            primaryDecisionMetric: 'profile-visit cost',
            proofLevel: 'directional',
          },
        ],
        groupDecisions: [
          {
            id: 'group-a',
            label: 'Old watcher group',
            comparableGroupKey: 'group-a',
            primaryDecisionMetric: 'profile-visit cost',
            attributionMode: 'audience_efficiency',
            proofLevel: 'directional',
            provisionalLeader: { campaignId: 'watcher-a', campaignName: 'Meta Ads - Sample traffic 3 TOF LAL 1%' },
            confirmedLeader: null,
            emergingChallenger: null,
            watchers: [],
            currentAction: ['hold_budget_flat'],
            actionSummary: 'Hold the old watcher group.',
            decisionRule: 'Keep watching the old group.',
            sharedCaveats: [],
          },
          {
            id: 'group-b',
            label: 'TOF audience-growth test',
            comparableGroupKey: 'group-b',
            primaryDecisionMetric: 'profile-visit cost',
            attributionMode: 'audience_efficiency',
            proofLevel: 'directional',
            provisionalLeader: { campaignId: 'leader-b', campaignName: 'Demo traffic 3 TOF LAL 1% — Copy' },
            confirmedLeader: null,
            emergingChallenger: { campaignId: 'challenger-b', campaignName: 'Demo traffic TOF Country' },
            watchers: [{ campaignId: 'watcher-b', campaignName: 'Demo traffic Instagram TOF 4' }],
            currentAction: ['hold_budget_flat', 'recheck_in_2_days'],
            actionSummary: 'Hold budgets flat and compare after 2 complete days.',
            decisionRule: 'If the challenger keeps better profile-visit cost, move budget gradually.',
            sharedCaveats: [],
          },
        ],
      },
    }));

    expect(response.groupDecision?.label).toBe('TOF audience-growth test');
    expect(response.groupDecision?.provisionalLeader?.campaignName).toContain('Demo traffic 3 TOF');
    expect(response.accountDecisionSummary?.groupDecisions?.[1]?.sharedCaveats).toEqual(response.sharedCaveats);
  });

  it('keeps revenue-attributed accounts on ROAS, CPA, and revenue decisions', () => {
    const response = consolidateInsightPresentation(createResponse([
      createInsight({
        type: 'scaling_opportunity',
        context: {
          primaryGoal: 'profit',
          funnelType: 'ecommerce',
          attributionQuality: 'strong',
          lifecycleStage: 'stable',
          spendTier: 'medium',
          evidenceQuality: 'strong',
          recommendationStrengthCap: 'action',
          conversionQualityTier: 'purchase',
          conversionStrength: 'hard',
          deliveryStatus: 'enabled',
        },
        metrics: {
          spend: { current: 100, baseline: 90, deltaPercentage: 11.1, comparison: 'previous_window' },
          conversions: { current: 8, baseline: 5, deltaPercentage: 60, comparison: 'previous_window' },
          revenue: { current: 420, baseline: 220, deltaPercentage: 90.9, comparison: 'previous_window' },
          roas: { current: 4.2, baseline: 2.4, deltaPercentage: 75, comparison: 'previous_window' },
        },
        whatHappened: 'ROAS rose from 2.4 to 4.2.',
        why: 'This looks scale-ready for the next budget test.',
        action: 'Increase Main Campaign budget by 20%.',
      }),
    ], { accountDecisionSummary: undefined }));

    expect(response.sharedCaveats).toEqual([]);
    expect(response.insights[0]).toEqual(expect.objectContaining({
      attributionMode: 'revenue_attributed',
      primaryDecisionMetric: 'ROAS / CPA / revenue',
      operatorAction: 'scale_budget_cautiously',
      proofLevel: 'directional',
      whatHappened: 'ROAS rose from 2.4 to 4.2.',
    }));
  });

  it('keeps low-volume audience campaigns in learning without scale actions', () => {
    const response = consolidateInsightPresentation(createResponse([
      createInsight({
        type: 'early_learning',
        comparativeState: 'learning_low_volume',
        evidenceStrength: 'weak',
        decisionReadiness: 'too_early',
        context: {
          ...createInsight().context!,
          lifecycleStage: 'learning',
          evidenceQuality: 'weak',
          activeDaysInWindow: 1,
        },
      }),
    ]));

    expect(response.insights[0]).toEqual(expect.objectContaining({
      comparativeState: 'learning_low_volume',
      operatorAction: 'keep_learning_until_min_days',
      proofLevel: 'learning',
      action: 'Keep learning until it has more active days before changing budget.',
    }));
    expect(response.insights[0]?.action).not.toMatch(/scale/i);
  });
});
