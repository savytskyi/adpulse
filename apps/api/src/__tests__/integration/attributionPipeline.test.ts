import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import prisma from '../../lib/database';
import { errorHandler } from '../../middleware/errorHandler';
import { adPulseEventStoreService } from '../../modules/adPulse/events/eventStoreService';
import adPulseRoutes from '../../modules/adPulse/routes';
import { tokenEncryptionService } from '../../lib/tokenEncryption';
import { readRecomputationStatus, recomputeAttribution } from '../../modules/adPulse/attribution/attributionRecomputation';
import { issueAccessToken } from './sessionFixture';

type CampaignDay = { platform: string; accountId: string; campaignId: string; status: string; conversions: number | null };

// Only the ad platforms are replaced. Events, attribution, storage, API and CSV are real.
const mockAds = { campaigns: [] as CampaignDay[] };
jest.mock('../../modules/adPulse/providers', () => ({
  ...jest.requireActual('../../modules/adPulse/providers'),
  getAdsProvider: (platform: string) => ({
    fetchCampaignInsightsTimeline: async (_context: unknown, account: { accountId: string; accountName: string }) => [{
      date: '2026-03-20',
      rows: mockAds.campaigns.filter((row) => row.platform === platform && row.accountId === account.accountId).map((row) => ({
        platform, accountId: row.accountId, accountName: account.accountName, campaignId: row.campaignId, campaignName: row.campaignId,
        status: row.status, spend: 10, impressions: 1000, clicks: 10, ctr: 1, cpc: 1, cpm: 10,
        conversions: row.conversions, cpa: row.conversions ? 10 / row.conversions : null,
        instagramFollows: null, costPerInstagramFollow: null, instagramProfileVisits: null, costPerInstagramProfileVisit: null,
        revenue: 999, roas: 99.9, deltas: {},
      })),
    }],
    fetchPerformanceRows: async () => [],
  }),
}));

const app = express();
app.use(express.json());
app.use('/api/ad-pulse', adPulseRoutes);
app.use(errorHandler);
// A wildcard listener can share its port with another local program on 127.0.0.1, which would then answer the request.
const server = app.listen(0, '127.0.0.1');
afterAll(() => server.close());

const scope = { userId: 'pipeline-owner', workspaceId: 'pipeline-workspace' };
const tenant = { tenantId: scope.userId, workspaceId: scope.workspaceId };
const range = { startDate: '2026-03-20', endDate: '2026-03-20' };
const period = { workspaceId: scope.workspaceId, fromDate: new Date('2026-03-01'), toDate: new Date('2026-04-01') };
let token = '';

function api(method: 'get' | 'post', path: string, input: Record<string, unknown> = {}) {
  const call = request(server)[method](`/api/ad-pulse${path}`).set('Authorization', `Bearer ${token}`).set('x-ad-pulse-workspace-id', scope.workspaceId);
  return method === 'get' ? call.query(input) : call.send(input);
}

async function connectAds(platform: 'GOOGLE' | 'META', accountIds: string[]) {
  await prisma.platformConnection.create({ data: {
    ...scope, platform, status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('fixture-token'),
    adAccounts: { create: accountIds.map((id) => ({ ...scope, externalAccountId: id, name: `${platform} ${id}`, currency: 'EUR', timezone: 'UTC', isSelected: true })) },
  } });
}

const adClick = (person: string, at: string, platform: 'google' | 'facebook', campaignId: string, metadata?: Record<string, unknown>) =>
  adPulseEventStoreService.recordAttributionTouch({
    ...tenant, analyticsAnonymousId: person, sourceApp: 'web', sourceType: 'landing', source: platform, medium: 'cpc',
    externalCampaignId: campaignId, ...(platform === 'google' ? { gclid: `click-${person}-${at}` } : { fbclid: `click-${person}-${at}` }),
    occurredAt: new Date(at), metadata,
  });
const telegramJoin = (person: string, at: string) => adPulseEventStoreService.recordCommunityEvent({
  ...tenant, analyticsAnonymousId: person, eventType: 'telegram_join', sourceApp: 'telegram', sourcePlatform: 'telegram', dedupeKey: `join-${person}`,
  occurredAt: new Date(at), attributionTouch: { sourceType: 'telegram_join', sourcePlatform: 'telegram', source: 'telegram' },
});

