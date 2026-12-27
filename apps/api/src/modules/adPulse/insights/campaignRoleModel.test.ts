import { buildCampaignRoleModel } from './campaignRoleModel';
import type { DailyInsight } from './types';

function createInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'positive_spike',
    severity: 'low',
    score: 60,
    confidence: 0.64,
    evidenceStrength: 'moderate',
    decisionReadiness: 'directional',
    actionability: 'review',
    priorityGroup: 'watch',
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'TOF Profile Visits A',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'Profile visits improved.',
    why: 'Profile visit cost is ahead of peers.',
    action: 'Keep this running.',
    context: {
      primaryGoal: 'audience_growth',
      funnelType: 'creator',
      attributionQuality: 'weak',
      lifecycleStage: 'stabilizing',
      spendTier: 'small',
      evidenceQuality: 'moderate',
      recommendationStrengthCap: 'soft_action',
      objective: 'PROFILE_VISITS',
      optimizationGoal: 'PROFILE_VISITS',
      daysSinceStart: 8,
      activeDaysInWindow: 4,
      conversionQualityTier: 'profile_visit',
      conversionStrength: 'soft',
      deliveryStatus: 'enabled',
    },
    metrics: {
      spend: { current: 40, baseline: 35, deltaPercentage: 14.3, comparison: 'previous_window' },
      impressions: { current: 5200, baseline: 5000, deltaPercentage: 4, comparison: 'previous_window' },
      clicks: { current: 160, baseline: 140, deltaPercentage: 14.3, comparison: 'previous_window' },
      instagramProfileVisits: { current: 80, baseline: 52, deltaPercentage: 53.8, comparison: 'previous_window' },
      costPerInstagramProfileVisit: { current: 0.5, baseline: 0.67, deltaPercentage: -25.4, comparison: 'previous_window' },
    },
    ...overrides,
  };
}

