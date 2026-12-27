import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../app';
import prisma from '../../lib/database';
import { providerAxios } from '../../lib/providerRequests';
import { webhookSecretService } from '../../modules/adPulse/events/webhookSecretService';
import { correctCurrency, listUnsupportedCurrencies, parseCurrencyArgs } from '../../scripts/currencyRecords';
import { issueAccessToken } from './sessionFixture';

const app = createApp();
const scope = { userId: 'money-owner', workspaceId: 'money-workspace' };
const reportRange = { startDate: '2026-07-01', endDate: '2026-07-31' };
let access: string;
let secret: string;

// Answers like the public rate service: ECB quotes few currencies, other sources quote more, and an unknown code is
// refused with 422. USD costs 0.90 EUR until 9 July and 0.80 EUR after it.
const rateOf = (base: string, date: string) => ({ USD: date < '2026-07-10' ? 0.9 : 0.8, UAH: 0.02, JPY: 0.006 } as Record<string, number>)[base];
function answerRates(_url: string, config?: { params?: { from: string; to: string; base: string; quotes: string; providers?: string } }) {
  const { from, to, base, providers } = config!.params!;
  if (!rateOf(base, from) || (providers === 'ECB' && base === 'UAH')) {
    return Promise.reject(Object.assign(new Error('Request failed with status code 422'), { isAxiosError: true, response: { status: 422 } }));
  }
  const data = [];
  for (let day = new Date(from); day <= new Date(to); day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    data.push({ date, base, quote: 'EUR', rate: rateOf(base, date) });
  }
  return Promise.resolve({ data });
}

function send(body: Record<string, unknown>) {
  return request(app).post('/api/public/audience/events').set({
    Authorization: `Bearer ${secret}`, 'x-adpulse-timestamp': String(Date.now()), 'x-adpulse-nonce': randomUUID(),
  }).send(body);
}

const buy = (person: string, amount: number, currency: string, occurredAt: string, extra = {}) => send({
  event: 'purchase', email: `${person}@example.com`, externalEventId: `${person}-${occurredAt}-${currency}`, amount, currency, occurredAt, ...extra,
});

function get(path: string, query: Record<string, string> = {}) {
  return request(app).get(path).query(query).set('Authorization', `Bearer ${access}`).set('x-ad-pulse-workspace-id', scope.workspaceId);
}

const funnel = () => get('/api/ad-pulse/dashboard/core-funnel', reportRange);
const growth = () => get('/api/ad-pulse/reporting/audience-growth-vs-spend', { dateFrom: reportRange.startDate, dateTo: reportRange.endDate });
const overview = async () => (await get('/api/audience/overview').expect(200)).body;
const personOf = (name: string) => prisma.person.findFirstOrThrow({ where: { normalizedEmail: `${name}@example.com` } });

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.spyOn(providerAxios, 'get').mockImplementation(answerRates as never);
  const owner = await prisma.user.create({ data: { id: scope.userId, name: 'Owner', preferredCurrency: 'EUR' } });
  await prisma.workspace.create({ data: {
    id: scope.workspaceId, name: 'Money', ownerUserId: owner.id, complimentaryAccessUntil: new Date('2099-01-01'),
    members: { create: { userId: owner.id, role: 'OWNER' } },
  } });
  access = await issueAccessToken(owner);
  secret = (await webhookSecretService.rotateSecret(scope)).secretToken;
});

