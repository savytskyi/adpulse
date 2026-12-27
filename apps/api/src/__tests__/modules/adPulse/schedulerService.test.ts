import { clearTimeout as realClearTimeout, setTimeout as realSetTimeout } from 'node:timers';

jest.mock('../../../modules/adPulse/delivery/scheduledReportDelivery', () => ({
  loadScheduledReportRetries: jest.fn().mockResolvedValue(new Map()),
  recoverAbandonedReportDeliveries: jest.fn(),
  scheduledReportSlot: jest.fn().mockReturnValue('daily:test'),
  shouldAttemptScheduledReport: jest.fn().mockResolvedValue(true),
}));

jest.mock('../../../lib/database', () => ({
  $transaction: jest.fn(),
  reportConfig: {
    findMany: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
  },
  reportRun: {
    findMany: jest.fn(),
  },
  workspace: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  hasActiveWorkspaceSubscription: jest.fn(),
  workspaceSubscriptionMaintenanceOptions: {
    refreshPastDue: true,
  },
}));

const mockFindDueSnapshotDates = jest.fn();
jest.mock('../../../modules/adPulse/reportData/dailySnapshots', () => ({
  findDueSnapshotDates: (...args: unknown[]) => mockFindDueSnapshotDates(...args),
}));

jest.mock('../../../modules/adPulse/scheduling/reportDeliveryReadiness', () => ({
  getScheduledReportReadiness: jest.fn(),
}));

