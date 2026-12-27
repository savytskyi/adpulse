import express from 'express';
import request from 'supertest';
import prisma from '../../lib/database';
import { errorHandler } from '../../middleware/errorHandler';
import type { FxRateLookup } from '../../modules/adPulse/money/fxRateService';
import adPulseRoutes from '../../modules/adPulse/routes';
import { tokenEncryptionService } from '../../lib/tokenEncryption';
import { CANONICAL_ATTRIBUTION_MODEL_VERSION } from '../../modules/adPulse/attribution/attributionModels';
import { issueAccessToken } from './sessionFixture';

type PublishedRates = Record<string, Record<string, number>>;
type CampaignDay = { accountId: string; campaignId: string; date: string; spend: number; providerValue: number; conversions?: number | null; clicks?: number; impressions?: number };

// Only the two external sources are replaced: the FX publisher and the ad platforms.
const mockFx = { published: {} as PublishedRates, calls: 0 };
jest.mock('../../modules/adPulse/money/frankfurterFxRateProvider', () => ({
  FrankfurterFxRateProvider: class {
    readonly providerId = 'fixture-fx';

    async getHistoricalRates(input: { baseCurrency: string; quoteCurrency: string; startDate: string; endDate: string }) {
      mockFx.calls += 1;
      return Object.entries(mockFx.published[`${input.baseCurrency}:${input.quoteCurrency}`] || {})
        .filter(([date]) => date >= input.startDate && date <= input.endDate)
        .map(([date, rate]) => ({ date, rate }));
    }
  },
}));

const mockAds = { days: [] as CampaignDay[] };
jest.mock('../../modules/adPulse/providers', () => ({
  ...jest.requireActual('../../modules/adPulse/providers'),
  getAdsProvider: (platform: string) => ({
    fetchCampaignInsightsTimeline: async (_context: unknown, account: { accountId: string; accountName: string }, range: { start: string; end: string }) => {
      const days = mockAds.days.filter((day) => day.accountId === account.accountId && day.date >= range.start && day.date <= range.end);
      return [...new Set(days.map((day) => day.date))].sort().map((date) => ({
        date,
        rows: days.filter((day) => day.date === date).map((day) => ({
          platform, accountId: account.accountId, accountName: account.accountName,
          campaignId: day.campaignId, campaignName: `Campaign ${day.campaignId}`, status: 'ENABLED',
          spend: day.spend, impressions: day.impressions ?? 1000, clicks: day.clicks ?? 10, ctr: 1, cpc: day.spend / 10, cpm: day.spend,
          conversions: day.conversions === undefined ? 1 : day.conversions, cpa: day.spend, instagramFollows: null, costPerInstagramFollow: null,
          instagramProfileVisits: null, costPerInstagramProfileVisit: null,
          revenue: day.providerValue, roas: day.providerValue / day.spend, deltas: {},
        })),
      }));
    },
  }),
}));

const app = express();
app.use(express.json());
app.use('/api/ad-pulse', adPulseRoutes);
app.use(errorHandler);
// A wildcard listener can share its port with another local program on 127.0.0.1, which would then answer the request.
const server = app.listen(0, '127.0.0.1');
afterAll(() => server.close());

const scope = { userId: 'contract-owner', workspaceId: 'contract-workspace' };
const range = { startDate: '2026-03-27', endDate: '2026-03-31' };
let token = '';

function api(method: 'get' | 'post', path: string, input: Record<string, unknown> = {}) {
  const call = request(server)[method](`/api/ad-pulse${path}`)
    .set('Authorization', `Bearer ${token}`)
    .set('x-ad-pulse-workspace-id', scope.workspaceId);
  return method === 'get' ? call.query(input) : call.send(input);
}

async function createWorkspace(timezone: string) {
  const user = await prisma.user.create({ data: { id: scope.userId, name: 'Owner', preferredCurrency: 'EUR' } });
  await prisma.workspace.create({ data: {
    id: scope.workspaceId, name: 'Contract', ownerUserId: user.id, complimentaryAccessUntil: new Date('2099-01-01'),
    members: { create: { userId: user.id, role: 'OWNER' } },
    reportConfigs: { create: {
      userId: user.id, timezone, reportContentMode: 'custom',
      customReportTemplate: [
        'attributed {summary.revenueRaw} roas {summary.roasRaw} unassigned {summary.unassignedRevenueRaw}',
        'cash {cash.netRaw} ratio {cash.toSpendRaw}',
        '{for r in revenue:}', '{r.name} net {r.netRaw}', '{endfor}',
      ].join('\n'),
    } },
  } });
  token = await issueAccessToken(user);
}

