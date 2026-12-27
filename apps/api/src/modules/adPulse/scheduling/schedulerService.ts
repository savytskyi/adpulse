import { loadScheduledReportRetries, recoverAbandonedReportDeliveries, scheduledReportSlot, shouldAttemptScheduledReport, type ScheduledReportRetry } from '../delivery/scheduledReportDelivery';
import { parseStoredChannels, withoutUnconfiguredEmail } from '../delivery/deliveryChannels';
import { canonicalReportingTimezone, zonedDateString } from '../reportContract/reportCalendar';
import prisma from '../../../lib/database';
import { DomainRatingService } from '../domainRating/domainRatingService';
import { ReportingService } from '../reporting/reportingService';
import { recoverInterruptedReportRuns } from '../reporting/reportRunCommit';
import { hasActiveWorkspaceSubscription, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import { mapWithConcurrency } from '../../../lib/boundedConcurrency';
import { logger } from '../../../lib/logger';
import { getScheduledReportReadiness } from './reportDeliveryReadiness';
import { supportedAdPlatformDbValues } from '../adMetrics/platformCatalog';
import { findDueSnapshotDates } from '../reportData/dailySnapshots';
import { findSnapshotDatesToRefresh } from '../reportData/snapshotRefresh';
import { shiftDateString } from '../reportContract/reportRanges';
import { resolvePositiveSchedulerSetting, runWithSchedulerLock, SchedulerLockLostError, schedulerLockKeys, type SchedulerExecutionCoordinator } from '../../../lib/schedulerLock';

const DEFAULT_REPORT_QUEUE_CONCURRENCY = 3;
const MAX_REPORT_QUEUE_CONCURRENCY = 10;
const DEFAULT_REPORT_FAILURE_BACKOFF_MS = 15 * 60 * 1000;

type ScheduledReportConfig = {
  userId: string;
  workspaceId: string;
  timezone: string;
  deliveryTime: string;
  lastDeliveredAt: Date | null;
  dailyBriefEnabled?: boolean;
  deliveryChannels?: unknown;
  deliveryCadence?: 'DAILY' | 'WEEKLY';
  deliveryWeekday?: number | null;
};


type SilentSnapshotWorkspace = {
  userId: string;
  workspaceId: string;
  timezone: string;
};

type WorkspaceDomainRatingConfig = {
  id: string;
  ownerUserId: string;
  domainRatingTarget: string | null;
};

const LATE_DELIVERY_TIME = '22:00';
const LATE_DELIVERY_GRACE_MINUTES = 120;

function resolveReportQueueConcurrency() {
  return Math.min(
    resolvePositiveSchedulerSetting(process.env.AD_PULSE_REPORT_QUEUE_CONCURRENCY, DEFAULT_REPORT_QUEUE_CONCURRENCY),
    MAX_REPORT_QUEUE_CONCURRENCY,
  );
}

function zonedParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const weekdayFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  });
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  const parts = formatter.formatToParts(date);
  return {
    day: `${parts.find((part) => part.type === 'year')?.value || '1970'}-${parts.find((part) => part.type === 'month')?.value || '01'}-${parts.find((part) => part.type === 'day')?.value || '01'}`,
    time: `${parts.find((part) => part.type === 'hour')?.value || '00'}:${parts.find((part) => part.type === 'minute')?.value || '00'}`,
    weekday: weekdayMap[weekdayFormatter.format(date)] ?? 0,
  };
}

function weekKey(day: string, weekday: number): string {
  const anchor = new Date(`${day}T00:00:00.000Z`);
  anchor.setUTCDate(anchor.getUTCDate() - weekday);
  return anchor.toISOString().slice(0, 10);
}

function dateToString(value: Date) {
  return value.toISOString().slice(0, 10);
}



export function isReportDue(
  config: {
    timezone: string;
    deliveryTime: string;
    lastDeliveredAt: Date | null;
    deliveryCadence?: 'DAILY' | 'WEEKLY';
    deliveryWeekday?: number | null;
  },
  now = new Date(),
): boolean {
  const timezone = canonicalReportingTimezone(config.timezone);
  if (!timezone) return false;
  const current = zonedParts(now, timezone);
  if (current.time < config.deliveryTime) {
    return false;
  }

  const cadence = config.deliveryCadence || 'DAILY';
  const deliveryWeekday = config.deliveryWeekday ?? 1;

  if (cadence === 'WEEKLY' && current.weekday !== deliveryWeekday) {
    return false;
  }

  if (!config.lastDeliveredAt) {
    return true;
  }

  const lastDelivered = zonedParts(config.lastDeliveredAt, timezone);
  if (cadence === 'WEEKLY') {
    return weekKey(lastDelivered.day, lastDelivered.weekday) !== weekKey(current.day, current.weekday);
  }

  return lastDelivered.day !== current.day;
}

