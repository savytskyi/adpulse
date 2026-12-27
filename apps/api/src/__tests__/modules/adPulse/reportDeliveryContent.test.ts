const mockGetDailyInsights = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {},
}));

jest.mock('../../../modules/adPulse/insights/service', () => ({
  InsightsService: jest.fn().mockImplementation(() => ({
    getDailyInsights: mockGetDailyInsights,
  })),
}));

jest.mock('../../../modules/adPulse/payments/paymentReportingService', () => ({
  paymentReportingService: {
    getPaymentsReport: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/reportData/customReportTemplate', () => {
  const actual = jest.requireActual('../../../modules/adPulse/reportData/customReportTemplate');

  return {
    ...actual,
    loadCustomReportAudienceRows: jest.fn(),
  };
});

jest.mock('../../../modules/adPulse/reportMessages/audienceChannelDelivery', () => ({
  loadAudienceChannelDeliveryRows: jest.fn(),
}));

import { loadAudienceChannelDeliveryRows } from '../../../modules/adPulse/reportMessages/audienceChannelDelivery';
import { loadCustomReportAudienceRows } from '../../../modules/adPulse/reportData/customReportTemplate';
import { paymentReportingService } from '../../../modules/adPulse/payments/paymentReportingService';
import { buildInsightDeliveryContent } from '../../../modules/adPulse/reportMessages/reportDeliveryContent';

const buildDelivery = (scope: any, input: any) => buildInsightDeliveryContent(scope, input, jest.fn());

describe('buildInsightDeliveryContent', () => {
  const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetDailyInsights.mockResolvedValue({ insights: [], anomalies: [] });
    (paymentReportingService.getPaymentsReport as jest.Mock).mockResolvedValue({
      currency: 'USD',
      insights: [],
      providerBreakdown: [],
      sourceBreakdown: [],
      summary: { grossReceived: 0, netReceived: 0, paymentCount: 0, refundCount: 0, refunds: 0 },
    });
    (loadCustomReportAudienceRows as jest.Mock).mockResolvedValue([
      { follows: 10, name: 'Other workspace', net: 10, provider: 'Instagram', total: 100, unfollows: 0 },
    ]);
    (loadAudienceChannelDeliveryRows as jest.Mock).mockResolvedValue([
      {
        metrics: {
          audienceLoss: 0,
          audienceSize: null,
          engagements: 22,
          followerCount: 30,
          followerDelta: -4,
          impressions: 4991,
          netAudienceChange: 0,
          newAudience: 0,
          postsPublished: 176,
          profileViews: null,
          reach: 0,
          repliesReceived: 2,
          repliesSent: 132,
        },
        provider: 'x',
        providerLabel: 'X',
        sourceId: 'northwind-trade',
        sourceName: 'Northwind Trade',
      },
    ]);
  });

  it('does not load account-global audience rows for workspace-scoped custom report delivery', async () => {

    const result = await buildDelivery(scope, {
      currency: 'USD',
      customReportTemplate: 'Audience rows: {audience.length}',
      periodLabel: 'Apr 1',
      range: { start: '2026-04-01', end: '2026-04-01' },
      reportContentMode: 'custom',
      reportRows: [],
      reportSummary: {
        clicks: 0,
        conversions: null,
        conversionRate: null,
        costPerInstagramFollow: null,
        cpa: null,
        cpc: 0,
        ctr: 0,
        impressions: 0,
        instagramFollows: null,
        newAudience: 0,
        revenue: null,
        roas: null,
        spend: 0,
      },
      warnings: [],
    });

    expect(loadCustomReportAudienceRows).not.toHaveBeenCalled();
    expect(loadAudienceChannelDeliveryRows).not.toHaveBeenCalled();
    expect(result.message).toBe('Audience rows: 0');
  });

  it.each([
    ['every ad account', 60, 'complete', 'net 80 ratio 8'],
    ['part of the ad accounts', null, 'complete', 'net 80 ratio n/a'],
    ['all ad accounts with incomplete cash', 60, 'partial', 'net 80 ratio n/a'],
  ])('reports the cash-to-spend ratio when the report covers %s', async (_label, unassigned, completeness, expected) => {
    (paymentReportingService.getPaymentsReport as jest.Mock).mockResolvedValue({
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      currency: 'USD',
      provenance: { completeness, paymentProviders: [] },
      insights: [],
      providerBreakdown: [],
      sourceBreakdown: [],
      summary: { grossReceived: 100, netReceived: 80, paymentCount: 1, refundCount: 1, refunds: 20 },
    });

    const result = await buildDelivery(scope, {
      attribution: {
        status: 'available', dateBasis: 'conversion_day', attributionModel: 'last_click',
        assigned: 60, unassigned, total: unassigned === null ? null : 120, unassignedByReason: null,
      },
      currency: 'USD',
      customReportTemplate: 'net {cash.netRaw} ratio {cash.toSpendRaw}',
      periodLabel: 'Apr 1',
      range: { start: '2026-04-01', end: '2026-04-01' },
      reportContentMode: 'custom',
      reportRows: [],
      reportSummary: {
        clicks: 0, conversions: null, conversionRate: null, costPerInstagramFollow: null, cpa: null, cpc: 0, ctr: 0,
        impressions: 0, instagramFollows: null, newAudience: 0, revenue: 60, roas: 6, spend: 10,
      },
      warnings: [],
    });

    expect(result.message).toBe(expected);
  });

  it('loads audience channel rows for standard operator brief delivery', async () => {
    const range = { start: '2026-06-12', end: '2026-06-25' };
    const comparisonRange = { start: '2026-05-29', end: '2026-06-11' };

    const result = await buildDelivery(scope, {
      currency: 'EUR',
      periodLabel: '12 Jun 2026 to 25 Jun 2026',
      range,
      comparisonRange,
      reportRows: [],
      warnings: [],
    });

    expect(loadAudienceChannelDeliveryRows).toHaveBeenCalledWith(scope, range, comparisonRange);
    expect(result.message).toContain('Audience channels');
    expect(result.message).toContain('X: Northwind Trade');
    expect(result.message).not.toContain('No audience follower rows are available for this range yet.');
  });
});
