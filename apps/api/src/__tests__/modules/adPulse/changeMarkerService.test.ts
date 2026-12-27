jest.mock('../../../lib/database', () => ({
  changeMarker: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  reportCampaignRow: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  reportMetricRow: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  reportRun: {
    findMany: jest.fn(),
  },
  workspace: {
    findFirst: jest.fn(),
  },
  adAccount: { findMany: jest.fn().mockResolvedValue([]) },
  reportConfig: { findUnique: jest.fn().mockResolvedValue(null) },
}));

import prisma from '../../../lib/database';
import { ChangeMarkerService } from '../../../modules/adPulse/insights/changeMarkers/changeMarkerService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };
const otherScope = { userId: 'workspace-owner-1', workspaceId: 'workspace-other' };

function buildMarker(overrides: Record<string, unknown> = {}) {
  return {
    id: 'marker-1',
    userId: 'user-1',
    workspaceId: 'workspace-1',
    accountId: '1234567890',
    platform: 'GOOGLE',
    campaignId: null,
    subcampaignId: null,
    date: new Date('2026-04-10T00:00:00.000Z'),
    type: 'CHANGED_LANDING_PAGE',
    category: null,
    note: 'Changed hero',
    createdAt: new Date('2026-04-10T12:00:00.000Z'),
    updatedAt: new Date('2026-04-10T12:00:00.000Z'),
    ...overrides,
  } as any;
}