/**
 * When the report that is due now was scheduled, or null if none is due. A delivery time late in the evening can fall
 * between the last poll of its day and midnight. The first polls of the next day still send that report, dated to its
 * own day.
 */
export function resolveReportDueAt(config: Parameters<typeof isReportDue>[0], now = new Date()): Date | null {
  if (isReportDue(config, now)) return now;
  const timezone = canonicalReportingTimezone(config.timezone);
  if (!timezone || config.deliveryTime < LATE_DELIVERY_TIME) return null;
  const [hours, minutes] = zonedParts(now, timezone).time.split(':').map(Number);
  const minutesIntoDay = hours * 60 + minutes;
  if (minutesIntoDay >= LATE_DELIVERY_GRACE_MINUTES) return null;
  const endOfPreviousDay = new Date(now.getTime() - (minutesIntoDay + 1) * 60_000);
  return isReportDue(config, endOfPreviousDay) ? endOfPreviousDay : null;
}

export class AdPulseSchedulerService {
  private intervalId: NodeJS.Timeout | null = null;
  private currentPollPromise: Promise<void> | null = null;
  private readonly reportFailureBackoffs = new Map<string, number>();
  private readonly snapshotFailureBackoffs = new Map<string, number>();

  constructor(
    private readonly reportingService = new ReportingService(),
    private readonly executionCoordinator: SchedulerExecutionCoordinator = runWithSchedulerLock,
    private readonly domainRatingService = new DomainRatingService(),
  ) {}

  start() {
    if (process.env.AD_PULSE_SCHEDULER_ENABLED === 'false' || this.intervalId) {
      return;
    }

    const intervalMs = resolvePositiveSchedulerSetting(process.env.AD_PULSE_SCHEDULER_INTERVAL_MS, 15 * 60 * 1000);
    this.intervalId = setInterval(() => {
      void this.pollPendingReports();
    }, intervalMs);
    void this.pollPendingReports();
  }