async function buy(person: string, amount: number, provider: 'stripe' | 'shopify' = 'stripe', externalId = `order-${person}`) {
  const occurredAt = new Date('2026-03-20T12:00:00Z');
  const dbProvider = provider === 'stripe' ? 'STRIPE' : 'SHOPIFY';
  const integration = await prisma.paymentIntegration.upsert({
    where: { workspaceId_provider: { workspaceId: scope.workspaceId, provider: dbProvider } },
    create: { ...scope, provider: dbProvider, status: 'CONNECTED' }, update: {},
  });
  await prisma.paymentRecord.create({ data: {
    ...scope, paymentIntegrationId: integration.id, provider, paymentKind: 'one_time', externalPaymentId: externalId, amount, currency: 'EUR', occurredAt,
  } });
  await adPulseEventStoreService.recordPurchase({
    ...tenant, analyticsAnonymousId: person, provider, purchaseKind: 'one_time', externalId, amount, currency: 'EUR', occurredAt, sourceApp: provider,
  });
}

/** Account 111 exists on Google and on Meta, and campaign "shared" in three accounts. All sales are on 20 March, 305 EUR in total. */
async function createJourneys() {
  const user = await prisma.user.create({ data: { id: scope.userId, name: 'Owner', preferredCurrency: 'EUR' } });
  await prisma.workspace.create({ data: {
    id: scope.workspaceId, name: 'Pipeline', ownerUserId: user.id, complimentaryAccessUntil: new Date('2099-01-01'),
    members: { create: { userId: user.id, role: 'OWNER' } }, reportConfigs: { create: { userId: user.id, timezone: 'UTC' } },
  } });
  token = await issueAccessToken(user);
  await connectAds('GOOGLE', ['111', '222']);
  await connectAds('META', ['111']);
  mockAds.campaigns = [
    { platform: 'google', accountId: '111', campaignId: 'c1', status: 'ENABLED', conversions: 4 },
    { platform: 'google', accountId: '111', campaignId: 'shared', status: 'PAUSED', conversions: 0 },
    { platform: 'google', accountId: '222', campaignId: 'shared', status: 'ENABLED', conversions: 1 },
    { platform: 'meta', accountId: '111', campaignId: 'shared', status: 'INACTIVE', conversions: 1 },
    { platform: 'meta', accountId: '111', campaignId: 'm1', status: 'ACTIVE', conversions: null },
  ];

  // Ad click, then a community join, and a purchase 19 days after the click.
  await adClick('delayed', '2026-03-01T10:00:00Z', 'google', 'c1');
  await telegramJoin('delayed', '2026-03-05T10:00:00Z');
  await buy('delayed', 100);
  // Three interactions share 100.
  await adClick('multi', '2026-03-10T10:00:00Z', 'google', 'c1');
  await adClick('multi', '2026-03-12T10:00:00Z', 'facebook', 'm1');
  await telegramJoin('multi', '2026-03-14T10:00:00Z');
  await buy('multi', 100);
  // The campaign ID exists in two Google accounts. The first touch does not name one, the second does.
  await adClick('ambiguous', '2026-03-15T10:00:00Z', 'google', 'shared');
  await buy('ambiguous', 40);
  await adClick('named', '2026-03-15T11:00:00Z', 'google', 'shared', { adAccountId: '222' });
  await buy('named', 30, 'shopify', 'order-ambiguous');
  await adClick('meta', '2026-03-15T12:00:00Z', 'facebook', 'shared');
  await buy('meta', 20);
  await buy('direct', 10);
  // One day outside the 30-day window.
  await adClick('expired', '2026-02-17T12:00:00Z', 'google', 'c1');
  await buy('expired', 5);
}

const revenueByCampaign = (rows: any[]) => Object.fromEntries(rows.map((row) => [`${row.platform}:${row.accountId}:${row.campaignId}`, row.revenue]));

