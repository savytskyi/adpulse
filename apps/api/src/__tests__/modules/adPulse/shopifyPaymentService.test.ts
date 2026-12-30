import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
import crypto from 'node:crypto';
import axios from 'axios';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';
import { identityResolutionService } from '../../../modules/adPulse/events/identityResolutionService';
import { paymentConnectionsService } from '../../../modules/adPulse/payments/paymentConnectionsService';
import { shouldProcessPaymentWebhook } from '../../../modules/adPulse/payments/paymentWebhookSubscriptionAccess';
import { ShopifyPaymentService } from '../../../modules/adPulse/payments/shopifyPaymentService';
import { exchangeShopifyCode } from '../../../modules/adPulse/payments/shopifyAccessToken';
import { scheduleDisconnectPurge } from '../../../modules/adPulse/lifecycle/deletionLedger';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'fixture' }]),
    $executeRaw: jest.fn(),
    shopifyRedaction: { findMany: jest.fn().mockResolvedValue([]) },
    providerSyncCompletion: { createMany: jest.fn() },
    paymentIntegration: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    paymentRecord: {
      upsert: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
    },
    paymentRefund: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
    },
    paymentWebhookEvent: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    adPulsePurchase: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    },
  },
}));

jest.mock('../../../modules/adPulse/payments/paymentWebhookSubscriptionAccess', () => ({
  shouldProcessPaymentWebhook: jest.fn(),
  skippedPaymentWebhookResponse: (eventType?: string | null) => ({
    received: true,
    skipped: true,
    ...(eventType ? { eventType } : {}),
  }),
}));

jest.mock('axios');

jest.mock('../../../modules/adPulse/lifecycle/deletionLedger', () => ({
  findOpenProviderDeletion: jest.fn().mockResolvedValue(null),
  scheduleDisconnectPurge: jest.fn(),
}));

