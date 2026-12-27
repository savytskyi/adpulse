import { buildInsightNarrative, groupInsightsByEntity, mergeRelatedInsights } from './narrative';
import type { DailyInsight } from './types';

function createInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'performance_drop',
    severity: 'high',
    score: 82,
    confidence: 0.82,
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Campaign X',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'Performance dropped.',
    why: 'Results are below the recent baseline.',
    action: 'Refresh creative before increasing spend.',
    ...overrides,
  };
}

describe('insight narratives', () => {
  it('groups insights by exact entity without merging campaign and ad set scopes', () => {
    const campaignInsight = createInsight();
    const adsetInsight = createInsight({
      id: 'adset-insight',
      entityLevel: 'adset',
      entityLabel: 'ad set',
      entityId: 'adset-1',
      entityName: 'Ad Set 1',
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Campaign X',
    });
    const accountTotalInsight = createInsight({
      id: 'account-total',
      entityLevel: 'account',
      entityId: 'all',
      entityName: 'All accounts',
      platform: null,
      accountId: null,
      accountName: 'All accounts',
    });

    const groups = groupInsightsByEntity([campaignInsight, adsetInsight, accountTotalInsight]);

    expect(groups).toHaveLength(3);
    expect(groups.map((group) => group.entityLevel)).toEqual(['campaign', 'adset', 'account_total']);
    expect(groups.map((group) => group.insights.map((insight) => insight.id))).toEqual([
      ['insight-1'],
      ['adset-insight'],
      ['account-total'],
    ]);
  });

  it('merges related same-entity signals into the strongest diagnosis', () => {
    const fatigueInsight = createInsight({
      id: 'fatigue',
      type: 'engagement_drop',
      score: 91,
      statusLabel: 'Creative fatigue',
      whatHappened: 'CTR dropped.',
      why: 'People are responding less to the creative.',
      action: 'Refresh creative before scaling harder.',
      metrics: {
        ctr: { current: 1.4, baseline: 2, deltaPercentage: -30, comparison: 'previous_window' },
        cpc: { current: 1.25, baseline: 1, deltaPercentage: 25, comparison: 'previous_window' },
      },
    });
    const costInsight = createInsight({
      id: 'cost',
      type: 'cost_increase',
      score: 75,
      whatHappened: 'Each click is costing more than usual.',
      metrics: {
        cpc: { current: 1.25, baseline: 1, deltaPercentage: 25, comparison: 'previous_window' },
      },
    });
    const performanceInsight = createInsight({
      id: 'performance',
      type: 'performance_drop',
      score: 78,
      whatHappened: 'CPA and ROAS worsened.',
      metrics: {
        cpa: { current: 50, baseline: 35, deltaPercentage: 43, comparison: 'previous_window' },
        roas: { current: 0.8, baseline: 1.4, deltaPercentage: -43, comparison: 'previous_window' },
      },
    });

    const merged = mergeRelatedInsights([costInsight, performanceInsight, fatigueInsight]);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toEqual(expect.objectContaining({ id: 'fatigue', type: 'engagement_drop' }));
    expect(merged[0]?.narrative).toEqual(expect.objectContaining({
      mainDiagnosis: 'Campaign X is likely fatiguing.',
      primaryAction: 'Refresh creative before scaling harder.',
      suppressedInsightIds: ['cost', 'performance'],
    }));
    expect(merged[0]?.narrative?.supportingSignals).toEqual(expect.arrayContaining([
      'CTR fell 30%',
      'CPC rose 25%',
      'CPA worsened 43%',
      'ROAS fell 43%',
    ]));
  });

  it('lets tracking issues override stronger same-entity insights instead of hiding them', () => {
    const performanceInsight = createInsight({
      id: 'performance',
      type: 'performance_drop',
      score: 99,
      metrics: {
        conversions: { current: 4, baseline: 10, deltaPercentage: -60, comparison: 'previous_window' },
      },
    });
    const trackingInsight = createInsight({
      id: 'tracking',
      type: 'data_tracking_issue',
      score: 55,
      confidence: 0.7,
      whatHappened: 'Spend was recorded, but impressions and clicks were 0.',
      why: 'This usually means tracking or reporting is wrong.',
      action: 'Fix conversion tracking before spending more.',
      metrics: {
        spend: { current: 40, baseline: 30, deltaPercentage: 33, comparison: 'previous_window' },
        impressions: { current: 0, baseline: 5000, deltaPercentage: -100, comparison: 'previous_window' },
        clicks: { current: 0, baseline: 50, deltaPercentage: -100, comparison: 'previous_window' },
      },
    });

    const merged = mergeRelatedInsights([performanceInsight, trackingInsight]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe('tracking');
    expect(merged[0]?.narrative?.mainDiagnosis).toBe('Campaign X: spend recorded but delivery metrics are zero.');
    expect(merged[0]?.narrative?.suppressedInsightIds).toEqual(['performance']);
    expect(merged[0]?.narrative?.supportingSignals).toEqual(expect.arrayContaining([
      'Spend was recorded with no impressions or clicks',
    ]));
  });

  it('uses specific tracking diagnoses for stopped reporting and conversion-count anomalies', () => {
    const stoppedReportingNarrative = buildInsightNarrative(groupInsightsByEntity([createInsight({
      id: 'stopped-reporting',
      type: 'data_tracking_issue',
      entityName: 'Google Account',
      entityLevel: 'account',
      whatHappened: 'This account stopped reporting data.',
      metrics: {
        spend: { current: 0, baseline: 70, deltaPercentage: -100, comparison: 'previous_window' },
        impressions: { current: 0, baseline: 9000, deltaPercentage: -100, comparison: 'previous_window' },
        clicks: { current: 0, baseline: 60, deltaPercentage: -100, comparison: 'previous_window' },
      },
    })])[0]);
    const conversionAnomalyNarrative = buildInsightNarrative(groupInsightsByEntity([createInsight({
      id: 'conversion-anomaly',
      type: 'data_tracking_issue',
      entityName: 'Checkout Campaign',
      whatHappened: 'You spent €85 and recorded 130 conversions from 100 clicks.',
      metrics: {
        clicks: { current: 100, baseline: null, deltaPercentage: null, comparison: null },
        conversions: { current: 130, baseline: null, deltaPercentage: null, comparison: null },
      },
    })])[0]);

    expect(stoppedReportingNarrative.mainDiagnosis).toBe('Google Account stopped reporting data.');
    expect(conversionAnomalyNarrative.mainDiagnosis).toBe('Checkout Campaign: conversions exceed clicks.');
  });

  it('does not merge unrelated entities', () => {
    const firstCampaign = createInsight({ id: 'campaign-1', entityId: 'campaign-1', entityName: 'Campaign 1' });
    const secondCampaign = createInsight({ id: 'campaign-2', entityId: 'campaign-2', entityName: 'Campaign 2', score: 76 });

    const merged = mergeRelatedInsights([firstCampaign, secondCampaign]);

    expect(merged).toHaveLength(2);
    expect(merged.map((insight) => insight.id)).toEqual(['campaign-1', 'campaign-2']);
    expect(merged.every((insight) => insight.narrative?.suppressedInsightIds.length === 0)).toBe(true);
  });

  it('builds a narrative for a single insight with metric support', () => {
    const group = groupInsightsByEntity([createInsight({
      type: 'wasted_spend',
      whatHappened: 'Spend is not turning into results.',
      action: 'Pause this campaign.',
      metrics: {
        spend: { current: 120, baseline: 80, deltaPercentage: 50, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' },
      },
    })])[0];

    const narrative = buildInsightNarrative(group);

    expect(narrative.mainDiagnosis).toBe('Campaign X is wasting spend.');
    expect(narrative.supportingSignals).toEqual(expect.arrayContaining([
      'Spend landed with no recorded conversions',
      'conversions fell 100%',
    ]));
    expect(narrative.suppressedInsightIds).toEqual([]);
  });

  it('prioritizes audience-efficiency signals over ROAS for weak attribution funnels', () => {
    const group = groupInsightsByEntity([createInsight({
      type: 'performance_drop',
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
        roas: { current: 0, baseline: 1, deltaPercentage: -100, comparison: 'previous_window' },
        instagramProfileVisits: { current: 35, baseline: 70, deltaPercentage: -50, comparison: 'previous_window' },
        costPerInstagramProfileVisit: { current: 1.2, baseline: 0.6, deltaPercentage: 100, comparison: 'previous_window' },
      },
    })])[0];

    const narrative = buildInsightNarrative(group);

    expect(narrative.supportingSignals).toEqual(expect.arrayContaining([
      'Revenue impact is not reliable yet, so this is evaluated on audience efficiency',
      'cost per profile visit rose 100%',
      'profile visits fell 50%',
    ]));
    expect(narrative.supportingSignals.join(' ')).not.toContain('ROAS');
  });

  it('throws a clear error for an empty narrative group', () => {
    expect(() => buildInsightNarrative({
      entityKey: 'campaign:meta:account-1:campaign-1',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign X',
      insights: [],
    })).toThrow('Cannot build an insight narrative without insights.');
  });
});
