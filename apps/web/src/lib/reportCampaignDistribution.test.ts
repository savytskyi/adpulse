import { describe, expect, it } from 'vitest';
import { reportCampaignRows as rows } from '../test/reportCampaignRows';
import { buildCampaignSelectionKey } from './reportCampaignIdentity';
import { buildReportDistributionResponseFromTrend } from './reportDerivedAnalytics';
import { summarizeCampaignRows } from './reportsDashboard';
import { buildDistributionCampaignLabelMap, buildCampaignRanking, buildPlatformDistribution } from './reportCampaignDistribution';

describe('campaign identity and distribution ranking', () => {
  it('round-trips campaign selection ids when provider ids contain colons', () => {
    const selectionId = buildCampaignSelectionKey('linkedin', 'urn:li:sponsoredAccount:123', 'urn:li:sponsoredCampaign:456');

    expect(selectionId).toBe('linkedin:urn%3Ali%3AsponsoredAccount%3A123:urn%3Ali%3AsponsoredCampaign%3A456');
  });

  it('adds account context to distribution labels when campaign names collide', () => {
    expect(buildDistributionCampaignLabelMap([
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Growth Account',
        campaignId: 'campaign-1',
        campaignName: 'Retargeting',
        value: 120,
      },
      {
        platform: 'meta',
        accountId: '2',
        accountName: 'Brand Account',
        campaignId: 'campaign-2',
        campaignName: 'Retargeting',
        value: 90,
      },
    ])).toEqual(new Map([
      ['google:1:campaign-1', 'Retargeting (Growth Account)'],
      ['meta:2:campaign-2', 'Retargeting (Brand Account)'],
    ]));
  });

  it('retains sub-cent chart inputs and ranks them before formatting', () => {
    const input = [
      { ...rows[0], spend: 0.003, revenue: 0.002, conversions: 0.125 },
      { ...rows[1], spend: 0.009, revenue: 0.004, conversions: 0.128 },
      { ...rows[1], campaignId: 'extra', spend: 0.003, revenue: null, conversions: null },
    ];
    const date = '2026-03-28';
    const distribution = buildReportDistributionResponseFromTrend({
      startDate: date, endDate: date, currency: 'KWD', comparison: null,
      points: [{ date, rows: input, summary: summarizeCampaignRows(input) }],
    });

    expect(buildPlatformDistribution(input).map(({ value }) => value)).toEqual([0.012, 0.003]);
    expect(distribution.spendByPlatform.map(({ value }) => value)).toEqual([0.012, 0.003]);
    expect(buildCampaignRanking(input, 'revenue').map(({ value }) => value)).toEqual([0.004, 0.002]);
    expect(distribution.revenueByCampaign.map(({ value }) => value)).toEqual([0.004, 0.002]);
    expect(distribution.conversionsByCampaign.map(({ value }) => value)).toEqual([0.128, 0.125]);
  });

  it('uses platform context for duplicate campaign rankings when account names are unavailable', () => {
    expect(buildCampaignRanking([
      {
        ...rows[0],
        accountId: 'google-account',
        accountName: '',
        campaignId: 'campaign-1',
        campaignName: 'Retargeting',
        spend: 80,
      },
      {
        ...rows[1],
        accountId: 'brand-account',
        accountName: 'Brand Account',
        campaignId: 'campaign-2',
        campaignName: 'Retargeting',
        spend: 60,
      },
    ], 'spend')).toEqual([
      expect.objectContaining({
        id: 'google:google-account:campaign-1',
        label: 'Retargeting (Google)',
        value: 80,
      }),
      expect.objectContaining({
        id: 'meta:brand-account:campaign-2',
        label: 'Retargeting (Brand Account)',
        value: 60,
      }),
    ]);
  });
});
