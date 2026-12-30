jest.mock('../../../lib/database', () => ({}));
jest.mock('../../../lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn() } }));
jest.mock('../workspace/subscriptionAccess', () => ({
  hasActiveWorkspaceSubscription: jest.fn().mockResolvedValue(true), reportProviderSyncCompleted: jest.fn(),
}));

import type prisma from '../../../lib/database';
import type { AdsProvider, CampaignReportRow, ProviderConnectionContext } from '../types';
import { reportProviderSyncCompleted } from '../workspace/subscriptionAccess';
import { AdHistoryCoverage, planAdHistoryDays } from './adHistoryCoverage';
import { AdDailySyncService } from './adDailySyncService';

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const workspaceId = 'workspace';
const account = {
  id: 'account',
  workspaceId,
  userId: 'owner',
  externalAccountId: '50',
  name: 'Account',
  currency: 'USD',
  timezone: 'UTC',
  metadata: null,
  platformConnection: { id: 'connection', platform: 'META' },
};
const context: ProviderConnectionContext = {
  platform: 'meta', connectionId: 'connection', userId: 'owner',
  accessToken: 'test-token', refreshToken: null, expiresAt: null, metadata: null,
};
const day = '2026-01-19';

function fakeDatabase(verifiedThrough: string | null, verificationStart = day) {
  let checkpoint = verifiedThrough ? date(verifiedThrough) : null;
  let coverage = new Map<number, any>();
  let ads = new Map<string, any>();
  let conversions = new Map<string, any>();
  const metricKey = (row: any) => [row.date.getTime(), row.entityType, row.entityId, row.conversionEventName].join('/');
  function metricModel(rows: () => Map<string, any>) {
    return {
      aggregate: jest.fn().mockResolvedValue({ _min: { date: null } }),
      createMany: jest.fn(async ({ data }) => {
        for (const row of data) rows().set(metricKey(row), row);
        return { count: data.length };
      }),
      deleteMany: jest.fn(async ({ where }) => {
        for (const [key, row] of rows()) {
          if (+row.date !== +where.date) continue;
          if (where.entityType?.in && !where.entityType.in.includes(row.entityType)) continue;
          if (where.entityType?.notIn?.includes(row.entityType)) continue;
          rows().delete(key);
        }
      }),
    };
  }
  const database = {
    adAccount: { findMany: jest.fn().mockResolvedValue([account]) },
    providerSyncCompletion: { createMany: jest.fn() },
    adPulseDailySyncState: {
      count: jest.fn(async ({ where }) => (checkpoint && checkpoint >= where.lastSyncedDate.gte ? 1 : 0)),
      findUnique: jest.fn(async (): Promise<{ lastSyncedDate: Date | null; verificationStartDate: Date | null }> =>
        ({ lastSyncedDate: checkpoint, verificationStartDate: date(verificationStart) })),
      updateMany: jest.fn(async ({ where, data }) => {
        const [afterPreviousDay, atStart] = where.OR;
        if (checkpoint ? +checkpoint === +afterPreviousDay.lastSyncedDate : +atStart.verificationStartDate === +date(verificationStart)) {
          checkpoint = data.lastSyncedDate;
        }
      }),
    },
    adPulseDailyAdCoverage: {
      count: jest.fn(async () => [...coverage.values()].filter((row) => (
        ['campaign', 'performance', 'conversion'].some((family) => ['PARTIAL', 'FAILED'].includes(row[family])))).length),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(async ({ where }) => coverage.get(+where.accountId_date.date)),
      upsert: jest.fn(async ({ create }) => coverage.set(+create.date, create)),
    },
    adPulseDailyAdMetric: metricModel(() => ads),
    adPulseDailyConversionMetric: metricModel(() => conversions),
    $transaction: jest.fn(async (execute) => {
      const snapshot = { checkpoint, coverage: new Map(coverage), ads: new Map(ads), conversions: new Map(conversions) };
      try {
        return await execute(database);
      } catch (error) {
        ({ checkpoint, coverage, ads, conversions } = snapshot);
        throw error;
      }
    }),
  };
  return {
    database,
    checkpoint: () => checkpoint,
    metrics: () => [...ads.values()],
    conversions: () => [...conversions.values()],
    coverage: (day: string) => coverage.get(+date(day)),
  };
}

function fixture(verifiedThrough: string | null = null, start = day) {
  const mock = fakeDatabase(verifiedThrough, start);
  const campaign = {
    campaignId: 'campaign', campaignName: 'Campaign', spend: 10, impressions: 120, clicks: 4, conversions: 1,
  } as CampaignReportRow;
  const provider = {
    fetchCampaignInsightsTimeline: jest.fn(async (_context, _account, range) => [{ date: range.start, rows: [campaign] }]),
    fetchPerformanceRows: jest.fn().mockResolvedValue([]),
    fetchConversionBreakdown: jest.fn().mockResolvedValue({
      availability: 'available',
      rows: [{ campaignId: 'campaign', conversionKey: 'purchase', count: 1, value: 10, availability: 'full' }],
    }),
  };
  const database = mock.database as unknown as typeof prisma;
  const sync = new AdDailySyncService(database, new AdHistoryCoverage(database),
    () => provider as unknown as AdsProvider, async () => context);
  return { ...mock, provider, sync };
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(date('2026-01-21'));
});

