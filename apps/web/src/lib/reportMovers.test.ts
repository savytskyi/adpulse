import { describe, expect, it } from 'vitest';
import { reportCampaignRows as rows } from '../test/reportCampaignRows';
import { buildTopMovers, formatReportMoverDelta } from './reportMovers';
import type { CampaignRow } from './types';

describe('report movement ranking and formatting', () => {
  it('formats low-signal movers with value ranges instead of inflated percentages', () => {
    expect(formatReportMoverDelta({
      id: 'mover-1',
      campaignName: 'Recovery Test',
      platform: 'google',
      metric: 'roas',
      delta: 4,
      currentValue: 0.2,
      previousValue: 0.1,
      currentConversions: 1,
      comparisonState: 'existing',
      currentSpend: 40,
      previousSpend: 38,
    })).toBe('ROAS 0.1 to 0.2');
  });

  it('formats spend movers with zero previous spend as value ranges instead of inflated percentages', () => {
    expect(formatReportMoverDelta({
      id: 'mover-1',
      campaignName: 'New Budget Push',
      platform: 'google',
      metric: 'spend',
      delta: 0,
      currentValue: 80,
      previousValue: 0,
      currentConversions: 0,
      comparisonState: 'existing',
      currentSpend: 80,
      previousSpend: 0,
    }, 'USD')).toBe('Spend US$0.00 to US$80.00');
  });

  it('keeps true existing improvements ranked as gainers', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'improving-1',
      campaignName: 'Existing Improver',
      status: 'ACTIVE',
      spend: 80,
      impressions: 2600,
      clicks: 120,
      ctr: 4.62,
      cpc: 0.67,
      cpm: 30.77,
      conversions: 8,
      cpa: 10,
      revenue: 320,
      roas: 4,
      deltas: {},
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      spend: 78,
      clicks: 110,
      conversions: 4,
      cpa: 19.5,
      revenue: 156,
      roas: 2,
    }];

    const [gainer] = buildTopMovers(currentRows, previousRows).gainers;

    expect(gainer).toEqual(expect.objectContaining({
      campaignName: 'Existing Improver',
      comparisonState: 'existing',
    }));
    expect(formatReportMoverDelta(gainer, 'USD')).toBe('+100%');
  });

  it('keeps true existing declines ranked as decliners', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'meta',
      accountId: '2',
      accountName: 'Meta Ads 2',
      campaignId: 'declining-1',
      campaignName: 'Existing Decliner',
      status: 'ACTIVE',
      spend: 70,
      impressions: 2500,
      clicks: 90,
      ctr: 3.6,
      cpc: 0.78,
      cpm: 28,
      conversions: 3,
      cpa: 23.33,
      revenue: 105,
      roas: 1.5,
      deltas: {},
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      clicks: 92,
      conversions: 6,
      cpa: 11.67,
      revenue: 210,
      roas: 3,
    }];

    const [decliner] = buildTopMovers(currentRows, previousRows).decliners;

    expect(decliner).toEqual(expect.objectContaining({
      campaignName: 'Existing Decliner',
      comparisonState: 'existing',
    }));
    expect(formatReportMoverDelta(decliner, 'USD')).toBe('-50%');
  });

  it('keeps newly launched campaigns behind real gainers in mixed accounts', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'existing-winner',
        campaignName: 'Existing Winner',
        status: 'ACTIVE',
        spend: 75,
        impressions: 2400,
        clicks: 100,
        ctr: 4.17,
        cpc: 0.75,
        cpm: 31.25,
        conversions: 8,
        cpa: 9.38,
        revenue: 300,
        roas: 4,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'launch-alpha',
        campaignName: 'Launch Alpha',
        status: 'ACTIVE',
        spend: 120,
        impressions: 4000,
        clicks: 140,
        ctr: 3.5,
        cpc: 0.86,
        cpm: 30,
        conversions: 6,
        cpa: 20,
        revenue: 240,
        roas: 2,
        deltas: {},
      },
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'launch-beta',
        campaignName: 'Launch Beta',
        status: 'ACTIVE',
        spend: 90,
        impressions: 3000,
        clicks: 105,
        ctr: 3.5,
        cpc: 0.86,
        cpm: 30,
        conversions: 4,
        cpa: 22.5,
        revenue: 135,
        roas: 1.5,
        deltas: {},
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...currentRows[0],
        spend: 72,
        clicks: 96,
        conversions: 4,
        cpa: 18,
        revenue: 144,
        roas: 2,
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
    ];

    const movers = buildTopMovers(currentRows, previousRows);

    expect(movers.gainers.map((item) => item.campaignName)).toEqual([
      'Existing Winner',
      'Launch Alpha',
      'Launch Beta',
    ]);
    expect(formatReportMoverDelta(movers.gainers[1], 'USD')).toBe('Newly active');
    expect(formatReportMoverDelta(movers.gainers[2], 'USD')).toBe('Newly active');
  });

  it('excludes unchanged campaigns from gainers and decliners', () => {
    const currentRows: CampaignRow[] = [
      {
        ...rows[0],
        campaignId: 'stable',
        campaignName: 'Stable',
        spend: 20,
        revenue: 40,
        roas: 2,
      },
      {
        ...rows[1],
        campaignId: 'winner',
        campaignName: 'Winner',
        spend: 20,
        revenue: 80,
        roas: 4,
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...rows[0],
        campaignId: 'stable',
        campaignName: 'Stable',
        spend: 20,
        revenue: 40,
        roas: 2,
      },
      {
        ...rows[1],
        campaignId: 'winner',
        campaignName: 'Winner',
        spend: 20,
        revenue: 40,
        roas: 2,
      },
    ];

    const movers = buildTopMovers(currentRows, previousRows);

    expect(movers.gainers).toEqual([
      expect.objectContaining({ campaignName: 'Winner' }),
    ]);
    expect(movers.decliners).toEqual([]);
  });

  it('excludes campaigns that disappeared from the current range from top decliners', () => {
    const currentRows: CampaignRow[] = [
      {
        ...rows[0],
        campaignId: 'camp-current',
        campaignName: 'Still Running',
        spend: 20,
        revenue: 40,
        roas: 2,
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...rows[0],
        campaignId: 'camp-current',
        campaignName: 'Still Running',
        spend: 10,
        revenue: 20,
        roas: 2,
      },
      {
        ...rows[1],
        campaignId: 'camp-gone',
        campaignName: 'Dropped Out',
        spend: 25,
        revenue: 75,
        roas: 3,
      },
    ];

    expect(buildTopMovers(currentRows, previousRows).decliners).toEqual([]);
  });

  it('does not create fake ROAS decliners when the current row exists but outcome data is unavailable', () => {
    const currentRows: CampaignRow[] = [
      {
        ...rows[0],
        campaignId: 'traffic-only',
        campaignName: 'Traffic Only',
        spend: 50,
        clicks: 100,
        conversions: null,
        cpa: null,
        revenue: null,
        roas: null,
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...rows[0],
        campaignId: 'traffic-only',
        campaignName: 'Traffic Only',
        spend: 50,
        clicks: 100,
        conversions: 5,
        cpa: 10,
        revenue: 150,
        roas: 3,
      },
    ];

    expect(buildTopMovers(currentRows, previousRows)).toEqual({
      gainers: [],
      decliners: [],
    });
  });
});
