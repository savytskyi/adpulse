import { ReportHistoryReader } from '../reportData/reportHistoryReader';
import { InsightsService } from './service';
import { DailyInsightSnapshotService } from './snapshotService';
import type { DailyInsightSnapshotRecord } from './snapshotRepository';
import type { DailyInsightsResponse } from './types';

function buildCachedResponse(): DailyInsightsResponse {
  const insights = [{
    id: 'insight-1',
    type: 'wasted_spend' as const,
    severity: 'critical' as const,
    score: 92,
    confidence: 0.88,
    platform: 'meta' as const,
    entityLevel: 'campaign' as const,
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Retargeting',
    accountId: 'account-1',
    accountName: 'Growth Account',
    externalAccountId: 'ext-1',
    priority: {
      score: 97,
      tier: 'fix_now' as const,
      tierLabel: 'Fix now',
      confidenceLevel: 'high' as const,
      confidenceLabel: 'High recommendation confidence',
      summary: 'High spend + no conversions',
      explanation: 'Priority is highest because spend is high, no conversions have landed yet, and the data behind this is strong.',
      reasons: ['High spend', 'No conversions', 'High recommendation confidence'],
      inputs: {
        spendBucket: 'high' as const,
        spendThresholds: {
          meaningful: 24,
          high: 40,
          veryHigh: 80,
        },
        spendWeight: 16,
        resultSignal: 'No conversions',
        trendSignal: null,
        confidenceWeight: 12,
        readiness: null,
        evidenceStrength: null,
        isLearning: false,
        isOngoing: false,
      },
    },
    whatHappened: 'You spent 120 and got 0 conversions.',
    why: 'People clicked, but none turned into results.',
    action: 'Pause this campaign.',
  }];

  return {
    range: { start: '2026-04-10', end: '2026-04-10' },
    summary: 'Pause the retargeting campaign.',
    brief: 'Pause the retargeting campaign.',
    interpretation: {
      funnelType: 'directResponse',
      funnelTypeLabel: 'Direct response',
      primaryKpi: 'purchase',
      primaryKpiLabel: 'Purchase',
      narrative: 'This account is optimized for direct response.',
      detail: 'Primary KPI is purchase.',
      delayedMonetization: false,
      audienceBuildingMode: false,
      engagementSignalsCountAsSuccess: false,
      creativeFatigueSensitive: false,
    },
    insights,
    groupedBySeverity: {
      critical: insights,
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
    },
  };
}

function buildPrismaMock() {
  return {
    user: { findUnique: jest.fn(async () => ({ preferredCurrency: 'USD' })) },
    reportConfig: {
      findUnique: jest.fn(async () => null),
    },
    adAccount: {
      findMany: jest.fn(async () => ([{
        id: 'account-1',
        name: 'Growth Account',
        externalAccountId: 'ext-1',
        currency: 'USD',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
        isSelected: false,
        status: 'ACTIVE',
      }])),
    },
    reportRun: {
      findMany: jest.fn(async () => []),
    },
    changeMarker: {
      findMany: jest.fn(async () => []),
    },
  };
}

