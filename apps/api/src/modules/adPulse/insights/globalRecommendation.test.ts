import { buildGlobalRecommendation } from './globalRecommendation';
import type { AccountDecisionSummary } from './campaignRoleModel';
import type { DailyInsight } from './types';

function createInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'stable_performance',
    severity: 'low',
    score: 54,
    confidence: 0.72,
    evidenceStrength: 'moderate',
    decisionReadiness: 'directional',
    actionability: 'watch',
    priorityGroup: 'watch',
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Campaign 1',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'Performance stayed close to baseline.',
    why: 'No major shift stood out.',
    action: 'Keep this running.',
    ...overrides,
  };
}

describe('buildGlobalRecommendation', () => {
  it('keeps fix-first steps ahead of comparable group actions', () => {
    const decision: AccountDecisionSummary = {
      accountNarrative: 'Pause Loss Maker first before making bigger moves elsewhere. TOF Winner is the provisional leader, but treat it as secondary until the risk is handled.',
      primaryRecommendation: 'Pause Loss Maker first before making bigger moves elsewhere.',
      primaryAction: 'pause',
      currentLeaderCampaignId: 'leader',
      noClearLeaderReason: null,
      nextDecisionCondition: 'Resolve the risk first, then compare candidates again.',
      recheckInDays: null,
      sharedCaveats: ['Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'],
      supportingSignals: ['Profile visit cost is competitive at 0.42.'],
      consolidationReadiness: 'ready_to_compare',
      campaignRoles: [
        {
          campaignId: 'leader',
          campaignName: 'TOF Winner',
          comparableGroupKey: 'group-1',
          role: 'current_leader',
          comparativeState: 'provisional_leader',
          roleReason: 'TOF Winner is the provisional leader.',
          supportingSignals: ['Profile visit cost is competitive at 0.42.'],
          consolidationReadiness: 'ready_to_compare',
          isCurrentLeader: true,
          isConsolidationTarget: false,
          primaryDecisionMetric: 'profile-visit cost',
          proofLevel: 'directional',
        },
      ],
      groupDecisions: [
        {
          id: 'group-1',
          label: 'TOF audience-growth test',
          comparableGroupKey: 'group-1',
          primaryDecisionMetric: 'profile-visit cost',
          attributionMode: 'audience_efficiency',
          proofLevel: 'directional',
          provisionalLeader: { campaignId: 'leader', campaignName: 'TOF Winner' },
          confirmedLeader: null,
          emergingChallenger: { campaignId: 'challenger', campaignName: 'TOF Challenger' },
          watchers: [],
          currentAction: ['hold_budget_flat', 'recheck_in_2_days'],
          actionSummary: 'Hold budgets flat, keep TOF Winner and TOF Challenger live, and compare profile-visit cost after 2 complete days.',
          decisionRule: 'If TOF Challenger keeps better profile-visit cost for 2 complete days, compare it against TOF Winner and move budget gradually.',
          sharedCaveats: ['Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'],
        },
      ],
    };

    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [],
      accountDecisionSummary: decision,
    });

    expect(recommendation.summary).toBe('Pause Loss Maker first before making bigger moves elsewhere.');
    expect(recommendation.steps[0]).toBe('Pause Loss Maker first.');
    expect(recommendation.steps[1]).toBe('Resolve the risk first, then compare candidates again.');
    expect(recommendation.steps).toContain('Hold budgets flat, keep TOF Winner and TOF Challenger live, and compare profile-visit cost after 2 complete days.');
    expect(recommendation.steps).not.toContain('Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.');
    expect(recommendation.leadOpportunity).toBeUndefined();
  });

  it('uses the leader group for concise audience-growth plans when group decisions are not first', () => {
    const decision: AccountDecisionSummary = {
      accountNarrative: 'Demo traffic 3 TOF LAL 1% is the provisional leader. Demo traffic TOF Country is the emerging challenger.',
      primaryRecommendation: 'Hold budgets flat for now.',
      primaryAction: 'compare',
      currentLeaderCampaignId: 'leader-b',
      noClearLeaderReason: null,
      nextDecisionCondition: 'If the challenger keeps better profile-visit cost after 2 complete days, move budget gradually.',
      recheckInDays: 2,
      sharedCaveats: ['Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'],
      supportingSignals: ['516 profile visits from 448 clicks.'],
      consolidationReadiness: 'ready_to_compare',
      campaignRoles: [
        {
          campaignId: 'leader-b',
          campaignName: 'Demo traffic 3 TOF LAL 1% — Copy',
          comparableGroupKey: 'group-b',
          role: 'current_leader',
          comparativeState: 'provisional_leader',
          roleReason: 'Demo traffic 3 TOF is the provisional leader.',
          supportingSignals: ['516 profile visits from 448 clicks.'],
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
          watchers: [{ campaignId: 'watcher-b', campaignName: 'Sample traffic 3 TOF LAL 1%' }],
          currentAction: ['hold_budget_flat', 'recheck_in_2_days', 'compare_primary_kpi'],
          actionSummary: 'Hold budgets flat, keep both campaigns live, and compare profile-visit cost after 2 complete days.',
          decisionRule: 'If the challenger keeps better profile-visit cost for 2 complete days, move budget gradually.',
          sharedCaveats: [],
        },
      ],
    };

    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [],
      accountDecisionSummary: decision,
    });

    expect(recommendation.summary).toBe('TOF audience-growth test');
    expect(recommendation.steps).toEqual([
      'Hold budgets flat.',
      'Treat Demo traffic 3 TOF LAL 1% — Copy as the provisional leader.',
      'Keep Demo traffic TOF Country live as challenger for 2 complete days.',
      'If Demo traffic TOF Country still beats profile-visit cost, shift budget gradually.',
    ]);
    expect(recommendation.steps.join(' ')).not.toContain('Meta Ads - Sample traffic');
    expect(recommendation.steps.join(' ')).not.toContain('Revenue attribution is weak');
  });

  it('builds a more specific plan from mixed campaign signals', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'fix',
          type: 'wasted_spend',
          severity: 'critical',
          score: 92,
          confidence: 0.9,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'act',
          priorityGroup: 'fix_now',
          entityName: 'Retargeting',
          action: 'Pause Retargeting.',
        }),
        createInsight({
          id: 'steady',
          entityId: 'campaign-2',
          entityName: 'Brand Search',
        }),
        createInsight({
          id: 'learning',
          type: 'early_learning',
          score: 44,
          confidence: 0.41,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          priorityGroup: 'learning',
          entityId: 'campaign-3',
          entityName: 'Prospecting',
          action: 'Let this run a bit longer and recheck in 1 to 2 days.',
        }),
        createInsight({
          id: 'opportunity',
          type: 'scaling_opportunity',
          score: 78,
          confidence: 0.82,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'review',
          priorityGroup: 'opportunity',
          entityId: 'campaign-4',
          entityName: 'High Intent Search',
          action: 'Increase budget by 15%.',
        }),
      ],
    });

    expect(recommendation).toEqual({
      summary: 'Pause Retargeting first. High Intent Search is the clearest current winner.',
      steps: [
        'Pause Retargeting first.',
        'Recheck Prospecting in 2 days.',
        'Test the next budget increase on High Intent Search.',
      ],
      leadOpportunity: {
        entityName: 'High Intent Search',
        mode: 'measured_budget_test',
      },
    });
  });

  it('calls out one clear issue before rechecking many low-signal campaigns', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'fix',
          type: 'wasted_spend',
          severity: 'critical',
          score: 93,
          confidence: 0.91,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'act',
          priorityGroup: 'fix_now',
          entityName: 'Cold Prospecting',
          action: 'Pause Cold Prospecting.',
        }),
        createInsight({
          id: 'learning-1',
          type: 'early_learning',
          score: 43,
          confidence: 0.41,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          priorityGroup: 'learning',
          entityId: 'campaign-2',
          entityName: 'Creative Test 1',
        }),
        createInsight({
          id: 'learning-2',
          type: 'early_learning',
          score: 42,
          confidence: 0.39,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          priorityGroup: 'learning',
          entityId: 'campaign-3',
          entityName: 'Creative Test 2',
        }),
        createInsight({
          id: 'learning-3',
          type: 'early_learning',
          score: 41,
          confidence: 0.38,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          priorityGroup: 'learning',
          entityId: 'campaign-4',
          entityName: 'Creative Test 3',
        }),
      ],
    });

    expect(recommendation).toEqual({
      summary: 'Pause Cold Prospecting first, then recheck 3 low-signal campaigns.',
      steps: [
        'Pause Cold Prospecting first.',
        'Recheck 3 low-signal campaigns in 2 days.',
      ],
    });
  });

  it('mentions several relative winners without overstating them', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'relative-1',
          type: 'positive_spike',
          score: 74,
          confidence: 0.67,
          decisionReadiness: 'directional',
          evidenceStrength: 'moderate',
          entityName: 'Creative Refresh',
          metrics: {
            spend: { current: 95, baseline: 88, deltaPercentage: 8, comparison: 'previous_window' },
            clicks: { current: 112, baseline: 100, deltaPercentage: 12, comparison: 'previous_window' },
            conversions: { current: 5, baseline: 4, deltaPercentage: 25, comparison: 'previous_window' },
            cpa: { current: 19, baseline: 22, deltaPercentage: -13.6, comparison: 'previous_window' },
            roas: { current: 2.4, baseline: 2, deltaPercentage: 20, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'relative-2',
          type: 'stable_performance',
          score: 68,
          confidence: 0.64,
          decisionReadiness: 'directional',
          evidenceStrength: 'moderate',
          entityId: 'campaign-2',
          entityName: 'Brand Search',
          metrics: {
            spend: { current: 88, baseline: 85, deltaPercentage: 3.5, comparison: 'previous_window' },
            clicks: { current: 108, baseline: 102, deltaPercentage: 5.9, comparison: 'previous_window' },
            conversions: { current: 4, baseline: 4, deltaPercentage: 0, comparison: 'previous_window' },
            cpa: { current: 22, baseline: 24, deltaPercentage: -8.3, comparison: 'previous_window' },
            roas: { current: 2.1, baseline: 1.9, deltaPercentage: 10.5, comparison: 'previous_window' },
          },
        }),
      ],
    });

    expect(recommendation).toEqual({
      summary: 'Strongest current efficiency is Creative Refresh, with Brand Search also worth rechecking.',
      steps: [
        'Recheck Creative Refresh and Brand Search before scaling.',
      ],
      leadOpportunity: {
        entityName: 'Creative Refresh',
        mode: 'current_efficiency_winner',
      },
    });
  });

  it('stays conservative when most signals are still early', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'learning-1',
          type: 'early_learning',
          score: 42,
          confidence: 0.4,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          priorityGroup: 'learning',
          entityName: 'Launch Test 1',
          action: 'Let this run a bit longer and recheck in 1 to 2 days.',
        }),
        createInsight({
          id: 'learning-2',
          type: 'early_learning',
          entityId: 'campaign-2',
          score: 41,
          confidence: 0.39,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          priorityGroup: 'learning',
          entityName: 'Launch Test 2',
          action: 'Let this run a bit longer and recheck in 1 to 2 days.',
        }),
      ],
    });

    expect(recommendation).toEqual({
      summary: 'Keep testing, but avoid scaling until a stronger pattern forms.',
      steps: [
        'Recheck Launch Test 1 and Launch Test 2 in 2 days.',
      ],
    });
  });

  it('uses one measured budget test for a single clear winner in a weak account', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'relative-winner',
          type: 'positive_spike',
          entityName: 'Creative Refresh',
          metrics: {
            spend: { current: 65, baseline: 60, deltaPercentage: 8.3, comparison: 'previous_window' },
            clicks: { current: 72, baseline: 66, deltaPercentage: 9.1, comparison: 'previous_window' },
            conversions: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
            cpa: { current: 21.67, baseline: 30, deltaPercentage: -27.8, comparison: 'previous_window' },
            roas: { current: 1.7, baseline: 1.2, deltaPercentage: 41.7, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'weaker',
          entityId: 'campaign-2',
          entityName: 'Always On Search',
        }),
      ],
    });

    expect(recommendation).toEqual({
      summary: 'Creative Refresh is the clearest current winner, but the read is still relative.',
      steps: [
        'Use Creative Refresh for the next measured budget test.',
      ],
      leadOpportunity: {
        entityName: 'Creative Refresh',
        mode: 'measured_budget_test',
      },
    });
  });

  it('uses measured budget-test wording for softer scale candidates', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'measured',
          type: 'scaling_opportunity',
          statusLabel: 'Measured scale candidate',
          score: 77,
          confidence: 0.81,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'review',
          priorityGroup: 'opportunity',
          entityName: 'Creator Growth',
          action: 'Test a 20% budget increase on Creator Growth.',
        }),
      ],
    });

    expect(recommendation).toEqual({
      summary: 'No urgent fix stands out. Creator Growth is the clearest current winner.',
      steps: [
        'Use Creator Growth for the next measured budget test.',
      ],
      leadOpportunity: {
        entityName: 'Creator Growth',
        mode: 'measured_budget_test',
      },
    });
  });

  it('puts account-level setup issues ahead of campaign moves', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'steady',
          entityName: 'Always On Search',
        }),
        createInsight({
          id: 'opportunity',
          type: 'scaling_opportunity',
          score: 77,
          confidence: 0.81,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'review',
          priorityGroup: 'opportunity',
          entityId: 'campaign-2',
          entityName: 'Retargeting',
          action: 'Increase budget by 20%.',
        }),
      ],
      accountInsights: [
        createInsight({
          id: 'tracking',
          type: 'data_tracking_issue',
          severity: 'high',
          score: 89,
          confidence: 0.86,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'review',
          priorityGroup: 'fix_now',
          entityLevel: 'account',
          entityLabel: 'account',
          entityId: 'account-1',
          entityName: 'Growth Account',
          action: 'Review the tracking setup.',
        }),
      ],
    });

    expect(recommendation.summary).toBe('Check tracking first before making bigger campaign moves.');
    expect(recommendation.steps[0]).toBe('Check tracking before changing budgets.');
    expect(recommendation.steps).toContain('Test the next budget increase on Retargeting.');
  });

  it('keeps account-level blockers ahead of campaign fixes when both exist', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'fix',
          type: 'wasted_spend',
          severity: 'critical',
          score: 92,
          confidence: 0.9,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'act',
          priorityGroup: 'fix_now',
          entityName: 'Cold Prospecting',
          action: 'Pause Cold Prospecting.',
        }),
        createInsight({
          id: 'opportunity',
          type: 'scaling_opportunity',
          score: 78,
          confidence: 0.82,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'review',
          priorityGroup: 'opportunity',
          entityId: 'campaign-2',
          entityName: 'Retargeting',
          action: 'Increase budget by 15%.',
        }),
      ],
      accountInsights: [
        createInsight({
          id: 'tracking',
          type: 'data_tracking_issue',
          severity: 'high',
          score: 88,
          confidence: 0.86,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          actionability: 'review',
          priorityGroup: 'fix_now',
          entityLevel: 'account',
          entityLabel: 'account',
          entityId: 'account-1',
          entityName: 'Growth Account',
          action: 'Review the tracking setup.',
        }),
      ],
    });

    expect(recommendation.summary).toBe('Check tracking first before making bigger campaign moves.');
    expect(recommendation.steps).toEqual([
      'Check tracking before changing budgets.',
      'Pause Cold Prospecting first.',
      'Test the next budget increase on Retargeting.',
    ]);
  });

  it('stays measured on mixed-platform accounts when winners are still only relative', () => {
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'google-relative',
          type: 'positive_spike',
          platform: 'google',
          score: 73,
          confidence: 0.66,
          decisionReadiness: 'directional',
          evidenceStrength: 'moderate',
          entityName: 'Google Brand Search',
          metrics: {
            spend: { current: 72, baseline: 66, deltaPercentage: 9.1, comparison: 'previous_window' },
            clicks: { current: 94, baseline: 82, deltaPercentage: 14.6, comparison: 'previous_window' },
            conversions: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
            cpa: { current: 24, baseline: 33, deltaPercentage: -27.3, comparison: 'previous_window' },
            roas: { current: 1.8, baseline: 1.2, deltaPercentage: 50, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'meta-relative',
          type: 'stable_performance',
          platform: 'meta',
          score: 67,
          confidence: 0.63,
          decisionReadiness: 'directional',
          evidenceStrength: 'moderate',
          entityId: 'campaign-2',
          entityName: 'Meta Retargeting',
          metrics: {
            spend: { current: 84, baseline: 81, deltaPercentage: 3.7, comparison: 'previous_window' },
            clicks: { current: 110, baseline: 105, deltaPercentage: 4.8, comparison: 'previous_window' },
            conversions: { current: 4, baseline: 4, deltaPercentage: 0, comparison: 'previous_window' },
            cpa: { current: 21, baseline: 23, deltaPercentage: -8.7, comparison: 'previous_window' },
            roas: { current: 2.2, baseline: 2, deltaPercentage: 10, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'learning',
          type: 'early_learning',
          platform: 'meta',
          score: 42,
          confidence: 0.4,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          priorityGroup: 'learning',
          entityId: 'campaign-3',
          entityName: 'Meta Creative Test',
        }),
      ],
    });

    expect(recommendation).toEqual({
      summary: 'Keep testing, but avoid scaling until a stronger pattern forms. Strongest current efficiency is Google Brand Search.',
      steps: [
        'Recheck 1 low-signal campaign in 2 days.',
        'Keep Google Brand Search as the benchmark while more data builds.',
      ],
      leadOpportunity: {
        entityName: 'Google Brand Search',
        mode: 'current_efficiency_winner',
      },
    });
  });

  it('waits before consolidating similar TOF tests when evidence is weak', () => {
    const sharedContext = {
      primaryGoal: 'traffic' as const,
      funnelType: 'content' as const,
      attributionQuality: 'weak' as const,
      lifecycleStage: 'learning' as const,
      spendTier: 'small' as const,
      evidenceQuality: 'weak' as const,
      recommendationStrengthCap: 'monitor' as const,
      objective: 'LINK_CLICKS',
      optimizationGoal: 'PROFILE_VISITS',
      daysSinceStart: 4,
      activeDaysInWindow: 1,
      deliveryStatus: 'enabled' as const,
    };
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'tof-broad',
          type: 'early_learning',
          entityId: 'campaign-tof-broad',
          entityName: 'TOF IG Broad',
          confidence: 0.42,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          priorityGroup: 'learning',
          context: sharedContext,
          metrics: {
            spend: { current: 24, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            impressions: { current: 3200, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 80, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 18, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 1.33, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
        createInsight({
          id: 'tof-reels',
          type: 'early_learning',
          entityId: 'campaign-tof-reels',
          entityName: 'TOF Reels Traffic',
          confidence: 0.4,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          priorityGroup: 'learning',
          context: sharedContext,
          metrics: {
            spend: { current: 18, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            impressions: { current: 2600, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 60, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 11, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 1.64, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
        createInsight({
          id: 'tof-stories',
          type: 'early_learning',
          entityId: 'campaign-tof-stories',
          entityName: 'Top of Funnel Stories',
          confidence: 0.39,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          priorityGroup: 'learning',
          context: sharedContext,
          metrics: {
            spend: { current: 15, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            impressions: { current: 2100, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 48, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 7, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 2.14, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
      ],
    });

    expect(recommendation.summary).toBe('Several TOF tests are competing for similar traffic. Keep collecting data, then move budget toward the top 1-2 campaigns.');
    expect(recommendation.steps[0]).toBe('Keep collecting data across 3 similar TOF tests before consolidating; use TOF IG Broad as the benchmark.');
    expect(recommendation.steps.join(' ')).not.toMatch(/Consolidate budget toward/);
  });

  it('recommends consolidation for similar TOF tests only once evidence is moderate', () => {
    const sharedContext = {
      primaryGoal: 'audience_growth' as const,
      funnelType: 'creator' as const,
      attributionQuality: 'weak' as const,
      lifecycleStage: 'stabilizing' as const,
      spendTier: 'small' as const,
      evidenceQuality: 'moderate' as const,
      recommendationStrengthCap: 'soft_action' as const,
      objective: 'PROFILE_VISITS',
      optimizationGoal: 'PROFILE_VISITS',
      daysSinceStart: 9,
      activeDaysInWindow: 4,
      deliveryStatus: 'enabled' as const,
    };
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'tof-winner',
          type: 'positive_spike',
          entityId: 'campaign-tof-winner',
          entityName: 'TOF Profile Visits A',
          score: 74,
          confidence: 0.68,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          priorityGroup: 'watch',
          context: sharedContext,
          metrics: {
            spend: { current: 40, baseline: 35, deltaPercentage: 14.3, comparison: 'previous_window' },
            impressions: { current: 5200, baseline: 5000, deltaPercentage: 4, comparison: 'previous_window' },
            clicks: { current: 160, baseline: 140, deltaPercentage: 14.3, comparison: 'previous_window' },
            instagramProfileVisits: { current: 80, baseline: 52, deltaPercentage: 53.8, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.5, baseline: 0.67, deltaPercentage: -25.4, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'tof-middle',
          entityId: 'campaign-tof-middle',
          entityName: 'TOF Profile Visits B',
          score: 63,
          confidence: 0.61,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: sharedContext,
          metrics: {
            spend: { current: 36, baseline: 34, deltaPercentage: 5.9, comparison: 'previous_window' },
            impressions: { current: 4800, baseline: 4700, deltaPercentage: 2.1, comparison: 'previous_window' },
            clicks: { current: 118, baseline: 110, deltaPercentage: 7.3, comparison: 'previous_window' },
            instagramProfileVisits: { current: 40, baseline: 38, deltaPercentage: 5.3, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.9, baseline: 0.89, deltaPercentage: 1.1, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'tof-weak',
          type: 'early_learning',
          entityId: 'campaign-tof-weak',
          entityName: 'TOF Profile Visits C',
          score: 45,
          confidence: 0.43,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          priorityGroup: 'learning',
          context: {
            ...sharedContext,
            evidenceQuality: 'weak',
            lifecycleStage: 'learning',
            activeDaysInWindow: 1,
          },
          metrics: {
            spend: { current: 14, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            impressions: { current: 900, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 19, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 4, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 3.5, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
      ],
    });

    expect(recommendation.summary).toBe('Consolidation candidate: TOF Profile Visits A has stronger profile-visit efficiency than similar TOF tests.');
    expect(recommendation.steps).toContain('Consolidate budget toward TOF Profile Visits A; keep TOF Profile Visits C capped until volume improves.');
    expect(recommendation.steps.join(' ')).not.toContain('benchmark while more data builds');
  });

  it('does not consolidate campaigns with different traffic KPI targets', () => {
    const sharedContext = {
      primaryGoal: 'traffic' as const,
      funnelType: 'content' as const,
      attributionQuality: 'weak' as const,
      lifecycleStage: 'stabilizing' as const,
      spendTier: 'small' as const,
      evidenceQuality: 'moderate' as const,
      recommendationStrengthCap: 'soft_action' as const,
      objective: 'LINK_CLICKS',
      optimizationGoal: 'LINK_CLICKS',
      daysSinceStart: 8,
      activeDaysInWindow: 4,
      deliveryStatus: 'enabled' as const,
    };
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'tof-profile-a',
          type: 'positive_spike',
          entityId: 'campaign-tof-profile-a',
          entityName: 'TOF Broad A',
          score: 72,
          confidence: 0.68,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: { ...sharedContext, optimizationGoal: 'PROFILE_VISITS' },
          metrics: {
            spend: { current: 30, baseline: 24, deltaPercentage: 25, comparison: 'previous_window' },
            impressions: { current: 4200, baseline: 3900, deltaPercentage: 7.7, comparison: 'previous_window' },
            clicks: { current: 120, baseline: 95, deltaPercentage: 26.3, comparison: 'previous_window' },
            instagramProfileVisits: { current: 60, baseline: 40, deltaPercentage: 50, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.5, baseline: 0.6, deltaPercentage: -16.7, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'tof-profile-b',
          entityId: 'campaign-tof-profile-b',
          entityName: 'TOF Broad B',
          score: 66,
          confidence: 0.62,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: { ...sharedContext, optimizationGoal: 'PROFILE_VISITS' },
          metrics: {
            spend: { current: 28, baseline: 26, deltaPercentage: 7.7, comparison: 'previous_window' },
            impressions: { current: 3900, baseline: 3800, deltaPercentage: 2.6, comparison: 'previous_window' },
            clicks: { current: 100, baseline: 92, deltaPercentage: 8.7, comparison: 'previous_window' },
            instagramProfileVisits: { current: 42, baseline: 36, deltaPercentage: 16.7, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.67, baseline: 0.72, deltaPercentage: -6.9, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'tof-clicks',
          entityId: 'campaign-tof-clicks',
          entityName: 'TOF Broad C',
          score: 64,
          confidence: 0.6,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: sharedContext,
          metrics: {
            spend: { current: 26, baseline: 24, deltaPercentage: 8.3, comparison: 'previous_window' },
            impressions: { current: 4400, baseline: 4300, deltaPercentage: 2.3, comparison: 'previous_window' },
            clicks: { current: 140, baseline: 120, deltaPercentage: 16.7, comparison: 'previous_window' },
            cpc: { current: 0.19, baseline: 0.2, deltaPercentage: -5, comparison: 'previous_window' },
          },
        }),
      ],
    });

    expect(recommendation.summary).not.toContain('Consolidation candidate');
    expect(recommendation.steps.join(' ')).not.toMatch(/consolidat/i);
  });

  it('does not consolidate inactive or far-apart TOF tests', () => {
    const sharedContext = {
      primaryGoal: 'audience_growth' as const,
      funnelType: 'creator' as const,
      attributionQuality: 'weak' as const,
      lifecycleStage: 'stabilizing' as const,
      spendTier: 'small' as const,
      evidenceQuality: 'moderate' as const,
      recommendationStrengthCap: 'soft_action' as const,
      objective: 'PROFILE_VISITS',
      optimizationGoal: 'PROFILE_VISITS',
      activeDaysInWindow: 4,
      deliveryStatus: 'enabled' as const,
    };
    const recommendation = buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'tof-current-a',
          entityId: 'campaign-tof-current-a',
          entityName: 'TOF Profile Visits A',
          score: 70,
          confidence: 0.66,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: { ...sharedContext, daysSinceStart: 8 },
          metrics: {
            spend: { current: 34, baseline: 30, deltaPercentage: 13.3, comparison: 'previous_window' },
            impressions: { current: 4500, baseline: 4300, deltaPercentage: 4.7, comparison: 'previous_window' },
            clicks: { current: 130, baseline: 116, deltaPercentage: 12.1, comparison: 'previous_window' },
            instagramProfileVisits: { current: 54, baseline: 44, deltaPercentage: 22.7, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.63, baseline: 0.68, deltaPercentage: -7.4, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'tof-current-b',
          entityId: 'campaign-tof-current-b',
          entityName: 'TOF Profile Visits B',
          score: 65,
          confidence: 0.61,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: { ...sharedContext, daysSinceStart: 10 },
          metrics: {
            spend: { current: 32, baseline: 30, deltaPercentage: 6.7, comparison: 'previous_window' },
            impressions: { current: 4200, baseline: 4100, deltaPercentage: 2.4, comparison: 'previous_window' },
            clicks: { current: 118, baseline: 110, deltaPercentage: 7.3, comparison: 'previous_window' },
            instagramProfileVisits: { current: 40, baseline: 36, deltaPercentage: 11.1, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.8, baseline: 0.83, deltaPercentage: -3.6, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'tof-paused',
          entityId: 'campaign-tof-paused',
          entityName: 'TOF Profile Visits Paused',
          score: 63,
          confidence: 0.6,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: { ...sharedContext, daysSinceStart: 9, deliveryStatus: 'paused' as const },
          metrics: {
            spend: { current: 30, baseline: 29, deltaPercentage: 3.4, comparison: 'previous_window' },
            impressions: { current: 4000, baseline: 3900, deltaPercentage: 2.6, comparison: 'previous_window' },
            clicks: { current: 112, baseline: 108, deltaPercentage: 3.7, comparison: 'previous_window' },
            instagramProfileVisits: { current: 35, baseline: 34, deltaPercentage: 2.9, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.86, baseline: 0.85, deltaPercentage: 1.2, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'tof-old',
          entityId: 'campaign-tof-old',
          entityName: 'TOF Profile Visits Old',
          score: 62,
          confidence: 0.59,
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: { ...sharedContext, daysSinceStart: 35 },
          metrics: {
            spend: { current: 31, baseline: 30, deltaPercentage: 3.3, comparison: 'previous_window' },
            impressions: { current: 4100, baseline: 4000, deltaPercentage: 2.5, comparison: 'previous_window' },
            clicks: { current: 116, baseline: 110, deltaPercentage: 5.5, comparison: 'previous_window' },
            instagramProfileVisits: { current: 38, baseline: 35, deltaPercentage: 8.6, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.82, baseline: 0.86, deltaPercentage: -4.7, comparison: 'previous_window' },
          },
        }),
      ],
    });

    expect(recommendation.summary).not.toContain('Consolidation candidate');
    expect(recommendation.steps.join(' ')).not.toMatch(/consolidat/i);
  });
});