describe('attribution from stored events to reports and exports', () => {
  it.each([
    ['last_click', { c1: 100, m1: 100, g222: 30, meta: 20 }, 250, { noCampaign: 15, ambiguousCampaign: 40 }],
    ['last_touch', { c1: 0, m1: 0, g222: 30, meta: 20 }, 50, { noCampaign: 215, ambiguousCampaign: 40 }],
    ['first_touch', { c1: 200, m1: 0, g222: 30, meta: 20 }, 250, { noCampaign: 15, ambiguousCampaign: 40 }],
    ['linear', { c1: 50 + 100 / 3, m1: 100 / 3, g222: 30, meta: 20 }, 100 + 200 / 3, { noCampaign: 65 + 100 / 3, ambiguousCampaign: 40 }],
    ['community_aware', { c1: 0, m1: 0, g222: 30, meta: 20 }, 50, { noCampaign: 215, ambiguousCampaign: 40 }],
  ])('conserves 305 EUR with %s', async (attributionModel, campaigns, assigned, reasons) => {
    await createJourneys();
    await recomputeAttribution(period);
    const input = { ...range, attributionModel };
    const [trend, summary, distribution, saved] = await Promise.all(['trend', 'summary', 'distribution', 'preview']
      .map(async (path) => (await api('post', `/reports/${path}`, input).expect(200)).body));

    const expected = { 'google:111:c1': campaigns.c1, 'google:111:shared': 0, 'google:222:shared': campaigns.g222, 'meta:111:shared': campaigns.meta, 'meta:111:m1': campaigns.m1 };
    const attribution = {
      attributionModel, attributionModelVersion: 'v2', assigned: expect.closeTo(assigned, 11), unassigned: expect.closeTo(305 - assigned, 11), total: expect.closeTo(305, 11),
      unassignedByReason: { campaignNotInReport: 0, notAttributed: 0, ...Object.fromEntries(Object.entries(reasons).map(([key, value]) => [key, expect.closeTo(value, 11)])) },
    };
    const expectedCampaignCredits = Object.fromEntries(Object.entries(expected).map(([key, value]) => [key, expect.closeTo(value, 11)]));
    expect(revenueByCampaign(saved.rows)).toEqual(expectedCampaignCredits);
    expect(revenueByCampaign(trend.points[0].rows)).toEqual(expectedCampaignCredits);
    [trend, summary, saved].forEach((body) => expect(body.attribution).toMatchObject(attribution));
    [trend, summary, saved].forEach((body) => expect(body.summary.revenue).toBeCloseTo(assigned, 11));
    expect(trend.points[0].unassignedRevenue).toBeCloseTo(305 - assigned, 11);
    expect(distribution.attribution).toMatchObject(attribution);
    const chartRevenue = Object.fromEntries(distribution.revenueByCampaign.map((row: any) => [
      `${row.platform}:${row.accountId}:${row.campaignId}`, row.value,
    ]));
    expect(chartRevenue).toEqual(Object.fromEntries(Object.entries(expected)
      .filter(([, revenue]) => revenue > 0).map(([key, value]) => [key, expect.closeTo(value, 11)])));

    const [header, ...lines] = (await api('get', `/reports/${saved.runId}/export.csv`).expect(200)).text.split('\n')
      .map((line) => line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((cell) => cell.replace(/,$/, '').replace(/^"|"$/g, '')));
    const column = (name: string) => lines.map((line) => line[header!.indexOf(name)]);
    expect(column('revenue').map(Number).reduce((sum, value) => sum + value, 0)).toBeCloseTo(305, 11);
    const attributionVersion = header!.indexOf('attributionModelVersion');
    const rowType = header!.indexOf('rowType');
    const attributedRows = lines.filter((line) => !['cash', 'cash_comparison'].includes(line[rowType]!));
    const cashRows = lines.filter((line) => line[rowType] === 'cash');
    expect(new Set(attributedRows.map((row) => row[attributionVersion]))).toEqual(new Set(['v2']));
    expect(cashRows).toHaveLength(1);
    expect(cashRows[0]?.[attributionVersion]).toBe('');

    const cash = (await api('get', '/reporting/payments', range).expect(200)).body;
    expect(cash.summary.grossReceived).toBe(305);
  });

  it('filters by exact platform and account pairs', async () => {
    await createJourneys();
    await recomputeAttribution(period);
    const read = async (filters: Record<string, unknown>) => (await api('post', '/reports/trend', { ...range, ...filters }).expect(200)).body;

    // One full report stores which accounts own which campaigns. Daily history does the same in production.
    await api('post', '/reports/preview', range).expect(200);

    // As independent lists, these two pairs would also select google:111.
    const pairs = await read({ accountScopeKeys: ['google:222', 'meta:111'] });
    expect(revenueByCampaign(pairs.points[0].rows)).toEqual({ 'google:222:shared': 30, 'meta:111:shared': 20, 'meta:111:m1': 100 });
    expect(pairs.attribution).toMatchObject({ assigned: 150, unassigned: null, total: null });

    // Before the first sync of the other account, a single-account report cannot tell whose campaign it is.
    expect((await read({ accountScopeKeys: ['google:111'] })).warnings).toContainEqual(expect.objectContaining({ code: 'attribution_incomplete' }));
    for (const { id, userId, workspaceId } of await prisma.adAccount.findMany()) {
      await prisma.adPulseDailySyncState.create({ data: { userId, workspaceId, source: 'google', sourceType: 'ADS', accountId: id, lastSyncedDate: new Date() } });
    }
    // The ambiguous sale stays unassigned when only one of the two accounts is selected.
    expect(revenueByCampaign((await read({ accountScopeKeys: ['google:111'] })).points[0].rows)).toEqual({ 'google:111:c1': 100, 'google:111:shared': 0 });
    expect((await read({ accountId: '111', platform: 'meta' })).summary.revenue).toBe(120);
    await api('post', '/reports/trend', { ...range, accountId: '111' }).expect(400);
    await api('post', '/reports/trend', { ...range, accountIds: ['111'] }).expect(400);
    await api('post', '/reports/trend', { ...range, accountScopeKeys: ['111'] }).expect(400);

    const funnel = (await api('get', '/dashboard/core-funnel', { ...range, comparisonMode: 'none', accountScopeKeys: ['google:222', 'meta:111'] }).expect(200)).body;
    expect(funnel.stages.find((stage: any) => stage.key === 'spend').value).toBe(30);
  });

  it('keeps missing conversions apart from zero and classifies statuses by whole words', async () => {
    await createJourneys();
    await recomputeAttribution(period);
    const { rows } = (await api('post', '/reports/preview', range).expect(200)).body;
    expect(rows.find((row: any) => row.campaignId === 'm1')).toMatchObject({ conversions: null, cpa: null });
    expect(rows.find((row: any) => row.campaignId === 'shared' && row.platform === 'google' && row.accountId === '111')).toMatchObject({ conversions: 0, cpa: null });

    const campaigns = async (status: string) => Object.keys(revenueByCampaign((await api('post', '/reports/trend', { ...range, status }).expect(200)).body.points[0].rows)).sort();
    expect(await campaigns('enabled')).toEqual(['google:111:c1', 'google:222:shared', 'meta:111:m1']);
    expect(await campaigns('paused')).toEqual(['google:111:shared', 'meta:111:shared']);
  });

  it('counts Smart Link visits by device, including visits saved before the device column', async () => {
    await createJourneys();
    const page = await prisma.smartLinkPage.create({ data: { ...scope, name: 'Launch', slug: 'launch', status: 'PUBLISHED' } });
    const variant = await prisma.smartLinkPageVariant.create({ data: { ...scope, pageId: page.id, name: 'Main', contentJson: [], status: 'ACTIVE' } });
    const agents = {
      iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      androidPhone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
      androidTablet: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    };
    for (const [visitorId, agent] of Object.entries(agents)) {
      await request(server).post('/api/ad-pulse/public/pages/launch/render').set('User-Agent', agent)
        .send({ visitorId, sessionId: visitorId, currentUrl: 'https://example.test/launch?utm_source=google' }).expect(200);
    }
    // An old visit has no device of its own. Only its page view event knows it.
    const old = await prisma.smartLinkPageVisit.create({ data: { ...scope, pageId: page.id, variantId: variant.id, visitorId: 'old', url: 'https://example.test/launch' } });
    await prisma.smartLinkPageEvent.create({ data: {
      projectId: scope.userId, workspaceId: scope.workspaceId, pageId: page.id, variantId: variant.id, visitId: old.id, visitorId: 'old', eventName: 'ADPULSE_PAGE_VIEW', device: 'desktop',
    } });
    await prisma.smartLinkPageVisit.create({ data: { ...scope, pageId: page.id, variantId: variant.id, visitorId: 'none', url: 'https://example.test/launch' } });

    const { body } = await api('get', `/smart-pages/${page.id}/analytics`).expect(200);
    expect(Object.fromEntries(body.byDevice.map((row: any) => [row.label, row.events]))).toEqual({ mobile: 2, tablet: 1, desktop: 2, unknown: 1 });
  });

  it('recomputes beside v1 without changing old results or saved runs', async () => {
    await createJourneys();
    const events = await prisma.adPulseEvent.findMany({ where: { purchaseId: { not: null } }, include: { purchase: true } });
    await prisma.attributedConversion.createMany({ data: events.map((event) => ({
      projectId: scope.userId, workspaceId: scope.workspaceId, userId: event.profileId!, conversionEventId: event.id, revenueAmount: event.purchase!.amount,
      currency: 'EUR', attributionModel: 'last_click', attributionModelVersion: 'v1', source: 'telegram', conversionTime: event.occurredAt, attributionWindowDays: 30,
    })) });
    const v1 = () => prisma.attributedConversion.findMany({ where: { attributionModelVersion: 'v1' }, orderBy: { id: 'asc' } });
    const [v1Before, savedBefore] = [await v1(), (await api('post', '/reports/preview', range).expect(200)).body];

    // Before the recomputation, no sale disappears and none is read from v1.
    expect(savedBefore.attribution).toMatchObject({ assigned: 0, unassigned: 305, total: 305, unassignedByReason: { notAttributed: 305 } });
    expect(savedBefore.warnings).toEqual([expect.objectContaining({ code: 'attribution_incomplete', message: expect.stringContaining('7 sales have') })]);
    expect(await readRecomputationStatus(period)).toMatchObject({ purchases: 7, remaining: { last_click: 7, linear: 7 } });
    const storedRun = await prisma.reportRun.findUniqueOrThrow({ where: { id: savedBefore.runId }, include: { campaignRows: true } });

    const first = await recomputeAttribution(period);
    const credits = () => prisma.attributedConversionCredit.findMany({ select: { share: true, revenueAmount: true, campaignId: true, position: true, attributedConversionId: true }, orderBy: [{ attributedConversionId: 'asc' }, { position: 'asc' }] });
    const creditsAfterFirst = await credits();
    const second = await recomputeAttribution(period);

    expect(first).toEqual({ processed: 35, version: 'v2', purchases: 7, remaining: { last_click: 0, first_touch: 0, last_touch: 0, linear: 0, community_aware: 0 } });
    expect(second).toEqual(first);
    expect(await credits()).toEqual(creditsAfterFirst);
    expect(await v1()).toEqual(v1Before);
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id: savedBefore.runId }, include: { campaignRows: true } })).toEqual(storedRun);

    // The operator's inventory runs on this schema and finds nothing missing and nothing out of balance.
    const queries = readFileSync('scripts/attribution-version-inventory.sql', 'utf8').replace(/^--.*$/gm, '').split(';')
      .map((statement) => statement.trim()).filter((statement) => /^(SELECT|WITH)/.test(statement));
    const [coverage, imbalance, movements, savedRuns, sharedCampaigns] = await Promise.all(queries.map((query) => prisma.$queryRawUnsafe<any[]>(query)));
    expect(coverage).toEqual([expect.objectContaining({ attribution_model: 'last_click', v1_results: 7n, missing_v2: 0n })]);
    expect(imbalance).toEqual([]);
    expect(movements!.length).toBeGreaterThan(0);
    expect(savedRuns).toEqual([]);
    expect(sharedCampaigns).toEqual([expect.objectContaining({ platform: 'GOOGLE', campaignId: 'shared', accounts: ['111', '222'] })]);
  });
});
