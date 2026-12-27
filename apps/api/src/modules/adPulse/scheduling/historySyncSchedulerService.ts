import { logger } from '../../../lib/logger';
import { classifyOperationalError, type OperationalErrorCode } from '../../../lib/operationalError';
import { SocialAudienceService } from '../socialAudience/socialAudienceService';
import {
  resolvePositiveSchedulerSetting,
  runWithSchedulerLock,
  SchedulerLockLostError,
  schedulerLockKeys,
  type SchedulerExecutionCoordinator,
} from '../../../lib/schedulerLock';
import { AdDailySyncService } from '../adAccounts/adDailySyncService';
import { PaymentDailyAggregationService } from '../payments/paymentDailyAggregationService';
import {
  collectionRetryDelayMs, collectionStages, CollectionStateStore, isCollectionDue, type CollectionStage,
} from '../history/collectionState';
import { canonicalReportingTimezone, shiftDateString, zonedDateString } from '../reportContract/reportCalendar';

const DEFAULT_HISTORY_SYNC_INTERVAL_MS = 15 * 60 * 1000;
const DEFAULT_HISTORY_SYNC_CRON = '0 3 * * *';
const DEFAULT_MAX_ATTEMPTS = 6;
const DEFAULT_CHECKPOINT_ALERT_HOURS = 48;

function parseDailyCron(value: string | undefined) {
  const [minuteValue, hourValue, dayOfMonth, month, dayOfWeek] = (value || DEFAULT_HISTORY_SYNC_CRON).trim().split(/\s+/);
  const minute = Number(minuteValue);
  const hour = Number(hourValue);

  if (
    Number.isInteger(minute)
    && minute >= 0
    && minute <= 59
    && Number.isInteger(hour)
    && hour >= 0
    && hour <= 23
    && dayOfMonth === '*'
    && month === '*'
    && dayOfWeek === '*'
  ) {
    return { hour, minute };
  }

  return { hour: 3, minute: 0 };
}

