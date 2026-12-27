import { logger } from '../../../lib/logger';
import { OrganicSocialSyncService } from '../organicSocial/syncService';
import { resolvePositiveSchedulerSetting, runWithSchedulerLock, schedulerLockKeys, type SchedulerExecutionCoordinator } from '../../../lib/schedulerLock';

export class OrganicSocialSyncSchedulerService {
  private intervalId: NodeJS.Timeout | null = null;
  private currentPollPromise: Promise<void> | null = null;

  constructor(
    private readonly organicSocialSyncService = new OrganicSocialSyncService(),
    private readonly executionCoordinator: SchedulerExecutionCoordinator = runWithSchedulerLock,
  ) {}

  start() {
    if (process.env.AD_PULSE_ORGANIC_SOCIAL_SYNC_ENABLED === 'false' || this.intervalId) {
      return;
    }

    const intervalMs = resolvePositiveSchedulerSetting(
      process.env.AD_PULSE_ORGANIC_SOCIAL_SYNC_INTERVAL_MS ?? process.env.AD_PULSE_SCHEDULER_INTERVAL_MS,
      6 * 60 * 60 * 1000,
    );

    this.intervalId = setInterval(() => {
      void this.pollPendingSyncs();
    }, intervalMs);
    void this.pollPendingSyncs();
  }

  async stop() {
    if (!this.intervalId) {
      await this.currentPollPromise;
      return;
    }

    clearInterval(this.intervalId);
    this.intervalId = null;

    await this.currentPollPromise;
  }

  private async pollPendingSyncs() {
    if (this.currentPollPromise) {
      await this.currentPollPromise;
      return;
    }

    this.currentPollPromise = (async () => {
      try {
        const execution = await this.executionCoordinator(
          schedulerLockKeys.organicSocialSync,
          (signal) => this.runPendingSyncs(signal),
        );

        if (!execution.executed) {
          logger.info('organic_social_sync_scheduler_skipped_lock_not_acquired');
        }
      } catch (error) {
        logger.error('organic_social_sync_scheduler_poll_failed', { error });
      } finally {
        this.currentPollPromise = null;
      }
    })();

    await this.currentPollPromise;
  }

  async runPendingSyncs(signal?: AbortSignal) {
    const days = resolvePositiveSchedulerSetting(process.env.AD_PULSE_ORGANIC_SOCIAL_RECENT_SYNC_DAYS, 7);
    const syncedConnectionIds = signal
      ? await this.organicSocialSyncService.syncRecentMetricsForAll(days, signal)
      : await this.organicSocialSyncService.syncRecentMetricsForAll(days);

    logger.info('organic_social_sync_scheduler_completed', {
      syncedConnectionIds,
      syncedCount: syncedConnectionIds.length,
    });

    return syncedConnectionIds;
  }
}

export const organicSocialSyncSchedulerService = new OrganicSocialSyncSchedulerService();
