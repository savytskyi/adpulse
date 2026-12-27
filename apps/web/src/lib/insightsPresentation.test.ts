import { describe, expect, it } from 'vitest';
import {
  buildAccountSynthesis,
  buildActionCenterInsights,
  buildInsightCardAction,
  buildInsightCoverageLabel,
  buildInsightEvidenceSummary,
  buildInsightReportHref,
  buildInsightFreshnessLabel,
  formatInsightScope,
  getInsightConfidencePresentation,
  rankInsights,
} from './insightsPresentation';
import type { AccountDecisionSummary, InsightItem } from './types';

function createInsight(overrides: Partial<InsightItem> = {}): InsightItem {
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
    observedAt: '2026-04-10',
    externalAccountId: 'ext-1',
    currency: 'USD',
    whatHappened: 'Spend rose with no conversions.',
    why: 'Traffic is not converting.',
    action: 'Pause this campaign.',
    metrics: {
      spend: { current: 120, baseline: 80, deltaPercentage: 50, comparison: 'previous_window' },
      conversions: { current: 0, baseline: 3, deltaPercentage: -100, comparison: 'previous_window' },
    },
    ...overrides,
  };
}

describe('insightsPresentation', () => {
  it('ranks insights by score first, then confidence, then severity, then recency', () => {
    const highestSeverityTieBreaker = createInsight({ id: 'high-severity', score: 70, confidence: 0.7, severity: 'high' });
    const lowerSeverityTieBreaker = createInsight({ id: 'low-severity', score: 70, confidence: 0.7, severity: 'medium' });
    const higherConfidence = createInsight({ id: 'higher-confidence', score: 70, confidence: 0.8, severity: 'low' });
    const highestScore = createInsight({ id: 'highest-score', score: 95, confidence: 0.2, severity: 'low' });
    const newerObserved = createInsight({ id: 'newer-observed', score: 70, confidence: 0.7, severity: 'medium', observedAt: '2026-04-11' });

    expect(rankInsights([lowerSeverityTieBreaker, highestSeverityTieBreaker, higherConfidence, highestScore, newerObserved]).map((insight) => insight.id)).toEqual([
      'highest-score',
      'higher-confidence',
      'high-severity',
      'newer-observed',
      'low-severity',
    ]);
  });

  it('uses backend priority scores when they are present', () => {
    const learning = createInsight({
      id: 'learning',
      type: 'early_learning',
      entityId: 'campaign-learning',
      score: 95,
      priority: {
        score: 18,
        tier: 'learning',
        tierLabel: 'Learning',
        confidenceLevel: 'low',
        confidenceLabel: 'Low recommendation confidence',
        summary: 'Low recommendation confidence, still gathering data',
        explanation: 'Ranked lower because the campaign is still learning and the sample is still limited.',
        reasons: ['Still learning', 'Low recommendation confidence'],
      },
    });
    const wasting = createInsight({
      id: 'wasting',
      type: 'wasted_spend',
      entityId: 'campaign-wasting',
      score: 40,
      priority: {
        score: 96,
        tier: 'fix_now',
        tierLabel: 'Fix now',
        confidenceLevel: 'high',
        confidenceLabel: 'High recommendation confidence',
        summary: 'High spend + no conversions',
        explanation: 'Priority is highest because spend is high, no conversions have landed yet, and the data behind this is strong.',
        reasons: ['High spend', 'No conversions', 'High recommendation confidence'],
      },
    });

    expect(rankInsights([learning, wasting]).map((insight) => insight.id)).toEqual(['wasting', 'learning']);
    expect(buildActionCenterInsights([learning, wasting]).map((insight) => insight.id)).toEqual(['wasting', 'learning']);
  });

  it('keeps urgent actionable fixes ahead of high-scoring growth or watch items in the action center', () => {
    const grow = createInsight({ id: 'grow', type: 'scaling_opportunity', severity: 'medium', entityId: 'campaign-grow', score: 95, confidence: 0.92, actionability: 'review', decisionReadiness: 'directional' });
    const watch = createInsight({ id: 'watch', type: 'stable_performance', severity: 'low', entityId: 'campaign-watch', score: 88, confidence: 0.9, actionability: 'watch', decisionReadiness: 'too_early' });
    const fix = createInsight({ id: 'fix', type: 'wasted_spend', severity: 'high', score: 41, confidence: 0.8, actionability: 'act', decisionReadiness: 'actionable' });

    expect(buildActionCenterInsights([grow, watch, fix]).map((insight) => insight.id)).toEqual(['fix', 'grow', 'watch']);
  });

  it('treats metadata-missing growth insights as lower-priority than real fixes', () => {
    const grow = createInsight({
      id: 'grow',
      type: 'scaling_opportunity',
      severity: 'medium',
      entityId: 'campaign-grow',
      score: 95,
      confidence: 0.95,
      actionability: undefined,
      decisionReadiness: undefined,
    });
    const fix = createInsight({
      id: 'fix',
      type: 'performance_drop',
      severity: 'medium',
      score: 72,
      confidence: 0.7,
      actionability: 'review',
      decisionReadiness: 'directional',
    });

    expect(buildActionCenterInsights([grow, fix]).map((insight) => insight.id)).toEqual(['fix', 'grow']);
  });

  it('uses actionability only after stronger signals tie in the action center', () => {
    const fix = createInsight({ id: 'fix', type: 'wasted_spend', score: 80, confidence: 0.75, severity: 'high', observedAt: '2026-04-10' });
    const drop = createInsight({ id: 'drop', type: 'performance_drop', entityId: 'campaign-drop', score: 80, confidence: 0.75, severity: 'high', observedAt: '2026-04-10' });

    expect(buildActionCenterInsights([drop, fix]).map((insight) => insight.id)).toEqual(['fix', 'drop']);
  });

  it('keeps provisional too-early items below actionable fixes', () => {
    const provisional = createInsight({
      id: 'provisional',
      type: 'early_learning',
      severity: 'high',
      entityId: 'campaign-provisional',
      score: 92,
      confidence: 0.9,
      actionability: 'watch',
      decisionReadiness: 'too_early',
      isProvisional: true,
    });
    const actionable = createInsight({
      id: 'actionable',
      type: 'funnel_mismatch',
      severity: 'medium',
      score: 70,
      confidence: 0.7,
      actionability: 'review',
      decisionReadiness: 'directional',
    });

    expect(buildActionCenterInsights([provisional, actionable]).map((insight) => insight.id)).toEqual(['actionable', 'provisional']);
  });

  it('lets lag-softened metadata push provisional post-click issues below real fixes', () => {
    const lagSoftened = createInsight({
      id: 'lag-softened',
      type: 'funnel_mismatch',
      entityId: 'campaign-lag-softened',
      score: 96,
      confidence: 0.95,
      severity: 'high',
      actionability: 'watch',
      decisionReadiness: 'too_early',
      evidenceStrength: 'weak',
      isProvisional: true,
    });
    const fix = createInsight({
      id: 'fix',
      type: 'traffic_quality_issue',
      score: 72,
      confidence: 0.7,
      severity: 'medium',
      actionability: 'review',
      decisionReadiness: 'directional',
      evidenceStrength: 'moderate',
    });

    expect(buildActionCenterInsights([lagSoftened, fix]).map((insight) => insight.id)).toEqual(['fix', 'lag-softened']);
  });

  it('keeps worsened change markers in the fix-first bucket', () => {
    const marker = createInsight({
      id: 'marker',
      type: 'change_worsened',
      entityId: 'campaign-marker',
      score: 88,
      severity: 'high',
      action: 'Roll back this change first.',
    });
    const watch = createInsight({
      id: 'watch',
      type: 'stable_performance',
      score: 95,
      severity: 'low',
    });

    expect(buildActionCenterInsights([watch, marker]).map((insight) => insight.id)).toEqual(['marker', 'watch']);
  });

  it('keeps one campaign-family representative in the action center when parent and child insights overlap', () => {
    const campaign = createInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Retargeting',
      type: 'wasted_spend',
      score: 90,
    });
    const adGroup = createInsight({
      id: 'ad-group',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityId: 'ad-group-1',
      entityName: 'Warm Audience',
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Retargeting',
      type: 'early_learning',
      isProvisional: true,
      score: 97,
    });
    const opportunity = createInsight({
      id: 'opportunity',
      type: 'scaling_opportunity',
      severity: 'medium',
      entityId: 'campaign-2',
      entityName: 'Brand Search',
      score: 84,
    });

    expect(buildActionCenterInsights([campaign, adGroup, opportunity]).map((insight) => insight.id)).toEqual(['campaign', 'opportunity']);
  });

  it('shows a child insight in the action center when it is the clearly stronger signal for the campaign', () => {
    const campaign = createInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Retargeting',
      metrics: {
        conversions: { current: 5, baseline: 4, deltaPercentage: 25, comparison: 'previous_window' },
        spend: { current: 72, baseline: 70, deltaPercentage: 2.9, comparison: 'previous_window' },
      },
      type: 'scaling_opportunity',
      severity: 'medium',
      score: 72,
    });
    const adGroup = createInsight({
      id: 'ad-group',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityId: 'ad-group-1',
      entityName: 'Warm Audience',
      metrics: {
        conversions: { current: 0, baseline: 2, deltaPercentage: -100, comparison: 'previous_window' },
        spend: { current: 160, baseline: 82, deltaPercentage: 95.1, comparison: 'previous_window' },
      },
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Retargeting',
      type: 'wasted_spend',
      score: 92,
    });

    expect(buildActionCenterInsights([campaign, adGroup]).map((insight) => insight.id)).toEqual(['ad-group']);
  });

  it('keeps the campaign insight when the only child mirrors its metrics', () => {
    const mirroredMetrics = {
      costPerInstagramProfileVisit: { current: 0.19, baseline: 0.09, deltaPercentage: 111, comparison: 'previous_window' as const },
      instagramProfileVisits: { current: 94, baseline: 520, deltaPercentage: -81.9, comparison: 'previous_window' as const },
      spend: { current: 17.86, baseline: 46.8, deltaPercentage: -61.8, comparison: 'previous_window' as const },
    };
    const campaign = createInsight({
      id: 'campaign-rollup',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Demo traffic 3 TOF LAL 1%',
      metrics: mirroredMetrics,
      priorityGroup: 'watch',
      score: 72,
      type: 'stable_performance',
    });
    const adGroup = createInsight({
      id: 'adset-rollup',
      entityLevel: 'adset',
      entityLabel: 'ad set',
      entityId: 'adset-1',
      entityName: 'LAL 1% customers',
      metrics: mirroredMetrics,
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Demo traffic 3 TOF LAL 1%',
      priorityGroup: 'fix_now',
      score: 98,
      type: 'performance_drop',
    });

    expect(buildActionCenterInsights([campaign, adGroup]).map((insight) => insight.id)).toEqual(['campaign-rollup']);
  });

  it('does not group parent-name fallback matches across different accounts', () => {
    const mirroredMetrics = {
      costPerInstagramProfileVisit: { current: 0.19, baseline: 0.09, deltaPercentage: 111, comparison: 'previous_window' as const },
      instagramProfileVisits: { current: 94, baseline: 520, deltaPercentage: -81.9, comparison: 'previous_window' as const },
      spend: { current: 17.86, baseline: 46.8, deltaPercentage: -61.8, comparison: 'previous_window' as const },
    };
    const campaign = createInsight({
      id: 'campaign-rollup',
      accountId: 'account-1',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Shared Campaign Name',
      externalAccountId: 'ext-1',
      metrics: mirroredMetrics,
      priorityGroup: 'watch',
      score: 72,
      type: 'stable_performance',
    });
    const adGroup = createInsight({
      id: 'adset-other-account',
      accountId: 'account-2',
      entityLevel: 'adset',
      entityLabel: 'ad set',
      entityId: 'adset-1',
      entityName: 'Only Ad Set',
      externalAccountId: 'ext-2',
      metrics: mirroredMetrics,
      parentCampaignId: null,
      parentCampaignName: 'Shared Campaign Name',
      priorityGroup: 'fix_now',
      score: 98,
      type: 'performance_drop',
    });

    expect(new Set(buildActionCenterInsights([campaign, adGroup]).map((insight) => insight.id))).toEqual(new Set(['campaign-rollup', 'adset-other-account']));
  });

  it('requires same-tier child insights to be materially stronger before replacing the campaign insight', () => {
    const campaign = createInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Retargeting',
      metrics: {
        clicks: { current: 220, baseline: 200, deltaPercentage: 10, comparison: 'previous_window' },
        spend: { current: 80, baseline: 78, deltaPercentage: 2.6, comparison: 'previous_window' },
      },
      type: 'wasted_spend',
      severity: 'high',
      score: 80,
    });
    const nearlyTiedAdGroup = createInsight({
      id: 'nearly-tied-ad-group',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityId: 'ad-group-1',
      entityName: 'Warm Audience',
      metrics: {
        clicks: { current: 45, baseline: 100, deltaPercentage: -55, comparison: 'previous_window' },
        spend: { current: 55, baseline: 40, deltaPercentage: 37.5, comparison: 'previous_window' },
      },
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Retargeting',
      type: 'performance_drop',
      severity: 'high',
      score: 91,
    });
    const clearlyStrongerAdGroup = createInsight({
      ...nearlyTiedAdGroup,
      id: 'clearly-stronger-ad-group',
      score: 92,
    });

    expect(buildActionCenterInsights([campaign, nearlyTiedAdGroup]).map((insight) => insight.id)).toEqual(['campaign']);
    expect(buildActionCenterInsights([campaign, clearlyStrongerAdGroup]).map((insight) => insight.id)).toEqual(['clearly-stronger-ad-group']);
  });

  it('formats human-readable scope labels and only shows account context when requested', () => {
    const campaignInsight = createInsight();
    const accountInsight = createInsight({ entityLevel: 'account', entityLabel: 'account', entityName: 'Growth Account' });
    const adGroupInsight = createInsight({
      platform: 'google',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityId: 'ad-group-1',
      entityName: 'Brand Group',
      parentCampaignId: 'campaign-2',
      parentCampaignName: 'Search Campaign',
    });

    expect(formatInsightScope(campaignInsight)).toBe('Meta Ads - Retargeting campaign');
    expect(formatInsightScope(campaignInsight, { showAccountContext: true })).toBe('Meta Ads - Growth Account - Retargeting campaign');
    expect(formatInsightScope(accountInsight)).toBe('Meta Ads - Growth Account');
    expect(formatInsightScope(adGroupInsight)).toBe('Google Ads - Search Campaign - Brand Group ad group');
  });

  it('keeps ROAS out of primary numbers for weak-attribution audience reads', () => {
    const audienceInsight = createInsight({
      type: 'stable_performance',
      severity: 'low',
      context: {
        primaryGoal: 'audience_growth',
        funnelType: 'creator',
        attributionQuality: 'weak',
        lifecycleStage: 'stabilizing',
        spendTier: 'small',
        evidenceQuality: 'moderate',
        recommendationStrengthCap: 'soft_action',
      },
      narrative: {
        entityId: 'campaign-1',
        entityName: 'Retargeting',
        mainDiagnosis: 'Retargeting is building audience.',
        supportingSignals: ['ROAS is 0', 'Profile visits rose 40%', 'Cost per profile visit improved 20%'],
        primaryAction: 'Keep this running.',
        confidence: 0.72,
        estimatedImpact: null,
        explanation: 'ROAS is 0, but profile visits are building.',
        suppressedInsightIds: [],
      },
      metrics: {
        roas: { current: 0, baseline: 0, deltaPercentage: 0, comparison: 'previous_window' },
        instagramProfileVisits: { current: 84, baseline: 60, deltaPercentage: 40, comparison: 'previous_window' },
        costPerInstagramProfileVisit: { current: 0.42, baseline: 0.53, deltaPercentage: -20.8, comparison: 'previous_window' },
        clicks: { current: 160, baseline: 120, deltaPercentage: 33.3, comparison: 'previous_window' },
      },
    });

    expect(buildInsightEvidenceSummary(audienceInsight)).toBe('Profile visits rose 40%, Cost per profile visit improved 20%');
  });

  it('summarizes similar TOF traffic reads at account level', () => {
    const sharedContext = {
      primaryGoal: 'traffic',
      funnelType: 'content',
      attributionQuality: 'weak',
      lifecycleStage: 'learning',
      spendTier: 'small',
      evidenceQuality: 'weak',
      recommendationStrengthCap: 'monitor',
    } as const;
    const tofInsights = [
      createInsight({
        id: 'tof-1',
        type: 'early_learning',
        entityId: 'tof-1',
        entityName: 'TOF IG Broad',
        score: 64,
        evidenceStrength: 'weak',
        decisionReadiness: 'too_early',
        signalBucket: 'sparse_outcomes',
        action: 'Keep this running and recheck tomorrow.',
        context: sharedContext,
        metrics: {
          spend: { current: 28, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          clicks: { current: 140, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          instagramProfileVisits: { current: 48, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          costPerInstagramProfileVisit: { current: 0.58, baseline: null, deltaPercentage: null, comparison: null },
        },
      }),
      createInsight({
        id: 'tof-2',
        type: 'early_learning',
        entityId: 'tof-2',
        entityName: 'TOF Reels Traffic',
        score: 62,
        evidenceStrength: 'weak',
        decisionReadiness: 'too_early',
        signalBucket: 'sparse_outcomes',
        context: sharedContext,
        metrics: {
          spend: { current: 24, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          clicks: { current: 118, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          instagramProfileVisits: { current: 32, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          costPerInstagramProfileVisit: { current: 0.75, baseline: null, deltaPercentage: null, comparison: null },
        },
      }),
      createInsight({
        id: 'tof-3',
        type: 'early_learning',
        entityId: 'tof-3',
        entityName: 'Top of Funnel Stories',
        score: 60,
        evidenceStrength: 'weak',
        decisionReadiness: 'too_early',
        signalBucket: 'sparse_outcomes',
        context: sharedContext,
        metrics: {
          spend: { current: 20, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          clicks: { current: 92, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          instagramProfileVisits: { current: 27, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          costPerInstagramProfileVisit: { current: 0.74, baseline: null, deltaPercentage: null, comparison: null },
        },
      }),
    ];

    const synthesis = buildAccountSynthesis(tofInsights);

    expect(synthesis?.headline).toContain('Several TOF tests are competing for similar traffic. Keep collecting data, then move budget toward the top 1-2 campaigns.');
    expect(synthesis?.groups.find((group) => group.key === 'bestTrafficSignal')).toEqual(expect.objectContaining({
      label: 'Best current traffic signal',
      campaignNames: ['TOF IG Broad', 'TOF Reels Traffic', 'Top of Funnel Stories'],
    }));
    expect(synthesis?.groups.find((group) => group.key === 'profileVisits')?.summary).toBe('TOF IG Broad: US$0.58/profile visit.');
    expect(synthesis?.sharedCaveats).toContain('Revenue attribution is limited across 3 reads, so traffic efficiency is not the same as proven revenue.');
    expect(synthesis?.collapsedInsightIds).toEqual(expect.arrayContaining(['tof-2', 'tof-3']));
  });

  it('avoids direct consolidation copy for mixed-platform TOF traffic reads', () => {
    const sharedContext = {
      primaryGoal: 'traffic',
      funnelType: 'content',
      attributionQuality: 'weak',
      lifecycleStage: 'stabilizing',
      spendTier: 'small',
      evidenceQuality: 'moderate',
      recommendationStrengthCap: 'soft_action',
      objective: 'LINK_CLICKS',
      optimizationGoal: 'PROFILE_VISITS',
    } as const;
    const synthesis = buildAccountSynthesis([
      createInsight({
        id: 'meta-tof-1',
        type: 'positive_spike',
        entityId: 'meta-tof-1',
        entityName: 'TOF Meta Broad',
        score: 70,
        evidenceStrength: 'moderate',
        decisionReadiness: 'directional',
        context: sharedContext,
        metrics: {
          spend: { current: 32, baseline: 28, deltaPercentage: 14.3, comparison: 'previous_window' },
          clicks: { current: 120, baseline: 100, deltaPercentage: 20, comparison: 'previous_window' },
          instagramProfileVisits: { current: 56, baseline: 40, deltaPercentage: 40, comparison: 'previous_window' },
          costPerInstagramProfileVisit: { current: 0.57, baseline: 0.7, deltaPercentage: -18.6, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'meta-tof-2',
        entityId: 'meta-tof-2',
        entityName: 'TOF Meta Reels',
        score: 64,
        evidenceStrength: 'moderate',
        decisionReadiness: 'directional',
        context: sharedContext,
        metrics: {
          spend: { current: 30, baseline: 28, deltaPercentage: 7.1, comparison: 'previous_window' },
          clicks: { current: 108, baseline: 96, deltaPercentage: 12.5, comparison: 'previous_window' },
          instagramProfileVisits: { current: 42, baseline: 36, deltaPercentage: 16.7, comparison: 'previous_window' },
          costPerInstagramProfileVisit: { current: 0.71, baseline: 0.78, deltaPercentage: -9, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'google-tof',
        platform: 'google',
        entityId: 'google-tof',
        entityName: 'TOF Google Discovery',
        score: 62,
        evidenceStrength: 'moderate',
        decisionReadiness: 'directional',
        context: sharedContext,
        metrics: {
          spend: { current: 29, baseline: 27, deltaPercentage: 7.4, comparison: 'previous_window' },
          clicks: { current: 104, baseline: 94, deltaPercentage: 10.6, comparison: 'previous_window' },
          instagramProfileVisits: { current: 38, baseline: 34, deltaPercentage: 11.8, comparison: 'previous_window' },
          costPerInstagramProfileVisit: { current: 0.76, baseline: 0.79, deltaPercentage: -3.8, comparison: 'previous_window' },
        },
      }),
    ]);

    expect(synthesis?.headline).not.toContain('Consolidation candidate');
    expect(synthesis?.groups.find((group) => group.key === 'bestTrafficSignal')?.summary).toContain('Keep comparing before moving budget.');
  });

  it('uses backend account decisions for current leader synthesis and shared caveats', () => {
    const leaderInsight = createInsight({ id: 'leader-insight', entityId: 'leader', entityName: 'TOF Winner' });
    const watchInsight = createInsight({ id: 'watch-insight', entityId: 'watch', entityName: 'TOF Watch' });
    const decision: AccountDecisionSummary = {
      accountNarrative: 'TOF Winner is the current leader. Confirm the edge before scaling.',
      primaryRecommendation: 'Keep TOF Winner as the current leader, but do not scale aggressively yet.',
      primaryAction: 'compare',
      currentLeaderCampaignId: 'leader',
      noClearLeaderReason: null,
      nextDecisionCondition: 'Confirm TOF Winner holds its profile-visit edge for 2 more days.',
      recheckInDays: 2,
      sharedCaveats: ['Campaign-level revenue attribution is weak.'],
      supportingSignals: ['Profile visit cost is competitive at 0.42.'],
      consolidationReadiness: 'ready_to_compare',
      campaignRoles: [
        {
          campaignId: 'leader',
          campaignName: 'TOF Winner',
          comparableGroupKey: 'meta:account:profile:tof',
          role: 'current_leader',
          roleReason: 'TOF Winner has the clearest current profile-visit efficiency in this comparable group.',
          supportingSignals: ['Profile visit cost is competitive at 0.42.'],
          consolidationReadiness: 'ready_to_compare',
          isCurrentLeader: true,
          isConsolidationTarget: false,
        },
        {
          campaignId: 'watch',
          campaignName: 'TOF Watch',
          comparableGroupKey: 'meta:account:profile:tof',
          role: 'watch',
          roleReason: 'TOF Watch is comparable, but not a clear leader yet.',
          supportingSignals: [],
          consolidationReadiness: 'ready_to_compare',
          isCurrentLeader: false,
          isConsolidationTarget: false,
        },
      ],
    };

    const synthesis = buildAccountSynthesis([leaderInsight, watchInsight], decision);

    expect(synthesis?.headline).toBe(decision.accountNarrative);
    expect(synthesis?.sharedCaveats).toEqual(['Campaign-level revenue attribution is weak.']);
    expect(synthesis?.groups.find((group) => group.key === 'currentLeader')).toEqual(expect.objectContaining({
      label: 'Provisional leader',
      campaignNames: ['TOF Winner'],
      details: expect.arrayContaining([
        decision.primaryRecommendation,
        decision.nextDecisionCondition,
        'Profile visit cost is competitive at 0.42.',
      ]),
    }));
    expect(synthesis?.groups.every((group) => group.caveats.length === 0)).toBe(true);
  });

  it('renders backend group decisions above individual campaign details', () => {
    const leaderInsight = createInsight({ id: 'leader-insight', entityId: 'leader', entityName: 'Demo traffic Instagram TOF 4' });
    const challengerInsight = createInsight({ id: 'challenger-insight', entityId: 'challenger', entityName: 'Demo traffic TOF Country' });
    const watcherInsight = createInsight({ id: 'watcher-insight', entityId: 'watcher', entityName: 'Sample traffic 3 TOF LAL 1%' });
    const decision: AccountDecisionSummary = {
      accountNarrative: 'Demo traffic Instagram TOF 4 is the provisional leader. Demo traffic TOF Country is the emerging challenger.',
      primaryRecommendation: 'Hold budgets flat for now.',
      primaryAction: 'compare',
      currentLeaderCampaignId: 'leader',
      noClearLeaderReason: null,
      nextDecisionCondition: 'If the challenger keeps better profile-visit cost for 2 complete days, compare it against the leader.',
      recheckInDays: 2,
      sharedCaveats: ['Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'],
      supportingSignals: ['644 profile visits from 520 clicks.'],
      consolidationReadiness: 'ready_to_compare',
      campaignRoles: [
        {
          campaignId: 'leader',
          campaignName: 'Demo traffic Instagram TOF 4',
          comparableGroupKey: 'group-1',
          role: 'current_leader',
          comparativeState: 'provisional_leader',
          roleReason: 'Leader is provisional.',
          supportingSignals: ['644 profile visits from 520 clicks.'],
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
          provisionalLeader: { campaignId: 'leader', campaignName: 'Demo traffic Instagram TOF 4' },
          confirmedLeader: null,
          emergingChallenger: { campaignId: 'challenger', campaignName: 'Demo traffic TOF Country' },
          watchers: [{ campaignId: 'watcher', campaignName: 'Sample traffic 3 TOF LAL 1%' }],
          currentAction: ['hold_budget_flat', 'recheck_in_2_days', 'compare_primary_kpi'],
          actionSummary: 'Hold budgets flat, keep both campaigns live, and compare profile-visit cost after 2 complete days.',
          decisionRule: 'If the challenger keeps better profile-visit cost for 2 complete days, move budget gradually.',
          sharedCaveats: [],
        },
      ],
    };

    const synthesis = buildAccountSynthesis([leaderInsight, challengerInsight, watcherInsight], decision);
    const group = synthesis?.groups[0];

    expect(group).toEqual(expect.objectContaining({
      key: 'groupDecision',
      label: 'TOF audience-growth test',
      summary: 'Decision: Hold budgets flat, keep both campaigns live, and compare profile-visit cost after 2 complete days.',
      campaignNames: ['Demo traffic Instagram TOF 4', 'Demo traffic TOF Country', 'Sample traffic 3 TOF LAL 1%'],
    }));
    expect(group?.details).toEqual(expect.arrayContaining([
      'Provisional leader: Demo traffic Instagram TOF 4.',
      'Emerging challenger: Demo traffic TOF Country.',
      'Watchers: Sample traffic 3 TOF LAL 1%.',
    ]));
    expect(group?.details.join(' ')).not.toContain('Current action');
    expect(synthesis?.sharedCaveats).toEqual(decision.sharedCaveats);
    expect(synthesis?.groups).toHaveLength(1);
    expect(synthesis?.collapsedInsightIds).toEqual(['leader-insight', 'challenger-insight', 'watcher-insight']);
  });

  it('uses the group decision that contains the current leader when multiple group decisions exist', () => {
    const leaderInsight = createInsight({ id: 'leader-insight', entityId: 'leader-b', entityName: 'Demo traffic 3 TOF LAL 1% — Copy' });
    const watcherInsight = createInsight({ id: 'watcher-insight', entityId: 'watcher-b', entityName: 'Demo traffic Instagram TOF 4' });
    const decision: AccountDecisionSummary = {
      accountNarrative: 'Demo traffic 3 TOF is the provisional leader. Demo traffic TOF Country is the emerging challenger.',
      primaryRecommendation: 'Hold budgets flat for now.',
      primaryAction: 'compare',
      currentLeaderCampaignId: 'leader-b',
      noClearLeaderReason: null,
      nextDecisionCondition: 'Compare again after 2 complete days.',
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
          supportingSignals: [],
          consolidationReadiness: 'ready_to_compare',
          isCurrentLeader: true,
          isConsolidationTarget: false,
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
          provisionalLeader: { campaignId: 'old-watcher', campaignName: 'Meta Ads - Sample traffic 3 TOF LAL 1%' },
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
          actionSummary: 'Hold budgets flat and compare again after 2 complete days.',
          decisionRule: 'If the challenger keeps better profile-visit cost, move budget gradually.',
          sharedCaveats: ['Enough for directional audience-efficiency comparison, not enough for revenue conclusions.'],
        },
      ],
    };

    const synthesis = buildAccountSynthesis([leaderInsight, watcherInsight], decision);
    const group = synthesis?.groups[0];

    expect(group?.label).toBe('TOF audience-growth test');
    expect(group?.campaignNames).toEqual([
      'Demo traffic 3 TOF LAL 1% — Copy',
      'Demo traffic TOF Country',
      'Demo traffic Instagram TOF 4',
    ]);
    expect(group?.insightIds).toEqual(['leader-insight', 'watcher-insight']);
    expect(group?.details).toEqual(expect.arrayContaining([
      'Provisional leader: Demo traffic 3 TOF LAL 1% — Copy.',
      'Emerging challenger: Demo traffic TOF Country.',
      'Watchers: Demo traffic Instagram TOF 4.',
    ]));
    expect(synthesis?.collapsedInsightIds).toEqual(['leader-insight', 'watcher-insight']);
  });

  it('uses backend no-clear-leader reason when there is no current leader', () => {
    const decision: AccountDecisionSummary = {
      accountNarrative: 'No clear leader yet. Comparable data exists, but no campaign has a sustained enough edge yet.',
      primaryRecommendation: 'Keep testing, but avoid scaling until a stronger pattern forms.',
      primaryAction: 'monitor',
      currentLeaderCampaignId: null,
      noClearLeaderReason: 'Comparable data exists, but no campaign has a sustained enough edge yet.',
      nextDecisionCondition: 'Ready to compare after one candidate holds efficiency for 2 more days.',
      recheckInDays: 2,
      sharedCaveats: [],
      supportingSignals: [],
      consolidationReadiness: 'ready_to_compare',
      campaignRoles: [],
    };

    const synthesis = buildAccountSynthesis([createInsight()], decision);

    expect(synthesis?.groups.find((group) => group.key === 'currentLeader')).toEqual(expect.objectContaining({
      label: 'No clear leader',
      summary: decision.noClearLeaderReason,
      campaignNames: [],
    }));
  });

  it('keeps repetitive wait copy off the collapsed card face', () => {
    expect(buildInsightCardAction(createInsight({
      type: 'early_learning',
      action: 'Keep this running and recheck tomorrow.',
    }))).toBe('Keep running until the next check.');
  });

  it('uses operator actions for compact card actions when present', () => {
    expect(buildInsightCardAction(createInsight({
      operatorAction: 'recheck_in_2_days',
      primaryDecisionMetric: 'profile-visit cost',
      action: 'Compare traffic efficiency later.',
    }))).toBe('Keep live for 2 more complete days, then compare profile-visit cost.');
  });

  it('builds compact evidence summaries from the strongest current metrics', () => {
    expect(buildInsightEvidenceSummary(createInsight({
      metrics: {
        spend: { current: 120, baseline: 80, deltaPercentage: 50, comparison: 'previous_window' },
        clicks: { current: 62, baseline: 41, deltaPercentage: 51.2, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 3, deltaPercentage: -100, comparison: 'previous_window' },
      },
    }))).toBe('US$120 spend, 62 clicks, 0 conversions');
  });

  it('uses profile-visit metrics instead of ROAS for weak-attribution audience cards', () => {
    const insight = createInsight({
      type: 'positive_spike',
      attributionMode: 'audience_efficiency',
      primaryDecisionMetric: 'profile visits / profile-visit cost',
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
        roas: { current: 0, baseline: null, deltaPercentage: null, comparison: null },
        instagramProfileVisits: { current: 516, baseline: null, deltaPercentage: null, comparison: null },
        costPerInstagramProfileVisit: { current: 0.09, baseline: null, deltaPercentage: null, comparison: null },
        clicks: { current: 448, baseline: null, deltaPercentage: null, comparison: null },
      },
    });

    expect(buildInsightEvidenceSummary(insight)).toBe('516 profile visits, Cost/profile visit US$0.09, 448 clicks');
  });

  it('prefers backend narrative supporting signals for compact summaries', () => {
    expect(buildInsightEvidenceSummary(createInsight({
      narrative: {
        entityId: 'campaign-1',
        entityName: 'Retargeting',
        mainDiagnosis: 'Retargeting is likely fatiguing.',
        supportingSignals: ['CTR fell 30%', 'CPC rose 25%', 'CPA worsened 43%', 'ROAS fell 43%'],
        primaryAction: 'Refresh creative before scaling harder.',
        confidence: 0.82,
        estimatedImpact: null,
        explanation: 'People are responding less to the creative. CTR fell 30%, CPC rose 25%.',
        suppressedInsightIds: ['cost', 'performance'],
      },
    }))).toBe('CTR fell 30%, CPC rose 25%, CPA worsened 43%');
  });

  it('falls back to the backend narrative when no current metrics are available', () => {
    expect(buildInsightEvidenceSummary(createInsight({ metrics: undefined, whatHappened: 'Spend rose while conversions fell.' }))).toBe('Spend rose while conversions fell.');
  });

  it('falls back to a stable label when metrics and narrative copy are missing', () => {
    expect(buildInsightEvidenceSummary(createInsight({ metrics: undefined, whatHappened: '', action: '' }))).toBe('Wasting spend');
  });

  it('builds report drill-down links without unsupported entity-name searches', () => {
    const campaignHref = buildInsightReportHref(createInsight(), { start: '2026-04-10', end: '2026-04-12' });
    const adsetHref = buildInsightReportHref(createInsight({ entityLevel: 'adset', entityId: 'adset-1', entityLabel: 'ad set', entityName: 'Warm Audience', parentCampaignId: 'campaign-1', parentCampaignName: 'Retargeting' }), { start: '2026-04-10', end: '2026-04-12' });
    const accountlessHref = buildInsightReportHref(createInsight({ externalAccountId: null }), { start: '2026-04-10', end: '2026-04-12' });

    expect(campaignHref).toBe('/app/reports/business?startDate=2026-04-10&endDate=2026-04-12&selectedPlatform=meta&selectedAccountId=meta%3Aext-1&focusEntityLevel=campaign&focusEntityId=campaign-1&focusEntityName=Retargeting');
    expect(adsetHref).toBe('/app/reports/business?startDate=2026-04-10&endDate=2026-04-12&selectedPlatform=meta&selectedAccountId=meta%3Aext-1&focusEntityLevel=adset&focusEntityId=adset-1&focusEntityName=Warm+Audience&focusCampaignId=campaign-1&focusCampaignName=Retargeting');
    expect(accountlessHref).toBe('/app/reports/business?startDate=2026-04-10&endDate=2026-04-12&selectedPlatform=meta&focusEntityLevel=campaign&focusEntityId=campaign-1&focusEntityName=Retargeting');
  });

  it('uses explicit selected-range coverage copy', () => {
    expect(buildInsightCoverageLabel({
      range: { start: '2026-04-10', end: '2026-04-12' },
      summary: 'Summary',
      brief: 'Brief',
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 2,
        latestDataDate: '2026-04-11',
      },
    })).toBe('2 days in range with data');

    expect(buildInsightCoverageLabel({
      range: { start: '2026-04-10', end: '2026-04-12' },
      summary: 'Summary',
      brief: 'Brief',
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 0,
        latestDataDate: null,
      },
    })).toBe('No selected-range data yet');
  });

  it('uses the latest available data date for freshness labels', () => {
    expect(buildInsightFreshnessLabel({
      range: { start: '2026-04-10', end: '2026-04-12' },
      summary: 'Summary',
      brief: 'Brief',
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 2,
        latestDataDate: '2026-04-11',
      },
    })).toBe('Updated through 11 Apr 2026');

    expect(buildInsightFreshnessLabel({
      range: { start: '2026-04-10', end: '2026-04-12' },
      summary: 'Summary',
      brief: 'Brief',
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 0,
        latestDataDate: null,
      },
    })).toBe('No recent updates yet');

    expect(buildInsightFreshnessLabel({
      range: { start: '2026-04-10', end: '2026-04-12' },
      summary: 'Summary',
      brief: 'Brief',
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 2,
        latestDataDate: 'not-a-date',
      },
    })).toBe('No recent updates yet');
  });

  it('maps raw confidence scores into simplified labels', () => {
    expect(getInsightConfidencePresentation(0.82)).toEqual({ label: 'High signal confidence', note: null });
    expect(getInsightConfidencePresentation(0.6)).toEqual({ label: 'Moderate signal confidence', note: null });
    expect(getInsightConfidencePresentation(0.4)).toEqual({
      label: 'Low signal confidence',
      note: 'Use this as a directional signal until more data lands.',
    });
  });
});