/** Every replica must use the same clock. Without a setting this is the time zone of the process. */
function schedulerTimezone() {
  return canonicalReportingTimezone(process.env.ADPULSE_HISTORY_SYNC_TIMEZONE)
    || Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The latest day whose scheduled time has passed. Before today's time this is still yesterday. */
export function scheduledCollectionDay(now: Date, timezone = schedulerTimezone()) {
  const { hour, minute } = parseDailyCron(process.env.ADPULSE_HISTORY_SYNC_CRON);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(now);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const today = zonedDateString(now, timezone);
  return read('hour') * 60 + read('minute') >= hour * 60 + minute ? today : shiftDateString(today, -1);
}

type StageRun = { completeCount: number; pendingTargetIds: string[]; errorCode?: OperationalErrorCode; checkpointAgeMs?: number };

export class AdPulseHistorySyncSchedulerService {
  private intervalId: NodeJS.Timeout | null = null;
  private currentPollPromise: Promise<void> | null = null;

  constructor(
    private readonly adDailySyncService = new AdDailySyncService(),
    private readonly socialAudienceService = new SocialAudienceService(),
    private readonly paymentDailyAggregationService = new PaymentDailyAggregationService(),
    private readonly executionCoordinator: SchedulerExecutionCoordinator = runWithSchedulerLock,
    private readonly collectionState: Pick<CollectionStateStore, 'load' | 'begin' | 'finish' | 'lastCompletedAt'> = new CollectionStateStore(),
  ) {}

  start() {
    if (process.env.ADPULSE_HISTORY_SYNC_ENABLED === 'false' || this.intervalId) {
      return;
    }

    const intervalMs = resolvePositiveSchedulerSetting(
      process.env.ADPULSE_HISTORY_SYNC_INTERVAL_MS,
      DEFAULT_HISTORY_SYNC_INTERVAL_MS,
    );

    this.intervalId = setInterval(() => {
      void this.pollIfDue();
    }, intervalMs);
    this.intervalId.unref?.();
    void this.pollIfDue();
  }

  async stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    await this.currentPollPromise;
  }

  private maxAttempts() {
    return resolvePositiveSchedulerSetting(process.env.ADPULSE_HISTORY_SYNC_MAX_ATTEMPTS, DEFAULT_MAX_ATTEMPTS);
  }

  private async dueStages(scheduledFor: string, now: Date) {
    const states = await this.collectionState.load(scheduledFor);
    return collectionStages
      .filter((stage) => isCollectionDue(states.get(stage), now, this.maxAttempts()))
      .map((stage) => ({ stage, pendingTargetIds: states.get(stage)?.pendingTargetIds || [] }));
  }

  private async pollIfDue() {
    if (this.currentPollPromise) {
      await this.currentPollPromise;
      return;
    }

    this.currentPollPromise = (async () => {
      try {
        const scheduledFor = scheduledCollectionDay(new Date());
        if ((await this.dueStages(scheduledFor, new Date())).length > 0) {
          const execution = await this.executionCoordinator(
            schedulerLockKeys.historySync,
            (signal) => this.runPendingHistorySync(scheduledFor, signal),
          );
          if (!execution.executed) logger.info('adpulse_history_sync_scheduler_skipped_lock_not_acquired');
        }
        await this.reportCheckpointAge();
      } catch (error) {
        logger.error('adpulse_history_sync_scheduler_poll_failed', {
          outcome: error instanceof SchedulerLockLostError ? 'superseded' : 'failed',
          error,
        });
      } finally {
        this.currentPollPromise = null;
      }
    })();

    await this.currentPollPromise;
  }

  /** Alert on this event: its age keeps growing for as long as a stage does not collect everything. */
  private async reportCheckpointAge() {
    const alertAfterMs = resolvePositiveSchedulerSetting(
      process.env.ADPULSE_HISTORY_CHECKPOINT_ALERT_HOURS, DEFAULT_CHECKPOINT_ALERT_HOURS,
    ) * 60 * 60_000;
    const completed = await this.collectionState.lastCompletedAt();
    for (const [stage, completedAt] of completed) {
      // A stage that was never complete has no age.
      const checkpointAgeMs = completedAt ? Date.now() - completedAt.getTime() : undefined;
      const isStale = checkpointAgeMs === undefined || checkpointAgeMs > alertAfterMs;
      logger[isStale ? 'warn' : 'info']('adpulse_history_checkpoint_age', { stage, complete: !isStale, checkpointAgeMs });
    }
  }

  private async runStage(stage: CollectionStage, onlyIds: string[] | undefined, signal?: AbortSignal): Promise<StageRun> {
    const pendingTargetIds: string[] = [];
    let errorCode: OperationalErrorCode | undefined;
    const options = {
      onlyIds,
      onIncomplete: (targetId: string, error?: unknown) => {
        pendingTargetIds.push(targetId);
        if (error) errorCode ??= classifyOperationalError(error);
      },
    };

    if (stage === 'ads') {
      const result = await this.adDailySyncService.syncRecentForAll(signal, options);
      return {
        completeCount: result.processedAccountIds.length, pendingTargetIds, errorCode, checkpointAgeMs: result.checkpointAgeMs,
      };
    }
    const completed = stage === 'audience'
      ? await this.socialAudienceService.syncRecentMetricsForAll(7, signal, options)
      : await this.paymentDailyAggregationService.aggregateRecentForAll(this.paymentDailyAggregationService.getRollingDays(), signal, options);
    return { completeCount: completed.length, pendingTargetIds, errorCode };
  }

  /** Collects the stages of one scheduled day that are still due, and records what each one achieved. */
  async runPendingHistorySync(scheduledFor: string, signal?: AbortSignal) {
    const results: Array<{ stage: CollectionStage; status: 'COMPLETE' | 'INCOMPLETE' }> = [];

    // Read again under the lease: another replica may have finished since the poll.
    for (const { stage, pendingTargetIds } of await this.dueStages(scheduledFor, new Date())) {
      signal?.throwIfAborted();
      const startedAt = new Date();
      const { attempts } = await this.collectionState.begin(stage, scheduledFor, startedAt);
      let run: StageRun;
      let failure: unknown;
      try {
        run = await this.runStage(stage, pendingTargetIds.length ? pendingTargetIds : undefined, signal);
        signal?.throwIfAborted();
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof SchedulerLockLostError) throw error;
        failure = error;
        // The stage did not report its targets, so the next attempt keeps the previous scope.
        run = { completeCount: 0, pendingTargetIds, errorCode: classifyOperationalError(error) };
      }

      const isComplete = failure === undefined && run.pendingTargetIds.length === 0;
      const finishedAt = new Date();
      const retryDelayMs = isComplete || attempts >= this.maxAttempts() ? null : collectionRetryDelayMs(attempts);
      await this.collectionState.finish(stage, scheduledFor, {
        status: isComplete ? 'COMPLETE' : 'INCOMPLETE',
        completeCount: run.completeCount,
        pendingTargetIds: run.pendingTargetIds,
        lastErrorCode: isComplete ? null : run.errorCode ?? null,
        nextAttemptAt: retryDelayMs === null ? null : new Date(finishedAt.getTime() + retryDelayMs),
        finishedAt,
      });
      results.push({ stage, status: isComplete ? 'COMPLETE' : 'INCOMPLETE' });

      logger[isComplete ? 'info' : 'warn']('adpulse_history_stage_finished', {
        stage,
        outcome: isComplete ? 'complete' : failure === undefined ? 'incomplete' : 'failed',
        complete: isComplete,
        attempt: attempts,
        completeCount: run.completeCount,
        incompleteCount: run.pendingTargetIds.length,
        retryStatus: retryDelayMs !== null ? 'scheduled' : !isComplete ? 'exhausted' : attempts > 1 ? 'recovered' : 'none',
        nextRetryInMs: retryDelayMs ?? undefined,
        errorCode: run.errorCode,
        checkpointAgeMs: run.checkpointAgeMs,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        ...(failure === undefined ? {} : { error: failure }),
      });
    }

    return results;
  }
}

export const adPulseHistorySyncSchedulerService = new AdPulseHistorySyncSchedulerService();
