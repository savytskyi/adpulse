import { resolveAccountInterpretation } from '../../adMetrics/accountInterpretation';
import { evaluateScalingOpportunity } from './scalingOpportunity';
import type {
  AggregateMetrics,
  AggregateWindow,
  EvaluatedEntity,
  InsightMetricDetails,
  InsightMetricName,
  RuleEvaluationContext,
} from '../types';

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

function metric(current: number | null, baseline: number | null, deltaPercentage: number | null): InsightMetricDetails {
  return {
    current,
    baseline,
    deltaPercentage,
    comparison: 'trailing_7d_avg',
  };
}

function buildMetrics(overrides: Partial<Record<InsightMetricName, InsightMetricDetails>> = {}) {
  const metrics = Object.fromEntries(
    metricNames.map((metricName) => [metricName, metric(null, null, null)]),
  ) as Record<InsightMetricName, InsightMetricDetails>;

  return {
    ...metrics,
    spend: metric(120, 120, 0),
    impressions: metric(12000, 11000, 9),
    clicks: metric(140, 120, 17),
    conversions: metric(8, 4, 100),
    revenue: metric(360, 200, 80),
    cpa: metric(15, 30, -50),
    roas: metric(3, 1.7, 76),
    conversionRate: metric(5.7, 3.3, 73),
    ...overrides,
  };
}

function buildWindow(metrics: Pick<AggregateMetrics, 'spend' | 'impressions' | 'clicks'> & Partial<AggregateMetrics>, days: number): AggregateWindow {
  const conversions = metrics.conversions ?? null;
  const instagramFollows = metrics.instagramFollows ?? null;
  const instagramProfileVisits = metrics.instagramProfileVisits ?? null;
  const revenue = metrics.revenue ?? null;

  return {
    range: { start: '2026-04-01', end: '2026-04-07' },
    totalDays: days,
    daysWithData: days,
    hasData: true,
    totals: {
      spend: metrics.spend,
      impressions: metrics.impressions,
      clicks: metrics.clicks,
      conversions: conversions ?? 0,
      instagramFollows: instagramFollows ?? 0,
      instagramProfileVisits: instagramProfileVisits ?? 0,
      revenue: revenue ?? 0,
      frequency: metrics.frequency ?? 0,
      hasConversions: conversions !== null,
      hasInstagramFollows: instagramFollows !== null,
      hasInstagramProfileVisits: instagramProfileVisits !== null,
      hasRevenue: revenue !== null,
      frequencyCount: metrics.frequency !== null && metrics.frequency !== undefined ? days : 0,
    },
    metrics: {
      spend: metrics.spend,
      impressions: metrics.impressions,
      clicks: metrics.clicks,
      conversions,
      instagramFollows,
      instagramProfileVisits,
      revenue,
      ctr: metrics.ctr ?? 0,
      cpc: metrics.cpc ?? 0,
      cpm: metrics.cpm ?? 0,
      cpa: metrics.cpa ?? null,
      costPerInstagramFollow: metrics.costPerInstagramFollow ?? null,
      costPerInstagramProfileVisit: metrics.costPerInstagramProfileVisit ?? null,
      roas: metrics.roas ?? null,
      frequency: metrics.frequency ?? null,
      conversionRate: metrics.conversionRate ?? null,
    },
  };
}

function buildEntity(overrides: Partial<EvaluatedEntity> = {}): EvaluatedEntity {
  const metrics = buildMetrics(overrides.metrics as Partial<Record<InsightMetricName, InsightMetricDetails>> | undefined);
  const currentWindow = buildWindow({
    spend: metrics.spend.current || 0,
    impressions: metrics.impressions.current || 0,
    clicks: metrics.clicks.current || 0,
    conversions: metrics.conversions.current,
    revenue: metrics.revenue.current,
    cpa: metrics.cpa.current,
    roas: metrics.roas.current,
    conversionRate: metrics.conversionRate.current,
  }, 3);
  const baselineWindow = buildWindow({
    spend: metrics.spend.baseline || 0,
    impressions: metrics.impressions.baseline || 0,
    clicks: metrics.clicks.baseline || 0,
    conversions: metrics.conversions.baseline,
    revenue: metrics.revenue.baseline,
    cpa: metrics.cpa.baseline,
    roas: metrics.roas.baseline,
    conversionRate: metrics.conversionRate.baseline,
  }, 7);

  return {
    key: 'campaign:campaign-1',
    seriesLevel: 'campaign',
    entityLevel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Prospecting Winners',
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Growth Account',
    latestObservedDate: '2026-04-27',
    daily: new Map(),
    windows: {
      current: currentWindow,
      previousDay: baselineWindow,
      previousWindow: baselineWindow,
      trailing7Average: baselineWindow,
    },
    selectedBaseline: {
      key: 'trailing_7d_avg',
      label: 'Trailing 7-day average',
      window: baselineWindow,
    },
    metrics,
    ...overrides,
  };
}

