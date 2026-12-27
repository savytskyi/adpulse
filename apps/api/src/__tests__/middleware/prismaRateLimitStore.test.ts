jest.mock('../../lib/database', () => ({
  __esModule: true,
  default: {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
  },
}));

import prisma from '../../lib/database';
import { PrismaRateLimitStore } from '../../middleware/prismaRateLimitStore';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

describe('PrismaRateLimitStore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('increments counters through the shared database bucket', async () => {
    const resetTime = new Date('2026-04-25T12:15:00.000Z');
    mockedPrisma.$queryRaw.mockResolvedValue([{ totalHits: BigInt(2), resetTime }] as any);
    const store = new PrismaRateLimitStore('api');
    store.init({ windowMs: 15 * 60 * 1000 });

    await expect(store.increment('ip-1')).resolves.toEqual({ totalHits: 2, resetTime });
    expect(mockedPrisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('can decrement and reset keys', async () => {
    mockedPrisma.$executeRaw.mockResolvedValue(1 as any);
    const store = new PrismaRateLimitStore('webhook');

    await store.decrement('ip-1');
    await store.resetKey('ip-1');

    expect(mockedPrisma.$executeRaw).toHaveBeenCalledTimes(2);
  });
});
