jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  },
}));

import { logger } from '../../../lib/logger';
import { TelegramTrackingSchedulerService } from '../../../modules/adPulse/scheduling/telegramTrackingSchedulerService';

const mockedLogger = logger as jest.Mocked<typeof logger>;

describe('TelegramTrackingSchedulerService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.clearAllTimers();
    delete process.env.AD_PULSE_TELEGRAM_SNAPSHOT_ENABLED;
    delete process.env.AD_PULSE_TELEGRAM_SNAPSHOT_INTERVAL_MS;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('records snapshots and logs the completed run', async () => {
    const telegramTrackingService = {
      recordDailyMemberCountSnapshots: jest.fn().mockResolvedValue(new Map([
        ['workspace-1', 10],
        ['workspace-2', 20],
      ])),
    };
    const service = new TelegramTrackingSchedulerService(telegramTrackingService as any);

    const result = await service.runPendingSnapshots();

    expect(result).toEqual(new Map([
      ['workspace-1', 10],
      ['workspace-2', 20],
    ]));
    expect(mockedLogger.info).toHaveBeenCalledWith('telegram_tracking_snapshot_scheduler_completed', {
      workspaceCount: 2,
    });
  });

  it('does not start polling when the scheduler is disabled', async () => {
    process.env.AD_PULSE_TELEGRAM_SNAPSHOT_ENABLED = 'false';
    const executionCoordinator = jest.fn();
    const service = new TelegramTrackingSchedulerService({ recordDailyMemberCountSnapshots: jest.fn() } as any, executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(executionCoordinator).not.toHaveBeenCalled();
  });

  it('skips a run when another instance already holds the scheduler lock', async () => {
    process.env.AD_PULSE_TELEGRAM_SNAPSHOT_INTERVAL_MS = '1000';
    const telegramTrackingService = {
      recordDailyMemberCountSnapshots: jest.fn(),
    };
    const executionCoordinator = jest.fn().mockResolvedValue({
      executed: false,
      result: null,
    });
    const service = new TelegramTrackingSchedulerService(telegramTrackingService as any, executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(telegramTrackingService.recordDailyMemberCountSnapshots).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith('telegram_tracking_snapshot_scheduler_skipped_lock_not_acquired');
  });

  it('runs once immediately when started', async () => {
    process.env.AD_PULSE_TELEGRAM_SNAPSHOT_INTERVAL_MS = '1000';
    const telegramTrackingService = {
      recordDailyMemberCountSnapshots: jest.fn().mockResolvedValue(new Map()),
    };
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => ({
      executed: true,
      result: await task(),
    }));
    const service = new TelegramTrackingSchedulerService(telegramTrackingService as any, executionCoordinator);

    service.start();
    await Promise.resolve();
    await service.stop();

    expect(executionCoordinator).toHaveBeenCalledTimes(1);
    expect(telegramTrackingService.recordDailyMemberCountSnapshots).toHaveBeenCalledTimes(1);
  });

  it('waits for an in-flight poll to finish before stop resolves', async () => {
    process.env.AD_PULSE_TELEGRAM_SNAPSHOT_INTERVAL_MS = '1000';

    let resolvePoll: (() => void) | null = null;
    const pollFinished = new Promise<void>((resolve) => {
      resolvePoll = resolve;
    });
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => {
      await task();
      await pollFinished;
      return {
        executed: true,
        result: new Map(),
      };
    });
    const service = new TelegramTrackingSchedulerService(
      { recordDailyMemberCountSnapshots: jest.fn().mockResolvedValue(new Map()) } as any,
      executionCoordinator,
    );

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    let didStopResolve = false;
    const stopPromise = service.stop().then(() => {
      didStopResolve = true;
    });

    await Promise.resolve();
    expect(didStopResolve).toBe(false);

    resolvePoll?.();
    await stopPromise;

    expect(didStopResolve).toBe(true);
  });
});
