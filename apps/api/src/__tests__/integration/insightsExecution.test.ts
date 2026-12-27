import type { Prisma } from '../../generated/prisma/client';
import prisma from '../../lib/database';
import * as pipeline from '../../modules/adPulse/insights/pipeline';
import { InsightsService } from '../../modules/adPulse/insights/service';
import { PrismaDailyInsightSnapshotRepository } from '../../modules/adPulse/insights/snapshotRepository';
import { DailyInsightSnapshotService } from '../../modules/adPulse/insights/snapshotService';
import type { DailyInsightsResponse } from '../../modules/adPulse/insights/types';
import { ReportHistoryReader } from '../../modules/adPulse/reportData/reportHistoryReader';
import { shiftDateString } from '../../modules/adPulse/reportContract/reportCalendar';

jest.mock('../../modules/adPulse/insights/pipeline', () => {
  const actual = jest.requireActual('../../modules/adPulse/insights/pipeline');
  return { ...actual, analyzeInsightsInSteps: jest.fn(actual.analyzeInsightsInSteps) };
});
const calculations = jest.mocked(pipeline.analyzeInsightsInSteps);

const first = { userId: 'execution-owner', workspaceId: 'execution-first' };
const second = { userId: 'execution-owner', workspaceId: 'execution-second' };
const end = shiftDateString(new Date().toISOString().slice(0, 10), -1);
const historyDays = 12;
const accountOf = (workspaceId: string) => `ext-${workspaceId}`;

type RowInput = { campaign: number; spend: number; conversions?: number; revenue?: number };
type RunInput = Partial<Prisma.ReportRunUncheckedCreateInput> & { rows: RowInput[] };

async function saveRun(scope: typeof first, date: string, { rows, ...run }: RunInput) {
  const accountId = accountOf(scope.workspaceId);
  const data = rows.map(({ campaign, spend, conversions = 0, revenue = 0 }) => ({
    workspaceId: scope.workspaceId, platform: 'GOOGLE' as const, accountId, accountName: `Account ${scope.workspaceId}`,
    campaignId: `campaign-${campaign}`, campaignName: `Campaign ${campaign}`, status: 'ACTIVE',
    spend, impressions: 10_000, clicks: 100, ctr: 1, cpc: spend / 100, cpm: spend / 10, conversions, revenue,
  }));
  const saved = await prisma.reportRun.create({ data: {
    ...scope, status: 'SUCCESS', kind: 'DAILY_SNAPSHOT', dataCompleteness: 'COMPLETE', accountScopeKeys: [`google:${accountId}`],
    periodStart: new Date(`${date}T00:00:00.000Z`), periodEnd: new Date(`${date}T23:59:59.999Z`),
    summary: { currency: 'EUR', timezone: 'UTC' }, ...run,
  } });
  await prisma.reportCampaignRow.createMany({ data: data.map((row) => ({ ...row, reportRunId: saved.id })) });
  await prisma.reportMetricRow.createMany({ data: data.map((row) => ({
    ...row, reportRunId: saved.id, entityLevel: 'CAMPAIGN' as const, entityId: row.campaignId, entityName: row.campaignName, entityType: 'campaign',
  })) });
  return saved;
}

const usualDay: RowInput[] = [{ campaign: 1, spend: 100, conversions: 10, revenue: 500 }, { campaign: 2, spend: 60, conversions: 6, revenue: 240 }];
const badDay: RowInput[] = [{ campaign: 1, spend: 180 }, { campaign: 2, spend: 60, conversions: 6, revenue: 240 }];

beforeEach(async () => {
  calculations.mockClear();
  await prisma.user.create({ data: { id: first.userId, name: 'Owner', preferredCurrency: 'EUR' } });
  for (const scope of [first, second]) {
    await prisma.workspace.create({ data: { id: scope.workspaceId, name: scope.workspaceId, ownerUserId: scope.userId } });
    await prisma.platformConnection.create({ data: {
      ...scope, platform: 'GOOGLE', status: 'CONNECTED',
      adAccounts: { create: { ...scope, externalAccountId: accountOf(scope.workspaceId), name: `Account ${scope.workspaceId}`, currency: 'EUR', timezone: 'UTC', isSelected: true } },
    } });
    for (let index = 0; index < historyDays; index += 1) {
      await saveRun(scope, shiftDateString(end, -index), { rows: index === 0 ? badDay : usualDay });
    }
  }
});

function createService(repository = new PrismaDailyInsightSnapshotRepository(prisma)) {
  return new InsightsService(prisma, undefined, undefined, new DailyInsightSnapshotService(repository), async () => false);
}

/** The default page: no account filter, with a connected and selected account. */
const load = (service: InsightsService, scope = first, input = {}) => (
  service.getDailyInsights(scope, { startDate: end, endDate: end, allowReadMaintenance: false, ...input })
);
const loadFresh = (scope = first) => load(createService(), scope, { forceFresh: true, persistSnapshot: false });
/** Only the moment of the calculation may differ between a stored and a new result. */
const figures = (response: DailyInsightsResponse) => ({
  ...response, provenance: response.provenance && { ...response.provenance, generatedAt: '' },
});
const saveMetrics = (campaignId: string, data: { conversions: number; revenue: number }) => prisma.$transaction([
  prisma.reportCampaignRow.updateMany({ where: { workspaceId: first.workspaceId, campaignId, reportRun: { periodStart: new Date(end) } }, data }),
  prisma.reportMetricRow.updateMany({ where: { workspaceId: first.workspaceId, campaignId, reportRun: { periodStart: new Date(end) } }, data }),
]);

