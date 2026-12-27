import {
  mapPerformanceMetricRowToStorage,
  storedMetricRowsToPerformanceRows,
} from '../../../modules/adPulse/adMetrics/metricRows';

describe('metricRows', () => {
  it('stores and restores Instagram profile visit metrics as first-class fields', () => {
    const stored = mapPerformanceMetricRowToStorage({
      platform: 'meta',
      accountId: 'act_111',
      accountName: 'Meta Main',
      entityLevel: 'subcampaign',
      entityId: 'adset-1',
      entityName: 'Warm Audience',
      entityType: 'meta_ad_set',
      adSetId: 'adset-1',
      adSetName: 'Warm Audience',
      campaignId: 'camp-1',
      campaignName: 'Creator Growth',
      status: 'ACTIVE',
      startDate: '2026-05-01',
      endDate: '2026-05-31',
      spend: 36,
      impressions: 3600,
      clicks: 120,
      ctr: 3.33,
      cpc: 0.3,
      cpm: 10,
      conversions: 2,
      cpa: 18,
      instagramFollows: null,
      costPerInstagramFollow: null,
      instagramProfileVisits: 9,
      costPerInstagramProfileVisit: 4,
      revenue: null,
      roas: null,
    });

    expect(stored).toEqual(expect.objectContaining({
      instagramProfileVisits: 9,
      costPerInstagramProfileVisit: 4,
      startDate: new Date('2026-05-01T00:00:00.000Z'),
      endDate: new Date('2026-05-31T23:59:59.999Z'),
    }));

    expect(storedMetricRowsToPerformanceRows([{
      ...stored,
      platform: 'META',
      entityLevel: 'SUBCAMPAIGN',
    }])).toEqual([
      expect.objectContaining({
        instagramProfileVisits: 9,
        costPerInstagramProfileVisit: 4,
        startDate: '2026-05-01',
        endDate: '2026-05-31',
      }),
    ]);
  });
});
