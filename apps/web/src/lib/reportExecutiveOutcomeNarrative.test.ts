import { describe, expect, it } from 'vitest';
import { buildExecutiveSummary } from './reportExecutiveSummary';
import { buildInsightCards } from './reportInsightCards';
import type { CampaignRow } from './types';

describe('executive summary account goals and tracked outcomes', () => {
  it('frames creator audience-growth accounts around the selected KPI instead of short-term sales', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'meta',
      accountId: 'meta-1',
      accountName: 'Creator',
      campaignId: 'creator-growth',
      campaignName: 'Creator Growth',
      status: 'ACTIVE',
      spend: 90,
      impressions: 12000,
      clicks: 240,
      ctr: 2,
      cpc: 0.38,
      cpm: 7.5,
      conversions: 30,
      cpa: 3,
      revenue: null,
      roas: null,
      deltas: {},
    }];

    const summary = buildExecutiveSummary(currentRows, null, 'USD', null, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(summary[0]).toEqual(expect.objectContaining({
      title: 'This account is optimized for audience growth, not immediate sales.',
      detail: expect.stringContaining('30 followers at US$3.00 cost per follower'),
    }));
    expect(summary[2]).toEqual(expect.objectContaining({
      title: 'Creator Growth is building the cheapest followers right now.',
    }));
  });

  it('calls out comparison-period movement in cost per follower for audience-growth accounts', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'meta',
      accountId: 'meta-1',
      accountName: 'Creator',
      campaignId: 'creator-growth',
      campaignName: 'Creator Growth',
      status: 'ACTIVE',
      spend: 90,
      impressions: 12000,
      clicks: 240,
      ctr: 2,
      cpc: 0.38,
      cpm: 7.5,
      conversions: 30,
      cpa: 3,
      revenue: null,
      roas: null,
      deltas: {},
    }];
    const previousRows: CampaignRow[] = [{
      ...currentRows[0],
      spend: 84,
      clicks: 220,
      conversions: 42,
      cpa: 2,
    }];

    expect(buildExecutiveSummary(currentRows, previousRows, 'USD', null, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    })[0]).toEqual(expect.objectContaining({
      title: 'This account is optimized for audience growth, not immediate sales.',
      detail: expect.stringContaining('Cost per follower rose from US$2.00 to US$3.00 versus the previous period.'),
    }));
  });

  it('uses cost per follower instead of ROAS to surface the best audience-growth campaign', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: 'meta-1',
        accountName: 'Creator',
        campaignId: 'cheap-growth',
        campaignName: 'Cheap Growth',
        status: 'ACTIVE',
        spend: 40,
        impressions: 9000,
        clicks: 180,
        ctr: 2,
        cpc: 0.22,
        cpm: 4.44,
        conversions: 20,
        cpa: 2,
        revenue: 40,
        roas: 1,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: 'meta-1',
        accountName: 'Creator',
        campaignId: 'expensive-growth',
        campaignName: 'Expensive Growth',
        status: 'ACTIVE',
        spend: 60,
        impressions: 10000,
        clicks: 160,
        ctr: 1.6,
        cpc: 0.38,
        cpm: 6,
        conversions: 10,
        cpa: 6,
        revenue: 360,
        roas: 6,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD', null, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    })[2]).toEqual(expect.objectContaining({
      title: 'Cheap Growth has the best current audience efficiency.',
    }));
  });

  it('does not push zero-conversion warnings when the funnel is delayed and monetization happens later', () => {
    const currentRows: CampaignRow[] = [{
      platform: 'meta',
      accountId: 'meta-1',
      accountName: 'Infobiz',
      campaignId: 'audience-seed',
      campaignName: 'Audience Seed',
      status: 'ACTIVE',
      spend: 70,
      impressions: 10000,
      clicks: 180,
      ctr: 1.8,
      cpc: 0.39,
      cpm: 7,
      conversions: 0,
      cpa: null,
      revenue: null,
      roas: null,
      deltas: {},
    }];

    const cards = buildInsightCards(currentRows, null, 'USD', null, {
      funnelType: 'leadGenDelayedConversion',
      primaryKpi: 'lead',
    });

    expect(cards[0]).toEqual(expect.objectContaining({
      title: 'This account is optimized for delayed conversion, not immediate purchases.',
    }));
    expect(cards.some((card) => card.id.startsWith('zero-conversions-'))).toBe(false);
  });

  it('keeps break-even wording for direct-response signup accounts when attributed revenue is available', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'signup-leader',
        campaignName: 'Signup Leader',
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
        campaignId: 'signup-weaker',
        campaignName: 'Signup Support',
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

    const summary = buildExecutiveSummary(currentRows, null, 'USD', null, {
      funnelType: 'directResponse',
      primaryKpi: 'signup',
    });

    expect(summary[3]).toEqual(expect.objectContaining({
      label: 'Watch next',
      title: 'Signup Leader still needs profitable return.',
      detail: expect.stringContaining('return is still below break-even'),
    }));
  });

  it('uses neutral watch wording for delayed-conversion accounts without attributable revenue', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'lead-leader',
        campaignName: 'Lead Leader',
        status: 'ACTIVE',
        spend: 60,
        impressions: 2400,
        clicks: 72,
        ctr: 3,
        cpc: 0.83,
        cpm: 25,
        conversions: 4,
        cpa: 15,
        revenue: null,
        roas: 0.8,
        deltas: {},
      },
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'lead-weaker',
        campaignName: 'Lead Support',
        status: 'ACTIVE',
        spend: 55,
        impressions: 2200,
        clicks: 60,
        ctr: 2.73,
        cpc: 0.92,
        cpm: 25,
        conversions: 2,
        cpa: 27.5,
        revenue: null,
        roas: 0.4,
        deltas: {},
      },
    ];

    const summary = buildExecutiveSummary(currentRows, null, 'USD', null, {
      funnelType: 'leadGenDelayedConversion',
      primaryKpi: 'lead',
    });

    expect(summary[1]).toEqual(expect.objectContaining({
      label: 'Biggest risk',
      detail: expect.stringContaining('Results are still indirect relative to business outcomes.'),
    }));
    expect(summary[3]).toEqual(expect.objectContaining({
      label: 'Watch next',
      title: 'Lead Leader needs stronger confirmation before scaling.',
      detail: expect.stringContaining('results are still indirect relative to business outcomes'),
    }));
    expect(JSON.stringify(summary)).not.toContain('break-even');
    expect(JSON.stringify(summary)).not.toContain('profitable return');
  });

  it('keeps Meta engagement-heavy conversion profiles honest and focused on proof', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-lead',
        campaignName: 'Lead Gen Meta',
        status: 'ACTIVE',
        spend: 90,
        impressions: 12000,
        clicks: 140,
        ctr: 1.17,
        cpc: 0.64,
        cpm: 7.5,
        conversions: 3,
        cpa: 30,
        revenue: 108,
        roas: 1.2,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-soft',
        campaignName: 'Awareness Meta',
        status: 'ACTIVE',
        spend: 70,
        impressions: 10000,
        clicks: 100,
        ctr: 1,
        cpc: 0.7,
        cpm: 7,
        conversions: 2,
        cpa: 35,
        revenue: 63,
        roas: 0.9,
        deltas: {},
      },
    ];

    expect(buildExecutiveSummary(currentRows, null, 'USD')).toEqual([
      expect.anything(),
      expect.objectContaining({
        label: 'Biggest risk',
        title: 'Awareness Meta is the clearest downside right now.',
      }),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Lead Gen Meta is converting, but it is not a clear win yet.',
        detail: expect.stringContaining('ROAS 1.2 is positive, but still only modest in absolute terms.'),
      }),
      expect.objectContaining({
        label: 'Watch next',
        title: 'Lead Gen Meta is getting traffic; confirm it keeps turning into conversions.',
      }),
    ]);
  });

  it('adds softer-outcome context to the executive summary when engagement events dominate', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-lead',
        campaignName: 'Lead Gen Meta',
        status: 'ACTIVE',
        spend: 90,
        impressions: 12000,
        clicks: 140,
        ctr: 1.17,
        cpc: 0.64,
        cpm: 7.5,
        conversions: 3,
        cpa: 30,
        revenue: 108,
        roas: 1.2,
        deltas: {},
      },
    ];
    const conversionBreakdown = {
      totalConversions: 3,
      totalConversionValue: null,
      breakdownAvailability: 'available' as const,
      breakdownNotes: [],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      rows: [
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-lead',
          campaignName: 'Lead Gen Meta',
          status: 'ACTIVE',
          conversionKey: 'post_save',
          conversionLabel: 'Post Save',
          sourceLabel: 'Meta Pixel',
          count: 2,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_save' },
        },
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-lead',
          campaignName: 'Lead Gen Meta',
          status: 'ACTIVE',
          conversionKey: 'post_reaction',
          conversionLabel: 'Post Reaction',
          sourceLabel: 'Meta Pixel',
          count: 1,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_reaction' },
        },
      ],
    };

    expect(buildExecutiveSummary(currentRows, null, 'USD', conversionBreakdown)).toEqual([
      expect.objectContaining({
        label: 'Overall verdict',
        detail: expect.stringContaining('Results are driven mainly by diagnostic engagement events.'),
      }),
      expect.anything(),
      expect.objectContaining({
        label: 'Best current performer',
        detail: expect.stringContaining('Primary tracked outcome is Post Save (diagnostic event). This account is generating diagnostic engagement events; confirm whether these correlate with business goals.'),
      }),
      expect.anything(),
    ]);
  });

  it('adds a mismatch watch item when a purchase-configured account is dominated by engagement events', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-lead',
        campaignName: 'Lead Gen Meta',
        status: 'ACTIVE',
        spend: 90,
        impressions: 12000,
        clicks: 140,
        ctr: 1.17,
        cpc: 0.64,
        cpm: 7.5,
        conversions: 15,
        cpa: 6,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
    ];
    const conversionBreakdown = {
      totalConversions: 15,
      totalConversionValue: null,
      breakdownAvailability: 'available' as const,
      breakdownNotes: [],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      rows: [
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-lead',
          campaignName: 'Lead Gen Meta',
          status: 'ACTIVE',
          conversionKey: 'post_save',
          conversionLabel: 'Post Save',
          sourceLabel: 'Meta Pixel',
          count: 9,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_save' },
        },
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-lead',
          campaignName: 'Lead Gen Meta',
          status: 'ACTIVE',
          conversionKey: 'post_reaction',
          conversionLabel: 'Post Reaction',
          sourceLabel: 'Meta Pixel',
          count: 6,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_reaction' },
        },
      ],
    };

    const summary = buildExecutiveSummary(currentRows, null, 'USD', conversionBreakdown, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    });

    expect(summary[3]).toEqual(expect.objectContaining({
      label: 'Watch next',
      title: 'Configured goal may not match the current tracked outcomes.',
      detail: 'This account is configured for direct response with purchase as the primary KPI, but current tracked outcomes are mostly diagnostic events. Confirm that primary KPI and tracked outcomes reflect your real goal.',
    }));
  });

  it('uses observed profile-visit campaign mix for the account summary instead of purchase-first copy', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'profile-visits',
        campaignName: 'Instagram profile visits TOF',
        status: 'ACTIVE',
        objective: 'PROFILE_VISITS',
        optimizationGoal: 'PROFILE_VISITS',
        spend: 120,
        impressions: 18000,
        clicks: 320,
        ctr: 1.78,
        cpc: 0.38,
        cpm: 6.67,
        conversions: 0,
        cpa: null,
        instagramFollows: 0,
        costPerInstagramFollow: null,
        instagramProfileVisits: 180,
        costPerInstagramProfileVisit: 0.67,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
    ];

    const summary = buildExecutiveSummary(currentRows, null, 'USD', null, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    });

    expect(summary[0]).toEqual(expect.objectContaining({
      label: 'Overall verdict',
      title: 'This account is currently behaving like an audience-growth funnel.',
    }));
    expect(summary[0].detail).toContain('Primary visible KPI: profile visits / audience efficiency.');
    expect(summary[0].detail).not.toContain('Primary KPI is purchase');
  });

  it('uses high-confidence TOF campaign naming signals when platform objective fields are missing', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'tof-traffic',
        campaignName: 'TOF traffic instagram',
        status: 'ACTIVE',
        spend: 100,
        impressions: 15000,
        clicks: 300,
        ctr: 2,
        cpc: 0.33,
        cpm: 6.67,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
    ];

    const summary = buildExecutiveSummary(currentRows, null, 'USD', null, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    });

    expect(summary[0]).toEqual(expect.objectContaining({
      title: 'This account is currently behaving like an audience-growth funnel.',
    }));
    expect(summary[0].detail).toContain('Primary visible KPI: clicks / audience efficiency.');
  });

  it('keeps engagement-heavy Meta accounts out of break-even framing when business outcomes are indirect', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-leader',
        campaignName: 'Meta Leader',
        status: 'ACTIVE',
        spend: 90,
        impressions: 12000,
        clicks: 140,
        ctr: 1.17,
        cpc: 0.64,
        cpm: 7.5,
        conversions: 4,
        cpa: 22.5,
        revenue: 81,
        roas: 0.9,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-weaker',
        campaignName: 'Meta Support',
        status: 'ACTIVE',
        spend: 70,
        impressions: 10000,
        clicks: 100,
        ctr: 1,
        cpc: 0.7,
        cpm: 7,
        conversions: 2,
        cpa: 35,
        revenue: 42,
        roas: 0.6,
        deltas: {},
      },
    ];
    const conversionBreakdown = {
      totalConversions: 6,
      totalConversionValue: null,
      breakdownAvailability: 'available' as const,
      breakdownNotes: [],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      rows: [
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-leader',
          campaignName: 'Meta Leader',
          status: 'ACTIVE',
          conversionKey: 'post_save',
          conversionLabel: 'Post Save',
          sourceLabel: 'Meta Pixel',
          count: 4,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_save' },
        },
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-support',
          campaignName: 'Meta Support',
          status: 'ACTIVE',
          conversionKey: 'post_reaction',
          conversionLabel: 'Post Reaction',
          sourceLabel: 'Meta Pixel',
          count: 2,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_reaction' },
        },
      ],
    };

    const summary = buildExecutiveSummary(currentRows, null, 'USD', conversionBreakdown, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    });

    expect(summary[3]).toEqual(expect.objectContaining({
      label: 'Watch next',
      title: 'Meta Leader needs stronger confirmation before scaling.',
      detail: expect.stringContaining('results are still indirect relative to business outcomes'),
    }));
    expect(JSON.stringify(summary)).not.toContain('break-even');
    expect(JSON.stringify(summary)).not.toContain('profitable return');
  });

  it('keeps modest-return wording neutral when engagement outcomes dominate', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-leader',
        campaignName: 'Meta Leader',
        status: 'ACTIVE',
        spend: 90,
        impressions: 12000,
        clicks: 70,
        ctr: 0.58,
        cpc: 1.29,
        cpm: 7.5,
        conversions: 4,
        cpa: 22.5,
        revenue: 108,
        roas: 1.2,
        deltas: {},
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Meta Ads 2',
        campaignId: 'meta-support',
        campaignName: 'Meta Support',
        status: 'ACTIVE',
        spend: 70,
        impressions: 10000,
        clicks: 50,
        ctr: 0.5,
        cpc: 1.4,
        cpm: 7,
        conversions: 2,
        cpa: 35,
        revenue: 63,
        roas: 0.9,
        deltas: {},
      },
    ];
    const conversionBreakdown = {
      totalConversions: 6,
      totalConversionValue: null,
      breakdownAvailability: 'available' as const,
      breakdownNotes: [],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      rows: [
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-leader',
          campaignName: 'Meta Leader',
          status: 'ACTIVE',
          conversionKey: 'post_save',
          conversionLabel: 'Post Save',
          sourceLabel: 'Meta Pixel',
          count: 4,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_save' },
        },
        {
          platform: 'meta' as const,
          accountId: '2',
          accountName: 'Meta Ads 2',
          campaignId: 'meta-support',
          campaignName: 'Meta Support',
          status: 'ACTIVE',
          conversionKey: 'post_reaction',
          conversionLabel: 'Post Reaction',
          sourceLabel: 'Meta Pixel',
          count: 2,
          value: null,
          availability: 'full' as const,
          metadata: { rawActionType: 'post_reaction' },
        },
      ],
    };

    const summary = buildExecutiveSummary(currentRows, null, 'USD', conversionBreakdown, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    });

    expect(summary[2]).toEqual(expect.objectContaining({
      label: 'Best current performer',
      detail: expect.stringContaining('Results are still indirect relative to business outcomes.'),
    }));
    expect(summary[3]).toEqual(expect.objectContaining({
      label: 'Watch next',
      title: 'Meta Leader needs stronger confirmation before scaling.',
      detail: expect.stringContaining('results are still indirect relative to business outcomes'),
    }));
    expect(JSON.stringify(summary)).not.toContain('absolute return is still modest');
    expect(JSON.stringify(summary)).not.toContain('return still needs proving');
  });

  it('uses measured-scale wording in the executive summary when hard and soft outcomes are mixed', () => {
    const currentRows: CampaignRow[] = [
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'search-winner',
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
        platform: 'google',
        accountId: '1',
        accountName: 'Google Ads 1',
        campaignId: 'support-campaign',
        campaignName: 'Support Campaign',
        status: 'ACTIVE',
        spend: 55,
        impressions: 3600,
        clicks: 110,
        ctr: 3.06,
        cpc: 0.5,
        cpm: 15.28,
        conversions: 4,
        cpa: 13.75,
        revenue: 88,
        roas: 1.6,
        deltas: {},
      },
    ];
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
          campaignId: 'search-winner',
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
          campaignId: 'search-winner',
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
          campaignId: 'search-winner',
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

    expect(buildExecutiveSummary(
      currentRows,
      null,
      'USD',
      conversionBreakdown,
      { funnelType: 'directResponse', primaryKpi: 'purchase' },
    )).toEqual([
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        label: 'Best current performer',
        title: 'Search Winner is the best current performer.',
        detail: expect.stringContaining('Read total conversions in context because medium, soft, or diagnostic signals are also part of the mix.'),
      }),
      expect.anything(),
    ]);
  });
});