describe('stored insights', () => {
  it('answers the default page from the stored result while nothing changed', async () => {
    const service = createService();
    const calculated = await load(service);
    expect(calculated.insights.length).toBeGreaterThan(0);

    const stored = await load(createService());

    expect(calculations).toHaveBeenCalledTimes(1);
    expect(stored).toEqual(calculated);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['corrected figures in a saved run', () => saveMetrics('campaign-1', { conversions: 18, revenue: 900 })],
    ['a newer snapshot of the day', () => saveRun(first, end, { rows: usualDay })],
    ['late figures for a baseline day', () => saveRun(first, shiftDateString(end, -3), { rows: [{ campaign: 1, spend: 400, conversions: 1 }] })],
    ['deleted baseline days', () => prisma.reportRun.deleteMany({ where: { ...first, periodStart: { lt: new Date(end) } } })],
    ['another reporting goal', () => prisma.reportConfig.create({ data: { ...first, funnelType: 'leadGenDelayedConversion', primaryKpi: 'lead' } })],
  ])('calculates again after %s', async (_change, change) => {
    const service = createService();
    const before = await load(service);
    await change();

    const after = await load(service);

    expect(calculations).toHaveBeenCalledTimes(2);
    expect(figures(after)).toEqual(figures(await loadFresh()));
    expect(figures(after)).not.toEqual(figures(before));
  });

  it('calculates again on the next day, because attribution lag depends on the age of the data', async () => {
    const service = createService();
    await load(service);
    jest.useFakeTimers({ now: Date.now() + 86_400_000, doNotFake: ['setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime'] });
    try {
      await load(service);
    } finally {
      jest.useRealTimers();
    }
    expect(calculations).toHaveBeenCalledTimes(2);
  });

  it('never serves the result of an older request that finished last', async () => {
    let releaseOlder!: () => void;
    let olderIsReady!: () => void;
    const released = new Promise<void>((resolve) => { releaseOlder = resolve; });
    const ready = new Promise<void>((resolve) => { olderIsReady = resolve; });
    class SlowRepository extends PrismaDailyInsightSnapshotRepository {
      override async upsert(...args: Parameters<PrismaDailyInsightSnapshotRepository['upsert']>) {
        olderIsReady();
        await released;
        return super.upsert(...args);
      }
    }
    const older = load(createService(new SlowRepository(prisma)));
    await ready;
    await saveMetrics('campaign-1', { conversions: 18, revenue: 900 });
    const newer = await load(createService());
    releaseOlder();
    await older;

    expect(figures(await load(createService()))).toEqual(figures(newer));
  });
});

describe('simultaneous insights requests', () => {
  it('calculates once for requests that read the same data', async () => {
    const service = createService();
    const answers = await Promise.all(Array.from({ length: 5 }, () => load(service)));

    // A request that arrives after the first calculation reads its stored result.
    expect(calculations).toHaveBeenCalledTimes(1);
    answers.forEach((answer) => expect(figures(answer)).toEqual(figures(answers[0])));
  });

  it('keeps workspaces apart', async () => {
    await saveMetrics('campaign-1', { conversions: 18, revenue: 900 });
    const service = createService();
    const [one, other] = await Promise.all([load(service, first), load(service, second)]);

    expect(calculations).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(one)).not.toContain(second.workspaceId);
    expect(JSON.stringify(other)).not.toContain(first.workspaceId);
    expect(figures(one)).toEqual(figures(await loadFresh(first)));
    expect(figures(other)).toEqual(figures(await loadFresh(second)));
  });

  it('stores nothing after a failed calculation and recovers with the next request', async () => {
    calculations.mockImplementationOnce(function* fail() { yield; throw new Error('calculation failed'); });
    const service = createService();
    await expect(load(service)).rejects.toThrow('calculation failed');
    expect(await prisma.dailyInsightSnapshot.count()).toBe(0);

    expect((await load(service)).insights.length).toBeGreaterThan(0);
    expect(await prisma.dailyInsightSnapshot.count()).toBe(1);
  });
});

describe('ReportHistoryReader', () => {
  const range = { start: shiftDateString(end, 1 - historyDays), end };

  it('reads the rows of each needed run once, and of a replaced run never', async () => {
    const replaced = await prisma.reportRun.findFirstOrThrow({ where: { ...first, periodStart: new Date(end) } });
    await saveRun(first, end, { rows: usualDay });
    const findMany = jest.spyOn(prisma.reportRun, 'findMany');
    try {
      const reader = new ReportHistoryReader(prisma, first);
      const runs = await reader.listDailyRuns(range);
      const again = await reader.listDailyRuns({ ...range, start: shiftDateString(end, -3) });

      const rowReads = findMany.mock.calls.flatMap(([args]) => (args?.where?.id as { in: string[] } | undefined)?.in ?? []);
      expect(runs).toHaveLength(historyDays);
      expect(again).toEqual(runs.slice(-4));
      expect(rowReads.sort()).toEqual(runs.map(({ id }) => id).sort());
      expect(rowReads).not.toContain(replaced.id);
      expect(runs.every(({ campaignRows }) => campaignRows.every((row) => row.accountId === accountOf(first.workspaceId)))).toBe(true);
    } finally {
      findMany.mockRestore();
    }
  });

  it('reads rows again after they were changed', async () => {
    const reader = new ReportHistoryReader(prisma, first);
    const last = (await reader.listDailyRuns(range)).at(-1)!;
    await saveMetrics('campaign-1', { conversions: 18, revenue: 900 });
    reader.forget([last.id]);
    const changed = (await reader.listDailyRuns(range)).at(-1)!;
    expect(changed.campaignRows.find((row) => row.campaignId === 'campaign-1')).toMatchObject({ conversions: 18, revenue: 900 });
  });
});
