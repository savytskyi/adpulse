import { loadAttributedRevenueCredits } from '../../modules/adPulse/reportData/attributedRevenue';
import { Prisma } from '../../generated/prisma/client';
import { scopeTenantValue } from '../../lib/tenantScopedValue';
import { canonicalAttributionService } from '../../modules/adPulse/attribution/attributionService';
import { adPulseEventStoreService } from '../../modules/adPulse/events/eventStoreService';
import { identityResolutionService } from '../../modules/adPulse/events/identityResolutionService';
import { findProviderPolicy } from '../../modules/adPulse/lifecycle/retentionPolicies';
import { purgeProviderData, purgeWorkspace } from '../../modules/adPulse/lifecycle/dataPurge';
import { deleteWorkspace } from '../../modules/adPulse/workspaceDeletion/workspaceDeletion';
import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../app';
import prisma from '../../lib/database';
import { providerAxios } from '../../lib/providerRequests';
import { getShopifyAccessToken } from '../../modules/adPulse/payments/shopifyAccessToken';
import { shopifyPaymentService } from '../../modules/adPulse/payments/shopifyPaymentService';
import { tokenEncryptionService } from '../../lib/tokenEncryption';

const app = createApp();
const shop = 'example.myshopify.com';
const secret = (value: string) => tokenEncryptionService.encrypt(value)!;
const url = '/api/ad-pulse/payments/shopify/webhook/compliance';
let post: jest.SpyInstance;

beforeEach(async () => {
  process.env.BACKEND_URL = 'https://adpulse.example.test';
  process.env.SHOPIFY_CLIENT_ID = 'client';
  process.env.SHOPIFY_CLIENT_SECRET = 'shopify-app-secret';
  await prisma.user.create({ data: { id: 'owner', name: 'Owner', email: 'owner@example.com' } });
  await prisma.workspace.create({ data: { id: 'w1', name: 'Shop', ownerUserId: 'owner' } });
  await prisma.paymentIntegration.create({
    data: {
      id: 'shopify-1', userId: 'owner', workspaceId: 'w1', provider: 'SHOPIFY', status: 'CONNECTED', externalAccountId: shop,
      encryptedApiKey: secret('old-access'), encryptedRefreshToken: secret('old-refresh'), tokenExpiresAt: new Date(Date.now() - 1_000),
    },
  });
  post = jest.spyOn(providerAxios, 'post');
});
afterEach(() => jest.restoreAllMocks());

const row = () => prisma.paymentIntegration.findUniqueOrThrow({ where: { id: 'shopify-1' } });
const answer = { data: { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 } };

