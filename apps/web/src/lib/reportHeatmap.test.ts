import { describe, expect, it } from 'vitest';
import { buildHeatmapNarrative } from './reportHeatmap';
import { summarizeCampaignRows } from './reportMetrics';
import type { CampaignRow, ReportHourlyCell } from './types';

describe('report heatmap narratives', () => {
  it('builds a plain-language heatmap narrative when late-night hours underperform', () => {
    const lateNightRow: CampaignRow = {
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'night-1',
      campaignName: 'Overnight Search',
      status: 'ACTIVE',
      spend: 60,
      impressions: 1500,
      clicks: 30,
      ctr: 2,
      cpc: 2,
      cpm: 40,
      conversions: 2,
      cpa: 30,
      revenue: 48,
      roas: 0.8,
      deltas: {},
    };
    const daytimeRow: CampaignRow = {
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'day-1',
      campaignName: 'Daytime Search',
      status: 'ACTIVE',
      spend: 100,
      impressions: 2200,
      clicks: 55,
      ctr: 2.5,
      cpc: 1.82,
      cpm: 45.45,
      conversions: 20,
      cpa: 5,
      revenue: 400,
      roas: 4,
      deltas: {},
    };
    const cells: ReportHourlyCell[] = [
      {
        dayOfWeek: 1,
        dayLabel: 'Mon',
        hour: 23,
        rows: [lateNightRow],
        summary: summarizeCampaignRows([lateNightRow]),
      },
      {
        dayOfWeek: 2,
        dayLabel: 'Tue',
        hour: 14,
        rows: [daytimeRow],
        summary: summarizeCampaignRows([daytimeRow]),
      },
    ];

    expect(buildHeatmapNarrative(cells, summarizeCampaignRows([lateNightRow, daytimeRow]), 'USD')).toEqual(
      expect.objectContaining({
        title: 'Late-night spend is less efficient than average.',
      }),
    );
  });

  it('uses cost per Instagram follow wording when follow efficiency is primary', () => {
    const lateNightRow: CampaignRow = {
      platform: 'meta',
      accountId: '1',
      accountName: 'Meta Ads 1',
      campaignId: 'night-follow',
      campaignName: 'Late Follow Push',
      status: 'ACTIVE',
      spend: 30,
      impressions: 1200,
      clicks: 40,
      ctr: 3.33,
      cpc: 0.75,
      cpm: 25,
      conversions: 1,
      cpa: 30,
      instagramFollows: 2,
      costPerInstagramFollow: 15,
      revenue: 0,
      roas: 0,
      deltas: {},
    };
    const daytimeRow: CampaignRow = {
      ...lateNightRow,
      campaignId: 'day-follow',
      campaignName: 'Day Follow Push',
      instagramFollows: 10,
      costPerInstagramFollow: 3,
    };
    const cells: ReportHourlyCell[] = [
      { dayOfWeek: 1, dayLabel: 'Mon', hour: 23, rows: [lateNightRow], summary: summarizeCampaignRows([lateNightRow]) },
      { dayOfWeek: 2, dayLabel: 'Tue', hour: 14, rows: [daytimeRow], summary: summarizeCampaignRows([daytimeRow]) },
    ];

    expect(buildHeatmapNarrative(cells, summarizeCampaignRows([lateNightRow, daytimeRow]), 'USD', {
      costMetric: 'costPerInstagramFollow',
      costMetricLabel: 'cost per Instagram follow',
      prioritizeCostMetric: true,
    })).toEqual(expect.objectContaining({
      title: 'Late-night spend is costing more than average.',
      detail: 'Overnight hours used US$30.00 at US$15.00 cost per Instagram follow versus US$5.00 overall.',
    }));
  });
});
