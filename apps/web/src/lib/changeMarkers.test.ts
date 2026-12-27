import { describe, expect, it } from 'vitest';
import {
  buildChangeMarkerGroupTooltip,
  buildChangeMarkerGroups,
  buildChangeMarkerMetricSnapshots,
  buildChangeMarkerScopeSummary,
  buildChangeOutcomeSummary,
  buildInsightChangeOutcomes,
  groupInsightChangeOutcomes,
  getChangeMarkerMetricKeys,
  getChangeMarkerStatusTone,
} from './changeMarkers';
import type { ChangeMarker, InsightRelatedChange, MetricSummary } from './types';

function createMetricSummary(overrides: Partial<MetricSummary> = {}): MetricSummary {
  return {
    spend: 0,
    impressions: 0,
    clicks: 0,
    ctr: 0,
    cpc: 0,
    conversions: null,
    cpa: null,
    revenue: null,
    roas: null,
    ...overrides,
  };
}

function createChangeMarker(overrides: Partial<ChangeMarker> = {}): ChangeMarker {
  return {
    id: 'marker-1',
    accountId: '1',
    platform: 'google',
    campaignId: null,
    subcampaignId: null,
    date: '2026-04-12',
    type: 'changed_landing_page',
    typeLabel: 'Changed landing page',
    note: null,
    createdAt: '2026-04-12T12:00:00.000Z',
    updatedAt: '2026-04-12T12:00:00.000Z',
    evaluation: null,
    ...overrides,
  };
}

function createChangeMarkerEvaluation(
  overrides: Partial<NonNullable<ChangeMarker['evaluation']>> = {},
): NonNullable<ChangeMarker['evaluation']> {
  return {
    markerId: 'marker-1',
    status: 'improved',
    summary: 'The change improved the selected outcome.',
    beforeMetrics: null,
    afterMetrics: null,
    windowDays: 3,
    ...overrides,
  };
}

describe('buildChangeMarkerGroups', () => {
  it('groups only markers that share the same date within a chart bucket', () => {
    const result = buildChangeMarkerGroups([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-10',
        type: 'changed_landing_page',
        typeLabel: 'Changed landing page',
        note: 'Hero swap',
        createdAt: '2026-04-10T12:00:00.000Z',
        updatedAt: '2026-04-10T12:00:00.000Z',
        evaluation: null,
      },
      {
        id: 'marker-2',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-11',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        note: null,
        createdAt: '2026-04-11T12:00:00.000Z',
        updatedAt: '2026-04-11T12:00:00.000Z',
        evaluation: null,
      },
    ], [
      {
        key: '2026-04-10:2026-04-12',
        label: '10 Apr - 12 Apr',
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        rows: [],
        summary: { spend: 0, revenue: null, impressions: 0, clicks: 0, conversions: null, ctr: 0, cpc: 0, cpm: 0, cpa: null, roas: null },
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        id: '2026-04-10:2026-04-12:2026-04-10',
        bucketIndex: 0,
        count: 1,
        positionRatio: 0,
        markers: [expect.objectContaining({ id: 'marker-1' })],
      }),
      expect.objectContaining({
        id: '2026-04-10:2026-04-12:2026-04-11',
        bucketIndex: 0,
        count: 1,
        positionRatio: 0.5,
        markers: [expect.objectContaining({ id: 'marker-2' })],
      }),
    ]);
  });

  it('combines markers that share the same date', () => {
    const result = buildChangeMarkerGroups([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-10',
        type: 'changed_landing_page',
        typeLabel: 'Changed landing page',
        note: 'Hero swap',
        createdAt: '2026-04-10T12:00:00.000Z',
        updatedAt: '2026-04-10T12:00:00.000Z',
        evaluation: null,
      },
      {
        id: 'marker-2',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-10',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        note: null,
        createdAt: '2026-04-10T12:30:00.000Z',
        updatedAt: '2026-04-10T12:30:00.000Z',
        evaluation: null,
      },
    ], [
      {
        key: '2026-04-10:2026-04-12',
        label: '10 Apr - 12 Apr',
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        rows: [],
        summary: { spend: 0, revenue: null, impressions: 0, clicks: 0, conversions: null, ctr: 0, cpc: 0, cpm: 0, cpa: null, roas: null },
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        count: 2,
        positionRatio: 0,
        markers: [expect.objectContaining({ id: 'marker-1' }), expect.objectContaining({ id: 'marker-2' })],
      }),
    ]);
  });

  it('skips markers that fall outside the current chart buckets', () => {
    const result = buildChangeMarkerGroups([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-01',
        type: 'changed_landing_page',
        typeLabel: 'Changed landing page',
        note: null,
        createdAt: '2026-04-01T12:00:00.000Z',
        updatedAt: '2026-04-01T12:00:00.000Z',
        evaluation: null,
      },
    ], [
      {
        key: '2026-04-10:2026-04-10',
        label: '10 Apr',
        startDate: '2026-04-10',
        endDate: '2026-04-10',
        rows: [],
        summary: { spend: 0, revenue: null, impressions: 0, clicks: 0, conversions: null, ctr: 0, cpc: 0, cpm: 0, cpa: null, roas: null },
      },
    ]);

    expect(result).toEqual([]);
  });
});