afterEach(() => jest.useRealTimers());

test('repairs a prolonged outage in bounded batches and never checkpoints over a gap', async () => {
  const { sync, provider, checkpoint, database } = fixture('2026-01-01', '2025-12-01');

  await sync.syncRecentForAll();
  const firstBatch = provider.fetchCampaignInsightsTimeline.mock.calls.map((call) => call[2].start);
  expect(firstBatch).toHaveLength(14);
  expect(firstBatch[0]).toBe('2026-01-02');
  expect(firstBatch[6]).toBe('2026-01-08');
  expect(firstBatch[7]).toBe('2026-01-14');
  expect(checkpoint()).toEqual(date('2026-01-08'));

  expect(database.providerSyncCompletion.createMany).not.toHaveBeenCalled();
  expect(reportProviderSyncCompleted).not.toHaveBeenCalled();

  await sync.syncRecentForAll();
  expect(checkpoint()).toEqual(date('2026-01-20'));
  expect(database.providerSyncCompletion.createMany).toHaveBeenCalledTimes(1);
  expect(reportProviderSyncCompleted).toHaveBeenCalledWith({ id: 'workspace', ownerUserId: 'owner' }, 'meta');
});

test('puts an older incomplete refresh back on the schedule outside the overlap', () => {
  const dates = planAdHistoryDays({
    start: '2026-01-01', through: '2026-02-01', end: '2026-02-02', rollingDays: 2, retries: ['2026-01-11'],
  });
  expect(dates).toEqual(['2026-01-11', '2026-02-01', '2026-02-02']);
});

test('stores complete families and preserves previous conversions when a conversion day fails', async () => {
  const { sync, provider, checkpoint, coverage, conversions, database } = fixture();
  provider.fetchConversionBreakdown
    .mockRejectedValueOnce(new Error('later request failed'))
    .mockResolvedValueOnce({ availability: 'available', rows: [] });

  await expect(sync.syncRecentForAll()).resolves.toMatchObject({ incompleteAccountIds: ['account'] });
  expect(checkpoint()).toBeNull();
  expect(database.providerSyncCompletion.createMany).not.toHaveBeenCalled();
  expect(coverage(day)).toMatchObject({ campaign: 'COMPLETE', performance: 'EMPTY', conversion: 'FAILED' });
  expect(coverage('2026-01-20')).toMatchObject({ conversion: 'EMPTY' });

  await sync.syncRecentForAll();
  expect(checkpoint()).toEqual(date('2026-01-20'));
  expect(conversions()).toHaveLength(2);

  database.adPulseDailyConversionMetric.deleteMany.mockClear();
  provider.fetchConversionBreakdown.mockResolvedValue({ availability: 'partial', rows: [] });
  await sync.syncRecentForAll();
  expect(conversions()).toHaveLength(2);
  expect(database.adPulseDailyConversionMetric.deleteMany).not.toHaveBeenCalled();
  expect(coverage(day).conversion).toBe('PARTIAL');
  expect(checkpoint()).toEqual(date('2026-01-20'));
});

