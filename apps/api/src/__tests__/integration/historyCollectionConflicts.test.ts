import prisma from '../../lib/database';
import type { AdPlatform } from '../../generated/prisma/client';
import { AdDailySyncService } from '../../modules/adPulse/adAccounts/adDailySyncService';
import { AdHistoryCoverage } from '../../modules/adPulse/adAccounts/adHistoryCoverage';
import { shiftDateString } from '../../modules/adPulse/reportContract/reportCalendar';
import { runWithSchedulerLock, SchedulerLockLostError, schedulerLockKeys } from '../../lib/schedulerLock';
import type { AdsProvider } from '../../modules/adPulse/types';

// The provider is replaced. PostgreSQL and its conflicts are real.
jest.setTimeout(120_000);

const scope = { userId: 'conflict-owner', workspaceId: 'conflict-ws' };
const platforms: AdPlatform[] = ['GOOGLE', 'META', 'TIKTOK', 'LINKEDIN', 'REDDIT'];
const historyDays = 5;
const yesterday = () => shiftDateString(new Date().toISOString().slice(0, 10), -1);
const firstDay = () => shiftDateString(yesterday(), 1 - historyDays);

beforeEach(async () => {
  process.env.ADPULSE_HISTORY_INITIAL_BACKFILL_DAYS = String(historyDays);
  process.env.ADPULSE_HISTORY_ROLLING_REFRESH_DAYS = '1';
  await prisma.user.create({ data: { id: scope.userId, name: 'Owner' } });
  await prisma.workspace.create({ data: { id: scope.workspaceId, name: 'Conflicts', ownerUserId: scope.userId, complimentaryAccessUntil: new Date('2099-01-01') } });
});

afterEach(async () => {
  delete process.env.ADPULSE_HISTORY_INITIAL_BACKFILL_DAYS;
  delete process.env.ADPULSE_HISTORY_ROLLING_REFRESH_DAYS;
  delete process.env.ADPULSE_HISTORY_SYNC_CONCURRENCY;
  await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS reject_commit() CASCADE');
  await prisma.$executeRawUnsafe('DROP SEQUENCE IF EXISTS rejected_commits');
});

async function connectAccounts(count: number) {
  for (const [index, platform] of platforms.slice(0, count).entries()) {
    const ids = Array.from({ length: count }, (_, id) => id).filter((id) => id % platforms.length === index);
    await prisma.platformConnection.create({ data: {
      ...scope, id: `connection-${platform}`, platform, status: 'CONNECTED',
      adAccounts: { create: ids.map((id) => ({ ...scope, id: `account-${id}`, externalAccountId: `${1000 + id}`, name: `Account ${id}`, currency: 'EUR', timezone: 'UTC' })) },
    } });
  }
}

/** Each collector stands for one replica. `onConflict` runs between a rejected transaction and its repetition. */
function collector(onConflict: (error: unknown) => unknown = () => undefined) {
  const reads: string[] = [];
  let rejected = 0;
  const database = new Proxy(prisma, {
    get(target, key) {
      if (key !== '$transaction') return Reflect.get(target, key);
      return async (...args: unknown[]) => {
        try {
          return await (target.$transaction as (...values: unknown[]) => Promise<unknown>)(...args);
        } catch (error) {
          rejected += 1;
          await onConflict(error);
          throw error;
        }
      };
    },
  });
  const row = (id: string) => ({ campaignId: `campaign-${id}`, campaignName: 'Campaign', status: 'ACTIVE', spend: 10, impressions: 100, clicks: 5, conversions: 1, revenue: 20 });
  const provider = {
    fetchCampaignInsightsTimeline: async (_context: unknown, account: { accountId: string }, range: { start: string }) => {
      reads.push(`${account.accountId}/${range.start}`);
      return [{ date: range.start, rows: [row(account.accountId)] }];
    },
    fetchPerformanceRows: async () => [],
    fetchConversionBreakdown: async (_context: unknown, account: { accountId: string }) => ({
      availability: 'available', rows: [{ campaignId: `campaign-${account.accountId}`, conversionKey: 'purchase', count: 1, value: 20, availability: 'full' }],
    }),
  } as unknown as AdsProvider;
  const service = new AdDailySyncService(database, new AdHistoryCoverage(database), () => provider, async (connection) => ({
    platform: connection.platform.toLowerCase(), connectionId: connection.id, userId: scope.userId, accessToken: 'synthetic', refreshToken: null,
    expiresAt: null, metadata: null, credentialRevision: connection.credentialRevision,
  }) as never);
  return { service, reads, rejected: () => rejected };
}

/** Lets PostgreSQL refuse the first `times` commits that touch the table. A sequence keeps counting after a rollback. */
async function rejectCommits(table: string, times: number, sqlState = '40001') {
  await prisma.$executeRawUnsafe('CREATE SEQUENCE rejected_commits');
  await prisma.$executeRawUnsafe(`CREATE FUNCTION reject_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF nextval('rejected_commits') <= ${times} THEN RAISE EXCEPTION 'synthetic rejection' USING ERRCODE = '${sqlState}'; END IF;
    RETURN NULL; END $$`);
  await prisma.$executeRawUnsafe(`CREATE CONSTRAINT TRIGGER reject_commit AFTER INSERT ON "${table}" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_commit()`);
}

