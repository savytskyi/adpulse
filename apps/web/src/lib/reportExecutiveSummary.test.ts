import { describe, expect, it } from 'vitest';
import { reportCampaignRows as rows } from '../test/reportCampaignRows';
import { buildExecutiveSummary } from './reportExecutiveSummary';
import type { CampaignRow } from './types';

describe('executive summary verdicts and campaign highlights', () => {
  it('describes newly active comparison ranges without calling them improved in the executive summary', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'launch-1',
      campaignName: 'New Launch',
      status: 'ACTIVE',
      spend: 80,
      impressions: 3200,
      clicks: 120,
      ctr: 3.75,
      cpc: 0.67,
      cpm: 25,
      conversions: 6,
      cpa: 13.33,
      revenue: 240,
      roas: 3,
      deltas: {},
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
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
    }];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD')[0]).toEqual(expect.objectContaining({
      tone: 'watch',
      title: 'Campaigns are newly active in this range.',
      detail: 'US$80.00 spend generated 120 clicks and 6 conversions. No prior baseline is available for comparison.',
    }));
  });

  it('adds account context when the same campaign name appears across multiple accounts', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Growth Account',
        campaignId: 'risk-1',
        campaignName: 'Retargeting',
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
        accountName: 'Brand Account',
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

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.anything(),
      expect.objectContaining({ title: 'Retargeting (Growth Account) is spending without converting.' }),
      expect.objectContaining({ title: 'Retargeting (Brand Account) is the best current performer.' }),
      expect.anything(),
    ]);
  });

  it('keeps no-comparison executive summaries cautious instead of using a universal ROAS claim', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'strong-1',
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
        campaignId: 'strong-2',
        campaignName: 'Social Winner',
        status: 'ACTIVE',
        spend: 60,
        impressions: 3000,
        clicks: 90,
        ctr: 3,
        cpc: 0.67,
        cpm: 20,
        conversions: 8,
        cpa: 7.5,
        revenue: 210,
        roas: 3.5,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')[0]).toEqual(expect.objectContaining({
      tone: 'watch',
      title: 'Campaigns are active across the selected range.',
    }));
  });

  it('handles weak accounts without inventing a true win', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'relative-leader',
        campaignName: 'Relative Leader',
        status: 'ACTIVE',
        spend: 60,
        impressions: 2400,
        clicks: 72,
        ctr: 3,
        cpc: 0.83,
        cpm: 25,
        conversions: 4,
        cpa: 15,
        revenue: 48,
        roas: 0.8,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'weaker',
        campaignName: 'Weaker Campaign',
        status: 'ACTIVE',
        spend: 55,
        impressions: 2200,
        clicks: 60,
        ctr: 2.73,
        cpc: 0.92,
        cpm: 25,
        conversions: 2,
        cpa: 27.5,
        revenue: 22,
        roas: 0.4,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Relative Leader is ahead of peers, but results are still weak.',
        detail: 'Google · US$60.00 spend · ROAS 0.8 · US$48.00 revenue · CPA US$15.00. ROAS 0.8 is still weak in absolute terms.',
      }),
      expect.objectContaining({
        label: 'Watch next',
        title: 'Relative Leader still needs profitable return.',
      }),
    ]);
  });

  it('does not claim peer leadership when only one weak campaign is active', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'solo-weak',
      campaignName: 'Solo Weak',
      status: 'ACTIVE',
      spend: 40,
      impressions: 1800,
      clicks: 48,
      ctr: 2.67,
      cpc: 0.83,
      cpm: 22.22,
      conversions: 3,
      cpa: 13.33,
      revenue: 24,
      roas: 0.6,
      deltas: {},
    }];

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Solo Weak is the only active campaign, and results are still weak.',
      }),
      expect.objectContaining({
        label: 'Watch next',
        title: 'No secondary watch item is strong enough to call yet.',
        detail: 'Visible campaigns are either low-volume or broadly stable, so there is no specific next checkpoint beyond the main headlines yet.',
      }),
    ]);
  });

  it('does not turn missing outcome data into fake zero-conversion summary language', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'traffic-1',
        campaignName: 'Traffic Alpha',
        status: 'ACTIVE',
        spend: 55,
        impressions: 5000,
        clicks: 110,
        ctr: 2.2,
        cpc: 0.5,
        cpm: 11,
        conversions: null,
        cpa: null,
        revenue: null,
        roas: null,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'traffic-2',
        campaignName: 'Traffic Beta',
        status: 'ACTIVE',
        spend: 35,
        impressions: 4200,
        clicks: 70,
        ctr: 1.67,
        cpc: 0.5,
        cpm: 8.33,
        conversions: null,
        cpa: null,
        revenue: null,
        roas: null,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.objectContaining({
        label: 'Overall verdict',
        title: 'Campaigns are delivering, but outcome data is limited.',
      }),
      expect.objectContaining({
        label: 'Biggest risk',
        title: 'No decisive downside is proven yet.',
        detail: 'Google · US$55.00 spend. Outcome data is not available to call a clear downside yet.',
      }),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Traffic Alpha is active, but no clear winner is proven yet.',
        detail: 'Google · US$55.00 spend. Outcome data is not available in this range yet.',
      }),
      expect.objectContaining({
        label: 'Watch next',
        title: 'Traffic Beta needs outcome data before it can be judged clearly.',
        detail: 'Meta · US$35.00 spend. Conversion and return data are unavailable in this range.',
      }),
    ]);
  });

  it('softens low-signal ROAS recoveries in the executive summary', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'recovering-1',
      campaignName: 'Recovery Test',
      status: 'ACTIVE',
      spend: 40,
      impressions: 3000,
      clicks: 60,
      ctr: 2,
      cpc: 0.67,
      cpm: 13.33,
      conversions: 1,
      cpa: 40,
      revenue: 8,
      roas: 0.2,
      deltas: {},
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      spend: 38,
      clicks: 55,
      conversions: 0,
      cpa: null,
      revenue: 4,
      roas: 0.1,
    }];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD')[0]).toEqual(expect.objectContaining({
      tone: 'watch',
      title: 'Return improved, but the signal is still weak.',
      detail: 'ROAS improved from 0.11 to 0.2, but remains very low in the selected range.',
    }));
  });

  it('does not call flat low-volume performance stable in the executive summary', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'quiet-1',
      campaignName: 'Quiet Search',
      status: 'ACTIVE',
      spend: 14,
      impressions: 1200,
      clicks: 12,
      ctr: 1,
      cpc: 1.17,
      cpm: 11.67,
      conversions: 1,
      cpa: 14,
      revenue: 18,
      roas: 1.29,
      deltas: {},
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      spend: 13,
      clicks: 11,
      revenue: 16.8,
      roas: 1.29,
    }];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD')[0]).toEqual(expect.objectContaining({
      tone: 'watch',
      title: 'Performance is quiet, but the signal is still limited.',
      detail: 'Spend, return, and conversion volume stayed close to the comparison period, but the sample is still too thin to call this stable.',
    }));
  });

  it('uses CPA when revenue and ROAS are unavailable so the best current performer is still correct', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'efficient-cpa',
        campaignName: 'Efficient CPA',
        status: 'ACTIVE',
        spend: 60,
        impressions: 1800,
        clicks: 72,
        ctr: 4,
        cpc: 0.83,
        cpm: 33.33,
        conversions: 6,
        cpa: 10,
        revenue: null,
        roas: null,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'expensive-cpa',
        campaignName: 'Expensive CPA',
        status: 'ACTIVE',
        spend: 70,
        impressions: 1900,
        clicks: 70,
        ctr: 3.68,
        cpc: 1,
        cpm: 36.84,
        conversions: 4,
        cpa: 17.5,
        revenue: null,
        roas: null,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Efficient CPA is the best current performer.',
      }),
      expect.anything(),
    ]);
  });

  it('describes spend movement without fake outcome declines when current outcomes are unavailable', () => {
    const currentRows: CampaignRow[] = [{
      ...rows[0],
      campaignId: 'traffic-only',
      campaignName: 'Traffic Only',
      spend: 90,
      impressions: 9000,
      clicks: 180,
      ctr: 2,
      cpc: 0.5,
      cpm: 10,
      conversions: null,
      cpa: null,
      revenue: null,
      roas: null,
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      spend: 60,
      impressions: 6000,
      clicks: 120,
    }];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD')[0]).toEqual(expect.objectContaining({
      tone: 'watch',
      title: 'Campaigns are delivering, but outcome data is limited.',
      detail: 'Spend is up 50% and 180 clicks landed in the selected range, but conversion and return data are unavailable.',
    }));
  });

  it('calls genuinely stable, high-signal comparison ranges stable instead of inventing action', () => {
    const currentRows: CampaignRow[] = [{
      ...rows[0],
      campaignId: 'stable-scale',
      campaignName: 'Stable Scale',
      spend: 120,
      impressions: 6000,
      clicks: 240,
      ctr: 4,
      cpc: 0.5,
      cpm: 20,
      conversions: 12,
      cpa: 10,
      revenue: 360,
      roas: 3,
    }];
    const previousRows: CampaignRow[] = [{ ...currentRows[0] }];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD')[0]).toEqual(expect.objectContaining({
      tone: 'watch',
      title: 'Performance is broadly stable in this range.',
      detail: 'Spend, return, and conversion volume stayed close to the comparison period.',
    }));
  });
});