describe('campaign role model', () => {
  it('treats a low-spend best profile-visit cost as an emerging challenger, not the budget target', () => {
    const decision = buildCampaignRoleModel({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'cheap-low-spend',
          entityId: 'cheap-low-spend',
          entityName: 'TOF Cheap New Test',
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          context: {
            ...createInsight().context!,
            lifecycleStage: 'learning',
            evidenceQuality: 'weak',
            activeDaysInWindow: 1,
          },
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 12, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 120, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 80, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.15, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
        createInsight({
          id: 'established-a',
          entityId: 'established-a',
          entityName: 'TOF Established A',
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 60, baseline: 55, deltaPercentage: 9.1, comparison: 'previous_window' },
            instagramProfileVisits: { current: 120, baseline: 100, deltaPercentage: 20, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.5, baseline: 0.55, deltaPercentage: -9.1, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'established-b',
          entityId: 'established-b',
          entityName: 'TOF Established B',
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 55, baseline: 52, deltaPercentage: 5.8, comparison: 'previous_window' },
            instagramProfileVisits: { current: 100, baseline: 95, deltaPercentage: 5.3, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.55, baseline: 0.55, deltaPercentage: 0, comparison: 'previous_window' },
          },
        }),
      ],
    });

    const cheapRole = decision.campaignRoles.find((role) => role.campaignId === 'cheap-low-spend');

    expect(cheapRole?.role).toBe('emerging_candidate');
    expect(cheapRole?.comparativeState).toBe('emerging_challenger');
    expect(cheapRole?.isCurrentLeader).toBe(false);
    expect(cheapRole?.isConsolidationTarget).toBe(false);
    expect(decision.currentLeaderCampaignId).toBe('established-a');
    expect(decision.campaignRoles.find((role) => role.campaignId === 'established-a')?.comparativeState).toBe('provisional_leader');
    expect(decision.primaryRecommendation).not.toMatch(/consolidate budget toward/i);
  });

  it('allows only one current leader or returns no clear leader for mixed TOF signals', () => {
    const decision = buildCampaignRoleModel({
      hasFreshData: true,
      campaignInsights: [
        createInsight({ id: 'a', entityId: 'a', entityName: 'TOF Profile Visits A' }),
        createInsight({
          id: 'b',
          entityId: 'b',
          entityName: 'TOF Profile Visits B',
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 42, baseline: 40, deltaPercentage: 5, comparison: 'previous_window' },
            instagramProfileVisits: { current: 78, baseline: 70, deltaPercentage: 11.4, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.54, baseline: 0.57, deltaPercentage: -5.3, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'c',
          entityId: 'c',
          entityName: 'TOF Profile Visits C',
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 38, baseline: 36, deltaPercentage: 5.6, comparison: 'previous_window' },
            instagramProfileVisits: { current: 70, baseline: 65, deltaPercentage: 7.7, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.54, baseline: 0.55, deltaPercentage: -1.8, comparison: 'previous_window' },
          },
        }),
      ],
    });

    const currentLeaders = decision.campaignRoles.filter((role) => role.role === 'current_leader');

    expect(currentLeaders).toHaveLength(0);
    expect(decision.currentLeaderCampaignId).toBeNull();
    expect(decision.noClearLeaderReason).toMatch(/no campaign|no clear|no campaign has/i);
    expect(decision.primaryRecommendation).not.toMatch(/consolidate budget toward/i);
  });

  it('keeps consolidation staged when comparable tests are too early', () => {
    const decision = buildCampaignRoleModel({
      hasFreshData: true,
      campaignInsights: [
        createInsight({ id: 'a', entityId: 'a', entityName: 'TOF Early A', evidenceStrength: 'weak', decisionReadiness: 'too_early', context: { ...createInsight().context!, lifecycleStage: 'learning', evidenceQuality: 'weak', activeDaysInWindow: 1 } }),
        createInsight({ id: 'b', entityId: 'b', entityName: 'TOF Early B', evidenceStrength: 'weak', decisionReadiness: 'too_early', context: { ...createInsight().context!, lifecycleStage: 'learning', evidenceQuality: 'weak', activeDaysInWindow: 1 } }),
        createInsight({ id: 'c', entityId: 'c', entityName: 'TOF Early C', evidenceStrength: 'weak', decisionReadiness: 'too_early', context: { ...createInsight().context!, lifecycleStage: 'learning', evidenceQuality: 'weak', activeDaysInWindow: 1 } }),
      ],
    });

    expect(decision.consolidationReadiness).toBe('too_early');
    expect(decision.nextDecisionCondition).toBe('Several TOF tests are comparable, but it is too early to consolidate.');
    expect(decision.primaryRecommendation).not.toMatch(/consolidate budget toward/i);
  });

  it('uses explicit evidence thresholds for account-level recheck conditions', () => {
    const decision = buildCampaignRoleModel({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'weak-fix',
          type: 'wasted_spend',
          entityId: 'weak-fix',
          entityName: 'Retargeting Test',
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          priorityGroup: 'fix_now',
          action: 'Pause Retargeting Test.',
          context: {
            ...createInsight().context!,
            primaryGoal: 'purchases',
            funnelType: 'direct_response',
            attributionQuality: 'partial',
            lifecycleStage: 'learning',
            evidenceQuality: 'weak',
            activeDaysInWindow: 1,
            conversionStrength: 'hard',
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
        }),
      ],
    });

    expect(decision.primaryRecommendation).toBe('Pause Retargeting Test first before making bigger moves elsewhere.');
    expect(decision.nextDecisionCondition).toBe('This range needs at least 3 active days and either 40 clicks or 3 purchase-quality results before this recommendation should be treated as firm. Current gap: 2 more active days and either 32 more clicks or 3 more purchase-quality results.');
  });

  it('selects one ready consolidation leader consistently', () => {
    const strongContext = {
      ...createInsight().context!,
      lifecycleStage: 'stable' as const,
      evidenceQuality: 'strong' as const,
      activeDaysInWindow: 8,
    };
    const decision = buildCampaignRoleModel({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'winner',
          entityId: 'winner',
          entityName: 'TOF Sustained Winner',
          confidence: 0.86,
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          context: strongContext,
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 90, baseline: 80, deltaPercentage: 12.5, comparison: 'previous_window' },
            clicks: { current: 300, baseline: 260, deltaPercentage: 15.4, comparison: 'previous_window' },
            instagramProfileVisits: { current: 300, baseline: 250, deltaPercentage: 20, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.3, baseline: 0.32, deltaPercentage: -6.3, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'peer-a',
          entityId: 'peer-a',
          entityName: 'TOF Peer A',
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          context: strongContext,
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 90, baseline: 85, deltaPercentage: 5.9, comparison: 'previous_window' },
            instagramProfileVisits: { current: 150, baseline: 140, deltaPercentage: 7.1, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.6, baseline: 0.61, deltaPercentage: -1.6, comparison: 'previous_window' },
          },
        }),
        createInsight({
          id: 'peer-b',
          entityId: 'peer-b',
          entityName: 'TOF Peer B',
          evidenceStrength: 'strong',
          decisionReadiness: 'actionable',
          context: strongContext,
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 85, baseline: 80, deltaPercentage: 6.3, comparison: 'previous_window' },
            instagramProfileVisits: { current: 130, baseline: 120, deltaPercentage: 8.3, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.65, baseline: 0.67, deltaPercentage: -3, comparison: 'previous_window' },
          },
        }),
      ],
    });

    expect(decision.consolidationReadiness).toBe('ready_to_consolidate');
    expect(decision.currentLeaderCampaignId).toBe('winner');
    expect(decision.campaignRoles.filter((role) => role.role === 'current_leader')).toHaveLength(1);
    expect(decision.campaignRoles.find((role) => role.campaignId === 'winner')?.isConsolidationTarget).toBe(true);
    expect(decision.campaignRoles.find((role) => role.campaignId === 'winner')?.comparativeState).toBe('confirmed_leader');
    expect(decision.accountNarrative).toContain('TOF Sustained Winner');
    expect(decision.primaryRecommendation).toContain('TOF Sustained Winner');
  });

  it('keeps a proven profile-visit leader provisional when a cheaper challenger needs more proof', () => {
    const provenContext = {
      ...createInsight().context!,
      lifecycleStage: 'stabilizing' as const,
      evidenceQuality: 'moderate' as const,
      activeDaysInWindow: 4,
      daysSinceStart: 7,
    };
    const challengerContext = {
      ...createInsight().context!,
      lifecycleStage: 'learning' as const,
      evidenceQuality: 'weak' as const,
      activeDaysInWindow: 1,
      daysSinceStart: 2,
    };
    const decision = buildCampaignRoleModel({
      hasFreshData: true,
      campaignInsights: [
        createInsight({
          id: 'leader',
          entityId: 'leader',
          entityName: 'Demo traffic Instagram TOF 4',
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: provenContext,
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 54.71, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 520, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 644, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.08, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
        createInsight({
          id: 'challenger',
          entityId: 'challenger',
          entityName: 'Demo traffic TOF Country',
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          context: challengerContext,
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 12, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 220, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 210, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.06, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
        createInsight({
          id: 'watcher',
          entityId: 'watcher',
          entityName: 'Sample traffic 3 TOF LAL 1%',
          evidenceStrength: 'moderate',
          decisionReadiness: 'directional',
          context: provenContext,
          metrics: {
            ...createInsight().metrics!,
            spend: { current: 48, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            clicks: { current: 420, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            instagramProfileVisits: { current: 400, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
            costPerInstagramProfileVisit: { current: 0.12, baseline: null, deltaPercentage: null, comparison: null },
          },
        }),
      ],
    });

    const leaderRole = decision.campaignRoles.find((role) => role.campaignId === 'leader');
    const challengerRole = decision.campaignRoles.find((role) => role.campaignId === 'challenger');
    const groupDecision = decision.groupDecisions?.[0];

    expect(leaderRole?.comparativeState).toBe('provisional_leader');
    expect(challengerRole?.comparativeState).toBe('emerging_challenger');
    expect(decision.accountNarrative).toContain('provisional leader');
    expect(decision.accountNarrative).toContain('emerging challenger');
    expect(decision.primaryRecommendation).toContain('Hold budgets flat');
    expect(decision.nextDecisionCondition).toContain('2 more complete days');
    expect(groupDecision).toEqual(expect.objectContaining({
      label: 'TOF audience-growth test',
      primaryDecisionMetric: 'profile-visit cost',
      provisionalLeader: { campaignId: 'leader', campaignName: 'Demo traffic Instagram TOF 4' },
      emergingChallenger: { campaignId: 'challenger', campaignName: 'Demo traffic TOF Country' },
      currentAction: expect.arrayContaining(['hold_budget_flat', 'recheck_in_2_days', 'compare_primary_kpi', 'do_not_scale_yet']),
    }));
    expect(groupDecision?.decisionRule).toContain('move budget gradually');
    expect(decision.sharedCaveats).toContain('Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.');
  });
});
