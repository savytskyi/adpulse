jest.mock('../../../lib/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

import { logger } from '../../../lib/logger';
import { AdPulseHistorySyncSchedulerService, scheduledCollectionDay } from './historySyncSchedulerService';
import { collectionRetryDelayMs, type CollectionRunOptions } from '../history/collectionState';
import { schedulerLockKeys } from '../../../lib/schedulerLock';

const minute = 60_000;

/** Behaves like the PostgreSQL table, so it outlives the scheduler instances that share it. */
function fakeCollectionState() {
  const rows = new Map<string, any>();
  return {
    rows,
    load: jest.fn(async (day: string) => new Map([...rows].filter(([key]) => key.endsWith(day)).map(([, row]) => [row.stage, { ...row }]))),
    begin: jest.fn(async (stage: string, day: string, startedAt: Date) => {
      const previous = rows.get(`${stage}/${day}`);
      const row = { stage, pendingTargetIds: [], ...previous, status: 'RUNNING', attempts: (previous?.attempts || 0) + 1, startedAt, nextAttemptAt: null };
      rows.set(`${stage}/${day}`, row);
      return { ...row };
    }),
    finish: jest.fn(async (stage: string, day: string, outcome: any) => {
      rows.set(`${stage}/${day}`, { ...rows.get(`${stage}/${day}`), ...outcome, completedAt: outcome.status === 'COMPLETE' ? outcome.finishedAt : null });
    }),
    lastCompletedAt: jest.fn(async () => new Map([...rows.values()].map((row) => [row.stage, row.completedAt ?? null]))),
  };
}

function build(state = fakeCollectionState()) {
  const ads = { syncRecentForAll: jest.fn(async (_signal?: AbortSignal, _options?: CollectionRunOptions) => ({ processedAccountIds: ['account-1'], checkpointAgeMs: 0 })) };
  const audience = { syncRecentMetricsForAll: jest.fn(async (_days: number, _signal?: AbortSignal, _options?: CollectionRunOptions) => ['audience-1']) };
  const payments = {
    getRollingDays: jest.fn(() => 30),
    aggregateRecentForAll: jest.fn(async (_days: number, _signal?: AbortSignal, _options?: CollectionRunOptions) => ['workspace-1']),
  };
  const coordinator = jest.fn(async (_lockKey: number, task: (signal: AbortSignal) => Promise<unknown>) => (
    { executed: true, result: await task(new AbortController().signal) }
  ));
  const create = () => new AdPulseHistorySyncSchedulerService(ads as any, audience as any, payments as any, coordinator as any, state as any);
  return { ads, audience, payments, coordinator, state, create };
}

async function pollOnce(service: AdPulseHistorySyncSchedulerService) {
  service.start();
  await service.stop();
}

describe('AdPulseHistorySyncSchedulerService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-10T04:00:00Z'));
    jest.clearAllMocks();
    process.env.ADPULSE_HISTORY_SYNC_TIMEZONE = 'UTC';
    delete process.env.ADPULSE_HISTORY_SYNC_ENABLED;
    delete process.env.ADPULSE_HISTORY_SYNC_CRON;
    delete process.env.ADPULSE_HISTORY_SYNC_MAX_ATTEMPTS;
  });

  afterEach(() => {
    jest.useRealTimers();
    delete process.env.ADPULSE_HISTORY_SYNC_TIMEZONE;
  });

  it('does not start when history sync is disabled', () => {
    process.env.ADPULSE_HISTORY_SYNC_ENABLED = 'false';
    const { create, coordinator, state } = build();
    create().start();
    jest.advanceTimersByTime(60 * minute);
    expect(state.load).not.toHaveBeenCalled();
    expect(coordinator).not.toHaveBeenCalled();
  });

  it('collects every stage under the lease once, and not again after a restart', async () => {
    const { create, coordinator, ads, audience, payments, state } = build();
    await pollOnce(create());

    expect(coordinator).toHaveBeenCalledWith(schedulerLockKeys.historySync, expect.any(Function));
    expect(ads.syncRecentForAll).toHaveBeenCalledWith(expect.any(AbortSignal), expect.objectContaining({ onlyIds: undefined }));
    expect(audience.syncRecentMetricsForAll).toHaveBeenCalledWith(7, expect.any(AbortSignal), expect.objectContaining({ onlyIds: undefined }));
    expect(payments.aggregateRecentForAll).toHaveBeenCalledWith(30, expect.any(AbortSignal), expect.objectContaining({ onlyIds: undefined }));
    expect([...state.rows.values()].map((row) => row.status)).toEqual(['COMPLETE', 'COMPLETE', 'COMPLETE']);

    await pollOnce(create());
    expect(coordinator).toHaveBeenCalledTimes(1);
  });

  it('keeps an incomplete stage open and retries only the targets that are missing', async () => {
    const { create, ads, audience, state, coordinator } = build();
    ads.syncRecentForAll.mockImplementationOnce(async (_signal, options) => {
      options!.onIncomplete!('account-2', Object.assign(new Error('synthetic'), { response: { status: 429 } }));
      return { processedAccountIds: ['account-1'], checkpointAgeMs: 0 };
    });
    await pollOnce(create());
    expect(state.rows.get('ads/2026-03-10')).toMatchObject({
      status: 'INCOMPLETE', attempts: 1, completeCount: 1, pendingTargetIds: ['account-2'], lastErrorCode: 'rate_limited', completedAt: null,
    });

    // Before the retry time nothing runs, even in a new process.
    jest.setSystemTime(Date.now() + 14 * minute);
    await pollOnce(create());
    expect(coordinator).toHaveBeenCalledTimes(1);

    jest.setSystemTime(Date.now() + minute);
    await pollOnce(create());
    expect(ads.syncRecentForAll).toHaveBeenLastCalledWith(expect.any(AbortSignal), expect.objectContaining({ onlyIds: ['account-2'] }));
    expect(ads.syncRecentForAll).toHaveBeenCalledTimes(2);
    expect(audience.syncRecentMetricsForAll).toHaveBeenCalledTimes(1);
    expect(state.rows.get('ads/2026-03-10')).toMatchObject({ status: 'COMPLETE', attempts: 2, pendingTargetIds: [], lastErrorCode: null });
    expect(logger.info).toHaveBeenCalledWith('adpulse_history_stage_finished', expect.objectContaining({ stage: 'ads', retryStatus: 'recovered' }));
  });

  it('runs the other stages when one throws, and records a safe error code', async () => {
    const { create, ads, state } = build();
    ads.syncRecentForAll.mockRejectedValue(Object.assign(new Error('postgres://synthetic-secret'), { code: 'P1001' }));
    await pollOnce(create());
    expect([...state.rows.values()].map(({ stage, status }) => [stage, status])).toEqual([['ads', 'INCOMPLETE'], ['audience', 'COMPLETE'], ['payments', 'COMPLETE']]);
    expect(state.rows.get('ads/2026-03-10').lastErrorCode).toBe('database_unavailable');
    expect(JSON.stringify([...state.rows.values()])).not.toContain('synthetic-secret');
  });

  it('stops after the last attempt and starts again on the next scheduled day', async () => {
    process.env.ADPULSE_HISTORY_SYNC_MAX_ATTEMPTS = '2';
    const { create, ads, state } = build();
    ads.syncRecentForAll.mockRejectedValue(new Error('down'));
    await pollOnce(create());
    jest.setSystemTime(Date.now() + 15 * minute);
    await pollOnce(create());
    expect(state.rows.get('ads/2026-03-10')).toMatchObject({ status: 'INCOMPLETE', attempts: 2, nextAttemptAt: null });
    jest.setSystemTime(new Date('2026-03-10T23:00:00Z'));
    await pollOnce(create());
    expect(ads.syncRecentForAll).toHaveBeenCalledTimes(2);

    ads.syncRecentForAll.mockResolvedValue({ processedAccountIds: [], checkpointAgeMs: 0 });
    jest.setSystemTime(new Date('2026-03-11T03:00:00Z'));
    await pollOnce(create());
    expect(state.rows.get('ads/2026-03-11')).toMatchObject({ status: 'COMPLETE', attempts: 1 });
  });

  it('repeats a stage whose process died, and counts that attempt', async () => {
    const { create, ads, state } = build();
    state.rows.set('ads/2026-03-10', { stage: 'ads', status: 'RUNNING', attempts: 1, pendingTargetIds: [], nextAttemptAt: null });
    await pollOnce(create());
    expect(ads.syncRecentForAll).toHaveBeenCalledTimes(1);
    expect(state.rows.get('ads/2026-03-10')).toMatchObject({ status: 'COMPLETE', attempts: 2 });
  });

  it('records nothing after the lease is lost during a stage', async () => {
    const { create, ads, coordinator, state } = build();
    const lease = new AbortController();
    coordinator.mockImplementation(async (_key, task) => ({ executed: true, result: await task(lease.signal) }));
    ads.syncRecentForAll.mockImplementation(async () => {
      lease.abort(new Error('lost'));
      return { processedAccountIds: ['account-1'], checkpointAgeMs: 0 };
    });
    await pollOnce(create());
    expect(state.finish).not.toHaveBeenCalled();
    expect(state.rows.size).toBe(1);
  });

  it('warns while a stage has not been complete for too long', async () => {
    const { create, state } = build();
    state.lastCompletedAt.mockResolvedValue(new Map([['ads', new Date('2026-03-01T03:00:00Z')], ['payments', new Date('2026-03-10T03:00:00Z')]]));
    await pollOnce(create());
    expect(logger.warn).toHaveBeenCalledWith('adpulse_history_checkpoint_age', expect.objectContaining({ stage: 'ads', checkpointAgeMs: 9 * 24 * 60 * minute + 60 * minute }));
    expect(logger.info).toHaveBeenCalledWith('adpulse_history_checkpoint_age', expect.objectContaining({ stage: 'payments', complete: true }));
  });

  it('resolves the scheduled day in one documented time zone', () => {
    expect(scheduledCollectionDay(new Date('2026-03-10T02:59:00Z'), 'UTC')).toBe('2026-03-09');
    expect(scheduledCollectionDay(new Date('2026-03-10T03:00:00Z'), 'UTC')).toBe('2026-03-10');
    expect(scheduledCollectionDay(new Date('2026-03-10T03:00:00Z'), 'America/New_York')).toBe('2026-03-09');
    // The clocks skip 02:00 to 03:00 on this day, and the day is still collected once.
    expect(scheduledCollectionDay(new Date('2026-03-29T01:00:00Z'), 'Europe/Kyiv')).toBe('2026-03-29');
  });

  it('spaces retries out up to four hours', () => {
    expect([1, 2, 3, 4, 5, 6].map((attempt) => collectionRetryDelayMs(attempt) / minute)).toEqual([15, 30, 60, 120, 240, 240]);
  });
});
