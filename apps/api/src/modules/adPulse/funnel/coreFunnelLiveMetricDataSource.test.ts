import { buildMetricAggregateRowsFromReportTrendPoint, LiveReportMetricReader } from './coreFunnelLiveMetricDataSource';
import type { ReportTrendPoint } from '../types';

const scope = { userId: 'user-1', workspaceId: 'workspace-1' };
const range = { start: '2026-05-01', end: '2026-05-14' };

function createTrendPoint(overrides: Partial<ReportTrendPoint> = {}): ReportTrendPoint {
  return {
    date: '2026-05-13',
    rows: [],
    summary: {
      spend: 0,
      impressions: 0,
      clicks: 0,
      ctr: 0,
      cpc: 0,
      cpm: 0,
      conversions: 0,
      conversionRate: 0,
      cpa: null,
      instagramFollows: 0,
      costPerInstagramFollow: null,
      instagramProfileVisits: 0,
      costPerInstagramProfileVisit: null,
      revenue: 0,
      roas: null,
    },
    ...overrides,
  };
}

describe('buildMetricAggregateRowsFromReportTrendPoint', () => {
  it('aggregates live report trend campaign rows by platform for core funnel metrics', () => {
    const point = createTrendPoint({
      rows: [
        {
          platform: 'meta',
          accountId: 'act_1',
          accountName: 'Meta account',
          campaignId: 'campaign-1',
          campaignName: 'Campaign 1',
          status: 'ACTIVE',
          spend: 118.91,
          impressions: 36_471,
          clicks: 746,
          ctr: 2.05,
          cpc: 0.16,
          cpm: 3.26,
          conversions: 0,
          cpa: null,
          instagramFollows: 810,
          costPerInstagramFollow: 0.23,
          instagramProfileVisits: 507,
          costPerInstagramProfileVisit: 0.15,
          revenue: 0,
          roas: null,
          deltas: {},
        },
        {
          platform: 'meta',
          accountId: 'act_1',
          accountName: 'Meta account',
          campaignId: 'campaign-2',
          campaignName: 'Campaign 2',
          status: 'PAUSED',
          spend: 104.85,
          impressions: 23_741,
          clicks: 533,
          ctr: 2.25,
          cpc: 0.2,
          cpm: 4.42,
          conversions: 0,
          cpa: null,
          instagramFollows: 593,
          costPerInstagramFollow: 0.26,
          instagramProfileVisits: 403,
          costPerInstagramProfileVisit: 0.18,
          revenue: 0,
          roas: null,
          deltas: {},
        },
      ],
    });

    expect(buildMetricAggregateRowsFromReportTrendPoint(point)).toEqual([
      {
        date: '2026-05-13',
        source: 'meta',
        spend: 223.76,
        linkClicks: 1279,
        intentSignals: 0,
        instagramProfileVisits: 910,
      },
    ]);
  });

  it('falls back to the trend summary when no campaign rows are available', () => {
    const point = createTrendPoint({
      summary: {
        spend: 40.58,
        impressions: 10_000,
        clicks: 420,
        ctr: 4.2,
        cpc: 0.1,
        cpm: 4.06,
        conversions: 3,
        conversionRate: 0.71,
        cpa: 13.53,
        instagramFollows: 100,
        costPerInstagramFollow: 0.41,
        instagramProfileVisits: 525,
        costPerInstagramProfileVisit: 0.08,
        revenue: 0,
        roas: null,
      },
    });

    expect(buildMetricAggregateRowsFromReportTrendPoint(point)).toEqual([
      {
        date: '2026-05-13',
        source: 'ads',
        spend: 40.58,
        linkClicks: 420,
        intentSignals: 3,
        instagramProfileVisits: 525,
      },
    ]);
  });
});

describe('LiveReportMetricReader', () => {
  it('loads live trend metrics with the selected date range and report filters', async () => {
    const getReportTrend = jest.fn().mockResolvedValue({
      startDate: '2026-05-01',
      endDate: '2026-05-14',
      currency: 'EUR',
      comparison: null,
      points: [createTrendPoint({
        date: '2026-05-01',
        summary: {
          spend: 40.58,
          impressions: 10_000,
          clicks: 420,
          ctr: 4.2,
          cpc: 0.1,
          cpm: 4.06,
          conversions: 3,
          conversionRate: 0.71,
          cpa: 13.53,
          instagramFollows: 100,
          costPerInstagramFollow: 0.41,
          instagramProfileVisits: 525,
          costPerInstagramProfileVisit: 0.08,
          revenue: 0,
          roas: null,
        },
      })],
    });
    const service = new LiveReportMetricReader({ getReportTrend });

    const result = await service.loadMetricAggregates(scope, { start: '2026-05-01', end: '2026-05-14' }, {
      accountIds: ['act_1', 'act_2'],
      platform: 'meta',
    }, {
      allowReadMaintenance: false,
      createConfigIfMissing: false,
    });

    expect(getReportTrend).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-05-01',
      endDate: '2026-05-14',
      includeComparison: false,
      platform: 'meta',
      accountIds: ['act_1', 'act_2'],
      allowReadMaintenance: false,
      createConfigIfMissing: false,
    });
    expect(result.status).toBe('complete');
    expect(result.rows).toEqual([
      {
        date: '2026-05-01',
        source: 'ads',
        spend: 40.58,
        linkClicks: 420,
        intentSignals: 3,
        instagramProfileVisits: 525,
      },
    ]);
  });

  it.each([
    'Select at least one connected live ad account before using the trend view',
    'Reconnect your ad platform accounts before using the trend view',
  ])('reports ad metrics as unavailable, not zero: %s', async (message) => {
    const service = new LiveReportMetricReader({ getReportTrend: jest.fn().mockRejectedValue(new Error(message)) });

    await expect(service.loadMetricAggregates(scope, range)).resolves.toEqual({
      rows: [],
      status: 'unavailable',
      warnings: [expect.objectContaining({ code: 'scope_unavailable', message: expect.stringContaining(message) })],
    });
  });

  it('surfaces other live trend failures', async () => {
    const service = new LiveReportMetricReader({ getReportTrend: jest.fn().mockRejectedValue(new Error('database down')) });

    await expect(service.loadMetricAggregates(scope, range)).rejects.toThrow('database down');
  });

  it('keeps provider warnings and provenance and marks missing accounts as partial', async () => {
    const warnings = [{
      code: 'partial_live_data' as const,
      message: 'Meta did not respond.',
      affectedAccounts: [{ accountId: 'act_1', accountName: 'Main', platform: 'meta' as const, reason: 'provider_unavailable' as const }],
    }];
    const provenance = { completeness: 'partial' };
    const getReportTrend = jest.fn().mockResolvedValue({ points: [createTrendPoint()], warnings, provenance });

    await expect(new LiveReportMetricReader({ getReportTrend }).loadMetricAggregates(scope, range)).resolves.toMatchObject({
      status: 'partial', warnings, provenance,
    });
    getReportTrend.mockResolvedValue({ points: [], warnings, provenance: { completeness: 'unavailable' } });
    await expect(new LiveReportMetricReader({ getReportTrend }).loadMetricAggregates(scope, range)).resolves.toMatchObject({
      status: 'unavailable', rows: [],
    });
  });
});
