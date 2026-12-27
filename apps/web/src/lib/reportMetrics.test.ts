import { describe, expect, it } from 'vitest';
import { reportCampaignRows as rows } from '../test/reportCampaignRows';
import { aggregateTrendRows, buildMetricDeltas, summarizeCampaignRows } from './reportMetrics';
import { buildTimeSeries, groupTrendPoints } from './reportTrendCharts';
import type { ReportTrendPoint } from './types';

describe('report metric aggregation and comparison', () => {
  it('keeps missing coverage through browser-filtered grouping and chart summaries', () => {
    const measured = { ...rows[0], spend: 0.006, clicks: 4, conversions: 0.125 };
    const unmeasured = { ...measured, spend: 0.006, impressions: 0, clicks: 0, conversions: null };
    const points = [measured, unmeasured].map((row, index) => ({
      date: `2026-03-0${index + 1}`, rows: [row], summary: summarizeCampaignRows([row]),
    }));
    const grouped = aggregateTrendRows(points);
    expect(grouped).toEqual([expect.objectContaining({
      spend: 0.012, conversions: null, cpa: null, partialMetrics: ['conversions'],
    })]);
    expect(summarizeCampaignRows(grouped)).toMatchObject({ cpa: null, partialMetrics: ['conversions'] });
    expect(summarizeCampaignRows([measured]).cpa).toBeCloseTo(0.048, 12);
    expect(points[1].summary.cpc).toBeNull();
    expect(buildMetricDeltas(summarizeCampaignRows(grouped), points[0].summary).cpa).toBeUndefined();
  });

  it('omits deltas when no real previous-period summary exists', () => {
    const currentSummary = summarizeCampaignRows(rows);

    expect(buildMetricDeltas(currentSummary, null)).toEqual({
      spend: undefined,
      revenue: undefined,
      roas: undefined,
      conversions: undefined,
      instagramFollows: undefined,
      instagramProfileVisits: undefined,
      cpa: undefined,
      costPerInstagramFollow: undefined,
      costPerInstagramProfileVisit: undefined,
      cpc: undefined,
      cpm: undefined,
      ctr: undefined,
      impressions: undefined,
      clicks: undefined,
    });
  });

  it('suppresses misleading percentage deltas when the baseline is zero or near zero', () => {
    expect(buildMetricDeltas({
      spend: 40,
      revenue: 8,
      impressions: 3000,
      clicks: 60,
      conversions: 1,
      ctr: 2,
      cpc: 0.67,
      cpm: 13.33,
      cpa: 40,
      roas: 0.2,
    }, {
      spend: 38,
      revenue: 4,
      impressions: 2900,
      clicks: 55,
      conversions: 0,
      ctr: 1.9,
      cpc: 0.69,
      cpm: 13.1,
      cpa: null,
      roas: 0.1,
    })).toEqual(expect.objectContaining({
      spend: 5.26,
      cpm: 1.76,
      roas: undefined,
      conversions: undefined,
    }));
  });

  it('summarizes Instagram profile visit metrics and derives cost per profile visit deltas', () => {
    const currentSummary = summarizeCampaignRows([
      {
        ...rows[1],
        spend: 60,
        instagramProfileVisits: 12,
        costPerInstagramProfileVisit: 5,
      },
    ]);
    const previousSummary = summarizeCampaignRows([
      {
        ...rows[1],
        spend: 60,
        instagramProfileVisits: 10,
        costPerInstagramProfileVisit: 6,
      },
    ]);

    expect(currentSummary).toEqual(expect.objectContaining({
      instagramProfileVisits: 12,
      costPerInstagramProfileVisit: 5,
    }));
    expect(buildMetricDeltas(currentSummary, previousSummary)).toEqual(expect.objectContaining({
      instagramProfileVisits: 20,
      costPerInstagramProfileVisit: -16.67,
    }));
  });

  it('keeps the latest campaign metadata when aggregating live trend rows across multiple days', () => {
    const points: ReportTrendPoint[] = [
      {
        date: '2026-04-09',
        rows: [{
          ...rows[0],
          status: 'PAUSED',
          spend: 5,
          impressions: 40,
          clicks: 2,
          ctr: 5,
          cpc: 2.5,
          cpm: 125,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: 0,
          deltas: { spend: -10 },
        }],
        summary: { spend: 5, revenue: 0, roas: 0, conversions: 0, impressions: 40, clicks: 2, ctr: 5, cpc: 2.5, cpa: null },
      },
      {
        date: '2026-04-10',
        rows: [{
          ...rows[0],
          status: 'ENABLED',
          spend: 12,
          impressions: 100,
          clicks: 8,
          ctr: 8,
          cpc: 1.5,
          cpm: 120,
          conversions: 2,
          cpa: 6,
          revenue: 48,
          roas: 4,
          deltas: { spend: 20 },
        }],
        summary: { spend: 12, revenue: 48, roas: 4, conversions: 2, impressions: 100, clicks: 8, ctr: 8, cpc: 1.5, cpa: 6 },
      },
    ];

    expect(aggregateTrendRows(points)).toEqual([
      expect.objectContaining({
        campaignId: 'camp-1',
        status: 'ENABLED',
        spend: 17,
        impressions: 140,
        clicks: 10,
        conversions: 2,
        revenue: 48,
        deltas: { spend: 20 },
      }),
    ]);
  });

  it('preserves total daily revenue from trend summaries when campaign rows have no attributed revenue', () => {
    const campaignRow = { ...rows[0], spend: 20, revenue: 0, roas: 0 };
    const points: ReportTrendPoint[] = [
      {
        date: '2026-04-10',
        rows: [campaignRow],
        summary: { ...summarizeCampaignRows([campaignRow]), revenue: 150, roas: 7.5 },
      },
    ];

    const buckets = groupTrendPoints(points, 'day');
    const series = buildTimeSeries(buckets, [], 'revenue', 'total', [], 5);

    expect(buckets[0].summary).toEqual(expect.objectContaining({ revenue: 150, roas: 7.5 }));
    expect(series[0].values).toEqual([150]);
  });

  it('keeps outcome metrics unavailable instead of manufacturing negative deltas', () => {
    expect(buildMetricDeltas({
      spend: 90,
      revenue: null,
      impressions: 9000,
      clicks: 180,
      conversions: null,
      ctr: 2,
      cpc: 0.5,
      cpm: 10,
      cpa: null,
      roas: null,
    }, {
      spend: 60,
      revenue: 180,
      impressions: 6000,
      clicks: 120,
      conversions: 6,
      ctr: 2,
      cpc: 0.5,
      cpm: 10,
      cpa: 10,
      roas: 3,
    })).toEqual(expect.objectContaining({
      spend: 50,
      revenue: undefined,
      roas: undefined,
      conversions: undefined,
      cpa: undefined,
    }));
  });
});
