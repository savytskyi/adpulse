jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    dailyInsightSnapshot: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
    },
  },
}));

import prisma from '../../../lib/database';
import { PrismaDailyInsightSnapshotRepository } from './snapshotRepository';

describe('PrismaDailyInsightSnapshotRepository', () => {
  const mockedPrisma = prisma as any;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads a snapshot by scope and maps the stored record shape', async () => {
    mockedPrisma.dailyInsightSnapshot.findFirst.mockResolvedValue({
      id: 'snapshot-1',
      userId: 'user-1',
      scopeKey: 'platform:google',
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-12T23:59:59.999Z'),
      payload: {
        range: { start: '2026-04-10', end: '2026-04-12' },
        summary: 'Focus on branded search.',
      },
      createdAt: new Date('2026-04-13T09:00:00.000Z'),
      updatedAt: new Date('2026-04-13T10:00:00.000Z'),
    });
    const repository = new PrismaDailyInsightSnapshotRepository(mockedPrisma);

    const result = await repository.findByScope({ userId: 'user-1', workspaceId: 'workspace-1' }, 'platform:google', {
      start: '2026-04-10',
      end: '2026-04-12',
    });

    expect(mockedPrisma.dailyInsightSnapshot.findFirst).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        scopeKey: 'platform:google',
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-12T23:59:59.999Z'),
      },
    });
    expect(result).toEqual({
      id: 'snapshot-1',
      userId: 'user-1',
      scopeKey: 'platform:google',
      range: { start: '2026-04-10', end: '2026-04-12' },
      payload: {
        range: { start: '2026-04-10', end: '2026-04-12' },
        summary: 'Focus on branded search.',
      },
      createdAt: '2026-04-13T09:00:00.000Z',
      updatedAt: '2026-04-13T10:00:00.000Z',
    });
  });

  it('writes snapshots with the composite key and UTC date boundaries', async () => {
    const repository = new PrismaDailyInsightSnapshotRepository(mockedPrisma);
    const payload = {
      range: { start: '2026-04-10', end: '2026-04-12' },
      summary: 'Watch branded search.',
      brief: 'Watch branded search.',
      insights: [],
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 0,
        latestDataDate: null,
      },
    };

    await repository.upsert({ userId: 'user-1', workspaceId: 'workspace-1' }, 'platform:google', {
      start: '2026-04-10',
      end: '2026-04-12',
    }, payload as any);

    expect(mockedPrisma.dailyInsightSnapshot.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_scopeKey_periodStart_periodEnd: {
          workspaceId: 'workspace-1',
          scopeKey: 'platform:google',
          periodStart: new Date('2026-04-10T00:00:00.000Z'),
          periodEnd: new Date('2026-04-12T23:59:59.999Z'),
        },
      },
      update: {
        payload,
      },
      create: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        scopeKey: 'platform:google',
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-12T23:59:59.999Z'),
        payload,
      },
    });
  });
});
