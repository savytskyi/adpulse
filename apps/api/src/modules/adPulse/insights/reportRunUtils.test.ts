import { mergeStoredReportRows, type StoredReportRunLike } from './reportRunUtils';

describe('mergeStoredReportRows', () => {
  it('keeps campaign metadata when metric rows cover the campaign', () => {
    const reportRun = {
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T00:00:00.000Z'),
      createdAt: new Date('2026-04-10T01:00:00.000Z'),
      campaignRows: [{
        platform: 'META',
        accountId: 'account-1',
        accountName: 'Meta Account',
        campaignId: 'campaign-1',
        campaignName: 'Profile visits',
        status: 'ACTIVE',
        objective: 'PROFILE_VISITS',
        optimizationGoal: 'LANDING_PAGE_VIEWS',
        bidStrategy: 'LOWEST_COST',
        dailyBudgetMinor: 5000,
        lifetimeBudgetMinor: null,
        startDate: new Date('2026-04-01T00:00:00.000Z'),
        endDate: null,
        spend: 50,
        impressions: 5000,
        clicks: 100,
        conversions: 0,
        instagramFollows: 0,
        instagramProfileVisits: 25,
        revenue: 0,
      }],
      metricRows: [{
        platform: 'META',
        accountId: 'account-1',
        accountName: 'Meta Account',
        entityLevel: 'SUBCAMPAIGN',
        entityId: 'adset-1',
        entityName: 'Warm audience',
        entityType: 'meta_ad_set',
        adSetId: 'adset-1',
        adSetName: 'Warm audience',
        campaignId: 'campaign-1',
        campaignName: 'Profile visits',
        status: 'STALE_STATUS',
        spend: 50,
        impressions: 5000,
        clicks: 100,
        conversions: 0,
        instagramFollows: 0,
        instagramProfileVisits: 25,
        revenue: 0,
      }],
    } satisfies StoredReportRunLike;

    expect(mergeStoredReportRows(reportRun)[0]).toEqual(expect.objectContaining({
      status: 'ACTIVE',
      objective: 'PROFILE_VISITS',
      optimizationGoal: 'LANDING_PAGE_VIEWS',
      bidStrategy: 'LOWEST_COST',
      dailyBudgetMinor: 5000,
      startDate: new Date('2026-04-01T00:00:00.000Z'),
    }));
  });
});
