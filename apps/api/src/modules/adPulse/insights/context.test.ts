import { resolveAccountInterpretation } from '../adMetrics/accountInterpretation';
import { buildCampaignDecisionContext } from './context';
import type { AggregateMetrics, AggregateWindow, EvaluatedEntity, InsightMetricDetails, InsightMetricName, MetricAccumulator } from './types';

const metricNames: InsightMetricName[] = [
  'spend',
  'impressions',
  'clicks',
  'conversions',
  'instagramFollows',
  'instagramProfileVisits',
  'revenue',
  'ctr',
  'cpc',
  'cpm',
  'cpa',
  'costPerInstagramFollow',
  'costPerInstagramProfileVisit',
  'roas',
  'frequency',
  'conversionRate',
];

function metric(current: number | null, baseline: number | null = null, deltaPercentage: number | null = null): InsightMetricDetails {
  return { current, baseline, deltaPercentage, comparison: baseline === null ? null : 'previous_window' };
}

function buildMetrics(overrides: Partial<Record<InsightMetricName, InsightMetricDetails>> = {}) {
  const metrics = Object.fromEntries(metricNames.map((metricName) => [metricName, metric(null)])) as Record<InsightMetricName, InsightMetricDetails>;

  return {
    ...metrics,
    spend: metric(120, 100, 20),
    impressions: metric(12000, 10000, 20),
    clicks: metric(60, 50, 20),
    conversions: metric(0, 0, null),
    instagramFollows: metric(null, null, null),
    instagramProfileVisits: metric(null, null, null),
    revenue: metric(0, 0, null),
    ctr: metric(0.5, 0.5, 0),
    cpc: metric(2, 2, 0),
    cpm: metric(10, 10, 0),
    cpa: metric(null, null, null),
    costPerInstagramFollow: metric(null, null, null),
    costPerInstagramProfileVisit: metric(null, null, null),
    roas: metric(0, 0, null),
    frequency: metric(null, null, null),
    conversionRate: metric(0, 0, null),
    ...overrides,
  };
}

function buildAccumulator(metrics: AggregateMetrics): MetricAccumulator {
  return {
    spend: metrics.spend,
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    conversions: metrics.conversions || 0,
    instagramFollows: metrics.instagramFollows || 0,
    instagramProfileVisits: metrics.instagramProfileVisits || 0,
    revenue: metrics.revenue || 0,
    frequency: metrics.frequency || 0,
    hasConversions: metrics.conversions !== null,
    hasInstagramFollows: metrics.instagramFollows !== null,
    hasInstagramProfileVisits: metrics.instagramProfileVisits !== null,
    hasRevenue: metrics.revenue !== null,
    frequencyCount: metrics.frequency !== null ? 1 : 0,
  };
}

function buildWindow(metrics: AggregateMetrics, start: string, end: string, daysWithData: number): AggregateWindow {
  return {
    range: { start, end },
    totalDays: daysWithData,
    daysWithData,
    hasData: daysWithData > 0,
    totals: buildAccumulator(metrics),
    metrics,
  };
}

function metricsFromDetails(details: Record<InsightMetricName, InsightMetricDetails>, key: 'current' | 'baseline'): AggregateMetrics {
  return {
    spend: details.spend[key] || 0,
    impressions: details.impressions[key] || 0,
    clicks: details.clicks[key] || 0,
    conversions: details.conversions[key],
    instagramFollows: details.instagramFollows[key],
    instagramProfileVisits: details.instagramProfileVisits[key],
    revenue: details.revenue[key],
    ctr: details.ctr[key] || 0,
    cpc: details.cpc[key] || 0,
    cpm: details.cpm[key] || 0,
    cpa: details.cpa[key],
    costPerInstagramFollow: details.costPerInstagramFollow[key],
    costPerInstagramProfileVisit: details.costPerInstagramProfileVisit[key],
    roas: details.roas[key],
    frequency: details.frequency[key],
    conversionRate: details.conversionRate[key],
  };
}

function buildEntity(overrides: Partial<Record<InsightMetricName, InsightMetricDetails>> = {}): EvaluatedEntity {
  const metrics = buildMetrics(overrides);
  const currentMetrics = metricsFromDetails(metrics, 'current');
  const baselineMetrics = metricsFromDetails(metrics, 'baseline');
  const dailyAccumulator = buildAccumulator({
    ...currentMetrics,
    spend: currentMetrics.spend / 3,
    impressions: currentMetrics.impressions / 3,
    clicks: currentMetrics.clicks / 3,
    conversions: currentMetrics.conversions === null ? null : currentMetrics.conversions / 3,
    instagramFollows: currentMetrics.instagramFollows === null ? null : currentMetrics.instagramFollows / 3,
    instagramProfileVisits: currentMetrics.instagramProfileVisits === null ? null : currentMetrics.instagramProfileVisits / 3,
    revenue: currentMetrics.revenue === null ? null : currentMetrics.revenue / 3,
  });

  return {
    key: 'campaign:meta:account-1:campaign-1',
    seriesLevel: 'campaign',
    entityLevel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Prospecting',
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Growth Account',
    latestObservedDate: '2026-04-10',
    daily: new Map([
      ['2026-04-08', dailyAccumulator],
      ['2026-04-09', dailyAccumulator],
      ['2026-04-10', dailyAccumulator],
    ]),
    windows: {
      current: buildWindow(currentMetrics, '2026-04-08', '2026-04-10', 3),
      previousDay: buildWindow(baselineMetrics, '2026-04-07', '2026-04-07', 1),
      previousWindow: buildWindow(baselineMetrics, '2026-04-05', '2026-04-07', 3),
      trailing7Average: buildWindow(baselineMetrics, '2026-04-01', '2026-04-07', 7),
    },
    selectedBaseline: {
      key: 'previous_window',
      label: 'previous window',
      window: buildWindow(baselineMetrics, '2026-04-05', '2026-04-07', 3),
    },
    metrics,
  };
}

