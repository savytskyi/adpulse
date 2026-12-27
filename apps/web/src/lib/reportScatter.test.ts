import { describe, expect, it } from 'vitest';
import { reportCampaignRows as rows } from '../test/reportCampaignRows';
import { buildScatterGuide, buildScatterPoints, resolveScatterYAxisSelection } from './reportScatter';
import type { CampaignRow } from './types';

describe('campaign efficiency scatter plots', () => {
  it('builds a quadrant-style scatter guide from visible campaign spread', () => {
    const scatterPoints = buildScatterPoints([
      {
        platform: 'google', accountId: '1', accountName: 'Google Ads 1', campaignId: 'scale', campaignName: 'Scale', status: 'ACTIVE',
        spend: 120, impressions: 4000, clicks: 120, ctr: 3, cpc: 1, cpm: 30, conversions: 12, cpa: 10, revenue: 480, roas: 4, deltas: {},
      },
      {
        platform: 'meta', accountId: '2', accountName: 'Meta Ads 2', campaignId: 'monitor', campaignName: 'Monitor', status: 'ACTIVE',
        spend: 24, impressions: 1100, clicks: 44, ctr: 4, cpc: 0.55, cpm: 22, conversions: 5, cpa: 4.8, revenue: 90, roas: 3.75, deltas: {},
      },
      {
        platform: 'meta', accountId: '2', accountName: 'Meta Ads 2', campaignId: 'fix', campaignName: 'Fix', status: 'ACTIVE',
        spend: 18, impressions: 900, clicks: 15, ctr: 1.67, cpc: 1.2, cpm: 20, conversions: 1, cpa: 18, revenue: 12, roas: 0.67, deltas: {},
      },
      {
        platform: 'google', accountId: '1', accountName: 'Google Ads 1', campaignId: 'cut', campaignName: 'Cut', status: 'ACTIVE',
        spend: 90, impressions: 2500, clicks: 48, ctr: 1.92, cpc: 1.88, cpm: 36, conversions: 1, cpa: 90, revenue: 45, roas: 0.5, deltas: {},
      },
    ], 'roas', 'conversions');

    expect(buildScatterGuide(scatterPoints, 'roas')).toEqual({
      spendPivot: 57,
      performancePivot: 2.21,
      quadrants: [
        expect.objectContaining({ id: 'scale', pointCount: 1 }),
        expect.objectContaining({ id: 'monitor', pointCount: 1 }),
        expect.objectContaining({ id: 'fix', pointCount: 1 }),
        expect.objectContaining({ id: 'cut', pointCount: 1 }),
      ],
    });
  });

  it('uses source precision to classify campaigns around the median', () => {
    const points = buildScatterPoints([
      { ...rows[0], campaignId: 'low', spend: 0.001, cpa: 0.001 },
      { ...rows[0], campaignId: 'middle', spend: 0.002, cpa: 0.003 },
      { ...rows[0], campaignId: 'high', spend: 0.003, cpa: 0.002 },
    ], 'cpa', 'conversions');

    expect(buildScatterGuide(points, 'cpa')).toMatchObject({ spendPivot: 0.002, performancePivot: 0.002 });
  });

  it('falls back to CPA when every visible ROAS point is zero', () => {
    const zeroRoasRows: CampaignRow[] = [
      { ...rows[0], campaignId: 'zero-1', campaignName: 'Zero 1', spend: 100, conversions: 10, cpa: 10, revenue: 0, roas: 0 },
      { ...rows[1], campaignId: 'zero-2', campaignName: 'Zero 2', spend: 50, conversions: 5, cpa: 10, revenue: 0, roas: 0 },
    ];

    expect(resolveScatterYAxisSelection(zeroRoasRows, 'roas')).toEqual({
      availableAxes: {
        roas: false,
        cpa: true,
        costPerInstagramFollow: false,
        costPerInstagramProfileVisit: false,
      },
      resolvedYAxis: 'cpa',
    });
    expect(resolveScatterYAxisSelection([{ ...zeroRoasRows[0], roas: 0.5 }], 'roas')).toEqual({
      availableAxes: {
        roas: true,
        cpa: true,
        costPerInstagramFollow: false,
        costPerInstagramProfileVisit: false,
      },
      resolvedYAxis: 'roas',
    });
  });

  it('uses cost per Instagram follow on the scatter y-axis when selected', () => {
    const scatterPoints = buildScatterPoints([
      {
        platform: 'meta', accountId: '1', accountName: 'Meta Ads 1', campaignId: 'follow', campaignName: 'Follow', status: 'ACTIVE',
        spend: 60, impressions: 2000, clicks: 90, ctr: 4.5, cpc: 0.67, cpm: 30, conversions: 2, cpa: 30, instagramFollows: 12, costPerInstagramFollow: 5, revenue: 0, roas: 0, deltas: {},
      },
    ], 'costPerInstagramFollow', 'instagramFollows');

    expect(scatterPoints).toEqual([
      expect.objectContaining({ y: 5, size: 12 }),
    ]);
  });

  it('skips the scatter guide when there is not enough spread to support quadrant advice', () => {
    const scatterPoints = buildScatterPoints([
      {
        platform: 'google', accountId: '1', accountName: 'Google Ads 1', campaignId: 'only-1', campaignName: 'Only 1', status: 'ACTIVE',
        spend: 40, impressions: 1000, clicks: 50, ctr: 5, cpc: 0.8, cpm: 40, conversions: 4, cpa: 10, revenue: 120, roas: 3, deltas: {},
      },
      {
        platform: 'meta', accountId: '2', accountName: 'Meta Ads 2', campaignId: 'only-2', campaignName: 'Only 2', status: 'ACTIVE',
        spend: 40, impressions: 1200, clicks: 60, ctr: 5, cpc: 0.67, cpm: 33.33, conversions: 6, cpa: 6.67, revenue: 120, roas: 3, deltas: {},
      },
    ], 'roas', 'conversions');

    expect(buildScatterGuide(scatterPoints, 'roas')).toBeNull();
  });
});
