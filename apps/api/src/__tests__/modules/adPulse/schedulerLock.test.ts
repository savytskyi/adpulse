jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
  },
}));

import {
  resolvePositiveSchedulerSetting,
  runWithSchedulerLock,
  SchedulerLockLostError,
  schedulerLockKeys,
} from '../../../lib/schedulerLock';
import { logger } from '../../../lib/logger';

const mockedLogger = logger as jest.Mocked<typeof logger>;

describe('runWithSchedulerLock', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.AD_PULSE_SCHEDULER_LOCK_LEASE_MS;
    delete process.env.AD_PULSE_SCHEDULER_LOCK_TIMEOUT_MS;
    delete process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('falls back for invalid scheduler settings', () => {
    expect(resolvePositiveSchedulerSetting('900000', 1000)).toBe(900000);
    expect(resolvePositiveSchedulerSetting('0', 1000)).toBe(1000);
    expect(resolvePositiveSchedulerSetting('-5', 1000)).toBe(1000);
    expect(resolvePositiveSchedulerSetting('nope', 1000)).toBe(1000);
    expect(resolvePositiveSchedulerSetting(undefined, 1000)).toBe(1000);
  });

  it('runs the task when the lease lock is acquired', async () => {
    const lockClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const task = jest.fn().mockResolvedValue(['user-1']);

    const result = await runWithSchedulerLock(schedulerLockKeys.reports, task, lockClient as any);

    expect(result).toEqual({
      executed: true,
      result: ['user-1'],
    });
    expect(lockClient.$queryRaw).toHaveBeenCalledTimes(1);
    const queryParts = lockClient.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(queryParts.join('')).toContain('INSERT INTO "AdPulseSchedulerLock"');
    expect(queryParts.join('')).toContain('ON CONFLICT ("name") DO UPDATE');
    expect(lockClient.$executeRaw).toHaveBeenCalledTimes(1);
    const releaseQueryParts = lockClient.$executeRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(releaseQueryParts.join('')).toContain('DELETE FROM "AdPulseSchedulerLock"');
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('skips the task when another instance already holds the lease lock', async () => {
    const lockClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: 0 }]),
      $executeRaw: jest.fn(),
    };
    const task = jest.fn();

    const result = await runWithSchedulerLock(schedulerLockKeys.socialAudienceSync, task, lockClient as any);

    expect(result).toEqual({
      executed: false,
      result: null,
    });
    expect(task).not.toHaveBeenCalled();
    expect(lockClient.$executeRaw).not.toHaveBeenCalled();
  });

  it('releases the lease lock when the task fails', async () => {
    const lockClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const taskError = new Error('boom');
    const task = jest.fn().mockRejectedValue(taskError);

    await expect(runWithSchedulerLock(schedulerLockKeys.telegramTrackingSnapshots, task, lockClient as any))
      .rejects
      .toBe(taskError);
    expect(lockClient.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('does not fail a successful task when lease release fails', async () => {
    const lockClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
      $executeRaw: jest.fn().mockRejectedValue(new Error('release failed')),
    };

    await expect(runWithSchedulerLock(schedulerLockKeys.reports, jest.fn().mockResolvedValue('ok'), lockClient as any))
      .resolves
      .toEqual({ executed: true, result: 'ok' });
    expect(mockedLogger.warn).toHaveBeenCalledWith('scheduler_lock_release_failed', expect.objectContaining({
      lockName: 'ad-pulse:1',
      error: expect.any(Error),
    }));
  });

  it('honors the existing timeout env name as the lease duration fallback', async () => {
    process.env.AD_PULSE_SCHEDULER_LOCK_TIMEOUT_MS = '120000';
    const lockClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };

    await runWithSchedulerLock(schedulerLockKeys.paymentSync, jest.fn().mockResolvedValue('ok'), lockClient as any);

    const expiresAt = lockClient.$queryRaw.mock.calls[0]?.[3] as Date;
    const acquiredAt = lockClient.$queryRaw.mock.calls[0]?.[4] as Date;
    expect(expiresAt.getTime() - acquiredAt.getTime()).toBe(120000);
  });

  it('rejects and aborts the task when a heartbeat extension fails', async () => {
    jest.useFakeTimers();
    process.env.AD_PULSE_SCHEDULER_LOCK_LEASE_MS = '2000';
    process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS = '1000';
    const heartbeatError = new Error('database unavailable');
    const lockClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
      $executeRaw: jest.fn()
        .mockRejectedValueOnce(heartbeatError)
        .mockResolvedValue(1),
    };
    let taskSignal: AbortSignal | null = null;
    const task = jest.fn((signal: AbortSignal) => {
      taskSignal = signal;
      return new Promise<string>(() => undefined);
    });

    const runPromise = runWithSchedulerLock(schedulerLockKeys.reports, task, lockClient as any);
    await Promise.resolve();
    const expectation = expect(runPromise).rejects.toThrow('Scheduler lock heartbeat failed for ad-pulse:1');

    await jest.advanceTimersByTimeAsync(1000);
    await expectation;

    expect(task).toHaveBeenCalledTimes(1);
    expect(taskSignal?.aborted).toBe(true);
    expect(taskSignal?.reason).toBeInstanceOf(SchedulerLockLostError);
    expect(mockedLogger.warn).toHaveBeenCalledWith('scheduler_lock_heartbeat_failed', expect.objectContaining({
      lockName: 'ad-pulse:1',
      error: expect.any(SchedulerLockLostError),
      cause: heartbeatError,
    }));
    expect(lockClient.$executeRaw).toHaveBeenCalledTimes(1);
    const heartbeatQueryParts = lockClient.$executeRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(heartbeatQueryParts.join('')).toContain('UPDATE "AdPulseSchedulerLock"');
  });

  it('treats a zero-row heartbeat update as a lost lease', async () => {
    jest.useFakeTimers();
    process.env.AD_PULSE_SCHEDULER_LOCK_LEASE_MS = '2000';
    process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS = '1000';
    const lockClient = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
      $executeRaw: jest.fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
    };
    const task = jest.fn(() => new Promise<string>(() => undefined));

    const runPromise = runWithSchedulerLock(schedulerLockKeys.paymentSync, task, lockClient as any);
    await Promise.resolve();
    const expectation = expect(runPromise).rejects.toThrow('Scheduler lock lease was lost for ad-pulse:4');

    await jest.advanceTimersByTimeAsync(1000);
    await expectation;

    const heartbeatQueryParts = lockClient.$executeRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(heartbeatQueryParts.join('')).toContain('AND "expiresAt" >');
    expect(mockedLogger.warn).toHaveBeenCalledWith('scheduler_lock_heartbeat_failed', expect.objectContaining({
      lockName: 'ad-pulse:4',
      error: expect.any(SchedulerLockLostError),
    }));
    expect(lockClient.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
