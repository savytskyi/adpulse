import { analyzeInsights } from './pipeline';
import { resolveAccountInterpretation } from '../adMetrics/accountInterpretation';
import type { DailyMetricRow } from './types';

function buildDate(day: number): string {
  return `2026-04-${String(day).padStart(2, '0')}`;
}

function buildCampaignRows(
  campaignId: string,
  campaignName: string,
  metricsByDate: Array<{
    date: string;
    platform?: 'meta' | 'google' | 'linkedin';
    accountId?: string;
    accountName?: string;
    currency?: string | null;
    entityLevel?: 'campaign' | 'subcampaign';
    entityId?: string;
    entityName?: string;
    adSetId?: string | null;
    adSetName?: string | null;
    status?: string | null;
    spend: number;
    impressions: number;
    clicks: number;
    conversions?: number | null;
    instagramFollows?: number | null;
    instagramProfileVisits?: number | null;
    revenue?: number | null;
    frequency?: number | null;
    objective?: string | null;
    optimizationGoal?: string | null;
    bidStrategy?: string | null;
    dailyBudgetMinor?: number | null;
    lifetimeBudgetMinor?: number | null;
    startDate?: string | null;
    endDate?: string | null;
  }>,
): DailyMetricRow[] {
  return metricsByDate.map((metrics) => ({
    date: metrics.date,
    platform: metrics.platform || 'meta',
    accountId: metrics.accountId || 'account-1',
    accountName: metrics.accountName || 'Growth Account',
    currency: metrics.currency ?? 'EUR',
    entityLevel: metrics.entityLevel,
    entityId: metrics.entityId,
    entityName: metrics.entityName,
    adSetId: metrics.adSetId ?? null,
    adSetName: metrics.adSetName ?? null,
    campaignId,
    campaignName,
    status: metrics.status ?? null,
    spend: metrics.spend,
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    conversions: metrics.conversions ?? null,
    instagramFollows: metrics.instagramFollows ?? null,
    instagramProfileVisits: metrics.instagramProfileVisits ?? null,
    revenue: metrics.revenue ?? null,
    frequency: metrics.frequency ?? null,
    objective: metrics.objective ?? null,
    optimizationGoal: metrics.optimizationGoal ?? null,
    bidStrategy: metrics.bidStrategy ?? null,
    dailyBudgetMinor: metrics.dailyBudgetMinor ?? null,
    lifetimeBudgetMinor: metrics.lifetimeBudgetMinor ?? null,
    startDate: metrics.startDate ?? null,
    endDate: metrics.endDate ?? null,
  }));
}

function buildBaseline(
  factory: (day: number) => {
    spend: number;
    impressions: number;
    clicks: number;
    conversions?: number | null;
    revenue?: number | null;
    frequency?: number | null;
  },
): DailyMetricRow[] {
  const rows: DailyMetricRow[] = [];

  for (let day = 1; day <= 7; day += 1) {
    rows.push(...buildCampaignRows('campaign-1', 'Main Campaign', [{ date: buildDate(day), ...factory(day) }]));
  }

  return rows;
}

