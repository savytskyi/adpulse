import { describe, expect, it } from 'vitest';
import { buildCampaignRanking, buildExecutiveSummary, getCampaignSelectionId, summarizeCampaignRows } from './reportsDashboard';
import type { CampaignRow, ConversionBreakdownSummary } from './types';

const campaign: CampaignRow = {
  platform: 'meta',
  accountId: 'account:1',
  accountName: 'First account',
  campaignId: 'campaign:1',
  campaignName: 'Acquisition',
  status: 'ACTIVE',
  spend: 120,
  impressions: 3000,
  clicks: 60,
  ctr: 2,
  cpc: 2,
  cpm: 40,
  conversions: 5,
  cpa: 24,
  revenue: 240,
  roas: 2,
  deltas: {},
};

describe('executive summary report contract', () => {
  it('distinguishes no comparison, a historical zero-spend baseline, and an empty selection', () => {
    const inactive = { ...campaign, spend: 0, conversions: 0, revenue: 0, roas: null };
    expect(buildExecutiveSummary([campaign], null, 'USD')).toMatchSnapshot('no comparison');
    expect(buildExecutiveSummary([campaign], [inactive], 'USD')).toMatchSnapshot('historical baseline');
    expect(buildExecutiveSummary([], [campaign])).toMatchSnapshot('empty selection');
  });

  it('keeps unavailable campaign attribution distinct from a measured zero', () => {
    const missing = { ...campaign, conversions: null, cpa: null, revenue: null, roas: null };
    const zero = { ...missing, conversions: 0, revenue: 0, roas: 0 };
    expect(buildExecutiveSummary([missing], [campaign])).toMatchSnapshot('unavailable');
    expect(buildExecutiveSummary([zero], [campaign])).toMatchSnapshot('measured zero');
  });

  it('interprets saved breakdown rows only for visible platform, account and campaign identities', () => {
    const hidden = { ...campaign, accountId: 'account:2', accountName: 'Second account' };
    const breakdown: ConversionBreakdownSummary = {
      totalConversions: 30,
      totalConversionValue: null,
      breakdownAvailability: 'available',
      breakdownNotes: [],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      rows: [
        {
          platform: campaign.platform,
          accountId: campaign.accountId,
          accountName: campaign.accountName,
          campaignId: campaign.campaignId,
          campaignName: campaign.campaignName,
          status: campaign.status,
          availability: 'full',
          value: null,
          conversionKey: 'opaque_legacy_event',
          conversionLabel: 'Imported event',
          sourceLabel: 'Offline',
          conversionQualityTier: 'purchase',
          conversionStrength: 'hard',
          count: 5,
        },
        {
          platform: hidden.platform,
          accountId: hidden.accountId,
          accountName: hidden.accountName,
          campaignId: hidden.campaignId,
          campaignName: hidden.campaignName,
          status: hidden.status,
          availability: 'full',
          value: null,
          conversionKey: 'post_save',
          conversionLabel: 'Post save',
          sourceLabel: 'Meta',
          count: 25,
        },
      ],
    };

    expect(buildExecutiveSummary([campaign, hidden], null, 'EUR', breakdown)).toMatchSnapshot('all accounts');
    expect(buildExecutiveSummary([campaign], null, 'EUR', breakdown, undefined,
      new Map([[getCampaignSelectionId(campaign), 2]]), 30)).toMatchSnapshot('filtered historical report');
  });

  it('ranks measured revenue independently from the completeness of aggregate attribution', () => {
    const missing = { ...campaign, accountId: 'account:2', campaignId: 'missing', revenue: null, roas: null };
    expect(buildCampaignRanking([missing, campaign], 'revenue').map(({ id, value }) => ({ id, value })))
      .toEqual([{ id: getCampaignSelectionId(campaign), value: 240 }]);
    expect(summarizeCampaignRows([missing, campaign])).toMatchSnapshot('partial financial attribution');
  });
});
