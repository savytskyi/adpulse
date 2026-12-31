import axios from 'axios';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import prisma from '../../lib/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import { runWithSchedulerLock, SchedulerLockLostError, schedulerLockKeys } from '../../lib/schedulerLock';
import { paymentReportingService } from '../../modules/adPulse/payments/paymentReportingService';
import * as reportDeliveryContent from '../../modules/adPulse/reportMessages/reportDeliveryContent';
import { errorHandler } from '../../middleware/errorHandler';
import { InsightsService } from '../../modules/adPulse/insights/service';
import { DailyInsightSnapshotService } from '../../modules/adPulse/insights/snapshotService';
import { findDueSnapshotDates } from '../../modules/adPulse/reportData/dailySnapshots';
import { ReportingService } from '../../modules/adPulse/reporting/reportingService';
import adPulseRoutes from '../../modules/adPulse/routes';
import { AdPulseSchedulerService } from '../../modules/adPulse/scheduling/schedulerService';
import { disconnectPlatform, selectAccounts } from '../../modules/adPulse/adAccounts/adPulseIntegrationLifecycle';
import { tokenEncryptionService } from '../../lib/tokenEncryption';
import { issueAccessToken } from './sessionFixture';

type CampaignDay = { accountId: string; campaignId: string; status?: string; spend: number; conversions?: number };

// Only the ad platforms are replaced. `failing` accounts answer with a provider error.
const mockAds = { days: [] as CampaignDay[], failing: new Set<string>(), actual: false, reads: [] as string[] };
jest.mock('../../modules/adPulse/providers', () => {
  const actual = jest.requireActual('../../modules/adPulse/providers');
  return {
    ...actual,
    getAdsProvider: (platform: string) => {
      if (mockAds.actual) return actual.getAdsProvider(platform);
      const rowsFor = (account: { accountId: string; accountName: string }) => {
        mockAds.reads.push(account.accountId);
        if (mockAds.failing.has(account.accountId)) {
          throw Object.assign(new Error('Request failed with status code 503'), { response: { status: 503, data: {} } });
        }
        return mockAds.days.filter((day) => day.accountId === account.accountId).map((day) => ({
          platform, accountId: account.accountId, accountName: account.accountName,
          campaignId: day.campaignId, campaignName: `Campaign ${day.campaignId}`, status: day.status || 'ACTIVE',
          spend: day.spend, impressions: 1000, clicks: 10, ctr: 1, cpc: day.spend / 10, cpm: day.spend,
          conversions: day.conversions ?? 1, cpa: null, instagramFollows: null, costPerInstagramFollow: null,
          instagramProfileVisits: null, costPerInstagramProfileVisit: null, revenue: 10, roas: null, deltas: {},
        }));
      };
      type Account = { accountId: string; accountName: string };
      type Range = { start: string; end: string };
      return {
        fetchCampaignInsights: async (_context: unknown, account: Account) => rowsFor(account),
        fetchCampaignInsightsTimeline: async (_context: unknown, account: Account, range: Range) => (
          [{ date: range.start, rows: rowsFor(account) }]
        ),
        fetchConversionBreakdown: async (_context: unknown, account: Account) => ({
          availability: 'available', notes: [],
          rows: rowsFor(account).map((row) => ({
            platform, accountId: row.accountId, accountName: row.accountName, campaignId: row.campaignId,
            campaignName: row.campaignName, status: row.status, conversionKey: 'purchase', conversionLabel: 'Purchase',
            sourceLabel: 'Fixture', count: row.conversions, value: 10, availability: 'full',
          })),
        }),
      };
    },
  };
});

const app = express();
app.use(express.json());
app.use('/api/ad-pulse', adPulseRoutes);
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
afterAll(() => server.close());

const scope = { userId: 'completeness-owner', workspaceId: 'completeness-workspace' };
const day = 86_400_000;
const yesterday = new Date(Date.now() - day).toISOString().slice(0, 10);
const range = { startDate: yesterday, endDate: yesterday };
let token = '';
/** Database ID of the account with this provider ID. */
const uid = (id: string) => `00000000-0000-4000-8000-0000000000${id.replace('g', 'a').replace('m', 'b')}`;

function api(method: 'get' | 'post' | 'put', path: string, input: Record<string, unknown> = {}) {
  const call = request(server)[method](`/api/ad-pulse${path}`)
    .set('Authorization', `Bearer ${token}`)
    .set('x-ad-pulse-workspace-id', scope.workspaceId);
  return method === 'get' ? call.query(input) : call.send(input);
}