describe('buildInsightChangeOutcomes', () => {
  it('falls back gracefully when marker dates are malformed', () => {
    const result = buildInsightChangeOutcomes([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: 'not-a-date',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        note: null,
        createdAt: '2026-04-11T12:00:00.000Z',
        updatedAt: '2026-04-11T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-1',
          status: 'improved',
          summary: 'Conversions improved after this change.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'marker-1',
        dateLabel: 'Unknown date',
      }),
    ]);
  });

  it('prioritizes worsened and improved evaluations before neutral outcomes', () => {
    const result = buildInsightChangeOutcomes([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-11',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        note: ' April refresh ',
        createdAt: '2026-04-11T12:00:00.000Z',
        updatedAt: '2026-04-11T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-1',
          status: 'improved',
          summary: 'Conversions improved after this change.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      },
      {
        id: 'marker-2',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-12',
        type: 'changed_targeting',
        typeLabel: 'Changed targeting',
        note: null,
        createdAt: '2026-04-12T12:00:00.000Z',
        updatedAt: '2026-04-12T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-2',
          status: 'worsened',
          summary: 'CPA worsened after this change.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      },
      {
        id: 'marker-3',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-13',
        type: 'changed_landing_page',
        typeLabel: 'Changed landing page',
        note: 'Headline test',
        createdAt: '2026-04-13T12:00:00.000Z',
        updatedAt: '2026-04-13T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-3',
          status: 'neutral',
          summary: 'Results stayed close to the prior window.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'marker-2',
        severity: 'urgent',
        statusLabel: 'Hurt',
        title: 'Changed targeting likely hurt',
      }),
      expect.objectContaining({
        id: 'marker-1',
        severity: 'grow',
        markerLabel: 'April refresh',
        statusLabel: 'Helped',
        title: 'April refresh likely helped',
      }),
      expect.objectContaining({
        id: 'marker-3',
        severity: 'watch',
        statusLabel: 'No clear effect',
      }),
    ]);
  });

  it('maps inconclusive evaluations to the watch state with the correct copy', () => {
    const result = buildInsightChangeOutcomes([
      {
        id: 'marker-mixed',
        accountId: '1',
        platform: 'google',
        campaignId: 'campaign-7',
        subcampaignId: null,
        date: '2026-04-14',
        type: 'changed_offer',
        typeLabel: 'Changed offer',
        note: 'Pricing update',
        createdAt: '2026-04-14T12:00:00.000Z',
        updatedAt: '2026-04-14T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-mixed',
          status: 'inconclusive',
          summary: 'Conversions increased, but ROAS worsened.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
          confidence: 0.58,
        },
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'marker-mixed',
        severity: 'watch',
        status: 'inconclusive',
        markerLabel: 'Pricing update',
        outcomeLine: 'No measurable effect yet',
        statusLabel: 'No clear effect',
        title: 'Pricing update is inconclusive',
        comparisonLabel: 'Compared 3 reporting days before vs after',
        confidenceLabel: 'Moderate change-outcome confidence',
      }),
    ]);
  });

  it('passes through action, baseline, and readiness messaging for evaluated outcomes', () => {
    const result = buildInsightChangeOutcomes([
      {
        id: 'marker-context',
        accountId: '1',
        platform: 'google',
        campaignId: 'campaign-7',
        subcampaignId: null,
        date: '2026-04-14',
        type: 'changed_targeting',
        typeLabel: 'Changed targeting',
        note: 'Audience expansion',
        createdAt: '2026-04-14T12:00:00.000Z',
        updatedAt: '2026-04-14T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-context',
          status: 'insufficient_data',
          summary: 'Too little post-change data to evaluate yet.',
          action: 'Wait for more post-change reporting days before calling this one.',
          baselineSummary: null,
          readinessSummary: 'Only 1 post-change reporting day is available so far; wait for 2 more days before judging it.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: null,
          confidence: 0.24,
        },
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'marker-context',
        action: 'Wait for more post-change reporting days before calling this one.',
        baselineSummary: null,
        readinessSummary: 'Only 1 post-change reporting day is available so far; wait for 2 more days before judging it.',
      }),
    ]);
  });

  it('keeps stronger outcomes ahead of insufficient-data markers and respects the requested limit', () => {
    const result = buildInsightChangeOutcomes([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-11',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        note: null,
        createdAt: '2026-04-11T12:00:00.000Z',
        updatedAt: '2026-04-11T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-1',
          status: 'insufficient_data',
          summary: 'Not enough data yet.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: null,
        },
      },
      {
        id: 'marker-2',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-12',
        type: 'changed_landing_page',
        typeLabel: 'Changed landing page',
        note: null,
        createdAt: '2026-04-12T12:00:00.000Z',
        updatedAt: '2026-04-12T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-2',
          status: 'neutral',
          summary: 'Metrics stayed close to the baseline, so this change looks neutral.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      },
    ], 1);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'marker-2',
        status: 'neutral',
      }),
    ]);
  });

  it('surfaces scoped partial-window limitations alongside the metric evidence', () => {
    const result = buildInsightChangeOutcomes([
      createChangeMarker({
        id: 'marker-partial',
        campaignId: 'campaign-7',
        subcampaignId: 'adset-3',
        type: 'changed_targeting',
        typeLabel: 'Changed targeting',
        evaluation: createChangeMarkerEvaluation({
          markerId: 'marker-partial',
          status: 'worsened',
          summary: 'CPA rose while ROAS softened after the targeting change.',
          beforeMetrics: createMetricSummary({ cpa: 20, roas: 2, conversions: 5, revenue: 200, spend: 100 }),
          afterMetrics: createMetricSummary({ cpa: 28, roas: 1.4, conversions: 4, revenue: 160, spend: 112 }),
          windowDays: 7,
          beforeDays: 3,
          afterDays: 2,
          usesPartialData: true,
          overlappingMarkerCount: 2,
        }),
      }),
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        id: 'marker-partial',
        scopeLabel: 'Ad set scoped',
        comparisonLabel: 'Compared 3 of 7 reporting days before vs 2 of 7 after',
        limitationLabels: ['Sparse reporting window', '2 overlapping changes'],
        metricSnapshots: expect.arrayContaining([
          expect.objectContaining({
            key: 'cpa',
            beforeLabel: '20',
            afterLabel: '28',
            deltaLabel: '+40%',
            tone: 'negative',
          }),
        ]),
      }),
    ]);
  });

  it('groups outcomes into business-memory sections', () => {
    const relatedChanges: InsightRelatedChange[] = [{
      markerId: 'hurt-marker',
      type: 'changed_landing_page',
      date: '2026-04-12',
      status: 'worsened',
      experimentState: 'likely_hurt',
      influence: 'possible_influence',
      relationship: 'supports_current_signal',
      relevanceScore: 82,
      summary: 'Performance weakened after the landing page change; this may explain the current drop.',
      caveats: ['Before-and-after correlation only.'],
    }];
    const outcomes = buildInsightChangeOutcomes([
      createChangeMarker({
        id: 'active-marker',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        evaluation: createChangeMarkerEvaluation({
          markerId: 'active-marker',
          status: 'too_early',
          experimentState: 'active_waiting_for_data',
          summary: 'Too early to judge.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: null,
          readiness: {
            readiness: 'needs_more_active_days',
            estimatedReadyInDays: 2,
            needed: { activeDays: 2 },
            explanation: 'Needs 2 more active days before this change can be judged.',
          },
        }),
      }),
      createChangeMarker({
        id: 'hurt-marker',
        type: 'changed_landing_page',
        typeLabel: 'Changed landing page',
        evaluation: createChangeMarkerEvaluation({
          markerId: 'hurt-marker',
          status: 'worsened',
          experimentState: 'likely_hurt',
          summary: 'Conversion rate fell after the landing page change.',
        }),
      }),
      createChangeMarker({
        id: 'flat-marker',
        type: 'increased_budget',
        typeLabel: 'Increased budget',
        evaluation: createChangeMarkerEvaluation({
          markerId: 'flat-marker',
          status: 'neutral',
          experimentState: 'failed_to_move_metric',
          summary: 'Spend rose while conversions stayed flat.',
          beforeMetrics: createMetricSummary({ spend: 50, conversions: 5 }),
          afterMetrics: createMetricSummary({ spend: 80, conversions: 5 }),
        }),
      }),
    ], Number.POSITIVE_INFINITY, { currentContextAvailable: true, relatedChanges });
    const groups = groupInsightChangeOutcomes(outcomes);

    expect(outcomes.map((outcome) => outcome.id)).toEqual(['hurt-marker', 'active-marker', 'flat-marker']);
    expect(groups.map((group) => group.key)).toEqual(['hurt', 'active_experiments', 'no_clear_effect']);
    expect(groups[0]?.outcomes[0]).toEqual(expect.objectContaining({
      id: 'hurt-marker',
      outcomeLine: 'Results worsened after the change',
      relatedChangeSummary: relatedChanges[0].summary,
      statusLabel: 'Hurt',
    }));
    expect(groups[2]?.outcomes[0]?.summary).toBe('Budget increase added spend without clear efficiency improvement.');
  });

  it('keeps historical likely outcomes in business memory without current relevance', () => {
    const outcomes = buildInsightChangeOutcomes([
      createChangeMarker({
        id: 'historical-helped',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        evaluation: createChangeMarkerEvaluation({
          markerId: 'historical-helped',
          status: 'improved',
          experimentState: 'likely_helped',
          summary: 'CTR improved after the creative update.',
        }),
      }),
      createChangeMarker({
        id: 'active-marker',
        type: 'changed_targeting',
        typeLabel: 'Changed targeting',
        evaluation: createChangeMarkerEvaluation({
          markerId: 'active-marker',
          status: 'too_early',
          experimentState: 'active_waiting_for_data',
          summary: 'Too early to judge.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: null,
        }),
      }),
    ], Number.POSITIVE_INFINITY, { currentContextAvailable: true, relatedChanges: [] });

    expect(outcomes.map((outcome) => outcome.id)).toEqual(['historical-helped', 'active-marker']);
    expect(groupInsightChangeOutcomes(outcomes).map((group) => group.key)).toEqual(['helped', 'active_experiments']);
  });
});

