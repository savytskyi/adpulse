jest.mock('../../../lib/database', () => ({
  reportConfig: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
  },
  changeMarker: {
    findMany: jest.fn(),
  },
  platformConnection: {
    findMany: jest.fn(),
  },
  reportRun: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
}));

const mockBackfillMissingMetricRows = jest.fn();
const mockBootstrapReportHistoryIfNeeded = jest.fn();

jest.mock('../../../modules/adPulse/reportData/metricRowBackfillService', () => ({
  ReportMetricBackfillService: jest.fn().mockImplementation(() => ({
    backfillMissingMetricRows: mockBackfillMissingMetricRows,
  })),
}));

import prisma from '../../../lib/database';
import { degradedCampaignMetricEntityType, fallbackCampaignMetricEntityType } from '../../../modules/adPulse/adMetrics/metricRows';
import { linkedInCampaignMetricEntityType } from '../../../modules/adPulse/adMetrics/metricRowSemantics';
import { InsightsService } from '../../../modules/adPulse/insights/service';
import { DailyInsightSnapshotService } from '../../../modules/adPulse/insights/snapshotService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function makeReportRun(
  date: string,
  campaignRows: Array<{
    platform: 'META' | 'GOOGLE' | 'LINKEDIN';
    accountId: string;
    accountName: string;
    campaignId: string;
    campaignName: string;
    spend: number;
    impressions: number;
    clicks: number;
    conversions: number | null;
    revenue: number | null;
  }>,
  createdAt = `${date}T12:00:00.000Z`,
) {
  return {
    id: `run-${date}-${createdAt}`,
    userId: 'user-1',
    status: 'SUCCESS',
    periodStart: new Date(`${date}T00:00:00.000Z`),
    periodEnd: new Date(`${date}T00:00:00.000Z`),
    isMock: false,
    createdAt: new Date(createdAt),
    campaignRows,
    metricRows: [],
  } as any;
}

/** A stored result that was calculated from other rows. */
function makeOutdatedStorage() {
  return {
    findByScope: jest.fn().mockResolvedValue({ payload: { summary: 'outdated', insights: [], sourceRevision: 'other-rows' } }),
    upsert: jest.fn().mockResolvedValue(undefined),
  };
}

function countHistoryReads() {
  return mockedPrisma.reportRun.findMany.mock.calls.filter(([args]) => args?.select?.periodStart).length;
}

