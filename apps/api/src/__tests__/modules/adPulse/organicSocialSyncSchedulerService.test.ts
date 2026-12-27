jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
    error: jest.fn(),
  },
}));

import { logger } from '../../../lib/logger';
import { OrganicSocialSyncSchedulerService } from '../../../modules/adPulse/scheduling/organicSocialSyncSchedulerService';

const mockedLogger = logger as jest.Mocked<typeof logger>;

describe('OrganicSocialSyncSchedulerService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.AD_PULSE_ORGANIC_SOCIAL_SYNC_ENABLED;
    delete process.env.AD_PULSE_ORGANIC_SOCIAL_SYNC_INTERVAL_MS;
    delete process.env.AD_PULSE_SCHEDULER_INTERVAL_MS;
    delete process.env.AD_PULSE_ORGANIC_SOCIAL_RECENT_SYNC_DAYS;
  });

  it('syncs recent organic metrics and logs the completed run', async () => {
    process.env.AD_PULSE_ORGANIC_SOCIAL_RECENT_SYNC_DAYS = '14';
    const organicSocialSyncService = {
      syncRecentMetricsForAll: jest.fn().mockResolvedValue(['organic-1', 'organic-2']),
    };
    const service = new OrganicSocialSyncSchedulerService(organicSocialSyncService as any);

    const result = await service.runPendingSyncs();

    expect(result).toEqual(['organic-1', 'organic-2']);
    expect(organicSocialSyncService.syncRecentMetricsForAll).toHaveBeenCalledWith(14);
    expect(mockedLogger.info).toHaveBeenCalledWith('organic_social_sync_scheduler_completed', {
      syncedConnectionIds: ['organic-1', 'organic-2'],
      syncedCount: 2,
    });
  });

  it('does not start polling when disabled', async () => {
    process.env.AD_PULSE_ORGANIC_SOCIAL_SYNC_ENABLED = 'false';
    const executionCoordinator = jest.fn();
    const service = new OrganicSocialSyncSchedulerService({ syncRecentMetricsForAll: jest.fn() } as any, executionCoordinator);

    service.start();
    await Promise.resolve();

    expect(executionCoordinator).not.toHaveBeenCalled();
  });

  it('uses the scheduler lock and runs once immediately', async () => {
    process.env.AD_PULSE_ORGANIC_SOCIAL_SYNC_INTERVAL_MS = '1000';
    const organicSocialSyncService = {
      syncRecentMetricsForAll: jest.fn().mockResolvedValue([]),
    };
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => ({
      executed: true,
      result: await task(),
    }));
    const service = new OrganicSocialSyncSchedulerService(organicSocialSyncService as any, executionCoordinator);

    service.start();
    await Promise.resolve();
    await service.stop();

    expect(executionCoordinator).toHaveBeenCalledTimes(1);
    expect(organicSocialSyncService.syncRecentMetricsForAll).toHaveBeenCalledWith(7);
  });

  it('logs when another instance holds the scheduler lock', async () => {
    process.env.AD_PULSE_ORGANIC_SOCIAL_SYNC_INTERVAL_MS = '1000';
    const organicSocialSyncService = {
      syncRecentMetricsForAll: jest.fn(),
    };
    const executionCoordinator = jest.fn().mockResolvedValue({ executed: false, result: null });
    const service = new OrganicSocialSyncSchedulerService(organicSocialSyncService as any, executionCoordinator);

    service.start();
    await Promise.resolve();
    await service.stop();

    expect(organicSocialSyncService.syncRecentMetricsForAll).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith('organic_social_sync_scheduler_skipped_lock_not_acquired');
  });
});