describe('buildChangeMarkerMetricSnapshots', () => {
  it('formats before and after evidence with business-aware metric tones', () => {
    const snapshots = buildChangeMarkerMetricSnapshots(createChangeMarker({
      type: 'changed_offer',
      typeLabel: 'Changed offer',
      evaluation: createChangeMarkerEvaluation({
        beforeMetrics: createMetricSummary({ conversions: 2, conversionRate: 4, revenue: 50, roas: 1, cpa: 25, spend: 50 }),
        afterMetrics: createMetricSummary({ conversions: 5, conversionRate: 7.1, revenue: 140, roas: 2.8, cpa: 14, spend: 70 }),
      }),
    }), { currency: 'USD' });

    expect(snapshots.slice(0, 4)).toEqual([
      expect.objectContaining({
        key: 'conversionRate',
        label: 'Conversion rate',
        beforeLabel: '4%',
        afterLabel: '7.1%',
        deltaLabel: '+78%',
        tone: 'positive',
      }),
      expect.objectContaining({
        key: 'revenue',
        beforeLabel: 'US$50.00',
        afterLabel: 'US$140',
        deltaLabel: '+180%',
        tone: 'positive',
      }),
      expect.objectContaining({
        key: 'roas',
        beforeLabel: '1',
        afterLabel: '2.8',
        deltaLabel: '+180%',
        tone: 'positive',
      }),
      expect.objectContaining({
        key: 'cpa',
        beforeLabel: 'US$25.00',
        afterLabel: 'US$14.00',
        deltaLabel: '-44%',
        tone: 'positive',
      }),
    ]);
  });

  it('formats audience-growth evidence and lower-is-better audience costs', () => {
    const snapshots = buildChangeMarkerMetricSnapshots(createChangeMarker({
      type: 'changed_targeting',
      typeLabel: 'Changed targeting',
      evaluation: createChangeMarkerEvaluation({
        beforeMetrics: createMetricSummary({ instagramFollows: 2, costPerInstagramFollow: 25, spend: 50 }),
        afterMetrics: createMetricSummary({ instagramFollows: 5, costPerInstagramFollow: 12, spend: 60 }),
      }),
    }), { currency: 'USD', limit: 8 });

    expect(snapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({
        key: 'costPerInstagramFollow',
        beforeLabel: 'US$25.00',
        afterLabel: 'US$12.00',
        deltaLabel: '-52%',
        tone: 'positive',
      }),
      expect.objectContaining({
        key: 'instagramFollows',
        label: 'Audience growth/day',
        beforeLabel: '2',
        afterLabel: '5',
        deltaLabel: '+150%',
        tone: 'positive',
      }),
    ]));
  });

  it('formats real audience loss and payback metrics when evaluation includes them', () => {
    const snapshots = buildChangeMarkerMetricSnapshots(createChangeMarker({
      type: 'changed_targeting',
      typeLabel: 'Changed targeting',
      evaluation: createChangeMarkerEvaluation({
        beforeMetrics: createMetricSummary({ newAudience: 2, costPerNewAudience: 15, audienceLoss: 3, audienceLeakRate: 150, audiencePaybackRatio: 0.67 }),
        afterMetrics: createMetricSummary({ newAudience: 6, costPerNewAudience: 5, audienceLoss: 1, audienceLeakRate: 16.67, audiencePaybackRatio: 2 }),
      }),
    }), { currency: 'USD', limit: 8 });

    expect(snapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({
        key: 'costPerNewAudience',
        beforeLabel: 'US$15.00',
        afterLabel: 'US$5.00',
        deltaLabel: '-67%',
        tone: 'positive',
      }),
      expect.objectContaining({
        key: 'newAudience',
        label: 'New audience/day',
        beforeLabel: '2',
        afterLabel: '6',
        deltaLabel: '+200%',
        tone: 'positive',
      }),
      expect.objectContaining({
        key: 'audienceLoss',
        label: 'Audience loss/day',
        beforeLabel: '3',
        afterLabel: '1',
        deltaLabel: '-67%',
        tone: 'positive',
      }),
      expect.objectContaining({
        key: 'audiencePaybackRatio',
        beforeLabel: '0.67x',
        afterLabel: '2x',
        deltaLabel: '+199%',
        tone: 'positive',
      }),
    ]));
  });

  it('treats planned budget reductions as positive spend movement and shows no percentage from zero', () => {
    const budgetSnapshots = buildChangeMarkerMetricSnapshots(createChangeMarker({
      type: 'decreased_budget',
      typeLabel: 'Decreased budget',
      evaluation: createChangeMarkerEvaluation({
        beforeMetrics: createMetricSummary({ spend: 100, conversions: 2, cpa: 50, revenue: 60, roas: 0.6 }),
        afterMetrics: createMetricSummary({ spend: 60, conversions: 2, cpa: 30, revenue: 80, roas: 1.33 }),
      }),
    }), { currency: 'USD', limit: 8 });

    expect(budgetSnapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({
        key: 'spend',
        beforeLabel: 'US$100',
        afterLabel: 'US$60.00',
        deltaLabel: '-40%',
        tone: 'positive',
      }),
    ]));

    const zeroBaselineSnapshots = buildChangeMarkerMetricSnapshots(createChangeMarker({
      type: 'updated_creative',
      typeLabel: 'Updated creative',
      evaluation: createChangeMarkerEvaluation({
        beforeMetrics: createMetricSummary({ clicks: 0, ctr: 0, cpc: undefined }),
        afterMetrics: createMetricSummary({ clicks: 12, ctr: 3.5, cpc: 0.42 }),
      }),
    }), { currency: 'USD', limit: 3 });

    expect(zeroBaselineSnapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({
        key: 'clicks',
        beforeLabel: '0',
        afterLabel: '12',
        deltaLabel: null,
        tone: 'positive',
      }),
    ]));
  });

  it('returns no metric evidence when an evaluated change has no before or after metrics', () => {
    expect(buildChangeMarkerMetricSnapshots(createChangeMarker({
      evaluation: createChangeMarkerEvaluation({ beforeMetrics: null, afterMetrics: null }),
    }))).toEqual([]);
  });
});