async function connect(platform: 'GOOGLE' | 'META', ids: string[]) {
  await prisma.platformConnection.create({ data: {
    ...scope, platform, status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('fixture-token'),
    tokenExpiresAt: new Date('2099-01-01'),
    adAccounts: { create: ids.map((id) => ({
      ...scope, id: uid(id), externalAccountId: id, name: `Account ${id}`, currency: 'EUR', timezone: 'UTC', isSelected: true,
    })) },
  } });
}

const setConnection = (platform: 'GOOGLE' | 'META', status: 'CONNECTED' | 'RECONNECT_REQUIRED') => prisma.platformConnection.update({
  where: { workspaceId_platform: { workspaceId: scope.workspaceId, platform } }, data: { status },
});

const saveScope = (includedAccountIds: string[], includedPlatforms: string[] = ['GOOGLE', 'META']) => prisma.reportConfig.update({
  where: { workspaceId: scope.workspaceId }, data: { includedAccountIds: includedAccountIds.map(uid), includedPlatforms },
});

const codes = (body: { warnings?: Array<{ code: string }> }) => (body.warnings || []).map(({ code }) => code);
const stage = (funnel: any, key: string) => funnel.stages.find((item: any) => item.key === key);
const isDue = async () => (await findDueSnapshotDates(prisma, scope, [yesterday])).length > 0;

/** Email is the only channel. Each send is recorded instead of leaving the process. */
function createReporting() {
  const sent: string[] = [];
  const reporting = new ReportingService(undefined, {
    sendAdPulseReportEmail: async ({ text }: { text: string }) => { sent.push(text); return true; },
  } as never);
  return { reporting, sent, scheduler: () => new AdPulseSchedulerService(reporting, undefined, { syncWorkspaceDomainRating: jest.fn() } as never) };
}

beforeEach(async () => {
  Object.assign(mockAds, { days: [], failing: new Set<string>(), actual: false, reads: [] });
  const user = await prisma.user.create({ data: { id: scope.userId, name: 'Owner', email: 'owner@example.com', preferredCurrency: 'EUR' } });
  await prisma.workspace.create({ data: {
    id: scope.workspaceId, name: 'Completeness', ownerUserId: user.id, complimentaryAccessUntil: new Date('2099-01-01'),
    members: { create: { userId: user.id, role: 'OWNER' } },
    reportConfigs: { create: {
      userId: user.id, timezone: 'UTC', deliveryTime: '00:00', reportPeriod: 'YESTERDAY', comparisonMode: 'NONE',
      isEnabled: false, deliveryChannels: ['EMAIL'], includedPlatforms: [], includedAccountIds: [],
    } },
  } });
  token = await issueAccessToken(user);
});

afterEach(() => { jest.restoreAllMocks(); });