async function connectAds(platform: 'GOOGLE' | 'META', accounts: Array<{ id: string; currency: string; timezone: string }>) {
  await prisma.platformConnection.create({ data: {
    ...scope, platform, status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('fixture-token'),
    adAccounts: { create: accounts.map((account) => ({
      ...scope, externalAccountId: account.id, name: `Account ${account.id}`, currency: account.currency, timezone: account.timezone, isSelected: true,
    })) },
  } });
}

/** Until then, a sale could belong to any account of the platform. See historicalCorrectness.test.ts. */
async function finishFirstSync() {
  for (const { id, userId, workspaceId } of await prisma.adAccount.findMany()) {
    await prisma.adPulseDailySyncState.create({ data: { userId, workspaceId, source: 'google', sourceType: 'ADS', accountId: id, lastSyncedDate: new Date() } });
  }
}

async function pay(input: {
  id: string; provider: 'STRIPE' | 'SHOPIFY' | 'PADDLE'; amount: number; currency: string; at: string;
  source?: string; campaignId?: string; touchId?: string;
}) {
  const provider = input.provider.toLowerCase();
  const integration = await prisma.paymentIntegration.upsert({
    where: { workspaceId_provider: { workspaceId: scope.workspaceId, provider: input.provider } },
    create: { ...scope, provider: input.provider, status: 'CONNECTED' },
    update: {},
  });
  const occurredAt = new Date(input.at);
  const payment = await prisma.paymentRecord.create({ data: {
    ...scope, paymentIntegrationId: integration.id, provider, paymentKind: 'one_time', externalPaymentId: input.id,
    amount: input.amount, currency: input.currency, occurredAt,
  } });
  const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId: scope.workspaceId } });
  const purchase = await prisma.adPulsePurchase.create({ data: {
    profileId: profile.id, tenantId: scope.userId, workspaceId: scope.workspaceId, provider: input.provider,
    purchaseKind: 'one_time', externalId: input.id, amount: input.amount, currency: input.currency, occurredAt,
  } });
  const event = await prisma.adPulseEvent.create({ data: {
    profileId: profile.id, tenantId: scope.userId, workspaceId: scope.workspaceId, type: 'purchase', domain: 'commerce',
    sourceApp: 'fixture', occurredAt, purchaseId: purchase.id,
  } });
  await prisma.attributedConversion.createMany({ data: ['last_click', 'last_touch'].map((attributionModel) => ({
    projectId: scope.userId, workspaceId: scope.workspaceId, userId: profile.id, conversionEventId: event.id,
    revenueAmount: input.amount, currency: input.currency, attributionModel, attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION,
    source: input.source || 'direct', campaignId: input.campaignId, touchpointId: input.touchId,
    conversionTime: occurredAt, attributionWindowDays: 30,
  })) });
  return payment;
}

async function refund(input: { id: string; payment: { id: string; paymentIntegrationId: string; provider: string; externalPaymentId: string }; amount: number; at: string; state: string }) {
  await prisma.paymentRefund.create({ data: {
    ...scope, paymentIntegrationId: input.payment.paymentIntegrationId, paymentRecordId: input.payment.id, provider: input.payment.provider,
    externalPaymentId: input.payment.externalPaymentId, externalRefundId: input.id, amount: input.amount, currency: 'EUR',
    occurredAt: new Date(input.at), state: input.state,
  } });
}

/**
 * Rome moves its clocks on 29 March, so 22:30 UTC that day is already 30 March for the workspace.
 * Attributed: 60 + 90 on campaigns, 20 direct, 40 on a deleted campaign. The 50 BRL sale has no rate.
 * Cash: gross 210, settled refunds 25, net 185. Ad spend: 10 + 20 USD at 0.9 + 5 = 33.
 */
