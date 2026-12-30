jest.mock('../../../lib/logger', () => ({
  logger: {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

const mockPrisma = {
  workspace: {
    findMany: jest.fn(),
  },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  hasActiveWorkspaceSubscription: jest.fn().mockResolvedValue(true),
  workspaceSubscriptionMaintenanceOptions: { refreshPastDue: true },
}));

import { logger } from '../../../lib/logger';
import { hasActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';
import { schedulerLockKeys } from '../../../lib/schedulerLock';
import { AttributionWorker } from '../../../modules/adPulse/attribution/attributionWorker';
import { SUPPORTED_ATTRIBUTION_MODELS } from '../../../modules/adPulse/attribution/attributionModels';

const mockedLogger = logger as jest.Mocked<typeof logger>;

const ENV_KEYS = [
  'AD_PULSE_ATTRIBUTION_BATCH_SIZE',
  'AD_PULSE_ATTRIBUTION_LATE_ARRIVAL_LOOKBACK_DAYS',
  'AD_PULSE_ATTRIBUTION_WORKER_ENABLED',
  'AD_PULSE_ATTRIBUTION_WORKER_INTERVAL_MS',
] as const;

function buildService(result = { processed: 1, attributed: 1, direct: 0 }) {
  return {
    processPendingConversions: jest.fn().mockResolvedValue(result),
  };
}

const workspaces = [
  { id: 'workspace-1', ownerUserId: 'project-1' },
  { id: 'workspace-2', ownerUserId: 'project-2' },
];

describe('AttributionWorker', () => {
  const originalEnv = new Map<string, string | undefined>();

  beforeAll(() => {
    ENV_KEYS.forEach((key) => originalEnv.set(key, process.env[key]));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    ENV_KEYS.forEach((key) => delete process.env[key]);
    mockPrisma.workspace.findMany.mockResolvedValue(workspaces);
  });

  afterEach(() => {
    jest.useRealTimers();
    ENV_KEYS.forEach((key) => {
      const value = originalEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  });

  it('runs attribution batches with scheduler-backed batch settings and logs the result', async () => {
    process.env.AD_PULSE_ATTRIBUTION_BATCH_SIZE = '25';
    process.env.AD_PULSE_ATTRIBUTION_LATE_ARRIVAL_LOOKBACK_DAYS = '14';
    const result = { processed: 3, attributed: 2, direct: 1 };
    const service = buildService(result);
    const worker = new AttributionWorker(service as any, jest.fn() as any);

    const expected = {
      processed: 6,
      attributed: 4,
      direct: 2,
      workspaces: [
        { workspaceId: 'workspace-1', ...result },
        { workspaceId: 'workspace-2', ...result },
      ],
    };
    await expect(worker.runBatch()).resolves.toEqual(expected);

    // Workspaces without a conversion in the window are not visited at all.
    expect(mockPrisma.workspace.findMany).toHaveBeenCalledWith({
      where: { deletionRequestedAt: null, adPulseEvents: { some: { occurredAt: { gte: expect.any(Date) }, OR: expect.any(Array) } } },
      select: { id: true, ownerUserId: true },
    });
    expect(service.processPendingConversions).toHaveBeenNthCalledWith(1, {
      attributionModels: [...SUPPORTED_ATTRIBUTION_MODELS],
      batchSize: 25,
      lateArrivalLookbackDays: 14,
      projectId: 'project-1',
      workspaceId: 'workspace-1',
    });
    expect(service.processPendingConversions).toHaveBeenNthCalledWith(2, {
      attributionModels: [...SUPPORTED_ATTRIBUTION_MODELS],
      batchSize: 25,
      lateArrivalLookbackDays: 14,
      projectId: 'project-2',
      workspaceId: 'workspace-2',
    });
    expect(mockedLogger.info).toHaveBeenCalledWith('attribution_worker_completed', expect.objectContaining({
      stage: 'attribution', outcome: 'complete', workspaceCount: 2, processedCount: 6, failedCount: 0,
    }));
  });

  it('falls back to safe batch defaults when attribution worker env values are invalid', async () => {
    process.env.AD_PULSE_ATTRIBUTION_BATCH_SIZE = '0';
    process.env.AD_PULSE_ATTRIBUTION_LATE_ARRIVAL_LOOKBACK_DAYS = 'not-a-number';
    const service = buildService();
    const worker = new AttributionWorker(service as any, jest.fn() as any);

    await worker.runBatch();

    expect(service.processPendingConversions).toHaveBeenNthCalledWith(1, {
      attributionModels: [...SUPPORTED_ATTRIBUTION_MODELS],
      batchSize: 100,
      lateArrivalLookbackDays: 30,
      projectId: 'project-1',
      workspaceId: 'workspace-1',
    });
  });

  it('starts one polling loop, executes an immediate locked batch, and stops cleanly', async () => {
    jest.useFakeTimers();
    process.env.AD_PULSE_ATTRIBUTION_WORKER_INTERVAL_MS = '1000';
    const service = buildService();
    const coordinator = jest.fn(async (_lockKey, task: () => Promise<unknown>) => ({
      executed: true,
      result: await task(),
    }));
    const worker = new AttributionWorker(service as any, coordinator as any);

    worker.start();
    worker.start();
    await jest.advanceTimersByTimeAsync(0);

    expect(coordinator).toHaveBeenCalledTimes(1);
    expect(coordinator.mock.calls[0]?.[0]).toBe(schedulerLockKeys.attribution);
    expect(service.processPendingConversions).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(1000);

    expect(coordinator).toHaveBeenCalledTimes(2);
    expect(service.processPendingConversions).toHaveBeenCalledTimes(4);

    await worker.stop();
  });

  it('does not start polling when attribution worker execution is disabled', async () => {
    jest.useFakeTimers();
    process.env.AD_PULSE_ATTRIBUTION_WORKER_ENABLED = 'false';
    const service = buildService();
    const coordinator = jest.fn();
    const worker = new AttributionWorker(service as any, coordinator as any);

    worker.start();
    await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    await worker.stop();

    expect(coordinator).not.toHaveBeenCalled();
    expect(service.processPendingConversions).not.toHaveBeenCalled();
  });

  it('serializes overlapping polls so pending conversions are not processed concurrently', async () => {
    mockPrisma.workspace.findMany.mockResolvedValueOnce([workspaces[0]]);
    let finishBatch!: () => void;
    const service = {
      processPendingConversions: jest.fn(() => new Promise((resolve) => {
        finishBatch = () => resolve({ processed: 1, attributed: 1, direct: 0 });
      })),
    };
    const coordinator = jest.fn(async (_lockKey, task: () => Promise<unknown>) => ({
      executed: true,
      result: await task(),
    }));
    const worker = new AttributionWorker(service as any, coordinator as any);

    const firstPoll = (worker as any).pollPendingConversions();
    const secondPoll = (worker as any).pollPendingConversions();
    await new Promise((resolve) => { setImmediate(resolve); });

    expect(coordinator).toHaveBeenCalledTimes(1);
    expect(service.processPendingConversions).toHaveBeenCalledTimes(1);

    finishBatch();
    await expect(Promise.all([firstPoll, secondPoll])).resolves.toEqual([undefined, undefined]);
    expect(service.processPendingConversions).toHaveBeenCalledTimes(1);
  });

  it('logs skipped locks and swallows coordinator failures so later polls can recover', async () => {
    const service = buildService();
    const coordinator = jest.fn()
      .mockResolvedValueOnce({ executed: false, result: null })
      .mockRejectedValueOnce(new Error('lock backend unavailable'))
      .mockImplementationOnce(async (_lockKey, task: () => Promise<unknown>) => ({
        executed: true,
        result: await task(),
      }));
    const worker = new AttributionWorker(service as any, coordinator as any);

    await expect((worker as any).pollPendingConversions()).resolves.toBeUndefined();
    await expect((worker as any).pollPendingConversions()).resolves.toBeUndefined();
    await expect((worker as any).pollPendingConversions()).resolves.toBeUndefined();

    expect(mockedLogger.info).toHaveBeenCalledWith('attribution_worker_skipped_lock_not_acquired');
    expect(mockedLogger.error).toHaveBeenCalledWith('attribution_worker_failed', expect.objectContaining({
      outcome: 'failed',
      error: expect.any(Error),
    }));
    expect(service.processPendingConversions).toHaveBeenCalledTimes(2);
  });

  it('stops before the next workspace when the lease is lost', async () => {
    const lease = new AbortController();
    const lost = new Error('lease lost');
    const service = {
      processPendingConversions: jest.fn(async () => {
        lease.abort(lost);
        return { processed: 1, attributed: 1, direct: 0 };
      }),
    };
    const worker = new AttributionWorker(service as any, jest.fn() as any);

    await expect(worker.runBatch(lease.signal)).rejects.toBe(lost);
    expect(service.processPendingConversions).toHaveBeenCalledTimes(1);
    expect(service.processPendingConversions).toHaveBeenCalledWith(expect.objectContaining({ signal: lease.signal }));
  });

  it('processes the workspaces after one that fails, and reports the run as incomplete', async () => {
    const service = {
      processPendingConversions: jest.fn()
        .mockRejectedValueOnce(new Error('bad conversion'))
        .mockResolvedValueOnce({ processed: 2, attributed: 1, direct: 1 }),
    };
    await expect(new AttributionWorker(service as any, jest.fn() as any).runBatch()).resolves.toMatchObject({ processed: 2 });
    expect(mockedLogger.info).toHaveBeenCalledWith('attribution_worker_completed', expect.objectContaining({ outcome: 'incomplete', failedCount: 1 }));
  });

  it('leaves out a workspace without access', async () => {
    const service = buildService();
    jest.mocked(hasActiveWorkspaceSubscription).mockResolvedValueOnce(false);
    await new AttributionWorker(service as any).runBatch();
    expect(service.processPendingConversions).toHaveBeenCalledTimes(1);
    expect(service.processPendingConversions).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace-2' }));
  });
});
