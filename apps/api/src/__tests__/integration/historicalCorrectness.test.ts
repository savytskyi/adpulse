import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import prisma from '../../lib/database';
import { errorHandler } from '../../middleware/errorHandler';
import { EmailService } from '../../services/emailService';
import { adPulseEventStoreService } from '../../modules/adPulse/events/eventStoreService';
import { findSnapshotDatesToRefresh, readLedgerRevisions, readSnapshotInputRevisions } from '../../modules/adPulse/reportData/snapshotRefresh';
import { ReportingService } from '../../modules/adPulse/reporting/reportingService';
import adPulseRoutes from '../../modules/adPulse/routes';
import { AdPulseSchedulerService } from '../../modules/adPulse/scheduling/schedulerService';
import { tokenEncryptionService } from '../../lib/tokenEncryption';
import { recomputeAttribution } from '../../modules/adPulse/attribution/attributionRecomputation';
import { issueAccessToken } from './sessionFixture';

type AdDay = { platform: 'google' | 'meta'; accountId: string; campaignId: string; date: string; spend: number; conversions: number };

// Only the ad platforms and the exchange rate source are replaced.
const mockAds = { days: [] as AdDay[], failing: new Set<string>(), reads: 0 };
jest.mock('../../modules/adPulse/providers', () => ({
  ...jest.requireActual('../../modules/adPulse/providers'),
  getAdsProvider: (platform: string) => {
    const read = (account: { accountId: string }, range: { start: string; end: string }) => {
      mockAds.reads += 1;
      if (mockAds.failing.has(account.accountId)) throw Object.assign(new Error('503'), { response: { status: 503, data: {} } });
      return mockAds.days.filter((day) => day.platform === platform && day.accountId === account.accountId && day.date >= range.start && day.date <= range.end);
    };
    const toRow = (account: { accountId: string; accountName: string }, day: AdDay) => ({
      platform, accountId: account.accountId, accountName: account.accountName, campaignId: day.campaignId, campaignName: `Campaign ${day.campaignId}`,
      status: 'ACTIVE', spend: day.spend, impressions: 1000, clicks: 10, ctr: 1, cpc: day.spend / 10, cpm: day.spend,
      conversions: day.conversions, cpa: null, instagramFollows: null, costPerInstagramFollow: null,
      instagramProfileVisits: null, costPerInstagramProfileVisit: null, revenue: 999, roas: 9, deltas: {},
    });
    return {
      fetchCampaignInsightsTimeline: async (_context: unknown, account: any, range: any) => {
        const days = read(account, range);
        return [...new Set(days.map(({ date }) => date))].sort()
          .map((date) => ({ date, rows: days.filter((day) => day.date === date).map((day) => toRow(account, day)) }));
      },
      fetchCampaignInsights: async (_context: unknown, account: any, range: any) => read(account, range).map((day) => toRow(account, day)),
      fetchPerformanceRows: async () => [],
      fetchConversionBreakdown: async () => ({ availability: 'available', notes: [], rows: [] }),
    };
  },
}));

const mockFx = { published: {} as Record<string, Record<string, number>>, down: false };
jest.mock('../../modules/adPulse/money/frankfurterFxRateProvider', () => ({
  FrankfurterFxRateProvider: class {
    readonly providerId = 'test-fx';
    async getHistoricalRates({ baseCurrency, quoteCurrency, startDate, endDate }: any) {
      if (mockFx.down) throw new Error('The rate source is down');
      return Object.entries(mockFx.published[`${baseCurrency}:${quoteCurrency}`] || {})
        .filter(([date]) => date >= startDate && date <= endDate).map(([date, rate]) => ({ date, rate }));
    }
  },
}));

const app = express();
app.use(express.json());
app.use('/api/ad-pulse', adPulseRoutes);
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
afterAll(() => server.close());

const day = '2026-11-10';
const oneDay = { startDate: day, endDate: day };
const owner = { userId: 'history-owner', workspaceId: 'history-ws' };
const stranger = { userId: 'other-owner', workspaceId: 'other-ws' };
type Scope = typeof owner;

const setNow = (iso: string) => jest.useFakeTimers({
  now: new Date(iso),
  doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
});

async function api(method: 'get' | 'post', path: string, input: object = {}, scope: Scope = owner, workspaceId = scope.workspaceId) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: scope.userId } });
  const call = request(server)[method](`/api/ad-pulse${path}`)
    .set('Authorization', `Bearer ${await issueAccessToken(user)}`).set('x-ad-pulse-workspace-id', workspaceId);
  return method === 'get' ? call.query(input) : call.send(input);
}

async function createWorkspace(scope: Scope = owner) {
  await prisma.user.create({ data: { id: scope.userId, name: 'Owner', email: `${scope.userId}@example.com`, preferredCurrency: 'EUR' } });
  await prisma.workspace.create({ data: {
    id: scope.workspaceId, name: 'History', ownerUserId: scope.userId, complimentaryAccessUntil: new Date('2099-01-01'),
    members: { create: { userId: scope.userId, role: 'OWNER' } },
    reportConfigs: { create: {
      userId: scope.userId, timezone: 'UTC', deliveryTime: '00:00', comparisonMode: 'NONE', deliveryChannels: ['EMAIL'], includedPlatforms: [], includedAccountIds: [],
    } },
  } });
}

const connect = (platform: 'GOOGLE' | 'META', accountIds: string[], currency = 'EUR', scope: Scope = owner) => prisma.platformConnection.create({ data: {
  ...scope, platform, status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('token'), tokenExpiresAt: new Date('2099-01-01'),
  adAccounts: { create: accountIds.map((id) => ({ ...scope, externalAccountId: id, name: `Account ${id}`, currency, timezone: 'UTC', isSelected: true })) },
} });

