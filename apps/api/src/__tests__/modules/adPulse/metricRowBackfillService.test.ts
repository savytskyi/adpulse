jest.mock('../../../lib/database', () => ({
  reportRun: {
    findMany: jest.fn(),
    update: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
  },
  platformConnection: {
    update: jest.fn(),
  },
  paymentIntegration: { findFirst: jest.fn() },
  paymentRecord: { findMany: jest.fn(), findFirst: jest.fn() },
  attributedConversion: { findMany: jest.fn() },
  adPulseDailyAdMetric: { groupBy: jest.fn().mockResolvedValue([]) },
  reportCampaignRow: { groupBy: jest.fn().mockResolvedValue([]) },
}));

jest.mock('../../../modules/adPulse/providers', () => ({
  getAdsProvider: jest.fn(),
  isProviderReconnectError: jest.fn(() => false),
}));

jest.mock('../../../modules/adPulse/adAccounts/platformCredentialRefresh', () => ({
  refreshIfNeeded: jest.fn(),
  markPlatformReconnectRequired: jest.fn(),
}));

import prisma from '../../../lib/database';
import { degradedCampaignMetricEntityType, fallbackCampaignMetricEntityType } from '../../../modules/adPulse/adMetrics/metricRows';
import { getAdsProvider } from '../../../modules/adPulse/providers';
import { refreshIfNeeded } from '../../../modules/adPulse/adAccounts/platformCredentialRefresh';
import { ReportMetricBackfillService } from '../../../modules/adPulse/reportData/metricRowBackfillService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedGetAdsProvider = getAdsProvider as jest.Mock;
const mockedRefreshIfNeeded = refreshIfNeeded as jest.Mock;

function baseCampaignRow(overrides: Record<string, unknown> = {}) {
  return {
    platform: 'META',
    accountId: 'ext-meta',
    accountName: 'Meta Account',
    campaignId: 'campaign-1',
    campaignName: 'Retargeting',
    status: 'ACTIVE',
    spend: 80,
    impressions: 8000,
    clicks: 50,
    ctr: 0.63,
    cpc: 1.6,
    cpm: 10,
    conversions: 4,
    cpa: 20,
    revenue: null,
    roas: null,
    ...overrides,
  };
}