describe('live reporting with missing provider data', () => {
  beforeEach(async () => {
    await connect('GOOGLE', ['g1']);
    await connect('META', ['m1']);
    mockAds.days = [{ accountId: 'g1', campaignId: 'c1', spend: 40 }, { accountId: 'm1', campaignId: 'c2', spend: 60 }];
    const integration = await prisma.paymentIntegration.create({ data: { ...scope, provider: 'STRIPE', status: 'CONNECTED' } });
    await prisma.paymentCoverageWindow.create({ data: {
      paymentIntegrationId: integration.id, generation: integration.generation,
      coveredFrom: new Date(yesterday), coveredUntil: new Date(Date.parse(yesterday) + 86_400_000),
    } });
    await prisma.paymentRecord.create({ data: {
      ...scope, paymentIntegrationId: integration.id, provider: 'stripe', paymentKind: 'one_time', externalPaymentId: 'p1',
      amount: 200, currency: 'EUR', occurredAt: new Date(`${yesterday}T10:00:00Z`),
    } });
  });

  it('marks spend as partial and draws no ratio when one account fails', async () => {
    mockAds.failing.add('m1');
    const funnel = (await api('get', '/dashboard/core-funnel', { ...range, comparisonMode: 'none' }).expect(200)).body;

    expect(stage(funnel, 'spend')).toMatchObject({ value: 40, status: 'partial' });
    expect(stage(funnel, 'payments')).toMatchObject({ value: 200, status: 'complete' });
    expect(funnel.ratios).toMatchObject({ cashToSpend: null, costPerIntentSignal: null, netCashPerIntentSignal: null });
    expect(funnel.paybackSignal).toMatchObject({ paybackStatus: 'not_enough_data', metrics: { totalSpend: null, paybackRatio: null } });
    expect(funnel.adData).toMatchObject({
      current: 'partial',
      provenance: {
        completeness: 'partial', source: 'live_provider', kind: 'live', currency: 'EUR', timezone: 'UTC',
        accountScopeKeys: ['google:g1', 'meta:m1'], unavailableAccountScopeKeys: ['meta:m1'],
        attributionModel: 'last_click', attributionModelVersion: 'v2', financialDefinitions: 'v2',
      },
    });
    expect(codes(funnel)).toContain('partial_live_data');
  });

  it('reports unavailable spend as null, never as zero, and keeps cash', async () => {
    mockAds.failing = new Set(['g1', 'm1']);
    const funnel = (await api('get', '/dashboard/core-funnel', { ...range, comparisonMode: 'none' }).expect(200)).body;

    expect(stage(funnel, 'spend')).toMatchObject({ value: null, status: 'unavailable', changePercent: null, breakdown: [] });
    expect(funnel.timeseries).toEqual([expect.objectContaining({ spend: null, intentSignals: null, payments: 200 })]);
    expect(stage(funnel, 'payments').value).toBe(200);
    expect(funnel.insights).toEqual([]);

    const summary = (await api('post', '/reports/summary', range).expect(200)).body;
    expect(summary).toMatchObject({ summary: null, provenance: { completeness: 'unavailable' } });
    const trend = (await api('post', '/reports/trend', range).expect(200)).body;
    expect(trend).toMatchObject({ points: [], provenance: { completeness: 'unavailable' } });
    const saved = await api('post', '/reports/preview', range).expect(400);
    expect(JSON.stringify(saved.body)).toContain('No ad account returned data');
    expect(await prisma.reportRun.count()).toBe(0);
  });

  it('keeps a genuine zero as zero', async () => {
    mockAds.days = [];
    const funnel = (await api('get', '/dashboard/core-funnel', { ...range, comparisonMode: 'none' }).expect(200)).body;
    expect(stage(funnel, 'spend')).toMatchObject({ value: 0, status: 'complete' });
    expect(funnel.adData.current).toBe('complete');
  });

  it('warns about an account that needs a reconnect in every live view', async () => {
    await setConnection('META', 'RECONNECT_REQUIRED');
    for (const path of ['/reports/trend', '/reports/summary', '/reports/distribution']) {
      const body = (await api('post', path, range).expect(200)).body;
      expect([path, codes(body)]).toEqual([path, expect.arrayContaining(['partial_live_data'])]);
    }
    const funnel = (await api('get', '/dashboard/core-funnel', { ...range, comparisonMode: 'none' }).expect(200)).body;
    expect(stage(funnel, 'spend').status).toBe('partial');
  });

  it('does not count the first page when a later page fails', async () => {
    const revoke = jest.spyOn(axios, 'post').mockResolvedValue({ data: {} });
    await disconnectPlatform(scope, 'google');
    expect(revoke).toHaveBeenCalledTimes(1);
    revoke.mockRestore();
    const previousEnv = process.env;
    process.env = { ...previousEnv, AD_PULSE_META_APP_ID: 'fixture', AD_PULSE_META_APP_SECRET: 'fixture', AD_PULSE_META_API_VERSION: 'v25.0' };
    try {
      mockAds.actual = true;
      let laterPages = 0;
      jest.spyOn(axios, 'get').mockImplementation(async (url) => {
        if (String(url).includes('after=')) {
          laterPages += 1;
          throw Object.assign(new Error('Request failed with status code 500'), { response: { status: 500, data: {} } });
        }
        return { data: {
          data: [{ date_start: yesterday, campaign_id: 'c2', campaign_name: 'Two', spend: '60', impressions: '100', clicks: '10' }],
          paging: { next: `${url}?after=page-2` },
        } };
      });
      const trend = (await api('post', '/reports/trend', range).expect(200)).body;
      expect(laterPages).toBeGreaterThan(0);
      expect(trend).toMatchObject({ points: [], provenance: { completeness: 'unavailable' } });
      expect(codes(trend)).toContain('partial_live_data');
    } finally {
      process.env = previousEnv;
    }
  });
});

describe('campaign status in saved reports', () => {
  it('applies the status filter to conversion details, totals and CSV', async () => {
    await connect('GOOGLE', ['g1']);
    mockAds.days = [
      { accountId: 'g1', campaignId: 'on', status: 'ACTIVE', spend: 10, conversions: 3 },
      { accountId: 'g1', campaignId: 'off', status: 'PAUSED', spend: 90, conversions: 7 },
    ];
    const saved = (await api('post', '/reports/preview', { ...range, status: 'enabled' }).expect(200)).body;
    const stored = (await api('get', `/reports/${saved.runId}`).expect(200)).body;

    expect(stored.summary).toMatchObject({ spend: 10, conversions: 3 });
    expect(stored.conversionBreakdown).toMatchObject({ totalConversions: 3 });
    expect(stored.conversionBreakdown.rows.map((row: any) => row.campaignId)).toEqual(['on']);
    expect(stored).toMatchObject({ kind: 'preview', status: 'success', dataCompleteness: 'complete', provenance: { statusFilter: 'enabled', kind: 'preview' } });

    const [header, row] = (await api('get', `/reports/${saved.runId}/export.csv`).expect(200)).text.split('\n');
    expect(header?.split(',').slice(-13)).toEqual([
      'reportKind', 'dataSource', 'statusFilter', 'unavailableAccountScopeKeys', 'financialDefinitions', 'finality', 'partialMetrics',
      'cashAvailability', 'cashGross', 'cashRefunds', 'cashNet', 'cashPaymentCount', 'cashRefundCount',
    ]);
    expect(row).toMatch(/preview"?,"?live_provider"?,"?enabled/);
  });
});