describe('InsightsService', () => {
  it('reuses a filtered result only while history, reporting currency and configuration match', async () => {
    const prismaMock = buildPrismaMock();
    const row = {
      platform: 'META', accountId: 'ext-1', accountName: 'Growth Account',
      campaignId: 'campaign-1', campaignName: 'Retargeting', status: 'ACTIVE',
      spend: 120, impressions: 1200, clicks: 120, conversions: 0, revenue: 0,
    };
    prismaMock.reportRun.findMany.mockResolvedValue([{
      id: 'daily-1',
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      createdAt: new Date('2026-04-11T00:00:00.000Z'),
      summary: { currency: 'USD' },
      campaignRows: [row],
      metricRows: [],
    }] as any);

    const stored = new Map<string, DailyInsightSnapshotRecord>();
    const storage = {
      findByScope: jest.fn(async (_scope, key) => stored.get(key) || null),
      upsert: jest.fn(async (_scope, key, range, payload) => {
        stored.set(key, {
          id: key, userId: 'user-1', scopeKey: key, range,
          payload: JSON.parse(JSON.stringify(payload)), createdAt: '', updatedAt: '',
        });
      }),
    };
    const getRates = jest.fn(async () => new Map([['2026-04-10:USD:EUR', 0.9]]));
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn() } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      new DailyInsightSnapshotService(storage),
      jest.fn(async () => false),
      { getRates },
    );
    const load = (input = {}) => service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10', endDate: '2026-04-11', accountIds: ['account-1'],
      allowReadMaintenance: false, ...input,
    });

    const first = await load();
    expect(first.provenance).toMatchObject({
      workspaceId: 'workspace-1', accountIds: ['account-1'], currency: 'USD',
      timezone: 'UTC', completeness: 'partial',
      warnings: expect.arrayContaining([expect.stringContaining('1 of 2 account-days')]),
    });
    const cached = await load();
    expect(cached).toEqual(first);
    expect(cached).not.toHaveProperty('sourceRevision');
    expect(storage.upsert).toHaveBeenCalledTimes(1);

    // Change the selected history in place without replacing its run or timestamp.
    row.conversions = 8;
    row.revenue = 360;
    const corrected = await load();
    expect(corrected.insights).not.toEqual(first.insights);
    expect(storage.upsert).toHaveBeenCalledTimes(2);
    expect(await load()).toEqual(corrected);

    prismaMock.user.findUnique.mockResolvedValue({ preferredCurrency: 'EUR' });
    expect((await load()).provenance?.currency).toBe('EUR');
    prismaMock.reportConfig.findUnique.mockResolvedValue({ timezone: 'Europe/Ljubljana' } as any);
    expect((await load()).provenance?.timezone).toBe('Europe/Ljubljana');
    expect(storage.upsert).toHaveBeenCalledTimes(4);
    expect(stored.size).toBe(1);

    await load({ limit: 1 });
    expect(storage.upsert).toHaveBeenCalledTimes(4);
    expect(storage.findByScope).toHaveBeenCalledTimes(6);
  });

  it('returns a cached snapshot after checking the source data', async () => {
    const prismaMock = buildPrismaMock();
    const snapshotService = {
      get: jest.fn(async () => buildCachedResponse()),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(response.insights[0]).toEqual(expect.objectContaining({
      id: 'insight-1',
      externalAccountId: 'ext-1',
      confidenceProgression: expect.objectContaining({ current: 'strong' }),
      contextualInterpretation: expect.objectContaining({ status: 'poor' }),
      financialImpactEstimate: expect.objectContaining({ directionalOnly: false }),
      lifecycleStageLabel: 'Waste risk',
    }));
    expect(response.primaryRecommendation).toEqual(expect.objectContaining({
      id: 'insight-1',
      category: 'fix_now',
      action: 'pause',
    }));
    expect(response.globalRecommendation?.summary).toContain('Retargeting');
    expect(prismaMock.reportRun.findMany).toHaveBeenCalledTimes(1);
    expect(snapshotService.upsert).not.toHaveBeenCalled();
  });

  it('adds dynamic change memory to cached insight responses', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.adAccount.findMany.mockResolvedValue([{
      id: 'account-1',
      name: 'Growth Account',
      externalAccountId: 'ext-1',
      currency: 'USD',
      timezone: 'UTC',
      platformConnection: { platform: 'META', status: 'CONNECTED' },
      isSelected: false,
      status: 'ACTIVE',
    }] as any);
    prismaMock.changeMarker.findMany.mockResolvedValue([{
      id: 'marker-landing',
      accountId: 'ext-1',
      platform: 'META',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-08T00:00:00.000Z'),
      type: 'CHANGED_LANDING_PAGE',
      note: 'Checkout test',
      createdAt: new Date('2026-04-08T08:00:00.000Z'),
      updatedAt: new Date('2026-04-08T08:00:00.000Z'),
    }] as any);
    const changeMarkerEvaluationService = {
      evaluateMarkers: jest.fn(async () => new Map([[
        'marker-landing',
        {
          markerId: 'marker-landing',
          status: 'worsened',
          summary: 'Conversion rate fell after this landing page change.',
          beforeMetrics: { spend: 50, impressions: 1000, clicks: 100, ctr: 10, cpc: 0.5, conversions: 5, conversionRate: 5, cpa: 10, revenue: 100, roas: 2 },
          afterMetrics: { spend: 50, impressions: 1000, clicks: 100, ctr: 10, cpc: 0.5, conversions: 0, conversionRate: 0, cpa: null, revenue: 0, roas: 0 },
          windowDays: 3,
          beforeDays: 3,
          afterDays: 3,
          usesPartialData: false,
          overlappingMarkerCount: 0,
          confidence: 0.74,
        },
      ]])),
    };
    const snapshotService = {
      get: jest.fn(async () => buildCachedResponse()),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      changeMarkerEvaluationService as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      accountScopeKeys: ['meta:ext-1'],
    });

    expect(prismaMock.reportRun.findMany).toHaveBeenCalledTimes(1);
    expect(snapshotService.upsert).not.toHaveBeenCalled();
    expect(response.insights[0]?.relatedChanges).toEqual([
      expect.objectContaining({
        markerId: 'marker-landing',
        status: 'worsened',
        relationship: 'supports_current_signal',
      }),
    ]);
    expect(response.insights[0]?.why).toContain('Performance weakened after the landing page change');
    expect(response.accountDecisionSummary?.accountNarrative).toContain('Performance weakened after the landing page change');
  });

  it('does not reuse an observed-goal snapshot when it no longer matches the saved config goal', async () => {
    const cachedResponse = buildCachedResponse();
    cachedResponse.interpretation = {
      funnelType: 'audienceGrowth',
      funnelTypeLabel: 'Audience growth / creator / infobiz',
      primaryKpi: 'audienceGrowth',
      primaryKpiLabel: 'Audience growth',
      narrative: 'This account is currently behaving like an audience-growth funnel.',
      detail: 'Primary visible KPI: profile visits / audience efficiency.',
      delayedMonetization: true,
      audienceBuildingMode: true,
      engagementSignalsCountAsSuccess: true,
      creativeFatigueSensitive: true,
      observedGoalType: 'audience_growth',
      attributionQuality: 'weak',
      primaryVisibleKpi: 'profile visits / audience efficiency',
    };
    const prismaMock = buildPrismaMock();
    prismaMock.reportConfig.findUnique.mockResolvedValue({
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
      timezone: 'UTC',
      includedPlatforms: [],
      includedAccountIds: [],
    } as any);
    const snapshotService = {
      get: jest.fn(async () => cachedResponse),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(prismaMock.reportRun.findMany).toHaveBeenCalled();
    expect(response.interpretation).toEqual(expect.objectContaining({
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    }));
    expect(response.summary).not.toBe(cachedResponse.summary);
  });

  it('removes stale cached paused campaigns before returning snapshots', async () => {
    const cachedResponse = buildCachedResponse();
    cachedResponse.summary = 'Retargeting needs attention first.';
    cachedResponse.brief = cachedResponse.summary;
    cachedResponse.overview = {
      evaluatedCampaigns: 1,
      fixNow: 1,
      opportunities: 0,
      watch: 0,
      learning: 0,
      stable: 0,
    };
    cachedResponse.insights[0] = {
      ...cachedResponse.insights[0],
      action: 'Already paused; monitor residual delivery and attribution instead of turning it off again.',
      context: {
        primaryGoal: 'profit',
        funnelType: 'ecommerce',
        attributionQuality: 'partial',
        lifecycleStage: 'declining',
        spendTier: 'medium',
        evidenceQuality: 'strong',
        recommendationStrengthCap: 'action',
        deliveryStatus: 'paused',
      },
      priorityGroup: 'fix_now',
    };
    const prismaMock = buildPrismaMock();
    const snapshotService = {
      get: jest.fn(async () => cachedResponse),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(response.insights).toEqual([]);
    expect(response.overview?.evaluatedCampaigns).toBe(0);
    expect(response.overview?.fixNow).toBe(0);
    expect(response.overview?.watch).toBe(0);
    expect(response.summary).toBe('No active campaign activity landed in this range.');
    expect(response.globalRecommendation?.summary).not.toMatch(/Retargeting|Pause/i);
    expect(response.primaryRecommendation).toBeNull();
    expect(prismaMock.reportRun.findMany).toHaveBeenCalledTimes(1);
  });

  it('keeps cached overview counts aligned when duplicate same-entity insights are merged', async () => {
    const cachedResponse = buildCachedResponse();
    cachedResponse.insights = [
      cachedResponse.insights[0],
      {
        ...cachedResponse.insights[0],
        id: 'insight-duplicate-cost',
        type: 'cost_increase',
        severity: 'high',
        score: 74,
        confidence: 0.72,
        priority: undefined,
        whatHappened: 'Each click is costing more than usual.',
        why: 'Costs rose, but results did not improve with them.',
        action: 'Reduce bids on this campaign.',
      },
    ];
    cachedResponse.groupedBySeverity = {
      critical: [cachedResponse.insights[0]],
      high: [cachedResponse.insights[1]],
      medium: [],
      low: [],
    };
    cachedResponse.overview = {
      evaluatedCampaigns: 2,
      fixNow: 2,
      opportunities: 0,
      watch: 0,
      learning: 0,
      stable: 0,
    };
    cachedResponse.meta.returnedInsights = 2;
    const prismaMock = buildPrismaMock();
    const snapshotService = {
      get: jest.fn(async () => cachedResponse),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(response.insights).toHaveLength(1);
    expect(response.insights[0]?.id).toBe('insight-1');
    expect(response.insights[0]?.narrative?.suppressedInsightIds).toEqual(['insight-duplicate-cost']);
    expect(response.overview).toEqual(expect.objectContaining({
      evaluatedCampaigns: 1,
      fixNow: 1,
    }));
    expect(response.meta.returnedInsights).toBe(1);
  });

  it('keys platform snapshots by active connected account scope', async () => {
    const prismaMock = buildPrismaMock();
    const snapshotService = {
      get: jest.fn(async () => buildCachedResponse()),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'meta',
    });

    expect(snapshotService.get).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { start: '2026-04-10', end: '2026-04-10' },
      expect.objectContaining({
        accountScopeKeys: ['meta:ext-1'],
        platform: 'meta',
      }),
      expect.any(String),
    );
    expect(prismaMock.reportRun.findMany).toHaveBeenCalledTimes(1);
  });

  it('rejects requested accounts that are no longer active on a connected platform', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.adAccount.findMany.mockResolvedValue([
      {
        id: 'old-account',
        name: 'Old Account',
        externalAccountId: 'old-ext',
        currency: 'USD',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
        isSelected: true,
        status: 'DISABLED',
      },
    ] as any);
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      { get: jest.fn(async () => null), upsert: jest.fn(async () => undefined) } as any,
      jest.fn(async () => false),
    );

    await expect(service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      accountIds: ['old-account'],
    })).rejects.toThrow('Ad account not found');
  });

  it('does not reuse stale platform data when the requested platform has no active connected accounts', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.adAccount.findMany.mockResolvedValue([
      {
        id: 'old-meta-account',
        name: 'Old Meta Account',
        externalAccountId: 'old-meta-ext',
        currency: 'USD',
        platformConnection: { platform: 'META', status: 'DISCONNECTED' },
        isSelected: false,
        status: 'DISABLED',
      },
      {
        id: 'google-account',
        name: 'Google Account',
        externalAccountId: 'google-ext',
        currency: 'USD',
        platformConnection: { platform: 'GOOGLE', status: 'CONNECTED' },
        isSelected: true,
        status: 'ACTIVE',
      },
    ] as any);
    prismaMock.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-1',
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-10T23:59:59.999Z'),
        createdAt: new Date('2026-04-11T00:00:00.000Z'),
        campaignRows: [{
          platform: 'META',
          accountId: 'old-meta-ext',
          accountName: 'Old Meta Account',
          campaignId: 'campaign-1',
          campaignName: 'Old Campaign',
          status: 'ACTIVE',
          spend: 120,
          impressions: 1000,
          clicks: 100,
          conversions: 0,
          revenue: 0,
        }],
        metricRows: [],
      },
    ] as any);
    const snapshotService = {
      get: jest.fn(async (_userId, _range, scope) => (
        scope.accountScopeKeys?.includes('__empty_account_scope__') ? null : buildCachedResponse()
      )),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'meta',
    });

    expect(snapshotService.get).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { start: '2026-04-10', end: '2026-04-10' },
      expect.objectContaining({
        accountScopeKeys: ['__empty_account_scope__'],
        platform: 'meta',
      }),
      expect.any(String),
    );
    expect(response.insights).toEqual([]);
  });

  it('filters old report rows after a platform reconnects to a different active account', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.adAccount.findMany.mockResolvedValue([
      {
        id: 'new-meta-account',
        name: 'New Meta Account',
        externalAccountId: 'new-meta-ext',
        currency: 'USD',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
        isSelected: true,
        status: 'ACTIVE',
      },
    ] as any);
    prismaMock.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-1',
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-10T23:59:59.999Z'),
        createdAt: new Date('2026-04-11T00:00:00.000Z'),
        campaignRows: [{
          platform: 'META',
          accountId: 'old-meta-ext',
          accountName: 'Old Meta Account',
          campaignId: 'campaign-1',
          campaignName: 'Old Campaign',
          status: 'ACTIVE',
          spend: 120,
          impressions: 1000,
          clicks: 100,
          conversions: 0,
          revenue: 0,
        }],
        metricRows: [],
      },
    ] as any);
    const snapshotService = {
      get: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'meta',
    });

    expect(snapshotService.get).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { start: '2026-04-10', end: '2026-04-10' },
      expect.objectContaining({
        accountScopeKeys: ['meta:new-meta-ext'],
        platform: 'meta',
      }),
      expect.any(String),
    );
    expect(response.insights).toEqual([]);
    expect(response.meta.availableDataDays).toBe(0);
  });

  it('does not use other live accounts when the saved report account is gone', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.reportConfig.findUnique.mockResolvedValue({
      includedPlatforms: ['META'],
      includedAccountIds: ['old-meta-account'],
    } as any);
    prismaMock.adAccount.findMany.mockResolvedValue([
      {
        id: 'new-meta-account',
        name: 'New Meta Account',
        externalAccountId: 'new-meta-ext',
        currency: 'USD',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
        isSelected: true,
        status: 'ACTIVE',
      },
    ] as any);
    prismaMock.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-1',
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-10T23:59:59.999Z'),
        createdAt: new Date('2026-04-11T00:00:00.000Z'),
        campaignRows: [{
          platform: 'META',
          accountId: 'old-meta-ext',
          accountName: 'Old Meta Account',
          campaignId: 'campaign-1',
          campaignName: 'Old Campaign',
          status: 'ACTIVE',
          spend: 120,
          impressions: 1000,
          clicks: 100,
          conversions: 0,
          revenue: 0,
        }],
        metricRows: [],
      },
    ] as any);
    const snapshotService = {
      get: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(snapshotService.upsert).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { start: '2026-04-10', end: '2026-04-10' },
      expect.objectContaining({
        accountScopeKeys: ['__empty_account_scope__'],
      }),
      expect.any(Object),
      expect.any(String),
    );
    expect(response.insights).toEqual([]);
    expect(response.meta.availableDataDays).toBe(0);
  });

  it('does not use other platforms when the saved report platform has no account', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.reportConfig.findUnique.mockResolvedValue({
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
    } as any);
    prismaMock.adAccount.findMany.mockResolvedValue([
      {
        id: 'new-meta-account',
        name: 'New Meta Account',
        externalAccountId: 'new-meta-ext',
        currency: 'USD',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
        isSelected: true,
        status: 'ACTIVE',
      },
    ] as any);
    prismaMock.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-1',
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-10T23:59:59.999Z'),
        createdAt: new Date('2026-04-11T00:00:00.000Z'),
        campaignRows: [{
          platform: 'META',
          accountId: 'new-meta-ext',
          accountName: 'New Meta Account',
          campaignId: 'campaign-1',
          campaignName: 'Meta Campaign',
          status: 'ACTIVE',
          spend: 120,
          impressions: 1000,
          clicks: 100,
          conversions: 0,
          revenue: 0,
        }],
        metricRows: [],
      },
    ] as any);
    const snapshotService = {
      get: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(snapshotService.upsert).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { start: '2026-04-10', end: '2026-04-10' },
      expect.objectContaining({
        accountScopeKeys: ['__empty_account_scope__'],
      }),
      expect.any(Object),
      expect.any(String),
    );
    expect(response.meta.availableDataDays).toBe(0);
  });

  it('ignores explicit account scope keys for accounts that are no longer active and connected', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.adAccount.findMany.mockResolvedValue([
      {
        id: 'old-meta-account',
        name: 'Old Meta Account',
        externalAccountId: 'old-meta-ext',
        currency: 'USD',
        platformConnection: { platform: 'META', status: 'DISCONNECTED' },
        isSelected: false,
        status: 'DISABLED',
      },
    ] as any);
    prismaMock.reportRun.findMany.mockResolvedValue([
      {
        id: 'run-1',
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-10T23:59:59.999Z'),
        createdAt: new Date('2026-04-11T00:00:00.000Z'),
        campaignRows: [{
          platform: 'META',
          accountId: 'old-meta-ext',
          accountName: 'Old Meta Account',
          campaignId: 'campaign-1',
          campaignName: 'Old Campaign',
          status: 'ACTIVE',
          spend: 120,
          impressions: 1000,
          clicks: 100,
          conversions: 0,
          revenue: 0,
        }],
        metricRows: [],
      },
    ] as any);
    const snapshotService = {
      get: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      accountScopeKeys: ['meta:old-meta-ext'],
    });

    expect(snapshotService.get).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { start: '2026-04-10', end: '2026-04-10' },
      expect.objectContaining({
        accountScopeKeys: ['__empty_account_scope__'],
      }),
      expect.any(String),
    );
    expect(response.insights).toEqual([]);
  });

  it('recomputes missing priority inputs on cached snapshots from older formats', async () => {
    const prismaMock = buildPrismaMock();
    const legacyCachedResponse = buildCachedResponse();
    legacyCachedResponse.insights = legacyCachedResponse.insights.map((insight) => ({
      ...insight,
      metrics: {
        spend: {
          current: 120,
          baseline: 70,
          deltaPercentage: 71.4,
          comparison: 'previous_window',
        },
        conversions: {
          current: 0,
          baseline: 3,
          deltaPercentage: -100,
          comparison: 'previous_window',
        },
      },
      priority: insight.priority
        ? {
            ...insight.priority,
            inputs: undefined,
          }
        : insight.priority,
    }));
    legacyCachedResponse.groupedBySeverity = {
      critical: legacyCachedResponse.insights,
      high: [],
      medium: [],
      low: [],
    };
    const snapshotService = {
      get: jest.fn(async () => legacyCachedResponse),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(response.insights[0]?.priority?.inputs).toEqual(expect.objectContaining({
      spendBucket: 'high',
      spendWeight: expect.any(Number),
      resultSignal: 'No conversions',
    }));
    expect(prismaMock.reportRun.findMany).toHaveBeenCalledTimes(1);
    expect(snapshotService.upsert).not.toHaveBeenCalled();
  });

  it('persists a freshly generated response when no snapshot exists', async () => {
    const prismaMock = buildPrismaMock();
    const snapshotService = {
      get: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(response.summary).toBe('No fresh ad activity landed in this range yet.');
    expect(response.insights).toEqual([]);
    expect(prismaMock.reportRun.findMany).toHaveBeenCalledTimes(1);
    expect(snapshotService.upsert).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { start: '2026-04-10', end: '2026-04-10' },
      {
        accountId: undefined,
        accountIds: undefined,
        accountScopeKeys: ['__empty_account_scope__'],
        platform: undefined,
        platforms: undefined,
      },
      response,
      expect.any(String),
    );
  });

  it('uses campaign row status over stale metric row status before building recommendations', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.user.findUnique.mockResolvedValue({ preferredCurrency: 'EUR' });
    prismaMock.adAccount.findMany.mockResolvedValue([{
      id: 'account-1',
      name: 'Growth Account',
      externalAccountId: 'ext-1',
      currency: 'EUR',
      platformConnection: { platform: 'META', status: 'CONNECTED' },
      isSelected: true,
      status: 'ACTIVE',
    }] as any);
    const buildRun = (day: number, status: string, metricStatus: string, spend: number, clicks: number, conversions: number, revenue: number) => {
      const date = `2026-04-${String(day).padStart(2, '0')}`;

      return {
        id: `run-${day}`,
        periodStart: new Date(`${date}T00:00:00.000Z`),
        periodEnd: new Date(`${date}T23:59:59.999Z`),
        createdAt: new Date(`${date}T23:59:59.999Z`),
        campaignRows: [{
          platform: 'META',
          accountId: 'ext-1',
          accountName: 'Growth Account',
          campaignId: 'campaign-1',
          campaignName: 'Main Campaign',
          status,
          spend,
          impressions: 12000,
          clicks,
          conversions,
          revenue,
        }],
        metricRows: [{
          platform: 'META',
          accountId: 'ext-1',
          accountName: 'Growth Account',
          entityLevel: 'CAMPAIGN',
          entityId: 'campaign-1',
          entityName: 'Main Campaign',
          entityType: 'campaign',
          adSetId: null,
          adSetName: null,
          campaignId: 'campaign-1',
          campaignName: 'Main Campaign',
          status: metricStatus,
          spend,
          impressions: 12000,
          clicks,
          conversions,
          revenue,
        }],
      };
    };
    prismaMock.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => buildRun(index + 1, 'ACTIVE', 'ACTIVE', 100, 100, 10, 400)),
      buildRun(8, 'PAUSED', 'ACTIVE', 100, 82, 5, 180),
      buildRun(9, 'PAUSED', 'ACTIVE', 100, 80, 4, 150),
      buildRun(10, 'PAUSED', 'ACTIVE', 100, 78, 3, 120),
    ] as any);
    const snapshotService = {
      get: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-08',
      endDate: '2026-04-10',
      debug: true,
    });

    expect(response.insights).toEqual([]);
    expect(response.summary).toBe('No active campaign activity landed in this range.');
    expect(response.overview?.evaluatedCampaigns).toBe(0);
    expect(response.overview?.fixNow).toBe(0);
    expect(response.globalRecommendation?.summary || '').not.toMatch(/\bPause Main Campaign\b/i);
  });

  it('bypasses snapshot reads and writes in debug mode', async () => {
    const prismaMock = buildPrismaMock();
    const snapshotService = {
      get: jest.fn(async () => buildCachedResponse()),
      upsert: jest.fn(async () => undefined),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      { evaluateMarkers: jest.fn(async () => new Map()) } as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      debug: true,
    });

    expect(snapshotService.get).not.toHaveBeenCalled();
    expect(snapshotService.upsert).not.toHaveBeenCalled();
    expect(prismaMock.reportRun.findMany).toHaveBeenCalledTimes(1);
  });

  it('merges evaluated change markers into the response when marker metrics show a relevant outcome', async () => {
    const prismaMock = buildPrismaMock();
    prismaMock.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        name: 'Growth Account',
        externalAccountId: 'ext-1',
        currency: 'USD',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: {
          platform: 'META',
          status: 'CONNECTED',
        },
      },
    ] as any);
    prismaMock.changeMarker.findMany.mockResolvedValue([
      {
        id: 'marker-1',
        userId: 'user-1',
        accountId: 'ext-1',
        platform: 'META',
        campaignId: null,
        subcampaignId: null,
        date: new Date('2026-04-07T00:00:00.000Z'),
        type: 'INCREASED_BUDGET',
        note: 'Weekend scale',
        createdAt: new Date('2026-04-10T08:00:00.000Z'),
      },
    ] as any);
    const snapshotService = {
      get: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const changeMarkerEvaluationService = {
      evaluateMarkers: jest.fn(async () => new Map([[
        'marker-1',
        {
          markerId: 'marker-1',
          status: 'improved',
          summary: 'Spend increased while conversions stayed flat.',
          beforeMetrics: { spend: 50, impressions: 1000, clicks: 100, ctr: 10, cpc: 0.5, conversions: 5, cpa: 10, revenue: 100, roas: 2 },
          afterMetrics: { spend: 80, impressions: 1000, clicks: 100, ctr: 10, cpc: 0.8, conversions: 5, cpa: 16, revenue: 100, roas: 1.25 },
          windowDays: 3,
          confidence: 0.68,
        },
      ]])),
    };
    const service = new InsightsService(
      prismaMock as any,
      { backfillMissingMetricRows: jest.fn(async () => undefined) } as any,
      changeMarkerEvaluationService as any,
      snapshotService as any,
      jest.fn(async () => false),
    );

    const response = await service.getDailyInsights({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      debug: true,
    });

    expect(changeMarkerEvaluationService.evaluateMarkers).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, [
      expect.objectContaining({
        id: 'marker-1',
        accountId: 'ext-1',
        platform: 'meta',
        type: 'increased_budget',
      }),
    ], { history: expect.any(ReportHistoryReader) });
    expect(prismaMock.changeMarker.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        date: expect.objectContaining({
          gte: new Date('2026-04-03T00:00:00.000Z'),
          lte: new Date('2026-04-10T23:59:59.999Z'),
        }),
      }),
    }));
    expect(response.insights).toEqual([
      expect.objectContaining({
        id: 'change_improved:marker-1',
        type: 'change_improved',
        accountId: 'account-1',
        accountName: 'Growth Account',
        externalAccountId: 'ext-1',
        platform: 'meta',
        observedAt: '2026-04-07',
        whatHappened: 'Spend increased while conversions stayed flat.',
      }),
    ]);
  });
});
