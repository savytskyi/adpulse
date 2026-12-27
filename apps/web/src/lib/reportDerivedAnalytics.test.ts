import { describe, expect, it } from 'vitest';
import { buildReportSummaryResponseFromTrend } from './reportDerivedAnalytics';

describe('buildReportSummaryResponseFromTrend', () => {
  it('preserves trend point summary revenue when campaign rows have no attributed revenue', () => {
    const response = buildReportSummaryResponseFromTrend({
      startDate: '2026-04-23',
      endDate: '2026-04-27',
      currency: 'EUR',
      points: [{
        date: '2026-04-27',
        rows: [{
          platform: 'meta',
          accountId: 'account-1',
          accountName: 'Meta',
          campaignId: 'campaign-1',
          campaignName: 'Prospecting',
          status: 'ACTIVE',
          spend: 174.49,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1.74,
          cpm: 174.49,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: 0,
          deltas: {},
        }],
        summary: { spend: 174.49, revenue: 193.3, roas: 1.11, conversions: 0, impressions: 1000, clicks: 100, ctr: 10, cpc: 1.74, cpa: null },
      }],
      comparison: null,
    });

    expect(response.summary).toEqual(expect.objectContaining({
      revenue: 193.3,
      roas: expect.closeTo(193.3 / 174.49),
      spend: 174.49,
    }));
  });
});