describe('InsightsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBackfillMissingMetricRows.mockResolvedValue({
      processedRuns: 0,
      backfilledRuns: 0,
      skippedRuns: 0,
      lowerLevelAccounts: 0,
      fallbackAccounts: 0,
    });
    mockBootstrapReportHistoryIfNeeded.mockResolvedValue(false);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);
    mockedPrisma.changeMarker.findMany.mockResolvedValue([] as any);
    mockedPrisma.platformConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.findFirst.mockResolvedValue({ id: 'run-existing' } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-meta',
        name: 'Meta Account',
        externalAccountId: 'ext-meta',
        currency: 'EUR',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
      },
      {
        id: 'account-google',
        name: 'Google Account',
        externalAccountId: 'ext-google',
        currency: 'USD',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'GOOGLE', status: 'CONNECTED' },
      },
    ] as any);
  });

  it('filters by account and platform and applies the insight limit', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      makeReportRun('2026-04-01', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
        { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'google-campaign', campaignName: 'Google Campaign', spend: 90, impressions: 9000, clicks: 60, conversions: 5, revenue: 240 },
      ]),
      makeReportRun('2026-04-02', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ]),
      makeReportRun('2026-04-03', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ]),
      makeReportRun('2026-04-04', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ]),
      makeReportRun('2026-04-05', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ]),
      makeReportRun('2026-04-06', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ]),
      makeReportRun('2026-04-07', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ]),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'google-campaign', campaignName: 'Google Campaign', spend: 100, impressions: 9500, clicks: 65, conversions: 6, revenue: 260 },
      ]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      accountId: 'account-meta',
      platform: 'meta',
      limit: 1,
    });

    expect(result.meta.selectedAccountId).toBe('account-meta');
    expect(result.meta.selectedPlatform).toBe('meta');
    expect(result.meta.latestDataDate).toBe('2026-04-08');
    expect(result.insights.length).toBe(1);
    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.insights[0]?.externalAccountId).toBe('ext-meta');
    expect(result.insights.every((insight) => insight.platform === 'meta' || insight.platform === null)).toBe(true);
    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['META:ext-meta'],
    });
  });

  it('defaults uncached insights to the configured full reporting scope when no explicit account filter is provided', async () => {
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({
      timezone: 'UTC',
      includedPlatforms: ['META'],
      includedAccountIds: ['account-meta'],
    } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
        { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'google-campaign', campaignName: 'Google Campaign', spend: 90, impressions: 9000, clicks: 60, conversions: 5, revenue: 240 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'google-campaign', campaignName: 'Google Campaign', spend: 100, impressions: 9500, clicks: 65, conversions: 6, revenue: 260 },
      ]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(result.meta.selectedAccountId).toBeNull();
    expect(result.meta.selectedPlatform).toBeNull();
    expect(result.insights.some((insight) => insight.accountId === 'account-google' || insight.externalAccountId === 'ext-google')).toBe(false);
    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['META:ext-meta'],
    });
  });

  it('does not read or persist cached snapshots for limited insight responses', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
      ]),
    ] as any);
    const snapshotService = {
      get: jest.fn().mockResolvedValue({ summary: 'cached', insights: [] }),
      upsert: jest.fn().mockResolvedValue(undefined),
    } as any;

    const service = new InsightsService(mockedPrisma as any, undefined, undefined, snapshotService, mockBootstrapReportHistoryIfNeeded);
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      limit: 1,
    });

    expect(snapshotService.get).not.toHaveBeenCalled();
    expect(snapshotService.upsert).not.toHaveBeenCalled();
    expect(result.insights).toHaveLength(1);
  });

  it('bootstraps recent report history before the full page loads, and ignores an outdated stored result', async () => {
    mockedPrisma.reportRun.findFirst.mockResolvedValue(null as any);
    mockBootstrapReportHistoryIfNeeded.mockResolvedValue(true);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
      ]),
    ] as any);
    const storage = makeOutdatedStorage();

    const service = new InsightsService(mockedPrisma as any, undefined, undefined, new DailyInsightSnapshotService(storage), mockBootstrapReportHistoryIfNeeded);
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBootstrapReportHistoryIfNeeded).toHaveBeenCalledWith(testScope);
    expect(result.summary).not.toBe('outdated');
    expect(storage.upsert).toHaveBeenCalledTimes(1);
    expect(result.meta.latestDataDate).toBe('2026-04-08');
  });

  it('matches selected Meta accounts when adAccount ids are act-prefixed but stored rows are normalized', async () => {
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-meta',
        name: 'Meta Account',
        externalAccountId: 'act_111',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: '111', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: '111', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
      ]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      accountId: 'account-meta',
    });

    expect(result.meta.selectedAccountId).toBe('account-meta');
    expect(result.insights.every((insight) => insight.accountId === 'account-meta')).toBe(true);
    expect(result.insights.every((insight) => insight.externalAccountId === 'act_111')).toBe(true);
    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['META:111'],
    });
  });

  it('ignores explicit historical account scopes when the account is no longer active and connected', async () => {
    mockedPrisma.adAccount.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: '111', accountName: 'Historical Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: '111', accountName: 'Historical Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
      ]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      accountScopeKeys: ['meta:111'],
    });

    expect(result.meta.latestDataDate).toBeNull();
    expect(result.insights).toEqual([]);
  });

  it('supports multi-day ranges and prefers the newest run for each day', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 5, revenue: 220 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 90, impressions: 8200, clicks: 52, conversions: 5, revenue: 220 },
      ], '2026-04-08T08:00:00.000Z'),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 90, impressions: 8200, clicks: 52, conversions: 3, revenue: 120 },
      ], '2026-04-08T12:00:00.000Z'),
      makeReportRun('2026-04-09', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 90, impressions: 8100, clicks: 51, conversions: 3, revenue: 120 },
      ]),
      makeReportRun('2026-04-10', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 90, impressions: 8000, clicks: 50, conversions: 3, revenue: 120 },
      ]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-10',
      accountId: 'account-meta',
      debug: true,
    });

    expect(result.range).toEqual({ start: '2026-04-08', end: '2026-04-10' });
    expect(result.insights[0]?.debug?.baselineWindow.key).toBe('previous_window');
    expect(result.insights[0]).toBeDefined();
  });

  it('reads stored lower-level metric rows when they are available', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => ({
        ...makeReportRun(`2026-04-0${index + 1}`, []),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-2',
            entityName: 'Prospecting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 35,
            impressions: 5500,
            clicks: 38,
            ctr: 0.69,
            cpc: 0.92,
            cpm: 6.36,
            conversions: 4,
            cpa: 8.75,
            revenue: 150,
            roas: 4.29,
          },
        ],
      })),
      {
        ...makeReportRun('2026-04-08', []),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 45,
            impressions: 5800,
            clicks: 38,
            ctr: 0.66,
            cpc: 1.18,
            cpm: 7.76,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-2',
            entityName: 'Prospecting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 35,
            impressions: 5600,
            clicks: 38,
            ctr: 0.68,
            cpc: 0.92,
            cpm: 6.25,
            conversions: 4,
            cpa: 8.75,
            revenue: 150,
            roas: 4.29,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(result.insights.some((insight) => insight.entityLevel === 'adset' && insight.entityName === 'Retargeting ad set')).toBe(true);
    expect(result.insights.find((insight) => insight.entityLevel === 'adset' && insight.entityName === 'Retargeting ad set')).toEqual(
      expect.objectContaining({
        parentCampaignId: 'meta-campaign',
        parentCampaignName: 'Meta Campaign',
      }),
    );
    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('prefers the richer same-day run when a newer rerun has less lower-level coverage', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => ({
        ...makeReportRun(`2026-04-0${index + 1}`, []),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-2',
            entityName: 'Prospecting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 35,
            impressions: 5500,
            clicks: 38,
            ctr: 0.69,
            cpc: 0.92,
            cpm: 6.36,
            conversions: 4,
            cpa: 8.75,
            revenue: 150,
            roas: 4.29,
          },
        ],
      })),
      {
        ...makeReportRun('2026-04-08', []),
        id: 'run-richer',
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 45,
            impressions: 5800,
            clicks: 38,
            ctr: 0.66,
            cpc: 1.18,
            cpm: 7.76,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-2',
            entityName: 'Prospecting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 35,
            impressions: 5600,
            clicks: 38,
            ctr: 0.68,
            cpc: 0.92,
            cpm: 6.25,
            conversions: 4,
            cpa: 8.75,
            revenue: 150,
            roas: 4.29,
          },
        ],
      },
      {
        ...makeReportRun('2026-04-08', []),
        createdAt: new Date('2026-04-08T12:00:00.000Z'),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-2',
            entityName: 'Prospecting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 35,
            impressions: 5600,
            clicks: 38,
            ctr: 0.68,
            cpc: 0.92,
            cpm: 6.25,
            conversions: 4,
            cpa: 8.75,
            revenue: 150,
            roas: 4.29,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(result.insights.some((insight) => insight.entityLevel === 'adset' && insight.entityName === 'Retargeting ad set')).toBe(true);
    expect(result.insights.find((insight) => insight.entityLevel === 'adset' && insight.entityName === 'Retargeting ad set')).toEqual(
      expect.objectContaining({
        parentCampaignId: 'meta-campaign',
        parentCampaignName: 'Meta Campaign',
      }),
    );
    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('re-reads report runs after automatic backfill for missing metric rows', async () => {
    const beforeBackfill = [
        makeReportRun('2026-04-01', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
        makeReportRun('2026-04-02', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
        makeReportRun('2026-04-03', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
        makeReportRun('2026-04-04', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
        makeReportRun('2026-04-05', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
        makeReportRun('2026-04-06', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
        makeReportRun('2026-04-07', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
        makeReportRun('2026-04-08', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 45, impressions: 5800, clicks: 38, conversions: 0, revenue: 0 }]),
      ];
    const afterBackfill = [
        ...Array.from({ length: 7 }, (_, index) => ({
          ...makeReportRun(`2026-04-0${index + 1}`, []),
          metricRows: [{
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          }],
        })),
        {
          ...makeReportRun('2026-04-08', []),
          metricRows: [{
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 45,
            impressions: 5800,
            clicks: 38,
            ctr: 0.66,
            cpc: 1.18,
            cpm: 7.76,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          }],
        },
      ];
    mockedPrisma.reportRun.findMany.mockImplementation((async () => (
      mockBackfillMissingMetricRows.mock.calls.length > 0 ? afterBackfill : beforeBackfill
    )) as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.arrayContaining([expect.stringContaining('run-2026-04-08')]),
      accountKeys: ['GOOGLE:ext-google', 'META:ext-meta'],
    });
    expect(countHistoryReads()).toBe(2);
    expect(result.insights.length).toBeGreaterThan(0);
  });

  it('keeps uncovered campaign rows when metric rows only cover one campaign in the same account', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => ({
        ...makeReportRun(`2026-04-0${index + 1}`, [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 45, impressions: 6500, clicks: 42, conversions: 4, revenue: 170 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-a1',
            entityName: 'Ad Set A1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
        ],
      })),
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 80, impressions: 9000, clicks: 55, conversions: 0, revenue: 0 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-a1',
            entityName: 'Ad Set A1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      accountId: 'account-meta',
    });

    expect(result.insights.some((insight) => insight.entityName === 'Campaign B')).toBe(true);
    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('scopes automatic backfill to the requested platform when no account is selected', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'google-campaign', campaignName: 'Google Campaign', spend: 100, impressions: 9500, clicks: 65, conversions: 6, revenue: 260 },
      ]),
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      platform: 'meta',
    });

    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['META:ext-meta'],
    });
  });

  it('does not backfill historical platform-scoped accounts that are no longer active and connected', async () => {
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-meta-current',
        name: 'Meta Account',
        externalAccountId: 'ext-meta-current',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
      },
      {
        id: 'account-google',
        name: 'Google Account',
        externalAccountId: 'ext-google',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'GOOGLE', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta-current', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 50, impressions: 5000, clicks: 30, conversions: 2, revenue: 100 },
          { platform: 'META', accountId: 'ext-meta-old', accountName: 'Old Meta Account', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 70, impressions: 7000, clicks: 40, conversions: 0, revenue: 0 },
          { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'campaign-c', campaignName: 'Campaign C', spend: 80, impressions: 8000, clicks: 45, conversions: 4, revenue: 160 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta-current',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Ad Set 1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 50,
            impressions: 5000,
            clicks: 30,
            ctr: 0.6,
            cpc: 1.67,
            cpm: 10,
            conversions: 2,
            cpa: 25,
            revenue: 100,
            roas: 2,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      platform: 'meta',
    });

    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('backfills platform-scoped runs when one account on the same platform is still missing metric rows', async () => {
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-meta-1',
        name: 'Meta Account 1',
        externalAccountId: 'ext-meta-1',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
      },
      {
        id: 'account-meta-2',
        name: 'Meta Account 2',
        externalAccountId: 'ext-meta-2',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
      },
      {
        id: 'account-google',
        name: 'Google Account',
        externalAccountId: 'ext-google',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'GOOGLE', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta-1', accountName: 'Meta Account 1', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 50, impressions: 5000, clicks: 30, conversions: 2, revenue: 100 },
          { platform: 'META', accountId: 'ext-meta-2', accountName: 'Meta Account 2', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 70, impressions: 7000, clicks: 40, conversions: 0, revenue: 0 },
          { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'campaign-c', campaignName: 'Campaign C', spend: 80, impressions: 8000, clicks: 45, conversions: 4, revenue: 160 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta-1',
            accountName: 'Meta Account 1',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Ad Set 1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 50,
            impressions: 5000,
            clicks: 30,
            ctr: 0.6,
            cpc: 1.67,
            cpm: 10,
            conversions: 2,
            cpa: 25,
            revenue: 100,
            roas: 2,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      platform: 'meta',
    });

    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['META:ext-meta-1', 'META:ext-meta-2'],
    });
  });

  it('still triggers automatic backfill for unfiltered requests when only part of a run is backfilled', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
          { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'google-campaign', campaignName: 'Google Campaign', spend: 100, impressions: 9500, clicks: 65, conversions: 6, revenue: 260 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-1',
            entityName: 'Retargeting ad set',
            entityType: 'meta_ad_set',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 120,
            impressions: 12000,
            clicks: 60,
            ctr: 1,
            cpc: 2,
            cpm: 10,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['GOOGLE:ext-google', 'META:ext-meta'],
    });
  });

  it('still backfills old Meta campaign-only metric rows so fallback history can upgrade later', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'CAMPAIGN',
            entityId: 'meta-campaign',
            entityName: 'Meta Campaign',
            entityType: 'campaign',
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 120,
            impressions: 12000,
            clicks: 60,
            ctr: 1,
            cpc: 2,
            cpm: 10,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['GOOGLE:ext-google', 'META:ext-meta'],
    });
  });

  it('still backfills old LinkedIn campaign-only metric rows so degraded history can upgrade later', async () => {
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-linkedin',
        name: 'LinkedIn Account',
        externalAccountId: 'ext-linkedin',
        currency: 'USD',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'LINKEDIN', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'LINKEDIN', accountId: 'ext-linkedin', accountName: 'LinkedIn Account', campaignId: 'linkedin-campaign', campaignName: 'LinkedIn Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        ]),
        metricRows: [
          {
            platform: 'LINKEDIN',
            accountId: 'ext-linkedin',
            accountName: 'LinkedIn Account',
            entityLevel: 'CAMPAIGN',
            entityId: 'linkedin-campaign',
            entityName: 'LinkedIn Campaign',
            entityType: 'campaign',
            campaignId: 'linkedin-campaign',
            campaignName: 'LinkedIn Campaign',
            status: 'ACTIVE',
            spend: 120,
            impressions: 12000,
            clicks: 60,
            ctr: 1,
            cpc: 2,
            cpm: 10,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['LINKEDIN:ext-linkedin'],
    });
  });

  it('backfills campaign-only runs that still need metric rows', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        ]),
      },
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(result.insights.length).toBeGreaterThan(0);
    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['GOOGLE:ext-google', 'META:ext-meta'],
    });
  });

  it('ignores an outdated stored result when live accounts are connected but no report history exists yet', async () => {
    mockedPrisma.reportRun.findFirst.mockResolvedValue(null as any);
    mockBootstrapReportHistoryIfNeeded.mockResolvedValue(false);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-meta',
        name: 'Meta Account',
        externalAccountId: 'ext-meta',
        currency: 'EUR',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([] as any);
    const storage = makeOutdatedStorage();

    const service = new InsightsService(mockedPrisma as any, undefined, undefined, new DailyInsightSnapshotService(storage), mockBootstrapReportHistoryIfNeeded);
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBootstrapReportHistoryIfNeeded).toHaveBeenCalledWith(testScope);
    expect(result.summary).not.toBe('outdated');
    expect(storage.upsert).toHaveBeenCalledTimes(1);
    expect(result.meta.latestDataDate).toBeNull();
    expect(result.insights).toEqual([]);
  });

  it('does not backfill non-retryable LinkedIn degraded campaign rows', async () => {
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-linkedin',
        name: 'LinkedIn Account',
        externalAccountId: 'ext-linkedin',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'LINKEDIN', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'LINKEDIN', accountId: 'ext-linkedin', accountName: 'LinkedIn Account', campaignId: 'linkedin-campaign', campaignName: 'LinkedIn Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        ]),
        metricRows: [
          {
            platform: 'LINKEDIN',
            accountId: 'ext-linkedin',
            accountName: 'LinkedIn Account',
            entityLevel: 'CAMPAIGN',
            entityId: 'linkedin-campaign',
            entityName: 'LinkedIn Campaign',
            entityType: linkedInCampaignMetricEntityType,
            campaignId: 'linkedin-campaign',
            campaignName: 'LinkedIn Campaign',
            status: 'ACTIVE',
            spend: 120,
            impressions: 12000,
            clicks: 60,
            ctr: 1,
            cpc: 2,
            cpm: 10,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('does not backfill degraded Meta campaign rows after a failed upgrade already settled them', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'CAMPAIGN',
            entityId: 'meta-campaign',
            entityName: 'Meta Campaign',
            entityType: degradedCampaignMetricEntityType,
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 120,
            impressions: 12000,
            clicks: 60,
            ctr: 1,
            cpc: 2,
            cpm: 10,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(result.insights.length).toBeGreaterThan(0);
    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('retries explicit fallback metric rows even when metric rows already exist', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'CAMPAIGN',
            entityId: 'meta-campaign',
            entityName: 'Meta Campaign',
            entityType: fallbackCampaignMetricEntityType,
            campaignId: 'meta-campaign',
            campaignName: 'Meta Campaign',
            status: 'ACTIVE',
            spend: 120,
            impressions: 12000,
            clicks: 60,
            ctr: 1,
            cpc: 2,
            cpm: 10,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(mockBackfillMissingMetricRows).toHaveBeenCalledWith({
      runIds: expect.any(Array),
      accountKeys: ['GOOGLE:ext-google', 'META:ext-meta'],
    });
  });

  it('does not backfill an incomplete rerun when an older same-day run is already the scoped winner', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => ({
        ...makeReportRun(`2026-04-0${index + 1}`, [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 45, impressions: 6500, clicks: 42, conversions: 4, revenue: 170 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-a1',
            entityName: 'Ad Set A1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
        ],
      })),
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 80, impressions: 9000, clicks: 55, conversions: 0, revenue: 0 },
        ], '2026-04-08T08:00:00.000Z'),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-a1',
            entityName: 'Ad Set A1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
        ],
      },
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
      ], '2026-04-08T12:00:00.000Z'),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      accountId: 'account-meta',
    });

    expect(result.insights.some((insight) => insight.entityName === 'Campaign B')).toBe(true);
    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('falls back to legacy campaign rows if automatic backfill fails', async () => {
    mockBackfillMissingMetricRows.mockRejectedValueOnce(new Error('backfill failed'));
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      makeReportRun('2026-04-01', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
      makeReportRun('2026-04-02', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
      makeReportRun('2026-04-03', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
      makeReportRun('2026-04-04', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
      makeReportRun('2026-04-05', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
      makeReportRun('2026-04-06', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
      makeReportRun('2026-04-07', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 }]),
      makeReportRun('2026-04-08', [{ platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 }]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
    });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(countHistoryReads()).toBe(1);
  });

  it('keeps the newest run that still has rows in the requested account scope', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 120, impressions: 12000, clicks: 60, conversions: 0, revenue: 0 },
      ], '2026-04-08T08:00:00.000Z'),
      makeReportRun('2026-04-08', [
        { platform: 'GOOGLE', accountId: 'ext-google', accountName: 'Google Account', campaignId: 'google-campaign', campaignName: 'Google Campaign', spend: 100, impressions: 9000, clicks: 55, conversions: 5, revenue: 220 },
      ], '2026-04-08T12:00:00.000Z'),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      accountId: 'account-meta',
      platform: 'meta',
    });

    expect(result.insights[0]?.type).toBe('traffic_without_results');
    expect(result.meta.selectedAccountId).toBe('account-meta');
  });

  it('keeps the richer same-day run when a newer rerun drops uncovered campaign fallback rows', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => ({
        ...makeReportRun(`2026-04-0${index + 1}`, [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 45, impressions: 6500, clicks: 42, conversions: 4, revenue: 170 },
        ]),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-a1',
            entityName: 'Ad Set A1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
        ],
      })),
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-b', campaignName: 'Campaign B', spend: 80, impressions: 9000, clicks: 55, conversions: 0, revenue: 0 },
        ], '2026-04-08T08:00:00.000Z'),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-a1',
            entityName: 'Ad Set A1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
        ],
      },
      {
        ...makeReportRun('2026-04-08', [
          { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'campaign-a', campaignName: 'Campaign A', spend: 40, impressions: 6000, clicks: 40, conversions: 4, revenue: 160 },
        ], '2026-04-08T12:00:00.000Z'),
        metricRows: [
          {
            platform: 'META',
            accountId: 'ext-meta',
            accountName: 'Meta Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'adset-a1',
            entityName: 'Ad Set A1',
            entityType: 'meta_ad_set',
            campaignId: 'campaign-a',
            campaignName: 'Campaign A',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
        ],
      },
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      accountId: 'account-meta',
    });

    expect(result.insights.some((insight) => insight.entityName === 'Campaign B')).toBe(true);
    expect(mockBackfillMissingMetricRows).not.toHaveBeenCalled();
  });

  it('returns additive user-facing metadata for ongoing insights', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 110, impressions: 11000, clicks: 58, conversions: 0, revenue: 0 },
      ]),
      makeReportRun('2026-04-09', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 110, impressions: 11000, clicks: 58, conversions: 0, revenue: 0 },
      ]),
      makeReportRun('2026-04-10', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 110, impressions: 11000, clicks: 58, conversions: 0, revenue: 0 },
      ]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      accountId: 'account-meta',
    });

    expect(result.insights[0]).toEqual(expect.objectContaining({
      type: 'traffic_without_results',
      entityLabel: 'campaign',
      entityName: 'Meta Campaign',
      currency: 'EUR',
      isOngoing: true,
      action: 'This has repeated. Review the funnel and reduce budget if it keeps slipping.',
      statusLabel: 'Spending without results',
    }));
    expect(result.insights[0]?.whatHappened).toContain('You are still spending €110 for 58 clicks and 0 conversions');
  });

  it('adds a marker-based correlation insight when a tracked change lines up with a significant shift', async () => {
    mockedPrisma.changeMarker.findMany.mockResolvedValue([
      {
        id: 'marker-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        accountId: 'ext-meta',
        platform: 'META',
        campaignId: 'meta-campaign',
        subcampaignId: null,
        date: new Date('2026-04-08T00:00:00.000Z'),
        type: 'UPDATED_CREATIVE',
        note: 'new angle',
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        updatedAt: new Date('2026-04-08T08:00:00.000Z'),
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => makeReportRun(`2026-04-0${index + 1}`, [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 80, impressions: 8000, clicks: 50, conversions: 4, revenue: 200 },
      ])),
      makeReportRun('2026-04-08', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 82, impressions: 8100, clicks: 50, conversions: 4, revenue: 200 },
      ]),
      makeReportRun('2026-04-09', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 100, impressions: 8200, clicks: 48, conversions: 1, revenue: 50 },
      ]),
      makeReportRun('2026-04-10', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 98, impressions: 8100, clicks: 47, conversions: 1, revenue: 45 },
      ]),
      makeReportRun('2026-04-11', [
        { platform: 'META', accountId: 'ext-meta', accountName: 'Meta Account', campaignId: 'meta-campaign', campaignName: 'Meta Campaign', spend: 95, impressions: 8000, clicks: 46, conversions: 1, revenue: 40 },
      ]),
    ] as any);

    const service = new InsightsService();
    const result = await service.getDailyInsights(testScope, {
      startDate: '2026-04-08',
      endDate: '2026-04-10',
      accountId: 'account-meta',
    });

    const markerInsightId = 'change_worsened:marker-1';
    expect(mockedPrisma.changeMarker.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
      }),
    }));
    expect(result.insights.some((insight) => (
      insight.id === markerInsightId
      || insight.narrative?.suppressedInsightIds.includes(markerInsightId)
    ))).toBe(true);
  });

  it('rejects non-positive or non-integer insight limits', async () => {
    const service = new InsightsService();

    await expect(service.getDailyInsights(testScope, { limit: 0 })).rejects.toThrow('Limit must be a positive integer');
    await expect(service.getDailyInsights(testScope, { limit: -1 })).rejects.toThrow('Limit must be a positive integer');
    await expect(service.getDailyInsights(testScope, { limit: 1.5 })).rejects.toThrow('Limit must be a positive integer');
  });
});
