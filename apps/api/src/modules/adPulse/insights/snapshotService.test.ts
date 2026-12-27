import { DailyInsightSnapshotService, dailyInsightSnapshotTestUtils } from './snapshotService';
import type { DailyInsightSnapshotRecord, DailyInsightSnapshotRepository } from './snapshotRepository';
import type { DailyInsightsResponse } from './types';

function buildResponse(overrides: Partial<DailyInsightsResponse> = {}): DailyInsightsResponse {
  const insights = overrides.insights || [
    {
      id: 'insight-1',
      type: 'wasted_spend',
      severity: 'critical',
      score: 90,
      confidence: 0.9,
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
    },
  ];

  return {
    range: { start: '2026-04-10', end: '2026-04-10' },
    summary: 'Pause the retargeting campaign.',
    brief: 'Pause the retargeting campaign.',
    insights,
    groupedBySeverity: {
      critical: insights.filter((insight) => insight.severity === 'critical'),
      high: insights.filter((insight) => insight.severity === 'high'),
      medium: insights.filter((insight) => insight.severity === 'medium'),
      low: insights.filter((insight) => insight.severity === 'low'),
    },
    meta: {
      selectedAccountId: null,
      selectedPlatform: null,
      returnedInsights: insights.length,
      evaluatedEntities: 1,
      availableDataDays: 1,
      latestDataDate: '2026-04-10',
    },
    ...overrides,
  };
}

describe('DailyInsightSnapshotService', () => {
  const tenantScope = { userId: 'user-1', workspaceId: 'workspace-1' };

  it('rehydrates grouped insights from stored payloads', async () => {
    const repository: DailyInsightSnapshotRepository = {
      findByScope: jest.fn(async () => ({
        id: 'snapshot-1',
        userId: 'user-1',
        scopeKey: 'all',
        range: { start: '2026-04-10', end: '2026-04-10' },
        payload: dailyInsightSnapshotTestUtils.stripGroupedInsights(buildResponse()),
        createdAt: '2026-04-11T08:00:00.000Z',
        updatedAt: '2026-04-11T08:00:00.000Z',
      } satisfies DailyInsightSnapshotRecord)),
      upsert: jest.fn(async () => undefined),
    };
    const service = new DailyInsightSnapshotService(repository);

    const response = await service.get(tenantScope, { start: '2026-04-10', end: '2026-04-10' });

    expect(response?.groupedBySeverity.critical).toHaveLength(1);
    expect(response?.groupedBySeverity.high).toEqual([]);
  });

  it('stores canonical scope keys and omits derived grouped data', async () => {
    const repository: DailyInsightSnapshotRepository = {
      findByScope: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new DailyInsightSnapshotService(repository);
    const response = buildResponse();

    await service.upsert(
      tenantScope,
      { start: '2026-04-10', end: '2026-04-10' },
      { platforms: ['google', 'meta'], accountIds: ['account-2', 'account-1'] },
      response,
    );

    expect(repository.upsert).toHaveBeenCalledWith(
      tenantScope,
      'v3|account:account-1,account-2|platform:google,meta',
      { start: '2026-04-10', end: '2026-04-10' },
      expect.not.objectContaining({ groupedBySeverity: expect.anything() }),
    );
  });

  it('returns null when no snapshot matches the request', async () => {
    const repository: DailyInsightSnapshotRepository = {
      findByScope: jest.fn(async () => null),
      upsert: jest.fn(async () => undefined),
    };
    const service = new DailyInsightSnapshotService(repository);

    await expect(
      service.get(tenantScope, { start: '2026-04-10', end: '2026-04-10' }, { accountId: 'account-1' }),
    ).resolves.toBeNull();
  });
});