jest.mock('../../../modules/adPulse/payments/paymentConnectionsService', () => ({
  paymentConnectionsService: {
    getOverview: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordPurchase: jest.fn(),
    linkPurchaseToPerson: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/events/identityResolutionService', () => ({
  ...jest.requireActual('../../../modules/adPulse/events/identityResolutionService'),
  identityResolutionService: {
    resolvePerson: jest.fn(),
    recalculatePersonRevenue: jest.fn(),
  },
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedPaymentConnectionsService = paymentConnectionsService as jest.Mocked<typeof paymentConnectionsService>;
const mockedEventStore = adPulseEventStoreService as jest.Mocked<typeof adPulseEventStoreService>;
const mockedIdentityResolution = identityResolutionService as jest.Mocked<typeof identityResolutionService>;
const mockShouldProcessPaymentWebhook = shouldProcessPaymentWebhook as jest.MockedFunction<typeof shouldProcessPaymentWebhook>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildOAuthHmac(input: Record<string, string>, secret: string) {
  const message = Object.entries(input)
    .filter(([key]) => key !== 'hmac')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

function buildWebhookHmac(rawBody: string, secret: string) {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
}

describe('ShopifyPaymentService', () => {
  const originalEnv = { ...process.env };
  let service: ShopifyPaymentService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.paymentIntegration.updateMany.mockResolvedValue({ count: 1 });
    mockedAxios.get.mockReset();
    mockedAxios.post.mockReset();
    mockedAxios.delete.mockReset();
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      BACKEND_URL: 'https://api.example.com',
      AD_PULSE_TOKEN_ENCRYPTION_KEY: 'test-token-encryption-secret-32-chars',
      SHOPIFY_CLIENT_ID: 'shopify-client-id',
      SHOPIFY_CLIENT_SECRET: 'shopify-client-secret',
    };
    service = new ShopifyPaymentService();
    mockedPaymentConnectionsService.getOverview.mockResolvedValue({
      statuses: [
        { provider: 'shopify', label: 'Shopify', status: 'CONNECTED', isConfigured: true, accountName: 'Demo Store', lastSyncedAt: null, connectedAt: null, supportsSync: true },
      ],
    } as any);
    mockedEventStore.recordPurchase.mockResolvedValue({ id: 'purchase-1' } as any);
    mockedEventStore.linkPurchaseToPerson.mockResolvedValue(undefined as any);
    mockedIdentityResolution.resolvePerson.mockResolvedValue({ person: { id: 'person-1' } } as any);
    mockedIdentityResolution.recalculatePersonRevenue.mockResolvedValue(undefined as any);
    mockedPrisma.paymentRecord.update.mockResolvedValue({ id: 'payment-record-1' } as any);
    mockedPrisma.adPulsePurchase.update.mockResolvedValue({ id: 'purchase-1' } as any);
    mockedPrisma.paymentRefund.updateMany.mockResolvedValue({ count: 0 } as any);
    mockedPrisma.paymentWebhookEvent.updateMany.mockResolvedValue({ count: 1 } as any);
    mockedPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockedPrisma));
    mockShouldProcessPaymentWebhook.mockResolvedValue(true);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('starts Shopify OAuth with a normalized shop domain and pending state', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ id: 'shopify-int-1' } as any);

    const result = await service.startOAuth(scope, {
      shop: 'Demo-Store',
      redirectUri: 'https://app.example.com/app/integrations?platform=shopify',
    });

    expect(result.mode).toBe('oauth');
    expect(result.authUrl).toContain('https://demo-store.myshopify.com/admin/oauth/authorize?');
    expect(result.authUrl).toContain('client_id=shopify-client-id');
    expect(result.authUrl).toContain('read_orders%2Cread_customers%2Cread_products');
    expect(mockedPrisma.paymentIntegration.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'SHOPIFY',
        pendingShopDomain: 'demo-store.myshopify.com',
      }),
    }));
  });

  it('rejects a malformed Shopify credential response before it becomes a token', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: { access_token: { token: 'unexpected' } } } as never);
    await expect(exchangeShopifyCode('demo-store.myshopify.com', 'fixture-code'))
      .rejects.toThrow('Shopify did not return an access token');
  });

  it('completes Shopify OAuth, stores encrypted credentials, and registers webhooks', async () => {
    const oauthParams = {
      code: 'code-1',
      platform: 'shopify',
      state: 'state-1',
      shop: 'demo-store.myshopify.com',
      timestamp: '1712887200',
    };

    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'SHOPIFY',
      status: 'DISCONNECTED',
      accountName: 'demo-store.myshopify.com',
      connectedAt: null,
      generation: 0, pendingAuthorization: 'state-1', pendingShopDomain: 'demo-store.myshopify.com',
    } as any);
    mockedAxios.post
      .mockResolvedValueOnce({ data: { access_token: 'offline-token-1', refresh_token: 'refresh-token-1', expires_in: 3600, scope: 'read_orders,read_customers,read_products' } } as any)
      .mockResolvedValueOnce({ data: { webhook: { id: 'webhook-1' } } } as any)
      .mockResolvedValueOnce({ data: { webhook: { id: 'webhook-2' } } } as any)
      .mockResolvedValueOnce({ data: { webhook: { id: 'webhook-3' } } } as any)
      .mockResolvedValueOnce({ data: { webhook: { id: 'webhook-4' } } } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: { shop: { id: 123, name: 'Demo Store', myshopify_domain: 'demo-store.myshopify.com', currency: 'USD' } },
    } as any);
    mockedPrisma.paymentIntegration.update.mockResolvedValue({
      id: 'shopify-int-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      metadata: {},
    } as any);

    const result = await service.completeOAuth(scope, {
      ...oauthParams,
      hmac: buildOAuthHmac(oauthParams, 'shopify-client-secret'),
    });

    expect(mockedAxios.post).toHaveBeenNthCalledWith(1, 'https://demo-store.myshopify.com/admin/oauth/access_token',
      'client_id=shopify-client-id&client_secret=shopify-client-secret&code=code-1&expiring=1', expect.any(Object));
    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'shopify-int-1', generation: 0 }),
      data: expect.objectContaining({
        status: 'CONNECTED',
        accountName: 'Demo Store',
        encryptedApiKey: expect.any(String),
        encryptedRefreshToken: expect.any(String),
        tokenExpiresAt: expect.any(Date),
        encryptedWebhookSecret: expect.any(String),
      }),
    }));
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://demo-store.myshopify.com/admin/api/2026-10/webhooks.json',
      expect.objectContaining({ webhook: expect.objectContaining({ topic: 'orders/paid' }) }),
      expect.any(Object),
    );
    expect(result.statuses[0]).toEqual(expect.objectContaining({ provider: 'shopify' }));
  });

  it('syncs paid Shopify orders, refunds, attributed purchases, and identity links', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        orders: [
          {
            id: 1001,
            name: '#1001',
            order_number: 1001,
            email: 'buyer@example.com',
            currency: 'USD',
            total_price: '149.99',
            processed_at: '2026-04-10T12:00:00Z',
            financial_status: 'paid',
            landing_site: '/products/growth-course?utm_source=google&utm_medium=cpc&gclid=gclid-1&email=buyer%40example.com',
            referring_site: 'https://www.google.com/search?q=growth',
            note_attributes: [
              { name: 'utm_campaign', value: 'launch' },
              { name: 'ad_id', value: 'ad-1' },
            ],
            customer: { id: 501, first_name: 'Ada', last_name: 'Lovelace', email: 'buyer@example.com' },
            line_items: [{ id: 1, product_id: 200, variant_id: 300, title: 'Growth Course', variant_title: 'Pro' }],
            refunds: [
              {
                id: 7001,
                order_id: 1001,
                created_at: '2026-04-11T12:00:00Z',
                transactions: [{ id: 9001, kind: 'refund', status: 'success', amount: '20.00', currency: 'USD' }],
              },
            ],
          },
        ],
      },
      headers: {},
    } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-1',
      externalPaymentId: '1001',
      amount: 149.99,
      currency: 'USD',
      occurredAt: new Date('2026-04-10T12:00:00Z'),
    } as any);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue({ id: 'payment-record-1', personId: 'person-1' } as any);

    const result = await service.syncRecent(scope, 30);

    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'shopify',
        externalPaymentId: '1001',
        customerEmail: 'buyer@example.com',
        productName: 'Growth Course',
      }),
    }));
    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: 'shopify',
        externalRefundId: '1001:7001',
        amount: new MoneyDecimal(20),
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'SHOPIFY',
      externalId: '1001',
      amount: new MoneyDecimal(149.99),
      externalIdentities: expect.arrayContaining([
        expect.objectContaining({ type: 'shopify_customer_id', value: '501' }),
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'checkout_context',
        sourcePlatform: 'web',
        source: 'google',
        medium: 'cpc',
        campaign: 'launch',
        referrer: 'https://www.google.com/search?q=growth',
        landingPath: '/products/growth-course',
        landingUrl: '/products/growth-course?utm_source=google&utm_medium=cpc&gclid=gclid-1&email=buyer%40example.com',
        gclid: 'gclid-1',
        adId: 'ad-1',
        rawParams: expect.objectContaining({
          utm_source: 'google',
          utm_medium: 'cpc',
          utm_campaign: 'launch',
          gclid: 'gclid-1',
          ad_id: 'ad-1',
        }),
        metadata: expect.objectContaining({
          provider: 'shopify',
          shopifyOrderId: '1001',
        }),
      }),
    }), expect.any(Object));
    const attributionTouch = (mockedEventStore.recordPurchase.mock.calls[0]?.[0] as any).attributionTouch;
    expect(attributionTouch.rawParams).toEqual(expect.not.objectContaining({
      email: 'buyer@example.com',
    }));
    expect(mockedIdentityResolution.resolvePerson.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      provider: 'shopify',
      providerUserId: '501',
      email: 'buyer@example.com',
    }));
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 1,
      storedRefundCount: 1,
    }));
  });

  it('uses one transaction for Shopify order, refund, purchase, identity, and revenue writes', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'fixture' }]),
      $executeRaw: jest.fn(),
      shopifyRedaction: { findMany: jest.fn().mockResolvedValue([]) },
      paymentRecord: {
        upsert: jest.fn().mockResolvedValue({ id: 'payment-record-tx' }),
        findFirst: jest.fn().mockResolvedValue({ id: 'payment-record-tx', personId: 'person-1' }),
        update: jest.fn().mockResolvedValue({ id: 'payment-record-tx' }),
      },
      paymentRefund: {
        createMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockResolvedValue({ id: 'refund-tx' }),
      },
      adPulsePurchase: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({ id: 'purchase-1' }),
      },
    } as any;
    mockedPrisma.$transaction.mockImplementationOnce(async (callback: any) => callback(tx));
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        orders: [
          {
            id: 1002,
            name: '#1002',
            email: 'buyer2@example.com',
            currency: 'USD',
            total_price: '49.00',
            processed_at: '2026-04-12T12:00:00Z',
            financial_status: 'paid',
            customer: { id: 502, email: 'buyer2@example.com' },
            line_items: [{ id: 1, product_id: 200, variant_id: 300, title: 'Growth Course' }],
            refunds: [
              {
                id: 7002,
                order_id: 1002,
                created_at: '2026-04-13T12:00:00Z',
                transactions: [{ id: 9002, kind: 'refund', status: 'success', amount: '10.00', currency: 'USD' }],
              },
            ],
          },
        ],
      },
      headers: {},
    } as any);

    await service.syncRecent(scope, 30);

    expect(mockedPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(tx.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ externalPaymentId: '1002' }),
    }));
    expect(tx.paymentRefund.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { paymentRecordId: 'payment-record-tx', personId: 'person-1' },
    }));
    expect(tx.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ externalRefundId: '1002:7002', paymentRecordId: 'payment-record-tx' }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      externalId: '1002',
      provider: 'SHOPIFY',
    }), tx);
    expect(mockedIdentityResolution.resolvePerson).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'shopify',
      providerUserId: '502',
      email: 'buyer2@example.com',
    }), tx);
    expect(tx.paymentRecord.update).toHaveBeenCalledWith({
      where: { id: 'payment-record-tx' },
      data: { personId: 'person-1' },
    });
    expect(mockedEventStore.linkPurchaseToPerson).toHaveBeenCalledWith('workspace-1', 'purchase-1', 'person-1', tx);
    expect(mockedIdentityResolution.recalculatePersonRevenue).toHaveBeenCalledWith('user-1', 'workspace-1', 'person-1', tx);
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRefund.createMany).not.toHaveBeenCalled();
  });

  it('does not treat guest checkout email or phone as a Shopify customer id', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        orders: [
          {
            id: 1003,
            name: '#1003',
            email: 'guest@example.com',
            phone: '+15551234567',
            currency: 'USD',
            total_price: '25.00',
            processed_at: '2026-04-13T12:00:00Z',
            financial_status: 'paid',
            customer: null,
            line_items: [{ id: 1, title: 'Workshop Replay' }],
          },
        ],
      },
      headers: {},
    } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-guest',
      externalPaymentId: '1003',
      amount: 25,
      currency: 'USD',
      occurredAt: new Date('2026-04-13T12:00:00Z'),
    } as any);

    await service.syncRecent(scope, 30);

    const upsertInput = mockedPrisma.paymentRecord.upsert.mock.calls[0]?.[0] as any;
    expect(upsertInput.create).toEqual(expect.objectContaining({
      externalCustomerId: null,
      customerEmail: 'guest@example.com',
    }));

    const purchaseInput = mockedEventStore.recordPurchase.mock.calls[0]?.[0] as any;
    expect(purchaseInput.externalIdentities).toEqual(expect.arrayContaining([
      { type: 'shopify_order_id', value: '1003' },
      { type: 'phone', value: '+15551234567' },
    ]));
    expect(purchaseInput.externalIdentities).toEqual(expect.not.arrayContaining([
      expect.objectContaining({ type: 'shopify_customer_id' }),
    ]));
    expect(mockedIdentityResolution.resolvePerson.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      provider: 'shopify',
      providerUserId: null,
      email: 'guest@example.com',
      phone: '+15551234567',
    }));
  });

  it('skips Shopify orders that are not explicitly paid or refunded', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        orders: [
          {
            id: 1005,
            email: 'pending@example.com',
            currency: 'USD',
            total_price: '50.00',
            processed_at: '2026-04-15T12:00:00Z',
            financial_status: 'pending',
          },
          {
            id: 1006,
            email: 'missing-status@example.com',
            currency: 'USD',
            total_price: '60.00',
            processed_at: '2026-04-16T12:00:00Z',
          },
        ],
      },
      headers: {},
    } as any);

    const result = await service.syncRecent(scope, 30);

    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
    expect(mockedIdentityResolution.resolvePerson).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 0,
      storedRefundCount: 0,
    }));
  });

  it('stores refunded Shopify orders as gross payment plus refund while skipping voided orders', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        orders: [
          {
            id: 1007,
            email: 'refunded@example.com',
            currency: 'USD',
            total_price: '80.00',
            processed_at: '2026-04-17T12:00:00Z',
            financial_status: 'refunded',
            customer: { id: 507, email: 'refunded@example.com' },
            line_items: [{ id: 1, title: 'Refunded Course' }],
            refunds: [
              {
                id: 7007,
                order_id: 1007,
                created_at: '2026-04-18T12:00:00Z',
                transactions: [{ id: 9007, kind: 'refund', status: 'success', amount: '80.00', currency: 'USD' }],
              },
            ],
          },
          {
            id: 1008,
            email: 'voided@example.com',
            currency: 'USD',
            total_price: '70.00',
            processed_at: '2026-04-18T12:00:00Z',
            financial_status: 'voided',
            customer: { id: 508, email: 'voided@example.com' },
            line_items: [{ id: 1, title: 'Voided Course' }],
          },
        ],
      },
      headers: {},
    } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-refunded',
      externalPaymentId: '1007',
      amount: 80,
      currency: 'USD',
      occurredAt: new Date('2026-04-17T12:00:00Z'),
    } as any);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue({ id: 'payment-record-refunded', personId: 'person-1' } as any);

    const result = await service.syncRecent(scope, 30);

    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalPaymentId: '1007',
        amount: new MoneyDecimal(80),
        metadata: expect.objectContaining({
          normalizedFinancialStatus: 'REFUNDED',
        }),
      }),
    }));
    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalRefundId: '1007:7007',
        amount: new MoneyDecimal(80),
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledTimes(1);
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 1,
      storedRefundCount: 1,
    }));
  });

  it('follows the page link of Shopify to the last order page', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      ...scope, id: 'shopify-int-1', provider: 'SHOPIFY', status: 'CONNECTED', externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'), metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    const link = '<https://demo-store.myshopify.com/admin/api/2026-10/orders.json?limit=250&page_info=second>; rel="next"';
    mockedAxios.get
      .mockResolvedValueOnce({ data: { orders: [] }, headers: { link } } as any)
      .mockResolvedValueOnce({ data: { orders: [] }, headers: { link: link.replace('next', 'previous') } } as any);

    await service.syncRecent(scope, 30);

    // Shopify rejects any filter next to page_info.
    expect(mockedAxios.get.mock.calls.map(([, config]) => config!.params)).toEqual([
      expect.objectContaining({ status: 'any', limit: 250 }), { limit: 250, page_info: 'second' },
    ]);
  });

  it('verifies Shopify webhooks before processing order payloads', async () => {
    const order = {
      id: 1002,
      name: '#1002',
      email: 'buyer2@example.com',
      currency: 'EUR',
      total_price: '49.00',
      processed_at: '2026-04-12T12:00:00Z',
      financial_status: 'paid',
      customer: { id: 502, email: 'buyer2@example.com' },
    };
    const rawBody = JSON.stringify(order);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('shopify-client-secret'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-1', processedAt: null } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-1',
      externalPaymentId: '1002',
      amount: 49,
      currency: 'EUR',
      occurredAt: new Date('2026-04-12T12:00:00Z'),
    } as any);

    const result = await service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'orders/paid',
      webhookId: 'webhook-event-1',
      shopDomain: 'demo-store.myshopify.com',
    });

    expect(mockedPrisma.paymentWebhookEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: 'SHOPIFY',
        externalEventId: 'webhook-event-1',
        eventType: 'orders/paid',
      }),
    }));
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ externalPaymentId: '1002' }),
    }));
    expect(mockedPrisma.paymentWebhookEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        paymentIntegrationId: 'shopify-int-1',
        workspaceId: 'workspace-1',
        externalEventId: 'webhook-event-1',
        processingAttemptId: expect.any(String),
        processedAt: null,
      },
    }));
    expect(result).toEqual({ duplicate: false, received: true, eventType: 'orders/paid' });

    mockedPrisma.paymentWebhookEvent.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    }));
    mockedPrisma.paymentWebhookEvent.updateMany.mockResolvedValueOnce({ count: 0 } as any);
    mockedPrisma.paymentWebhookEvent.findUnique.mockResolvedValueOnce({ processedAt: new Date() } as any);

    const duplicateResult = await service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'orders/paid',
      webhookId: 'webhook-event-1',
      shopDomain: 'demo-store.myshopify.com',
    });

    expect(duplicateResult).toEqual({ duplicate: true, received: true });
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledTimes(1);
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.paymentWebhookEvent.findUnique).toHaveBeenCalled();

    await expect(service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: 'bad-signature',
      topic: 'orders/paid',
    })).rejects.toThrow('Invalid Shopify webhook signature');

    await expect(service.handleWebhook('shopify-int-1', {
      body: order,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'orders/paid',
    })).rejects.toThrow('Shopify webhook raw body is unavailable');
  });

  it('rejects Shopify payment webhooks for a different shop before storing events', async () => {
    const order = {
      id: 1003,
      name: '#1003',
      email: 'buyer3@example.com',
      currency: 'EUR',
      total_price: '59.00',
      processed_at: '2026-04-13T12:00:00Z',
      financial_status: 'paid',
      customer: { id: 503, email: 'buyer3@example.com' },
    };
    const rawBody = JSON.stringify(order);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('shopify-client-secret'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);

    await expect(service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'orders/paid',
      webhookId: 'webhook-event-mismatch',
      shopDomain: 'other-store.myshopify.com',
    })).rejects.toThrow('Shopify webhook shop domain does not match the connected store');

    expect(mockShouldProcessPaymentWebhook).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
  });

  it('requires Shopify webhooks to identify the source shop', async () => {
    const order = {
      id: 1003,
      currency: 'EUR',
      total_price: '59.00',
      financial_status: 'paid',
    };
    const rawBody = JSON.stringify(order);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('shopify-client-secret'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);

    await expect(service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'orders/paid',
      webhookId: 'webhook-event-missing-shop',
    })).rejects.toThrow('Shopify webhook shop domain is required');

    expect(mockShouldProcessPaymentWebhook).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
  });

  it('processes Shopify uninstall lifecycle webhooks even when payment data is gated', async () => {
    const rawBody = '{}';
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('shopify-client-secret'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-1', processedAt: null } as any);

    const result = await service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'app/uninstalled',
      webhookId: 'webhook-uninstall-1',
      shopDomain: 'demo-store.myshopify.com',
    });

    expect(mockShouldProcessPaymentWebhook).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentIntegration.update).toHaveBeenCalledWith({
      where: { id: 'shopify-int-1' },
      data: expect.objectContaining({ status: 'DISCONNECTED', generation: { increment: 1 },
        encryptedApiKey: null, encryptedRefreshToken: null, encryptedWebhookSecret: null, pendingAuthorization: null }),
    });
    expect(scheduleDisconnectPurge).toHaveBeenCalledWith(expect.anything(), 'workspace-1', expect.objectContaining({ key: 'shopify' }));
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(result).toEqual({ duplicate: false, received: true, eventType: 'app/uninstalled' });
  });

  it('rejects Shopify uninstall webhooks for a different shop before disconnecting', async () => {
    const rawBody = '{}';
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('shopify-client-secret'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);

    await expect(service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'app/uninstalled',
      webhookId: 'webhook-uninstall-mismatch',
      shopDomain: 'other-store.myshopify.com',
    })).rejects.toThrow('Shopify webhook shop domain does not match the connected store');

    expect(mockShouldProcessPaymentWebhook).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentIntegration.update).not.toHaveBeenCalled();
  });

  it('rejects signed Shopify webhooks with malformed JSON before storing the event', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('shopify-client-secret'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    const rawBody = '{"id":';

    await expect(service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'orders/paid',
      shopDomain: 'demo-store.myshopify.com',
    })).rejects.toThrow('Shopify webhook payload must be valid JSON');

    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
  });

  it('scopes fallback Shopify webhook event ids by topic when the webhook id header is missing', async () => {
    const order = {
      id: 1004,
      name: '#1004',
      email: 'buyer4@example.com',
      currency: 'USD',
      total_price: '75.00',
      processed_at: '2026-04-14T12:00:00Z',
      financial_status: 'paid',
      customer: { id: 504, email: 'buyer4@example.com' },
    };
    const rawBody = JSON.stringify(order);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'shopify-int-1',
      provider: 'SHOPIFY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Demo Store',
      externalAccountId: 'demo-store.myshopify.com',
      encryptedApiKey: tokenEncryptionService.encrypt('offline-token-1'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('shopify-client-secret'),
      status: 'CONNECTED',
      metadata: { shopDomain: 'demo-store.myshopify.com' },
    } as any);
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-1', processedAt: null } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-4',
      externalPaymentId: '1004',
      amount: 75,
      currency: 'USD',
      occurredAt: new Date('2026-04-14T12:00:00Z'),
    } as any);

    await service.handleWebhook('shopify-int-1', {
      rawBody,
      signature: buildWebhookHmac(rawBody, 'shopify-client-secret'),
      topic: 'orders/paid',
      shopDomain: 'demo-store.myshopify.com',
    });

    expect(mockedPrisma.paymentWebhookEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalEventId: 'orders/paid:1004',
        eventType: 'orders/paid',
      }),
    }));
  });
});
