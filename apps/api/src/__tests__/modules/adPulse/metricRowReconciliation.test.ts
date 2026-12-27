import { reconcileWithSavedCampaigns } from '../../../modules/adPulse/adMetrics/metricRowReconciliation';
import type { PerformanceMetricRow } from '../../../modules/adPulse/types';

function row(overrides: Partial<PerformanceMetricRow>): PerformanceMetricRow {
  return {
    platform: 'meta', accountId: '111', accountName: 'Account', entityLevel: 'campaign', entityId: 'c-1', entityName: 'Campaign',
    entityType: 'campaign_degraded', adSetId: null, adSetName: null, campaignId: 'c-1', campaignName: 'Campaign', status: 'ACTIVE',
    spend: 100, impressions: 1000, clicks: 20, ctr: 2, cpc: 5, cpm: 100, conversions: 4, cpa: 25,
    instagramFollows: null, costPerInstagramFollow: null, instagramProfileVisits: null, costPerInstagramProfileVisit: null,
    revenue: 300, roas: 3, ...overrides,
  };
}

const ad = (entityId: string, overrides: Partial<PerformanceMetricRow> = {}) => row({
  entityLevel: 'subcampaign', entityType: 'meta_ad', entityId, spend: 50, impressions: 500, clicks: 10, conversions: 2, revenue: 150, ...overrides,
});

const saved = row({});

describe('reconcileWithSavedCampaigns', () => {
  it('keeps ad detail that adds up to the saved campaign', () => {
    const detail = [ad('a'), ad('b', { spend: 50.004 })];
    expect(reconcileWithSavedCampaigns([saved], detail)).toEqual(detail);
  });

  it.each([
    ['restated spend', { spend: 61 }],
    ['other clicks', { clicks: 11 }],
    ['other conversions', { conversions: 3 }],
    ['other revenue', { revenue: 90 }],
    ['revenue that is no longer known', { revenue: null }],
  ])('keeps the saved figures when the refetch reports %s', (_name, change) => {
    expect(reconcileWithSavedCampaigns([saved], [ad('a'), ad('b', change)])).toEqual([saved]);
  });

  it('does not fill in figures that the saved report did not know', () => {
    const unknown = row({ revenue: null, roas: null });
    expect(reconcileWithSavedCampaigns([unknown], [ad('a'), ad('b')]).map((item) => [item.entityId, item.revenue, item.roas]))
      .toEqual([['a', null, null], ['b', null, null]]);
  });

  it('keeps the saved row when the provider answers only per campaign, and drops campaigns it did not list', () => {
    const answer = [row({ entityType: 'campaign' }), ad('z', { campaignId: 'c-new' })];
    expect(reconcileWithSavedCampaigns([saved], answer)).toEqual([saved]);
  });
});
