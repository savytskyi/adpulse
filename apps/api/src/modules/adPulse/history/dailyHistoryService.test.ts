import { DailyHistoryService, calculateDailyAdDerivedMetrics } from './dailyHistoryService';

function createFakePrisma() {
  const adMetrics = new Map<string, any>();
  const conversionMetrics = new Map<string, any>();
  const syncStates = new Map<string, any>();
  const socialRows: any[] = [];
  const telegramRows: any[] = [];

  const adKey = (where: any) => {
    const key = where.workspaceId_platform_adAccountId_entityType_entityId_date;
    return [key.workspaceId, key.platform, key.adAccountId, key.entityType, key.entityId, key.date.toISOString()].join('|');
  };
  const syncKey = (where: any) => {
    const key = where.workspaceId_sourceType_source_connectionId_accountId;
    return [key.workspaceId, key.sourceType, key.source, key.connectionId, key.accountId].join('|');
  };
  const conversionKey = (where: any) => {
    const key = where.workspaceId_platform_adAccountId_entityType_entityId_date_conversionEventName_attributionWindow;
    return [key.workspaceId, key.platform, key.adAccountId, key.entityType, key.entityId, key.date.toISOString(), key.conversionEventName, key.attributionWindow].join('|');
  };
  const applyPrismaUpdate = (existing: any, update: any) => ({
    ...existing,
    ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)),
  });

  return {
    adMetrics,
    conversionMetrics,
    syncStates,
    socialRows,
    telegramRows,
    client: {
      adPulseDailyAdMetric: {
        upsert: jest.fn(async ({ where, update, create }: any) => {
          const key = adKey(where);
          const next = adMetrics.has(key)
            ? applyPrismaUpdate(adMetrics.get(key), update)
            : { id: `ad-${adMetrics.size + 1}`, ...create };
          adMetrics.set(key, next);
          return next;
        }),
      },
      adPulseDailyConversionMetric: {
        upsert: jest.fn(async ({ where, update, create }: any) => {
          const key = conversionKey(where);
          const next = conversionMetrics.has(key)
            ? applyPrismaUpdate(conversionMetrics.get(key), update)
            : { id: `conversion-${conversionMetrics.size + 1}`, ...create };
          conversionMetrics.set(key, next);
          return next;
        }),
      },
      socialAudienceDailyMetric: {
        upsert: jest.fn(),
        findMany: jest.fn(async () => socialRows),
      },
      telegramDailyAggregate: {
        findMany: jest.fn(async () => telegramRows),
      },
      adPulseDailyPaymentMetric: {
        upsert: jest.fn(),
      },
      adPulseDailySyncState: {
        findUnique: jest.fn(async ({ where }: any) => syncStates.get(syncKey(where)) || null),
        upsert: jest.fn(async ({ where, update, create }: any) => {
          const key = syncKey(where);
          const next = syncStates.has(key)
            ? { ...syncStates.get(key), ...update }
            : { id: `sync-${syncStates.size + 1}`, ...create };
          syncStates.set(key, next);
          return next;
        }),
      },
    },
  };
}