async function pay(id: string, amount: number, at: string, { currency = 'EUR', provider = 'STRIPE' as 'STRIPE' | 'SHOPIFY', scope = owner, ...extra }: any = {}) {
  const integration = await prisma.paymentIntegration.upsert({
    where: { workspaceId_provider: { workspaceId: scope.workspaceId, provider } }, create: { ...scope, provider, status: 'CONNECTED' }, update: {},
  });
  return prisma.paymentRecord.create({ data: {
    ...scope, paymentIntegrationId: integration.id, provider: provider.toLowerCase(), paymentKind: 'one_time', externalPaymentId: id, amount, currency, occurredAt: new Date(at), ...extra,
  } });
}

const refund = (payment: Awaited<ReturnType<typeof pay>>, amount: number, at: string) => prisma.paymentRefund.create({ data: {
  ...owner, paymentIntegrationId: payment.paymentIntegrationId, paymentRecordId: payment.id, provider: payment.provider, externalPaymentId: payment.externalPaymentId,
  externalRefundId: `refund-${payment.externalPaymentId}`, amount, currency: payment.currency, occurredAt: new Date(at), state: 'SETTLED',
} });

const identify = (person: string) => ({ tenantId: owner.userId, workspaceId: owner.workspaceId, analyticsAnonymousId: person });
const click = (person: string, campaignId: string, at: Date) => adPulseEventStoreService.recordAttributionTouch({
  ...identify(person), sourceApp: 'web', sourceType: 'landing', source: 'google', medium: 'cpc', externalCampaignId: campaignId, gclid: `gclid-${person}`, occurredAt: at,
});

async function buy(person: string, amount: number, at: string, extra: object = {}) {
  const payment = await pay(person, amount, at, extra);
  await adPulseEventStoreService.recordPurchase({
    ...identify(person), provider: 'stripe', purchaseKind: 'one_time', externalId: person, amount, currency: payment.currency, occurredAt: new Date(at), sourceApp: 'stripe',
  });
  return payment;
}

/** A Google click on `campaignId`, then a purchase by the same person. */
async function sell(person: string, campaignId: string, amount: number, at: string, extra: object = {}) {
  await click(person, campaignId, new Date(+new Date(at) - 3_600_000));
  return buy(person, amount, at, extra);
}

