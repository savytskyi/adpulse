jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
    error: jest.fn(),
  },
}));

import { logger } from '../../../lib/logger';
import { SocialAudienceSyncSchedulerService } from '../../../modules/adPulse/scheduling/socialAudienceSyncSchedulerService';

const mockedLogger = logger as jest.Mocked<typeof logger>;

describe('SocialAudienceSyncSchedulerService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.clearAllTimers();
    delete process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_ENABLED;
    delete process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_INTERVAL_MS;
    delete process.env.AD_PULSE_SCHEDULER_INTERVAL_MS;
    delete process.env.AD_PULSE_SOCIAL_AUDIENCE_RECENT_SYNC_DAYS;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('syncs recent metrics and logs the completed run', async () => {
    process.env.AD_PULSE_SOCIAL_AUDIENCE_RECENT_SYNC_DAYS = '14';
    const socialAudienceService = {
      syncRecentMetricsForAll: jest.fn().mockResolvedValue(['connection-1', 'connection-2']),
    };
    const service = new SocialAudienceSyncSchedulerService(socialAudienceService as any);

    const result = await service.runPendingSyncs();

    expect(result).toEqual(['connection-1', 'connection-2']);
    expect(socialAudienceService.syncRecentMetricsForAll).toHaveBeenCalledWith(14);
    expect(mockedLogger.info).toHaveBeenCalledWith('social_audience_sync_scheduler_completed', {
      syncedConnectionIds: ['connection-1', 'connection-2'],
      syncedCount: 2,
    });
  });

  it('does not start polling when the scheduler is disabled', async () => {
    process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_ENABLED = 'false';
    const executionCoordinator = jest.fn();
    const service = new SocialAudienceSyncSchedulerService({ syncRecentMetricsForAll: jest.fn() } as any, executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(executionCoordinator).not.toHaveBeenCalled();
  });

  it('skips a run when another instance already holds the scheduler lock', async () => {
    process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_INTERVAL_MS = '1000';
    const socialAudienceService = {
      syncRecentMetricsForAll: jest.fn(),
    };
    const executionCoordinator = jest.fn().mockResolvedValue({
      executed: false,
      result: null,
    });
    const service = new SocialAudienceSyncSchedulerService(socialAudienceService as any, executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(socialAudienceService.syncRecentMetricsForAll).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith('social_audience_sync_scheduler_skipped_lock_not_acquired');
  });

  it('runs once immediately when started', async () => {
    process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_INTERVAL_MS = '1000';
    const socialAudienceService = {
      syncRecentMetricsForAll: jest.fn().mockResolvedValue([]),
    };
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => ({
      executed: true,
      result: await task(),
    }));
    const service = new SocialAudienceSyncSchedulerService(socialAudienceService as any, executionCoordinator);

    service.start();
    await Promise.resolve();
    await service.stop();

    expect(executionCoordinator).toHaveBeenCalledTimes(1);
    expect(socialAudienceService.syncRecentMetricsForAll).toHaveBeenCalledWith(7);
  });

  it('waits for an in-flight poll to finish before stop resolves', async () => {
    process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_INTERVAL_MS = '1000';

    let resolvePoll: (() => void) | null = null;
    const pollFinished = new Promise<void>((resolve) => {
      resolvePoll = resolve;
    });
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => {
      await task();
      await pollFinished;
      return {
        executed: true,
        result: [],
      };
    });
    const service = new SocialAudienceSyncSchedulerService({ syncRecentMetricsForAll: jest.fn().mockResolvedValue([]) } as any, executionCoordinator);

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