describe('DailyHistoryService', () => {
  it('upserts one daily ad row per canonical key and updates existing rows', async () => {
    const fakePrisma = createFakePrisma();
    const service = new DailyHistoryService(fakePrisma.client as any);

    await service.upsertDailyAdMetrics([{ 
      userId: 'user-1',
      workspaceId: 'workspace-1',
      platform: 'meta',
      adAccountId: 'account-1',
      externalAccountId: 'act-1',
      entityType: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1',
      date: '2026-05-08',
      bidStrategy: 'LOWEST_COST',
      budgetAmount: 50,
      budgetType: 'DAILY',
      optimizationGoal: 'PURCHASES',
      attributionWindow: '7d_click',
      finalUrl: 'https://example.com/?utm_source=meta',
      utmSource: 'meta',
      spend: 100,
      impressions: 500,
      clicks: 50,
      conversions: 5,
      revenue: 500,
    }]);

    await service.upsertDailyAdMetrics([{ 
      userId: 'user-1',
      workspaceId: 'workspace-1',
      platform: 'meta',
      adAccountId: 'account-1',
      externalAccountId: 'act-1',
      entityType: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1 updated',
      date: '2026-05-08',
      spend: 200,
      impressions: 0,
      clicks: 0,
      conversions: 0,
      revenue: 0,
    }]);

    expect(fakePrisma.adMetrics.size).toBe(1);
    const stored = Array.from(fakePrisma.adMetrics.values())[0];
    expect(stored.entityName).toBe('Campaign 1 updated');
    expect(stored.spend).toBe(200);
    expect(stored.ctr).toBeNull();
    expect(stored.cpc).toBeNull();
    expect(stored.cpm).toBeNull();
    expect(stored.cpa).toBeNull();
    expect(stored.bidStrategy).toBe('LOWEST_COST');
    expect(stored.budgetAmount).toBe(50);
    expect(stored.optimizationGoal).toBe('PURCHASES');
    expect(stored.utmSource).toBe('meta');
  });

  it('keeps same-owner daily ad rows separate by workspace', async () => {
    const fakePrisma = createFakePrisma();
    const service = new DailyHistoryService(fakePrisma.client as any);

    await service.upsertDailyAdMetrics([
      {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        platform: 'meta',
        adAccountId: 'account-1',
        externalAccountId: 'act-1',
        entityType: 'campaign',
        entityId: 'campaign-1',
        date: '2026-05-08',
        spend: 100,
      },
      {
        userId: 'user-1',
        workspaceId: 'workspace-2',
        platform: 'meta',
        adAccountId: 'account-1',
        externalAccountId: 'act-1',
        entityType: 'campaign',
        entityId: 'campaign-1',
        date: '2026-05-08',
        spend: 200,
      },
    ]);

    expect(fakePrisma.adMetrics.size).toBe(2);
    expect(Array.from(fakePrisma.adMetrics.values()).map((row) => row.workspaceId).sort()).toEqual(['workspace-1', 'workspace-2']);
  });

  it('stores daily conversion breakdown rows on stable event and attribution keys', async () => {
    const fakePrisma = createFakePrisma();
    const service = new DailyHistoryService(fakePrisma.client as any);

    await service.upsertDailyConversionMetrics([{
      userId: 'user-1',
      workspaceId: 'workspace-1',
      platform: 'meta',
      adAccountId: 'account-1',
      externalAccountId: 'act-1',
      entityType: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1',
      date: '2026-05-08',
      conversionEventName: 'offsite_conversion.fb_pixel_purchase',
      conversionEventLabel: 'Purchase',
      conversionSourceLabel: 'Meta Pixel',
      attributionWindow: '7d_click',
      conversions: 3,
      conversionValue: 300,
      rawMetrics: { metadata: { customConversionId: 'custom-1' } },
    }]);

    expect(fakePrisma.conversionMetrics.size).toBe(1);
    const stored = Array.from(fakePrisma.conversionMetrics.values())[0];
    expect(stored.conversionEventName).toBe('offsite_conversion.fb_pixel_purchase');
    expect(stored.attributionWindow).toBe('7d_click');
    expect(stored.conversions).toBe(3);
    expect(stored.rawPayload).toEqual(stored.rawMetrics);
  });

  it('reads social and Telegram aggregate audience rows through the canonical helper', async () => {
    const fakePrisma = createFakePrisma();
    fakePrisma.socialRows.push({
      userId: 'user-1',
      provider: 'INSTAGRAM',
      socialAudienceConnectionId: 'audience-1',
      externalAccountId: 'ig-1',
      date: new Date('2026-05-08T00:00:00.000Z'),
      timezone: 'UTC',
      audienceCountEndOfDay: 100,
      netNewAudience: 5,
      joins: 6,
      leaves: 1,
      impressions: null,
      views: null,
      profileViews: null,
      reach: null,
      engagements: null,
      rawMetrics: { source: 'instagram' },
      rawPayload: { provider: 'instagram' },
    });
    fakePrisma.telegramRows.push(
      {
        userId: 'user-1',
        telegramIntegrationId: 'telegram-1',
        telegramChatConnectionId: 'chat-1',
        date: new Date('2026-05-08T00:00:00.000Z'),
        metricKey: 'MEMBER_COUNT_TOTAL',
        metricValue: 250,
        dimensionKey: 'chat:1',
        dimensions: { telegramChatId: '-1001', chatType: 'channel' },
      },
      {
        userId: 'user-1',
        telegramIntegrationId: 'telegram-1',
        telegramChatConnectionId: 'chat-1',
        date: new Date('2026-05-08T00:00:00.000Z'),
        metricKey: 'ACQUIRED_USERS',
        metricValue: 12,
        dimensionKey: 'chat:1',
        dimensions: { telegramChatId: '-1001', chatType: 'channel' },
      },
      {
        userId: 'user-1',
        telegramIntegrationId: 'telegram-1',
        telegramChatConnectionId: 'chat-1',
        date: new Date('2026-05-08T00:00:00.000Z'),
        metricKey: 'OBSERVED_JOINS',
        metricValue: 2,
        dimensionKey: 'chat:1',
        dimensions: { telegramChatId: '-1001', chatType: 'channel' },
      },
    );
    const service = new DailyHistoryService(fakePrisma.client as any);

    const rows = await service.getDailyAudienceHistory({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      dateFrom: '2026-05-08',
      dateTo: '2026-05-08',
    });

    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.sourceTable === 'SocialAudienceDailyMetric')).toEqual(expect.objectContaining({
      provider: 'INSTAGRAM',
      audienceCountEndOfDay: 100,
    }));
    expect(rows.find((row) => row.sourceTable === 'TelegramDailyAggregate')).toEqual(expect.objectContaining({
      provider: 'TELEGRAM',
      audienceCountEndOfDay: 250,
      joins: 2,
      rawMetrics: expect.objectContaining({ dimensionKey: 'chat:1', metrics: expect.objectContaining({ ACQUIRED_USERS: 12 }) }),
    }));
  });

  it('skips daily audience metric rows without an explicit workspace id', async () => {
    const fakePrisma = createFakePrisma();
    const service = new DailyHistoryService(fakePrisma.client as any);

    const result = await service.upsertDailyAudienceMetrics([{
      userId: 'user-1',
      provider: 'instagram',
      connectionId: 'connection-1',
      audienceId: 'audience-1',
      date: '2026-05-08',
      followers: 100,
    } as any]);

    expect(result).toEqual({ upserted: 0, skipped: 1 });
    expect(fakePrisma.client.socialAudienceDailyMetric.upsert).not.toHaveBeenCalled();
  });

  it('calculates derived metrics and returns null for divide-by-zero cases', () => {
    expect(calculateDailyAdDerivedMetrics({
      spend: 100,
      impressions: 500,
      clicks: 50,
      conversions: 5,
      revenue: 500,
      conversionValue: 500,
    })).toEqual({
      ctr: 0.1,
      cpc: 2,
      cpm: 200,
      cpa: 20,
      roas: 5,
    });

    expect(calculateDailyAdDerivedMetrics({
      spend: 0,
      impressions: 0,
      clicks: 0,
      conversions: 0,
      revenue: 0,
      conversionValue: 0,
    })).toEqual({
      ctr: null,
      cpc: null,
      cpm: null,
      cpa: null,
      roas: null,
    });
  });

  it('records sync success and failure on the same safe sync-state key', async () => {
    const fakePrisma = createFakePrisma();
    const service = new DailyHistoryService(fakePrisma.client as any);

    await service.recordSyncSuccess({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      sourceType: 'ADS',
      source: 'Meta',
      connectionId: null,
      accountId: null,
      lastSyncedDate: '2026-05-08',
    });
    await service.recordSyncFailure({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      sourceType: 'ADS',
      source: 'meta',
      connectionId: null,
      accountId: null,
      error: new Error('provider failed'),
    });

    expect(fakePrisma.syncStates.size).toBe(1);
    const stored = Array.from(fakePrisma.syncStates.values())[0];
    expect(stored.lastSyncedDate.toISOString().slice(0, 10)).toBe('2026-05-08');
    expect(stored.lastSuccessfulSyncAt).toBeInstanceOf(Date);
    expect(stored.lastError).toBe('Provider history synchronization failed');
    expect(stored.lastErrorAt).toBeInstanceOf(Date);
  });
});