describe('buildChangeOutcomeSummary', () => {
  it('summarizes the visible change outcomes in priority order', () => {
    expect(buildChangeOutcomeSummary([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-12',
        type: 'changed_targeting',
        typeLabel: 'Changed targeting',
        note: null,
        createdAt: '2026-04-12T12:00:00.000Z',
        updatedAt: '2026-04-12T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-1',
          status: 'worsened',
          summary: 'CPA worsened after this change.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      },
      {
        id: 'marker-2',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-11',
        type: 'updated_creative',
        typeLabel: 'Updated creative',
        note: null,
        createdAt: '2026-04-11T12:00:00.000Z',
        updatedAt: '2026-04-11T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-2',
          status: 'improved',
          summary: 'ROAS improved after this change.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: 3,
        },
      },
      {
        id: 'marker-3',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-10',
        type: 'changed_landing_page',
        typeLabel: 'Changed landing page',
        note: null,
        createdAt: '2026-04-10T12:00:00.000Z',
        updatedAt: '2026-04-10T12:00:00.000Z',
        evaluation: {
          markerId: 'marker-3',
          status: 'insufficient_data',
          summary: 'Too little post-change data to evaluate yet.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: null,
        },
      },
    ])).toBe('Recent changes: 1 likely hurt, 1 likely helped, and 1 needs more data.');
  });

  it('returns null when there are no evaluated outcomes to summarize', () => {
    expect(buildChangeOutcomeSummary([])).toBeNull();
  });
});