describe('audience events that carry money', () => {
  it.each([
    ['an unknown currency', { currency: 'ZZZ' }, /currency/i],
    ['a cryptocurrency', { currency: 'USDT' }, /currency/i],
    ['a currency that is not a code', { currency: 'euro' }, /currency/i],
    ['a missing currency', { currency: undefined }, /currency/i],
    ['an amount the database cannot hold', { amount: 1e15 }, /amount/i],
    ['a date that does not exist', { occurredAt: '2026-02-31T10:00:00Z' }, /occurred ?at/i],
  ])('refuses %s and stores nothing', async (_case, change, reason) => {
    const response = await send({
      event: 'purchase', email: 'new@example.com', externalEventId: 'order-1', amount: 10, currency: 'EUR', occurredAt: '2026-07-14T10:00:00Z', ...change,
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(reason);
    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.adPulsePurchase.count()).toBe(0);
    expect(await prisma.audienceSource.count()).toBe(0);
  });

  it('accepts lower-case codes and stores one purchase when the same event arrives several times at once', async () => {
    const responses = await Promise.all(Array.from({ length: 5 }, () => buy('repeat', 20, 'usd', '2026-07-14T10:00:00Z')));

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 202]);
    expect(await prisma.adPulsePurchase.findMany({ select: { amount: true, currency: true } })).toEqual([{ amount: expect.anything(), currency: 'USD' }]);
    expect(await personOf('repeat')).toMatchObject({ purchaseCount: 1, ltvAmount: 20, ltvCurrency: 'USD' });
  });

  it('leaves no person behind when a later step fails', async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE "PersonEvent" ADD CONSTRAINT fail_events CHECK ("amount" <> 13)');
    try {
      expect((await buy('halfway', 13, 'EUR', '2026-07-14T10:00:00Z')).status).toBeGreaterThanOrEqual(400);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "PersonEvent" DROP CONSTRAINT fail_events');
    }
    expect([await prisma.person.count(), await prisma.adPulsePurchase.count(), await prisma.audienceSource.count()]).toEqual([0, 0, 0]);

    await buy('halfway', 13, 'EUR', '2026-07-14T10:00:00Z').expect(202);
    expect((await personOf('halfway')).purchaseCount).toBe(1);
  });

  it('refuses an unsupported workspace currency', async () => {
    const response = await request(app).put('/api/settings/profile').set('Authorization', `Bearer ${access}`)
      .set('x-ad-pulse-workspace-id', scope.workspaceId).send({ preferredCurrency: 'ZZZ' }).expect(400);
    expect(response.body.error).toMatch(/currency/i);
  });
});

describe('stored purchases with an unsupported currency', () => {
  async function storeUnsupported() {
    await buy('good', 100, 'EUR', '2026-07-14T10:00:00Z').expect(202);
    await buy('bad', 500, 'EUR', '2026-07-15T10:00:00Z').expect(202);
    const person = await personOf('bad');
    const purchase = await prisma.adPulsePurchase.findFirstOrThrow({ where: { personId: person.id } });
    // What earlier versions stored.
    await prisma.adPulsePurchase.update({ where: { id: purchase.id }, data: { currency: 'ZZZ' } });
    await prisma.personEvent.updateMany({ where: { personId: person.id }, data: { currency: 'ZZZ' } });
    await prisma.person.update({ where: { id: person.id }, data: { ltvCurrency: 'ZZZ' } });
    return { person, purchase };
  }

  it('leaves out that sale, names it, and keeps every report available', async () => {
    const { person } = await storeUnsupported();

    for (const response of [await funnel(), await growth()]) {
      expect(response.status).toBe(200);
      expect(JSON.stringify(response.body.warnings)).toContain('ZZZ/EUR on 2026-07-15');
    }
    await get('/api/ad-pulse/reporting/payments', reportRange).expect(200);

    const audience = await overview();
    expect(audience.cards).toMatchObject({ customers: 2, totalLtv: 100, ltvCurrency: 'EUR' });
    expect(JSON.stringify(audience.warnings)).toContain('ZZZ/EUR on 2026-07-15');
    expect((await get(`/api/audience/people/${person.id}`).expect(200)).body.profile).toMatchObject({ ltvAmount: null, ltvCurrency: 'EUR', ltvByCurrency: [{ currency: 'ZZZ', amount: 500 }] });
  });

  it('lists the record and corrects it only on request, with an audit entry', async () => {
    const { person, purchase } = await storeUnsupported();

    expect(await listUnsupportedCurrencies()).toEqual([expect.objectContaining({ table: 'purchase', id: purchase.id, currency: 'ZZZ' })]);
    expect(await correctCurrency(purchase.id, 'USD', false)).toMatchObject({ applied: false, amount: 500, from: 'ZZZ', to: 'USD' });
    expect((await prisma.adPulsePurchase.findUniqueOrThrow({ where: { id: purchase.id } })).currency).toBe('ZZZ');

    expect(await correctCurrency(purchase.id, 'USD', true)).toMatchObject({ applied: true });
    expect(await listUnsupportedCurrencies()).toEqual([]);
    expect(await personOf('bad')).toMatchObject({ id: person.id, ltvAmount: 500, ltvCurrency: 'USD' });
    expect(await prisma.audienceAuditLog.findFirstOrThrow({ where: { action: 'currency_corrected' } }))
      .toMatchObject({ workspaceId: scope.workspaceId, metadata: expect.objectContaining({ from: 'ZZZ', to: 'USD' }) });
    // 100 EUR + 500 USD at 0.80
    expect((await overview()).cards.totalLtv).toBe(500);
    await expect(correctCurrency(purchase.id, 'EUR', true)).rejects.toThrow('already has the supported currency');
  });

  it('refuses a correction to another unsupported code', () => {
    expect(() => parseCurrencyArgs(['correct', 'id', 'QQQ', '--apply'])).toThrow('not a supported');
    expect(parseCurrencyArgs(['correct', 'id', 'eur'])).toEqual({ command: 'correct', id: 'id', currency: 'EUR', apply: false });
  });
});