describe('buildCampaignDecisionContext', () => {
  const currentRange = { start: '2026-04-08', end: '2026-04-10' };

  it('does not treat zero ROAS as usable revenue attribution', () => {
    const context = buildCampaignDecisionContext({
      entity: buildEntity(),
      currentRange,
      interpretation: resolveAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }),
    });

    expect(context.primaryGoal).toBe('purchases');
    expect(context.hasRevenueSignal).toBe(false);
    expect(context.attributionQuality).toBe('none');
  });

  it('uses historical revenue signal to avoid misclassifying tracked direct response as unattributed', () => {
    const context = buildCampaignDecisionContext({
      entity: buildEntity({
        conversions: metric(0, 6, -100),
        revenue: metric(0, 300, -100),
        roas: metric(0, 3, -100),
      }),
      currentRange,
      interpretation: resolveAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }),
    });

    expect(context.hasRevenueSignal).toBe(false);
    expect(context.attributionQuality).toBe('partial');
  });

  it('uses audience outcomes as evidence for audience-growth accounts', () => {
    const context = buildCampaignDecisionContext({
      entity: buildEntity({
        clicks: metric(90, 80, 12.5),
        instagramFollows: metric(15, 8, 87.5),
        costPerInstagramFollow: metric(8, 12, -33),
      }),
      currentRange,
      metadata: { startDate: '2026-03-25' },
      interpretation: resolveAccountInterpretation({ funnelType: 'audienceGrowth', primaryKpi: 'costPerFollower' }),
    });

    expect(context.primaryGoal).toBe('audience_growth');
    expect(context.conversionQualityTier).toBe('audience_join');
    expect(context.conversionStrength).toBe('soft');
    expect(context.evidenceQuality).toBe('moderate');
    expect(context.recommendationStrengthCap).toBe('soft_action');
  });

  it('uses campaign metadata before account defaults when inferring traffic goals and budget scale', () => {
    const context = buildCampaignDecisionContext({
      entity: buildEntity({
        spend: metric(50, 0, null),
        clicks: metric(80, 0, null),
        conversions: metric(0, 0, null),
        revenue: metric(0, 0, null),
      }),
      currentRange,
      metadata: {
        objective: 'LINK_CLICKS',
        dailyBudgetMinor: 1_000_000,
        startDate: '2026-04-09',
      },
      interpretation: resolveAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }),
    });

    expect(context.primaryGoal).toBe('traffic');
    expect(context.spendTier).toBe('enterprise');
    expect(context.lifecycleStage).toBe('new');
    expect(context.recommendationStrengthCap).toBe('monitor');
  });

  it('uses campaign name and profile visits to identify audience-growth campaigns without ROAS attribution', () => {
    const context = buildCampaignDecisionContext({
      entity: buildEntity({
        clicks: metric(120, 80, 50),
        conversions: metric(0, 0, null),
        instagramProfileVisits: metric(60, 40, 50),
        costPerInstagramProfileVisit: metric(2, 3, -33),
        revenue: metric(0, 0, null),
        roas: metric(0, 0, null),
      }),
      currentRange,
      metadata: {
        campaignName: 'Instagram profile visits TOF',
        startDate: '2026-03-25',
      },
      interpretation: resolveAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }),
    });

    expect(context.primaryGoal).toBe('audience_growth');
    expect(context.hasProfileVisitSignal).toBe(true);
    expect(context.conversionQualityTier).toBe('profile_visit');
    expect(context.conversionStrength).toBe('soft');
    expect(context.attributionQuality).toBe('weak');
    expect(context.hasRevenueSignal).toBe(false);
  });

  it('keeps purchase conversion quality when profile visits are only a secondary signal', () => {
    const context = buildCampaignDecisionContext({
      entity: buildEntity({
        conversions: metric(6, 4, 50),
        instagramProfileVisits: metric(45, 30, 50),
        revenue: metric(360, 240, 50),
        roas: metric(3, 2.4, 25),
      }),
      currentRange,
      metadata: {
        campaignName: 'Purchase retargeting',
        startDate: '2026-03-25',
      },
      interpretation: resolveAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }),
    });

    expect(context.primaryGoal).toBe('purchases');
    expect(context.hasProfileVisitSignal).toBe(true);
    expect(context.conversionQualityTier).toBe('purchase');
    expect(context.conversionStrength).toBe('hard');
  });
});