const attribute = () => recomputeAttribution({ workspaceId: owner.workspaceId, fromDate: new Date('2026-09-01'), toDate: new Date('2026-12-31') });
const google = (accountId: string, campaignId: string, date: string, spend: number, conversions = 1): AdDay => ({ platform: 'google', accountId, campaignId, date, spend, conversions });
const poll = () => new AdPulseSchedulerService(new ReportingService(undefined, {} as never), undefined, { syncWorkspaceDomainRating: jest.fn() } as never).runPendingReports();
/** One pass reads a few days only, so a gap takes several. */
async function pollUntilQuiet() {
  for (let pass = 0; pass < 20; pass += 1) {
    await poll();
    if ((await findSnapshotDatesToRefresh(owner)).length === 0) return;
  }
  throw new Error('The scheduler still finds days to refresh');
}
const loadSnapshots = () => prisma.reportRun.findMany({
  where: { ...owner, kind: 'DAILY_SNAPSHOT', periodStart: new Date(day) }, include: { campaignRows: true }, orderBy: { createdAt: 'asc' },
});
const figuresOf = (run: Awaited<ReturnType<typeof loadSnapshots>>[number]) => run.campaignRows.map(({ spend, conversions, revenue }) => [spend, conversions, revenue]);
const codes = (body: any) => (body.warnings || []).map(({ code }: any) => code);
const stage = (body: any, key: string) => body.stages.find((item: any) => item.key === key);
const insightSpend = (body: any) => Number(JSON.stringify(body).match(/"spend":\{"current":([\d.]+)/)?.[1]);

async function funnel(query: object) {
  const response = await api('get', '/dashboard/core-funnel', { comparisonMode: 'none', ...query });
  expect(response.status).toBe(200);
  // Every payment has one path, so the links always add up to the payments stage.
  const links = (response.body.flowLinks || []).filter((link: any) => link.targetStage === 'payments');
  expect(links.reduce((sum: number, link: any) => sum + link.value, 0)).toBeCloseTo(stage(response.body, 'payments')?.value ?? 0);
  return response.body;
}

beforeEach(() => {
  Object.assign(mockAds, { days: [], failing: new Set(), reads: 0 });
  Object.assign(mockFx, { published: {}, down: false });
  setNow('2026-11-11T10:00:00Z');
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('daily snapshots after the day was complete', () => {
  it('replaces the figures after a late sale and a provider restatement, and keeps the first run and sent reports', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    mockAds.days = [google('1', 'c', day, 80, 2)];
    await poll();
    const sendEmail = jest.spyOn(EmailService.prototype, 'sendAdPulseReportEmail').mockResolvedValue(true as never);
    const sent = await api('post', '/reports/send-now', oneDay);
    expect(sent.status).toBe(200);
    const delivered = await prisma.reportRun.findUniqueOrThrow({ where: { id: sent.body.runId }, include: { campaignRows: true } });

    await sell('late', 'c', 500, `${day}T23:55:00Z`);
    await attribute();
    Object.assign(mockAds.days[0]!, { spend: 100, conversions: 6 });
    setNow('2026-11-11T11:00:00Z');
    await poll();

    const runs = await loadSnapshots();
    expect(runs.map(figuresOf)).toEqual([[[80, 2, null]], [[100, 6, 500]]]);
    expect(runs.every(({ dataCompleteness }) => dataCompleteness === 'COMPLETE')).toBe(true);
    const live = (await api('post', '/reports/summary', oneDay)).body;
    expect(live.summary).toMatchObject({ spend: 100, conversions: 6, revenue: 500 });
    const insights = (await api('get', '/insights', oneDay)).body;
    expect(insightSpend(insights)).toBe(100);
    expect(insights.provenance).toMatchObject({ completeness: 'complete', finality: 'open' });

    const [header, row] = (await api('get', `/reports/${runs[1]!.id}/export.csv`)).text.split('\n');
    expect(header?.split(',')).toEqual(expect.arrayContaining(['finality', 'partialMetrics', 'cashAvailability', 'cashNet']));
    expect(row).toContain(',open,');
    expect(row).toContain('100');

    // The delivered report is a record of what was sent.
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id: delivered.id }, include: { campaignRows: true } })).toEqual(delivered);
    expect((await api('get', `/reports/${delivered.id}`)).body).toMatchObject({ kind: 'manual_delivery', summary: { spend: 80 }, provenance: { finality: 'open' } });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('does not rebuild a day whose inputs are unchanged, and settles it after the last reading', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    await prisma.paymentIntegration.create({ data: { ...owner, provider: 'STRIPE', status: 'CONNECTED' } });
    mockAds.days = [google('1', 'c', day, 80)];
    // The first passes also fill in the six days before.
    await pollUntilQuiet();
    const reads = mockAds.reads;

    setNow('2026-11-11T20:00:00Z');
    await poll();
    expect(mockAds.reads).toBe(reads);

    for (const date of ['2026-11-12', '2026-11-13', '2026-11-15', '2026-11-17', '2026-11-24', '2026-12-08']) {
      setNow(`${date}T10:00:00Z`);
      await pollUntilQuiet();
    }
    const [run, ...others] = await loadSnapshots();
    expect(others).toEqual([]);
    expect(run!.sourceCheckedAt).toEqual(new Date('2026-12-08T10:00:00Z'));
    expect((await api('get', `/reports/${run!.id}`)).body.provenance).toMatchObject({ completeness: 'complete', finality: 'settled' });
    expect((await api('get', '/insights', oneDay)).body.provenance).toMatchObject({ finality: 'settled' });

    setNow('2026-12-20T10:00:00Z');
    await pollUntilQuiet();
    expect((await loadSnapshots())[0]!.sourceCheckedAt).toEqual(new Date('2026-12-08T10:00:00Z'));
    // Even a settled day reopens when its own money changes.
    await pay('very-late', 25, `${day}T12:00:00Z`);
    expect(await findSnapshotDatesToRefresh(owner)).toContain(day);
  });

  it('notices a provider restatement without any change in the database', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    mockAds.days = [google('1', 'c', day, 80)];
    await poll();
    mockAds.days = [];
    setNow('2026-11-12T10:00:00Z');
    await poll();

    // Corrected to nothing: the old campaign must not come back from the replaced run.
    expect((await loadSnapshots()).map(figuresOf)).toEqual([[[80, 1, null]], []]);
    expect(JSON.stringify((await api('get', '/insights', oneDay)).body)).not.toContain('Campaign c');
  });

  it('keeps the complete figures when a refresh fails, and tries again later', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    mockAds.days = [google('1', 'c', day, 80)];
    await poll();
    await pay('late', 20, `${day}T12:00:00Z`);
    mockAds.failing.add('1');
    setNow('2026-11-11T11:00:00Z');
    await poll();

    const [run, ...others] = await loadSnapshots();
    expect(others).toEqual([]);
    expect(run).toMatchObject({ dataCompleteness: 'COMPLETE', refreshFailedAt: new Date('2026-11-11T11:00:00Z') });
    expect(insightSpend((await api('get', '/insights', oneDay)).body)).toBe(80);
    expect(await findSnapshotDatesToRefresh(owner)).not.toContain(day);
    setNow('2026-11-11T17:00:01Z');
    expect(await findSnapshotDatesToRefresh(owner)).toContain(day);
  });

  it('is not final with a provisional rate, and follows later corrections of the rate', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1'], 'USD');
    mockAds.days = [google('1', 'c', day, 100)];
    mockFx.published = { 'USD:EUR': { '2026-11-09': 0.9 } };
    await poll();
    expect(await loadSnapshots()).toMatchObject([{ dataCompleteness: 'COMPLETE', usesProvisionalRates: true }]);

    Object.assign(mockFx.published['USD:EUR']!, { [day]: 0.95, '2026-11-11': 0.95 });
    setNow('2026-11-11T18:00:00Z');
    await poll();
    await prisma.fxRate.updateMany({ where: { rateDate: new Date(day) }, data: { rate: 0.8 } });
    mockFx.published['USD:EUR']![day] = 0.8;
    setNow('2026-11-11T19:00:00Z');
    await poll();

    const runs = await loadSnapshots();
    expect(runs.map((run) => run.campaignRows[0]!.spend)).toEqual([90, 95, 80]);
    expect(runs.map(({ usesProvisionalRates }) => usesProvisionalRates)).toEqual([true, false, false]);
  });

  it('notices a refund and a recomputed attribution, but nothing from another workspace', async () => {
    await createWorkspace();
    await createWorkspace(stranger);
    await connect('GOOGLE', ['1']);
    mockAds.days = [google('1', 'c', day, 80)];
    const sale = await buy('buyer', 50, `${day}T10:00:00Z`);
    await attribute();
    await pollUntilQuiet();

    await pay('foreign', 999, `${day}T10:00:00Z`, { scope: stranger });
    expect(await findSnapshotDatesToRefresh(owner)).toEqual([]);
    // The click arrives after the sale was already attributed as direct.
    await click('buyer', 'c', new Date(`${day}T09:00:00Z`));
    await attribute();
    expect(await findSnapshotDatesToRefresh(owner)).toEqual([day]);
    // Snapshots are listed by creation time, so two of them must not share one.
    setNow('2026-11-11T11:00:00Z');
    await poll();
    expect((await loadSnapshots()).map((run) => run.campaignRows[0]!.revenue)).toEqual([0, 50]);
    await refund(sale, 10, `${day}T11:00:00Z`);
    expect(await findSnapshotDatesToRefresh(owner)).toEqual([day]);

    const [run] = await loadSnapshots();
    for (const path of [`/reports/${run!.id}`, `/reports/${run!.id}/export.csv`]) {
      expect((await api('get', path, {}, stranger)).status).toBe(400);
      expect((await api('get', path, {}, stranger, owner.workspaceId)).status).toBeGreaterThanOrEqual(400);
    }
  });

  it('keeps an old day of an account that is no longer connected', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1', '2']);
    mockAds.days = [google('1', 'c', day, 80), google('2', 'd', day, 20)];
    await poll();
    await prisma.adAccount.updateMany({ where: { externalAccountId: '2' }, data: { isSelected: false } });
    await pay('late', 20, `${day}T12:00:00Z`);

    expect(await findSnapshotDatesToRefresh(owner)).not.toContain(day);
    expect(await loadSnapshots()).toHaveLength(1);
  });
});

