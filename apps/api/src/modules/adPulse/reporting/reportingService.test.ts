const getDailyInsightsMock = jest.fn();
const getPaymentsReportMock = jest.fn();

jest.mock('../insights/service', () => ({
  InsightsService: jest.fn().mockImplementation(() => ({
    getDailyInsights: getDailyInsightsMock,
  })),
}));

jest.mock('../payments/paymentReportingService', () => ({
  paymentReportingService: {
    getPaymentsReport: getPaymentsReportMock,
  },
}));

import {
  identifyIssues,
  resolveReportRanges,
  summarizeRows,
} from './reportingService';
import { buildInsightDeliveryContent } from '../reportMessages/reportDeliveryContent';
import { CampaignReportRow } from '../types';

function buildCampaignRow(overrides: Partial<CampaignReportRow>): CampaignReportRow {
  return {
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Growth',
    campaignId: 'campaign-1',
    campaignName: 'Retargeting',
    status: 'ACTIVE',
    spend: 0,
    impressions: 0,
    clicks: 0,
    ctr: 0,
    cpc: 0,
    cpm: 0,
    conversions: 0,
    cpa: null,
    instagramFollows: null,
    costPerInstagramFollow: null,
    instagramProfileVisits: null,
    costPerInstagramProfileVisit: null,
    revenue: null,
    roas: null,
    deltas: {},
    ...overrides,
  };
}

describe('reportingService helper compatibility exports', () => {
  it('resolves selected report ranges with previous period comparison', () => {
    expect(resolveReportRanges(
      'Europe/Dublin',
      'LAST_7_DAYS',
      'PREVIOUS_PERIOD',
      new Date('2026-04-20T12:00:00.000Z'),
      { start: '2026-04-10', end: '2026-04-12' },
    )).toEqual({
      currentRange: { start: '2026-04-10', end: '2026-04-12' },
      comparisonRange: { start: '2026-04-07', end: '2026-04-09' },
      periodLabel: '10 Apr 2026 to 12 Apr 2026',
    });
  });

  it('summarizes rows and identifies issue labels through reportingService', () => {
    const rows = [
      buildCampaignRow({ campaignId: 'best', campaignName: 'Best', spend: 10, impressions: 100, clicks: 10, conversions: 2, cpa: 5, revenue: 50, roas: 5 }),
      buildCampaignRow({ campaignId: 'zero', campaignName: 'Zero', spend: 30, impressions: 300, clicks: 15, conversions: 0, cpa: null, revenue: 0, roas: 0 }),
    ];

    expect(summarizeRows(rows)).toMatchObject({
      spend: 40,
      impressions: 400,
      clicks: 25,
      conversions: 2,
      revenue: 50,
    });
    expect(identifyIssues(rows, 'eur').map((issue) => issue.type)).toEqual([
      'bestRoas',
      'worstRoas',
      'highSpendZeroConversions',
    ]);
  });
});

describe('buildInsightDeliveryContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getPaymentsReportMock.mockResolvedValue({
      currency: 'EUR',
      summary: {
        grossReceived: 0,
        refunds: 0,
        netReceived: 0,
        paymentCount: 0,
        uniquePayerCount: 0,
        refundCount: 0,
      },
      insights: [],
      comparison: null,
    });
    getDailyInsightsMock.mockResolvedValue({
      range: { start: '2026-04-10', end: '2026-04-10' },
      summary: 'Pause the campaign.',
      brief: 'Pause the campaign.',
      insights: [{
        id: 'insight-1',
        type: 'wasted_spend',
        severity: 'critical',
        score: 90,
        confidence: 0.88,
        platform: 'meta',
        entityLevel: 'campaign',
        entityLabel: 'campaign',
        entityId: 'campaign-1',
        entityName: 'Retargeting',
        accountId: 'account-1',
        accountName: 'Growth',
        whatHappened: 'Spend landed without conversions.',
        why: 'Traffic did not convert.',
        action: 'Pause this campaign.',
      }],
      groupedBySeverity: {
        critical: [],
        high: [],
        medium: [],
        low: [],
      },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 1,
        evaluatedEntities: 1,
        availableDataDays: 1,
        latestDataDate: '2026-04-10',
        usedMockData: false,
      },
    });
  });

  it('forces a fresh non-persisted insight read for delivery content', async () => {
    await buildInsightDeliveryContent({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      range: { start: '2026-04-10', end: '2026-04-10' },
      periodLabel: 'Yesterday',
      accountScopeKeys: ['meta:act_123'],
      platforms: ['meta'],
    }, jest.fn());

    expect(getDailyInsightsMock).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      accountScopeKeys: ['meta:act_123'],
      platforms: ['meta'],
      forceFresh: true,
      persistSnapshot: false,
    });
    expect(getPaymentsReportMock).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });
  });
});