  async stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    await this.currentPollPromise;
  }

  private async pollPendingReports() {
    if (this.currentPollPromise) {
      await this.currentPollPromise;
      return;
    }

    this.currentPollPromise = (async () => {
      try {
        const execution = await this.executionCoordinator(
          schedulerLockKeys.reports,
          (signal) => this.runPendingReports(signal),
        );

        if (!execution.executed) {
          logger.info('scheduler_run_skipped_lock_not_acquired');
        }
      } catch (error) {
        logger.error('scheduler_poll_failed', { error });
      } finally {
        this.currentPollPromise = null;
      }
    })();

    await this.currentPollPromise;
  }

  async runPendingReports(signal?: AbortSignal) {
    signal?.throwIfAborted();

    const configs = await prisma.reportConfig.findMany({
      where: { isEnabled: true },
      orderBy: { updatedAt: 'asc' },
      select: {
        userId: true,
        workspaceId: true,
        timezone: true,
        deliveryTime: true,
        deliveryCadence: true,
        deliveryWeekday: true,
        dailyBriefEnabled: true,
        deliveryChannels: true,
        lastDeliveredAt: true,
      },
    });

    signal?.throwIfAborted();

    const now = new Date();
    await recoverInterruptedReportRuns(now);
    await recoverAbandonedReportDeliveries(now);
    const retries = await loadScheduledReportRetries(configs.map((config) => config.workspaceId), now);
    const skippedBackoffWorkspaceIds: string[] = [];
    const dueConfigs = configs.filter((config) => {
      if (config.dailyBriefEnabled === false) {
        return false;
      }

      if (!resolveReportDueAt(config, now) && !retries.has(config.workspaceId)) {
        return false;
      }

      if (this.isBackedOff(this.reportFailureBackoffs, config.workspaceId, now)) {
        skippedBackoffWorkspaceIds.push(config.workspaceId);
        return false;
      }

      return true;
    });
    const processedWorkspaceIdSet = new Set<string>();
    const failedWorkspaceIdSet = new Set<string>();

    await mapWithConcurrency(
      dueConfigs,
      resolveReportQueueConcurrency(),
      (config) => this.processScheduledReportConfig(config, now, retries.get(config.workspaceId), processedWorkspaceIdSet, failedWorkspaceIdSet, signal),
      signal,
    );

    const silentSnapshotResult = await this.runSilentDailySnapshots(now, signal);
    const domainRatingResult = await this.runDomainRatingSnapshots(now, signal);

    const processedWorkspaceIds = dueConfigs
      .map((config) => config.workspaceId)
      .filter((workspaceId) => processedWorkspaceIdSet.has(workspaceId));
    const failedWorkspaceIds = dueConfigs
      .map((config) => config.workspaceId)
      .filter((workspaceId) => failedWorkspaceIdSet.has(workspaceId));

    logger.info('scheduler_run_completed', {
      processedWorkspaceIds,
      failedWorkspaceIds,
      skippedBackoffWorkspaceIds,
      processedCount: processedWorkspaceIds.length,
      failedCount: failedWorkspaceIds.length,
      skippedBackoffCount: skippedBackoffWorkspaceIds.length,
      dueCount: dueConfigs.length,
      silentSnapshotWorkspaceIds: silentSnapshotResult.processedWorkspaceIds,
      silentSnapshotFailedWorkspaceIds: silentSnapshotResult.failedWorkspaceIds,
      domainRatingWorkspaceIds: domainRatingResult.processedWorkspaceIds,
      domainRatingFailedWorkspaceIds: domainRatingResult.failedWorkspaceIds,
    });

    return processedWorkspaceIds;
  }

  private isBackedOff(backoffs: Map<string, number>, workspaceId: string, now: Date) {
    const backoffUntil = backoffs.get(workspaceId);
    if (!backoffUntil) {
      return false;
    }

    if (backoffUntil > now.getTime()) {
      return true;
    }

    backoffs.delete(workspaceId);
    return false;
  }

  private backoff(backoffs: Map<string, number>, workspaceId: string) {
    backoffs.set(
      workspaceId,
      Date.now() + resolvePositiveSchedulerSetting(
        process.env.AD_PULSE_REPORT_FAILURE_BACKOFF_MS,
        DEFAULT_REPORT_FAILURE_BACKOFF_MS,
      ),
    );
  }

  private async loadSilentSnapshotWorkspaces(): Promise<SilentSnapshotWorkspace[]> {
    const accounts = await prisma.adAccount.findMany({
      where: {
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: {
          platform: { in: supportedAdPlatformDbValues },
          status: { in: ['CONNECTED'] },
        },
      },
      select: {
        userId: true,
        workspaceId: true,
        workspace: { select: { reportConfigs: { select: { timezone: true }, take: 1 } } },
      },
      distinct: ['workspaceId'],
    });

    return accounts
      .map((account) => ({
        userId: account.userId,
        workspaceId: account.workspaceId,
        timezone: canonicalReportingTimezone(account.workspace?.reportConfigs[0]?.timezone) || 'UTC',
      }))
      .sort((left, right) => left.workspaceId.localeCompare(right.workspaceId));
  }

  private async runSilentDailySnapshots(now: Date, signal?: AbortSignal) {
    const workspaces = (await this.loadSilentSnapshotWorkspaces()).map((workspace) => ({
      ...workspace,
      snapshotDate: shiftDateString(zonedDateString(now, workspace.timezone), -1),
    }));
    const isDue = await Promise.all(workspaces.map(async ({ userId, workspaceId, snapshotDate }) => (
      !this.isBackedOff(this.snapshotFailureBackoffs, workspaceId, now)
      && (await findDueSnapshotDates(prisma, { userId, workspaceId }, [snapshotDate], now)).length > 0
    )));
    const missingSnapshotWorkspaces = workspaces.filter((_, index) => isDue[index]);
    const processedWorkspaceIds = new Set<string>();
    const failedWorkspaceIds = new Set<string>();

    await mapWithConcurrency(
      missingSnapshotWorkspaces,
      resolveReportQueueConcurrency(),
      (workspace) => this.processSilentDailySnapshot(workspace, workspace.snapshotDate, processedWorkspaceIds, failedWorkspaceIds, signal),
      signal,
    );

    await mapWithConcurrency(
      workspaces,
      resolveReportQueueConcurrency(),
      (workspace) => this.refreshDailySnapshots(workspace, now, failedWorkspaceIds, signal),
      signal,
    );

    return {
      processedWorkspaceIds: missingSnapshotWorkspaces
        .filter((workspace) => processedWorkspaceIds.has(workspace.workspaceId))
        .map((workspace) => workspace.workspaceId),
      failedWorkspaceIds: workspaces
        .filter((workspace) => failedWorkspaceIds.has(workspace.workspaceId))
        .map((workspace) => workspace.workspaceId),
    };
  }

  /** Reads earlier days again when they can have changed. Changed figures become a new snapshot, see snapshotRefresh. */
  private async refreshDailySnapshots(workspace: SilentSnapshotWorkspace, now: Date, failedWorkspaceIds: Set<string>, signal?: AbortSignal) {
    if (this.isBackedOff(this.snapshotFailureBackoffs, workspace.workspaceId, now)) return;
    let dates: string[];
    try {
      dates = await findSnapshotDatesToRefresh({ userId: workspace.userId, workspaceId: workspace.workspaceId }, now);
    } catch (error) {
      logger.error('daily_snapshot_refresh_check_failed', { workspaceId: workspace.workspaceId, error });
      return;
    }
    for (const date of dates) {
      signal?.throwIfAborted();
      const failed = new Set<string>();
      await this.processSilentDailySnapshot(workspace, date, new Set(), failed, signal);
      if (failed.size > 0) {
        failedWorkspaceIds.add(workspace.workspaceId);
        return;
      }
    }
    if (dates.length > 0) logger.info('daily_snapshots_refreshed', { workspaceId: workspace.workspaceId, dates });
  }

  private async processSilentDailySnapshot(
    workspace: SilentSnapshotWorkspace,
    snapshotDate: string,
    processedWorkspaceIds: Set<string>,
    failedWorkspaceIds: Set<string>,
    signal?: AbortSignal,
  ) {
    try {
      if (!(await hasActiveWorkspaceSubscription({ id: workspace.workspaceId, ownerUserId: workspace.userId }, workspaceSubscriptionMaintenanceOptions))) {
        return;
      }

      signal?.throwIfAborted();

      const report = await this.generateSilentDailySnapshot(workspace, snapshotDate, signal);
      if (report?.provenance && report.provenance.completeness !== 'complete') {
        // The run is kept with its status. findDueSnapshotDates tries the date again after a backoff.
        logger.warn('silent_daily_snapshot_incomplete', {
          snapshotDate,
          completeness: report.provenance.completeness,
          unavailableAccountCount: report.provenance.unavailableAccountScopeKeys?.length ?? 0,
        });
      }

      processedWorkspaceIds.add(workspace.workspaceId);
    } catch (error) {
      if (error instanceof SchedulerLockLostError || (signal?.aborted && error === signal.reason)) {
        throw error;
      }

      failedWorkspaceIds.add(workspace.workspaceId);
      this.backoff(this.snapshotFailureBackoffs, workspace.workspaceId);
      logger.error('silent_daily_snapshot_failed_user', {
        userId: workspace.userId,
        workspaceId: workspace.workspaceId,
        snapshotDate,
        error,
      });
    }
  }

  private async generateSilentDailySnapshot(workspace: SilentSnapshotWorkspace, snapshotDate: string, signal?: AbortSignal) {
    const input = { startDate: snapshotDate, endDate: snapshotDate, disableComparison: true as const, purpose: 'daily_snapshot' as const };
    const scope = { userId: workspace.userId, workspaceId: workspace.workspaceId };
    if (signal) {
      return this.reportingService.generateReport(scope, false, input, signal);
    }

    return this.reportingService.generateReport(scope, false, input);
  }

  private async loadDomainRatingWorkspaces(): Promise<WorkspaceDomainRatingConfig[]> {
    return prisma.workspace.findMany({
      where: {
        domainRatingTarget: { not: null },
      },
      orderBy: { updatedAt: 'asc' },
      select: {
        id: true,
        ownerUserId: true,
        domainRatingTarget: true,
      },
    });
  }

  private async runDomainRatingSnapshots(now: Date, signal?: AbortSignal) {
    const snapshotDate = dateToString(now);
    const workspaces = await this.loadDomainRatingWorkspaces();
    const processedWorkspaceIds = new Set<string>();
    const failedWorkspaceIds = new Set<string>();

    await mapWithConcurrency(
      workspaces,
      resolveReportQueueConcurrency(),
      (workspace) => this.processDomainRatingSnapshot(workspace, snapshotDate, processedWorkspaceIds, failedWorkspaceIds, signal),
      signal,
    );

    return {
      processedWorkspaceIds: workspaces.filter((workspace) => processedWorkspaceIds.has(workspace.id)).map((workspace) => workspace.id),
      failedWorkspaceIds: workspaces.filter((workspace) => failedWorkspaceIds.has(workspace.id)).map((workspace) => workspace.id),
    };
  }

  private async processDomainRatingSnapshot(
    workspace: WorkspaceDomainRatingConfig,
    snapshotDate: string,
    processedWorkspaceIds: Set<string>,
    failedWorkspaceIds: Set<string>,
    signal?: AbortSignal,
  ) {
    try {
      if (!(await hasActiveWorkspaceSubscription(workspace, workspaceSubscriptionMaintenanceOptions))) {
        return;
      }

      signal?.throwIfAborted();

      await this.domainRatingService.syncWorkspaceDomainRating(workspace.id, {
        date: snapshotDate,
        target: workspace.domainRatingTarget,
      });

      processedWorkspaceIds.add(workspace.id);
    } catch (error) {
      if (signal?.aborted && error === signal.reason) {
        throw error;
      }

      failedWorkspaceIds.add(workspace.id);
      logger.error('domain_rating_snapshot_failed_workspace', {
        workspaceId: workspace.id,
        snapshotDate,
        error,
      });
    }
  }

  private async processScheduledReportConfig(
    config: ScheduledReportConfig,
    now: Date,
    retry: ScheduledReportRetry | undefined,
    processedWorkspaceIds: Set<string>,
    failedWorkspaceIds: Set<string>,
    signal?: AbortSignal,
  ) {
    try {
      if (!(await hasActiveWorkspaceSubscription({ id: config.workspaceId, ownerUserId: config.userId }, workspaceSubscriptionMaintenanceOptions))) {
        return;
      }

      signal?.throwIfAborted();

      const readiness = await getScheduledReportReadiness({ id: config.workspaceId, ownerUserId: config.userId });
      if (readiness.state === 'idle') {
        return;
      }
      if (readiness.state === 'blocked') {
        // Nothing is sent and the saved scope stays. The same status is shown with the report settings.
        failedWorkspaceIds.add(config.workspaceId);
        this.backoff(this.reportFailureBackoffs, config.workspaceId);
        logger.warn('scheduled_report_scope_unavailable', {
          workspaceId: config.workspaceId,
          state: readiness.scope.state,
          unavailableAccounts: readiness.scope.unavailableAccounts.map(({ id, reason }) => ({ id, reason })),
        });
        return;
      }

      signal?.throwIfAborted();

      const dueAt = resolveReportDueAt(config, now);
      const storedChannels = parseStoredChannels(config.deliveryChannels);
      const channels = withoutUnconfiguredEmail(storedChannels);
      // An email-only schedule has nothing to send on a server without an email service.
      if (storedChannels.length > 0 && channels.length === 0) return;
      const slot = dueAt ? scheduledReportSlot(dueAt, config.timezone, config.deliveryCadence) : retry?.slot;
      const attemptCurrent = slot && dueAt && await shouldAttemptScheduledReport(config.workspaceId, slot, channels, now);
      const retryChannels = retry?.channels.filter((channel) => channels.includes(channel)) || [];
      const input = attemptCurrent && dueAt ? { scheduledAt: dueAt } : retry && retryChannels.length > 0
        ? { scheduledAt: retry.scheduledAt, scheduledSlot: retry.slot, deliveryChannels: retryChannels }
        : null;
      if (!input) return;
      if (!attemptCurrent && retry && !await shouldAttemptScheduledReport(config.workspaceId, retry.slot, retryChannels, now)) return;

      signal?.throwIfAborted();
      const scope = { userId: config.userId, workspaceId: config.workspaceId };
      if (signal) {
        await this.reportingService.generateReport(scope, true, input, signal);
      } else {
        await this.reportingService.generateReport(scope, true, input);
      }

      signal?.throwIfAborted();
      this.reportFailureBackoffs.delete(config.workspaceId);
      processedWorkspaceIds.add(config.workspaceId);
    } catch (error) {
      if (error instanceof SchedulerLockLostError || (signal?.aborted && error === signal.reason)) {
        throw error;
      }

      failedWorkspaceIds.add(config.workspaceId);
      this.backoff(this.reportFailureBackoffs, config.workspaceId);
      logger.error('scheduler_run_failed_user', {
        userId: config.userId,
        workspaceId: config.workspaceId,
        error,
      });
    }
  }

  async runForWorkspace(workspace: { id: string; ownerUserId: string }) {
    return this.reportingService.generateReport({ userId: workspace.ownerUserId, workspaceId: workspace.id }, true);
  }
}

export const adPulseSchedulerService = new AdPulseSchedulerService();