describe('core funnel', () => {
  it('shows each payment on one path, and takes a refund from the path of its sale', async () => {
    await createWorkspace();
    await sell('buyer', 'c', 100, `${day}T10:00:00Z`, { sourceType: 'telegram' });
    await pay('direct', 40, `${day}T11:00:00Z`);
    const old = await sell('old', 'c', 70, '2026-10-01T10:00:00Z');
    await attribute();
    const linksOf = (body: any) => body.flowLinks.map((link: any) => [link.source, link.target, link.value]);

    const before = await funnel(oneDay);
    expect(stage(before, 'payments').value).toBe(140);
    expect(linksOf(before)).toEqual([['google', 'stripe', 100], ['not_attributed', 'stripe:not_attributed', 40]]);
    await refund(old, 30, `${day}T12:00:00Z`);
    const after = await funnel(oneDay);
    expect(stage(after, 'payments').value).toBe(110);
    expect(linksOf(after)).toEqual([['google', 'stripe', 70], ['not_attributed', 'stripe:not_attributed', 40]]);
  });

  it('compares equal periods in the funnel and in reports', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    for (let time = Date.parse('2026-10-22'); time <= Date.parse(day); time += 86_400_000) {
      const date = new Date(time).toISOString().slice(0, 10);
      mockAds.days.push(google('1', 'c', date, 10));
      await pay(`payment-${date}`, 20, `${date}T10:00:00Z`);
    }
    const integration = await prisma.paymentIntegration.findFirstOrThrow({ where: owner });
    await prisma.paymentCoverageWindow.create({ data: {
      paymentIntegrationId: integration.id, generation: integration.generation,
      coveredFrom: new Date('2026-10-22'), coveredUntil: new Date('2026-11-11'),
    } });
    const range = { startDate: '2026-11-01', endDate: day };

    const body = await funnel({ ...range, comparisonMode: 'previousDay' });
    expect(body.comparisonRange).toEqual({ start: '2026-10-22', end: '2026-10-31' });
    expect(stage(body, 'spend')).toMatchObject({ value: 100, previousValue: 100, changePercent: 0 });
    expect(stage(body, 'payments')).toMatchObject({ value: 200, previousValue: 200, changePercent: 0 });
    const summary = (await api('post', '/reports/summary', { ...range, includeComparison: true, comparisonMode: 'previousDay' })).body;
    expect(summary.comparison).toMatchObject({ startDate: '2026-10-22', endDate: '2026-10-31', deltas: { spend: 0 } });
    expect((await funnel({ ...oneDay, comparisonMode: 'previousDay' })).comparisonRange).toEqual({ start: '2026-11-09', end: '2026-11-09' });
  });

  it.each([['the rate was never published', false], ['the rate source is down', true]])('keeps every measure that needs no rate when %s', async (_name, down) => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    await connect('META', ['2'], 'BRL');
    mockAds.days = [google('1', 'c', day, 40, 2), { platform: 'meta', accountId: '2', campaignId: 'm', date: day, spend: 60, conversions: 5 }];
    await pay('euro', 100, `${day}T10:00:00Z`);
    mockFx.down = down;

    const body = await funnel(oneDay);
    expect(stage(body, 'spend')).toMatchObject({ value: 40, status: 'partial' });
    expect(stage(body, 'payments')).toMatchObject({ value: 100, status: 'partial' });
    expect(stage(body, 'intentSignals')).toMatchObject({ status: 'complete' });
    expect(body.ratios.cashToSpend).toBeNull();
    expect(body.ratios.costPerIntentSignal).toBeNull();
    expect(codes(body)).toContain('missing_fx_rate');
    // No spend could be converted at all, which is not the same as no spend.
    expect(stage(await funnel({ ...oneDay, platform: 'meta' }), 'spend')).toMatchObject({ value: null, status: 'unavailable' });
  });

  it('converts several currencies with the rate of their own day', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1'], 'USD');
    mockAds.days = [google('1', 'c', '2026-11-09', 100), google('1', 'c', day, 100)];
    mockFx.published = { 'USD:EUR': { '2026-11-09': 0.9, [day]: 0.8, '2026-11-11': 0.8 }, 'GBP:EUR': { '2026-11-09': 1.1, [day]: 1.2, '2026-11-11': 1.2 } };
    await pay('pound', 50, `${day}T10:00:00Z`, { currency: 'GBP' });
    await pay('euro', 40, `${day}T10:00:00Z`);

    const body = await funnel({ startDate: '2026-11-09', endDate: day });
    expect(stage(body, 'spend').value).toBe(170);
    expect(stage(body, 'payments').value).toBe(100);
  });

  it('leaves out ratios whose two sides are filtered differently', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    await connect('META', ['2']);
    mockAds.days = [google('1', 'c', day, 40, 2), { platform: 'meta', accountId: '2', campaignId: 'm', date: day, spend: 60, conversions: 8 }];
    await pay('stripe', 100, `${day}T10:00:00Z`);
    await pay('shopify', 50, `${day}T10:00:00Z`, { provider: 'SHOPIFY' });

    const integrations = await prisma.paymentIntegration.findMany({ where: owner });
    await prisma.paymentCoverageWindow.createMany({ data: integrations.map((integration) => ({
      paymentIntegrationId: integration.id, generation: integration.generation,
      coveredFrom: new Date(day), coveredUntil: new Date('2026-11-11'),
    })) });
    expect((await funnel(oneDay)).ratios).toMatchObject({ cashToSpend: 1.5, netCashPerIntentSignal: 5 });
    for (const filter of [{ platform: 'google' }, { paymentProviders: 'shopify' }]) {
      const body = await funnel({ ...oneDay, ...filter });
      expect(body.ratios).toMatchObject({ cashToSpend: null, netCashPerIntentSignal: null });
      expect(body.ratios.costPerIntentSignal).toBeCloseTo(3.33);
      expect(body.paybackSignal.metrics.paybackRatio).toBeNull();
    }
  });
});