describe('customer lifetime value', () => {
  it('converts each purchase and refund with the rate of its own day', async () => {
    await buy('mixed', 100, 'EUR', '2026-07-02T10:00:00Z').expect(202);
    await buy('mixed', 100, 'USD', '2026-07-05T10:00:00Z').expect(202);
    await buy('mixed', 50, 'USD', '2026-07-20T10:00:00Z').expect(202);
    await send({ event: 'refund', email: 'mixed@example.com', externalEventId: 'refund-1', amount: 10, currency: 'USD', occurredAt: '2026-07-21T10:00:00Z' }).expect(202);
    await buy('dollar', 500, 'USD', '2026-07-05T10:00:00Z').expect(202);
    // 100 + 100 * 0.9 + 50 * 0.8 - 10 * 0.8 = 222
    const mixed = await personOf('mixed');
    expect((await get(`/api/audience/people/${mixed.id}`).expect(200)).body.profile).toMatchObject({
      purchaseCount: 3, ltvAmount: 222, ltvCurrency: 'EUR',
      ltvByCurrency: [{ currency: 'EUR', amount: 100 }, { currency: 'USD', amount: 140 }],
    });

    const list = (await get('/api/audience/people').expect(200)).body.people as Array<{ email: string; ltv: number; ltvCurrency: string }>;
    expect(list.map(({ email, ltv, ltvCurrency }) => [email, ltv, ltvCurrency]).sort()).toEqual([
      ['dollar@example.com', 450, 'EUR'], ['mixed@example.com', 222, 'EUR'],
    ]);
    const filtered = (await get('/api/audience/people', { minLtv: '200', maxLtv: '300' }).expect(200)).body.people as Array<{ email: string }>;
    expect(filtered.map(({ email }) => email)).toEqual(['mixed@example.com']);
    // 222 + 500 * 0.9
    expect((await overview()).cards.totalLtv).toBe(672);
  });

  it('classifies coverage independently of an empty ledger and of the last synchronization timestamp', async () => {
    const report = async () => (await get('/api/ad-pulse/reporting/payments', reportRange).expect(200)).body;
    await expect(report()).resolves.toMatchObject({
      availability: { state: 'no_source', configuredCount: 0, connectedCount: 0 },
      summary: null,
    });
    const integration = await prisma.paymentIntegration.create({
      data: { ...scope, provider: 'STRIPE', status: 'DISCONNECTED' },
    });
    await expect(report()).resolves.toMatchObject({ availability: { state: 'no_source', configuredCount: 0 }, summary: null });
    await prisma.paymentIntegration.update({ where: { id: integration.id }, data: { status: 'RECONNECT_REQUIRED' } });
    await expect(report()).resolves.toMatchObject({
      availability: { state: 'unavailable', configuredCount: 1, connectedCount: 0 },
      summary: null,
    });
    await prisma.paymentIntegration.update({ where: { id: integration.id }, data: { status: 'CONNECTED' } });
    await expect(report()).resolves.toMatchObject({
      availability: { state: 'never_synced', configuredCount: 1, connectedCount: 1 },
      summary: null,
    });
    await prisma.paymentIntegration.update({ where: { id: integration.id }, data: { lastSyncedAt: new Date() } });
    await expect(report()).resolves.toMatchObject({ availability: { state: 'unavailable' }, summary: null });

    await prisma.paymentCoverageWindow.create({ data: {
      paymentIntegrationId: integration.id, generation: integration.generation,
      coveredFrom: new Date('2026-07-01'), coveredUntil: new Date('2026-08-01'),
    } });
    await expect(report()).resolves.toMatchObject({ availability: { state: 'verified_zero' }, summary: { netReceived: 0 } });
  });

  it('uses the reporting currency for all directory bounds and excludes unconvertible values', async () => {
    await buy('dollar', 100, 'USD', '2026-07-14T10:00:00Z').expect(202);
    await buy('euro', 100, 'EUR', '2026-07-14T10:00:00Z').expect(202);
    await buy('yen', 100, 'JPY', '2026-07-14T10:00:00Z').expect(202);
    await buy('missing', 100, 'XPF', '2026-07-14T10:00:00Z').expect(202);
    const list = (query: Record<string, string>) => get('/api/audience/people', query).expect(200);
    expect((await list({ minLtv: '90' })).body.people).toMatchObject([{ email: 'euro@example.com', ltvExact: '100.00' }]);
    expect((await list({ maxLtv: '80' })).body.people).toEqual(expect.arrayContaining([
      expect.objectContaining({ email: 'yen@example.com', ltvExact: '0.60', ltvCurrency: 'EUR' }),
      expect.objectContaining({ email: 'dollar@example.com', ltvExact: '80.00', ltvCurrency: 'EUR' }),
    ]));
    expect((await list({ maxLtv: '80' })).body.people).toHaveLength(2);
    expect((await list({ search: 'missing' })).body.people).toMatchObject([{ ltv: null, ltvExact: null }]);
    expect((await list({ minLtv: '80.000000000000000001', maxLtv: '99' })).body.people).toEqual([]);
  });

  it('uses the owner reporting currency precision when the workspace reports in USD or JPY', async () => {
    await buy('quoted-euro', 1.15, 'EUR', '2026-07-14T10:00:00Z').expect(202);
    await buy('quoted-usd', 1.14, 'USD', '2026-07-14T10:00:00Z').expect(202);
    const rateDate = new Date('2026-07-14');
    await prisma.fxRate.createMany({
      data: [
        { baseCurrency: 'EUR', quoteCurrency: 'USD', rate: 1.2 },
        { baseCurrency: 'EUR', quoteCurrency: 'JPY', rate: 170 },
        { baseCurrency: 'USD', quoteCurrency: 'JPY', rate: 150 },
      ].map((rate) => ({ ...rate, provider: 'frankfurter:ECB', rateDate })),
    });

    await prisma.user.update({ where: { id: scope.userId }, data: { preferredCurrency: 'USD' } });
    const usd = (await get('/api/audience/people', { minLtv: '1.38' }).expect(200)).body;
    expect(usd.people).toMatchObject([{ email: 'quoted-euro@example.com', ltvExact: '1.38', ltvCurrency: 'USD' }]);

    await prisma.user.update({ where: { id: scope.userId }, data: { preferredCurrency: 'JPY' } });
    const yen = (await get('/api/audience/people', { minLtv: '196' }).expect(200)).body;
    expect(yen.people).toMatchObject([{ email: 'quoted-euro@example.com', ltvExact: '196', ltvCurrency: 'JPY' }]);
  });

  it('pages a large filtered directory with tied activity timestamps', async () => {
    await prisma.$executeRaw`
      INSERT INTO "Person" ("id", "projectId", "workspaceId", "displayName", "purchaseCount", "lastSeenAt", "updatedAt")
      SELECT 'page-' || lpad(n::text, 5, '0'), ${scope.userId}, ${scope.workspaceId},
        CASE WHEN n > 300 THEN 'Candidate' ELSE 'Other' END, 2, timestamp '2026-07-16', now()
      FROM generate_series(1, 6000) n`;
    const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId: scope.workspaceId } });
    await prisma.$executeRaw`
      INSERT INTO "AdPulsePurchase" ("id", "workspaceId", "profileId", "personId", "provider", "purchaseKind", "externalId",
        "amount", "currency", "occurredAt", "updatedAt")
      SELECT 'purchase-' || person."id" || money.currency, ${scope.workspaceId}, ${profile.id}, person."id",
        'custom', 'one_time', person."id" || money.currency,
        CASE WHEN person."id" <= 'page-00800' THEN 100 ELSE 1 END, money.currency, timestamp '2026-07-14', now()
      FROM "Person" person CROSS JOIN (VALUES ('EUR'), ('USD')) money(currency)`;
    await prisma.fxRate.create({ data: {
      provider: 'frankfurter:ECB', baseCurrency: 'USD', quoteCurrency: 'EUR', rateDate: new Date('2026-07-14'), rate: 0.8,
    } });
    const query = { search: 'Candidate', minLtv: '180', limit: '50' };
    const first = (await get('/api/audience/people', query).expect(200)).body;
    const second = (await get('/api/audience/people', { ...query, cursor: first.nextCursor }).expect(200)).body;
    expect(first.people).toHaveLength(50);
    expect(first.people[0]).toMatchObject({ id: 'page-00800', ltvExact: '180.00' });
    expect(second.people).toHaveLength(50);
    expect(second.people[0]).toMatchObject({ id: 'page-00750', ltvExact: '180.00' });
    expect(new Set([...first.people, ...second.people].map(({ id }) => id)).size).toBe(100);
    if (process.env.ADPULSE_LTV_BENCHMARK === 'true') process.stdout.write(`LTV first page: ${firstMs.toFixed(1)} ms
`);
  });

  it('shows what was paid, not zero, when a rate is missing', async () => {
    await buy('partial', 100, 'EUR', '2026-07-02T10:00:00Z').expect(202);
    // Supported, but the rate service knows nothing about it here.
    await buy('partial', 300, 'XPF', '2026-07-03T10:00:00Z').expect(202);
    const person = await personOf('partial');

    expect((await get(`/api/audience/people/${person.id}`).expect(200)).body.profile).toMatchObject({
      ltvAmount: null, ltvByCurrency: [{ currency: 'EUR', amount: 100 }, { currency: 'XPF', amount: 300 }],
    });
    const audience = await overview();
    expect(audience.cards.totalLtv).toBe(100);
    expect(JSON.stringify(audience.warnings)).toContain('XPF/EUR on 2026-07-03');
  });

  it('uses another rate source for a currency that ECB does not quote', async () => {
    await buy('kyiv', 1000, 'UAH', '2026-07-14T10:00:00Z').expect(202);

    expect((await overview()).cards.totalLtv).toBe(20);
    expect(JSON.stringify((await funnel()).body.warnings)).not.toContain('UAH');
  });

  it('survives an outage of the rate service', async () => {
    await buy('good', 100, 'EUR', '2026-07-14T10:00:00Z').expect(202);
    await buy('dollar', 100, 'USD', '2026-07-14T10:00:00Z').expect(202);
    jest.spyOn(providerAxios, 'get').mockRejectedValue(Object.assign(new Error('down'), { response: { status: 400 } }));

    await funnel().expect(200);
    await growth().expect(200);
    const audience = await overview();
    expect(audience.cards.totalLtv).toBe(100);
    expect(JSON.stringify(audience.warnings)).toContain('USD/EUR');
  });

  it('measures the time to the first purchase and counts people by date and source', async () => {
    const source = { provider: 'telegram', sourceId: 'channel', sourceName: 'Channel', sourceType: 'channel' };
    const shop = { provider: 'shop', sourceId: 'shop', sourceName: 'Shop', sourceType: 'store' };
    await send({ event: 'join', email: 'member@example.com', externalEventId: 'join-1', occurredAt: '2026-07-10T00:00:00Z', ...source }).expect(202);
    await buy('member', 40, 'EUR', '2026-07-11T00:00:00Z', shop).expect(202);
    await buy('member', 60, 'EUR', '2026-08-20T00:00:00Z', shop).expect(202);
    await send({ event: 'signup', email: 'early@example.com', externalEventId: 'signup-1', occurredAt: '2026-07-01T00:00:00Z', ...source }).expect(202);

    await send({ event: 'join', username: 'nameless', provider: 'telegram', externalEventId: 'join-2', occurredAt: new Date().toISOString() }).expect(202);

    const { cards, reports } = await overview();
    expect(cards).toMatchObject({ totalPeople: 3, newPeopleThisPeriod: 1, identifiedPeople: 2, anonymousSocialOnlyPeople: 1, customers: 1 });
    expect(reports.identifiedVsAnonymous).toEqual({ identified: 2, anonymous: 1 });
    expect(reports.sourceCatalog).toHaveLength(3);
    expect(cards.averageTimeToPurchaseDays).toBe(1);
    expect(reports.audienceGrowthOverTime).toEqual([
      { date: '2026-07-01', count: 1 }, { date: '2026-07-10', count: 1 }, { date: new Date().toISOString().slice(0, 10), count: 1 },
    ]);
    expect(reports.newPeopleBySource).toEqual(expect.arrayContaining([expect.objectContaining({ sourceName: 'Channel', count: 2 })]));
    expect(reports.purchasesBySource[0]).toMatchObject({ sourceName: 'Shop', purchases: 2 });
    // The person joined one source and bought through the other, so both show their whole value.
    expect(reports.ltvBySource.map(({ sourceName, ltv }: { sourceName: string; ltv: number }) => [sourceName, ltv])).toEqual([['Channel', 100], ['Shop', 100], ['Unknown source', 0]]);
    expect(reports.ltvBySource.map(({ sourceName }: { sourceName: string }) => sourceName)).toContain(cards.bestSourceByLtv.name);
    expect(cards.bestSourceByLtv).toMatchObject({ ltv: 100, customers: 1 });
  });

  it('counts every purchase of a large audience', async () => {
    const source = await prisma.audienceSource.create({ data: {
      projectId: scope.userId, workspaceId: scope.workspaceId, provider: 'shop', sourceType: 'store', name: 'Shop', externalSourceId: 'shop',
    } });
    await prisma.$executeRaw`
      INSERT INTO "Person" ("id", "projectId", "workspaceId", "purchaseCount", "ltvAmount", "ltvCurrency", "updatedAt")
      SELECT 'person-' || n, ${scope.userId}, ${scope.workspaceId}, 1, 2, 'EUR', now() FROM generate_series(1, 6000) n`;
    await prisma.$executeRaw`
      INSERT INTO "PersonEvent" ("id", "projectId", "workspaceId", "personId", "eventType", "provider", "audienceSourceId", "occurredAt", "amount", "currency")
      SELECT 'event-' || n, ${scope.userId}, ${scope.workspaceId}, 'person-' || n, 'purchased', 'shop', ${source.id},
        timestamp '2026-07-01' + n * interval '1 minute', 2, 'EUR' FROM generate_series(1, 6000) n`;

    expect((await overview()).reports.purchasesBySource).toEqual([expect.objectContaining({ purchases: 6000 })]);
  });
});

it.each([
  ['firstSeenAfter', 'bad-date'],
  ['firstSeenBefore', '2026-02-30'],
  ['joinedAfter', '2026-04-31T12:00:00+02:00'],
  ['joinedBefore', '2026-02-28T24:00:00Z'],
  ['hasPurchase', 'maybe'],
])('rejects invalid %s filters', async (field, value) => {
  const response = await get('/api/audience/people', { [field]: value }).expect(400);
  expect(response.body.error).toContain(field);
});

it('includes the full UTC calendar day for a before bound and accepts explicit boolean values', async () => {
  await buy('leapday', 1, 'EUR', '2024-02-29T23:59:59Z').expect(202);
  await buy('march', 1, 'EUR', '2024-03-01T00:00:00Z').expect(202);
  const february = await get('/api/audience/people', {
    firstSeenAfter: '2024-02-29T00:00:00Z', firstSeenBefore: '2024-02-29', hasPurchase: 'true',
  }).expect(200);
  expect(february.body.people.map(({ email }: { email: string }) => email)).toEqual(['leapday@example.com']);
  expect((await get('/api/audience/people', { hasPurchase: 'false' }).expect(200)).body.people).toEqual([]);
});