describe('Shopify access tokens that expire', () => {
  it('refreshes once for parallel callers and stores both new tokens', async () => {
    post.mockImplementation(async () => { await new Promise((resolve) => { setTimeout(resolve, 100); }); return answer; });
    expect(await Promise.all(Array.from({ length: 5 }, () => getShopifyAccessToken('shopify-1', shop)))).toEqual(Array(5).fill('new-access'));
    expect(post).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(post.mock.calls[0]![1]).get('refresh_token')).toBe('old-refresh');
    const stored = await row();
    expect(tokenEncryptionService.decrypt(stored.encryptedRefreshToken)).toBe('new-refresh');
    expect(stored.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 3_000_000);
  });

  it('asks for a reconnect when the refresh token is refused, but not when Shopify is down', async () => {
    post.mockRejectedValueOnce(Object.assign(new Error('down'), { isAxiosError: true, response: { status: 503 } }));
    await expect(getShopifyAccessToken('shopify-1', shop)).rejects.toThrow('down');
    expect((await row()).status).toBe('CONNECTED');
    post.mockRejectedValueOnce(Object.assign(new Error('refused'), { isAxiosError: true, response: { status: 400 } }));
    await expect(getShopifyAccessToken('shopify-1', shop)).rejects.toThrow(/[Rr]econnect/);
    expect((await row()).status).toBe('RECONNECT_REQUIRED');
  });

  it('never writes a token back into a store that was disconnected during the refresh', async () => {
    post.mockImplementation(async () => {
      await shopifyPaymentService.disconnect({ userId: 'owner', workspaceId: 'w1' });
      return answer;
    });
    jest.spyOn(providerAxios, 'delete').mockResolvedValue({ data: {} } as never);
    await expect(getShopifyAccessToken('shopify-1', shop)).rejects.toThrow(/[Rr]econnect/);
    expect(await row()).toMatchObject({ status: 'DISCONNECTED', encryptedApiKey: null, encryptedRefreshToken: null });
  });

  it('keeps a token of an earlier release, which has no end date', async () => {
    await prisma.paymentIntegration.update({ where: { id: 'shopify-1' }, data: { tokenExpiresAt: null, encryptedRefreshToken: null } });
    expect(await getShopifyAccessToken('shopify-1', shop)).toBe('old-access');
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Shopify compliance webhooks', () => {
  const send = (topic: string, payload: object, key = 'shopify-app-secret') => {
    const body = JSON.stringify({ shop_domain: shop, ...payload });
    return request(app).post(url).set('Content-Type', 'application/json').set('X-Shopify-Topic', topic)
      .set('X-Shopify-Hmac-Sha256', crypto.createHmac('sha256', key).update(body).digest('base64')).send(body);
  };

  const scope = { userId: 'owner', workspaceId: 'w1' };
  const order = (id: number, customerId: number | undefined, email: string) => ({
    id, email, currency: 'EUR', total_price: '20.00', financial_status: 'paid',
    created_at: new Date().toISOString(),
    customer: { id: customerId, email, first_name: 'Synthetic', phone: '+15551234567' },
    landing_site: '/shop?utm_source=google&utm_campaign=lifecycle',
  });

  async function importOrders(...orders: ReturnType<typeof order>[]) {
    await prisma.paymentIntegration.update({
      where: { workspaceId_provider: { workspaceId: scope.workspaceId, provider: 'SHOPIFY' } },
      data: { tokenExpiresAt: null },
    });
    jest.spyOn(providerAxios, 'get').mockResolvedValue({ data: { orders }, headers: {} });
    return shopifyPaymentService.syncRecent(scope);
  }

  it('keeps the active store and credentials when a different authorization is abandoned', async () => {
    process.env.BACKEND_URL = 'https://adpulse.example.test';
    const before = await row();
    await shopifyPaymentService.startOAuth(scope, { shop: 'next.myshopify.com', redirectUri: 'https://adpulse.example.test/callback' });
    expect(await row()).toMatchObject({
      externalAccountId: before.externalAccountId, status: 'CONNECTED', encryptedApiKey: before.encryptedApiKey,
    });
  });

  function callback(state: string, domain = shop) {
    const params = { code: 'fixture-code', state, shop: domain, timestamp: String(Math.floor(Date.now() / 1000)) };
    const message = Object.entries(params).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => `${key}=${value}`).join('&');
    return { ...params, hmac: crypto.createHmac('sha256', 'shopify-app-secret').update(message).digest('hex') };
  }

  const start = (domain = shop) => shopifyPaymentService.startOAuth(scope, { shop: domain, redirectUri: 'https://adpulse.example.test/callback' });

  it('rejects expired, consumed and superseded attempts and does not let a delayed failure alter a successful connection', async () => {
    const canceled = await start();
    const expired = await start();
    await expect(shopifyPaymentService.completeOAuth(scope, callback(canceled.state))).rejects.toThrow('state');
    await prisma.paymentIntegration.update({ where: { id: 'shopify-1' }, data: { pendingExpiresAt: new Date(0) } });
    await expect(shopifyPaymentService.completeOAuth(scope, callback(expired.state))).rejects.toThrow('expired');
    expect(post).not.toHaveBeenCalled();

    const delayed = await start();
    let failExchange!: () => void;
    let exchangeStarted!: () => void;
    const exchanging = new Promise<void>((resolve) => { exchangeStarted = resolve; });
    post.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      failExchange = () => reject(new Error('old exchange failed'));
      exchangeStarted();
    }));
    const old = shopifyPaymentService.completeOAuth(scope, callback(delayed.state));
    const oldFailure = expect(old).rejects.toThrow('old exchange failed');
    await exchanging;
    await expect(shopifyPaymentService.completeOAuth(scope, callback(delayed.state))).rejects.toThrow('superseded');
    const winner = await start();
    let webhookSequence = 0;
    post.mockImplementation(async (url: string) => url.endsWith('access_token') ? answer : { data: { webhook: { id: ++webhookSequence } } });
    jest.spyOn(providerAxios, 'get').mockImplementation(async (url: string) => url.endsWith('/shop.json')
      ? { data: { shop: { name: 'Fixture Store', myshopify_domain: shop } } } : { data: { orders: [] } });
    jest.spyOn(providerAxios, 'delete').mockResolvedValue({ data: {} } as never);
    await shopifyPaymentService.completeOAuth(scope, callback(winner.state));
    failExchange();
    await oldFailure;
    expect(await row()).toMatchObject({ status: 'CONNECTED', generation: 1, pendingAuthorization: null, accountName: 'Fixture Store' });

    const replacement = await start('next.myshopify.com');
    await expect(shopifyPaymentService.completeOAuth(scope, callback(replacement.state, 'next.myshopify.com'))).rejects.toThrow('previous store data');
    await send('shop/redact', {}, 'shopify-app-secret').expect(200);
    expect(await prisma.adPulseDeletionRecord.count({ where: { subjectId: scope.workspaceId, provider: 'shopify' } })).toBe(1);
    expect(await row()).toMatchObject({ externalAccountId: shop, status: 'CONNECTED' });

    await send('customers/redact', { customer: { id: 7 } }).expect(200);
    await shopifyPaymentService.disconnect(scope);
    await purgeProviderData(scope.workspaceId, findProviderPolicy('shopify')!);
    const next = await start('next.myshopify.com');
    await shopifyPaymentService.completeOAuth(scope, callback(next.state, 'next.myshopify.com'));
    await importOrders(order(11, 7, 'different-store@shop.test'));
    const countBeforeNotice = await prisma.adPulseDeletionRecord.count();
    await send('shop/redact', {}, 'shopify-app-secret').expect(200);
    expect(await prisma.adPulseDeletionRecord.count()).toBe(countBeforeNotice);
    expect(await prisma.paymentIntegration.findFirst({ where: scope })).toMatchObject({
      externalAccountId: 'next.myshopify.com', status: 'CONNECTED',
    });
    expect(await prisma.paymentRecord.findFirstOrThrow({ where: scope })).toMatchObject({
      customerEmail: 'different-store@shop.test', externalCustomerId: '7',
    });
  });

  it.each([{ id: 7 }, { email: 'delayed@shop.test' }])(
    'honors a customer notice with %j delivered between purge and same-store reauthorization',
    async (customer) => {
      await importOrders(order(11, 7, 'delayed@shop.test'));
      await shopifyPaymentService.disconnect(scope);
      await purgeProviderData(scope.workspaceId, findProviderPolicy('shopify')!);
      expect(await prisma.paymentIntegration.count({ where: scope })).toBe(0);
      await send('customers/redact', { customer, orders_to_redact: [] }).expect(200);

      let webhookSequence = 0;
      post.mockImplementation(async (url: string) => url.endsWith('access_token') ? answer : { data: { webhook: { id: ++webhookSequence } } });
      jest.spyOn(providerAxios, 'get').mockImplementation(async (url: string) => url.endsWith('/shop.json')
        ? { data: { shop: { name: 'Fixture Store', myshopify_domain: shop } } }
        : { data: { orders: [order(11, 7, 'delayed@shop.test'), order(12, 8, 'control@shop.test')] } });
      const authorization = await start();
      await shopifyPaymentService.completeOAuth(scope, callback(authorization.state));
      expect(await prisma.paymentRecord.findMany({ where: scope, orderBy: { externalPaymentId: 'asc' } })).toMatchObject([
        { externalPaymentId: '11', customerEmail: null, shopifyRedactedAt: expect.any(Date) },
        { externalPaymentId: '12', customerEmail: 'control@shop.test', shopifyRedactedAt: null },
      ]);
      await importOrders(order(13, 7, 'changed@shop.test'));
      expect(await prisma.paymentRecord.findFirstOrThrow({ where: { ...scope, externalPaymentId: '13' } }))
        .toMatchObject({ customerEmail: null, externalCustomerId: null, shopifyRedactedAt: expect.any(Date) });
    },
  );

  it('honors a signed email-only notice while an order page is pending and erases older orders for the resolved ID', async () => {
    const purchase = order(11, 7, 'target@shop.test');
    const target = { ...purchase, refunds: [{ id: 100, order_id: 11, note: 'Private refund note', created_at: purchase.created_at,
      transactions: [{ id: 101, amount: '5.00', currency: 'EUR', kind: 'refund', status: 'success' }],
    }] };
    const historical = order(12, 7, 'old-address@shop.test');
    // Sharing a checkout phone can merge attribution profiles without making the buyers the same customer.
    const control = order(13, 8, 'control@shop.test');
    await importOrders(historical, control);
    const before = await prisma.paymentRecord.findFirstOrThrow({
      where: { ...scope, externalPaymentId: '12' }, include: { shopifyPurchase: true },
    });
    const neighbor = await prisma.paymentRecord.findFirstOrThrow({
      where: { ...scope, externalPaymentId: '13' }, include: { shopifyPurchase: true },
    });
    expect(before.shopifyPurchase?.profileId).toBe(neighbor.shopifyPurchase?.profileId);
    const purchaseId = before.shopifyPurchaseId!;
    const event = await prisma.adPulseEvent.findFirstOrThrow({ where: { purchaseId } });
    const notice = { customer: { email: ' TARGET@shop.test ' }, orders_to_redact: [] };
    const get = jest.spyOn(providerAxios, 'get').mockImplementationOnce(async () => {
      await send('customers/redact', notice).expect(200);
      await send('customers/data_request', { customer: { id: 7, email: target.email }, data_request: { id: 97 } }).expect(200);
      return { data: { orders: [target, control] }, headers: {} };
    });
    await shopifyPaymentService.syncRecent(scope);
    expect(get).toHaveBeenCalled();
    await send('customers/redact', notice).expect(200);
    // The same order can later arrive without its customer ID and with a different contact.
    const replay = { ...order(11, undefined, 'replacement@shop.test'), refunds: target.refunds };
    const later = order(14, 7, 'new-address@shop.test');
    await importOrders(replay, later, historical, control);
    await importOrders(replay, later, historical, control);

    // Inspect the persisted purchase and ledger independently of the sync result.
    const persisted = await prisma.$queryRaw`
      SELECT r."externalPaymentId" AS "orderId", r.amount::numeric(21,2)::text AS amount, r.currency,
        r."customerEmail", r."externalCustomerId", r."personId", r."rawPayload",
        p.email AS "purchaseEmail", p."rawPayload" AS "purchasePayload", p."personId" AS "purchasePerson",
        p."attributedTouchId", p.amount::numeric(21,2)::text AS "purchaseAmount",
        (SELECT count(*)::int FROM "AdPulseEvent" e WHERE e."purchaseId" = p.id) AS events
      FROM "PaymentRecord" r JOIN "AdPulsePurchase" p ON p.id = r."shopifyPurchaseId"
      WHERE r."workspaceId" = ${scope.workspaceId} AND r."externalPaymentId" IN ('11','12','14')
      ORDER BY r."externalPaymentId"`;
    expect(persisted).toEqual(['11', '12', '14'].map((orderId) => ({
      orderId, amount: '20.00', purchaseAmount: '20.00', currency: 'EUR',
      customerEmail: null, externalCustomerId: null, personId: null, rawPayload: null,
      purchaseEmail: null, purchasePayload: null, purchasePerson: null, attributedTouchId: null, events: 0,
    })));
    expect(await prisma.adPulseEvent.findUnique({ where: { id: event.id } })).toBeNull();
    expect(await prisma.personIdentity.count({ where: { workspaceId: scope.workspaceId, providerUserId: '7' } })).toBe(0);
    expect(await prisma.adPulseExternalIdentity.count({ where: {
      workspaceId: scope.workspaceId, type: 'shopify_customer_id', value: scopeTenantValue(scope.userId, '7'),
    } })).toBe(0);
    expect(await prisma.paymentRecord.findUnique({ where: { id: neighbor.id } })).toMatchObject({
      customerEmail: control.email, externalCustomerId: '8', personId: neighbor.personId,
    });
    expect(await prisma.adPulseEvent.count({ where: { purchaseId: neighbor.shopifyPurchaseId } })).toBeGreaterThan(0);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: scope });
    expect(refund.amount.toString()).toBe('5');
    expect(refund).toMatchObject({ currency: 'EUR', state: 'SETTLED', personId: null, rawPayload: null, metadata: null, reason: null });
    expect(await prisma.paymentWebhookEvent.findFirstOrThrow({ where: { eventType: 'customers/data_request' } }))
      .toMatchObject({ status: 'REDACTED', payload: null });
  });

  it('carries a guest contact-only erasure to the ID later observed on that order', async () => {
    const guest = order(11, undefined, 'guest@shop.test');
    await importOrders(guest);
    const previous = await prisma.paymentRecord.findFirstOrThrow({ where: scope });
    expect(await prisma.adPulseEvent.count({ where: { purchaseId: previous.shopifyPurchaseId } })).toBeGreaterThan(0);
    await send('customers/redact', { customer: { phone: '001 555 123 4567' } }).expect(200);
    // Neither the old email nor the old phone is available when Shopify supplies the ID.
    const associated = order(11, 7, 'changed@shop.test');
    associated.customer.phone = '+15551239999';
    const later = { ...associated, id: 12 };
    await importOrders(associated, later);
    expect(await prisma.paymentRecord.findMany({ where: scope })).toMatchObject(Array.from({ length: 2 }, () => ({
      externalCustomerId: null, customerEmail: null, personId: null, shopifyRedactedAt: expect.any(Date),
    })));
    expect(await prisma.adPulsePurchase.findUnique({ where: { id: previous.shopifyPurchaseId! } }))
      .toMatchObject({ email: null, rawPayload: null, personId: null });
    expect(await prisma.adPulseExternalIdentity.count()).toBe(0);
    expect(await prisma.adPulseEvent.count()).toBe(0);
  });

  it('carries a redaction through an unpaid observation before a later capture without contact details', async () => {
    const first = order(11, 7, 'target@shop.test');
    await send('customers/redact', { customer: { email: first.email } }).expect(200);
    await importOrders({ ...first, financial_status: 'pending' });
    expect(await prisma.paymentRecord.count()).toBe(0);
    await importOrders(order(12, 7, 'changed@shop.test'));
    expect(await prisma.paymentRecord.findFirstOrThrow({ where: scope })).toMatchObject({
      customerEmail: null, personId: null, externalCustomerId: null, rawPayload: null,
    });
  });

  it('clears a refund received before the contact-only erasure could be associated with its order', async () => {
    const guest = order(11, undefined, 'guest@shop.test');
    await send('customers/redact', { customer: { email: guest.email } }).expect(200);
    await prisma.paymentIntegration.update({ where: { id: 'shopify-1' }, data: {
      encryptedWebhookSecret: secret('fixture-webhook'), tokenExpiresAt: null,
    } });
    jest.spyOn(providerAxios, 'get').mockResolvedValue({ data: {} });
    const rawBody = JSON.stringify({ id: 100, order_id: 11, email: guest.email, created_at: guest.created_at,
      transactions: [{ id: 101, amount: '5.00', currency: 'EUR', kind: 'refund', status: 'success' }],
    });
    const signature = crypto.createHmac('sha256', 'fixture-webhook').update(rawBody).digest('base64');
    await shopifyPaymentService.handleWebhook('shopify-1', { rawBody, signature, topic: 'refunds/create', shopDomain: shop });
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: scope });
    expect(refund.rawPayload).toMatchObject({ email: guest.email });
    await importOrders(guest);
    expect(await prisma.paymentRefund.findUnique({ where: { id: refund.id } })).toMatchObject({
      currency: 'EUR', state: 'SETTLED', personId: null, rawPayload: null, metadata: null, reason: null,
    });
    expect(await prisma.paymentRecord.findFirstOrThrow({ where: scope })).toMatchObject({
      customerEmail: null, rawPayload: null, personId: null, shopifyPurchaseId: expect.any(String),
    });
  });

  it('repairs a historical partial erasure by replaying the authentic email-only notice', async () => {
    const historical = order(11, 7, 'old@shop.test');
    const sibling = order(12, 7, 'changed@shop.test');
    await importOrders(historical, sibling);
    const original = await prisma.paymentRecord.findFirstOrThrow({ where: { ...scope, externalPaymentId: '11' } });
    expect(await prisma.adPulseEvent.count({ where: { purchaseId: original.shopifyPurchaseId } })).toBeGreaterThan(0);
    await prisma.adPulsePurchase.update({ where: { id: original.shopifyPurchaseId! }, data: {
      externalId: scopeTenantValue(scope.userId, 'gid://shopify/Order/11'), provider: 'shopify',
    } });
    await prisma.paymentRecord.update({ where: { id: original.id }, data: {
      customerEmail: null, externalCustomerId: null, shopifyPurchaseId: null, rawPayload: Prisma.DbNull,
    } });
    const notice = { customer: { email: historical.email } };
    await send('customers/redact', notice).expect(200);
    await send('customers/redact', notice).expect(200);
    await importOrders(historical, sibling, order(13, 7, 'another@shop.test'));
    expect(await prisma.paymentRecord.findUnique({ where: { id: original.id } })).toMatchObject({
      shopifyPurchaseId: original.shopifyPurchaseId,
    });
    expect(await prisma.adPulsePurchase.findMany()).toMatchObject(Array.from({ length: 3 }, () => ({
      email: null, personId: null, rawPayload: null, attributedTouchId: null,
    })));
    expect(await prisma.adPulseEvent.count()).toBe(0);
    expect(await prisma.personIdentity.count()).toBe(0);
    expect(await prisma.adPulseExternalIdentity.count()).toBe(0);
  });

  it('erases an imported guest checkout when a later order response reveals a redacted customer ID', async () => {
    const guest = order(11, 7, 'guest@shop.test');
    await importOrders(order(11, undefined, 'guest@shop.test'));
    await send('customers/redact', { customer: { id: 7 } }).expect(200);
    expect(await prisma.adPulsePurchase.findFirst()).toMatchObject({ email: 'guest@shop.test' });
    await importOrders(guest);
    expect(await prisma.adPulsePurchase.findFirst()).toMatchObject({ email: null, rawPayload: null, personId: null });
    expect(await prisma.personIdentity.count()).toBe(0);
    expect(await prisma.adPulseExternalIdentity.count()).toBe(0);
  });

  it('cleans up registrations from a callback superseded by disconnect', async () => {
    const auth = await start();
    let release!: () => void;
    let atRegistration!: () => void;
    const registering = new Promise<void>((resolve) => { atRegistration = resolve; });
    post.mockResolvedValueOnce(answer);
    post.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ data: { webhook: { id: 101 } } });
      atRegistration();
    }));
    post.mockImplementation(async () => ({ data: { webhook: { id: 102 + post.mock.calls.length } } }));
    jest.spyOn(providerAxios, 'get').mockResolvedValue({ data: { shop: { name: 'Fixture Store' } } } as never);
    const deleted = jest.spyOn(providerAxios, 'delete').mockResolvedValue({ data: {} } as never);
    const completion = shopifyPaymentService.completeOAuth(scope, callback(auth.state));
    const rejected = expect(completion).rejects.toThrow('superseded');
    await registering;
    await shopifyPaymentService.disconnect(scope);
    release();
    await rejected;
    expect(await row()).toMatchObject({ status: 'DISCONNECTED', pendingAuthorization: null, encryptedApiKey: null });
    expect(deleted).toHaveBeenCalledWith(expect.stringContaining('/webhooks/101.json'), expect.anything());
  });

  it('does not import a provider page that returns after disconnect', async () => {
    await prisma.paymentIntegration.update({ where: { id: 'shopify-1' }, data: { tokenExpiresAt: null } });
    jest.spyOn(providerAxios, 'get').mockImplementation(async () => {
      await shopifyPaymentService.disconnect(scope);
      return { data: { orders: [order(11, 7, 'ada@shop.test')] }, headers: {} };
    });
    await shopifyPaymentService.syncRecent(scope).catch(() => undefined);
    expect(await prisma.paymentRecord.count()).toBe(0);
    expect(await prisma.adPulsePurchase.count()).toBe(0);
  });

  it('retains the order key if redaction arrives before the provider page, including 64-bit Shopify IDs', async () => {
    await prisma.paymentIntegration.update({ where: { id: 'shopify-1' }, data: { tokenExpiresAt: null } });
    const exactId = '9007199254740993';
    const data = JSON.stringify({ orders: [order(11, 7, 'delayed@shop.test')] }).replace('"id":11', `"id":${exactId}`);
    const raw = `{"shop_domain":"${shop}","customer":{"id":7},"orders_to_redact":[${exactId}]}`;
    jest.spyOn(providerAxios, 'get').mockImplementation(async (_url, config) => {
      await request(app).post(url).set('Content-Type', 'application/json').set('X-Shopify-Topic', 'customers/redact')
        .set('X-Shopify-Hmac-Sha256', crypto.createHmac('sha256', 'shopify-app-secret').update(raw).digest('base64'))
        .send(raw).expect(200);
      const transform = config?.transformResponse;
      if (!Array.isArray(transform) || !transform[0]) throw new Error('Missing Shopify JSON transform');
      const parse = transform[0] as unknown as (raw: string) => unknown;
      return { data: parse(data), headers: {} };
    });
    await shopifyPaymentService.syncRecent(scope);
    expect(await prisma.paymentRecord.findFirst()).toMatchObject({
      externalPaymentId: exactId, shopifyRedactedAt: expect.any(Date), customerEmail: null, externalCustomerId: null, rawPayload: null,
    });
    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.adPulsePurchase.findFirst()).toMatchObject({ email: null });
  });

  it('answers 401 to a wrong or missing signature and changes nothing', async () => {
    await send('shop/redact', {}, 'other-secret').expect(401);
    await request(app).post(url).set('X-Shopify-Topic', 'shop/redact').send({ shop_domain: shop }).expect(401);
    expect(await prisma.adPulseDeletionRecord.count()).toBe(0);
  });

  it('imports, attributes, redacts and replays Shopify data without removing independently observed contacts', async () => {
    const second = { ...scope, workspaceId: 'w2' };
    await prisma.workspace.create({ data: { id: second.workspaceId, ownerUserId: scope.userId, name: 'Other' } });
    await prisma.paymentIntegration.create({
      data: { ...second, provider: 'SHOPIFY', status: 'CONNECTED', externalAccountId: 'other.myshopify.com', encryptedApiKey: secret('other-access') },
    });
    const independent = await adPulseEventStoreService.recordAttributionTouch({
      tenantId: scope.userId, workspaceId: scope.workspaceId, email: 'ada@shop.test',
      sourceApp: 'express', sourceType: 'website', sourcePlatform: 'web', source: 'newsletter',
      campaign: 'independent-campaign', occurredAt: new Date(Date.now() - 3_600_000),
    });
    const { person: independentlyKnown } = await identityResolutionService.resolvePerson({
      projectId: scope.userId, workspaceId: scope.workspaceId, provider: 'email',
      externalId: 'independent-contact', email: 'ada@shop.test', displayName: 'Independent name',
    });
    const ada = order(11, 7, 'ada@shop.test');
    const bob = order(12, 8, 'bob@shop.test');
    const guest = { ...order(13, 9, 'guest@shop.test'), customer: { id: 9, email: 'guest@shop.test', first_name: 'Guest', phone: '+15551239999' } };
    const refunded = {
      ...ada, refunds: [{ id: 100, order_id: 11, note: 'Ada refund', created_at: ada.created_at,
        transactions: [{ id: 101, amount: '5.00', currency: 'EUR', kind: 'refund', status: 'success' }] }],
    };
    await importOrders(refunded, bob, guest);
    jest.spyOn(providerAxios, 'get').mockResolvedValue({ data: { orders: [refunded] }, headers: {} });
    await shopifyPaymentService.syncRecent(second);

    const main = await prisma.paymentRecord.findFirstOrThrow({ where: { ...scope, externalPaymentId: '11' }, include: { shopifyPurchase: true } });
    const neighbor = await prisma.paymentRecord.findFirstOrThrow({ where: { ...scope, externalPaymentId: '12' }, include: { shopifyPurchase: true } });
    const historical = await prisma.paymentRecord.findFirstOrThrow({ where: { ...scope, externalPaymentId: '13' } });
    expect(main.shopifyPurchase?.profileId).toBe(neighbor.shopifyPurchase?.profileId);
    expect(main.personId).toBe(independentlyKnown.id);
    // Convert an actual ingestion graph to the historical lower-case provider and owner-scoped key.
    await prisma.adPulsePurchase.update({
      where: { id: historical.shopifyPurchaseId! }, data: { provider: 'shopify', externalId: scopeTenantValue(scope.userId, '13') },
    });
    await prisma.paymentRecord.update({ where: { id: historical.id }, data: { shopifyPurchaseId: null, externalCustomerId: null, customerEmail: null, customerName: null, rawPayload: Prisma.DbNull, metadata: Prisma.DbNull } });

    await canonicalAttributionService.processPendingConversions({ projectId: scope.userId, workspaceId: scope.workspaceId });
    const conversionEvent = await prisma.adPulseEvent.findFirstOrThrow({ where: { purchaseId: main.shopifyPurchaseId } });
    expect(await prisma.attributedConversion.count({ where: { conversionEventId: conversionEvent.id } })).toBeGreaterThan(0);
    const date = new Date().toISOString().slice(0, 10);
    const cash = () => loadAttributedRevenueCredits({
      scope, range: { start: date, end: date }, targetCurrency: 'EUR',
      fxRateService: { getRates: async () => new Map() },
    });
    expect((await cash()).credits).toHaveLength(3);
    await send('customers/data_request', { customer: { id: 7 }, orders_requested: [11], data_request: { id: 96 } }).expect(200);
    const payload = { customer: { id: 7, email: 'ADA@shop.test' }, orders_to_redact: [11] };
    await send('customers/redact', payload).expect(200);
    await send('customers/redact', payload).expect(200);
    await send('customers/redact', { customer: { id: 'gid://shopify/Customer/9' } }).expect(200);

    expect(await prisma.paymentRecord.findUnique({ where: { id: main.id } })).toMatchObject({
      customerEmail: null, customerName: null, externalCustomerId: null, personId: null, rawPayload: null, currency: 'EUR',
    });
    expect(main.amount.toString()).toBe('20');
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { workspaceId: scope.workspaceId } });
    expect(refund).toMatchObject({ personId: null, rawPayload: null, reason: null, state: 'SETTLED' });
    expect(refund.amount.toString()).toBe('5');
    expect(await prisma.adPulsePurchase.findUnique({ where: { id: historical.shopifyPurchaseId! } })).toMatchObject({ email: null });
    expect(await prisma.adPulsePurchase.findUnique({ where: { id: main.shopifyPurchaseId! } })).toMatchObject({
      email: null, personId: null, userId: null, rawPayload: null, metadata: null, attributedTouchId: null,
    });
    expect(await prisma.adPulseEvent.count({ where: { purchaseId: main.shopifyPurchaseId } })).toBe(0);
    expect(await prisma.attributedConversion.count({ where: { conversionEventId: conversionEvent.id } })).toBe(0);
    expect(await prisma.paymentWebhookEvent.findFirst({ where: { eventType: 'customers/data_request' } }))
      .toMatchObject({ status: 'REDACTED', payload: null });
    expect(await prisma.adPulseAttributionTouch.findUnique({ where: { id: independent!.id } })).toMatchObject({ campaign: 'independent-campaign' });
    expect(await prisma.personIdentity.count({ where: { workspaceId: scope.workspaceId, provider: 'shopify', providerUserId: { in: ['7', '9'] } } })).toBe(0);
    expect(await prisma.personIdentity.count({ where: { workspaceId: scope.workspaceId, provider: 'email', email: 'ada@shop.test' } })).toBe(1);

    expect((await cash()).credits.reduce((sum, credit) => sum.plus(credit.revenue ?? 0), new Prisma.Decimal(0)).toFixed()).toBe('60');
    expect((await cash()).credits.filter((credit) => credit.unassignedReason === 'notAttributed')).toHaveLength(2);
    const identities = await prisma.adPulseExternalIdentity.findMany({ where: { workspaceId: scope.workspaceId } });
    expect(identities).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'email', value: scopeTenantValue(scope.userId, 'ada@shop.test'), sources: ['independent'] }),
      expect.objectContaining({ type: 'phone', value: scopeTenantValue(scope.userId, '+15551234567') }),
    ]));
    expect(identities).not.toEqual(expect.arrayContaining([expect.objectContaining({ type: 'phone', value: scopeTenantValue(scope.userId, '+15551239999') })]));
    expect(identities.filter(({ type }) => type === 'shopify_customer_id').map(({ value }) => value)).toEqual([scopeTenantValue(scope.userId, '8')]);

    await importOrders(refunded, bob, guest, order(14, 7, 'changed@shop.test'));
    expect(await prisma.adPulsePurchase.count({ where: { workspaceId: scope.workspaceId } })).toBe(4);
    expect(await prisma.paymentRecord.findMany({
      where: { ...scope, externalPaymentId: { in: ['11', '13', '14'] } },
    })).toMatchObject(Array.from({ length: 3 }, () => ({ customerEmail: null, personId: null, rawPayload: null })));
    expect(await prisma.paymentRecord.findUnique({ where: { id: neighbor.id } })).toMatchObject({ customerEmail: 'bob@shop.test' });
    expect(await prisma.paymentRecord.findFirst({ where: second })).toMatchObject({ customerEmail: 'ada@shop.test' });

    await shopifyPaymentService.disconnect(scope);
    expect(await purgeProviderData(scope.workspaceId, findProviderPolicy('shopify')!)).toMatchObject({ outcome: 'deleted' });
    expect(await prisma.adPulseExternalIdentity.findMany({ where: { workspaceId: scope.workspaceId } })).toMatchObject([
      { type: 'email', value: scopeTenantValue(scope.userId, 'ada@shop.test'), sources: ['independent'] },
    ]);
    expect(await prisma.shopifyRedaction.count({ where: { workspaceId: scope.workspaceId } })).toBeGreaterThan(0);
    await deleteWorkspace(scope.workspaceId, scope.userId);
    await purgeWorkspace(scope.workspaceId);
    expect(await prisma.shopifyRedaction.count({ where: { workspaceId: scope.workspaceId } })).toBe(0);
    expect(await prisma.paymentRecord.findFirst({ where: second })).toMatchObject({ customerEmail: 'ada@shop.test' });
  });

  it('schedules the store deletion with its 30-day deadline, and records a data request without personal data', async () => {
    await send('shop/redact', {}).expect(200);
    const record = await prisma.adPulseDeletionRecord.findFirstOrThrow();
    expect(record).toMatchObject({ kind: 'PROVIDER', subjectId: 'w1', provider: 'shopify', reason: 'provider_request' });
    expect(Math.round((record.dueAt!.getTime() - Date.now()) / 86_400_000)).toBe(30);

    const payload = { customer: { id: 7, email: 'ada@shop.test' }, orders_requested: [1], data_request: { id: 99 } };
    await send('customers/data_request', payload).expect(200);
    await send('customers/data_request', payload).expect(200);
    const events = await prisma.paymentWebhookEvent.findMany();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: 'ACTION_REQUIRED', payload: { customerId: '7', orderIds: ['1'], dataRequestId: '99' } });
    await send('unknown/topic', {}).expect(400);
  });
});
