jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
  },
}));

import prisma from '../../../lib/database';
import { hasReplayNonce, releaseReplayNonce, reserveReplayNonce } from '../../../lib/replayNonceStore';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

describe('replayNonceStore', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalUseDatabaseStore = process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalUseDatabaseStore === undefined) {
      delete process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE;
    } else {
      process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE = originalUseDatabaseStore;
    }
    jest.clearAllMocks();
  });

  it('uses the database-backed store when configured', async () => {
    process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE = 'true';
    mockedPrisma.$queryRaw.mockResolvedValue([{ insertedCount: 1 }] as any);

    await expect(reserveReplayNonce('scope-1', 'nonce-1', 1700000300000, 1700000000000)).resolves.toBe(true);

    expect(mockedPrisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('reports replay when the database insert is ignored by the unique key', async () => {
    process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE = 'true';
    mockedPrisma.$queryRaw.mockResolvedValue([{ insertedCount: 0 }] as any);

    await expect(reserveReplayNonce('scope-1', 'nonce-1', 1700000300000, 1700000000000)).resolves.toBe(false);
  });

  it('keeps non-production replay checks local for tests and development', async () => {
    const nonce = `nonce-${Date.now()}`;

    await expect(reserveReplayNonce('local-scope', nonce, 1700000300000, 1700000000000)).resolves.toBe(true);
    await expect(hasReplayNonce('local-scope', nonce, 1700000000000)).resolves.toBe(true);
    await expect(reserveReplayNonce('local-scope', nonce, 1700000300000, 1700000000000)).resolves.toBe(false);
    expect(mockedPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('checks existing database-backed nonces when configured', async () => {
    process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE = 'true';
    mockedPrisma.$queryRaw.mockResolvedValue([{ nonce: 'nonce-1' }] as any);

    await expect(hasReplayNonce('scope-1', 'nonce-1', 1700000000000)).resolves.toBe(true);

    expect(mockedPrisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('reports missing database-backed nonces when configured', async () => {
    process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE = 'true';
    mockedPrisma.$queryRaw.mockResolvedValue([] as any);

    await expect(hasReplayNonce('scope-1', 'nonce-missing', 1700000000000)).resolves.toBe(false);
  });

  it('can release a reserved local nonce so failed work can be retried', async () => {
    const nonce = `release-${Date.now()}`;

    await expect(reserveReplayNonce('local-release-scope', nonce, 1700000300000, 1700000000000)).resolves.toBe(true);
    await releaseReplayNonce('local-release-scope', nonce);
    await expect(reserveReplayNonce('local-release-scope', nonce, 1700000300000, 1700000000000)).resolves.toBe(true);
  });

  it('deletes released nonces from the database-backed store when configured', async () => {
    process.env.AD_PULSE_USE_DATABASE_REPLAY_STORE = 'true';
    mockedPrisma.$executeRaw.mockResolvedValue(1 as any);

    await releaseReplayNonce('scope-1', 'nonce-1');

    expect(mockedPrisma.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
