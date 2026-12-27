import { resolveAccountInterpretation } from '../adMetrics/accountInterpretation';
import { decorateInsight } from './presentation';
import type { DailyInsight, DailyMetricRow } from './types';

function createInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'positive_spike',
    severity: 'medium',
    score: 70,
    confidence: 0.7,
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Retargeting',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'Placeholder',
    why: 'Placeholder',
    action: 'Placeholder.',
    ...overrides,
  };
}

function createRow(overrides: Partial<DailyMetricRow> = {}): DailyMetricRow {
  return {
    date: '2026-04-10',
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Growth Account',
    currency: 'EUR',
    campaignId: 'campaign-1',
    campaignName: 'Retargeting',
    spend: 40,
    impressions: 2000,
    clicks: 60,
    conversions: 1,
    revenue: 8,
    frequency: null,
    ...overrides,
  };
}

describe('decorateInsight', () => {
  const currentRange = { start: '2026-04-10', end: '2026-04-10' };

  it('softens low-signal ROAS recoveries in positive insight descriptions', () => {
    const result = decorateInsight(createInsight({
      metrics: {
        spend: { current: 40, baseline: 38, deltaPercentage: 5.3, comparison: 'previous_window' },
        conversions: { current: 1, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        roas: { current: 0.2, baseline: 0.1, deltaPercentage: 100, comparison: 'previous_window' },
      },
    }), {
      rows: [createRow()],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
    });

    expect(result.whatHappened).toContain('ROAS rose from 0.1 to 0.2, but remains very low');
  });

  it('keeps strong recoveries from zero direct without a low-signal caveat', () => {
    const result = decorateInsight(createInsight({
      type: 'scaling_opportunity',
      decisionReadiness: 'actionable',
      metrics: {
        spend: { current: 80, baseline: 70, deltaPercentage: 14.3, comparison: 'previous_window' },
        conversions: { current: 6, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        roas: { current: 3.2, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
      },
    }), {
      rows: [createRow({ spend: 80, conversions: 6, revenue: 256 })],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
    });

    expect(result.whatHappened).toContain('ROAS recovered from 0 to 3.2');
    expect(result.whatHappened).not.toContain('very low');
    expect(result.whatHappened).not.toContain('volume is still minimal');
  });

  it('uses neutral measured-test wording for delayed-conversion opportunities without attributable revenue', () => {
    const result = decorateInsight(createInsight({
      type: 'scaling_opportunity',
      decisionReadiness: 'actionable',
      statusLabel: 'Measured scale candidate',
      metrics: {
        spend: { current: 80, baseline: 70, deltaPercentage: 14.3, comparison: 'previous_window' },
        conversions: { current: 6, baseline: 4, deltaPercentage: 50, comparison: 'previous_window' },
        cpa: { current: 12, baseline: 18, deltaPercentage: -33.3, comparison: 'previous_window' },
      },
    }), {
      rows: [createRow({ spend: 80, conversions: 6, revenue: null })],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
      interpretation: resolveAccountInterpretation({
        funnelType: 'leadGenDelayedConversion',
        primaryKpi: 'lead',
      }),
    });

    expect(result.why).toBe('This is strong enough for a measured budget test, but results are still indirect relative to business outcomes.');
    expect(result.why).not.toContain('direct-response win');
  });

  it('keeps classic direct-response wording for purchase accounts with attributable revenue', () => {
    const result = decorateInsight(createInsight({
      type: 'scaling_opportunity',
      decisionReadiness: 'actionable',
      statusLabel: 'Measured scale candidate',
      metrics: {
        spend: { current: 80, baseline: 70, deltaPercentage: 14.3, comparison: 'previous_window' },
        conversions: { current: 6, baseline: 4, deltaPercentage: 50, comparison: 'previous_window' },
        revenue: { current: 256, baseline: 180, deltaPercentage: 42.2, comparison: 'previous_window' },
        roas: { current: 3.2, baseline: 2.6, deltaPercentage: 23.1, comparison: 'previous_window' },
      },
    }), {
      rows: [createRow({ spend: 80, conversions: 6, revenue: 256 })],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
      interpretation: resolveAccountInterpretation({
        funnelType: 'directResponse',
        primaryKpi: 'purchase',
      }),
    });

    expect(result.why).toBe('This is strong enough for a measured budget test, but it still needs stronger confirmation before it reads like a classic direct-response win.');
  });

  it('uses profile-visit contributor wording for audience-growth accounts', () => {
    const result = decorateInsight(createInsight({
      type: 'scaling_opportunity',
      severity: 'high',
      decisionReadiness: 'directional',
      statusLabel: 'Measured scale candidate',
      metrics: {
        spend: { current: 88, baseline: 70, deltaPercentage: 25.7, comparison: 'previous_window' },
        instagramProfileVisits: { current: 100, baseline: 70, deltaPercentage: 42.9, comparison: 'previous_window' },
      },
    }), {
      rows: [
        createRow({ adSetId: 'adset-1', adSetName: 'Warm Audience', conversions: 0, instagramProfileVisits: 80, revenue: null, spend: 64 }),
        createRow({ adSetId: 'adset-2', adSetName: 'Broad Audience', conversions: 0, instagramProfileVisits: 20, revenue: null, spend: 24 }),
      ],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
      interpretation: resolveAccountInterpretation({
        funnelType: 'audienceGrowth',
        primaryKpi: 'audienceGrowth',
      }),
    });

    expect(result.contributor).toEqual(expect.objectContaining({
      entityName: 'Warm Audience',
      metric: 'instagramProfileVisits',
      value: 80,
      share: 0.8,
    }));
    expect(result.whatHappened).toContain('Most profile visits came from Warm Audience (80 profile visits, 80%)');
    expect(result.whatHappened).not.toContain('Most conversions came from');
  });

  it('keeps the new early-read explanation while still acknowledging attribution lag', () => {
    const result = decorateInsight(createInsight({
      type: 'early_learning',
      severity: 'low',
      signalBucket: 'too_new',
      statusLabel: 'Too new',
      signalReason: 'Only 1 active day, so trend confidence is low despite meaningful first-day volume',
      metrics: {
        spend: { current: 80, baseline: null, deltaPercentage: null, comparison: null },
        clicks: { current: 52, baseline: null, deltaPercentage: null, comparison: null },
        conversions: { current: 3, baseline: null, deltaPercentage: null, comparison: null },
      },
    }), {
      rows: [createRow({ spend: 80, clicks: 52, conversions: 3, revenue: 120 })],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: true,
      interpretation: resolveAccountInterpretation({
        funnelType: 'directResponse',
        primaryKpi: 'purchase',
      }),
    });

    expect(result.why).toBe('Results may still land late. Only 1 active day, so trend confidence is low despite meaningful first-day volume.');
  });

  it('does not render n/a conversions for tracking issues when conversion metrics are unavailable', () => {
    const result = decorateInsight(createInsight({
      type: 'data_tracking_issue',
      severity: 'critical',
      whatHappened: 'Conversions are much higher than clicks.',
      metrics: {
        spend: { current: 80, baseline: null, deltaPercentage: null, comparison: null },
        clicks: { current: 50, baseline: null, deltaPercentage: null, comparison: null },
      },
    }), {
      rows: [createRow({ spend: 80, clicks: 50, conversions: null, revenue: null })],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
    });

    expect(result.whatHappened).toBe('Conversions are much higher than clicks.');
    expect(result.whatHappened).not.toContain('n/a conversions');
  });

  it('keeps stopped-reporting copy for account-level tracking issues', () => {
    const result = decorateInsight(createInsight({
      type: 'data_tracking_issue',
      entityLevel: 'account',
      entityId: 'account-1',
      entityName: 'Meta Account',
      whatHappened: 'This account stopped reporting data.',
      metrics: {
        spend: { current: 0, baseline: 70, deltaPercentage: -100, comparison: 'previous_window' },
        impressions: { current: 0, baseline: 9000, deltaPercentage: -100, comparison: 'previous_window' },
        clicks: { current: 0, baseline: 55, deltaPercentage: -100, comparison: 'previous_window' },
      },
    }), {
      rows: [createRow({ spend: 0, impressions: 0, clicks: 0, conversions: null, revenue: null })],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
    });

    expect(result.whatHappened).toBe('This account stopped reporting data.');
    expect(result.whatHappened).not.toContain('Spend was €0');
  });

  it('uses policy evidence needs to avoid hard actions on early signals', () => {
    const result = decorateInsight(createInsight({
      type: 'performance_drop',
      severity: 'medium',
      decisionReadiness: 'directional',
      context: {
        primaryGoal: 'purchases',
        funnelType: 'direct_response',
        attributionQuality: 'partial',
        lifecycleStage: 'new',
        spendTier: 'small',
        evidenceQuality: 'weak',
        recommendationStrengthCap: 'monitor',
      },
      policy: {
        strengthCap: 'monitor',
        shouldAvoidDefinitiveLanguage: true,
        shouldPreferDirectionalLanguage: true,
        shouldShowWaitForMoreData: true,
        suggestedRecheckDays: 2,
        suggestedEvidenceNeeded: { activeDays: 2, clicks: 30 },
      },
      metrics: {
        spend: { current: 40, baseline: 38, deltaPercentage: 5.3, comparison: 'previous_window' },
        clicks: { current: 10, baseline: 42, deltaPercentage: -76.2, comparison: 'previous_window' },
        conversions: { current: 1, baseline: 4, deltaPercentage: -75, comparison: 'previous_window' },
      },
    }), {
      rows: [createRow({ spend: 40, clicks: 10, conversions: 1, revenue: 8 })],
      currentRange,
      referenceDate: '2026-04-10',
      ongoingMatches: 0,
      attributionLagPlausible: false,
    });

    expect(result.action).toBe('Too early to judge. Recheck after 2 more active days or about 30 more clicks.');
    expect(result.why).toContain('Signal is still early.');
  });
});
