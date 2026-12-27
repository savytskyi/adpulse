import { resolveAccountInterpretation } from '../adMetrics/accountInterpretation';
import { buildEvaluatedEntities } from './baselines';
import type { CampaignDecisionContext } from './context';
import {
  detectAudienceAnomalies,
  detectOperationalAnomalies,
  detectPaymentAnomalies,
  type OperationalAnomaly,
} from './anomalyDetection';
import type { DailyMetricRow, RuleEvaluationContext } from './types';

const currentRange = { start: '2026-04-08', end: '2026-04-08' };

function buildDate(day: number) {
  return `2026-04-${String(day).padStart(2, '0')}`;
}

function row(date: string, overrides: Partial<DailyMetricRow> = {}): DailyMetricRow {
  return {
    date,
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Meta Account',
    currency: 'EUR',
    entityLevel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Main Campaign',
    entityType: 'campaign',
    campaignId: 'campaign-1',
    campaignName: 'Main Campaign',
    status: 'ACTIVE',
    spend: 100,
    impressions: 10_000,
    clicks: 100,
    conversions: 10,
    revenue: 500,
    frequency: null,
    dailyBudgetMinor: 10_000,
    lifetimeBudgetMinor: null,
    objective: 'CONVERSIONS',
    optimizationGoal: 'PURCHASES',
    bidStrategy: 'LOWEST_COST',
    startDate: '2026-04-01',
    endDate: null,
    ...overrides,
  };
}

function buildBaseline(overrides: Partial<DailyMetricRow> = {}) {
  return Array.from({ length: 7 }, (_, index) => row(buildDate(index + 1), overrides));
}

function buildContext(rows: DailyMetricRow[]): RuleEvaluationContext {
  const activeRows = rows.filter((candidate) => candidate.date >= currentRange.start && candidate.date <= currentRange.end && (
    candidate.spend > 0 || candidate.impressions > 0 || candidate.clicks > 0
  ));

  return {
    currentRange,
    windowLabel: 'current range',
    includeDebug: false,
    interpretation: resolveAccountInterpretation(),
    activeCurrentPlatforms: new Set(activeRows.map((candidate) => candidate.platform)),
    activeCurrentAccountIds: new Set(activeRows.map((candidate) => candidate.accountId)),
  };
}

function detect(rows: DailyMetricRow[], referenceDate = currentRange.end): OperationalAnomaly[] {
  return detectOperationalAnomalies({
    rows,
    evaluatedEntities: buildEvaluatedEntities(rows, currentRange),
    currentRange,
    context: buildContext(rows),
    referenceDate,
  });
}

function campaignDecisionContext(overrides: Partial<CampaignDecisionContext> = {}): CampaignDecisionContext {
  return {
    entityId: 'campaign-1',
    entityLevel: 'campaign',
    platform: 'meta',
    primaryGoal: 'purchases',
    funnelType: 'ecommerce',
    attributionQuality: 'strong',
    optimizationStyle: 'efficient_growth',
    lifecycleStage: 'stable',
    spendTier: 'medium',
    evidenceQuality: 'strong',
    recommendationStrengthCap: 'urgent_action',
    deliveryStatus: 'enabled',
    rawStatus: 'ACTIVE',
    daysSinceStart: 20,
    daysInWindow: 1,
    activeDaysInWindow: 1,
    dailyBudgetMinor: null,
    lifetimeBudgetMinor: null,
    averageDailySpendMinor: 10_000,
    totalSpendMinor: 10_000,
    objective: 'CONVERSIONS',
    optimizationGoal: 'PURCHASES',
    bidStrategy: null,
    hasPurchaseSignal: true,
    hasRevenueSignal: true,
    hasLeadSignal: false,
    hasAudienceSignal: false,
    hasProfileVisitSignal: false,
    hasEngagementSignal: false,
    conversionQualityTier: 'purchase',
    conversionStrength: 'hard',
    conversionQualityReason: 'Conversions have revenue signal, so they count as hard conversions',
    conversions: 10,
    revenueMinor: 50_000,
    clicks: 100,
    impressions: 10_000,
    audienceNew: 0,
    profileVisits: 0,
    audienceLost: 0,
    payments: 10,
    reasons: [],
    ...overrides,
  };
}

function detectWithDecisionContext(rows: DailyMetricRow[], overrides: Partial<CampaignDecisionContext>): OperationalAnomaly[] {
  const evaluatedEntities = buildEvaluatedEntities(rows, currentRange);
  const context = buildContext(rows);
  context.decisionContexts = new Map(evaluatedEntities.map((entity) => [entity.key, campaignDecisionContext({
    entityId: entity.entityId,
    entityLevel: entity.seriesLevel,
    platform: entity.platform,
    clicks: entity.windows.current.metrics.clicks,
    impressions: entity.windows.current.metrics.impressions,
    conversions: entity.windows.current.metrics.conversions || 0,
    totalSpendMinor: Math.round(entity.windows.current.metrics.spend * 100),
    ...overrides,
  })]));

  return detectOperationalAnomalies({
    rows,
    evaluatedEntities,
    currentRange,
    context,
    referenceDate: currentRange.end,
  });
}