function buildContext(overrides: Partial<RuleEvaluationContext> = {}): RuleEvaluationContext {
  return {
    currentRange: { start: '2026-04-27', end: '2026-04-29' },
    windowLabel: 'current window',
    includeDebug: false,
    interpretation: resolveAccountInterpretation(),
    activeCurrentPlatforms: new Set(['meta']),
    activeCurrentAccountIds: new Set(['account-1']),
    ...overrides,
  };
}

describe('evaluateScalingOpportunity', () => {
  it('returns no insight when there is no baseline to compare against', () => {
    const insight = evaluateScalingOpportunity(buildEntity({ selectedBaseline: null }), buildContext());

    expect(insight).toBeNull();
  });

  it('does not recommend scaling below the minimum spend floor', () => {
    const insight = evaluateScalingOpportunity(buildEntity({
      metrics: buildMetrics({ spend: metric(19, 80, -76) }),
    }), buildContext());

    expect(insight).toBeNull();
  });

  it('flags a high-confidence CPA drop as scale-ready and explains stable spend', () => {
    const insight = evaluateScalingOpportunity(buildEntity(), buildContext());

    expect(insight).toEqual(expect.objectContaining({
      type: 'scaling_opportunity',
      statusLabel: 'Scale-ready',
      entityName: 'Prospecting Winners',
      whatHappened: 'CPA is much lower than usual.',
      why: 'Spend stayed close to normal while results improved.',
      action: 'Increase this budget by 20%.',
    }));
    expect(insight?.confidence).toBeGreaterThanOrEqual(0.7);
    expect(insight?.metrics).toEqual(expect.objectContaining({
      spend: expect.objectContaining({ current: 120, baseline: 120 }),
      conversions: expect.objectContaining({ current: 8, baseline: 4 }),
      cpa: expect.objectContaining({ current: 15, baseline: 30, deltaPercentage: -50 }),
      roas: expect.objectContaining({ current: 3, baseline: 1.7 }),
    }));
  });

  it('uses ROAS copy when returns improve but CPA does not materially drop', () => {
    const insight = evaluateScalingOpportunity(buildEntity({
      metrics: buildMetrics({
        cpa: metric(28, 30, -7),
        roas: metric(2.8, 1.8, 56),
      }),
    }), buildContext());

    expect(insight).toEqual(expect.objectContaining({
      type: 'scaling_opportunity',
      whatHappened: 'You are getting more back for the money spent.',
      why: 'Spend stayed close to normal while results improved.',
    }));
  });

  it('uses business-specific result labels when conversions rise without a matching spend jump', () => {
    const insight = evaluateScalingOpportunity(buildEntity({
      metrics: buildMetrics({
        cpa: metric(30, 30, 0),
        roas: metric(null, null, null),
        conversions: metric(9, 5, 80),
        spend: metric(132, 120, 10),
      }),
    }), buildContext({
      interpretation: resolveAccountInterpretation({ funnelType: 'leadGenDelayedConversion', primaryKpi: 'lead' }),
    }));

    expect(insight).toEqual(expect.objectContaining({
      type: 'scaling_opportunity',
      statusLabel: 'Measured scale candidate',
      whatHappened: 'leads are rising without the same jump in spend.',
      action: 'Increase this budget by 20%.',
    }));
  });

  it('rejects apparent result growth when it was bought by too large a spend increase', () => {
    const insight = evaluateScalingOpportunity(buildEntity({
      metrics: buildMetrics({
        cpa: metric(30, 30, 0),
        roas: metric(null, null, null),
        conversions: metric(9, 5, 80),
        spend: metric(180, 120, 50),
      }),
    }), buildContext());

    expect(insight).toBeNull();
  });

  it('rejects scaling when the current ROAS is still below the quality floor', () => {
    const insight = evaluateScalingOpportunity(buildEntity({
      metrics: buildMetrics({ roas: metric(1.2, 0.8, 50) }),
    }), buildContext());

    expect(insight).toBeNull();
  });
});