const stored = async () => ({
  coverage: await prisma.adPulseDailyAdCoverage.count(),
  metrics: await prisma.adPulseDailyAdMetric.count(),
  conversions: await prisma.adPulseDailyConversionMetric.count(),
  checkpoints: (await prisma.adPulseDailySyncState.findMany({ where: { sourceType: 'ADS' } }))
    .map(({ lastSyncedDate }) => lastSyncedDate?.toISOString().slice(0, 10) ?? null),
});
const nothing = { coverage: 0, metrics: 0, conversions: 0, checkpoints: [null] };

it('skips LinkedIn while it is off, without a retry and without touching what is stored', async () => {
  await connectAccounts(5);
  const { service } = collector();
  await service.syncRecentForAll();
  const before = await prisma.adPulseDailyAdMetric.count({ where: { platform: 'LINKEDIN' } });
  expect(before).toBeGreaterThan(0);

  const linkedInSwitch = process.env.ADPULSE_LINKEDIN_ADS_ENABLED;
  process.env.ADPULSE_LINKEDIN_ADS_ENABLED = 'false';
  try {
    const accounts = await prisma.adAccount.findMany({ where: { platformConnection: { platform: 'LINKEDIN' } } });
    const off = collector();
    const result = await off.service.syncRecentForAll();
    expect(result.incompleteAccountIds).toEqual([]);
    expect(result.processedAccountIds).toHaveLength(4);
    expect(off.reads.filter((read) => accounts.some(({ externalAccountId }) => read.startsWith(externalAccountId)))).toEqual([]);
    expect(await prisma.adPulseDailyAdMetric.count({ where: { platform: 'LINKEDIN' } })).toBe(before);
    expect(await prisma.platformConnection.findFirst({ where: { platform: 'LINKEDIN' } })).toMatchObject({ status: 'CONNECTED' });
  } finally { process.env.ADPULSE_LINKEDIN_ADS_ENABLED = linkedInSwitch; }
});

it('collects only the chosen accounts of a connection that asks for it', async () => {
  await connectAccounts(10);
  await prisma.platformConnection.updateMany({ where: { platform: 'META' }, data: { importsSelectedOnly: true } });
  const [chosen, other] = await prisma.adAccount.findMany({ where: { platformConnection: { platform: 'META' } } });
  await prisma.adAccount.update({ where: { id: chosen!.id }, data: { isSelected: true } });

  const { service, reads } = collector();
  // Nobody chose an account of the other connections, and they are still collected completely.
  expect((await service.syncRecentForAll()).processedAccountIds).toHaveLength(9);
  await service.syncRecentForConnection('connection-META');
  expect(reads.some((read) => read.startsWith(`${chosen!.externalAccountId}/`))).toBe(true);
  expect(reads.some((read) => read.startsWith(`${other!.externalAccountId}/`))).toBe(false);
});

// Four is the default. Seventeen starts every account at once.
it.each([4, 17])('collects 17 accounts completely with %i at a time', async (concurrency) => {
  process.env.ADPULSE_HISTORY_SYNC_CONCURRENCY = String(concurrency);
  await connectAccounts(17);
  const { service, reads, rejected } = collector();

  const result = await service.syncRecentForAll();

  expect(rejected()).toBe(0);
  expect(result.incompleteAccountIds).toEqual([]);
  expect(result.processedAccountIds).toHaveLength(17);
  // Only the database work is repeated: every account and day was read once.
  expect(reads).toHaveLength(17 * historyDays);
  expect(new Set(reads).size).toBe(reads.length);
  // One account total and one campaign per day, and one conversion.
  const complete = {
    coverage: 17 * historyDays, metrics: 17 * historyDays * 2, conversions: 17 * historyDays, checkpoints: Array(17).fill(yesterday()),
  };
  expect(await stored()).toEqual(complete);
  expect(await prisma.adPulseDailyAdCoverage.count({ where: { campaign: 'COMPLETE', performance: 'EMPTY', conversion: 'COMPLETE' } })).toBe(17 * historyDays);

  // Two overlapping runs in one process, such as the scheduler and a new connection, change nothing.
  const again = await Promise.all([service.syncRecentForAll(), service.syncRecentForAll()]);
  expect(again.flatMap(({ incompleteAccountIds }) => incompleteAccountIds)).toEqual([]);
  expect(await stored()).toEqual(complete);
});