describe('daily snapshot eligibility', () => {
  // The scheduler also fills in the days before, which these tests do not look at.
  const yesterdayRuns = { where: { periodStart: new Date(`${yesterday}T00:00:00Z`) }, orderBy: { createdAt: 'asc' as const } };
  beforeEach(async () => {
    await connect('GOOGLE', ['g1', 'g2']);
    mockAds.days = [{ accountId: 'g1', campaignId: 'c1', spend: 40 }, { accountId: 'g2', campaignId: 'c2', spend: 60 }];
  });

  it.each([
    ['a filtered preview', { ...range, status: 'enabled' }],
    ['a preview of one account', { ...range, accountId: 'g1' }],
    ['a complete unfiltered preview', range],
  ])('does not accept %s', async (_label, input) => {
    await api('post', '/reports/preview', input).expect(200);
    expect(await isDue()).toBe(true);

    await createReporting().scheduler().runPendingReports();

    expect(await prisma.reportRun.findMany({ ...yesterdayRuns, select: { kind: true, dataCompleteness: true, accountScopeKeys: true } })).toEqual([
      expect.objectContaining({ kind: 'PREVIEW' }),
      { kind: 'DAILY_SNAPSHOT', dataCompleteness: 'COMPLETE', accountScopeKeys: ['google:g1', 'google:g2'] },
    ]);
    expect(await isDue()).toBe(false);
  });

  it('does not let a client name a preview a snapshot', async () => {
    await api('post', '/reports/preview', { ...range, purpose: 'daily_snapshot' }).expect(400);
    expect(await prisma.reportRun.count()).toBe(0);
  });

  it('retries an incomplete snapshot after a backoff until it is complete', async () => {
    const { scheduler } = createReporting();
    mockAds.failing.add('g2');
    await scheduler().runPendingReports();
    await scheduler().runPendingReports();
    const [partial, ...others] = await prisma.reportRun.findMany(yesterdayRuns);
    expect(others).toEqual([]);
    expect(partial).toMatchObject({ kind: 'DAILY_SNAPSHOT', dataCompleteness: 'PARTIAL', status: 'SUCCESS' });

    await prisma.reportRun.update({ where: { id: partial!.id }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    mockAds.failing.clear();
    await scheduler().runPendingReports();
    await scheduler().runPendingReports();

    expect((await prisma.reportRun.findMany(yesterdayRuns)).map((run) => run.dataCompleteness)).toEqual(['PARTIAL', 'COMPLETE']);
    expect(await isDue()).toBe(false);
  });

  it('needs a new snapshot when the scope gains an account', async () => {
    await saveScope(['g1']);
    await createReporting().scheduler().runPendingReports();
    expect(await isDue()).toBe(false);
    await saveScope(['g1', 'g2']);
    expect(await isDue()).toBe(true);
  });

  it('treats runs saved before the migration as not eligible', async () => {
    await prisma.reportRun.create({ data: {
      ...scope, status: 'SUCCESS', periodStart: new Date(`${yesterday}T00:00:00Z`), periodEnd: new Date(`${yesterday}T23:59:59.999Z`),
      summary: {}, message: 'legacy', deliveryChannels: [],
    } });
    expect(await isDue()).toBe(true);
  });

  it('builds Insights from the complete snapshot and ignores a filtered preview', async () => {
    await createReporting().scheduler().runPendingReports();
    const snapshotDays = mockAds.days;
    mockAds.days = [{ accountId: 'g1', campaignId: 'c1', status: 'PAUSED', spend: 9999 }];
    await api('post', '/reports/preview', { ...range, status: 'paused' }).expect(200);
    expect(await prisma.reportCampaignRow.count({ where: { spend: 9999 } })).toBe(1);
    // Insights may ask the platform again for missing ad detail, so only the stored preview holds the other figure.
    mockAds.days = snapshotDays;
    const insights = new InsightsService(prisma, undefined, undefined, new DailyInsightSnapshotService());

    const result = await insights.getDailyInsights(scope, { ...range, forceFresh: true });

    expect(result.provenance).toMatchObject({ completeness: 'complete', source: 'saved_report_runs', accountScopeKeys: ['google:g1', 'google:g2'] });
    expect(JSON.stringify(result)).not.toContain('9999');
  });
});

describe('scheduled report scope', () => {
  beforeEach(async () => {
    await connect('GOOGLE', ['g1']);
    await connect('META', ['m1']);
    mockAds.days = [{ accountId: 'g1', campaignId: 'c1', spend: 40 }, { accountId: 'm1', campaignId: 'c2', spend: 60 }];
    await prisma.reportConfig.update({ where: { workspaceId: scope.workspaceId }, data: { isEnabled: true } });
  });

  const scheduledRuns = () => prisma.reportRun.findMany({ where: { kind: 'SCHEDULED_DELIVERY' } });

  it.each([
    ['the only account', ['m1']],
    ['one of two accounts', ['g1', 'm1']],
  ])('sends nothing while %s needs a reconnect, then sends the original scope', async (_label, ids) => {
    await saveScope(ids);
    await setConnection('META', 'RECONNECT_REQUIRED');
    const { scheduler, sent } = createReporting();

    await scheduler().runPendingReports();

    expect(sent).toEqual([]);
    expect(await scheduledRuns()).toEqual([]);
    expect(await prisma.scheduledReportDelivery.count()).toBe(0);
    expect(await prisma.reportConfig.findUniqueOrThrow({ where: { workspaceId: scope.workspaceId } })).toMatchObject({
      includedAccountIds: ids.map(uid), isEnabled: true, lastDeliveredAt: null,
    });
    const config = (await api('get', '/reports/config').expect(200)).body;
    expect(config.scopeStatus).toMatchObject({
      blocksScheduledDelivery: true, explicit: true,
      unavailableAccounts: [{ id: uid('m1'), name: 'Account m1', platform: 'meta', reason: 'reconnect_required' }],
      message: expect.stringContaining('needs to be reconnected'),
    });

    await setConnection('META', 'CONNECTED');
    await scheduler().runPendingReports();

    expect(sent).toHaveLength(1);
    expect((await scheduledRuns()).map((run) => run.accountScopeKeys)).toEqual([ids.map((id) => (id === 'g1' ? 'google:g1' : 'meta:m1'))]);
  });

  it('keeps the scope through a disconnect and never reads the other account', async () => {
    await saveScope(['m1']);
    await disconnectPlatform(scope, 'meta');
    expect((await prisma.reportConfig.findUniqueOrThrow({ where: { workspaceId: scope.workspaceId } })).includedAccountIds).toEqual([uid('m1')]);

    const { scheduler, sent } = createReporting();
    await scheduler().runPendingReports();
    const preview = await api('post', '/reports/preview', range).expect(400);

    expect(JSON.stringify(preview.body)).toContain('is disconnected');
    expect(sent).toEqual([]);
    expect(mockAds.reads).toEqual([]);
    expect(await prisma.reportRun.count()).toBe(0);
  });

  it('keeps an unavailable platform choice instead of using another platform', async () => {
    await saveScope([], ['META']);
    await prisma.platformConnection.update({
      where: { workspaceId_platform: { workspaceId: scope.workspaceId, platform: 'META' } }, data: { status: 'DISCONNECTED' },
    });
    const { scheduler, sent } = createReporting();
    await scheduler().runPendingReports();
    expect(sent).toEqual([]);
    expect(mockAds.reads).toEqual([]);
  });

  it('changes only one platform when its accounts are selected', async () => {
    await saveScope(['g1', 'm1']);
    await setConnection('META', 'RECONNECT_REQUIRED');
    await selectAccounts(scope, 'google', [uid('g1')]);
    expect(new Set((await prisma.reportConfig.findUniqueOrThrow({ where: { workspaceId: scope.workspaceId } })).includedAccountIds as string[]))
      .toEqual(new Set([uid('g1'), uid('m1')]));
  });

  it('saves other settings with an unavailable account in scope but does not add one', async () => {
    await saveScope(['g1', 'm1']);
    await setConnection('META', 'RECONNECT_REQUIRED');
    await prisma.adAccount.update({ where: { id: uid('m1') }, data: { status: 'DISABLED' } });
    const { scopeStatus: _scopeStatus, id: _id, ...config } = (await api('get', '/reports/config').expect(200)).body;

    await api('put', '/reports/config', { ...config, deliveryTime: '09:00' }).expect(200);
    await api('put', '/reports/config', { ...config, includedAccountIds: [uid('g1')] }).expect(200);
    await api('put', '/reports/config', { ...config, includedAccountIds: [uid('g1'), uid('m1')] }).expect(400);
  });

  it('sends a labelled partial report when the scope is every account', async () => {
    await setConnection('META', 'RECONNECT_REQUIRED');
    const { scheduler, sent } = createReporting();
    await scheduler().runPendingReports();

    expect(sent).toHaveLength(1);
    const [run] = await scheduledRuns();
    expect(run).toMatchObject({ dataCompleteness: 'PARTIAL', accountScopeKeys: ['google:g1'] });
    expect(JSON.stringify(run!.summary)).toContain('Account m1 (Meta Ads) needs to be reconnected');
  });
});

describe('scheduled report commits across PostgreSQL workers', () => {
  const snapshot = { ...range, purpose: 'daily_snapshot' as const, disableComparison: true };
  const key = schedulerLockKeys.reports;
  const reportLease = { name: `ad-pulse:${key}` };
  const runs = () => prisma.reportRun.findMany({ where: scope, orderBy: { id: 'asc' } });
  let peer: PrismaClient;

  beforeAll(() => { peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) }); });
  afterAll(() => peer.$disconnect());

  beforeEach(async () => {
    await connect('GOOGLE', ['g1', 'g2']);
    mockAds.days = [{ accountId: 'g1', campaignId: 'c1', spend: 40 }, { accountId: 'g2', campaignId: 'c2', spend: 60 }];
  });

  function pauseWork() {
    const reached = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    return {
      reached: reached.promise,
      resume: () => resumed.resolve(),
      pause: async () => { reached.resolve(); await resumed.promise; },
    };
  }

  type Pause = ReturnType<typeof pauseWork>;

  function pausePaymentRead(gate: Pause, fail = false) {
    const read = paymentReportingService.getPaymentsReport.bind(paymentReportingService);
    jest.spyOn(paymentReportingService, 'getPaymentsReport').mockImplementationOnce(async (...args) => {
      const result = await read(...args);
      await gate.pause();
      if (fail) throw new Error('Payment read failed after the provider responded');
      return result;
    });
  }

  async function whilePaused(gate: Pause, work: (signal: AbortSignal) => Promise<unknown>,
    concurrentWrite: () => Promise<unknown>, expected: typeof SchedulerLockLostError | { code: string }) {
    let staleSignal: AbortSignal | undefined;
    const stale = runWithSchedulerLock(key, (signal) => {
      staleSignal = signal;
      return work(signal);
    }).catch((error: unknown) => error);

    try {
      await Promise.race([gate.reached, stale.then((result) => {
        throw new Error('Scheduled report exited before the concurrency barrier', { cause: result });
      })]);
      await concurrentWrite();
      gate.resume();
      const outcome = await stale;
      if (typeof expected === 'function') expect(outcome).toBeInstanceOf(expected);
      else expect(outcome).toMatchObject(expected);
      // The database fence must reject the write before the heartbeat notices anything.
      expect(staleSignal?.aborted).toBe(false);
    } finally {
      gate.resume();
      await stale;
    }
  }

  async function takeover(work: () => Promise<unknown>) {
    const first = await peer.adPulseSchedulerLock.findUniqueOrThrow({ where: reportLease });
    await peer.adPulseSchedulerLock.update({ where: reportLease, data: { expiresAt: new Date(0) } });
    const result = await runWithSchedulerLock(key, async () => {
      expect((await peer.adPulseSchedulerLock.findUniqueOrThrow({ where: reportLease })).ownerId).not.toBe(first.ownerId);
      return work();
    }, peer);
    expect(result.executed).toBe(true);
  }

  it('settles an unpublished run after the worker process is killed', async () => {
    const workspaceId = 'interrupted-worker-workspace';
    await prisma.workspace.create({ data: {
      id: workspaceId, name: 'Interrupted worker', ownerUserId: scope.userId,
      complimentaryAccessUntil: new Date('2099-01-01'),
      reportConfigs: { create: { userId: scope.userId, isEnabled: false, deliveryChannels: ['EMAIL'] } },
    } });
    const worker = fork(join(__dirname, 'fixtures/interruptedReportWorker.ts'),
      [scope.userId, workspaceId, new Date().toISOString()], { execArgv: ['--import', 'tsx'] });
    const exited = once(worker, 'exit');
    let abandoned;
    try {
      await expect(Promise.race([
        once(worker, 'message'),
        exited.then(([code, signal]) => { throw new Error(`Worker exited early (${code ?? signal})`); }),
      ])).resolves.toEqual(['run-created']);
      abandoned = await prisma.reportRun.findFirstOrThrow({ where: { workspaceId } });
      expect(abandoned).toMatchObject({ status: 'RUNNING', message: null, completedAt: null });
      expect(await prisma.scheduledReportDelivery.count({ where: { workspaceId } })).toBe(0);
    } finally {
      worker.kill('SIGKILL');
      await exited;
    }

    await expect(exited).resolves.toEqual([null, 'SIGKILL']);
    const { reporting, scheduler, sent } = createReporting();
    const poll = () => scheduler().runPendingReports();
    await expect(runWithSchedulerLock(key, poll, peer)).resolves.toMatchObject({ executed: false });
    const { periodStart, periodEnd, summary } = abandoned!;
    const legacy = { userId: scope.userId, workspaceId, periodStart, periodEnd, summary: summary!, status: 'RUNNING' as const };
    const legacyScheduled = await prisma.reportRun.create({ data: { ...legacy, kind: 'SCHEDULED_DELIVERY' } });
    const unleasedSnapshot = await prisma.reportRun.create({ data: { ...legacy, kind: 'DAILY_SNAPSHOT' } });
    await takeover(poll);
    const recovered = await prisma.reportRun.findUniqueOrThrow({ where: { id: abandoned!.id } });
    expect(recovered).toEqual({ ...abandoned, status: 'INTERRUPTED', completedAt: expect.any(Date), updatedAt: expect.any(Date) });
    expect(await prisma.reportRun.findUnique({ where: { id: legacyScheduled.id } })).toMatchObject({ status: 'INTERRUPTED' });
    expect(await prisma.reportRun.findUnique({ where: { id: unleasedSnapshot.id } })).toEqual(unleasedSnapshot);
    const workerScope = { userId: scope.userId, workspaceId };
    await expect(reporting.listRuns(workerScope)).resolves.toEqual([]);
    await expect(reporting.getLatestRun(workerScope)).resolves.toBeNull();
    await expect(reporting.exportRunCsv(workerScope, recovered.id)).rejects.toThrow('Report run not found');
    await expect(reporting.resendLatestRun(workerScope)).rejects.toThrow('No report run is available to resend');
    expect(sent).toEqual([]);
    expect(await prisma.scheduledReportDelivery.count({ where: { workspaceId } })).toBe(0);
    await runWithSchedulerLock(key, poll, peer);
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id: recovered.id } })).toEqual(recovered);
  });

  it.each(['first snapshot', 'changed figures', 'unchanged figures', 'incomplete read', 'failed refresh'] as const)(
    'fences %s after takeover between reading data and writing',
    async (path) => {
      const { reporting } = createReporting();
      if (path !== 'first snapshot') await reporting.generateReport(scope, false, snapshot);
      if (path === 'incomplete read') mockAds.failing.add('g2');
      if (path === 'changed figures') mockAds.days[0]!.spend = 41;
      const gate = pauseWork();
      pausePaymentRead(gate, path === 'failed refresh');
      let newer: Awaited<ReturnType<typeof runs>> = [];

      await whilePaused(gate, (signal) => reporting.generateReport(scope, false, snapshot, signal), async () => {
        await takeover(async () => {
          mockAds.failing.clear();
          // Keep identical figures for the unchanged path, so an unfenced writer could update the same current run.
          if (path !== 'unchanged figures') mockAds.days[0]!.spend = 99;
          const generated = await reporting.generateReport(scope, false, snapshot);
          expect(generated.summary.spend).toBe(path === 'unchanged figures' ? 100 : 159);
          newer = await runs();
        });
      }, SchedulerLockLostError);

      expect(await runs()).toEqual(newer);
    },
  );

  it('computes an unsaved report with other settings and leaves the database as it was', async () => {
    const { reporting, sent } = createReporting();
    const range = { startDate: snapshot.startDate, endDate: snapshot.endDate };
    const saved = await reporting.generateReport(scope, false, range);
    const readAll = async () => ({
      runs: await runs(), config: await prisma.reportConfig.findUniqueOrThrow({ where: { workspaceId: scope.workspaceId } }), insights: await prisma.dailyInsightSnapshot.count(),
    });
    const before = await readAll();
    const unsaved = await reporting.generateReport(scope, false, { ...range, unsaved: { settings: { reportContentMode: 'custom', customReportTemplate: 'Spend {summary.spend}' } } });
    expect(unsaved.summary).toEqual(saved.summary);
    expect(unsaved.message).toMatch(/^Spend /);
    expect(saved.message).not.toMatch(/^Spend /);
    expect(await readAll()).toEqual(before);
    await expect(reporting.getRun(scope, unsaved.runId)).rejects.toThrow('Report run not found');
    await expect(reporting.generateReport(scope, true, { ...range, unsaved: {} })).rejects.toThrow('An unsaved report is neither delivered nor a snapshot');
    expect(sent).toEqual([]);
  });

  it('cannot publish a run created before the lease changed hands', async () => {
    const { reporting, scheduler } = createReporting();
    const gate = pauseWork();
    const build = reportDeliveryContent.buildInsightDeliveryContent;
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockImplementationOnce(async (...args) => {
      const content = await build(...args);
      await gate.pause();
      return content;
    });
    const readRun = (id: string) => prisma.reportRun.findUniqueOrThrow({
      where: { id }, include: { campaignRows: true, metricRows: true },
    });
    let abandoned: Awaited<ReturnType<typeof readRun>> | undefined;
    let newer: Awaited<ReturnType<typeof readRun>> | undefined;
    await whilePaused(gate, (signal) => reporting.generateReport(scope, false, snapshot, signal), async () => {
      const [stale] = await runs();
      expect(stale).toMatchObject({ status: 'RUNNING', message: null });
      abandoned = await readRun(stale!.id);
      await takeover(async () => {
        mockAds.days[0]!.spend = 99;
        const replacement = await reporting.generateReport(scope, false, snapshot);
        newer = await readRun(replacement.runId);
        expect(newer).toMatchObject({ status: 'SUCCESS' });
        await scheduler().runPendingReports();
      });
    }, SchedulerLockLostError);
    expect(await readRun(abandoned!.id)).toEqual({
      ...abandoned, status: 'INTERRUPTED', completedAt: expect.any(Date), updatedAt: expect.any(Date),
    });
    expect(await readRun(newer!.id)).toEqual(newer);
  });

  it.each(['same run revised', 'different run published'] as const)(
    'keeps the newer snapshot even with the original lease still held (%s)',
    async (change) => {
      const { reporting } = createReporting();
      const initial = await reporting.generateReport(scope, false, snapshot);
      const gate = pauseWork();
      pausePaymentRead(gate);
      let newer: Awaited<ReturnType<typeof runs>> = [];
      await whilePaused(gate, (signal) => reporting.generateReport(scope, false, snapshot, signal), async () => {
        if (change === 'same run revised') {
          await peer.reportRun.update({ where: { id: initial.runId }, data: { inputRevision: 'newer-input' } });
        } else {
          mockAds.days[0]!.spend = 99;
          const generated = await reporting.generateReport(scope, false, snapshot);
          expect(generated.runId).not.toBe(initial.runId);
        }
        newer = await runs();
      }, { code: 'REPORT_SNAPSHOT_CHANGED' });
      expect(await runs()).toEqual(newer);
    },
  );

  it('keeps the confirmed delivery ledger entry after takeover without publishing stale run state', async () => {
    const configWhere = { workspaceId: scope.workspaceId };
    await prisma.reportConfig.update({ where: configWhere, data: { isEnabled: true, deliveryTime: '00:00' } });
    const gate = pauseWork();
    const send = jest.fn(async () => { await gate.pause(); return true; });
    const reporting = new ReportingService(undefined, { sendAdPulseReportEmail: send } as never);
    const scheduledAt = new Date();
    await whilePaused(gate, (signal) => reporting.generateReport(scope, true, { scheduledAt }, signal), async () => {
      await takeover(async () => {
        expect((await prisma.scheduledReportDelivery.findFirst())?.status).toBe('SENDING');
        expect((await runs()).find((run) => run.kind === 'SCHEDULED_DELIVERY')?.status).toBe('RUNNING');
      });
    }, SchedulerLockLostError);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await prisma.scheduledReportDelivery.findFirst()).toMatchObject({ status: 'DELIVERED', attempts: 1 });
    const abandoned = (await runs()).find((run) => run.kind === 'SCHEDULED_DELIVERY')!;
    expect(abandoned).toMatchObject({ status: 'RUNNING', completedAt: null });
    expect((await prisma.reportConfig.findUniqueOrThrow({ where: configWhere })).lastDeliveredAt).toBeNull();

    const scheduler = new AdPulseSchedulerService(reporting);
    await expect(runWithSchedulerLock(key, (signal) => scheduler.runPendingReports(signal), peer))
      .resolves.toMatchObject({ executed: true, result: [scope.workspaceId] });
    expect(send).toHaveBeenCalledTimes(1);
    const scheduled = (await runs()).filter((run) => run.kind === 'SCHEDULED_DELIVERY');
    expect(scheduled).toHaveLength(2);
    expect(scheduled.find(({ id }) => id === abandoned.id)).toEqual({
      ...abandoned, status: 'INTERRUPTED', completedAt: expect.any(Date), updatedAt: expect.any(Date),
    });
    expect(scheduled.find(({ id }) => id !== abandoned.id)).toMatchObject({ status: 'SUCCESS' });
    expect((await prisma.reportConfig.findUniqueOrThrow({ where: configWhere })).lastDeliveredAt).toEqual(expect.any(Date));
    expect(await prisma.scheduledReportDelivery.findMany()).toMatchObject([{ status: 'DELIVERED', attempts: 1 }]);
  });
});
