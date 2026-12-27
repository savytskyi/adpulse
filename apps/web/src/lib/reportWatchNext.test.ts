import { describe, expect, it } from 'vitest';
import { buildExecutiveSummary } from './reportExecutiveSummary';
import { buildInsightCards } from './reportInsightCards';
import type { CampaignRow } from './types';

describe('executive summary watch candidate precedence', () => {
  it('surfaces mixed high-volume movement when both upside and downside signals matter', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'risk-1',
        campaignName: 'Prospecting',
        status: 'ACTIVE',
        spend: 120,
        impressions: 5000,
        clicks: 60,
        ctr: 1.2,
        cpc: 2,
        cpm: 24,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'win-1',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        spend: 80,
        impressions: 2400,
        clicks: 40,
        ctr: 1.67,
        cpc: 2,
        cpm: 33.33,
        conversions: 8,
        cpa: 10,
        revenue: 480,
        roas: 6,
        deltas: {},
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...currentRows[0],
        spend: 80,
        clicks: 50,
        conversions: 4,
        cpa: 20,
        revenue: 80,
        roas: 1,
      },
      {
        ...currentRows[1],
        spend: 70,
        clicks: 35,
        conversions: 4,
        cpa: 17.5,
        revenue: 240,
        roas: 3.43,
      },
    ];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD')).toEqual([
      expect.objectContaining({
        label: 'Overall verdict',
        tone: 'watch',
        title: 'Performance is mixed across the selected range.',
      }),
      expect.objectContaining({
        label: 'Biggest risk',
        title: 'Prospecting is spending without converting.',
      }),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Retargeting is the best current performer.',
      }),
      expect.objectContaining({
        label: 'Watch next',
        tone: 'watch',
        title: 'Retargeting is improving while Prospecting softens.',
        detail: expect.stringContaining('The next comparison read should show whether the upside is strong enough to offset the drag.'),
      }),
    ]);
  });

  it('uses watch next for the next possible winner when one obvious loser already owns the risk slot', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'clear-loser',
        campaignName: 'Prospecting Cut',
        status: 'ACTIVE',
        spend: 70,
        impressions: 4200,
        clicks: 105,
        ctr: 2.5,
        cpc: 0.67,
        cpm: 16.67,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'possible-winner',
        campaignName: 'Search Test',
        status: 'ACTIVE',
        spend: 42,
        impressions: 2400,
        clicks: 58,
        ctr: 2.42,
        cpc: 0.72,
        cpm: 17.5,
        conversions: 2,
        cpa: 21,
        revenue: 63,
        roas: 1.5,
        deltas: {},
      },
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'steady-third',
        campaignName: 'Steady Branded',
        status: 'ACTIVE',
        spend: 18,
        impressions: 1600,
        clicks: 24,
        ctr: 1.5,
        cpc: 0.75,
        cpm: 11.25,
        conversions: 1,
        cpa: 18,
        revenue: 22,
        roas: 1.22,
        deltas: {},
      },
    ];
    const activeDays = new Map([
      ['google:1:clear-loser', 4],
      ['meta:2:possible-winner', 2],
      ['google:1:steady-third', 4],
    ]);

    expect(buildExecutiveSummary(currentRows, null, 'USD', null, null, activeDays, 7)).toEqual([
      expect.anything(),
      expect.objectContaining({
        label: 'Biggest risk',
        title: 'Prospecting Cut is spending without converting.',
      }),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Search Test is leading so far, but the sample is still thin.',
        detail: expect.stringContaining('Only 2 conversions are recorded so far.'),
      }),
      expect.objectContaining({
        label: 'Watch next',
        title: 'Search Test needs more conversions before budget moves.',
        detail: expect.stringContaining('Only 2 conversions are recorded so far.'),
      }),
    ]);
  });

  it('uses newly-active wording when a launched campaign is the most useful next confirmation point', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'stable-winner',
        campaignName: 'Stable Winner',
        status: 'ACTIVE',
        spend: 90,
        impressions: 3200,
        clicks: 140,
        ctr: 4.38,
        cpc: 0.64,
        cpm: 28.13,
        conversions: 12,
        cpa: 7.5,
        revenue: 450,
        roas: 5,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'new-launch',
        campaignName: 'New Launch',
        status: 'ACTIVE',
        spend: 60,
        impressions: 2800,
        clicks: 90,
        ctr: 3.21,
        cpc: 0.67,
        cpm: 21.43,
        conversions: 4,
        cpa: 10,
        revenue: 180,
        roas: 3,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'soft-support',
        campaignName: 'Soft Support',
        status: 'ACTIVE',
        spend: 40,
        impressions: 1800,
        clicks: 55,
        ctr: 3.06,
        cpc: 0.73,
        cpm: 22.22,
        conversions: 2,
        cpa: 20,
        revenue: 72,
        roas: 1.8,
        deltas: {},
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...currentRows[0],
        spend: 88,
        clicks: 136,
        conversions: 11,
        cpa: 8,
        revenue: 440,
        roas: 5,
      },
      {
        ...currentRows[1],
        spend: 0,
        impressions: 0,
        clicks: 0,
        ctr: 0,
        cpc: 0,
        cpm: 0,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
      {
        ...currentRows[2],
        spend: 38,
        clicks: 52,
        conversions: 2,
        cpa: 19,
        revenue: 68.4,
        roas: 1.8,
      },
    ];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD')[3]).toEqual(expect.objectContaining({
      label: 'Watch next',
      tone: 'watch',
      title: 'New Launch is newly active in this range; watch the first read.',
      detail: 'Meta · US$60.00 spend in the selected range. No prior baseline is available yet.',
    }));
  });

  it('picks a promising campaign before platform-level filler when there is no obvious loser', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'winner-1',
        campaignName: 'Search Winner',
        status: 'ACTIVE',
        spend: 80,
        impressions: 4000,
        clicks: 160,
        ctr: 4,
        cpc: 0.5,
        cpm: 20,
        conversions: 12,
        cpa: 6.67,
        revenue: 320,
        roas: 4,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'steady-1',
        campaignName: 'Steady Support',
        status: 'ACTIVE',
        spend: 35,
        impressions: 2200,
        clicks: 50,
        ctr: 2.27,
        cpc: 0.7,
        cpm: 15.91,
        conversions: 3,
        cpa: 11.67,
        revenue: 70,
        roas: 2,
        deltas: {},
      },
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'learning-1',
        campaignName: 'Learning Campaign',
        status: 'ACTIVE',
        spend: 20,
        impressions: 1200,
        clicks: 30,
        ctr: 2.5,
        cpc: 0.67,
        cpm: 16.67,
        conversions: 1,
        cpa: 20,
        revenue: 20,
        roas: 1,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.anything(),
      expect.objectContaining({
        label: 'Biggest risk',
        title: 'No decisive downside is proven yet.',
      }),
      expect.objectContaining({
        label: 'Best current performer',
        tone: 'grow',
        title: 'Search Winner is the best current performer.',
      }),
      expect.objectContaining({
        label: 'Watch next',
        title: 'Learning Campaign is promising, but conversions are still thin.',
        detail: expect.stringContaining('the next few outcomes will decide whether it becomes a real scale option.'),
      }),
    ]);
  });

  it('falls back to generic wording when every campaign is still low-signal', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'tiny-search',
        campaignName: 'Tiny Search',
        status: 'ACTIVE',
        spend: 6,
        impressions: 500,
        clicks: 9,
        ctr: 1.8,
        cpc: 0.67,
        cpm: 12,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'tiny-social',
        campaignName: 'Tiny Social',
        status: 'ACTIVE',
        spend: 7,
        impressions: 620,
        clicks: 11,
        ctr: 1.77,
        cpc: 0.64,
        cpm: 11.29,
        conversions: 1,
        cpa: 7,
        revenue: 8,
        roas: 1.14,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')[3]).toEqual(expect.objectContaining({
      label: 'Watch next',
      title: 'No secondary watch item is strong enough to call yet.',
      detail: 'Visible campaigns are either low-volume or broadly stable, so there is no specific next checkpoint beyond the main headlines yet.',
    }));
  });

  it('handles only cautious signals with specific but restrained wording', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'cautious-1',
        campaignName: 'Cautious Search',
        status: 'ACTIVE',
        spend: 18,
        impressions: 1600,
        clicks: 25,
        ctr: 1.56,
        cpc: 0.72,
        cpm: 11.25,
        conversions: 1,
        cpa: 18,
        revenue: 22,
        roas: 1.22,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'cautious-2',
        campaignName: 'Cautious Social',
        status: 'ACTIVE',
        spend: 14,
        impressions: 1400,
        clicks: 20,
        ctr: 1.43,
        cpc: 0.7,
        cpm: 10,
        conversions: 1,
        cpa: 14,
        revenue: 14,
        roas: 1,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.anything(),
      expect.objectContaining({
        label: 'Biggest risk',
        title: 'No decisive downside is proven yet.',
        detail: expect.stringContaining('Results are still too thin to call this a decisive downside.'),
      }),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Cautious Search is leading so far, but the sample is still thin.',
      }),
      expect.objectContaining({
        label: 'Watch next',
        title: 'Cautious Social is promising, but conversions are still thin.',
        detail: expect.stringContaining('the next few outcomes will decide whether it becomes a real scale option.'),
      }),
    ]);
  });

  it('falls back to the clearest current benchmark when there is no comparison anomaly', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'benchmark-1',
        campaignName: 'Brand Search',
        status: 'ACTIVE',
        spend: 70,
        impressions: 2200,
        clicks: 110,
        ctr: 5,
        cpc: 0.64,
        cpm: 31.82,
        conversions: 14,
        cpa: 5,
        revenue: 350,
        roas: 5,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'support-1',
        campaignName: 'Paid Social',
        status: 'ACTIVE',
        spend: 40,
        impressions: 1800,
        clicks: 54,
        ctr: 3,
        cpc: 0.74,
        cpm: 22.22,
        conversions: 4,
        cpa: 10,
        revenue: 80,
        roas: 2,
        deltas: {},
      },
    ];

    expect(buildInsightCards(currentRows, null, 'USD')).toEqual([
      expect.objectContaining({
        id: 'benchmark-strongest-campaign',
        title: 'Use Brand Search as the current benchmark before changing budgets.',
      }),
    ]);
  });
});