async function createLedger() {
  await createWorkspace('Europe/Rome');
  await connectAds('GOOGLE', [
    { id: 'g-eur', currency: 'EUR', timezone: 'Europe/Rome' },
    { id: 'g-usd', currency: 'USD', timezone: 'Europe/Rome' },
  ]);
  await connectAds('META', [{ id: 'm-eur', currency: 'EUR', timezone: 'Europe/Rome' }]);
  mockAds.days = [
    { accountId: 'g-eur', campaignId: 'c1', date: '2026-03-27', spend: 10, providerValue: 999 },
    { accountId: 'g-usd', campaignId: 'c2', date: '2026-03-28', spend: 20, providerValue: 50 },
    { accountId: 'm-eur', campaignId: 'c3', date: '2026-03-29', spend: 5, providerValue: 7 },
  ];
  mockFx.published = { 'USD:EUR': {
    '2026-03-20': 0.88, '2026-03-26': 0.91, '2026-03-27': 0.9, '2026-03-30': 0.92, '2026-03-31': 0.93, '2026-04-01': 0.94,
  } };
  const delayed = await pay({ id: 'delayed', provider: 'STRIPE', amount: 60, currency: 'EUR', at: '2026-03-29T22:30:00Z', source: 'google', campaignId: 'c1' });
  await pay({ id: 'weekend-usd', provider: 'SHOPIFY', amount: 100, currency: 'USD', at: '2026-03-28T22:59:00Z', source: 'google', campaignId: 'c2' });
  await pay({ id: 'direct', provider: 'PADDLE', amount: 20, currency: 'EUR', at: '2026-03-31T10:00:00Z' });
  await pay({ id: 'deleted-campaign', provider: 'STRIPE', amount: 40, currency: 'EUR', at: '2026-03-31T11:00:00Z', source: 'meta', campaignId: 'gone' });
  await pay({ id: 'no-rate', provider: 'STRIPE', amount: 50, currency: 'BRL', at: '2026-03-27T12:00:00Z', source: 'google', campaignId: 'c1' });
  await refund({ id: 'settled', payment: delayed, amount: 25, at: '2026-03-31T12:00:00Z', state: 'SETTLED' });
  await refund({ id: 'pending', payment: delayed, amount: 5, at: '2026-03-31T12:00:00Z', state: 'PENDING' });
}

const cents = (value: number | null | undefined) => Math.round((value ?? 0) * 100);
const sum = (values: Array<number | null | undefined>) => values.reduce<number>((total, value) => total + cents(value), 0) / 100;
const codes = (body: { warnings?: Array<{ code: string }> }) => (body.warnings || []).map(({ code }) => code);