describe('shared funnel observations', () => {
  const anchor = '2026-11-03';
  function fixtureDate(offset: number) {
    return new Date(Date.parse(anchor) + offset * 86_400_000).toISOString().slice(0, 10);
  }

  beforeEach(async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    mockAds.days = Array.from({ length: 7 }, (_, index) => google('1', 'c', fixtureDate(index - 1), 313.7740116, index === 1 ? 2 : 0));
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('fixture.funnel_user', ${owner.userId}, true),
        set_config('fixture.funnel_workspace', ${owner.workspaceId}, true), set_config('fixture.funnel_date', ${anchor}, true)`;
      await tx.$executeRawUnsafe(readFileSync('../../scripts/fixtures/funnel-semantics.sql', 'utf8'));
    });
  });

  it.each([
    // Gross acquisitions, losses, net movement, ending audience, charge count, net cash.
    [0, 10, 9, 1, 101, 1, -80, 'exact'],
    [1, 4, 4, 0, 101, 1, 0, 'exact'],
    [2, 2, 5, -3, 98, 0, -7, 'exact'],
    [3, 0, 3, -3, 95, 1, 40, 'inferred'],
    [4, null, null, null, null, 0, 0, 'unavailable'],
    [5, null, null, null, null, null, null, 'unavailable'],
    [-1, 0, 0, 0, 100, 1, 120, 'exact'],
  ] as const)('reconciles API observations for fixture day %s', async (offset, gains, losses, net, ending, charges, cash, status) => {
    const date = fixtureDate(offset);
    const dates = { startDate: date, endDate: date, comparisonMode: 'none' };
    const [core, signalsResult, sales] = await Promise.all([
      funnel(dates),
      api('get', '/reporting/audience-growth-vs-spend', { dateFrom: date, dateTo: date, audienceScopeMode: 'all' }),
      api('get', '/reporting/payments', { startDate: date, endDate: date }),
    ]);
    expect(signalsResult.status).toBe(200);
    expect(sales.status).toBe(200);
    const signals = signalsResult.body;
    expect(core.currency).toBe('EUR');
    expect(signals.currency).toBe('EUR');
    expect(sales.body.currency).toBe('EUR');
    expect(core.audienceMovement).toMatchObject({
      newAudience: gains, audienceLoss: losses, netAudienceChange: net, endingAudience: ending, status,
    });
    expect(signals.series.find((series: { key: string }) => series.key === 'audience_total').data[0]).toMatchObject({
      newAudience: gains, audienceLoss: losses, audienceGrowth: net, audienceSize: ending, movementStatus: status,
    });
    expect(stage(core, 'payments').value).toBe(cash);
    expect(core.flowLinks.reduce((sum: number, link: { value: number }) => sum + link.value, 0)).toBe(cash ?? 0);
    expect(sales.body.summary?.paymentCount ?? null).toBe(charges);
    expect(sales.body.summary?.netReceived ?? null).toBe(cash);
    for (const signal of [core.paybackSignal, signals.paybackSignal]) {
      expect(signal.metrics).toMatchObject({
        newAudience: gains, audienceLoss: losses, netAudienceChange: net, paymentsCount: charges, netRevenue: cash,
      });
      if (gains && losses !== null) {
        expect(signal.metrics.costPerNewAudienceMember).toBeCloseTo(313.7740116 / gains, 8);
        expect(signal.metrics.audienceLeakageRate).toBeCloseTo(losses / gains, 9);
      } else {
        expect(signal.metrics.costPerNewAudienceMember).toBeNull();
      }
    }
    if (offset === 0) {
      expect(core.paybackSignal.metrics.audienceChurnRate).toBe(0.09);
      expect(stage(core, 'intentSignals')).toMatchObject({ label: 'Intent signals', value: 12 });
      expect(core.ratios.netCashPerIntentSignal).toBeCloseTo(-80 / 12, 9);
      expect(core.ratios.netCashPerNetAudienceGrowth).toBe(-80);
    }
    if (offset === 1) {
      expect(core.ratios.netAudienceGrowthPerIntentSignal).toBe(0);
      expect(core.ratios.netCashPerIntentSignal).toBe(0);
      expect(core.ratios.netCashPerNetAudienceGrowth).toBeNull();
    }
  });

  it('infers movement from consecutive sizes when directional counts are unavailable', async () => {
    const date = fixtureDate(3);
    await prisma.socialAudienceDailyMetric.updateMany({
      where: { ...owner, date: new Date(date) },
      data: { netNewAudience: null, rawPayload: { movementMetricStatus: 'unavailable', newAudience: 40, audienceLoss: 0 } },
    });

    const core = await funnel({ startDate: date, endDate: date });
    expect(core.audienceMovement).toMatchObject({
      status: 'inferred', openingAudience: 98, endingAudience: 95,
      newAudience: 0, audienceLoss: 3, netAudienceChange: -3,
    });
    const signals = await api('get', '/reporting/audience-growth-vs-spend', { dateFrom: date, dateTo: date, audienceScopeMode: 'all' });
    expect(signals.status).toBe(200);
    expect(signals.body.series.find((series: { key: string }) => series.key === 'audience_total').data[0]).toMatchObject({
      movementStatus: 'inferred', newAudience: 0, audienceLoss: 3, audienceGrowth: -3,
    });
  });

  it('keeps partially observed and filtered ratios unavailable', async () => {
    const partial = await funnel({ startDate: fixtureDate(3), endDate: fixtureDate(4), comparisonMode: 'none' });
    expect(partial.audienceMovement.status).toBe('partial');
    expect(stage(partial, 'audience')).toMatchObject({ status: 'partial', value: -3 });
    expect(partial.paybackSignal.metrics.costPerNewAudienceMember).toBeNull();
    expect(partial.ratios.netAudienceGrowthPerIntentSignal).toBeNull();

    const filtered = await funnel({ startDate: anchor, endDate: anchor, platform: 'google', comparisonMode: 'none' });
    expect(filtered.ratios).toMatchObject({
      costPerIntentSignal: 313.7740116 / 12, netCashPerIntentSignal: null, netAudienceGrowthPerIntentSignal: null, cashToSpend: null,
    });
    expect(filtered.paybackSignal.metrics).toMatchObject({ costPerNewAudienceMember: null, paymentsCount: 1, netRevenue: -80 });
  });
});

describe('attribution coverage', () => {
  it('assigns no sale to a campaign that two accounts share, with a filter either', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1', '2']);
    mockAds.days = [google('1', 'c', day, 10), google('2', 'c', day, 10)];
    await sell('buyer', 'c', 40, `${day}T10:00:00Z`);
    await attribute();

    const all = (await api('post', '/reports/summary', oneDay)).body;
    expect(all).toMatchObject({ summary: { revenue: 0 }, attribution: { assigned: 0, unassigned: 40, total: 40, unassignedByReason: { ambiguousCampaign: 40 } } });
    for (const accountId of ['1', '2']) {
      const body = (await api('post', '/reports/summary', { ...oneDay, accountId })).body;
      expect(body).toMatchObject({ summary: { revenue: 0 }, attribution: { unassigned: null, total: null } });
      expect(codes(body)).toContain('attribution_incomplete');
    }
  });

  it('does not name an owner while another account has never been read, and does once it was', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1', '2']);
    mockAds.days = [google('1', 'c', day, 10), google('2', 'd', day, 10)];
    await sell('buyer', 'c', 40, `${day}T10:00:00Z`);
    await attribute();

    const before = (await api('post', '/reports/summary', { ...oneDay, accountId: '1' })).body;
    expect(before.summary.revenue).toBe(0);
    expect(before.warnings).toContainEqual(expect.objectContaining({ code: 'attribution_incomplete', affectedAccounts: [expect.objectContaining({ accountId: '2' })] }));
    // A report that reads both accounts knows the owner at once.
    expect((await api('post', '/reports/summary', oneDay)).body.summary.revenue).toBe(40);
    await poll();
    const after = (await api('post', '/reports/summary', { ...oneDay, accountId: '1' })).body;
    expect(after.summary.revenue).toBe(40);
    expect(codes(after)).not.toContain('attribution_incomplete');
  });

  it('finishes simultaneous recomputations of one workspace with one result', async () => {
    await createWorkspace();
    for (let index = 0; index < 8; index += 1) await sell(`buyer-${index}`, 'c', 10, `${day}T10:0${index}:00Z`);

    const results = await Promise.all([attribute(), attribute(), attribute()]);
    expect(results.every(({ remaining }) => Object.values(remaining).every((count) => count === 0))).toBe(true);
    const stored = await prisma.attributedConversion.findMany({ where: { attributionModel: 'last_click' }, include: { credits: true } });
    expect(stored).toHaveLength(8);
    expect(stored.every(({ credits }) => credits.length === 1)).toBe(true);
  });
});

describe('saved currency and FX dependencies', () => {
  it('keeps the original units, figures and delivery after a preference change', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    mockAds.days = [google('1', 'c', day, 313.7740116)];
    await pay('euro-sale', 25.125, `${day}T08:00:00Z`);
    const send = jest.spyOn(EmailService.prototype, 'sendAdPulseReportEmail').mockResolvedValue(true as never);
    await prisma.reportConfig.update({ where: { workspaceId: owner.workspaceId }, data: { isEnabled: true, dailyBriefEnabled: true } });
    const scheduled = await new ReportingService().generateReport(owner, true, {
      ...oneDay, scheduledAt: new Date('2026-11-11T00:00:00Z'),
    });
    const first = await api('post', '/reports/preview', oneDay);
    expect(first.status).toBe(200);
    const id = first.body.runId;
    const before = await prisma.reportRun.findUniqueOrThrow({ where: { id } });
    const sentBefore = await prisma.reportRun.findUniqueOrThrow({ where: { id: scheduled.runId } });
    expect(sentBefore.kind).toBe('SCHEDULED_DELIVERY');
    expect(sentBefore.message).toMatch(/€25\.13/);
    expect(await prisma.scheduledReportDelivery.findFirstOrThrow({ where: { workspaceId: owner.workspaceId } })).toMatchObject({ status: 'DELIVERED' });
    expect(send).toHaveBeenCalledTimes(1);

    await prisma.user.update({ where: { id: owner.userId }, data: { preferredCurrency: 'USD' } });
    mockFx.published['EUR:USD'] = { [day]: 1.07 };
    const second = await api('post', '/reports/preview', oneDay);
    expect(second.status).toBe(200);
    const list = (await api('get', '/reports/runs')).body;
    expect(list).toEqual(expect.arrayContaining([
      expect.objectContaining({ id, currency: 'EUR', summary: expect.objectContaining({ spend: 313.7740116 }) }),
      expect.objectContaining({ id: second.body.runId, currency: 'USD', summary: expect.objectContaining({ spend: expect.closeTo(335.738192412, 8) }) }),
    ]));
    expect((await api('get', `/reports/${id}`)).body).toMatchObject({
      currency: 'EUR', provenance: { currency: 'EUR' }, summary: { spend: 313.7740116 },
      cash: { currency: 'EUR', summary: { exact: { netReceived: '25.125' } }, availability: { state: 'partial' } },
    });
    const csv = (await api('get', `/reports/${id}/export.csv`)).text;
    expect(csv).toContain('313.7740116');
    expect(csv).toContain(',EUR,');
    expect(csv).toMatch(/,partial,25\.125,0,25\.125,1,0/);
    const [columns, ...lines] = csv.split('\n').map((line: string) => line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!
      .map((cell) => cell.replace(/,$/, '')));
    const cash = lines.find((line: string[]) => line[columns!.indexOf('rowType')] === 'cash');
    expect(cash?.[columns!.indexOf('completeness')]).toBe('partial');
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id } })).toEqual(before);
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id: scheduled.runId } })).toEqual(sentBefore);
  });

  it('leaves legacy runs without a saved unit unavailable', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    mockAds.days = [google('1', 'c', day, 42.5)];
    const { body } = await api('post', '/reports/preview', oneDay);
    const original = await prisma.reportRun.findUniqueOrThrow({ where: { id: body.runId } });
    const { currency: _currency, provenance: _provenance, cash: _cash, ...legacySummary } = original.summary as Record<string, never>;
    await prisma.reportRun.update({ where: { id: original.id }, data: { summary: legacySummary } });
    await prisma.user.update({ where: { id: owner.userId }, data: { preferredCurrency: 'USD' } });
    const history = (await api('get', '/reports/runs')).body;
    expect(history[0]).toMatchObject({ id: original.id, currency: null, summary: { spend: 42.5 } });
    expect((await api('get', `/reports/${original.id}`)).body.currency).toBeNull();
    const [header, campaign] = (await api('get', `/reports/${original.id}/export.csv`)).text.split('\n');
    expect(campaign?.split(',')[header!.split(',').indexOf('spend')]).toBe('');
    expect(campaign?.split(',')[header!.split(',').indexOf('currency')]).toBe('');
  });

  it.each([
    { zone: 'America/New_York', label: '2026-11-18', utc: '2026-11-19', hour: '00:30', refundOnly: false },
    { zone: 'Asia/Tokyo', label: '2026-11-20', utc: '2026-11-19', hour: '23:30', refundOnly: false },
    { zone: 'Asia/Tokyo', label: '2026-11-20', utc: '2026-11-19', hour: '23:30', refundOnly: true },
  ])('restates $zone cash after day 28 (refund only: $refundOnly)', async ({ zone, label, utc, hour, refundOnly }) => {
    await createWorkspace();
    await prisma.reportConfig.update({ where: { workspaceId: owner.workspaceId }, data: { timezone: zone } });
    await connect('GOOGLE', ['1'], 'JPY');
    mockAds.days = [google('1', 'c', label, 900)];
    const at = `${utc}T${hour}:00Z`;
    const base = refundOnly ? 'JPY' : 'USD';
    if (refundOnly) {
      const earlier = await pay('earlier', 100, '2026-11-02T10:00:00Z');
      await prisma.paymentRefund.create({ data: {
        ...owner, paymentIntegrationId: earlier.paymentIntegrationId, provider: 'stripe', externalRefundId: 'refund-jpy',
        amount: 10_000, currency: 'JPY', state: 'SETTLED', occurredAt: new Date(at),
      } });
    } else await sell('utc-sale', 'c', 100, at, { currency: 'USD' });
    await attribute();
    mockFx.published['JPY:EUR'] = { [label]: 0.006, [utc]: 0.009 };
    mockFx.published['USD:EUR'] = { [label]: 0.9, [utc]: 0.9 };
    setNow('2026-12-26T12:00:00Z');
    const reporting = new ReportingService();
    const range = { startDate: label, endDate: label };
    const first = await reporting.generateReport(owner, false, { ...range, purpose: 'daily_snapshot', disableComparison: true });
    const saved = await prisma.reportRun.findUniqueOrThrow({ where: { id: first.runId } });
    const revision = async () => (await readSnapshotInputRevisions(owner, await readLedgerRevisions(owner, [label], zone),
      new Map([[label, saved.snapshotAdFxKeys]]))).get(label);
    expect(saved.snapshotAdFxKeys).toEqual([`${label}:JPY`]);
    expect(await revision()).toBe(saved.inputRevision);
    await pollUntilQuiet();
    expect(await findSnapshotDatesToRefresh(owner)).not.toContain(label);
    expect(first.cash?.summary?.netReceived).toBe(refundOnly ? -90 : 90);
    expect(first.summary.spend).toBe(5.4);

    await prisma.fxRate.updateMany({
      where: { provider: 'test-fx', rateDate: new Date(utc), baseCurrency: base, quoteCurrency: 'EUR' },
      data: { rate: refundOnly ? 0.008 : 0.8 },
    });
    expect(await revision()).not.toBe(saved.inputRevision);
    expect(await findSnapshotDatesToRefresh(owner)).toContain(label);
    setNow('2026-12-26T13:00:00Z');
    await poll();
    const corrected = await prisma.reportRun.findFirstOrThrow({
      where: { ...owner, kind: 'DAILY_SNAPSHOT', periodStart: new Date(label) },
      orderBy: { createdAt: 'desc' },
    });
    expect(corrected.id).not.toBe(first.runId);
    expect((await api('get', `/reports/${corrected.id}`)).body).toMatchObject({
      summary: { spend: 5.4 },
      cash: { summary: { netReceived: refundOnly ? -80 : 80 } },
    });
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id: saved.id } })).toMatchObject({
      summary: saved.summary, message: saved.message, inputRevision: saved.inputRevision,
    });
    expect(await findSnapshotDatesToRefresh(owner)).not.toContain(label);
  });

  it('keeps a nanos purchase exact through persisted allocation, live attribution and saved cash', async () => {
    await createWorkspace();
    await connect('GOOGLE', ['1']);
    mockAds.days = [google('1', 'first', day, 4), google('1', 'second', day, 5)];
    const at = `${day}T12:00:00Z`;
    const amount = 1.234567891;
    const payment = await pay('nanos', amount, at, { currency: 'USD' });
    await click('nanos', 'first', new Date(`${day}T08:00:00Z`));
    await click('nanos', 'second', new Date(`${day}T10:00:00Z`));
    mockFx.published['USD:EUR'] = { [day]: 0.8 };
    const prior = (await api('post', '/reports/summary', { ...oneDay, attributionModel: 'linear' })).body;
    expect(prior.attribution.total).toBeCloseTo(0.9876543128, 12);
    await adPulseEventStoreService.recordPurchase({
      ...identify('nanos'), provider: 'stripe', purchaseKind: 'one_time', externalId: 'nanos',
      amount, currency: 'USD', occurredAt: new Date(at), sourceApp: 'stripe',
    });
    await recomputeAttribution({ workspaceId: owner.workspaceId, fromDate: new Date(day), toDate: new Date('2026-11-12'), attributionModels: ['linear'] });
    const projected = await prisma.attributedConversion.findFirstOrThrow({
      where: { workspaceId: owner.workspaceId, attributionModel: 'linear' },
      include: { credits: { orderBy: { position: 'asc' } }, conversionEvent: { include: { purchase: true } } },
    });
    expect(payment.amount.toFixed()).toBe('1.234567891');
    expect(projected.conversionEvent.purchase?.amount.toFixed()).toBe('1.234567891');
    expect(projected.revenueAmount.toFixed()).toBe('1.234567891');
    expect(projected.credits.map((credit) => credit.revenueAmount.toFixed())).toEqual(['0.617283946', '0.617283945']);
    // Re-create the legacy six-place header and its credit rows, then replay the migration's backfill.
    await prisma.attributedConversion.update({ where: { id: projected.id }, data: { revenueAmount: '1.234568' } });
    await prisma.attributedConversionCredit.updateMany({ where: { attributedConversionId: projected.id }, data: { revenueAmount: '0.617284' } });
    const sql = readFileSync('prisma/migrations/20261230090000_financial_coverage_and_precision/migration.sql', 'utf8');
    const backfill = sql.slice(sql.indexOf('WITH sources AS'), sql.lastIndexOf('COMMIT;'));
    expect(await prisma.$executeRawUnsafe(backfill)).toBeGreaterThan(0);
    expect(await prisma.$executeRawUnsafe(backfill)).toBe(0);
    const repaired = await prisma.attributedConversion.findUniqueOrThrow({
      where: { id: projected.id }, include: { credits: { orderBy: { position: 'asc' } } },
    });
    expect(repaired.revenueAmount.toFixed()).toBe('1.234567891');
    expect(repaired.credits.map((credit) => credit.revenueAmount.toFixed())).toEqual(['0.617283946', '0.617283945']);

    const live = (await api('post', '/reports/summary', { ...oneDay, attributionModel: 'linear' })).body;
    expect(live.attribution.assigned).toBeCloseTo(0.9876543128, 12);
    const saved = (await api('post', '/reports/preview', { ...oneDay, attributionModel: 'linear' })).body;
    expect(saved.rows.map(({ revenue }: { revenue: number }) => revenue)).toEqual([0.4938271564, 0.4938271564]);
    expect(saved.cash.summary.exact.netReceived).toBe('0.9876543128');
    expect((await api('get', `/reports/${saved.runId}/export.csv`)).text).toContain(',partial,0.9876543128,0,0.9876543128,1,0');
  });
});