describe('ReportMetricBackfillService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (mockedPrisma as any).paymentIntegration.findFirst.mockResolvedValue(null);
    (mockedPrisma as any).paymentRecord.findFirst.mockResolvedValue(null);
    (mockedPrisma as any).paymentRecord.findMany.mockResolvedValue([]);
    (mockedPrisma as any).attributedConversion.findMany.mockResolvedValue([]);
  });

  it('requires workspace scope for user backfills unless runs are explicitly selected', async () => {
    const service = new ReportMetricBackfillService();

    await expect(service.backfillMissingMetricRows({ userId: 'user-1' })).rejects.toThrow(
      'workspaceId is required when backfilling metric rows by userId',
    );

    expect(mockedPrisma.reportRun.findMany).not.toHaveBeenCalled();
  });

  it('backfills lower-level rows from provider data when available', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-1',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        summary: { currency: 'EUR' },
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [baseCampaignRow()],
        metricRows: [],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValue({ platform: 'meta' });
    mockedGetAdsProvider.mockReturnValue({
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'ext-meta',
          accountName: 'Meta Account',
          entityLevel: 'subcampaign',
          entityId: 'adset-1',
          entityName: 'Retargeting ad set',
          entityType: 'meta_ad_set',
          campaignId: 'campaign-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 80,
          impressions: 8000,
          clicks: 50,
          ctr: 0.63,
          cpc: 1.6,
          cpm: 10,
          conversions: 4,
          cpa: 20,
          revenue: 200,
          roas: 2.5,
        },
      ]),
    });

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(result.backfilledRuns).toBe(1);
    expect(result.lowerLevelAccounts).toBe(1);
    expect(mockedPrisma.adAccount.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1' },
      include: { platformConnection: true },
    });
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]).toEqual({
      where: { id: 'run-1', updatedAt: new Date('2026-04-08T00:00:00.000Z') },
      data: {
        updatedAt: expect.any(Date),
        metricRows: {
          deleteMany: [{ workspaceId: 'workspace-1', platform: 'META', accountId: { in: ['ext-meta'] } }],
          // No payment source, so attributed revenue is unknown. The provider's 200 is not stored in its place.
          create: [expect.objectContaining({ entityLevel: 'SUBCAMPAIGN', entityId: 'adset-1', revenue: null, roas: null })],
        },
      },
    });
  });

  it('converts backfilled lower-level rows into the stored report currency', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-fx',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        summary: { currency: 'USD' },
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [baseCampaignRow({ spend: 120, revenue: 60, roas: 0.5, cpc: 2.4, cpm: 15, cpa: 30 })],
        metricRows: [],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValue({ platform: 'meta' });
    mockedGetAdsProvider.mockReturnValue({
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'ext-meta',
          accountName: 'Meta Account',
          entityLevel: 'subcampaign',
          entityId: 'adset-1',
          entityName: 'Retargeting ad set',
          entityType: 'meta_ad_set',
          campaignId: 'campaign-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 100,
          impressions: 8000,
          clicks: 50,
          ctr: 0.63,
          cpc: 2,
          cpm: 12.5,
          conversions: 4,
          cpa: 25,
          revenue: 200,
          roas: 2,
        },
      ]),
    });

    const service = new ReportMetricBackfillService({
      getRates: jest.fn().mockResolvedValue(new Map([['2026-04-08:EUR:USD', 1.2]])),
    } as any);

    (mockedPrisma as any).paymentRecord.findMany.mockResolvedValue([{ provider: 'stripe', externalPaymentId: 'pay-1', amount: 50, currency: 'EUR', occurredAt: new Date('2026-04-08T12:00:00.000Z') }]);
    (mockedPrisma as any).attributedConversion.findMany.mockResolvedValue([{
      revenueAmount: 50, currency: 'EUR', conversionTime: new Date('2026-04-08T12:00:00.000Z'),
      source: 'meta', campaignId: 'campaign-1', adId: null, credits: [], conversionEvent: { purchase: { provider: 'STRIPE', externalId: 'pay-1' } },
    }]);

    await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]).toEqual({
      where: { id: 'run-fx', updatedAt: new Date('2026-04-08T00:00:00.000Z') },
      data: {
        updatedAt: expect.any(Date),
        metricRows: {
          deleteMany: [{ workspaceId: 'workspace-1', platform: 'META', accountId: { in: ['ext-meta'] } }],
          create: [expect.objectContaining({ spend: 120, revenue: 60, roas: 0.5, cpc: 2.4, cpa: 30 })],
        },
      },
    });
  });

  it('loads candidate ad accounts from each explicitly requested report run workspace', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-workspace-1',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [baseCampaignRow()],
        metricRows: [],
      },
      {
        id: 'run-workspace-2',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-2',
        periodStart: new Date('2026-04-09T00:00:00.000Z'),
        periodEnd: new Date('2026-04-09T23:59:59.999Z'),
        campaignRows: [baseCampaignRow()],
        metricRows: [],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([] as any);

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', runIds: ['run-workspace-1', 'run-workspace-2'] });

    expect(result.backfilledRuns).toBe(2);
    expect(result.fallbackAccounts).toBe(2);
    expect(mockedPrisma.adAccount.findMany).toHaveBeenNthCalledWith(1, {
      where: { userId: 'user-1', workspaceId: 'workspace-1' },
      include: { platformConnection: true },
    });
    expect(mockedPrisma.adAccount.findMany).toHaveBeenNthCalledWith(2, {
      where: { userId: 'user-1', workspaceId: 'workspace-2' },
      include: { platformConnection: true },
    });
  });

  it('falls back to legacy campaign rows when lower-level refetch is unavailable', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-2',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [
          baseCampaignRow(),
          baseCampaignRow({ platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'campaign-2', campaignName: 'Search' }),
        ],
        metricRows: [],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValue({ platform: 'meta' });
    mockedGetAdsProvider.mockReturnValue({
      fetchPerformanceRows: jest.fn().mockRejectedValue(new Error('provider failed')),
    });

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(result.backfilledRuns).toBe(1);
    expect(result.fallbackAccounts).toBe(2);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.create).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entityLevel: 'CAMPAIGN', entityType: degradedCampaignMetricEntityType, campaignId: 'campaign-1' }),
        expect.objectContaining({ entityLevel: 'CAMPAIGN', entityType: degradedCampaignMetricEntityType, campaignId: 'campaign-2' }),
      ]),
    );
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.deleteMany).toEqual([
      { workspaceId: 'workspace-1', platform: 'META', accountId: { in: ['ext-meta'] } },
      { workspaceId: 'workspace-1', platform: 'GOOGLE', accountId: { in: ['ext-google'] } },
    ]);
  });

  it('handles mixed lower-level success and fallback in the same run', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-4',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [
          baseCampaignRow(),
          baseCampaignRow({ platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'campaign-2', campaignName: 'Search' }),
        ],
        metricRows: [],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        userId: 'user-1',
        externalAccountId: 'ext-google',
        name: 'Google Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-2',
          platform: 'GOOGLE',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded
      .mockResolvedValueOnce({ platform: 'meta' })
      .mockResolvedValueOnce({ platform: 'google' });
    mockedGetAdsProvider
      .mockReturnValueOnce({
        fetchPerformanceRows: jest.fn().mockResolvedValue([
          {
            platform: 'meta',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'subcampaign',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 80,
            impressions: 8000,
            clicks: 50,
            ctr: 0.63,
            cpc: 1.6,
            cpm: 10,
            conversions: 4,
            cpa: 20,
            revenue: 200,
            roas: 2.5,
          },
        ]),
      })
      .mockReturnValueOnce({
        fetchPerformanceRows: jest.fn().mockRejectedValue(new Error('google lower-level failed')),
      });

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(result.lowerLevelAccounts).toBe(1);
    expect(result.fallbackAccounts).toBe(1);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.create).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entityLevel: 'SUBCAMPAIGN', entityId: 'adset-1' }),
        expect.objectContaining({ entityLevel: 'CAMPAIGN', entityType: degradedCampaignMetricEntityType, campaignId: 'campaign-2' }),
      ]),
    );
  });

  it('retries explicit fallback metric rows without forcing the run', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-fallback-retry',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [baseCampaignRow()],
        metricRows: [
          {
            id: 'metric-fallback',
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'CAMPAIGN',
            entityId: 'campaign-1',
            entityName: 'Retargeting',
            entityType: fallbackCampaignMetricEntityType,
            campaignId: 'campaign-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 80,
            impressions: 8000,
            clicks: 50,
            ctr: 0.63,
            cpc: 1.6,
            cpm: 10,
            conversions: 4,
            cpa: 20,
            revenue: 200,
            roas: 2.5,
          },
        ],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValue({ platform: 'meta' });
    mockedGetAdsProvider.mockReturnValue({
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'ext-meta',
          accountName: 'Meta Account',
          entityLevel: 'subcampaign',
          entityId: 'adset-1',
          entityName: 'Retargeting ad set',
          entityType: 'meta_ad_set',
          campaignId: 'campaign-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 80,
          impressions: 8000,
          clicks: 50,
          ctr: 0.63,
          cpc: 1.6,
          cpm: 10,
          conversions: 4,
          cpa: 20,
          revenue: 200,
          roas: 2.5,
        },
      ]),
    });

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(result.backfilledRuns).toBe(1);
    expect(result.lowerLevelAccounts).toBe(1);
    expect(mockedRefreshIfNeeded).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.create).toEqual([
      expect.objectContaining({ entityLevel: 'SUBCAMPAIGN', entityId: 'adset-1' }),
    ]);
  });

  it('backfills only the requested account keys and preserves existing rows for others', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-5',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [
          baseCampaignRow(),
          baseCampaignRow({ platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'campaign-2', campaignName: 'Search' }),
        ],
        metricRows: [
          {
            id: 'metric-1',
            platform: 'GOOGLE',
            accountId: 'ext-google',
            accountName: 'Google Account',
            entityLevel: 'CAMPAIGN',
            entityId: 'campaign-2',
            entityName: 'Search',
            entityType: 'campaign',
            campaignId: 'campaign-2',
            campaignName: 'Search',
            status: 'ACTIVE',
            spend: 80,
            impressions: 8000,
            clicks: 50,
            ctr: 0.63,
            cpc: 1.6,
            cpm: 10,
            conversions: 4,
            cpa: 20,
            revenue: 200,
            roas: 2.5,
          },
        ],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        userId: 'user-1',
        externalAccountId: 'ext-google',
        name: 'Google Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-2',
          platform: 'GOOGLE',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValue({ platform: 'meta' });
    mockedGetAdsProvider.mockReturnValue({
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'ext-meta',
          accountName: 'Meta Account',
          entityLevel: 'subcampaign',
          entityId: 'adset-1',
          entityName: 'Retargeting ad set',
          entityType: 'meta_ad_set',
          campaignId: 'campaign-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 80,
          impressions: 8000,
          clicks: 50,
          ctr: 0.63,
          cpc: 1.6,
          cpm: 10,
          conversions: 4,
          cpa: 20,
          revenue: 200,
          roas: 2.5,
        },
      ]),
    });

    const service = new ReportMetricBackfillService();
    await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1', accountKeys: ['META:ext-meta'], force: true });

    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.deleteMany).toEqual([
      { workspaceId: 'workspace-1', platform: 'META', accountId: { in: ['ext-meta'] } },
    ]);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.create).toEqual([
      expect.objectContaining({ entityLevel: 'SUBCAMPAIGN', entityId: 'adset-1' }),
    ]);
  });

  it('completes partially backfilled runs when other accounts are still missing metric rows', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-6',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [
          baseCampaignRow(),
          baseCampaignRow({ platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'campaign-2', campaignName: 'Search', spend: 82, impressions: 8100, clicks: 52 }),
        ],
        metricRows: [
          {
            id: 'metric-meta',
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 80,
            impressions: 8000,
            clicks: 50,
            ctr: 0.63,
            cpc: 1.6,
            cpm: 10,
            conversions: 4,
            cpa: 20,
            revenue: 200,
            roas: 2.5,
          },
        ],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        userId: 'user-1',
        externalAccountId: 'ext-google',
        name: 'Google Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-2',
          platform: 'GOOGLE',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValueOnce({ platform: 'google' });
    mockedGetAdsProvider.mockReturnValueOnce({
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: 'ext-google',
          accountName: 'Google Account',
          entityLevel: 'subcampaign',
          entityId: 'ag-1',
          entityName: 'Brand Ad Group',
          entityType: 'google_ad_group',
          campaignId: 'campaign-2',
          campaignName: 'Search',
          status: 'ENABLED',
          spend: 82,
          impressions: 8100,
          clicks: 52,
          ctr: 0.64,
          cpc: 1.58,
          cpm: 10.12,
          conversions: 4,
          cpa: 20.5,
          revenue: 205,
          roas: 2.5,
        },
      ]),
    });

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(mockedPrisma.reportRun.findMany.mock.calls[0]?.[0]?.where).not.toHaveProperty('metricRows');
    expect(result.skippedRuns).toBe(0);
    expect(result.backfilledRuns).toBe(1);
    expect(result.lowerLevelAccounts).toBe(1);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.deleteMany).toEqual([
      { workspaceId: 'workspace-1', platform: 'GOOGLE', accountId: { in: ['ext-google'] } },
    ]);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.create).toEqual([
      expect.objectContaining({ entityId: 'ag-1', entityLevel: 'SUBCAMPAIGN' }),
    ]);
  });

  it('does not refetch already-normalized scoped accounts unless forced', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-7',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [
          baseCampaignRow(),
          baseCampaignRow({ platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'campaign-2', campaignName: 'Search', spend: 82, impressions: 8100, clicks: 52 }),
        ],
        metricRows: [
          {
            id: 'metric-meta',
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 80,
            impressions: 8000,
            clicks: 50,
            ctr: 0.63,
            cpc: 1.6,
            cpm: 10,
            conversions: 4,
            cpa: 20,
            revenue: 200,
            roas: 2.5,
          },
        ],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: 'ext-meta',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-1',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        userId: 'user-1',
        externalAccountId: 'ext-google',
        name: 'Google Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-2',
          platform: 'GOOGLE',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValueOnce({ platform: 'google' });
    mockedGetAdsProvider.mockReturnValueOnce({
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: 'ext-google',
          accountName: 'Google Account',
          entityLevel: 'subcampaign',
          entityId: 'ag-1',
          entityName: 'Brand Ad Group',
          entityType: 'google_ad_group',
          campaignId: 'campaign-2',
          campaignName: 'Search',
          status: 'ENABLED',
          spend: 82,
          impressions: 8100,
          clicks: 52,
          ctr: 0.64,
          cpc: 1.58,
          cpm: 10.12,
          conversions: 4,
          cpa: 20.5,
          revenue: 205,
          roas: 2.5,
        },
      ]),
    });

    const service = new ReportMetricBackfillService();
    await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1', accountKeys: ['META:ext-meta', 'GOOGLE:ext-google'] });

    expect(mockedRefreshIfNeeded).toHaveBeenCalledTimes(1);
    expect(mockedRefreshIfNeeded).toHaveBeenCalledWith(expect.objectContaining({ platform: 'GOOGLE' }));
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.deleteMany).toEqual([
      { workspaceId: 'workspace-1', platform: 'GOOGLE', accountId: { in: ['ext-google'] } },
    ]);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.create).toEqual([
      expect.objectContaining({ entityId: 'ag-1', entityLevel: 'SUBCAMPAIGN' }),
    ]);
  });

  it('matches legacy Meta ad accounts with act-prefixed ids when campaign rows are normalized', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-meta-act-prefix',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [baseCampaignRow({ accountId: '111' })],
        metricRows: [],
      },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-meta',
        userId: 'user-1',
        externalAccountId: 'act_111',
        name: 'Meta Account',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
          id: 'conn-meta',
          platform: 'META',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedRefreshIfNeeded.mockResolvedValue({ platform: 'meta' });
    const fetchPerformanceRows = jest.fn().mockResolvedValue([
      {
        platform: 'meta',
        accountId: '111',
        accountName: 'Meta Account',
        entityLevel: 'subcampaign',
        entityId: 'adset-1',
        entityName: 'Retargeting ad set',
        entityType: 'meta_ad_set',
        campaignId: 'campaign-1',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        spend: 80,
        impressions: 8000,
        clicks: 50,
        ctr: 0.63,
        cpc: 1.6,
        cpm: 10,
        conversions: 4,
        cpa: 20,
        revenue: 200,
        roas: 2.5,
      },
    ]);
    mockedGetAdsProvider.mockReturnValue({ fetchPerformanceRows });

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(result.backfilledRuns).toBe(1);
    expect(result.lowerLevelAccounts).toBe(1);
    expect(fetchPerformanceRows).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ accountId: '111' }),
      { start: '2026-04-08', end: '2026-04-08' },
    );
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.deleteMany).toEqual([
      { workspaceId: 'workspace-1', platform: 'META', accountId: { in: ['111', 'act_111'] } },
    ]);
    expect(mockedPrisma.reportRun.update.mock.calls[0]?.[0]?.data.metricRows.create).toEqual([
      expect.objectContaining({ entityId: 'adset-1', entityLevel: 'SUBCAMPAIGN', accountId: '111' }),
    ]);
  });

  it('reprocesses runs with existing metric rows when forced', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-3',
        updatedAt: new Date('2026-04-08T00:00:00.000Z'),
        userId: 'user-1',
        workspaceId: 'workspace-1',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T23:59:59.999Z'),
        campaignRows: [baseCampaignRow()],
        metricRows: [{ id: 'metric-1' }],
      },
    ] as any);

    const service = new ReportMetricBackfillService();
    const result = await service.backfillMissingMetricRows({ userId: 'user-1', workspaceId: 'workspace-1', force: true });

    expect(result.backfilledRuns).toBe(1);
    expect(mockedPrisma.reportRun.update).toHaveBeenCalled();
  });
});