describe('financial reporting contract through the AdPulse routes', () => {
  beforeEach(() => {
    mockAds.days = [];
    mockFx.published = {};
    mockFx.calls = 0;
  });

  it('reconciles campaign rows, daily points, totals, cash, saved report, CSV and message', async () => {
    await createLedger();

    const trend = (await api('post', '/reports/trend', range).expect(200)).body;
    const byDay = Object.fromEntries(trend.points.map((point: any) => [
      point.date, [point.summary.spend, point.summary.revenue, point.unassignedRevenue],
    ]));
    expect(byDay).toEqual({
      '2026-03-27': [10, null, 0],
      '2026-03-28': [18, 90, 0],
      '2026-03-29': [5, 0, 0],
      '2026-03-30': [0, 60, 0],
      '2026-03-31': [0, 0, 60],
    });
    const attribution = {
      status: 'available', dateBasis: 'conversion_day', attributionModel: 'last_click', attributionModelVersion: 'v2',
      assigned: 150, assignedIncomplete: true, unassigned: 60, total: 210,
      unassignedByReason: { noCampaign: 20, campaignNotInReport: 40, ambiguousCampaign: 0, notAttributed: 0 },
    };
    expect(trend.attribution).toEqual(attribution);
    expect(trend.summary).toMatchObject({ spend: 33, revenue: null, roas: null, partialMetrics: expect.arrayContaining(['revenue']), providerConversionValue: 1051 });
    expect(codes(trend)).toContain('missing_fx_rate');

    const summary = (await api('post', '/reports/summary', range).expect(200)).body;
    expect(summary.summary).toMatchObject({ spend: 33, revenue: null, roas: null, partialMetrics: expect.arrayContaining(['revenue']), providerConversionValue: 1051 });
    expect(summary.attribution).toEqual(attribution);

    const distribution = (await api('post', '/reports/distribution', range).expect(200)).body;
    expect(sum(distribution.revenueByCampaign.map((row: any) => row.value))).toBe(90);

    const cash = (await api('get', '/reporting/payments', range).expect(200)).body;
    expect(cash.summary).toMatchObject({ grossReceived: 210, refunds: 25, netReceived: 185, paymentCount: 4, refundCount: 1 });
    expect(cash.points.map((point: any) => point.netReceived)).toEqual([90, 60, 35]);
    expect(cash.dayAvailability.map((point: any) => point.availability.data)).toEqual(['unavailable', 'partial', 'unavailable', 'partial', 'partial']);
    expect(cash.providerBreakdown.map((row: any) => [row.label, row.netReceived])).toEqual([['Shopify', 90], ['Stripe', 75], ['Paddle', 20]]);
    expect(cash.provenance.completeness).toBe('partial');

    const funnel = (await api('get', '/dashboard/core-funnel', { ...range, comparisonMode: 'none' }).expect(200)).body;
    expect(funnel.timeseries.map((point: any) => point.payments)).toEqual([null, 90, null, 60, 35]);
    expect(funnel.stages.find((stage: any) => stage.key === 'payments').value).toBe(185);
    expect(funnel.ratios.cashToSpend).toBeNull();
    expect(funnel.ratios.roas).toBeUndefined();
    expect(codes(funnel)).toContain('missing_fx_rate');

    const saved = (await api('post', '/reports/preview', range).expect(200)).body;
    expect(saved.summary).toMatchObject({ revenue: null, roas: null });
    const stored = (await api('get', `/reports/${saved.runId}`).expect(200)).body;
    expect(stored.attribution).toEqual(attribution);
    expect(stored.summary).toMatchObject({ revenue: null, roas: null, providerConversionValue: 1051 });
    expect(sum(stored.rows.map((row: any) => row.revenue))).toBe(90);
    expect(stored.message).toContain('attributed n/a roas n/a unassigned 60');
    expect(stored.message).toContain('cash 185 ratio n/a');
    expect(stored.message).toContain('Stripe net 75');

    const csv = (await api('get', `/reports/${saved.runId}/export.csv`).expect(200)).text;
    const [header, ...lines] = csv.split('\n').map((line) => line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((cell) => cell.replace(/,$/, '')));
    const column = (name: string) => lines.map((line) => line[header!.indexOf(name)]);
    expect(sum(column('revenue').map(Number))).toBe(210);
    const subtotalIndex = column('rowType').indexOf('partial_assigned_revenue');
    expect(subtotalIndex).toBeGreaterThanOrEqual(0);
    expect(Number(column('revenue')[subtotalIndex])).toBe(60);
    expect(column('roas')[subtotalIndex]).toBe('');
    expect(column('rowType').filter((type) => type === 'unassigned_revenue')).toHaveLength(1);
    expect(sum(column('providerConversionValue').map(Number))).toBe(1051);
  });

  it.each([
    ['one affected account', { accountId: 'g-eur' }, 60, null, null],
    ['plural accounts', { accountIds: ['g-eur', 'g-usd'] }, 150, null, null],
    ['every platform', { platforms: ['google', 'meta'] }, 150, null, null],
    ['every platform and account', { platforms: ['google', 'meta'], accountIds: ['g-eur', 'g-usd', 'm-eur'] }, 150, null, null],
    ['an unaffected account with sales', { accountIds: ['g-usd'] }, 90, 90, 5],
    ['an account without sales', { accountIds: ['m-eur'] }, 0, 0, 0],
  ])('never puts workspace cash into ROAS for %s', async (_label, filters, assigned, revenue, roas) => {
    await createLedger();
    await finishFirstSync();
    const trend = (await api('post', '/reports/trend', { ...range, ...filters }).expect(200)).body;
    const summary = (await api('post', '/reports/summary', { ...range, ...filters }).expect(200)).body;

    expect(trend.summary).toMatchObject({ revenue, roas });
    expect(summary.summary).toMatchObject({ revenue, roas });
    expect(sum(trend.points.map((point: any) => point.summary.revenue))).toBe(assigned);
    expect(sum(trend.points.flatMap((point: any) => point.rows.map((row: any) => row.revenue)))).toBe(assigned);
    expect(trend.attribution).toMatchObject({ assigned, unassigned: null, total: null });
    expect(trend.attribution.assignedIncomplete).toBe(revenue === null ? true : undefined);

    // Cash covers every campaign, so it has no ratio to part of the spend.
    const funnel = (await api('get', '/dashboard/core-funnel', { ...range, ...filters }).expect(200)).body;
    expect(funnel.stages.find((stage: any) => stage.key === 'payments').value).toBe(185);
    expect(funnel.ratios.cashToSpend).toBeNull();
  });

  it('keeps fractional and sub-cent inputs through live, grouped, saved, and exported reports', async () => {
    await createWorkspace('UTC');
    await connectAds('GOOGLE', [{ id: 'g-eur', currency: 'EUR', timezone: 'UTC' }]);
    await connectAds('META', [{ id: 'm-usd', currency: 'USD', timezone: 'UTC' }]);
    mockFx.published = { 'USD:EUR': { '2026-03-26': 0.8, '2026-03-27': 0.8, '2026-03-28': 0.8 } };
    mockAds.days = [
      { accountId: 'g-eur', campaignId: 'measured', date: '2026-03-27', spend: 0.006, providerValue: 0, conversions: 0.125, clicks: 4 },
      { accountId: 'g-eur', campaignId: 'measured', date: '2026-03-28', spend: -0.002, providerValue: 0, conversions: 0, clicks: 1 },
      { accountId: 'm-usd', campaignId: 'unknown', date: '2026-03-27', spend: 0.012, providerValue: 0, conversions: null, clicks: 0, impressions: 0 },
    ];
    const input = { startDate: '2026-03-27', endDate: '2026-03-28' };
    const full = (await api('post', '/reports/summary', input).expect(200)).body.summary;
    expect(full.spend).toBeCloseTo(0.0136, 12);
    expect(full).toMatchObject({ conversions: null, cpa: null, conversionRate: null, partialMetrics: ['conversions'] });
    const filtered = (await api('post', '/reports/summary', { ...input, accountIds: ['g-eur'] }).expect(200)).body.summary;
    expect(filtered).toMatchObject({ conversions: 0.125, conversionRate: 2.5 });
    expect(filtered.cpa).toBeCloseTo(0.032, 12);
    const trend = (await api('post', '/reports/trend', input).expect(200)).body;
    expect(trend.points[0].summary.spend).toBeCloseTo(0.0156, 12);
    expect(trend.points[1].summary.cpa).toBeNull();
    expect(trend.points[1].summary.conversionRate).toBe(0);
    const unavailable = trend.points[0].rows.find(({ campaignId }: { campaignId: string }) => campaignId === 'unknown');
    expect(unavailable).toMatchObject({ ctr: null, cpc: null, cpm: null, cpa: null });

    const distribution = (await api('post', '/reports/distribution', input).expect(200)).body;
    expect(distribution.spendByCampaign.map(({ campaignId }: { campaignId: string }) => campaignId)).toEqual(['unknown', 'measured']);
    expect(distribution.spendByCampaign[0].value).toBeCloseTo(0.0096, 12);
    expect(distribution.spendByCampaign[1].value).toBeCloseTo(0.004, 12);
    expect(distribution.conversionsByCampaign).toEqual([expect.objectContaining({ campaignId: 'measured', value: 0.125 })]);

    const preview = (await api('post', '/reports/preview', input).expect(200)).body;
    const stored = (await api('get', `/reports/${preview.runId}`).expect(200)).body;
    expect(stored.summary).toMatchObject({ partialMetrics: ['conversions'], conversions: null, cpa: null });
    expect(stored.rows.find(({ campaignId }: { campaignId: string }) => campaignId === 'measured').cpa).toBeCloseTo(0.032, 12);
    const csv = (await api('get', `/reports/${preview.runId}/export.csv`).expect(200)).text.split('\n');
    const header = csv[0].split(',');
    const fields = csv.find((line) => line.includes('Campaign unknown'))!.split(',');
    expect(fields[header.indexOf('cpc')]).toBe('');
    expect(Number(fields[header.indexOf('spend')])).toBeCloseTo(0.0096, 12);
  });

  it('reports attributed revenue as unavailable without a payment source', async () => {
    await createWorkspace('UTC');
    await connectAds('GOOGLE', [{ id: 'g-eur', currency: 'EUR', timezone: 'UTC' }]);
    mockAds.days = [{ accountId: 'g-eur', campaignId: 'c1', date: '2026-03-27', spend: 10, providerValue: 999 }];

    const { body } = await api('post', '/reports/trend', range).expect(200);

    expect(body.summary).toMatchObject({ spend: 10, revenue: null, roas: null, providerConversionValue: 999 });
    expect(body.attribution).toMatchObject({ status: 'unavailable', assigned: null, unassigned: null, total: null });
  });

  it.each([
    ['2026-12-05', '2026-12-20', 'previousPeriod', { start: '2026-11-19', end: '2026-12-04' }],
    ['2026-12-06', '2026-12-20', 'previousPeriod', { start: '2026-11-21', end: '2026-12-05' }],
    ['2026-11-20', '2026-12-20', 'previousPeriod', { start: '2026-10-20', end: '2026-11-19' }],
    ['2026-11-20', '2026-12-20', 'previousDay', { start: '2026-10-20', end: '2026-11-19' }],
    ['2026-12-20', '2026-12-20', 'previousDay', { start: '2026-12-19', end: '2026-12-19' }],
    ['2026-11-21', '2026-12-20', 'none', null],
    ['2026-11-20', '2026-12-20', 'none', null],
  ])('serves the core funnel for %s to %s with %s comparison', async (startDate, endDate, comparisonMode, comparisonRange) => {
    await createWorkspace('Europe/Rome');
    await connectAds('GOOGLE', [{ id: 'g-eur', currency: 'EUR', timezone: 'Europe/Rome' }]);
    mockAds.days = ['2026-10-20', '2026-11-19', '2026-12-04', '2026-12-05', '2026-12-19', '2026-12-20']
      .map((date) => ({ accountId: 'g-eur', campaignId: 'c1', date, spend: 10, providerValue: 0 }));

    const { body } = await api('get', '/dashboard/core-funnel', { startDate, endDate, comparisonMode }).expect(200);

    expect(body.comparisonRange).toEqual(comparisonRange);
    const spendIn = (window: { start: string; end: string }) => 10 * mockAds.days.filter(({ date }) => date >= window.start && date <= window.end).length;
    const spend = body.stages.find((stage: any) => stage.key === 'spend');
    expect(spend.value).toBe(spendIn({ start: startDate, end: endDate }));
    expect(spend.previousValue).toBe(comparisonRange ? spendIn(comparisonRange) : null);
    expect(body.comparisonTimeseries.length === 0).toBe(comparisonRange === null);
  });

  it('still rejects ranges longer than 31 days', async () => {
    await createWorkspace('UTC');
    await api('get', '/dashboard/core-funnel', { startDate: '2026-11-19', endDate: '2026-12-20' }).expect(400);
  });

  it('returns the same report from a cold and a partly filled FX cache', async () => {
    await createWorkspace('UTC');
    mockFx.published = { 'USD:EUR': { '2026-04-06': 0.9, '2026-04-07': 0.93, '2026-04-08': 0.94 } };
    await pay({ id: 'tuesday', provider: 'STRIPE', amount: 100, currency: 'USD', at: '2026-04-07T12:00:00Z' });
    const tuesday = { startDate: '2026-04-07', endDate: '2026-04-07' };
    const monday: FxRateLookup = { date: '2026-04-06', baseCurrency: 'USD', quoteCurrency: 'EUR' };

    const cold = (await api('get', '/reporting/payments', tuesday).expect(200)).body.summary.netReceived;
    await prisma.fxRate.deleteMany();
    await prisma.fxRate.create({ data: {
      provider: 'fixture-fx', rateDate: new Date(monday.date), baseCurrency: monday.baseCurrency, quoteCurrency: monday.quoteCurrency, rate: 0.9,
    } });
    const warm = (await api('get', '/reporting/payments', tuesday).expect(200)).body.summary.netReceived;

    expect([cold, warm]).toEqual([93, 93]);
    const calls = mockFx.calls;
    await api('get', '/reporting/payments', tuesday).expect(200);
    expect(mockFx.calls).toBe(calls);
  });

  it('distinguishes provisional and missing cash rates, then uses their publications in the first read', async () => {
    await createWorkspace('UTC');
    mockFx.published = { 'USD:EUR': { '2026-04-06': 0.9 } };
    const period = { startDate: '2026-04-07', endDate: '2026-04-07' };
    const payment = await pay({ id: 'usd', provider: 'STRIPE', amount: 100.01, currency: 'USD', at: '2026-04-07T12:00:00Z' });
    await pay({ id: 'brl', provider: 'STRIPE', amount: 50, currency: 'BRL', at: '2026-04-07T13:00:00Z' });
    await refund({ id: 'settled', payment, amount: 120, at: '2026-04-07T14:00:00Z', state: 'SETTLED' });
    const integration = await prisma.paymentIntegration.findUniqueOrThrow({ where: { id: payment.paymentIntegrationId } });
    await prisma.paymentCoverageWindow.create({ data: {
      paymentIntegrationId: integration.id, generation: integration.generation,
      coveredFrom: new Date('2026-04-06'), coveredUntil: new Date('2026-04-08'),
    } });

    // 100.01 × .9 − 120 = −29.991, with the BRL movement excluded.
    const { body: provisional } = await api('get', '/reporting/payments', period).expect(200);
    expect(provisional).toMatchObject({
      summary: { exact: { grossReceived: '90.009', refunds: '120', netReceived: '-29.991' } },
      availability: { state: 'partial', excludedMovements: 1 },
    });
    expect(provisional.insights.map(({ type }: { type: string }) => type)).toEqual(expect.arrayContaining(['fx_rate_missing', 'fx_rate_provisional']));
    expect(await prisma.fxRate.count({ where: { provider: 'fixture-fx', rateDate: new Date(period.startDate) } })).toBe(0);
    const provisionalCsv = await api('get', '/reporting/payments/export.csv', { ...period, readRevision: provisional.provenance.readRevision }).expect(200);
    expect(provisionalCsv.text).toContain(',EUR,90.009,120,-29.991,1,1,');

    mockFx.published['USD:EUR']![period.startDate] = 0.8;
    mockFx.published['BRL:EUR'] = { [period.startDate]: 0.2 };
    // 100.01 × .8 + 50 × .2 − 120 = −29.992.
    const publishedCsv = await api('get', '/reporting/payments/export.csv', period).expect(200);
    expect(publishedCsv.text).toContain(',EUR,90.008,120,-29.992,2,1,');
    const { body: published } = await api('get', '/reporting/payments', period).expect(200);
    expect(published).toMatchObject({
      summary: { exact: { grossReceived: '90.008', refunds: '120', netReceived: '-29.992' } },
      availability: { state: 'complete', excludedMovements: 0 },
    });
    expect(published.insights.filter(({ type }: { type: string }) => type.startsWith('fx_rate_'))).toEqual([]);
    expect(publishedCsv.text).toContain(published.provenance.readRevision);
    expect(published.provenance.readRevision).not.toBe(provisional.provenance.readRevision);
  });

  it('converts Smart Link sales into the workspace currency before adding them', async () => {
    await createWorkspace('UTC');
    mockFx.published = {
      'USD:EUR': { '2026-04-07': 0.9, '2026-04-08': 0.9 },
      'JPY:EUR': { '2026-04-07': 0.006, '2026-04-08': 0.006 },
    };
    const page = await prisma.smartLinkPage.create({ data: { ...scope, name: 'Launch', slug: 'launch' } });
    const variant = await prisma.smartLinkPageVariant.create({ data: { ...scope, pageId: page.id, name: 'Main', contentJson: [] } });
    const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId: scope.workspaceId } });
    for (const [id, currency] of [['usd', 'USD'], ['jpy', 'JPY'], ['brl', 'BRL']] as const) {
      const touch = await prisma.adPulseAttributionTouch.create({ data: {
        profileId: profile.id, tenantId: scope.userId, workspaceId: scope.workspaceId, sourceApp: 'smart_link', sourceType: 'visit',
        fingerprint: id, occurredAt: new Date('2026-04-06T12:00:00Z'),
      } });
      await prisma.smartLinkPageVisit.create({ data: {
        ...scope, pageId: page.id, variantId: variant.id, visitorId: id, url: 'https://example.test/launch', attributionTouchId: touch.id,
      } });
      await pay({ id, provider: 'STRIPE', amount: 100, currency, at: '2026-04-07T12:00:00Z', touchId: touch.id });
    }

    const { body } = await api('get', `/smart-pages/${page.id}/analytics`).expect(200);

    expect(body).toMatchObject({ currency: 'EUR', excludedPayments: 1, summary: { payments: 3, revenue: 90.6 } });
    expect(body.attributionModels).toEqual([{ model: 'last_click', payments: 3, revenue: 90.6 }, { model: 'last_touch', payments: 3, revenue: 90.6 }]);
    expect(codes(body)).toEqual(['missing_fx_rate']);
  });
});
