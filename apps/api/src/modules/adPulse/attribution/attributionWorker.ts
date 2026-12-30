import { logger } from '../../../lib/logger';
import prisma from '../../../lib/database';
import { hasActiveWorkspaceSubscription, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import {
  DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  SUPPORTED_ATTRIBUTION_MODELS,
  canonicalAttributionService,
  conversionEventFilter,
  subtractDays,
  type CanonicalAttributionService,
} from './attributionService';
import {
  resolvePositiveSchedulerSetting,
  runWithSchedulerLock,
  SchedulerLockLostError,
  schedulerLockKeys,
  type SchedulerExecutionCoordinator,
} from '../../../lib/schedulerLock';

const DEFAULT_ATTRIBUTION_WORKER_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_ATTRIBUTION_WORKER_BATCH_SIZE = 100;

function resolveBatchSize() {
  return resolvePositiveSchedulerSetting(
    process.env.AD_PULSE_ATTRIBUTION_BATCH_SIZE,
    DEFAULT_ATTRIBUTION_WORKER_BATCH_SIZE,
  );
}

function resolveLateArrivalLookbackDays() {
  return resolvePositiveSchedulerSetting(
    process.env.AD_PULSE_ATTRIBUTION_LATE_ARRIVAL_LOOKBACK_DAYS,
    DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  );
}

export class AttributionWorker {
  private intervalId: NodeJS.Timeout | null = null;
  private currentRunPromise: Promise<void> | null = null;

  constructor(
    private readonly attributionService: CanonicalAttributionService = canonicalAttributionService,
    private readonly executionCoordinator: SchedulerExecutionCoordinator = runWithSchedulerLock,
  ) {}

  start() {
    if (process.env.AD_PULSE_ATTRIBUTION_WORKER_ENABLED === 'false' || this.intervalId) {
      return;
    }

    const intervalMs = resolvePositiveSchedulerSetting(
      process.env.AD_PULSE_ATTRIBUTION_WORKER_INTERVAL_MS,
      DEFAULT_ATTRIBUTION_WORKER_INTERVAL_MS,
    );
    this.intervalId = setInterval(() => {
      void this.pollPendingConversions();
    }, intervalMs);
    this.intervalId.unref?.();
    void this.pollPendingConversions();
  }

  async stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    await this.currentRunPromise;
  }

  private async pollPendingConversions() {
    if (this.currentRunPromise) {
      await this.currentRunPromise;
      return;
    }

    this.currentRunPromise = (async () => {
      try {
        const execution = await this.executionCoordinator(
          schedulerLockKeys.attribution,
          (signal) => this.runBatch(signal),
        );

        if (!execution.executed) {
          logger.info('attribution_worker_skipped_lock_not_acquired');
        }
      } catch (error) {
        logger.error('attribution_worker_failed', {
          stage: 'attribution',
          outcome: error instanceof SchedulerLockLostError ? 'superseded' : 'failed',
          error,
        });
      } finally {
        this.currentRunPromise = null;
      }
    })();

    await this.currentRunPromise;
  }

  async runBatch(signal?: AbortSignal) {
    const startedAt = Date.now();
    signal?.throwIfAborted();
    const lateArrivalLookbackDays = resolveLateArrivalLookbackDays();
    // A late interaction can change any conversion in this window. A workspace without one has nothing to do.
    const workspaces = await prisma.workspace.findMany({
      where: {
        deletionRequestedAt: null,
        adPulseEvents: { some: { occurredAt: { gte: subtractDays(new Date(), lateArrivalLookbackDays) }, OR: conversionEventFilter } },
      },
      select: { id: true, ownerUserId: true },
    });
    const batchOptions = {
      attributionModels: [...SUPPORTED_ATTRIBUTION_MODELS],
      batchSize: resolveBatchSize(),
      lateArrivalLookbackDays,
    };
    const result = {
      processed: 0,
      attributed: 0,
      direct: 0,
      workspaces: [] as Array<{ workspaceId: string; processed: number; attributed: number; direct: number }>,
    };

    let failedCount = 0;

    for (const workspace of workspaces) {
      signal?.throwIfAborted();
      let workspaceResult: Awaited<ReturnType<CanonicalAttributionService['processPendingConversions']>>;
      try {
        if (!await hasActiveWorkspaceSubscription(workspace, workspaceSubscriptionMaintenanceOptions)) continue;
        workspaceResult = await this.attributionService.processPendingConversions({
          ...batchOptions,
          projectId: workspace.ownerUserId,
          workspaceId: workspace.id,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof SchedulerLockLostError) throw error;
        // One workspace must not keep the ones after it from being processed.
        failedCount += 1;
        logger.warn('attribution_workspace_failed', { stage: 'attribution', outcome: 'failed', retryStatus: 'scheduled', error });
        continue;
      }
      result.processed += workspaceResult.processed;
      result.attributed += workspaceResult.attributed;
      result.direct += workspaceResult.direct;
      result.workspaces.push({
        workspaceId: workspace.id,
        processed: workspaceResult.processed,
        attributed: workspaceResult.attributed,
        direct: workspaceResult.direct,
      });
    }

    logger.info('attribution_worker_completed', {
      stage: 'attribution',
      outcome: failedCount ? 'incomplete' : 'complete',
      durationMs: Date.now() - startedAt,
      workspaceCount: workspaces.length,
      processedCount: result.processed,
      failedCount,
    });
    return result;
  }
}

export const attributionWorker = new AttributionWorker();
