import { describe, expect, it } from 'vitest';
import { buildInsightCards } from './reportInsightCards';
import type { CampaignRow } from './types';

describe('report insight cards', () => {
  it('adds outcome context to report opportunity descriptions when soft and hard events coexist', () => {
    const currentRows: CampaignRow[] = [{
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
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      conversions: 10,
      revenue: 240,
      roas: 3,
    }];
    const conversionBreakdown = {
      totalConversions: 12,
      totalConversionValue: 320,
      breakdownAvailability: 'available' as const,
      breakdownNotes: [],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      rows: [
        {
          platform: 'google' as const,
          accountId: '1',
          accountName: 'Google Ads 1',
          campaignId: 'winner-1',
          campaignName: 'Search Winner',
          status: 'ACTIVE',
          conversionKey: 'purchase',
          conversionLabel: 'Purchase',
          sourceLabel: 'Purchase',
          count: 7,
          value: 280,
          availability: 'full' as const,
          metadata: null,
        },
        {
          platform: 'google' as const,
          accountId: '1',
          accountName: 'Google Ads 1',
          campaignId: 'winner-1',
          campaignName: 'Search Winner',
          status: 'ACTIVE',
          conversionKey: 'add_to_cart',
          conversionLabel: 'Add to cart',
          sourceLabel: 'Add to cart',
          count: 3,
          value: null,
          availability: 'full' as const,
          metadata: null,
        },
        {
          platform: 'google' as const,
          accountId: '1',
          accountName: 'Google Ads 1',
          campaignId: 'winner-1',
          campaignName: 'Search Winner',
          status: 'ACTIVE',
          conversionKey: 'post_save',
          conversionLabel: 'Post Save',
          sourceLabel: 'Meta Pixel',
          count: 2,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_save' },
        },
      ],
    };

    expect(buildInsightCards(currentRows, previousRows, 'USD', conversionBreakdown)).toEqual([
      expect.objectContaining({
        id: 'roas-improving',
        description: expect.stringContaining('Primary tracked outcome is Purchase (hard conversion). Read total conversions in context because medium, soft, or diagnostic signals are also part of the mix.'),
      }),
    ]);
  });

  it('builds report insight cards for worsening spend efficiency and zero-conversion risk', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'risk-1',
        campaignName: 'Prospecting',
        status: 'ACTIVE',
        spend: 120,
        impressions: 4000,
        clicks: 40,
        ctr: 1,
        cpc: 3,
        cpm: 30,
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
        campaignId: 'steady-1',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        spend: 60,
        impressions: 1000,
        clicks: 30,
        ctr: 3,
        cpc: 2,
        cpm: 60,
        conversions: 3,
        cpa: 20,
        revenue: 120,
        roas: 2,
        deltas: {},
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...currentRows[0],
        spend: 50,
        impressions: 1000,
        clicks: 40,
        ctr: 4,
        cpc: 1.25,
        cpm: 50,
        conversions: 4,
        cpa: 12.5,
        revenue: 100,
        roas: 2,
      },
      {
        ...currentRows[1],
        spend: 40,
        impressions: 1000,
        clicks: 40,
        ctr: 4,
        cpc: 1,
        cpm: 40,
        conversions: 4,
        cpa: 10,
        revenue: 120,
        roas: 3,
      },
    ];

    expect(buildInsightCards(currentRows, previousRows, 'USD')).toEqual([
      expect.objectContaining({
        id: 'spend-up-conversions-down',
        tone: 'urgent',
        title: 'Review the spend increase before scaling further.',
      }),
      expect.objectContaining({
        id: 'ctr-down-sharply',
        tone: 'fix',
        title: 'Refresh creative or tighten targeting.',
      }),
      expect.objectContaining({
        id: 'zero-conversions-risk-1',
        tone: 'fix',
        title: 'Audit Prospecting before it spends more.',
      }),
    ]);
  });

  it('adds a growth insight card when roas improves without conversion loss', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'win-1',
        campaignName: 'Search Winner',
        status: 'ACTIVE',
        spend: 60,
        impressions: 2000,
        clicks: 120,
        ctr: 6,
        cpc: 0.5,
        cpm: 30,
        conversions: 10,
        cpa: 6,
        revenue: 300,
        roas: 5,
        deltas: {},
      },
    ];
    const previousRows: CampaignRow[] = [
      {
        ...currentRows[0],
        conversions: 10,
        revenue: 180,
        roas: 3,
      },
    ];

    expect(buildInsightCards(currentRows, previousRows, 'USD')).toEqual([
      expect.objectContaining({
        id: 'roas-improving',
        tone: 'grow',
        title: 'Shift a little more budget toward the strongest campaigns.',
        description: 'ROAS is up 67% across the selected range.',
      }),
    ]);
  });

  it('keeps strong recoveries from zero actionable in report highlights', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'google',
      accountId: '1',
      accountName: 'Google Ads 1',
      campaignId: 'win-zero-baseline',
      campaignName: 'Comeback Campaign',
      status: 'ACTIVE',
      spend: 80,
      impressions: 2400,
      clicks: 96,
      ctr: 4,
      cpc: 0.83,
      cpm: 33.33,
      conversions: 6,
      cpa: 13.33,
      revenue: 240,
      roas: 3,
      deltas: {},
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      spend: 70,
      conversions: 0,
      cpa: null,
      revenue: 0,
      roas: 0,
    }];

    expect(buildInsightCards(currentRows, previousRows, 'USD')).toEqual([
      expect.objectContaining({
        id: 'roas-improving',
        tone: 'grow',
        title: 'Shift a little more budget toward the strongest campaigns.',
        description: 'ROAS recovered from 0 to 3 across the selected range.',
      }),
    ]);
  });
});
