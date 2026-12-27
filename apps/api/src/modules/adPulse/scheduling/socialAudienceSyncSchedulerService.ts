import { logger } from '../../../lib/logger';
import { SocialAudienceService } from '../socialAudience/socialAudienceService';
import { resolvePositiveSchedulerSetting, runWithSchedulerLock, schedulerLockKeys, type SchedulerExecutionCoordinator } from '../../../lib/schedulerLock';

export class SocialAudienceSyncSchedulerService {
  private intervalId: NodeJS.Timeout | null = null;
  private currentPollPromise: Promise<void> | null = null;

  constructor(
    private readonly socialAudienceService = new SocialAudienceService(),
    private readonly executionCoordinator: SchedulerExecutionCoordinator = runWithSchedulerLock,
  ) {}

  start() {
    if (process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_ENABLED === 'false' || this.intervalId) {
      return;
    }

    const intervalMs = resolvePositiveSchedulerSetting(
      process.env.AD_PULSE_SOCIAL_AUDIENCE_SYNC_INTERVAL_MS ?? process.env.AD_PULSE_SCHEDULER_INTERVAL_MS,
      15 * 60 * 1000,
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
          schedulerLockKeys.socialAudienceSync,
          (signal) => this.runPendingSyncs(signal),
        );

        if (!execution.executed) {
          logger.info('social_audience_sync_scheduler_skipped_lock_not_acquired');
        }
      } catch (error) {
        logger.error('social_audience_sync_scheduler_poll_failed', { error });
      } finally {
        this.currentPollPromise = null;
      }
    })();

    await this.currentPollPromise;
  }

  async runPendingSyncs(signal?: AbortSignal) {
    const days = resolvePositiveSchedulerSetting(process.env.AD_PULSE_SOCIAL_AUDIENCE_RECENT_SYNC_DAYS, 7);
    const syncedConnectionIds = signal
      ? await this.socialAudienceService.syncRecentMetricsForAll(days, signal)
      : await this.socialAudienceService.syncRecentMetricsForAll(days);

    logger.info('social_audience_sync_scheduler_completed', {
      syncedConnectionIds,
      syncedCount: syncedConnectionIds.length,
    });

    return syncedConnectionIds;
  }
}

export const socialAudienceSyncSchedulerService = new SocialAudienceSyncSchedulerService();