import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { getScheduledReportReadiness } from '../../../modules/adPulse/scheduling/reportDeliveryReadiness';
import { AdPulseSchedulerService, isReportDue, resolveReportDueAt } from '../../../modules/adPulse/scheduling/schedulerService';
import { hasActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedLogger = logger as jest.Mocked<typeof logger>;
const mockedHasActiveWorkspaceSubscription = hasActiveWorkspaceSubscription as jest.Mock;
const mockedGetScheduledReportReadiness = getScheduledReportReadiness as jest.Mock;

async function flushPromises(count = 20) {
  for (let index = 0; index < count; index += 1) {
    await Promise.resolve();
  }
}

describe('AdPulseSchedulerService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.clearAllTimers();
    mockedPrisma.reportConfig.findMany.mockReset();
    mockedPrisma.adAccount.findMany.mockReset();
    mockedPrisma.reportRun.findMany.mockReset();
    mockedPrisma.workspace.findMany.mockReset();
    mockedPrisma.workspace.findFirst.mockReset();
    mockedPrisma.adAccount.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([] as any);
    mockedPrisma.workspace.findMany.mockResolvedValue([] as any);
    mockedPrisma.workspace.findFirst.mockResolvedValue(null as any);
    mockedHasActiveWorkspaceSubscription.mockReset();
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    mockFindDueSnapshotDates.mockReset();
    mockFindDueSnapshotDates.mockImplementation(async (_client: unknown, _scope: unknown, dates: string[]) => dates);
    mockedGetScheduledReportReadiness.mockReset();
    mockedGetScheduledReportReadiness.mockResolvedValue({ state: 'ready' });
    delete process.env.AD_PULSE_SCHEDULER_ENABLED;
    delete process.env.AD_PULSE_SCHEDULER_INTERVAL_MS;
    delete process.env.AD_PULSE_REPORT_QUEUE_CONCURRENCY;
    delete process.env.AD_PULSE_REPORT_FAILURE_BACKOFF_MS;
  });

  afterEach(() => {
    jest.useRealTimers();
    if (typeof globalThis.setTimeout === 'undefined') {
      (globalThis as any).setTimeout = realSetTimeout;
    }
    if (typeof globalThis.clearTimeout === 'undefined') {
      (globalThis as any).clearTimeout = realClearTimeout;
    }
  });

  it('determines when a report is due', () => {
    expect(isReportDue({ timezone: 'UTC', deliveryTime: '08:00', lastDeliveredAt: null }, new Date('2026-04-11T08:15:00.000Z'))).toBe(true);
    expect(isReportDue({ timezone: 'UTC', deliveryTime: '09:00', lastDeliveredAt: null }, new Date('2026-04-11T08:15:00.000Z'))).toBe(false);
    expect(isReportDue({ timezone: 'UTC', deliveryTime: '08:00', lastDeliveredAt: new Date('2026-04-11T07:00:00.000Z') }, new Date('2026-04-11T08:15:00.000Z'))).toBe(false);
    expect(isReportDue({ timezone: 'UTC', deliveryTime: '08:00', deliveryCadence: 'WEEKLY', deliveryWeekday: 1, lastDeliveredAt: null }, new Date('2026-04-13T08:15:00.000Z'))).toBe(true);
    expect(isReportDue({ timezone: 'UTC', deliveryTime: '08:00', deliveryCadence: 'WEEKLY', deliveryWeekday: 1, lastDeliveredAt: null }, new Date('2026-04-14T08:15:00.000Z'))).toBe(false);
    expect(isReportDue({ timezone: 'UTC', deliveryTime: '08:00', deliveryCadence: 'WEEKLY', deliveryWeekday: 1, lastDeliveredAt: new Date('2026-04-13T07:00:00.000Z') }, new Date('2026-04-13T08:15:00.000Z'))).toBe(false);
  });

  it('still sends a late report that no poll reached before midnight', async () => {
    const config = { timezone: 'Europe/Berlin', deliveryTime: '23:50', lastDeliveredAt: new Date('2026-04-09T21:55:00Z') };
    const afterMidnight = new Date('2026-04-10T22:05:00Z'); // 00:05 on 11 April in Berlin
    const dueAt = resolveReportDueAt(config, afterMidnight);
    expect(dueAt?.toISOString()).toBe('2026-04-10T21:59:00.000Z');
    // Once it is sent, the same evening is not sent again, and the next one is.
    expect(resolveReportDueAt({ ...config, lastDeliveredAt: dueAt }, new Date('2026-04-10T22:20:00Z'))).toBeNull();
    expect(resolveReportDueAt({ ...config, lastDeliveredAt: dueAt }, new Date('2026-04-11T21:50:00Z'))).not.toBeNull();
    // An ordinary morning time never reaches back.
    expect(resolveReportDueAt({ ...config, deliveryTime: '08:00' }, afterMidnight)).toBeNull();
    // Weekly on Friday: found just after midnight on Saturday, not on another day.
    const weekly = { ...config, deliveryCadence: 'WEEKLY' as const, deliveryWeekday: 5, lastDeliveredAt: null };
    expect(resolveReportDueAt(weekly, afterMidnight)).not.toBeNull();
    expect(resolveReportDueAt({ ...weekly, deliveryWeekday: 4 }, afterMidnight)).toBeNull();
  });

  it('sends by Telegram when email is also selected but the server has no email service', async () => {
    const apiKey = process.env.MAILGUN_API_KEY;
    delete process.env.MAILGUN_API_KEY;
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null, deliveryChannels: ['EMAIL', 'TELEGRAM'] },
    ] as any);
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) };
    try {
      await expect(new AdPulseSchedulerService(reportingService as any).runPendingReports()).resolves.toEqual(['workspace-1']);
    } finally {
      process.env.MAILGUN_API_KEY = apiKey;
    }
  });

  it('fires after a skipped spring time and once on the repeated fall time', () => {
    const config = { timezone: 'Europe/Rome', deliveryTime: '02:30', lastDeliveredAt: null };
    expect(isReportDue(config, new Date('2026-03-29T00:59:00Z'))).toBe(false);
    expect(isReportDue(config, new Date('2026-03-29T01:00:00Z'))).toBe(true);
    const firstOccurrence = new Date('2026-10-25T00:30:00Z');
    expect(isReportDue(config, firstOccurrence)).toBe(true);
    expect(isReportDue({ ...config, lastDeliveredAt: firstOccurrence }, new Date('2026-10-25T01:30:00Z'))).toBe(false);
  });

  it('runs scheduled reports only for due active users', async () => {
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
      { userId: 'user-2', workspaceId: 'workspace-2', timezone: 'UTC', deliveryTime: '23:59', lastDeliveredAt: null },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) };
    const service = new AdPulseSchedulerService(reportingService as any);

    const result = await service.runPendingReports();

    expect(result).toEqual(['workspace-1']);
    expect(reportingService.generateReport).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, true, { scheduledAt: expect.any(Date) });
  });

  it('does not attempt an email-only schedule on a server without an email service', async () => {
    const apiKey = process.env.MAILGUN_API_KEY;
    delete process.env.MAILGUN_API_KEY;
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null, deliveryChannels: ['EMAIL'] },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const reportingService = { generateReport: jest.fn() };
    try {
      await expect(new AdPulseSchedulerService(reportingService as any).runPendingReports()).resolves.toEqual([]);
    } finally {
      process.env.MAILGUN_API_KEY = apiKey;
    }

    expect(reportingService.generateReport).not.toHaveBeenCalled();
  });

  it('skips configs with daily operator briefs disabled', async () => {
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null, dailyBriefEnabled: false },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) };
    const service = new AdPulseSchedulerService(reportingService as any);

    await expect(service.runPendingReports()).resolves.toEqual([]);

    expect(mockedHasActiveWorkspaceSubscription).not.toHaveBeenCalled();
    expect(reportingService.generateReport).not.toHaveBeenCalled();
  });

  it('uses the previous workspace day for silent snapshots near midnight UTC', async () => {
    jest.setSystemTime(new Date('2026-03-29T22:30:00Z'));
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      { userId: 'owner', workspaceId: 'rome', workspace: { reportConfigs: [{ timezone: 'Europe/Rome' }] } },
      { userId: 'owner', workspaceId: 'new-york', workspace: { reportConfigs: [{ timezone: 'America/New_York' }] } },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([]);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'silent' }) };

    await new AdPulseSchedulerService(reportingService as any).runPendingReports();

    expect(reportingService.generateReport).toHaveBeenCalledWith(
      { userId: 'owner', workspaceId: 'rome' }, false,
      { startDate: '2026-03-29', endDate: '2026-03-29', disableComparison: true, purpose: 'daily_snapshot' },
    );
    expect(reportingService.generateReport).toHaveBeenCalledWith(
      { userId: 'owner', workspaceId: 'new-york' }, false,
      { startDate: '2026-03-28', endDate: '2026-03-28', disableComparison: true, purpose: 'daily_snapshot' },
    );
  });

  it('creates missing silent daily snapshots independent of delivery settings', async () => {
    jest.setSystemTime(new Date('2026-05-28T12:00:00.000Z'));
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      { userId: 'user-2', workspaceId: 'workspace-2' },
      { userId: 'user-1', workspaceId: 'workspace-1' },
    ] as any);
    mockFindDueSnapshotDates.mockImplementation(async (_client: unknown, scope: { workspaceId: string }, dates: string[]) => (
      scope.workspaceId === 'workspace-1' ? dates : []
    ));
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'silent-run-1' }) };
    const service = new AdPulseSchedulerService(reportingService as any);

    await expect(service.runPendingReports()).resolves.toEqual([]);

    expect(mockedPrisma.adAccount.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        isSelected: true,
        status: 'ACTIVE',
      }),
      select: expect.objectContaining({ userId: true, workspaceId: true, workspace: expect.any(Object) }),
      distinct: ['workspaceId'],
    }));
    expect(mockFindDueSnapshotDates).toHaveBeenCalledWith(expect.anything(), { userId: 'user-2', workspaceId: 'workspace-2' }, ['2026-05-27'], expect.any(Date));
    expect(mockedHasActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' }, expect.any(Object));
    expect(mockedHasActiveWorkspaceSubscription).not.toHaveBeenCalledWith({ id: 'workspace-2', ownerUserId: 'user-2' }, expect.any(Object));
    expect(reportingService.generateReport).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, false, {
      startDate: '2026-05-27',
      endDate: '2026-05-27',
      disableComparison: true,
      purpose: 'daily_snapshot',
    });
    expect(mockedGetScheduledReportReadiness).not.toHaveBeenCalled();
  });

  it('backs off a snapshot that throws and warns about an incomplete one', async () => {
    jest.setSystemTime(new Date('2026-05-28T12:00:00.000Z'));
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { userId: 'user-2', workspaceId: 'workspace-2' },
    ] as any);
    const reportingService = {
      generateReport: jest.fn(async (scope: { workspaceId: string }) => {
        if (scope.workspaceId === 'workspace-1') throw new Error('provider down');
        return { runId: 'partial', provenance: { completeness: 'partial', unavailableAccountScopeKeys: ['meta:1'] } };
      }),
    };
    const service = new AdPulseSchedulerService(reportingService as any);

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockedLogger.warn.mockImplementation(jest.requireActual<typeof import('../../../lib/logger')>('../../../lib/logger').logger.warn);
    await service.runPendingReports();
    await service.runPendingReports();

    expect(reportingService.generateReport.mock.calls.map(([scope]) => scope.workspaceId)).toEqual(['workspace-1', 'workspace-2', 'workspace-2']);
    const line = warn.mock.calls.map(([value]) => String(value)).find((value) => value.includes('silent_daily_snapshot_incomplete'));
    expect(JSON.parse(line!)).toMatchObject({
      event: 'silent_daily_snapshot_incomplete', snapshotDate: '2026-05-27', completeness: 'partial', unavailableAccountCount: 1,
    });
    expect(line).not.toMatch(/workspace-2|meta:1/);
    warn.mockRestore();
    mockedLogger.warn.mockReset();
  });

  it('does not send a scheduled report while its saved scope is unavailable', async () => {
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    mockedGetScheduledReportReadiness.mockResolvedValue({
      state: 'blocked',
      scope: { state: 'partial', unavailableAccounts: [{ id: 'account-2', reason: 'reconnect_required' }] },
    });
    const reportingService = { generateReport: jest.fn() };
    const service = new AdPulseSchedulerService(reportingService as any);

    await expect(service.runPendingReports()).resolves.toEqual([]);

    expect(reportingService.generateReport).not.toHaveBeenCalled();
    expect(mockedLogger.warn).toHaveBeenCalledWith('scheduled_report_scope_unavailable', {
      workspaceId: 'workspace-1', state: 'partial', unavailableAccounts: [{ id: 'account-2', reason: 'reconnect_required' }],
    });
  });

  it('runs domain rating snapshots for subscribed configured workspaces', async () => {
    jest.setSystemTime(new Date('2026-06-10T12:00:00.000Z'));
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);
    mockedPrisma.workspace.findMany.mockResolvedValue([
      { id: 'workspace-1', ownerUserId: 'owner-1', domainRatingTarget: 'example.com' },
      { id: 'workspace-2', ownerUserId: 'owner-2', domainRatingTarget: 'inactive.com' },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockImplementation(async (workspace: { id: string }) => workspace.id === 'workspace-1');
    const reportingService = { generateReport: jest.fn() };
    const domainRatingService = { syncWorkspaceDomainRating: jest.fn().mockResolvedValue({ id: 'rating-1' }) };
    const service = new AdPulseSchedulerService(reportingService as any, undefined, domainRatingService as any);

    await expect(service.runPendingReports()).resolves.toEqual([]);

    expect(mockedPrisma.workspace.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { domainRatingTarget: { not: null } },
    }));
    expect(domainRatingService.syncWorkspaceDomainRating).toHaveBeenCalledTimes(1);
    expect(domainRatingService.syncWorkspaceDomainRating).toHaveBeenCalledWith('workspace-1', {
      date: '2026-06-10',
      target: 'example.com',
    });
  });

  it('continues silent daily snapshots when one user fails', async () => {
    jest.setSystemTime(new Date('2026-05-28T12:00:00.000Z'));
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { userId: 'user-2', workspaceId: 'workspace-2' },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const snapshotError = new Error('snapshot failed');
    const reportingService = {
      generateReport: jest.fn(async (scope: { userId: string; workspaceId: string }) => {
        if (scope.workspaceId === 'workspace-1') {
          throw snapshotError;
        }

        return { runId: `silent-${scope.workspaceId}` };
      }),
    };
    const service = new AdPulseSchedulerService(reportingService as any);

    await expect(service.runPendingReports()).resolves.toEqual([]);

    expect(reportingService.generateReport).toHaveBeenCalledTimes(2);
    expect(reportingService.generateReport).toHaveBeenCalledWith({ userId: 'user-2', workspaceId: 'workspace-2' }, false, {
      startDate: '2026-05-27',
      endDate: '2026-05-27',
      disableComparison: true,
      purpose: 'daily_snapshot',
    });
    expect(mockedLogger.error).toHaveBeenCalledWith('silent_daily_snapshot_failed_user', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      snapshotDate: '2026-05-27',
      error: snapshotError,
    });
  });

  it('uses a bounded queue so one slow user does not block other due reports', async () => {
    process.env.AD_PULSE_REPORT_QUEUE_CONCURRENCY = '2';
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'slow-user', workspaceId: 'slow-workspace', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
      { userId: 'fast-user-1', workspaceId: 'fast-workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
      { userId: 'fast-user-2', workspaceId: 'fast-workspace-2', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);

    let resolveSlowReport: (() => void) | null = null;
    const slowReport = new Promise<void>((resolve) => {
      resolveSlowReport = resolve;
    });
    const completedWorkspaceIds: string[] = [];
    const reportingService = {
      generateReport: jest.fn(async (scope: { userId: string; workspaceId: string }) => {
        if (scope.workspaceId === 'slow-workspace') {
          await slowReport;
        }
        completedWorkspaceIds.push(scope.workspaceId);
        return { runId: `run-${scope.workspaceId}` };
      }),
    };
    const service = new AdPulseSchedulerService(reportingService as any);

    const runPromise = service.runPendingReports();
    await flushPromises();

    expect(reportingService.generateReport).toHaveBeenCalledTimes(3);
    expect(completedWorkspaceIds).toEqual(['fast-workspace-1', 'fast-workspace-2']);

    resolveSlowReport?.();
    await expect(runPromise).resolves.toEqual(['slow-workspace', 'fast-workspace-1', 'fast-workspace-2']);
  });

  it('caps configured queue concurrency to protect providers and the database', async () => {
    process.env.AD_PULSE_REPORT_QUEUE_CONCURRENCY = '50';
    mockedPrisma.reportConfig.findMany.mockResolvedValue(Array.from({ length: 12 }, (_value, index) => ({
      userId: `user-${index + 1}`,
      workspaceId: `workspace-${index + 1}`,
      timezone: 'UTC',
      deliveryTime: '00:00',
      lastDeliveredAt: null,
    })) as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);

    let activeReports = 0;
    let maxActiveReports = 0;
    const reportingService = {
      generateReport: jest.fn(async (scope: { workspaceId: string }) => {
        activeReports += 1;
        maxActiveReports = Math.max(maxActiveReports, activeReports);
        await Promise.resolve();
        activeReports -= 1;
        return { runId: `run-${scope.workspaceId}` };
      }),
    };
    const service = new AdPulseSchedulerService(reportingService as any);

    const result = await service.runPendingReports();

    expect(result).toHaveLength(12);
    expect(reportingService.generateReport).toHaveBeenCalledTimes(12);
    expect(maxActiveReports).toBe(10);
  });

  it('stops starting additional reports when the scheduler lock signal is aborted', async () => {
    process.env.AD_PULSE_REPORT_QUEUE_CONCURRENCY = '1';
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
      { userId: 'user-2', workspaceId: 'workspace-2', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const abortController = new AbortController();
    const abortError = new Error('scheduler lease lost');
    const reportingService = {
      generateReport: jest.fn(async (scope: { workspaceId: string }) => {
        if (scope.workspaceId === 'workspace-1') {
          abortController.abort(abortError);
        }

        return { runId: `run-${scope.workspaceId}` };
      }),
    };
    const service = new AdPulseSchedulerService(reportingService as any);

    await expect(service.runPendingReports(abortController.signal)).rejects.toBe(abortError);

    expect(reportingService.generateReport).toHaveBeenCalledTimes(1);
    expect(reportingService.generateReport).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, true, { scheduledAt: expect.any(Date) }, abortController.signal);
    expect(mockedLogger.error).not.toHaveBeenCalledWith('scheduler_run_failed_user', expect.anything());
  });

  it('backs off failed users between scheduler runs', async () => {
    process.env.AD_PULSE_REPORT_FAILURE_BACKOFF_MS = '60000';
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const reportError = new Error('provider failed');
    const reportingService = {
      generateReport: jest
        .fn()
        .mockRejectedValueOnce(reportError)
        .mockResolvedValueOnce({ runId: 'run-2' }),
    };
    const service = new AdPulseSchedulerService(reportingService as any);

    await expect(service.runPendingReports()).resolves.toEqual([]);
    expect(reportingService.generateReport).toHaveBeenCalledTimes(1);
    expect(mockedHasActiveWorkspaceSubscription).toHaveBeenCalledTimes(1);

    await expect(service.runPendingReports()).resolves.toEqual([]);
    expect(reportingService.generateReport).toHaveBeenCalledTimes(1);
    expect(mockedHasActiveWorkspaceSubscription).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(60000);
    await expect(service.runPendingReports()).resolves.toEqual(['workspace-1']);
    expect(reportingService.generateReport).toHaveBeenCalledTimes(2);
    expect(mockedHasActiveWorkspaceSubscription).toHaveBeenCalledTimes(2);
    expect(mockedLogger.error).toHaveBeenCalledWith('scheduler_run_failed_user', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      error: reportError,
    });
  });

  it('isolates subscription readiness failures to the affected user', async () => {
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
      { userId: 'user-2', workspaceId: 'workspace-2', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    const subscriptionError = new Error('subscription lookup failed');
    mockedHasActiveWorkspaceSubscription.mockImplementation(async (workspace: { id: string }) => {
      if (workspace.id === 'workspace-1') {
        throw subscriptionError;
      }
      return true;
    });
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'run-2' }) };
    const service = new AdPulseSchedulerService(reportingService as any);

    const result = await service.runPendingReports();

    expect(result).toEqual(['workspace-2']);
    expect(reportingService.generateReport).toHaveBeenCalledWith({ userId: 'user-2', workspaceId: 'workspace-2' }, true, { scheduledAt: expect.any(Date) });
    expect(mockedLogger.error).toHaveBeenCalledWith('scheduler_run_failed_user', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      error: subscriptionError,
    });
  });

  it('does not start an interval when the scheduler is disabled', () => {
    process.env.AD_PULSE_SCHEDULER_ENABLED = 'false';
    const executionCoordinator = jest.fn();
    const service = new AdPulseSchedulerService({ generateReport: jest.fn() } as any, executionCoordinator);

    service.start();
    jest.advanceTimersByTime(2000);

    expect(executionCoordinator).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.findMany).not.toHaveBeenCalled();
  });

  it('starts only one interval and stops it cleanly', async () => {
    process.env.AD_PULSE_SCHEDULER_INTERVAL_MS = '1000';
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => ({
      executed: true,
      result: await task(),
    }));
    const service = new AdPulseSchedulerService(
      { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) } as any,
      executionCoordinator,
    );

    service.start();
    service.start();
    await jest.advanceTimersByTimeAsync(1000);
    await service.stop();
    await jest.advanceTimersByTimeAsync(2000);

    expect(executionCoordinator).toHaveBeenCalledTimes(2);
    expect(mockedPrisma.reportConfig.findMany).toHaveBeenCalledTimes(2);
  });

  it('runs once immediately when started', async () => {
    process.env.AD_PULSE_SCHEDULER_INTERVAL_MS = '1000';
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => ({
      executed: true,
      result: await task(),
    }));
    const service = new AdPulseSchedulerService(
      { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) } as any,
      executionCoordinator,
    );

    service.start();
    await Promise.resolve();
    await service.stop();

    expect(executionCoordinator).toHaveBeenCalledTimes(1);
  });

  it('skips a poll when another poll is still running in the same process', async () => {
    process.env.AD_PULSE_SCHEDULER_INTERVAL_MS = '1000';
    mockedPrisma.reportConfig.findMany.mockResolvedValue([] as any);

    let resolveTask: (() => void) | null = null;
    const taskCompleted = new Promise<void>((resolve) => {
      resolveTask = resolve;
    });
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => {
      const result = await task();
      await taskCompleted;
      return {
        executed: true,
        result,
      };
    });
    const service = new AdPulseSchedulerService(
      { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) } as any,
      executionCoordinator,
    );

    service.start();
    await jest.advanceTimersByTimeAsync(1000);
    await jest.advanceTimersByTimeAsync(1000);

    expect(executionCoordinator).toHaveBeenCalledTimes(1);

    resolveTask?.();
    await taskCompleted;
  });

  it('logs when another instance already holds the scheduler lock', async () => {
    process.env.AD_PULSE_SCHEDULER_INTERVAL_MS = '1000';
    const executionCoordinator = jest.fn().mockResolvedValue({
      executed: false,
      result: null,
    });
    const service = new AdPulseSchedulerService({ generateReport: jest.fn() } as any, executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(mockedPrisma.reportConfig.findMany).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith('scheduler_run_skipped_lock_not_acquired');
  });

  it('logs polling failures and keeps the interval alive', async () => {
    process.env.AD_PULSE_SCHEDULER_INTERVAL_MS = '1000';
    const lockError = new Error('lock failure');
    const executionCoordinator = jest.fn()
      .mockRejectedValueOnce(lockError)
      .mockResolvedValueOnce({ executed: false, result: null });
    const service = new AdPulseSchedulerService({ generateReport: jest.fn() } as any, executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(mockedLogger.error).toHaveBeenCalledWith('scheduler_poll_failed', {
      error: lockError,
    });
    expect(executionCoordinator).toHaveBeenCalledTimes(2);
  });

  it('allows stop to be called safely before start', () => {
    const service = new AdPulseSchedulerService({ generateReport: jest.fn() } as any);

    expect(() => service.stop()).not.toThrow();
  });

  it('waits for an in-flight poll to finish before stop resolves', async () => {
    process.env.AD_PULSE_SCHEDULER_INTERVAL_MS = '1000';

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
    const service = new AdPulseSchedulerService({ generateReport: jest.fn() } as any, executionCoordinator);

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

  it('skips due users without an active subscription', async () => {
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(false);
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) };
    const service = new AdPulseSchedulerService(reportingService as any);

    const result = await service.runPendingReports();

    expect(result).toEqual([]);
    expect(reportingService.generateReport).not.toHaveBeenCalled();
    expect(mockedGetScheduledReportReadiness).not.toHaveBeenCalled();
  });

  it('skips due users until scheduled delivery is ready', async () => {
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    mockedGetScheduledReportReadiness.mockResolvedValue({ state: 'idle' });
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) };
    const service = new AdPulseSchedulerService(reportingService as any);

    const result = await service.runPendingReports();

    expect(result).toEqual([]);
    expect(reportingService.generateReport).not.toHaveBeenCalled();
  });

  it('runs a single workspace on demand', async () => {
    const reportingService = { generateReport: jest.fn().mockResolvedValue({ runId: 'run-1' }) };
    const service = new AdPulseSchedulerService(reportingService as any);

    await expect(service.runForWorkspace({ id: 'workspace-1', ownerUserId: 'user-1' })).resolves.toEqual({ runId: 'run-1' });
    expect(reportingService.generateReport).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, true);
  });

  it('continues processing other users when one scheduled report fails', async () => {
    mockedPrisma.reportConfig.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
      { userId: 'user-2', workspaceId: 'workspace-2', timezone: 'UTC', deliveryTime: '00:00', lastDeliveredAt: null },
    ] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
    const reportingService = {
      generateReport: jest
        .fn()
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce({ runId: 'run-2' }),
    };
    const service = new AdPulseSchedulerService(reportingService as any);

    const result = await service.runPendingReports();

    expect(result).toEqual(['workspace-2']);
    expect(reportingService.generateReport).toHaveBeenCalledTimes(2);
  });
});