describe('ChangeMarkerService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.reportCampaignRow.findFirst.mockResolvedValue({ id: 'campaign-row-1' } as any);
    mockedPrisma.reportMetricRow.findFirst.mockResolvedValue(null as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([] as any);
    mockedPrisma.workspace.findFirst.mockImplementation(async (input: any) => {
      const ownerUserId = input?.where?.ownerUserId || 'user-1';
      return {
        id: ownerUserId === 'user-1' ? 'workspace-1' : 'workspace-other',
        ownerUserId,
      } as any;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('creates markers with normalized scope and mapped response fields', async () => {
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map([[
        'marker-1',
        {
          markerId: 'marker-1',
          status: 'insufficient_data',
          summary: 'Too little post-change data to evaluate yet.',
          beforeMetrics: null,
          afterMetrics: null,
          windowDays: null,
          beforeDays: null,
          afterDays: null,
          usesPartialData: false,
          overlappingMarkerCount: 0,
          confidence: 0.24,
        },
      ]])),
    } as any;
    mockedPrisma.changeMarker.create.mockResolvedValue(buildMarker({ accountId: '123', platform: 'META', category: 'marketing', note: 'Updated hero' }));

    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, evaluationService);
    const result = await service.create(testScope, {
      accountId: ' act_123 ',
      platform: 'meta',
      date: '2026-04-10',
      type: 'changed_landing_page',
      category: 'marketing',
      note: '  Updated hero  ',
    });

    expect(mockedPrisma.changeMarker.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        accountId: '123',
        platform: 'META',
        date: new Date('2026-04-10T00:00:00.000Z'),
        type: 'CHANGED_LANDING_PAGE',
        category: 'marketing',
        note: 'Updated hero',
      }),
    });
    expect(evaluationService.evaluateMarkers).toHaveBeenCalledWith(testScope, [expect.objectContaining({
      id: 'marker-1',
      accountId: '123',
      platform: 'meta',
      category: 'marketing',
    })]);
    expect(result).toEqual(expect.objectContaining({
      id: 'marker-1',
      accountId: '123',
      platform: 'meta',
      type: 'changed_landing_page',
      typeLabel: 'Changed landing page',
      category: 'marketing',
      note: 'Updated hero',
      evaluation: expect.objectContaining({ status: 'insufficient_data', confidence: 0.24 }),
    }));
  });

  it('creates global markers without platform or account scope', async () => {
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map()),
    } as any;
    mockedPrisma.changeMarker.create.mockResolvedValue(buildMarker({
      accountId: '__global__',
      platform: null,
      campaignId: null,
      note: 'Global note',
    }));

    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, evaluationService);
    const result = await service.create(testScope, {
      date: '2026-04-10',
      type: 'changed_landing_page',
      note: ' Global note ',
    });

    expect(mockedPrisma.changeMarker.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        accountId: '__global__',
        platform: null,
        campaignId: null,
        subcampaignId: null,
      }),
    });
    expect(result).toEqual(expect.objectContaining({
      accountId: null,
      platform: null,
      campaignId: null,
      note: 'Global note',
    }));
  });

  it('lists markers by chart range and scope filters', async () => {
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map()),
    } as any;
    mockedPrisma.changeMarker.findMany.mockResolvedValue([buildMarker({ campaignId: 'campaign-1' })]);

    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, evaluationService);
    const result = await service.list(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-10',
      platform: 'google',
      accountId: '1234567890',
      campaignId: 'campaign-1',
      includeEvaluation: true,
    });

    expect(mockedPrisma.changeMarker.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        date: {
          gte: new Date('2026-04-01T00:00:00.000Z'),
          lte: new Date('2026-04-10T23:59:59.999Z'),
        },
        OR: [
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            campaignId: 'campaign-1',
          },
          {
            accountId: '__global__',
            platform: null,
            campaignId: null,
            subcampaignId: null,
          },
        ],
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    expect(evaluationService.evaluateMarkers).toHaveBeenCalledWith(testScope, [expect.objectContaining({
      id: 'marker-1',
      platform: 'google',
      campaignId: 'campaign-1',
    })]);
    expect(result).toHaveLength(1);
  });

  it('lists markers from only the selected workspace for the same owner', async () => {
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);
    mockedPrisma.changeMarker.findMany.mockResolvedValue([] as any);

    await service.list({ userId: 'user-1', workspaceId: 'workspace-2' });

    expect(mockedPrisma.workspace.findFirst).not.toHaveBeenCalled();
    expect(mockedPrisma.changeMarker.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', workspaceId: 'workspace-2' },
    }));
  });

  it('backfills missing daily reports before evaluating old markers when read maintenance is allowed', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-28T12:00:00.000Z'));
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const dailyReportGenerator = jest.fn().mockResolvedValue(undefined);
    mockedPrisma.changeMarker.findMany.mockResolvedValue([buildMarker({
      accountId: '__global__',
      platform: null,
      date: new Date('2026-05-14T00:00:00.000Z'),
    })]);
    mockedPrisma.adAccount.findMany.mockResolvedValue([{
      id: 'account-1', externalAccountId: '1', name: 'Main', status: 'ACTIVE', isSelected: true,
      platformConnection: { platform: 'GOOGLE', status: 'CONNECTED', metadata: null },
    }] as any);
    const snapshot = {
      status: 'SUCCESS', kind: 'DAILY_SNAPSHOT', dataCompleteness: 'COMPLETE', accountScopeKeys: ['google:1'],
      createdAt: new Date('2026-05-20T00:00:00.000Z'),
    };
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      { ...snapshot, periodStart: new Date('2026-05-19T00:00:00.000Z'), periodEnd: new Date('2026-05-19T23:59:59.999Z') },
      { ...snapshot, kind: 'PREVIEW', periodStart: new Date('2026-05-20T00:00:00.000Z'), periodEnd: new Date('2026-05-20T23:59:59.999Z') },
    ] as any);

    const service = new ChangeMarkerService(dailyReportGenerator, mockedPrisma as any, evaluationService);
    await service.list(testScope, { includeEvaluation: true, allowReadMaintenance: true });

    expect(mockedPrisma.reportRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        kind: 'DAILY_SNAPSHOT',
        periodStart: {
          in: expect.arrayContaining([
            new Date('2026-05-07T00:00:00.000Z'),
            new Date('2026-05-08T00:00:00.000Z'),
            new Date('2026-05-09T00:00:00.000Z'),
            new Date('2026-05-10T00:00:00.000Z'),
            new Date('2026-05-11T00:00:00.000Z'),
            new Date('2026-05-12T00:00:00.000Z'),
            new Date('2026-05-13T00:00:00.000Z'),
            new Date('2026-05-15T00:00:00.000Z'),
            new Date('2026-05-16T00:00:00.000Z'),
            new Date('2026-05-17T00:00:00.000Z'),
            new Date('2026-05-18T00:00:00.000Z'),
            new Date('2026-05-19T00:00:00.000Z'),
            new Date('2026-05-20T00:00:00.000Z'),
            new Date('2026-05-21T00:00:00.000Z'),
          ]),
        },
      }),
    }));
    // The newest seven due dates. A preview of 20 May does not count.
    expect(dailyReportGenerator.mock.calls.map(([, date]) => date)).toEqual([
      '2026-05-13', '2026-05-15', '2026-05-16', '2026-05-17', '2026-05-18', '2026-05-20', '2026-05-21',
    ]);
    expect(evaluationService.evaluateMarkers).toHaveBeenCalled();
  });

  it('does not backfill the current incomplete calendar day for just-matured markers', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-28T12:00:00.000Z'));
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const dailyReportGenerator = jest.fn().mockResolvedValue(undefined);
    mockedPrisma.changeMarker.findMany.mockResolvedValue([buildMarker({
      accountId: '__global__',
      platform: null,
      date: new Date('2026-05-25T00:00:00.000Z'),
    })]);

    const service = new ChangeMarkerService(dailyReportGenerator, mockedPrisma as any, evaluationService);
    await service.list(testScope, { includeEvaluation: true, allowReadMaintenance: true });

    expect(mockedPrisma.reportRun.findMany).not.toHaveBeenCalled();
    expect(dailyReportGenerator).not.toHaveBeenCalled();
    expect(evaluationService.evaluateMarkers).toHaveBeenCalled();
  });

  it('updates existing markers and supports clearing the note', async () => {
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map()),
    } as any;
    mockedPrisma.changeMarker.findFirst
      .mockResolvedValueOnce(buildMarker({ category: 'marketing' }))
      .mockResolvedValueOnce(buildMarker({ type: 'UPDATED_CREATIVE', category: null, note: null }));
    mockedPrisma.changeMarker.updateMany.mockResolvedValue({ count: 1 });

    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, evaluationService);
    const result = await service.update(testScope, 'marker-1', {
      type: 'updated_creative',
      category: null,
      note: '',
    });

    expect(mockedPrisma.changeMarker.updateMany).toHaveBeenCalledWith({
      where: { id: 'marker-1', ...testScope },
      data: {
        type: 'UPDATED_CREATIVE',
        category: null,
        note: null,
      },
    });
    expect(result.type).toBe('updated_creative');
    expect(result.category).toBeNull();
    expect(result.note).toBeNull();
  });

  it('can update existing markers to global scope', async () => {
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map()),
    } as any;
    mockedPrisma.changeMarker.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.changeMarker.findFirst.mockResolvedValueOnce(buildMarker()).mockResolvedValueOnce(buildMarker({
      accountId: '__global__',
      platform: null,
      campaignId: null,
      note: 'Globalized',
    }));

    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, evaluationService);
    const result = await service.update(testScope, 'marker-1', {
      accountId: null,
      platform: null,
      campaignId: null,
      note: 'Globalized',
    });

    expect(mockedPrisma.changeMarker.updateMany).toHaveBeenCalledWith({
      where: { id: 'marker-1', ...testScope },
      data: {
        accountId: '__global__',
        platform: null,
        campaignId: null,
        subcampaignId: null,
        note: 'Globalized',
      },
    });
    expect(result.accountId).toBeNull();
    expect(result.platform).toBeNull();
  });

  it('deletes owned markers', async () => {
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);
    mockedPrisma.changeMarker.findFirst.mockResolvedValue({ id: 'marker-1' } as any);

    await service.remove(testScope, 'marker-1');

    expect(mockedPrisma.changeMarker.deleteMany).toHaveBeenCalledWith({ where: { id: 'marker-1', ...testScope } });
  });

  it('does not update a marker by raw id outside the selected workspace owner', async () => {
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);
    mockedPrisma.changeMarker.findFirst.mockResolvedValue(null);

    await expect(service.update(otherScope, 'other-workspace-marker', { note: 'stolen edit' }))
      .rejects.toThrow('Change marker not found');

    expect(mockedPrisma.changeMarker.findFirst).toHaveBeenCalledWith({
      where: { id: 'other-workspace-marker', userId: 'workspace-owner-1', workspaceId: 'workspace-other' },
    });
    expect(mockedPrisma.changeMarker.updateMany).not.toHaveBeenCalled();
  });

  it('does not delete a marker by raw id outside the selected workspace owner', async () => {
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);
    mockedPrisma.changeMarker.findFirst.mockResolvedValue(null);

    await expect(service.remove(otherScope, 'other-workspace-marker'))
      .rejects.toThrow('Change marker not found');

    expect(mockedPrisma.changeMarker.findFirst).toHaveBeenCalledWith({
      where: { id: 'other-workspace-marker', userId: 'workspace-owner-1', workspaceId: 'workspace-other' },
      select: { id: true },
    });
    expect(mockedPrisma.changeMarker.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects campaign-scoped markers without a platform', async () => {
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);

    await expect(service.create(testScope, {
      accountId: '1234567890',
      campaignId: 'campaign-1',
      date: '2026-04-10',
      type: 'changed_landing_page',
    } as any)).rejects.toThrow('Platform is required when scoping a change to a campaign');
  });

  it('rejects account-scoped markers for accounts missing from report data', async () => {
    mockedPrisma.reportCampaignRow.findFirst.mockResolvedValueOnce(null as any);
    mockedPrisma.reportMetricRow.findFirst.mockResolvedValueOnce(null as any);
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);

    await expect(service.create(testScope, {
      accountId: 'unknown-account',
      platform: 'google',
      date: '2026-04-10',
      type: 'changed_landing_page',
    })).rejects.toThrow('Account scope was not found');

    expect(mockedPrisma.changeMarker.create).not.toHaveBeenCalled();
    expect(mockedPrisma.reportCampaignRow.findFirst).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        platform: 'GOOGLE',
        accountId: 'unknown-account',
        reportRun: { userId: 'user-1', workspaceId: 'workspace-1', status: 'SUCCESS' },
      },
      select: { id: true },
    });
  });

  it('rejects campaign scope updates when the campaign is not known for that account', async () => {
    mockedPrisma.changeMarker.findFirst.mockResolvedValue(buildMarker());
    mockedPrisma.reportCampaignRow.findFirst.mockResolvedValueOnce(null as any);
    mockedPrisma.reportMetricRow.findFirst.mockResolvedValueOnce(null as any);
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);

    await expect(service.update(testScope, 'marker-1', {
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'unknown-campaign',
    })).rejects.toThrow('Campaign scope was not found for this account');

    expect(mockedPrisma.changeMarker.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.reportCampaignRow.findFirst).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        platform: 'GOOGLE',
        accountId: '1234567890',
        campaignId: 'unknown-campaign',
        reportRun: { userId: 'user-1', workspaceId: 'workspace-1', status: 'SUCCESS' },
      },
      select: { id: true },
    });
  });

  it('validates subcampaign-scoped markers against subcampaign metric rows', async () => {
    const evaluationService = {
      evaluateMarkers: jest.fn().mockResolvedValue(new Map()),
    } as any;
    mockedPrisma.reportMetricRow.findFirst.mockResolvedValueOnce({ id: 'metric-row-1' } as any);
    mockedPrisma.changeMarker.create.mockResolvedValue(buildMarker({
      campaignId: 'campaign-1',
      subcampaignId: 'adset-1',
    }));

    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, evaluationService);

    await service.create(testScope, {
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: 'adset-1',
      date: '2026-04-10',
      type: 'changed_targeting',
    });

    expect(mockedPrisma.reportMetricRow.findFirst).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        platform: 'GOOGLE',
        accountId: '1234567890',
        campaignId: 'campaign-1',
        reportRun: { userId: 'user-1', workspaceId: 'workspace-1', status: 'SUCCESS' },
        entityLevel: 'SUBCAMPAIGN',
        entityId: 'adset-1',
      },
      select: { id: true },
    });
    expect(mockedPrisma.changeMarker.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campaignId: 'campaign-1',
        subcampaignId: 'adset-1',
        workspaceId: 'workspace-1',
      }),
    });
  });

  it.each([
    ['a date that does not exist', { date: '2026-02-31', type: 'paused_campaign' }, 'Invalid marker date'],
    ['an "Other" change without a note', { date: '2026-02-28', type: 'other', note: '  ' }, 'Describe what changed'],
  ])('refuses %s', async (_case, input, message) => {
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);

    await expect(service.create(testScope, input as any)).rejects.toThrow(message);
    expect(mockedPrisma.changeMarker.create).not.toHaveBeenCalled();
  });

  it('rejects invalid list date ranges', async () => {
    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);

    await expect(service.list(testScope, {
      startDate: '2026-04-11',
      endDate: '2026-04-10',
    })).rejects.toThrow('End date must be on or after start date');
  });

  it('lists known campaigns from stored report rows and keeps the latest distinct scope', async () => {
    mockedPrisma.reportCampaignRow.findMany.mockResolvedValue([
      {
        platform: 'GOOGLE',
        accountId: '1',
        accountName: 'Search',
        campaignId: 'campaign-1',
        campaignName: 'Brand Search',
        status: 'PAUSED',
        reportRun: { createdAt: new Date('2026-04-10T08:00:00.000Z') },
      },
    ] as any);
    mockedPrisma.reportMetricRow.findMany.mockResolvedValue([
      {
        platform: 'META',
        accountId: 'meta-1',
        accountName: 'Growth',
        campaignId: 'campaign-2',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        reportRun: { createdAt: new Date('2026-04-09T08:00:00.000Z') },
      },
      {
        platform: 'GOOGLE',
        accountId: '1',
        accountName: 'Search',
        campaignId: 'campaign-1',
        campaignName: 'Old Brand Search',
        status: 'ACTIVE',
        reportRun: { createdAt: new Date('2026-04-08T08:00:00.000Z') },
      },
    ] as any);

    const service = new ChangeMarkerService(jest.fn(), mockedPrisma as any, { evaluateMarkers: jest.fn() } as any);
    const result = await service.listKnownCampaigns(testScope);

    expect(result).toEqual([
      {
        platform: 'google',
        accountId: '1',
        accountName: 'Search',
        campaignId: 'campaign-1',
        campaignName: 'Brand Search',
        status: 'PAUSED',
      },
      {
        platform: 'meta',
        accountId: 'meta-1',
        accountName: 'Growth',
        campaignId: 'campaign-2',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
      },
    ]);
  });
});