describe('operational anomaly detection', () => {
  it('treats tracking failures as overriding normal performance anomalies', () => {
    const anomalies = detect([
      ...buildBaseline(),
      row(buildDate(8), { spend: 120, impressions: 0, clicks: 0, conversions: 0, revenue: 0 }),
    ]);

    expect(anomalies.map((anomaly) => anomaly.type)).toContain('tracking_broken');
    expect(anomalies.map((anomaly) => anomaly.type)).not.toContain('conversion_drop');
    expect(anomalies.find((anomaly) => anomaly.type === 'tracking_broken')).toEqual(expect.objectContaining({
      type: 'tracking_broken',
      severity: 'critical',
    }));
  });

  it('detects hard provider snapshot changes without inferring missing fields', () => {
    const anomalies = detect([
      ...buildBaseline({ status: 'ACTIVE', dailyBudgetMinor: 10_000 }),
      row(buildDate(8), { status: 'PAUSED', dailyBudgetMinor: 20_000, spend: 0, impressions: 0, clicks: 0, conversions: 0, revenue: 0 }),
    ]);

    expect(anomalies.map((anomaly) => anomaly.type)).toEqual(expect.arrayContaining(['entity_paused', 'budget_reset']));
    expect(anomalies.find((anomaly) => anomaly.type === 'budget_reset')?.explanation).toContain('budget changed');

    const withoutBaselineBudget = detect([
      ...buildBaseline({ dailyBudgetMinor: null }),
      row(buildDate(8), { dailyBudgetMinor: 20_000 }),
    ]);

    expect(withoutBaselineBudget.map((anomaly) => anomaly.type)).not.toContain('budget_reset');
  });

  it('labels bid or optimization changes as possible learning instability, not learning reset', () => {
    const anomalies = detect([
      ...buildBaseline({ bidStrategy: 'LOWEST_COST', optimizationGoal: 'PURCHASES' }),
      row(buildDate(8), { bidStrategy: 'COST_CAP', optimizationGoal: 'VALUE' }),
    ]);

    expect(anomalies.map((anomaly) => anomaly.type)).toContain('possible_learning_instability');
    expect(anomalies.map((anomaly) => anomaly.type)).not.toContain('learning_reset');
  });

  it('softens recent conversion drops into attribution lag diagnostics', () => {
    const anomalies = detect([
      ...buildBaseline({ conversions: 8, revenue: 400 }),
      row(buildDate(8), { conversions: 1, revenue: 50, clicks: 80, spend: 110 }),
    ], buildDate(9));

    expect(anomalies.map((anomaly) => anomaly.type)).toContain('attribution_lag');
    expect(anomalies.map((anomaly) => anomaly.type)).not.toContain('conversion_drop');
    expect(anomalies.find((anomaly) => anomaly.type === 'attribution_lag')?.severity).toBe('low');
  });

  it('only flags conversions above clicks for hard click-bound attribution', () => {
    const hardConversionAnomalies = detectWithDecisionContext([
      row(buildDate(8), { clicks: 50, conversions: 70, revenue: 700 }),
    ], {});

    expect(hardConversionAnomalies.map((anomaly) => anomaly.type)).toContain('tracking_broken');

    const trafficAnomalies = detectWithDecisionContext([
      row(buildDate(8), {
        campaignName: '21.05 traffic TOF LAL',
        objective: 'OUTCOME_TRAFFIC',
        optimizationGoal: 'LINK_CLICKS',
        spend: 46.34,
        impressions: 14_863,
        clicks: 289,
        conversions: 400,
        revenue: 0,
      }),
    ], {
      primaryGoal: 'traffic',
      funnelType: 'content',
      attributionQuality: 'weak',
      optimizationStyle: 'maximize_scale',
      recommendationStrengthCap: 'monitor',
      objective: 'OUTCOME_TRAFFIC',
      optimizationGoal: 'LINK_CLICKS',
      hasRevenueSignal: false,
      conversionQualityTier: 'traffic_click',
      conversionStrength: 'diagnostic',
      conversionQualityReason: 'Visible results are traffic actions, which are diagnostic conversions',
      revenueMinor: 0,
      payments: 0,
    });

    expect(trafficAnomalies.map((anomaly) => anomaly.type)).not.toContain('tracking_broken');
  });

  it('detects severe payment and audience anomalies from aggregate real inputs', () => {
    expect(detectPaymentAnomalies({
      currency: 'EUR',
      current: { grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0 },
      previous: { grossReceived: 101.14, refunds: 0, netReceived: 101.14, paymentCount: 1 },
    })).toEqual([]);

    expect(detectPaymentAnomalies({
      currency: 'EUR',
      current: { grossReceived: 40, refunds: 0, netReceived: 40, paymentCount: 2 },
      previous: { grossReceived: 200, refunds: 0, netReceived: 200, paymentCount: 10 },
    })[0]).toEqual(expect.objectContaining({
      type: 'revenue_payment_anomaly',
      severity: 'critical',
    }));

    expect(detectAudienceAnomalies([{
      sourceKey: 'telegram:123',
      sourceName: 'Telegram community',
      currentLoss: 20,
      currentNewAudience: 3,
      previousLoss: 5,
    }])[0]).toEqual(expect.objectContaining({
      type: 'audience_churn_spike',
      severity: 'high',
    }));
  });
});
