import { logger } from '../../../lib/logger';
import { TelegramTrackingService } from '../telegram/telegramTrackingService';
import { resolvePositiveSchedulerSetting, runWithSchedulerLock, schedulerLockKeys, type SchedulerExecutionCoordinator } from '../../../lib/schedulerLock';

export class TelegramTrackingSchedulerService {
  private intervalId: NodeJS.Timeout | null = null;
  private currentPollPromise: Promise<void> | null = null;

  constructor(
    private readonly telegramTrackingService = new TelegramTrackingService(),
    private readonly executionCoordinator: SchedulerExecutionCoordinator = runWithSchedulerLock,
  ) {}

  start() {
    if (process.env.AD_PULSE_TELEGRAM_SNAPSHOT_ENABLED === 'false' || this.intervalId) {
      return;
    }

    const intervalMs = resolvePositiveSchedulerSetting(process.env.AD_PULSE_TELEGRAM_SNAPSHOT_INTERVAL_MS, 6 * 60 * 60 * 1000);
    this.intervalId = setInterval(() => {
      void this.pollPendingSnapshots();
    }, intervalMs);
    void this.pollPendingSnapshots();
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

  private async pollPendingSnapshots() {
    if (this.currentPollPromise) {
      await this.currentPollPromise;
      return;
    }

    this.currentPollPromise = (async () => {
      try {
        const execution = await this.executionCoordinator(
          schedulerLockKeys.telegramTrackingSnapshots,
          (signal) => this.runPendingSnapshots(signal),
        );

        if (!execution.executed) {
          logger.info('telegram_tracking_snapshot_scheduler_skipped_lock_not_acquired');
        }
      } catch (error) {
        logger.error('telegram_tracking_snapshot_scheduler_poll_failed', { error });
      } finally {
        this.currentPollPromise = null;
      }
    })();

    await this.currentPollPromise;
  }

  async runPendingSnapshots(signal?: AbortSignal) {
    const result = signal
      ? await this.telegramTrackingService.recordDailyMemberCountSnapshots(signal)
      : await this.telegramTrackingService.recordDailyMemberCountSnapshots();
    logger.info('telegram_tracking_snapshot_scheduler_completed', {
      workspaceCount: result.size,
    });
    return result;
  }
}

export const telegramTrackingSchedulerService = new TelegramTrackingSchedulerService();