it('collects 17 accounts completely while another replica collects one connection', async () => {
  await connectAccounts(17);
  const replicas = [collector(), collector()];

  // The lease allows one scheduled run. A connection that was just made is collected without it.
  const results = await Promise.all([
    replicas[0]!.service.syncRecentForAll(), replicas[1]!.service.syncRecentForConnection('connection-META'),
  ]);

  // The replicas really collided, and both finished.
  expect(replicas.reduce((total, { rejected }) => total + rejected(), 0)).toBeGreaterThan(0);
  expect(results.flatMap(({ incompleteAccountIds }) => incompleteAccountIds)).toEqual([]);
  replicas.forEach(({ reads }) => expect(new Set(reads).size).toBe(reads.length));
  expect(await stored()).toEqual({
    coverage: 17 * historyDays, metrics: 17 * historyDays * 2, conversions: 17 * historyDays, checkpoints: Array(17).fill(yesterday()),
  });
});

it.each(['AdPulseDailySyncState', 'AdPulseDailyAdCoverage'])('repeats a commit on %s that PostgreSQL refused', async (table) => {
  await connectAccounts(1);
  await rejectCommits(table, 3);
  const { service, reads, rejected } = collector();

  expect((await service.syncRecentForAll()).incompleteAccountIds).toEqual([]);

  expect(rejected()).toBe(3);
  expect(reads).toHaveLength(historyDays);
  expect(await stored()).toEqual({ coverage: historyDays, metrics: historyDays * 2, conversions: historyDays, checkpoints: [yesterday()] });
});

describe('the record of the first complete sync', () => {
  const completions = () => prisma.providerSyncCompletion.findMany({ orderBy: { provider: 'asc' } });

  it('is written once, when the last missing day is stored, and later syncs do not move it', async () => {
    await connectAccounts(1);
    const service = collector().service;
    await rejectCommits('AdPulseDailyAdCoverage', 1_000, '23514');
    await service.syncRecentForAll();
    expect(await completions()).toEqual([]);

    await prisma.$executeRawUnsafe('DROP FUNCTION reject_commit() CASCADE');
    const before = new Date();
    await Promise.all([service.syncRecentForAll(), collector().service.syncRecentForAll()]);
    const first = await completions();
    expect(first).toMatchObject([{ workspaceId: scope.workspaceId, provider: 'google' }]);
    expect(first[0]!.completedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());

    await prisma.platformConnection.updateMany({ data: { status: 'DISCONNECTED' } });
    await prisma.platformConnection.updateMany({ data: { status: 'CONNECTED', credentialRevision: { increment: 1 } } });
    await service.syncRecentForAll();
    expect(await completions()).toEqual(first);
  });

  it('shares the fate of the last data: when it cannot be stored, neither can the day', async () => {
    await connectAccounts(1);
    await rejectCommits('ProviderSyncCompletion', 1, '23514');
    const { service } = collector();
    expect((await service.syncRecentForAll()).incompleteAccountIds).toEqual(['account-0']);
    expect(await completions()).toEqual([]);
    expect((await stored()).checkpoints).toEqual([shiftDateString(yesterday(), -1)]);

    // The next run repeats the last day, and with it the record.
    expect((await service.syncRecentForAll()).incompleteAccountIds).toEqual([]);
    expect(await completions()).toHaveLength(1);
    expect((await stored()).checkpoints).toEqual([yesterday()]);
  });
});

it('reports the account as incomplete when the conflict does not end', async () => {
  await connectAccounts(1);
  await rejectCommits('AdPulseDailyAdCoverage', 1_000);
  const { service, reads, rejected } = collector();

  expect((await service.syncRecentForAll()).incompleteAccountIds).toEqual(['account-0']);

  expect(rejected()).toBe(12);
  expect(reads).toEqual([`1000/${firstDay()}`]);
  expect(await stored()).toEqual(nothing);
});

it('does not repeat an error that is not a conflict', async () => {
  await connectAccounts(1);
  await rejectCommits('AdPulseDailyAdCoverage', 1_000, '23514');
  const { service, rejected } = collector();

  expect((await service.syncRecentForAll()).incompleteAccountIds).toEqual(['account-0']);
  expect(rejected()).toBe(1);
  expect(await stored()).toEqual(nothing);
});

it('checks the credentials again before it repeats a write', async () => {
  await connectAccounts(1);
  await rejectCommits('AdPulseDailyAdCoverage', 1);
  const { service, rejected } = collector(() => prisma.platformConnection.updateMany({ data: { status: 'DISCONNECTED' } }));

  expect((await service.syncRecentForAll()).incompleteAccountIds).toEqual(['account-0']);
  expect(rejected()).toBe(1);
  expect(await stored()).toEqual(nothing);
});

it('does not repeat a write after the lease was lost', async () => {
  await connectAccounts(1);
  await rejectCommits('AdPulseDailyAdCoverage', 1);
  const lost = new SchedulerLockLostError('lease lost');
  await expect(runWithSchedulerLock(schedulerLockKeys.historySync, async (lease) => {
    const controller = new AbortController();
    const { service } = collector(() => controller.abort(lost));
    return service.syncRecentForAll(AbortSignal.any([lease, controller.signal]));
  })).rejects.toBe(lost);
  expect(await stored()).toEqual(nothing);
});