test('replaces previously reported entities and conversions with authoritative zeros', async () => {
  const { sync, provider, metrics, conversions, coverage } = fixture();
  await sync.syncRecentForAll();
  expect(metrics().some((row) => row.entityType === 'CAMPAIGN')).toBe(true);
  expect(conversions()).toHaveLength(2);

  provider.fetchCampaignInsightsTimeline.mockImplementation(async (_context, _account, range) => [{ date: range.start, rows: [] }]);
  provider.fetchConversionBreakdown.mockResolvedValue({ availability: 'available', rows: [] });
  await sync.syncRecentForAll();
  expect(metrics()).toHaveLength(2);
  expect(metrics().every((row) => row.entityType === 'ACCOUNT' && Number(row.spend) === 0)).toBe(true);
  expect(conversions()).toEqual([]);
  expect(coverage(day)).toMatchObject({ campaign: 'EMPTY', conversion: 'EMPTY' });
});

test('rolls back replacement when persistence fails and leaves the checkpoint pending', async () => {
  const { sync, database, checkpoint, coverage, metrics } = fixture();
  database.adPulseDailyConversionMetric.createMany.mockRejectedValueOnce(new Error('write failed'));
  await expect(sync.syncRecentForAll()).resolves.toMatchObject({ incompleteAccountIds: ['account'] });
  expect(checkpoint()).toBeNull();
  expect(coverage(day)).toBeUndefined();
  expect(metrics()).toEqual([]);
});

test('a missing daily point is a failed response rather than a verified empty day', async () => {
  const { sync, provider, checkpoint, metrics, coverage } = fixture();
  provider.fetchCampaignInsightsTimeline.mockResolvedValueOnce([]);
  await sync.syncRecentForAll();
  expect(metrics().some((row) => +row.date === +date(day))).toBe(false);
  expect(checkpoint()).toBeNull();
  expect(coverage(day)).toMatchObject({ campaign: 'FAILED' });
});

test('abandons a stalled sync on lease loss without writing coverage', async () => {
  const { sync, provider, checkpoint, database } = fixture();
  const controller = new AbortController();
  const lostLease = new Error('lease lost');
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
  provider.fetchCampaignInsightsTimeline.mockImplementationOnce(async () => {
    notifyStarted();
    return new Promise(() => {});
  });

  const run = sync.syncRecentForAll(controller.signal);
  await started;
  controller.abort(lostLease);

  await expect(run).rejects.toBe(lostLease);
  expect(database.adPulseDailyAdCoverage.upsert).not.toHaveBeenCalled();
  expect(checkpoint()).toBeNull();
});

test('re-verifies legacy checkpoints from the earliest retained slice', async () => {
  const mock = fakeDatabase(null);
  mock.database.adPulseDailySyncState.findUnique.mockResolvedValue({
    lastSyncedDate: date('2025-12-15'),
    verificationStartDate: null,
  });
  mock.database.adPulseDailyAdMetric.aggregate.mockResolvedValue({ _min: { date: date('2025-12-01') } });
  const upsert = jest.fn().mockResolvedValue({ lastSyncedDate: null, verificationStartDate: date('2025-12-01') });
  const database = {
    ...mock.database,
    adPulseDailySyncState: { ...mock.database.adPulseDailySyncState, upsert },
    $transaction: (operation: (tx: unknown) => Promise<unknown>) => operation(database),
  } as unknown as typeof prisma;

  const dates = await new AdHistoryCoverage(database).daysToSync({
    userId: 'owner', workspaceId, source: 'meta', platform: 'META',
    connectionId: 'connection', accountId: 'account', externalAccountId: '50',
  }, { initialDays: 30, rollingDays: 7, includeToday: false, timezone: 'UTC' });

  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
    update: expect.objectContaining({ verificationStartDate: date('2025-12-01'), lastSyncedDate: null }),
  }));
  expect(dates[0]).toBe('2025-12-01');
  expect(dates.at(-1)).toBe('2026-01-20');
});
