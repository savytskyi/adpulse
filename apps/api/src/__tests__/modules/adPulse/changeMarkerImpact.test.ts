import {
  determineChangeMarkerStatus,
  getChangeMarkerMetricDefinitions,
  percentDelta,
  resolveTopImpactMetricChange,
} from '../../../modules/adPulse/insights/changeMarkers/changeMarkerImpact';
import type { ReportSummary } from '../../../modules/adPulse/types';

function buildSummary(overrides: Partial<ReportSummary> = {}): ReportSummary {
  return {
    spend: 100,
    impressions: 1000,
    clicks: 100,
    ctr: 10,
    cpc: 1,
    conversions: 10,
    cpa: 10,
    instagramFollows: null,
    costPerInstagramFollow: null,
    revenue: 200,
    roas: 2,
    ...overrides,
  };
}

describe('changeMarkerImpact', () => {
  it('computes percent deltas safely for missing and zero baselines', () => {
    expect(percentDelta(null, 10)).toBeNull();
    expect(percentDelta(10, null)).toBeNull();
    expect(percentDelta(0, 0)).toBe(0);
    expect(percentDelta(8, 0)).toBeNull();
    expect(percentDelta(-50, -100)).toBe(50);
    expect(percentDelta(-150, -100)).toBe(-50);
    expect(percentDelta(75, 100)).toBe(-25);
  });

  it('treats spend as score-driving only for budget-sensitive marker types', () => {
    const genericSpend = getChangeMarkerMetricDefinitions('changed_landing_page')
      .find((metric) => metric.key === 'spend');
    const increasedBudgetSpend = getChangeMarkerMetricDefinitions('increased_budget')
      .find((metric) => metric.key === 'spend');
    const pausedCampaignSpend = getChangeMarkerMetricDefinitions('paused_campaign')
      .find((metric) => metric.key === 'spend');

    expect(genericSpend).toMatchObject({ priority: 'other', betterWhenHigher: true, scoreImpact: false });
    expect(increasedBudgetSpend).toMatchObject({ priority: 'primary', betterWhenHigher: true, scoreImpact: true });
    expect(pausedCampaignSpend).toMatchObject({ priority: 'primary', betterWhenHigher: false, scoreImpact: true });
  });

  it('ignores non-meaningful movement and non-budget spend changes when deciding status', () => {
    expect(determineChangeMarkerStatus(
      buildSummary({ conversions: 100, revenue: 1000, roas: 4, cpa: 10 }),
      buildSummary({ conversions: 105, revenue: 1040, roas: 4.1, cpa: 9.6 }),
      'changed_offer',
    )).toBe('neutral');

    expect(determineChangeMarkerStatus(
      buildSummary({ spend: 100 }),
      buildSummary({ spend: 180 }),
      'changed_landing_page',
    )).toBe('neutral');
  });

  it('classifies improved, worsened, and mixed impacts from weighted business metrics', () => {
    expect(determineChangeMarkerStatus(
      buildSummary({ conversions: 10, revenue: 200, roas: 2, cpa: 10 }),
      buildSummary({ conversions: 13, revenue: 280, roas: 2.8, cpa: 7 }),
      'changed_offer',
    )).toBe('improved');

    expect(determineChangeMarkerStatus(
      buildSummary({ conversions: 10, revenue: 200, roas: 2, cpa: 10 }),
      buildSummary({ conversions: 7, revenue: 120, roas: 1.2, cpa: 16 }),
      'changed_offer',
    )).toBe('worsened');

    expect(determineChangeMarkerStatus(
      buildSummary({ conversions: 10, conversionRate: 10, revenue: 200, roas: 2, cpa: 10 }),
      buildSummary({ conversions: 13, conversionRate: 13, revenue: 160, roas: 1.4, cpa: 14 }),
      'changed_offer',
    )).toBe('inconclusive');
  });

  it('uses goal-aware metrics for creative, landing page, offer, and audience-growth changes', () => {
    expect(getChangeMarkerMetricDefinitions('updated_creative').filter((metric) => metric.priority === 'primary').map((metric) => metric.key)).toEqual([
      'ctr',
      'cpc',
    ]);

    expect(getChangeMarkerMetricDefinitions('changed_landing_page').filter((metric) => metric.priority === 'primary').map((metric) => metric.key)).toEqual([
      'conversionRate',
      'revenue',
      'roas',
      'cpa',
    ]);

    expect(getChangeMarkerMetricDefinitions('changed_offer').filter((metric) => metric.priority === 'primary').map((metric) => metric.key)).toEqual([
      'conversionRate',
      'revenue',
      'roas',
      'cpa',
    ]);

    expect(getChangeMarkerMetricDefinitions('updated_creative', 'audience_growth').filter((metric) => metric.priority === 'primary').map((metric) => metric.key)).toEqual([
      'newAudience',
      'costPerNewAudience',
      'audienceLoss',
      'audienceLeakRate',
      'audiencePaybackRatio',
      'instagramFollows',
      'costPerInstagramFollow',
      'instagramProfileVisits',
      'costPerInstagramProfileVisit',
    ]);
  });

  it('lets audience-growth evidence drive status when the account goal is audience building', () => {
    expect(determineChangeMarkerStatus(
      buildSummary({ instagramFollows: 2, costPerInstagramFollow: 25, conversions: 1, revenue: null, roas: null }),
      buildSummary({ instagramFollows: 5, costPerInstagramFollow: 12, conversions: 1, revenue: null, roas: null }),
      'updated_creative',
      'audience_growth',
    )).toBe('improved');
  });

  it('uses category hints without letting lifestyle changes be judged by CTR or CPC alone', () => {
    expect(getChangeMarkerMetricDefinitions('other', 'standard', 'product').filter((metric) => metric.priority === 'primary').map((metric) => metric.key).slice(0, 3)).toEqual([
      'conversions',
      'conversionRate',
      'revenue',
    ]);

    expect(determineChangeMarkerStatus(
      buildSummary({ ctr: 1, cpc: 2, conversions: 2, revenue: 200, roas: 2 }),
      buildSummary({ ctr: 2, cpc: 1, conversions: 2, revenue: 200, roas: 2 }),
      'updated_creative',
      'standard',
      'lifestyle',
    )).toBe('neutral');

    expect(determineChangeMarkerStatus(
      buildSummary({ conversions: 2, revenue: 200, roas: 2 }),
      buildSummary({ conversions: 4, revenue: 360, roas: 3.6 }),
      'other',
      'standard',
      'lifestyle',
    )).toBe('improved');
  });

  it('uses real audience loss and payback metrics when they are present', () => {
    expect(determineChangeMarkerStatus(
      buildSummary({ newAudience: 4, costPerNewAudience: 20, audienceLoss: 5, audienceLeakRate: 125, audiencePaybackRatio: 0.8, revenue: null, roas: null }),
      buildSummary({ newAudience: 6, costPerNewAudience: 12, audienceLoss: 2, audienceLeakRate: 33.33, audiencePaybackRatio: 1.6, revenue: null, roas: null }),
      'updated_creative',
      'audience_growth',
    )).toBe('improved');
  });

  it('selects the strongest status-matching impact metric for summaries', () => {
    const topWorsened = resolveTopImpactMetricChange(
      'changed_offer',
      'worsened',
      buildSummary({ conversions: 10, revenue: 200, roas: 2, cpa: 10 }),
      buildSummary({ conversions: 12, revenue: 160, roas: 1.5, cpa: 19 }),
    );

    expect(topWorsened).toMatchObject({
      key: 'cpa',
      direction: 'worsened',
      beforeValue: 10,
      afterValue: 19,
      delta: 90,
    });

    expect(resolveTopImpactMetricChange(
      'changed_landing_page',
      'improved',
      buildSummary({ spend: 100 }),
      buildSummary({ spend: 180 }),
    )).toBeNull();
  });
});