describe('buildChangeMarkerGroupTooltip', () => {
  it('includes date, note, and scope details for grouped markers', () => {
    expect(buildChangeMarkerGroupTooltip([
      {
        id: 'marker-1',
        accountId: '1',
        platform: 'google',
        campaignId: null,
        subcampaignId: null,
        date: '2026-04-12',
        type: 'changed_targeting',
        typeLabel: 'Changed targeting',
        note: 'Audience expansion',
        createdAt: '2026-04-12T12:00:00.000Z',
        updatedAt: '2026-04-12T12:00:00.000Z',
        evaluation: null,
      },
    ], () => buildChangeMarkerScopeSummary({
      id: 'marker-1',
      accountId: '1',
      platform: 'google',
      campaignId: null,
      subcampaignId: null,
      date: '2026-04-12',
      type: 'changed_targeting',
      typeLabel: 'Changed targeting',
      note: 'Audience expansion',
      createdAt: '2026-04-12T12:00:00.000Z',
      updatedAt: '2026-04-12T12:00:00.000Z',
      evaluation: null,
    }, { accountLabel: 'Search Account' }))).toBe([
      '12 Apr 2026',
      'Changed targeting',
      'Note: Audience expansion',
      'Scope: Google · Search Account',
    ].join('\n'));
  });
});

describe('getChangeMarkerMetricKeys', () => {
  it('prioritizes creative metrics before downstream metrics', () => {
    expect(getChangeMarkerMetricKeys('updated_creative').slice(0, 4)).toEqual(['ctr', 'cpc', 'cpa', 'roas']);
  });

  it('uses broad category priorities before type diagnostics for lifestyle changes', () => {
    expect(getChangeMarkerMetricKeys('updated_creative', 'lifestyle').slice(0, 6)).toEqual([
      'revenue',
      'newAudience',
      'instagramFollows',
      'conversions',
      'conversionRate',
      'roas',
    ]);
  });
});

describe('getChangeMarkerStatusTone', () => {
  it('maps evaluated outcomes to the tone used by change outcome summaries', () => {
    expect(getChangeMarkerStatusTone('improved')).toBe('positive');
    expect(getChangeMarkerStatusTone('worsened')).toBe('negative');
    expect(getChangeMarkerStatusTone('inconclusive')).toBe('neutral');
    expect(getChangeMarkerStatusTone(null)).toBe('neutral');
  });
});
