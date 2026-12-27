jest.mock('../../../lib/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

import { ReportRunHistoryBackfillService } from './reportRunHistoryBackfillService';

function createHistoryStore() {
  const rows = new Map<string, any>();
  const conversionRows = new Map<string, any>();
  return {
    rows,
    conversionRows,
    service: {
      upsertDailyAdMetrics: jest.fn(async (items: any[]) => {
        items.forEach((item) => {
          const key = [item.workspaceId, item.platform, item.adAccountId, item.entityType, item.entityId, item.date].join('|');
          rows.set(key, { ...(rows.get(key) || {}), ...item });
        });
        return { upserted: items.length, skipped: 0 };
      }),
      upsertDailyConversionMetrics: jest.fn(async (items: any[]) => {
        items.forEach((item) => {
          const key = [item.workspaceId, item.platform, item.adAccountId, item.entityType, item.entityId, item.date, item.conversionEventName, item.attributionWindow].join('|');
          conversionRows.set(key, { ...(conversionRows.get(key) || {}), ...item });
        });
        return { upserted: items.length, skipped: 0 };
      }),
    },
  };
}

describe('ReportRunHistoryBackfillService', () => {
  it('requires workspace scope for user backfills unless a run is explicitly selected', async () => {
    const prismaClient = {
      reportRun: {
        findMany: jest.fn(),
      },
    };
    const service = new ReportRunHistoryBackfillService({} as any, prismaClient as any);

    await expect(service.backfill({ userId: 'user-1' })).rejects.toThrow(
      'workspaceId is required when backfilling report history by userId',
    );

    expect(prismaClient.reportRun.findMany).not.toHaveBeenCalled();
  });

  it('backfills single-day report rows idempotently', async () => {
    const historyStore = createHistoryStore();
    const reportRun = {
      id: 'run-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      status: 'SUCCESS',
      createdAt: new Date('2026-05-08T23:00:00.000Z'),
      periodStart: new Date('2026-05-08T00:00:00.000Z'),
      periodEnd: new Date('2026-05-08T23:59:59.999Z'),
      summary: {
        totalSpend: 100,
        conversionBreakdown: {
          totalConversions: 4,
          totalConversionValue: 300,
          breakdownAvailability: 'partial',
          breakdownNotes: [],
          unsupportedPlatforms: [],
          partialPlatforms: ['meta'],
          rows: [
            {
              platform: 'meta',
              accountId: 'act_123',
              accountName: 'Meta Main',
              campaignId: 'campaign-1',
              campaignName: 'Campaign 1',
              status: 'ACTIVE',
              conversionKey: 'purchase',
              conversionLabel: 'Purchase',
              sourceLabel: 'Meta Pixel',
              count: 4,
              value: 300,
              availability: 'partial',
              metadata: { attributionWindow: '7d_click' },
            },
          ],
        },
      },
      campaignRows: [
        {
          platform: 'META',
          accountId: 'act_123',
          accountName: 'Meta Main',
          campaignId: 'campaign-1',
          campaignName: 'Campaign 1',
          status: 'ACTIVE',
          objective: 'SALES',
          optimizationGoal: null,
          bidStrategy: 'LOWEST_COST',
          dailyBudgetMinor: 5000,
          lifetimeBudgetMinor: null,
          spend: 100,
          impressions: 1000,
          clicks: 50,
          ctr: 5,
          cpc: 2,
          cpm: 100,
          conversions: 4,
          cpa: 25,
          instagramFollows: null,
          costPerInstagramFollow: null,
          instagramProfileVisits: 10,
          costPerInstagramProfileVisit: 10,
          revenue: 300,
          roas: 3,
        },
      ],
      metricRows: [
        {
          platform: 'META',
          accountId: 'act_123',
          accountName: 'Meta Main',
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-1',
          entityName: 'Ad Set 1',
          entityType: 'adset',
          adSetId: 'adset-1',
          adSetName: 'Ad Set 1',
          campaignId: 'campaign-1',
          campaignName: 'Campaign 1',
          status: 'ACTIVE',
          objective: null,
          optimizationGoal: null,
          spend: 80,
          impressions: 800,
          clicks: 40,
          ctr: 5,
          cpc: 2,
          cpm: 100,
          conversions: 3,
          cpa: 26.67,
          instagramFollows: null,
          costPerInstagramFollow: null,
          instagramProfileVisits: null,
          costPerInstagramProfileVisit: null,
          revenue: 240,
          roas: 3,
        },
      ],
    };
    const prismaClient = {
      $transaction: (operation: (tx: unknown) => Promise<unknown>) => operation(prismaClient),
      adPulseDailyAdCoverage: { findMany: jest.fn().mockResolvedValue([]) },
      reportRun: {
        findMany: jest.fn().mockResolvedValue([reportRun]),
      },
      adAccount: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'account-1',
            externalAccountId: '123',
            platformConnection: { platform: 'META' },
          },
        ]),
      },
    };
    const service = new ReportRunHistoryBackfillService(historyStore.service as any, prismaClient as any);

    const firstResult = await service.backfill({ userId: 'user-1', workspaceId: 'workspace-1' });
    const secondResult = await service.backfill({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(firstResult).toEqual({ processedRuns: 1, skippedRuns: 0, rowsUpserted: 4, rowsSkipped: 0 });
    expect(secondResult).toEqual({ processedRuns: 1, skippedRuns: 0, rowsUpserted: 4, rowsSkipped: 0 });
    expect(historyStore.rows.size).toBe(3);
    expect(historyStore.conversionRows.size).toBe(1);
    expect(Array.from(historyStore.rows.values()).map((row) => row.entityType).sort()).toEqual(['account', 'adset', 'campaign']);
    expect(Array.from(historyStore.rows.values()).every((row) => row.adAccountId === '123')).toBe(true);
    expect(Array.from(historyStore.rows.values()).every((row) => row.workspaceId === 'workspace-1')).toBe(true);
    expect(Array.from(historyStore.rows.values()).find((row) => row.entityType === 'campaign')).toEqual(expect.objectContaining({
      bidStrategy: 'LOWEST_COST',
      budgetAmount: 50,
      budgetType: 'DAILY',
    }));
    expect(Array.from(historyStore.conversionRows.values())[0]).toEqual(expect.objectContaining({
      workspaceId: 'workspace-1',
      conversionEventName: 'purchase',
      attributionWindow: '7d_click',
      conversions: 4,
    }));
    expect(prismaClient.reportRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
      }),
    }));
  });
});