describe('analyzeInsights', () => {
  const currentRange = { start: buildDate(8), end: buildDate(8) };

  it('does not flag traffic outcomes above clicks as broken purchase tracking', () => {
    const rows = buildCampaignRows('campaign-1', '21.05 traffic TOF LAL', [
      {
        date: buildDate(8),
        spend: 46.34,
        impressions: 14_863,
        clicks: 289,
        conversions: 400,
        revenue: 0,
        objective: 'OUTCOME_TRAFFIC',
        optimizationGoal: 'LINK_CLICKS',
      },
    ]);

    const result = analyzeInsights({ rows, currentRange });

    expect(result.anomalies?.map((anomaly) => anomaly.type)).not.toContain('tracking_broken');
  });

  it('detects a campaign-level performance drop with confidence', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 100, impressions: 9500, clicks: 82, conversions: 5, revenue: 180 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('performance_drop');
    expect(result.insights[0]?.entityLevel).toBe('campaign');
    expect(result.insights[0]?.whatHappened).toContain('Conversions fell from 10 to 5');
    expect(result.insights[0]?.confidence).toBeGreaterThan(0.5);
    expect(result.insights[0]?.narrative).toEqual(expect.objectContaining({
      mainDiagnosis: 'Main Campaign performance is slipping.',
      primaryAction: result.insights[0]?.action,
    }));
    expect(result.insights[0]?.narrative?.supportingSignals).toEqual(expect.arrayContaining(['conversions fell 50%']));
    expect(result.summary.length).toBeGreaterThan(0);
  });

  it('uses true wasted spend only when zero-result traffic has strong enough evidence', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 120, impressions: 60000, clicks: 20, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 120, impressions: 61000, clicks: 22, conversions: 0, revenue: 0 },
        { date: buildDate(10), spend: 120, impressions: 62000, clicks: 24, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(14) });

    expect(result.insights[0]?.type).toBe('wasted_spend');
    expect(result.insights[0]?.severity).toBe('critical');
    expect(result.insights[0]?.decisionReadiness).toBe('actionable');
    expect(result.insights[0]?.whatHappened).toContain('You spent €360 for 66 clicks and got 0 conversions');
    expect(result.insights[0]?.statusLabel).toBe('Wasting spend');
    expect(result.insights[0]?.action).toBe('Pause Main Campaign.');
    expect(result.insights[0]?.confidence).toBeGreaterThan(0);
    expect(result.insights[0]?.confidence).toBeLessThanOrEqual(1);
    expect(result.globalRecommendation).toEqual(expect.objectContaining({
      summary: 'Pause Main Campaign first before making bigger moves elsewhere.',
      steps: expect.arrayContaining(['Pause Main Campaign first.']),
    }));
    expect(result.insights[0]?.priority).toEqual(expect.objectContaining({
      tier: 'fix_now',
      summary: 'High spend + no conversions',
      explanation: expect.stringContaining('High priority'),
    }));
  });

  it('excludes paused campaigns from insight calculations', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), status: 'PAUSED', spend: 120, impressions: 60000, clicks: 20, conversions: 0, revenue: 0 },
        { date: buildDate(9), status: 'PAUSED', spend: 120, impressions: 61000, clicks: 22, conversions: 0, revenue: 0 },
        { date: buildDate(10), status: 'PAUSED', spend: 120, impressions: 62000, clicks: 24, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(14) });

    expect(result.insights).toEqual([]);
    expect(result.overview?.evaluatedCampaigns).toBe(0);
    expect(result.overview?.fixNow).toBe(0);
    expect(result.summary).toBe('No active campaign activity landed in this range.');
    expect(result.meta.availableDataDays).toBe(0);
    expect(result.globalRecommendation?.summary || '').not.toMatch(/\bPause Main Campaign\b/i);
    expect(result.globalRecommendation?.steps.join(' ') || '').not.toMatch(/\bPause Main Campaign\b/i);
  });

  it('keeps paused campaigns out when active campaigns still need attention', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), status: 'PAUSED', spend: 100, impressions: 9500, clicks: 82, conversions: 5, revenue: 180 },
        { date: buildDate(9), status: 'PAUSED', spend: 100, impressions: 9400, clicks: 80, conversions: 4, revenue: 150 },
        { date: buildDate(10), status: 'PAUSED', spend: 100, impressions: 9300, clicks: 78, conversions: 3, revenue: 120 },
      ]),
      ...buildCampaignRows('campaign-2', 'Active Campaign', [
        ...Array.from({ length: 7 }, (_, index) => ({
          date: buildDate(index + 1),
          status: 'ACTIVE',
          spend: 100,
          impressions: 10000,
          clicks: 100,
          conversions: 10,
          revenue: 400,
        })),
        { date: buildDate(8), status: 'ACTIVE', spend: 100, impressions: 9500, clicks: 82, conversions: 5, revenue: 180 },
        { date: buildDate(9), status: 'ACTIVE', spend: 100, impressions: 9400, clicks: 80, conversions: 4, revenue: 150 },
        { date: buildDate(10), status: 'ACTIVE', spend: 100, impressions: 9300, clicks: 78, conversions: 3, revenue: 120 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(14) });

    expect(result.insights.length).toBeGreaterThan(0);
    expect(result.insights.every((insight) => insight.entityName !== 'Main Campaign')).toBe(true);
    expect(result.insights[0]?.entityName).toBe('Active Campaign');
    expect(result.overview?.evaluatedCampaigns).toBe(1);
    expect(result.summary).toContain('Active Campaign');
    expect(result.summary).not.toContain('Main Campaign');
    expect(result.globalRecommendation?.summary || '').not.toMatch(/\bPause Main Campaign\b/i);
    expect(result.globalRecommendation?.steps.join(' ') || '').not.toMatch(/\bPause Main Campaign\b/i);
  });

  it('classifies the account summary from active visible campaigns, not paused TOF campaigns', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-active', 'Purchase Campaign', [{
        date: buildDate(index + 1),
        status: 'ACTIVE',
        spend: 100,
        impressions: 10000,
        clicks: 100,
        conversions: 10,
        revenue: 400,
      }])).flat(),
      ...buildCampaignRows('campaign-paused-tof', 'Instagram profile visits TOF', [
        { date: buildDate(8), status: 'PAUSED', spend: 300, impressions: 50000, clicks: 600, conversions: 0, instagramProfileVisits: 400, revenue: 0, objective: 'PROFILE_VISITS' },
        { date: buildDate(9), status: 'PAUSED', spend: 300, impressions: 51000, clicks: 620, conversions: 0, instagramProfileVisits: 410, revenue: 0, objective: 'PROFILE_VISITS' },
        { date: buildDate(10), status: 'PAUSED', spend: 300, impressions: 52000, clicks: 640, conversions: 0, instagramProfileVisits: 420, revenue: 0, objective: 'PROFILE_VISITS' },
      ]),
      ...buildCampaignRows('campaign-active', 'Purchase Campaign', [
        { date: buildDate(8), status: 'ACTIVE', spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400, objective: 'PURCHASE' },
        { date: buildDate(9), status: 'ACTIVE', spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400, objective: 'PURCHASE' },
        { date: buildDate(10), status: 'ACTIVE', spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400, objective: 'PURCHASE' },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(14) });

    expect(result.interpretation).toEqual(expect.objectContaining({
      observedGoalType: 'direct_response',
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    }));
    expect(result.interpretation?.narrative).not.toContain('audience-growth');
  });

  it('keeps meaningful traffic with zero outcomes in learning instead of escalating too early', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 20, impressions: 3000, clicks: 16, conversions: 1, revenue: 40 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 24, impressions: 3200, clicks: 18, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(9) });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Sparse outcomes');
    expect(result.insights[0]?.signalReason).toContain('outcomes');
    expect(result.insights[0]?.isProvisional).toBe(true);
    expect(result.insights[0]?.action).toBe('Let this gather a bit more outcome data before you change budgets or creative.');
    expect(result.insights[0]?.priority?.tier).toBe('learning');
    expect(result.insights[0]?.priority?.score).toBeLessThan(40);
  });

  it('keeps micro-budget traffic campaigns with zero revenue out of at-risk states', () => {
    const trafficRange = { start: buildDate(8), end: buildDate(10) };
    const rows = buildCampaignRows('campaign-traffic', 'TOF traffic test', [
      { date: buildDate(8), spend: 10, impressions: 2500, clicks: 20, conversions: 0, revenue: 0, objective: 'LINK_CLICKS', dailyBudgetMinor: 1000, startDate: buildDate(8) },
      { date: buildDate(9), spend: 10, impressions: 2600, clicks: 22, conversions: 0, revenue: 0, objective: 'LINK_CLICKS', dailyBudgetMinor: 1000, startDate: buildDate(8) },
      { date: buildDate(10), spend: 10, impressions: 2400, clicks: 18, conversions: 0, revenue: 0, objective: 'LINK_CLICKS', dailyBudgetMinor: 1000, startDate: buildDate(8) },
    ]);

    const result = analyzeInsights({ rows, currentRange: trafficRange, referenceDate: buildDate(10) });

    expect(result.insights[0]?.context).toEqual(expect.objectContaining({
      primaryGoal: 'traffic',
      spendTier: 'micro',
    }));
    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.priority?.tier).toBe('learning');
    expect(result.insights[0]?.why).toContain('Traffic efficiency is measurable, but revenue is not attributed yet');
    expect(result.insights[0]?.why).not.toContain('business outcomes');
  });

  it('uses profile visits as the primary audience-growth signal when revenue is absent', () => {
    const audienceRange = { start: buildDate(8), end: buildDate(10) };
    const rows = buildCampaignRows('campaign-profile', 'Instagram profile visits TOF', [
      { date: buildDate(8), spend: 30, impressions: 5000, clicks: 90, conversions: 0, instagramFollows: 0, instagramProfileVisits: 22, revenue: 0, objective: 'PROFILE_VISITS', startDate: buildDate(1) },
      { date: buildDate(9), spend: 30, impressions: 5200, clicks: 95, conversions: 0, instagramFollows: 0, instagramProfileVisits: 25, revenue: 0, objective: 'PROFILE_VISITS', startDate: buildDate(1) },
      { date: buildDate(10), spend: 30, impressions: 5100, clicks: 92, conversions: 0, instagramFollows: 0, instagramProfileVisits: 24, revenue: 0, objective: 'PROFILE_VISITS', startDate: buildDate(1) },
    ]);

    const result = analyzeInsights({ rows, currentRange: audienceRange, referenceDate: buildDate(10) });

    expect(result.insights[0]?.context).toEqual(expect.objectContaining({
      primaryGoal: 'audience_growth',
      attributionQuality: 'weak',
    }));
    expect(result.insights[0]?.metrics?.instagramProfileVisits?.current).toBe(71);
    expect(result.insights[0]?.whatHappened).toContain('profile visits');
    expect(result.insights[0]?.type).not.toBe('wasted_spend');
    expect(result.insights[0]?.why).not.toContain('ROAS');
    expect(result.insights[0]?.why).not.toContain('business outcomes');
    expect(result.interpretation).toEqual(expect.objectContaining({
      observedGoalType: 'audience_growth',
      funnelType: 'audienceGrowth',
      primaryKpi: 'audienceGrowth',
      narrative: 'This account is currently behaving like an audience-growth funnel.',
    }));
  });

  it('does not treat profile visits above clicks as a conversion tracking anomaly', () => {
    const rows = buildCampaignRows('campaign-profile-heavy', 'Демо трафік інста', [
      {
        date: buildDate(8),
        spend: 54.71,
        impressions: 17641,
        clicks: 520,
        conversions: 191,
        instagramFollows: 0,
        instagramProfileVisits: 644,
        revenue: 0,
        objective: 'PROFILE_VISITS',
        startDate: buildDate(1),
      },
    ]);

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(11) });

    expect(result.insights.some((insight) => insight.type === 'data_tracking_issue')).toBe(false);
    expect(result.insights[0]?.metrics?.instagramProfileVisits?.current).toBe(644);
    expect(result.insights[0]?.whatHappened).not.toContain('n/a conversions');
  });

  it('does not infer a conversion tracking anomaly from profile visits when conversion data is unavailable', () => {
    const rows = buildCampaignRows('campaign-profile-only', 'Instagram profile visits TOF', [
      {
        date: buildDate(8),
        spend: 54.71,
        impressions: 17641,
        clicks: 520,
        conversions: null,
        instagramFollows: 0,
        instagramProfileVisits: 644,
        revenue: null,
        objective: 'PROFILE_VISITS',
        startDate: buildDate(1),
      },
    ]);

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(11) });

    expect(result.insights.some((insight) => insight.type === 'data_tracking_issue')).toBe(false);
    expect(result.insights[0]?.metrics?.instagramProfileVisits?.current).toBe(644);
  });

  it('escalates a direct-response campaign with 100-plus clicks and zero conversions out of learning', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 70, impressions: 4200, clicks: 60, conversions: 4, revenue: 180 })),
      ...buildCampaignRows('campaign-1', 'Prospecting Push', [
        { date: buildDate(8), spend: 95, impressions: 6800, clicks: 112, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(11) });

    expect(result.insights[0]?.type).not.toBe('early_learning');
    expect(result.insights[0]?.statusLabel).not.toBe('Still learning');
    expect(result.insights[0]?.priority?.tier).toBe('fix_now');
    expect(result.insights[0]?.why).toContain('Enough clicks have landed to flag this as a likely waste case');
    expect(result.insights[0]?.priority?.explanation).toContain('likely waste case');
    expect(result.summary).toContain('needs attention first');
  });

  it('labels very quiet zero-conversion traffic as low volume instead of stable', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 12, impressions: 1800, clicks: 10, conversions: 1, revenue: 24 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 12, impressions: 1500, clicks: 9, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(9) });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Low volume');
    expect(result.insights[0]?.why).toContain('This campaign is active, but volume is still too low to call performance stable or weak yet.');
    expect(result.insights[0]?.action).toBe('Let this run longer and wait for more traffic before changing it.');
  });

  it('keeps a tiny zero-conversion campaign in low-volume learning', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 8, impressions: 900, clicks: 6, conversions: 1, revenue: 20 })),
      ...buildCampaignRows('campaign-1', 'Tiny Test', [
        { date: buildDate(8), spend: 5, impressions: 600, clicks: 4, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(9) });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Low volume');
    expect(result.insights[0]?.priority?.tier).toBe('learning');
    expect(result.insights[0]?.why).toContain('volume is still too low');
  });

  it('keeps a modest direct-response sample in learning when spend is meaningful but clicks are still limited', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(9) };
    const rows = [
      ...buildBaseline(() => ({ spend: 18, impressions: 2200, clicks: 18, conversions: 2, revenue: 60 })),
      ...buildCampaignRows('campaign-1', 'Early Prospecting', [
        { date: buildDate(8), spend: 20, impressions: 1700, clicks: 10, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 20, impressions: 1800, clicks: 10, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(11) });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Sparse outcomes');
    expect(result.insights[0]?.priority?.tier).toBe('learning');
  });

  it('keeps a real wasting-spend issue above a still-learning campaign', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-waste', 'Retargeting', [{
        date: buildDate(index + 1),
        spend: 90,
        impressions: 12000,
        clicks: 55,
        conversions: 4,
        revenue: 220,
      }])).flat(),
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-learning', 'Launch Test', [{
        date: buildDate(index + 1),
        spend: 12,
        impressions: 2200,
        clicks: 14,
        conversions: 1,
        revenue: 40,
      }])).flat(),
      ...buildCampaignRows('campaign-waste', 'Retargeting', [
        { date: buildDate(8), spend: 170, impressions: 18000, clicks: 72, conversions: 0, revenue: 0 },
      ]),
      ...buildCampaignRows('campaign-learning', 'Launch Test', [
        { date: buildDate(8), spend: 16, impressions: 2500, clicks: 16, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(10) });
    const learningInsight = result.insights.find((insight) => insight.entityName === 'Launch Test');

    expect(result.insights[0]?.entityName).toBe('Retargeting');
    expect(result.insights[0]?.priority).toEqual(expect.objectContaining({
      tier: 'fix_now',
      summary: 'High spend + no conversions',
    }));
    expect(learningInsight?.type).toBe('early_learning');
    expect(learningInsight?.priority?.tier).toBe('learning');
    expect((result.insights[0]?.priority?.score || 0)).toBeGreaterThan(learningInsight?.priority?.score || 0);
  });

  it('keeps recurring sparse-outcome campaigns out of stronger failure states', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(9) };
    const rows = [
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(4), spend: 18, impressions: 2200, clicks: 18, conversions: 1, revenue: 24 },
        { date: buildDate(5), spend: 18, impressions: 2100, clicks: 18, conversions: 0, revenue: 0 },
        { date: buildDate(6), spend: 18, impressions: 2200, clicks: 18, conversions: 1, revenue: 24 },
        { date: buildDate(7), spend: 18, impressions: 2100, clicks: 18, conversions: 0, revenue: 0 },
      ]),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 18, impressions: 2200, clicks: 18, conversions: 1, revenue: 24 },
        { date: buildDate(9), spend: 18, impressions: 2100, clicks: 18, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(10) });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Sparse outcomes');
    expect(result.insights[0]?.signalReason).toBe('Clicks are meaningful, but business outcomes are still sparse');
    expect(result.insights[0]?.decisionReadiness).toBe('too_early');
  });

  it('scales spend weighting by account size so the same spend carries more urgency on smaller accounts', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-small', 'Small Account Campaign', [{
        date: buildDate(index + 1),
        accountId: 'account-small',
        accountName: 'Small Account',
        spend: 18,
        impressions: 2600,
        clicks: 24,
        conversions: 2,
        revenue: 80,
      }])).flat(),
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-large', 'Large Account Campaign', [{
        date: buildDate(index + 1),
        accountId: 'account-large',
        accountName: 'Large Account',
        spend: 220,
        impressions: 28000,
        clicks: 110,
        conversions: 8,
        revenue: 420,
      }])).flat(),
      ...buildCampaignRows('campaign-small', 'Small Account Campaign', [
        {
          date: buildDate(8),
          accountId: 'account-small',
          accountName: 'Small Account',
          spend: 60,
          impressions: 4200,
          clicks: 42,
          conversions: 0,
          revenue: 0,
        },
      ]),
      ...buildCampaignRows('campaign-large', 'Large Account Campaign', [
        {
          date: buildDate(8),
          accountId: 'account-large',
          accountName: 'Large Account',
          spend: 60,
          impressions: 4200,
          clicks: 42,
          conversions: 0,
          revenue: 0,
        },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(10) });
    const smallAccountInsight = result.insights.find((insight) => insight.accountId === 'account-small');
    const largeAccountInsight = result.insights.find((insight) => insight.accountId === 'account-large');

    expect(smallAccountInsight?.priority?.summary).toContain('High spend');
    expect(largeAccountInsight?.priority?.summary).not.toContain('High spend');
    expect((smallAccountInsight?.priority?.score || 0)).toBeGreaterThan(largeAccountInsight?.priority?.score || 0);
  });

  it('detects a scaling opportunity', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 5, revenue: 220 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 105, impressions: 10100, clicks: 112, conversions: 8, revenue: 420 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('scaling_opportunity');
    expect(result.insights[0]?.statusLabel).toBe('Scale-ready');
    expect(result.insights[0]?.action).toBe('Increase Main Campaign budget by 20%.');
  });

  it('uses measured-scale language for strong audience-growth winners with softer outcome semantics', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-1', 'Creator Growth', [{
        date: buildDate(index + 1),
        platform: 'meta',
        spend: 42,
        impressions: 3600,
        clicks: 60,
        conversions: 4,
        revenue: null,
      }])).flat(),
      ...buildCampaignRows('campaign-1', 'Creator Growth', [
        { date: buildDate(8), platform: 'meta', spend: 50, impressions: 4800, clicks: 82, conversions: 9, revenue: null },
      ]),
    ];

    const result = analyzeInsights({
      rows,
      currentRange,
      interpretation: {
        funnelType: 'audienceGrowth',
        funnelTypeLabel: 'Audience growth / creator / infobiz',
        primaryKpi: 'costPerFollower',
        primaryKpiLabel: 'Cost per follower',
        narrative: 'This account is optimized for audience growth, not immediate sales.',
        detail: 'Primary KPI is cost per follower.',
        delayedMonetization: true,
        audienceBuildingMode: true,
        engagementSignalsCountAsSuccess: true,
        creativeFatigueSensitive: true,
        primaryResultSingular: 'follower',
        primaryResultPlural: 'followers',
        costMetricLabel: 'cost per follower',
        usesCustomPrimaryResultLabels: true,
      },
    });

    expect(result.insights[0]?.type).toBe('scaling_opportunity');
    expect(result.insights[0]?.statusLabel).toBe('Measured scale candidate');
    expect(result.summary).toBe('Creator Growth is the clearest measured scale candidate right now.');
    expect(result.globalRecommendation?.steps).toContain('Use Creator Growth for the next measured budget test.');
  });

  it('keeps a relatively cheap campaign out of scale-ready language when absolute return is still weak', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 90, impressions: 9000, clicks: 90, conversions: 3, revenue: 27 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 95, impressions: 9400, clicks: 100, conversions: 4, revenue: 76 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('positive_spike');
    expect(result.insights[0]?.statusLabel).toBe('Early positive signal');
  });

  it('keeps the global recommendation aligned with the displayed top insights when the response is limited', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-loss', 'Loss Maker', [{
        date: buildDate(index + 1),
        spend: 80,
        impressions: 12000,
        clicks: 45,
        conversions: 4,
        revenue: 240,
      }])).flat(),
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-winner', 'Winner', [{
        date: buildDate(index + 1),
        spend: 100,
        impressions: 10000,
        clicks: 100,
        conversions: 5,
        revenue: 220,
      }])).flat(),
      ...buildCampaignRows('campaign-loss', 'Loss Maker', [
        { date: buildDate(8), spend: 170, impressions: 18000, clicks: 72, conversions: 0, revenue: 0 },
      ]),
      ...buildCampaignRows('campaign-winner', 'Winner', [
        { date: buildDate(8), spend: 105, impressions: 10100, clicks: 112, conversions: 8, revenue: 420 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(10), limit: 1 });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.entityName).toBe('Loss Maker');
    expect(result.globalRecommendation).toEqual(expect.objectContaining({
      summary: 'Pause Loss Maker first before making bigger moves elsewhere.',
      steps: expect.arrayContaining(['Pause Loss Maker first.']),
    }));
    expect(result.globalRecommendation?.summary).not.toContain('Winner');
  });

  it('supports multi-day current ranges', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 8, revenue: 320 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 90, impressions: 9800, clicks: 88, conversions: 4, revenue: 140 },
        { date: buildDate(9), spend: 90, impressions: 9700, clicks: 87, conversions: 4, revenue: 135 },
        { date: buildDate(10), spend: 90, impressions: 9600, clicks: 86, conversions: 4, revenue: 130 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange });

    expect(result.insights[0]).toBeDefined();
    expect(result.range).toEqual(multiDayRange);
  });

  it('counts only selected-range data days in insights metadata', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 8, revenue: 320 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 90, impressions: 9800, clicks: 88, conversions: 4, revenue: 140 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange });

    expect(result.meta.availableDataDays).toBe(1);
    expect(result.meta.latestDataDate).toBe(buildDate(8));
  });

  it('prefers the trailing 7-day average when enough history exists', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [{ date: buildDate(8), spend: 100, impressions: 9500, clicks: 82, conversions: 5, revenue: 180 }]),
    ];

    const result = analyzeInsights({ rows, currentRange, includeDebug: true });

    expect(result.insights[0]?.debug?.baselineWindow.key).toBe('trailing_7d_avg');
  });

  it('falls back to the previous day when 7-day history is missing', () => {
    const rows = [
      ...buildCampaignRows('campaign-1', 'Main Campaign', [{ date: buildDate(7), spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400 }]),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [{ date: buildDate(8), spend: 100, impressions: 9500, clicks: 82, conversions: 5, revenue: 180 }]),
    ];

    const result = analyzeInsights({ rows, currentRange, includeDebug: true });

    expect(result.insights[0]?.debug?.baselineWindow.key).toBe('previous_day');
  });

  it('uses the previous window for multi-day ranges when trailing history is not available', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(5), spend: 100, impressions: 10000, clicks: 100, conversions: 8, revenue: 320 },
        { date: buildDate(6), spend: 100, impressions: 10000, clicks: 100, conversions: 8, revenue: 320 },
        { date: buildDate(7), spend: 100, impressions: 10000, clicks: 100, conversions: 8, revenue: 320 },
        { date: buildDate(8), spend: 90, impressions: 9800, clicks: 88, conversions: 4, revenue: 140 },
        { date: buildDate(9), spend: 90, impressions: 9700, clicks: 87, conversions: 4, revenue: 135 },
        { date: buildDate(10), spend: 90, impressions: 9600, clicks: 86, conversions: 4, revenue: 130 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, includeDebug: true });

    expect(result.insights[0]?.debug?.baselineWindow.key).toBe('previous_window');
  });

  it('detects a cost increase when click or reach costs rise without better results', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 6, revenue: 300 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 150, impressions: 10000, clicks: 100, conversions: 6, revenue: 300 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('cost_increase');
    expect(result.insights[0]?.action).toBe('Review bids and placements before reducing spend.');
  });

  it('prefers engagement drop over cost increase when clicks fall hard', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 20000, clicks: 400, conversions: 8, revenue: 240, frequency: 1.4 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 130, impressions: 21000, clicks: 250, conversions: 7, revenue: 220, frequency: 2.1 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('engagement_drop');
    expect(result.insights[0]?.action).toBe('Review and refresh the creative before cutting budget.');
  });

  it('handles missing clicks by flagging a sharp engagement drop', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 50, conversions: 4, revenue: 180 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 80, impressions: 12100, clicks: 0, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]).toBeDefined();
  });

  it('detects a data tracking issue', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 70, impressions: 9000, clicks: 55, conversions: 3, revenue: 150 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 85, impressions: 0, clicks: 0, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('data_tracking_issue');
    expect(result.insights[0]?.severity).toBe('critical');
    expect(result.insights[0]?.whatHappened).toContain('Spend was €85 but impressions and clicks were 0');
    expect(result.insights[0]?.action).toBe('Fix conversion tracking before spending more.');
    expect(result.insights[0]?.whatHappened).not.toContain('n/a conversions');
  });

  it('adds automatic operational anomalies to the insights response', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-1', 'Main Campaign', [{
        date: buildDate(index + 1),
        status: 'ACTIVE',
        dailyBudgetMinor: 10_000,
        spend: 80,
        impressions: 8000,
        clicks: 60,
        conversions: 5,
        revenue: 250,
      }])).flat(),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [{
        date: buildDate(8),
        status: 'ACTIVE',
        dailyBudgetMinor: 20_000,
        spend: 160,
        impressions: 13_000,
        clicks: 95,
        conversions: 5,
        revenue: 250,
      }]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.anomalies?.some((anomaly) => anomaly.type === 'budget_reset' && anomaly.entityId === 'campaign-1')).toBe(true);
  });

  it('detects a data tracking issue when true conversions exceed clicks by an implausible amount', () => {
    const rows = buildCampaignRows('campaign-1', 'Main Campaign', [
      { date: buildDate(8), spend: 85, impressions: 9000, clicks: 100, conversions: 130, revenue: 260 },
    ]);

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('data_tracking_issue');
    expect(result.insights[0]?.whatHappened).toContain('recorded 130 conversions from 100 clicks');
    expect(result.insights[0]?.whatHappened).not.toContain('n/a conversions');
  });

  it('does not treat audience or messy-funnel result counts above clicks as a tracking issue', () => {
    const rows = buildCampaignRows('campaign-1', 'Instagram Followers', [
      {
        date: buildDate(8),
        spend: 85,
        impressions: 9000,
        clicks: 100,
        conversions: 130,
        instagramFollows: 130,
        revenue: null,
        objective: 'OUTCOME_ENGAGEMENT',
        optimizationGoal: 'PROFILE_VISITS',
      },
    ]);

    const result = analyzeInsights({
      rows,
      currentRange,
      interpretation: resolveAccountInterpretation({ funnelType: 'messy', primaryKpi: 'audienceGrowth' }),
    });

    expect(result.insights.some((insight) => insight.type === 'data_tracking_issue')).toBe(false);
  });

  it('flags a mixed-platform anomaly when one active account stops reporting', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-meta', 'Meta Campaign', [{ date: buildDate(index + 1), platform: 'meta', accountId: 'account-meta', accountName: 'Meta Account', spend: 70, impressions: 7000, clicks: 50, conversions: 4, revenue: 180 }])).flat(),
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-google', 'Google Campaign', [{ date: buildDate(index + 1), platform: 'google', accountId: 'account-google', accountName: 'Google Account', spend: 90, impressions: 9000, clicks: 60, conversions: 5, revenue: 220 }])).flat(),
      ...buildCampaignRows('campaign-meta', 'Meta Campaign', [{ date: buildDate(8), platform: 'meta', accountId: 'account-meta', accountName: 'Meta Account', spend: 72, impressions: 7100, clicks: 48, conversions: 4, revenue: 175 }]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights.some((insight) => insight.type === 'data_tracking_issue' && insight.entityName === 'Google Account')).toBe(true);
  });

  it('detects a traffic quality issue when clicks hold but conversion rate drops', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 8000, clicks: 60, conversions: 6, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 82, impressions: 8100, clicks: 62, conversions: 2, revenue: 80 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('traffic_quality_issue');
    expect(result.insights[0]?.whatHappened).toContain('Conversion rate fell from 10% to 3.2%');
    expect(result.insights[0]?.action).toBe('Review targeting, landing intent, and tracking before tightening.');
  });

  it('uses traffic without results as the middle state for healthy click traffic with only directional evidence', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 70, impressions: 2400, clicks: 48, conversions: 4, revenue: 160 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 80, impressions: 2600, clicks: 60, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(11) });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.insights[0]?.statusLabel).toBe('Spending without results');
    expect(result.insights[0]?.action).toBe('Inspect the landing page, funnel, and traffic quality before pausing.');
    expect(result.insights[0]?.whatHappened).toContain('You spent €80 for 60 clicks and 0 conversions');
  });

  it('uses funnel mismatch once healthy click traffic has actionable evidence behind it', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(9) };
    const rows = [
      ...buildBaseline(() => ({ spend: 70, impressions: 2400, clicks: 48, conversions: 4, revenue: 160 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 66, impressions: 2500, clicks: 40, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 66, impressions: 2550, clicks: 40, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(12) });

    expect(result.insights[0]?.type).toBe('funnel_mismatch');
    expect(result.insights[0]?.decisionReadiness).toBe('actionable');
    expect(result.insights[0]?.action).toBe('Review the landing page, conversion flow, and tracking before changing budgets.');
    expect(result.insights[0]?.whatHappened).toContain('People clicked');
  });

  it('detects a positive spike on small active spend where scaling does not apply yet', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 18, impressions: 1800, clicks: 20, conversions: 1, revenue: 24 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 18, impressions: 1850, clicks: 21, conversions: 3, revenue: 90 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('positive_spike');
    expect(result.insights[0]?.confidence).toBeGreaterThan(0.4);
  });

  it('softens provisional post-click issues when attribution lag is plausible', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 120, impressions: 15000, clicks: 62, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(9) });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.insights[0]?.whatHappened).toContain('You spent €120 for 62 clicks and 0 conversions');
    expect(result.insights[0]?.why).toContain('late attribution can still change this');
    expect(result.insights[0]?.action).toBe('Wait for a bit more data and inspect the funnel before pausing.');
  });

  it('stops softening zero-conversion wording once the lag window has passed', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 120, impressions: 15000, clicks: 62, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(10) });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.insights[0]?.why).toContain('Traffic is meaningful and outcomes are still zero');
    expect(result.insights[0]?.action).toBe('Inspect the landing page, funnel, and traffic quality before pausing.');
  });

  it('uses the longer Google attribution lag window before firming up post-click issues', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })).map((row) => ({ ...row, platform: 'google' as const })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), platform: 'google', spend: 120, impressions: 15000, clicks: 62, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(10) });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.insights[0]?.why).toContain('late attribution can still change this');
    expect(result.insights[0]?.action).toBe('Wait for a bit more data and inspect the funnel before pausing.');
  });

  it('downgrades readiness metadata when attribution lag softens an otherwise actionable post-click issue', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(9) };
    const rows = [
      ...buildBaseline(() => ({ spend: 70, impressions: 2400, clicks: 48, conversions: 4, revenue: 160 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 66, impressions: 2500, clicks: 40, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 66, impressions: 2550, clicks: 40, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(10) });

    expect(result.insights[0]?.type).toBe('funnel_mismatch');
    expect(result.insights[0]?.decisionReadiness).toBe('directional');
    expect(result.insights[0]?.actionability).toBe('review');
    expect(result.insights[0]?.evidenceStrength).toBe('moderate');
    expect(result.insights[0]?.isProvisional).toBe(false);
    expect(result.insights[0]?.action).toBe('Wait for more attributed conversions, then review the landing page and tracking.');
  });

  it('softens recent multi-day post-click issues when a large share of activity still sits inside the lag window', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(11) };
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })).map((row) => ({ ...row, platform: 'google' as const })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), platform: 'google', spend: 20, impressions: 1000, clicks: 10, conversions: 0, revenue: 0 },
        { date: buildDate(9), platform: 'google', spend: 20, impressions: 1000, clicks: 10, conversions: 0, revenue: 0 },
        { date: buildDate(10), platform: 'google', spend: 100, impressions: 3000, clicks: 60, conversions: 0, revenue: 0 },
        { date: buildDate(11), platform: 'google', spend: 100, impressions: 3000, clicks: 60, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(12) });

    expect(result.insights[0]?.type).toBe('funnel_mismatch');
    expect(result.insights[0]?.why).toContain('some conversions may still land late');
    expect(result.insights[0]?.action).toBe('Wait for more attributed conversions, then review the landing page and tracking.');
  });

  it('softens traffic quality issues when conversions are weak enough that lag is still plausible', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 8000, clicks: 60, conversions: 6, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 82, impressions: 8100, clicks: 62, conversions: 2, revenue: 80 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(9) });

    expect(result.insights[0]?.type).toBe('traffic_quality_issue');
    expect(result.insights[0]?.why).toContain('still inside a lag-sensitive window');
    expect(result.insights[0]?.action).toBe('Wait for a bit more data, then review targeting and tracking.');
  });

  it('softens cost increase actions when evidence is still too early', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 20, impressions: 3000, clicks: 30, conversions: 2, revenue: 80 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 22, impressions: 2000, clicks: 20, conversions: 2, revenue: 80 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Limited cost signal');
    expect(result.insights[0]?.action).toBe('Keep this running and review again after another day or two of data.');
  });

  it('softens engagement-drop actions when the signal is still early', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 18, impressions: 3200, clicks: 40, conversions: 2, revenue: 70 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 18, impressions: 3200, clicks: 25, conversions: 1, revenue: 35 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('engagement_drop');
    expect(result.insights[0]?.decisionReadiness).toBe('too_early');
    expect(result.insights[0]?.action).toBe('Give this another day, then refresh the creative if CTR stays weak.');
  });

  it('marks repeated post-click failures as ongoing when they keep repeating', () => {
    const persistentRows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 110, impressions: 14000, clicks: 58, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 110, impressions: 14000, clicks: 58, conversions: 0, revenue: 0 },
        { date: buildDate(10), spend: 110, impressions: 14000, clicks: 58, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows: persistentRows, currentRange: { start: buildDate(10), end: buildDate(10) } });

    expect(['traffic_without_results', 'wasted_spend']).toContain(result.insights[0]?.type);
    expect(['high', 'critical']).toContain(result.insights[0]?.severity || '');
    expect(result.insights[0]?.isOngoing).toBe(true);
    expect(result.insights[0]?.whatHappened).toContain('You are still spending €110 for 58 clicks and 0 conversions');
    expect(result.insights[0]?.why).toContain('Ongoing for 3 days.');
  });

  it('strengthens the recommendation when post-click failure repeats', () => {
    const worseningRows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 110, impressions: 42000, clicks: 24, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 110, impressions: 42000, clicks: 24, conversions: 0, revenue: 0 },
        { date: buildDate(10), spend: 110, impressions: 42000, clicks: 24, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows: worseningRows, currentRange: { start: buildDate(10), end: buildDate(10) } });

    expect(['traffic_without_results', 'wasted_spend']).toContain(result.insights[0]?.type);
    expect(result.insights[0]?.isOngoing).toBe(true);
    expect(result.insights[0]?.action).toMatch(/Pause|Review/);
  });

  it('escalates materially worse recurring post-click failures into true wasted spend', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 12000, clicks: 45, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 100, impressions: 14000, clicks: 55, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 100, impressions: 14000, clicks: 55, conversions: 0, revenue: 0 },
        { date: buildDate(10), spend: 170, impressions: 18000, clicks: 72, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: { start: buildDate(10), end: buildDate(10) }, referenceDate: buildDate(12) });

    expect(result.insights[0]?.type).toBe('wasted_spend');
    expect(result.insights[0]?.isOngoing).toBe(true);
    expect(result.insights[0]?.decisionReadiness).toBe('actionable');
    expect(result.insights[0]?.actionability).toBe('act');
    expect(result.insights[0]?.evidenceStrength).toBe('strong');
    expect(result.insights[0]?.action).toBe('Pause Main Campaign.');
  });

  it('promotes repeated healthy-click post-click failures to true wasted spend once the evidence is strong enough', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 80, impressions: 4000, clicks: 60, conversions: 4, revenue: 240 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 100, impressions: 4000, clicks: 80, conversions: 0, revenue: 0 },
        { date: buildDate(9), spend: 100, impressions: 4000, clicks: 80, conversions: 0, revenue: 0 },
        { date: buildDate(10), spend: 170, impressions: 7000, clicks: 140, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: { start: buildDate(10), end: buildDate(10) }, referenceDate: buildDate(14) });

    expect(result.insights[0]?.type).toBe('wasted_spend');
    expect(result.insights[0]?.decisionReadiness).toBe('actionable');
    expect(result.insights[0]?.evidenceStrength).toBe('strong');
    expect(result.insights[0]?.action).toBe('Pause Main Campaign.');
  });

  it('creates ad set insights when ad set data is available', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => [
        ...buildCampaignRows('campaign-1', 'Main Campaign', [{
          date: buildDate(index + 1),
          adSetId: 'adset-1',
          adSetName: 'Retargeting Ad Set',
          spend: 40,
          impressions: 6000,
          clicks: 40,
          conversions: 4,
          revenue: 180,
        }]),
        ...buildCampaignRows('campaign-1', 'Main Campaign', [{
          date: buildDate(index + 1),
          adSetId: 'adset-2',
          adSetName: 'Prospecting Ad Set',
          spend: 35,
          impressions: 5500,
          clicks: 38,
          conversions: 4,
          revenue: 170,
        }]),
      ]).flat(),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [{
        date: buildDate(8),
        adSetId: 'adset-1',
        adSetName: 'Retargeting Ad Set',
        spend: 45,
        impressions: 5800,
        clicks: 38,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [{
        date: buildDate(8),
        adSetId: 'adset-2',
        adSetName: 'Prospecting Ad Set',
        spend: 35,
        impressions: 5600,
        clicks: 38,
        conversions: 4,
        revenue: 170,
      }]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights.some((insight) => insight.entityLevel === 'adset' && insight.entityName === 'Retargeting Ad Set')).toBe(true);
    expect(result.insights.find((insight) => insight.entityLevel === 'adset')?.entityLabel).toBe('ad set');
  });

  it('uses ad group labels for Google lower-level insights', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => [
        ...buildCampaignRows('campaign-1', 'Search Campaign', [{
          date: buildDate(index + 1),
          platform: 'google',
          adSetId: 'group-1',
          adSetName: 'Brand Group',
          spend: 40,
          impressions: 6000,
          clicks: 40,
          conversions: 4,
          revenue: 160,
        }]),
        ...buildCampaignRows('campaign-1', 'Search Campaign', [{
          date: buildDate(index + 1),
          platform: 'google',
          adSetId: 'group-2',
          adSetName: 'Generic Group',
          spend: 35,
          impressions: 5500,
          clicks: 38,
          conversions: 4,
          revenue: 150,
        }]),
      ]).flat(),
      ...buildCampaignRows('campaign-1', 'Search Campaign', [{
        date: buildDate(8),
        platform: 'google',
        adSetId: 'group-1',
        adSetName: 'Brand Group',
        spend: 45,
        impressions: 5800,
        clicks: 38,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('campaign-1', 'Search Campaign', [{
        date: buildDate(8),
        platform: 'google',
        adSetId: 'group-2',
        adSetName: 'Generic Group',
        spend: 35,
        impressions: 5600,
        clicks: 38,
        conversions: 4,
        revenue: 170,
      }]),
    ];

    const result = analyzeInsights({ rows, currentRange });
    const adGroupInsight = result.insights.find((insight) => insight.entityLevel === 'adset');

    expect(adGroupInsight?.platform).toBe('google');
    expect(adGroupInsight?.entityLabel).toBe('ad group');
    expect(adGroupInsight?.action).toBe('Too early to judge. Recheck after 2 more active days or about 2 more clicks.');
  });

  it('uses truthful creative labels for LinkedIn lower-level insights', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => [
        ...buildCampaignRows('campaign-1', 'LinkedIn Lead Gen', [{
          date: buildDate(index + 1),
          platform: 'linkedin',
          entityLevel: 'subcampaign',
          entityId: 'creative-1',
          entityName: 'Creative 1',
          spend: 40,
          impressions: 6000,
          clicks: 40,
          conversions: 4,
          revenue: 160,
        }]),
        ...buildCampaignRows('campaign-1', 'LinkedIn Lead Gen', [{
          date: buildDate(index + 1),
          platform: 'linkedin',
          entityLevel: 'subcampaign',
          entityId: 'creative-2',
          entityName: 'Creative 2',
          spend: 35,
          impressions: 5500,
          clicks: 38,
          conversions: 4,
          revenue: 150,
        }]),
      ]).flat(),
      ...buildCampaignRows('campaign-1', 'LinkedIn Lead Gen', [{
        date: buildDate(8),
        platform: 'linkedin',
        entityLevel: 'subcampaign',
        entityId: 'creative-1',
        entityName: 'Creative 1',
        spend: 45,
        impressions: 5800,
        clicks: 38,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('campaign-1', 'LinkedIn Lead Gen', [{
        date: buildDate(8),
        platform: 'linkedin',
        entityLevel: 'subcampaign',
        entityId: 'creative-2',
        entityName: 'Creative 2',
        spend: 35,
        impressions: 5600,
        clicks: 38,
        conversions: 4,
        revenue: 170,
      }]),
    ];

    const result = analyzeInsights({ rows, currentRange });
    const creativeInsight = result.insights.find((insight) => insight.entityLevel === 'adset');

    expect(creativeInsight?.platform).toBe('linkedin');
    expect(creativeInsight?.entityLabel).toBe('creative');
    expect(creativeInsight?.action).toBe('Too early to judge. Recheck after 2 more active days or about 2 more clicks.');
  });

  it('adds lower-level contributors to campaign insights when subcampaign data exists', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => [
        ...buildCampaignRows('campaign-a', 'Campaign A', [{
          date: buildDate(index + 1),
          adSetId: 'adset-a1',
          adSetName: 'Retargeting Ad Set',
          spend: 25,
          impressions: 4000,
          clicks: 24,
          conversions: 2,
          revenue: 90,
        }]),
        ...buildCampaignRows('campaign-a', 'Campaign A', [{
          date: buildDate(index + 1),
          adSetId: 'adset-a2',
          adSetName: 'Prospecting Ad Set',
          spend: 20,
          impressions: 3200,
          clicks: 20,
          conversions: 2,
          revenue: 80,
        }]),
        ...buildCampaignRows('campaign-b', 'Campaign B', [{
          date: buildDate(index + 1),
          spend: 70,
          impressions: 8000,
          clicks: 50,
          conversions: 5,
          revenue: 220,
        }]),
      ]).flat(),
      ...buildCampaignRows('campaign-a', 'Campaign A', [{
        date: buildDate(8),
        adSetId: 'adset-a1',
        adSetName: 'Retargeting Ad Set',
        spend: 45,
        impressions: 5200,
        clicks: 32,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('campaign-a', 'Campaign A', [{
        date: buildDate(8),
        adSetId: 'adset-a2',
        adSetName: 'Prospecting Ad Set',
        spend: 10,
        impressions: 1300,
        clicks: 8,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('campaign-b', 'Campaign B', [{
        date: buildDate(8),
        spend: 72,
        impressions: 8100,
        clicks: 51,
        conversions: 5,
        revenue: 225,
      }]),
    ];

    const result = analyzeInsights({ rows, currentRange });
    const campaignInsight = result.insights.find((insight) => insight.entityLevel === 'campaign' && insight.entityName === 'Campaign A');

    expect(campaignInsight).toBeDefined();
    expect(campaignInsight?.contributor).toEqual(expect.objectContaining({
      entityName: 'Retargeting Ad Set',
      entityLabel: 'ad set',
      metric: 'clicks',
      value: 32,
      share: 0.8,
    }));
    expect(campaignInsight?.whatHappened).toContain('Most clicks came from Retargeting Ad Set (32 clicks, 80%)');
  });

  it('keeps campaign currencies scoped correctly even when the account mix includes different currencies', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => [
        ...buildCampaignRows('campaign-a', 'Campaign A', [{
          date: buildDate(index + 1),
          accountId: 'account-a',
          accountName: 'Account A',
          currency: 'EUR',
          spend: 80,
          impressions: 8000,
          clicks: 50,
          conversions: 4,
          revenue: 200,
        }]),
        ...buildCampaignRows('campaign-b', 'Campaign B', [{
          date: buildDate(index + 1),
          accountId: 'account-b',
          accountName: 'Account B',
          currency: 'USD',
          spend: 80,
          impressions: 8000,
          clicks: 50,
          conversions: 4,
          revenue: 200,
        }]),
      ]).flat(),
      ...buildCampaignRows('campaign-a', 'Campaign A', [{
        date: buildDate(8),
        accountId: 'account-a',
        accountName: 'Account A',
        currency: 'EUR',
        spend: 110,
        impressions: 11000,
        clicks: 58,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('campaign-b', 'Campaign B', [{
        date: buildDate(8),
        accountId: 'account-b',
        accountName: 'Account B',
        currency: 'USD',
        spend: 110,
        impressions: 11000,
        clicks: 58,
        conversions: 0,
        revenue: 0,
      }]),
    ];

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(10) });

    expect(result.insights[0]?.currency).toBe('EUR');
    expect(result.insights[0]?.whatHappened).toContain('You spent €110 for 58 clicks and 0 conversions');
  });

  it('keeps separate leaf insights when different accounts share the same campaign id', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => [
        ...buildCampaignRows('shared-campaign', 'Shared Campaign', [{
          date: buildDate(index + 1),
          accountId: 'account-a',
          accountName: 'Account A',
          spend: 40,
          impressions: 6000,
          clicks: 40,
          conversions: 4,
          revenue: 160,
        }]),
        ...buildCampaignRows('support-a', 'Support A', [{
          date: buildDate(index + 1),
          accountId: 'account-a',
          accountName: 'Account A',
          spend: 35,
          impressions: 5500,
          clicks: 35,
          conversions: 4,
          revenue: 150,
        }]),
        ...buildCampaignRows('shared-campaign', 'Shared Campaign', [{
          date: buildDate(index + 1),
          accountId: 'account-b',
          accountName: 'Account B',
          spend: 40,
          impressions: 6000,
          clicks: 40,
          conversions: 4,
          revenue: 160,
        }]),
        ...buildCampaignRows('support-b', 'Support B', [{
          date: buildDate(index + 1),
          accountId: 'account-b',
          accountName: 'Account B',
          spend: 35,
          impressions: 5500,
          clicks: 35,
          conversions: 4,
          revenue: 150,
        }]),
      ]).flat(),
      ...buildCampaignRows('shared-campaign', 'Shared Campaign', [{
        date: buildDate(8),
        accountId: 'account-a',
        accountName: 'Account A',
        spend: 60,
        impressions: 7000,
        clicks: 50,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('support-a', 'Support A', [{
        date: buildDate(8),
        accountId: 'account-a',
        accountName: 'Account A',
        spend: 35,
        impressions: 5600,
        clicks: 35,
        conversions: 4,
        revenue: 150,
      }]),
      ...buildCampaignRows('shared-campaign', 'Shared Campaign', [{
        date: buildDate(8),
        accountId: 'account-b',
        accountName: 'Account B',
        spend: 60,
        impressions: 7000,
        clicks: 50,
        conversions: 0,
        revenue: 0,
      }]),
      ...buildCampaignRows('support-b', 'Support B', [{
        date: buildDate(8),
        accountId: 'account-b',
        accountName: 'Account B',
        spend: 35,
        impressions: 5600,
        clicks: 35,
        conversions: 4,
        revenue: 150,
      }]),
    ];

    const result = analyzeInsights({ rows, currentRange });
    const sharedInsights = result.insights.filter((insight) => insight.entityLevel === 'campaign' && insight.entityName === 'Shared Campaign');

    expect(sharedInsights).toHaveLength(2);
    expect(new Set(sharedInsights.map((insight) => insight.id)).size).toBe(2);
    expect(new Set(sharedInsights.map((insight) => insight.accountId))).toEqual(new Set(['account-a', 'account-b']));
  });

  it('keeps campaign insights scoped to the real account', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 10, revenue: 400 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 100, impressions: 9500, clicks: 82, conversions: 5, revenue: 180 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.entityLevel).toBe('campaign');
    expect(result.insights[0]?.accountId).toBe('account-1');
    expect(result.insights[0]?.accountName).toBe('Growth Account');
    expect(result.insights[0]?.platform).toBe('meta');
  });

  it('handles missing revenue without crashing and still scores from available metrics', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 60, impressions: 6000, clicks: 60, conversions: 4, revenue: null })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 60, impressions: 6100, clicks: 61, conversions: 2, revenue: null },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]).toBeDefined();
    expect(result.insights[0]?.confidence).toBeGreaterThan(0);
  });

  it('returns a low stable fallback when activity exists but no strong signals do', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 60, impressions: 6000, clicks: 60, conversions: 5, revenue: 250 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 61, impressions: 6100, clicks: 59, conversions: 5, revenue: 248 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('stable_performance');
    expect(result.insights[0]?.severity).toBe('low');
    expect(result.insights[0]?.whatHappened).toBe('Acquisition performance stayed close to its recent baseline.');
    expect(result.insights[0]?.action).toBe('Keep this running and review again after the next full range.');
  });

  it('marks strong first-day volume as too new instead of low volume when baseline history is missing', () => {
    const rows = buildCampaignRows('campaign-1', 'New Launch', [
      { date: buildDate(8), spend: 140, impressions: 18000, clicks: 92, conversions: 6, revenue: 240 },
    ]);

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(9) });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Too new');
    expect(result.insights[0]?.signalReason).toBe('Only 1 active day, so trend confidence is low despite meaningful first-day volume');
    expect(result.insights[0]?.why).toBe('Only 1 active day, so trend confidence is low despite meaningful first-day volume.');
  });

  it('keeps a tiny first day in low volume instead of promoting it to a meaningful early read', () => {
    const rows = buildCampaignRows('campaign-1', 'Quiet Launch', [
      { date: buildDate(8), spend: 6, impressions: 500, clicks: 4, conversions: 0, revenue: 0 },
    ]);

    const result = analyzeInsights({ rows, currentRange, referenceDate: buildDate(9) });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Low volume');
    expect(result.insights[0]?.signalReason).toBe('Only 4 clicks so far');
  });

  it('calls out strong early efficiency separately when only two active days are available', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = buildCampaignRows('campaign-1', 'Promising Launch', [
      { date: buildDate(8), spend: 28, impressions: 3000, clicks: 30, conversions: 2, revenue: 84 },
      { date: buildDate(9), spend: 26, impressions: 2800, clicks: 28, conversions: 2, revenue: 78 },
    ]);

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(10) });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Limited trend data');
    expect(result.insights[0]?.signalReason).toBe('Only 2 active days, but early efficiency is strong');
    expect(result.insights[0]?.why).toBe('Only 2 active days, but early efficiency is strong.');
  });

  it('keeps caution when two active days need more early-efficiency proof', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = buildCampaignRows('campaign-1', 'Fragile Launch', [
      { date: buildDate(8), spend: 26, impressions: 3200, clicks: 32, conversions: 1, revenue: 12 },
      { date: buildDate(9), spend: 24, impressions: 3000, clicks: 30, conversions: 1, revenue: 28 },
    ]);

    const result = analyzeInsights({ rows, currentRange: multiDayRange, referenceDate: buildDate(10) });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Limited trend data');
    expect(result.insights[0]?.signalReason).toBe('Only 2 active days, so early efficiency needs more proof');
    expect(result.insights[0]?.why).toBe('Only 2 active days, so early efficiency needs more proof.');
  });

  it('does not use the stable fallback when steady activity still has only one conversion', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(9) };
    const rows = [
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(6), spend: 18, impressions: 2200, clicks: 18, conversions: 1, revenue: 24 },
        { date: buildDate(7), spend: 18, impressions: 2100, clicks: 18, conversions: 0, revenue: 0 },
      ]),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 18, impressions: 2200, clicks: 18, conversions: 1, revenue: 24 },
        { date: buildDate(9), spend: 18, impressions: 2100, clicks: 18, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Sparse outcomes');
  });

  it('still returns a stable fallback when activity exists but the range is slightly softer than usual', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 6, revenue: 280 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 82, impressions: 9600, clicks: 92, conversions: 5, revenue: 230 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('stable_performance');
    expect(result.summary).toContain('held close to its recent baseline');
  });

  it('uses sparse outcomes instead of stable when traffic arrives faster than results', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(9) };
    const rows = [
      ...buildBaseline(() => ({ spend: 60, impressions: 6000, clicks: 60, conversions: 5, revenue: 250 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 10, impressions: 1400, clicks: 12, conversions: 1, revenue: 30 },
        { date: buildDate(9), spend: 10, impressions: 1300, clicks: 10, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange: multiDayRange });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Sparse outcomes');
    expect(result.insights[0]?.signalReason).toBe('Clicks are meaningful, but business outcomes are still sparse');
    expect(result.insights[0]?.whatHappened).toContain('You spent €20 for 22 clicks and 1 conversion');
    expect(result.insights[0]?.why).toContain('business outcomes are still too sparse for a firm call');
  });

  it('returns a mild positive fallback when activity improves but not enough for the main opportunity rules', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 100, impressions: 10000, clicks: 100, conversions: 5, revenue: 220 })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 108, impressions: 10100, clicks: 102, conversions: 5, revenue: 260 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights).toHaveLength(1);
    expect(result.insights[0]?.type).toBe('positive_spike');
    expect(result.insights[0]?.action).toBe('Keep this running and recheck tomorrow before you scale it.');
  });

  it('does not collapse a high-volume Meta conversion campaign into low signal wording', () => {
    const rows = [
      ...buildBaseline(() => ({ platform: 'meta', spend: 280, impressions: 42000, clicks: 410, conversions: 95, revenue: 1800 })),
      ...buildCampaignRows('campaign-1', 'Meta Scale', [
        { date: buildDate(8), platform: 'meta', spend: 300, impressions: 45000, clicks: 476, conversions: 110, revenue: 2200 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).not.toBe('early_learning');
    expect(result.insights[0]?.statusLabel).not.toBe('Low volume');
    expect(result.insights[0]?.statusLabel).not.toBe('Sparse outcomes');
  });

  it('does not return a stable fallback when there is no activity', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 0, impressions: 0, clicks: 0, conversions: null, revenue: null })),
      ...buildCampaignRows('campaign-1', 'Main Campaign', [
        { date: buildDate(8), spend: 0, impressions: 0, clicks: 0, conversions: null, revenue: null },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights).toEqual([]);
    expect(result.summary).toContain('No spend or traffic landed in this range.');
  });

  it('keeps campaign-level post-click failures visible instead of collapsing them into one account insight', () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-1', 'Campaign 1', [{ date: buildDate(index + 1), spend: 40, impressions: 7000, clicks: 25, conversions: 2, revenue: 100 }])).flat(),
      ...Array.from({ length: 7 }, (_, index) => buildCampaignRows('campaign-2', 'Campaign 2', [{ date: buildDate(index + 1), spend: 35, impressions: 6500, clicks: 22, conversions: 2, revenue: 90 }])).flat(),
      ...buildCampaignRows('campaign-1', 'Campaign 1', [{ date: buildDate(8), spend: 60, impressions: 8000, clicks: 30, conversions: 0, revenue: 0 }]),
      ...buildCampaignRows('campaign-2', 'Campaign 2', [{ date: buildDate(8), spend: 55, impressions: 7600, clicks: 28, conversions: 0, revenue: 0 }]),
    ];

    const result = analyzeInsights({ rows, currentRange });
    const postClickInsights = result.insights.filter((insight) => ['early_learning', 'traffic_without_results', 'funnel_mismatch'].includes(insight.type));

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.entityLevel).toBe('campaign');
    expect(result.insights[0]?.accountId).toBe('account-1');
    expect(postClickInsights.filter((insight) => insight.entityLevel === 'campaign')).toHaveLength(2);
  });

  it('keeps direct-response signup accounts on the existing short-loop interpretation path', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ platform: 'google', spend: 70, impressions: 9000, clicks: 42, conversions: 5, revenue: 0 })),
      ...buildCampaignRows('campaign-1', 'Signup Campaign', [
        { date: buildDate(8), platform: 'google', spend: 90, impressions: 12000, clicks: 44, conversions: 0, revenue: 0 },
        { date: buildDate(9), platform: 'google', spend: 95, impressions: 12500, clicks: 46, conversions: 0, revenue: 0 },
        { date: buildDate(10), platform: 'google', spend: 100, impressions: 13000, clicks: 48, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({
      rows,
      currentRange: multiDayRange,
      interpretation: {
        funnelType: 'directResponse',
        funnelTypeLabel: 'Direct response',
        primaryKpi: 'signup',
        primaryKpiLabel: 'Signup',
        narrative: 'This account is optimized for direct response.',
        detail: 'Primary KPI is signup.',
        delayedMonetization: false,
        audienceBuildingMode: false,
        engagementSignalsCountAsSuccess: false,
        creativeFatigueSensitive: false,
        primaryResultSingular: 'signup',
        primaryResultPlural: 'signups',
        costMetricLabel: 'cost per signup',
        usesCustomPrimaryResultLabels: true,
      },
      referenceDate: buildDate(14),
    });

    expect(result.insights[0]?.type).toBe('wasted_spend');
    expect(result.insights[0]?.whatHappened).toContain('got 0 signups');
  });

  it('keeps low-volume Google delayed-conversion accounts in learning', () => {
    const rows = [
      ...buildBaseline(() => ({ platform: 'google', spend: 14, impressions: 1800, clicks: 8, conversions: 1, revenue: 0 })),
      ...buildCampaignRows('campaign-1', 'Google Lead Capture', [
        { date: buildDate(8), platform: 'google', spend: 12, impressions: 1400, clicks: 7, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({
      rows,
      currentRange,
      interpretation: {
        funnelType: 'leadGenDelayedConversion',
        funnelTypeLabel: 'Lead gen / delayed conversion',
        primaryKpi: 'lead',
        primaryKpiLabel: 'Lead',
        narrative: 'This account is optimized for delayed conversion, not immediate purchases.',
        detail: 'Primary KPI is lead.',
        delayedMonetization: true,
        audienceBuildingMode: false,
        engagementSignalsCountAsSuccess: false,
        creativeFatigueSensitive: false,
        primaryResultSingular: 'lead',
        primaryResultPlural: 'leads',
        costMetricLabel: 'cost per lead',
        usesCustomPrimaryResultLabels: true,
      },
    });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Low volume');
  });

  it('does not treat audience-growth creator funnels like classic short-loop conversion accounts', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ platform: 'meta', spend: 40, impressions: 8000, clicks: 40, conversions: 2, revenue: 0 })),
      ...buildCampaignRows('campaign-1', 'Creator Growth', [
        { date: buildDate(8), platform: 'meta', spend: 55, impressions: 12000, clicks: 70, conversions: 0, revenue: 0 },
        { date: buildDate(9), platform: 'meta', spend: 58, impressions: 12200, clicks: 72, conversions: 0, revenue: 0 },
        { date: buildDate(10), platform: 'meta', spend: 60, impressions: 12400, clicks: 74, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({
      rows,
      currentRange: multiDayRange,
      interpretation: {
        funnelType: 'audienceGrowth',
        funnelTypeLabel: 'Audience growth / creator / infobiz',
        primaryKpi: 'costPerFollower',
        primaryKpiLabel: 'Cost per follower',
        narrative: 'This account is optimized for audience growth, not immediate sales.',
        detail: 'Primary KPI is cost per follower.',
        delayedMonetization: true,
        audienceBuildingMode: true,
        engagementSignalsCountAsSuccess: true,
        creativeFatigueSensitive: true,
        primaryResultSingular: 'follower',
        primaryResultPlural: 'followers',
        costMetricLabel: 'cost per follower',
        usesCustomPrimaryResultLabels: true,
      },
      referenceDate: buildDate(14),
    });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.insights[0]?.type).not.toBe('wasted_spend');
    expect(result.interpretation).toEqual(expect.objectContaining({
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    }));
  });

  it('keeps higher-volume engagement funnels on the softer watch path', () => {
    const multiDayRange = { start: buildDate(8), end: buildDate(10) };
    const rows = [
      ...buildBaseline(() => ({ platform: 'meta', spend: 45, impressions: 3200, clicks: 55, conversions: 3, revenue: 0 })),
      ...buildCampaignRows('campaign-1', 'Creator Engagement', [
        { date: buildDate(8), platform: 'meta', spend: 60, impressions: 4200, clicks: 72, conversions: 0, revenue: 0 },
        { date: buildDate(9), platform: 'meta', spend: 62, impressions: 4300, clicks: 74, conversions: 0, revenue: 0 },
        { date: buildDate(10), platform: 'meta', spend: 64, impressions: 4400, clicks: 76, conversions: 0, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({
      rows,
      currentRange: multiDayRange,
      interpretation: {
        funnelType: 'audienceGrowth',
        funnelTypeLabel: 'Audience growth / creator / infobiz',
        primaryKpi: 'engagement',
        primaryKpiLabel: 'Engagement / audience growth',
        narrative: 'This account is optimized for audience growth, not immediate sales.',
        detail: 'Primary KPI is engagement / audience growth.',
        delayedMonetization: true,
        audienceBuildingMode: true,
        engagementSignalsCountAsSuccess: true,
        creativeFatigueSensitive: true,
        primaryResultSingular: 'engagement result',
        primaryResultPlural: 'engagement results',
        costMetricLabel: 'cost per engagement result',
        usesCustomPrimaryResultLabels: true,
      },
      referenceDate: buildDate(14),
    });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.insights[0]?.type).not.toBe('wasted_spend');
    expect(result.insights[0]?.priority?.tier).toBe('watch');
    expect(result.insights[0]?.why).toContain('longer journey');
  });

  it('keeps a single weak conversion in sparse-outcome learning instead of treating it as a win', () => {
    const rows = [
      ...buildBaseline(() => ({ spend: 55, impressions: 4800, clicks: 70, conversions: 0, revenue: 0 })),
      ...buildCampaignRows('campaign-1', 'Search Test', [
        { date: buildDate(8), spend: 65, impressions: 5200, clicks: 86, conversions: 1, revenue: 18 },
      ]),
    ];

    const result = analyzeInsights({ rows, currentRange });

    expect(result.insights[0]?.type).toBe('early_learning');
    expect(result.insights[0]?.statusLabel).toBe('Sparse outcomes');
    expect(result.insights[0]?.priority?.tier).toBe('learning');
    expect(result.insights[0]?.action).toBe('Let this gather a bit more outcome data before you change budgets or creative.');
  });

  it('detects likely creative fatigue after a short launch window for audience-growth accounts', () => {
    const fatigueRange = { start: buildDate(8), end: buildDate(13) };
    const rows = [
      ...buildBaseline(() => ({ platform: 'meta', spend: 24, impressions: 4000, clicks: 120, conversions: 6, revenue: 0 })),
      ...buildCampaignRows('campaign-1', 'Fresh Creative', [
        { date: buildDate(8), platform: 'meta', spend: 24, impressions: 4000, clicks: 120, conversions: 6, revenue: 0 },
        { date: buildDate(9), platform: 'meta', spend: 24, impressions: 4100, clicks: 118, conversions: 5, revenue: 0 },
        { date: buildDate(10), platform: 'meta', spend: 24, impressions: 4300, clicks: 86, conversions: 3, revenue: 0 },
        { date: buildDate(11), platform: 'meta', spend: 24, impressions: 4500, clicks: 70, conversions: 2, revenue: 0 },
        { date: buildDate(12), platform: 'meta', spend: 24, impressions: 4700, clicks: 56, conversions: 1, revenue: 0 },
        { date: buildDate(13), platform: 'meta', spend: 24, impressions: 4900, clicks: 52, conversions: 1, revenue: 0 },
      ]),
    ];

    const result = analyzeInsights({
      rows,
      currentRange: fatigueRange,
      interpretation: {
        funnelType: 'audienceGrowth',
        funnelTypeLabel: 'Audience growth / creator / infobiz',
        primaryKpi: 'engagement',
        primaryKpiLabel: 'Engagement / audience growth',
        narrative: 'This account is optimized for audience growth, not immediate sales.',
        detail: 'Primary KPI is engagement / audience growth.',
        delayedMonetization: true,
        audienceBuildingMode: true,
        engagementSignalsCountAsSuccess: true,
        creativeFatigueSensitive: true,
        primaryResultSingular: 'engagement result',
        primaryResultPlural: 'engagement results',
        costMetricLabel: 'cost per engagement result',
        usesCustomPrimaryResultLabels: true,
      },
      referenceDate: buildDate(14),
    });

    const fatigueInsight = result.insights.find((insight) => insight.type === 'engagement_drop');

    expect(fatigueInsight?.why).toContain('Creative likely fatigued after 3 days');
    expect(fatigueInsight?.action).toBe('Refresh creative before scaling harder.');
  });
});
