import {
  aggregateCampaignRows,
  aggregatePerformanceMetricRows,
  buildFxRateLookups,
  convertDatedCampaignRows,
  convertDatedCampaignRowsSafely,
  convertDatedPerformanceMetricRowsSafely,
  mergeComparisonRows,
} from '../../../modules/adPulse/adMetrics/reportRowCurrency';

describe('reportRowCurrency', () => {
  it('builds fx lookup requests from dated rows', () => {
    expect(buildFxRateLookups([
      { date: '2026-04-10', sourceCurrency: 'USD' },
      { date: '2026-04-11', sourceCurrency: 'EUR' },
    ], 'GBP')).toEqual([
      { date: '2026-04-10', baseCurrency: 'USD', quoteCurrency: 'GBP' },
      { date: '2026-04-11', baseCurrency: 'EUR', quoteCurrency: 'GBP' },
    ]);
  });

  it('converts dated campaign rows and recomputes money metrics', () => {
    const result = convertDatedCampaignRows([
      {
        date: '2026-04-10',
        sourceCurrency: 'USD',
        row: {
          platform: 'meta',
          accountId: 'account-1',
          accountName: 'Growth',
          campaignId: 'campaign-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 10,
          impressions: 100,
          clicks: 5,
          ctr: 5,
          cpc: 2,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
          deltas: {},
        },
      },
    ], new Map([['2026-04-10:USD:EUR', 0.9]]), 'EUR');

    expect(result).toEqual([
      expect.objectContaining({ spend: 9, revenue: 18, cpc: 1.8, cpa: 4.5, roas: 2 }),
    ]);
  });

  it('skips campaign rows with missing FX rates and returns warnings metadata', () => {
    const result = convertDatedCampaignRowsSafely([
      {
        date: '2026-04-10',
        sourceCurrency: 'USD',
        row: {
          platform: 'meta',
          accountId: 'account-1',
          accountName: 'Growth',
          campaignId: 'campaign-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 10,
          impressions: 100,
          clicks: 5,
          ctr: 5,
          cpc: 2,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
          deltas: {},
        },
      },
    ], new Map(), 'EUR');

    expect(result.rows).toEqual([]);
    expect(result.missingFxRates).toEqual([
      { date: '2026-04-10', sourceCurrency: 'USD', targetCurrency: 'EUR' },
    ]);
  });

  it('aggregates campaign rows and recalculates summary metrics', () => {
    const result = aggregateCampaignRows([
      {
        platform: 'google',
        accountId: 'account-1',
        accountName: 'Search',
        campaignId: 'campaign-1',
        campaignName: 'Brand',
        status: 'ACTIVE',
        spend: 10,
        impressions: 100,
        clicks: 5,
        ctr: 5,
        cpc: 2,
        cpm: 100,
        conversions: 2,
        cpa: 5,
        instagramProfileVisits: 4,
        costPerInstagramProfileVisit: 2.5,
        revenue: 20,
        roas: 2,
        deltas: {},
      },
      {
        platform: 'google',
        accountId: 'account-1',
        accountName: 'Search',
        campaignId: 'campaign-1',
        campaignName: 'Brand',
        status: 'PAUSED',
        spend: 8,
        impressions: 50,
        clicks: 4,
        ctr: 8,
        cpc: 2,
        cpm: 160,
        conversions: 1,
        cpa: 8,
        instagramProfileVisits: 2,
        costPerInstagramProfileVisit: 4,
        revenue: 10,
        roas: 1.25,
        deltas: {},
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({
        spend: 18,
        impressions: 150,
        clicks: 9,
        cpc: 2,
        conversions: 3,
        instagramProfileVisits: 6,
        costPerInstagramProfileVisit: 3,
        revenue: 30,
        status: 'PAUSED',
      }),
    ]);
  });

  it('aggregates performance rows and preserves lower-level identity', () => {
    const result = aggregatePerformanceMetricRows([
      {
        platform: 'google',
        accountId: 'account-1',
        accountName: 'Search',
        entityLevel: 'subcampaign',
        entityId: 'ad-group-1',
        entityName: 'Brand exact',
        entityType: 'google_ad_group',
        campaignId: 'campaign-1',
        campaignName: 'Brand',
        status: 'ACTIVE',
        spend: 10,
        impressions: 100,
        clicks: 5,
        ctr: 5,
        cpc: 2,
        cpm: 100,
        conversions: 2,
        cpa: 5,
        revenue: 20,
        roas: 2,
      },
      {
        platform: 'google',
        accountId: 'account-1',
        accountName: 'Search',
        entityLevel: 'subcampaign',
        entityId: 'ad-group-1',
        entityName: 'Brand exact',
        entityType: 'google_ad_group',
        campaignId: 'campaign-1',
        campaignName: 'Brand',
        status: 'PAUSED',
        spend: 8,
        impressions: 50,
        clicks: 4,
        ctr: 8,
        cpc: 2,
        cpm: 160,
        conversions: 1,
        cpa: 8,
        revenue: 10,
        roas: 1.25,
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({ entityId: 'ad-group-1', spend: 18, revenue: 30, conversions: 3, status: 'PAUSED' }),
    ]);
  });

  it('skips performance rows with missing FX rates and returns warnings metadata', () => {
    const result = convertDatedPerformanceMetricRowsSafely([
      {
        date: '2026-04-10',
        sourceCurrency: 'USD',
        row: {
          platform: 'google',
          accountId: 'account-1',
          accountName: 'Search',
          entityLevel: 'subcampaign',
          entityId: 'ad-group-1',
          entityName: 'Brand exact',
          entityType: 'google_ad_group',
          campaignId: 'campaign-1',
          campaignName: 'Brand',
          status: 'ACTIVE',
          spend: 10,
          impressions: 100,
          clicks: 5,
          ctr: 5,
          cpc: 2,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
        },
      },
    ], new Map(), 'EUR');

    expect(result.rows).toEqual([]);
    expect(result.missingFxRates).toEqual([
      { date: '2026-04-10', sourceCurrency: 'USD', targetCurrency: 'EUR' },
    ]);
  });

  it('compares exact ratios, so equal rounded values still show the real change', () => {
    const base = {
      platform: 'meta' as const, accountId: 'account-1', accountName: 'Growth', campaignId: 'campaign-1', campaignName: 'Retargeting',
      status: 'ACTIVE', ctr: 0, cpc: 0, cpm: 0, cpa: null, instagramFollows: null, costPerInstagramFollow: null, roas: null, deltas: {},
    };
    const [current] = aggregateCampaignRows([{ ...base, spend: 128_495.04, clicks: 545_849, impressions: 20_000_000, conversions: 9_000, revenue: 200_000 }]);
    const [previous] = aggregateCampaignRows([{ ...base, spend: 119_826.23, clicks: 512_620, impressions: 19_000_000, conversions: 8_500, revenue: 187_000 }]);

    // Rounded first, CPC would be 0.24 against 0.23, a rise of 4.35%.
    expect(mergeComparisonRows([current], [previous])[0]?.deltas).toEqual(expect.objectContaining({
      cpc: 0.71, ctr: 1.16, cpm: 1.87, cpa: 1.28, roas: -0.26,
    }));
  });

  it('recomputes deltas from converted comparison rows', () => {
    const result = mergeComparisonRows([
      {
        platform: 'meta',
        accountId: 'account-1',
        accountName: 'Growth',
        campaignId: 'campaign-1',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        spend: 12,
        impressions: 120,
        clicks: 6,
        ctr: 5,
        cpc: 2,
        cpm: 100,
        conversions: 2,
        cpa: 6,
        instagramProfileVisits: 6,
        costPerInstagramProfileVisit: 2,
        revenue: 24,
        roas: 2,
        deltas: {},
      },
    ], [
      {
        platform: 'meta',
        accountId: 'account-1',
        accountName: 'Growth',
        campaignId: 'campaign-1',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        spend: 10,
        impressions: 100,
        clicks: 5,
        ctr: 5,
        cpc: 2,
        cpm: 100,
        conversions: 1,
        cpa: 10,
        instagramProfileVisits: 3,
        costPerInstagramProfileVisit: 3.33,
        revenue: 20,
        roas: 2,
        deltas: {},
      },
    ]);

    expect(result[0]?.deltas).toEqual(expect.objectContaining({
      spend: 20,
      conversions: 100,
      cpa: -40,
      instagramProfileVisits: 100,
      costPerInstagramProfileVisit: -39.94,
    }));
  });
});
