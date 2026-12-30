import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
import Stripe from 'stripe';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';
import { identityResolutionService } from '../../../modules/adPulse/events/identityResolutionService';
import { paymentConnectionsService } from '../../../modules/adPulse/payments/paymentConnectionsService';
import { shouldProcessPaymentWebhook } from '../../../modules/adPulse/payments/paymentWebhookSubscriptionAccess';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { StripePaymentService } from '../../../modules/adPulse/payments/stripePaymentService';
import { STRIPE_API_VERSION } from '../../../lib/stripeClient';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'fixture' }]),
    $executeRaw: jest.fn(),
    paymentCoverageWindow: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn(),
      create: jest.fn(),
    },
    paymentIntegration: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    paymentRecord: {
      upsert: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    paymentRefund: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn(),
      upsert: jest.fn(),
      updateMany: jest.fn(),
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
  identityResolutionService: {
    resolvePerson: jest.fn(),
    recalculatePersonRevenue: jest.fn(),
  },
}));

jest.mock('stripe', () => {
  return jest.fn();
});

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const MockedStripe = Stripe as jest.MockedClass<typeof Stripe>;
const mockedIdentityResolutionService = identityResolutionService as jest.Mocked<typeof identityResolutionService>;
const mockedPaymentConnectionsService = paymentConnectionsService as jest.Mocked<typeof paymentConnectionsService>;
const mockedEventStore = adPulseEventStoreService as jest.Mocked<typeof adPulseEventStoreService>;
const mockShouldProcessPaymentWebhook = shouldProcessPaymentWebhook as jest.MockedFunction<typeof shouldProcessPaymentWebhook>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('StripePaymentService', () => {
  let service: StripePaymentService;
  let stripeInstance: any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.paymentIntegration.updateMany.mockResolvedValue({ count: 1 });
    process.env.BACKEND_URL = 'https://api.example.com';
    mockedPaymentConnectionsService.getOverview.mockResolvedValue({
      statuses: [
        { provider: 'stripe', label: 'Stripe', status: 'CONNECTED', isConfigured: true, accountName: 'Owner Dashboard', lastSyncedAt: null, connectedAt: '2026-04-12T00:00:00.000Z', supportsSync: true },
        { provider: 'apple_iap', label: 'Apple App Store', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: false },
        { provider: 'google_play', label: 'Google Play', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: false },
      ],
    });

    stripeInstance = {
      accounts: {
        retrieveCurrent: jest.fn(),
      },
      webhookEndpoints: {
        create: jest.fn(),
        del: jest.fn(),
      },
      invoicePayments: { list: jest.fn().mockResolvedValue({ data: [], has_more: false }) },
      charges: {
        list: jest.fn(),
        retrieve: jest.fn(),
      },
      refunds: {
        list: jest.fn(),
        retrieve: jest.fn(async () => stripeInstance.webhooks.constructEvent.mock.results.at(-1)?.value.data.object),
      },
      webhooks: {
        constructEvent: jest.fn(),
      },
    };
    MockedStripe.mockImplementation(() => stripeInstance);
    mockedEventStore.recordPurchase.mockResolvedValue({ id: 'purchase-1' } as any);
    mockedEventStore.linkPurchaseToPerson.mockResolvedValue(undefined as any);
    mockedIdentityResolutionService.resolvePerson.mockResolvedValue({
      person: { id: 'person-1' },
      created: false,
    } as any);
    mockedIdentityResolutionService.recalculatePersonRevenue.mockResolvedValue(undefined as any);
    mockedPrisma.paymentRecord.update.mockResolvedValue({ id: 'payment-record-1' } as any);
    mockedPrisma.adPulsePurchase.update.mockResolvedValue({ id: 'purchase-1' } as any);
    mockedPrisma.paymentWebhookEvent.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockedPrisma));
    mockShouldProcessPaymentWebhook.mockResolvedValue(true);
    service = new StripePaymentService();
  });

  it('reads every Stripe page from the last ID, and fails instead of keeping part of a broken list', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      ...scope, id: 'payment-integration-1', generation: 1, status: 'CONNECTED', encryptedApiKey: tokenEncryptionService.encrypt('rk_test_fixture'),
    } as any);
    // Unpaid charges are read and skipped, so only the paging is under test.
    const charge = (id: string) => ({ id, created: 1712887200, paid: false, amount_captured: 0, currency: 'usd' });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });
    stripeInstance.charges.list
      .mockResolvedValueOnce({ data: [charge('ch_1'), charge('ch_2')], has_more: true })
      .mockResolvedValueOnce({ data: [charge('ch_3')], has_more: false });

    await service.syncRecent(scope, 30);
    expect(stripeInstance.charges.list.mock.calls.map(([params]: any[]) => params.starting_after)).toEqual([undefined, 'ch_2']);

    stripeInstance.charges.list.mockResolvedValueOnce({ data: [], has_more: true });
    await expect(service.syncRecent(scope, 30)).rejects.toThrow('Stripe returned a malformed list page');
  });

  it('connects Stripe, registers a webhook endpoint, and triggers an initial sync', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      ...scope, id: 'payment-integration-1', generation: 1, status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_fixture'),
    } as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ ...scope, id: 'payment-integration-1', generation: 0 } as any);
    stripeInstance.accounts.retrieveCurrent.mockResolvedValue({
      id: 'acct_1',
      email: 'owner@example.com',
      business_profile: { name: 'Owner Co' },
      settings: { dashboard: { display_name: 'Owner Dashboard' } },
      country: 'US',
      default_currency: 'usd',
    });
    stripeInstance.webhookEndpoints.create.mockResolvedValue({
      id: 'we_1',
      secret: 'whsec_123',
    });
    stripeInstance.charges.list.mockResolvedValue({ data: [], has_more: false });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });
    const result = await service.connect(scope, 'rk_test_12345678901234567890');

    expect(stripeInstance.accounts.retrieveCurrent).toHaveBeenCalledTimes(1);
    expect(MockedStripe).toHaveBeenCalledWith('rk_test_12345678901234567890', {
      apiVersion: STRIPE_API_VERSION,
      timeout: 15_000,
      telemetry: false,
    });
    expect(stripeInstance.webhookEndpoints.create).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://api.example.com/api/ad-pulse/payments/stripe/webhook/payment-integration-1',
    }));
    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'payment-integration-1' }),
      data: expect.objectContaining({
        webhookEndpointId: 'we_1',
      }),
    }));
    expect(mockedPaymentConnectionsService.getOverview).toHaveBeenCalledWith(scope);
    expect(stripeInstance.charges.list).toHaveBeenCalledTimes(1);
    expect(result.statuses[0]).toEqual(expect.objectContaining({
      provider: 'stripe',
      status: 'CONNECTED',
    }));
  });

  it('clears only the pending attempt if webhook setup fails during connect', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      ...scope, id: 'payment-integration-1', generation: 1, status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_fixture'),
    } as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ ...scope, id: 'payment-integration-1', generation: 0 } as any);
    stripeInstance.accounts.retrieveCurrent.mockResolvedValue({
      id: 'acct_1',
      email: 'owner@example.com',
      business_profile: { name: 'Owner Co' },
      settings: { dashboard: { display_name: 'Owner Dashboard' } },
      country: 'US',
      default_currency: 'usd',
    });
    stripeInstance.webhookEndpoints.create.mockRejectedValue(new Error('Webhook permission denied'));

    await expect(service.connect(scope, 'rk_test_12345678901234567890')).rejects.toThrow('Webhook permission denied');

    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'payment-integration-1' }),
      data: expect.objectContaining({
        pendingAuthorization: null,
      }),
    }));
  });

  it('keeps Stripe connected when the initial backfill fails after webhook setup', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      ...scope, id: 'payment-integration-1', generation: 1, status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_fixture'),
    } as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ ...scope, id: 'payment-integration-1', generation: 0 } as any);
    stripeInstance.accounts.retrieveCurrent.mockResolvedValue({
      id: 'acct_1',
      email: 'owner@example.com',
      business_profile: { name: 'Owner Co' },
      settings: { dashboard: { display_name: 'Owner Dashboard' } },
      country: 'US',
      default_currency: 'usd',
    });
    stripeInstance.webhookEndpoints.create.mockResolvedValue({
      id: 'we_1',
      secret: 'whsec_123',
    });
    stripeInstance.charges.list.mockRejectedValue(new Error('Stripe sync timed out'));

    await expect(service.connect(scope, 'rk_test_12345678901234567890')).rejects.toThrow('initial payment sync failed');

    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'payment-integration-1' }),
      data: expect.objectContaining({
        webhookEndpointId: 'we_1',
        status: 'CONNECTED',
      }),
    }));
    expect(mockedPrisma.paymentIntegration.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'payment-integration-1' }),
      data: expect.objectContaining({
        status: 'RECONNECT_REQUIRED',
      }),
    }));
  });

  it('syncs recent Stripe charges and refunds into normalized payment records', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
    } as any);
    stripeInstance.charges.list.mockResolvedValue({
      data: [
        {
          id: 'ch_1',
          paid: true,
          amount: 9900,
          amount_captured: 9900,
          currency: 'usd',
          created: 1712887200,
          customer: 'cus_1',
          payment_intent: { id: 'pi_1', client_secret: 'synthetic-stripe-client-secret' },
          receipt_url: 'https://example.test/receipt/synthetic-receipt-token',
          billing_details: { email: 'buyer@example.com', name: 'Buyer' },
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Pro Monthly',

          metadata: {},
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    stripeInstance.refunds.list.mockResolvedValue({
      data: [
        {
          id: 're_1',
          amount: 1900,
          currency: 'usd',
          created: 1712890800,
          charge: 'ch_1',
          reason: 'requested_by_customer',
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({ id: 'payment-record-1' } as any);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue({ id: 'payment-record-1', personId: 'person-1' } as any);

    const result = await service.syncRecent(scope, 30);

    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'stripe',
        externalPaymentId: 'ch_1',
        amount: new MoneyDecimal(99),
      }),
    }));
    expect(mockedPrisma.paymentRefund.updateMany).toHaveBeenCalledWith({
      where: {
        paymentIntegrationId: 'payment-integration-1',
        workspaceId: 'workspace-1',
        provider: 'stripe',
        externalPaymentId: 'ch_1',
      },
      data: {
        paymentRecordId: 'payment-record-1',
        personId: 'person-1',
      },
    });
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      email: 'buyer@example.com',
      externalIdentities: expect.arrayContaining([
        { type: 'stripe_charge_id', value: 'ch_1' },
        { type: 'stripe_customer_id', value: 'cus_1' },
        { type: 'stripe_payment_intent_id', value: 'pi_1' },
      ]),
      provider: 'STRIPE',
      purchaseKind: 'one_time',
      externalId: 'ch_1',
      amount: new MoneyDecimal(99),
      currency: 'USD',
      occurredAt: new Date(1712887200 * 1000),
      sourceApp: 'express',
      sourcePlatform: 'web',
      metadata: expect.objectContaining({
        stripeChargeId: 'ch_1',
        stripeCustomerId: 'cus_1',
        stripePaymentIntentId: 'pi_1',
        sourceLabel: 'Pro Monthly',
      }),
      rawPayload: expect.objectContaining({ id: 'ch_1' }),
    }), expect.any(Object));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([
      mockedPrisma.paymentRecord.upsert.mock.calls,
      mockedIdentityResolutionService.resolvePerson.mock.calls,
      mockedEventStore.recordPurchase.mock.calls.map(([purchase]) => purchase),
    ])).not.toContain('synthetic-');
    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: 'stripe',
        externalRefundId: 're_1',
        amount: new MoneyDecimal(19),
      }),
    }));
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 1,
      storedRefundCount: 1,
    }));
  });

  it('rejects Stripe charges without currency instead of defaulting to USD', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
    } as any);
    stripeInstance.charges.list.mockResolvedValue({
      data: [
        {
          id: 'ch_missing_currency',
          paid: true,
          amount: 9900,
          amount_captured: 9900,
          currency: null,
          created: 1712887200,
          customer: 'cus_1',
          payment_intent: 'pi_1',
          billing_details: { email: 'buyer@example.com', name: 'Buyer' },
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Pro Monthly',

          metadata: {},
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });

    await expect(service.syncRecent(scope, 30)).rejects.toThrow('Stripe charge currency is required');
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
  });

  it('uses one transaction for Stripe payment, purchase, identity, and revenue writes', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'fixture' }]),      $executeRaw: jest.fn(),
      paymentRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ id: 'payment-record-tx' }),
        update: jest.fn().mockResolvedValue({ id: 'payment-record-tx' }),
      },
      paymentRefund: {
        createMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      adPulsePurchase: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({ id: 'purchase-1' }),
      },
    } as any;
    mockedPrisma.$transaction.mockImplementationOnce(async (callback: any) => callback(tx));
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
    } as any);
    stripeInstance.charges.list.mockResolvedValue({
      data: [
        {
          id: 'ch_tx',
          paid: true,
          amount: 9900,
          amount_captured: 9900,
          currency: 'usd',
          created: 1712887200,
          customer: 'cus_tx',
          payment_intent: 'pi_tx',
          billing_details: { email: 'buyer@example.com', name: 'Buyer' },
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Pro Monthly',

          metadata: {},
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });

    await service.syncRecent(scope, 30);

    expect(mockedPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(tx.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ externalPaymentId: 'ch_tx' }),
    }));
    expect(tx.paymentRefund.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { paymentRecordId: 'payment-record-tx', personId: 'person-1' },
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      externalId: 'ch_tx',
      provider: 'STRIPE',
    }), tx);
    expect(mockedIdentityResolutionService.resolvePerson).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'stripe',
      providerUserId: 'cus_tx',
      email: 'buyer@example.com',
    }), tx);
    expect(tx.paymentRecord.update).toHaveBeenCalledWith({
      where: { id: 'payment-record-tx' },
      data: { personId: 'person-1' },
    });
    expect(mockedEventStore.linkPurchaseToPerson).toHaveBeenCalledWith('workspace-1', 'purchase-1', 'person-1', tx);
    expect(mockedIdentityResolutionService.recalculatePersonRevenue).toHaveBeenCalledWith('user-1', 'workspace-1', 'person-1', tx);
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRefund.updateMany).not.toHaveBeenCalled();
  });

  it('skips unpaid, uncaptured, or zero-amount Stripe charges without recording purchases', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
    } as any);
    stripeInstance.charges.list.mockResolvedValue({
      data: [
        {
          id: 'ch_unpaid',
          paid: false,
          amount: 9900,
          amount_captured: 0,
          currency: 'usd',
          created: 1712887200,
          customer: 'cus_1',
          billing_details: { email: 'buyer@example.com' },
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Unpaid authorization',

          metadata: {},
          status: 'failed',
        },
        {
          id: 'ch_zero',
          paid: true,
          amount: 0,
          amount_captured: 0,
          currency: 'usd',
          created: 1712887201,
          customer: null,
          billing_details: {},
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Free checkout',

          metadata: {},
          status: 'succeeded',
        },
        {
          id: 'ch_uncaptured',
          paid: true,
          amount: 9900,
          amount_captured: 0,
          currency: 'usd',
          created: 1712887202,
          customer: 'cus_uncaptured',
          billing_details: { email: 'authorized@example.com' },
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Uncaptured authorization',

          metadata: {},
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });

    const result = await service.syncRecent(scope, 30);

    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 0,
      storedRefundCount: 0,
    }));
  });

  it('passes Stripe checkout attribution metadata to purchase touches', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
    } as any);
    stripeInstance.charges.list.mockResolvedValue({
      data: [
        {
          id: 'ch_attr',
          paid: true,
          amount: 5000,
          amount_captured: 5000,
          currency: 'usd',
          created: 1712887200,
          customer: 'cus_attr',
          payment_intent: 'pi_attr',
          billing_details: { email: 'buyer@example.com', name: 'Buyer' },
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Growth course',

          metadata: {
            utm_source: 'google',
            utm_campaign: 'launch',
            landing_url: 'https://store.example/checkout?utm_medium=cpc&gclid=gclid-1&email=buyer%40example.com',
            landing_referrer: 'https://www.google.com/search?q=growth',
            ad_id: 'ad-1',
          },
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({ id: 'payment-record-attr' } as any);

    await service.syncRecent(scope, 30);

    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'STRIPE',
      externalId: 'ch_attr',
      attributionTouch: expect.objectContaining({
        sourceType: 'checkout_context',
        sourcePlatform: 'web',
        source: 'google',
        medium: 'cpc',
        campaign: 'launch',
        referrer: 'https://www.google.com/search?q=growth',
        landingPath: '/checkout',
        landingUrl: 'https://store.example/checkout?utm_medium=cpc&gclid=gclid-1&email=buyer%40example.com',
        gclid: 'gclid-1',
        adId: 'ad-1',
        rawParams: expect.objectContaining({
          utm_source: 'google',
          utm_campaign: 'launch',
          utm_medium: 'cpc',
          gclid: 'gclid-1',
          ad_id: 'ad-1',
        }),
        metadata: expect.objectContaining({
          provider: 'stripe',
          stripeChargeId: 'ch_attr',
        }),
      }),
    }), expect.any(Object));
    const attributionTouch = (mockedEventStore.recordPurchase.mock.calls[0]?.[0] as any).attributionTouch;
    expect(attributionTouch.rawParams).toEqual(expect.not.objectContaining({
      email: 'buyer@example.com',
    }));
  });

  it('records purchases when optional Stripe customer fields are absent', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
    } as any);
    stripeInstance.charges.list.mockResolvedValue({
      data: [
        {
          id: 'ch_optional',
          paid: true,
          amount: 1200,
          amount_captured: 1200,
          currency: 'usd',
          created: 1712887200,
          customer: null,
          payment_intent: null,
          billing_details: {},
          payment_method_details: { type: 'card' },
          refunded: false,
          description: null,

          metadata: {},
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({ id: 'payment-record-optional' } as any);

    await service.syncRecent(scope, 30);

    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      email: null,
      externalIdentities: [{ type: 'stripe_charge_id', value: 'ch_optional' }],
      provider: 'STRIPE',
      purchaseKind: 'unknown',
      externalId: 'ch_optional',
      amount: new MoneyDecimal(12),
      metadata: expect.objectContaining({
        stripeCustomerId: null,
        stripePaymentIntentId: null,
      }),
    }), expect.any(Object));
  });

  it('treats an already claimed webhook event as a duplicate before side effects', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type: 'charge.succeeded',
      data: { object: { id: 'ch_1' } },
    });
    mockedPrisma.paymentWebhookEvent.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    }));
    mockedPrisma.paymentWebhookEvent.updateMany.mockResolvedValueOnce({ count: 0 } as any);
    mockedPrisma.paymentWebhookEvent.findUnique.mockResolvedValueOnce({ processedAt: new Date() } as any);

    const result = await service.handleWebhook('payment-integration-1', Buffer.from('{}'), 'sig_1');

    expect(result).toEqual({ duplicate: true, received: true });
    expect(stripeInstance.charges.retrieve).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentWebhookEvent.findUnique).toHaveBeenCalled();
  });

  it('rejects invalid Stripe webhook signatures as bad requests before storing events', async () => {
    const payload = Buffer.from('{}');
    const signatureError = Object.assign(new Error('No signatures found matching the expected signature'), {
      type: 'StripeSignatureVerificationError',
    });
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockImplementation(() => {
      throw signatureError;
    });

    const result = service.handleWebhook('payment-integration-1', payload, 'bad-signature');

    await expect(result).rejects.toMatchObject({
      message: 'Invalid Stripe signature',
      statusCode: 400,
    });
    expect(stripeInstance.webhooks.constructEvent).toHaveBeenCalledWith(payload, 'bad-signature', 'whsec_123');
    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentWebhookEvent.updateMany).not.toHaveBeenCalled();
    expect(stripeInstance.charges.retrieve).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
  });

  it('accepts but skips Stripe webhooks for inactive subscriptions after signature verification', async () => {
    const payload = Buffer.from('{}');
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type: 'charge.succeeded',
      data: { object: { id: 'ch_1' } },
    });
    mockShouldProcessPaymentWebhook.mockResolvedValueOnce(false);

    const result = await service.handleWebhook('payment-integration-1', payload, 'sig_1');

    expect(stripeInstance.webhooks.constructEvent).toHaveBeenCalledWith(payload, 'sig_1', 'whsec_123');
    expect(mockShouldProcessPaymentWebhook).toHaveBeenCalledWith({
      paymentIntegrationId: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalEventId: 'evt_1',
      eventType: 'charge.succeeded',
    });
    expect(result).toEqual({ received: true, skipped: true, eventType: 'charge.succeeded' });
    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
    expect(stripeInstance.charges.retrieve).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
  });

  it('preserves non-signature Stripe webhook construction failures as internal errors', async () => {
    const constructError = new Error('Stripe SDK failed before parsing the event');
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockImplementation(() => {
      throw constructError;
    });

    await expect(service.handleWebhook('payment-integration-1', Buffer.from('{}'), 'sig_1')).rejects.toBe(constructError);
    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentWebhookEvent.updateMany).not.toHaveBeenCalled();
  });

  it('marks claimed webhook events as failed when processing throws', async () => {
    const processingError = new Error('Stripe charge lookup failed');
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type: 'charge.succeeded',
      data: { object: { id: 'ch_1' } },
    });
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-1' } as any);
    stripeInstance.charges.retrieve.mockRejectedValueOnce(processingError);

    await expect(service.handleWebhook('payment-integration-1', Buffer.from('{}'), 'sig_1')).rejects.toThrow(processingError);

    expect(mockedPrisma.paymentWebhookEvent.updateMany).toHaveBeenCalledWith({
      where: {
        paymentIntegrationId: 'payment-integration-1',
        workspaceId: 'workspace-1',
        externalEventId: 'evt_1',
        processingAttemptId: expect.any(String),
        processedAt: null,
      },
      data: { status: 'FAILED', processingAttemptId: null },
    });
  });

  it('rejects a signed charge event without a valid object ID before requesting the charge', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockReturnValue({
      id: 'evt_malformed',
      type: 'charge.succeeded',
      data: { object: { id: 123 } },
    });
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-1' } as any);

    await expect(service.handleWebhook('payment-integration-1', Buffer.from('{}'), 'sig_1'))
      .rejects.toThrow('Stripe webhook object is missing its ID');
    expect(stripeInstance.charges.retrieve).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentWebhookEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'FAILED', processingAttemptId: null } }),
    );
  });

  it('stores refund webhooks without recording purchases', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockReturnValue({
      id: 'evt_refund',
      type: 'refund.created',
      data: {
        object: {
          id: 're_1',
          amount: 1900,
          currency: 'usd',
          created: 1712890800,
          charge: 'ch_1',
          reason: 'requested_by_customer',
          status: 'succeeded',
        },
      },
    });
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ processedAt: null } as any);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue({ id: 'payment-record-1', personId: 'person-1' } as any);

    const result = await service.handleWebhook('payment-integration-1', Buffer.from('{}'), 'sig_1');

    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: 'stripe',
        externalRefundId: 're_1',
        externalPaymentId: 'ch_1',
        amount: new MoneyDecimal(19),
      }),
    }));
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
    expect(mockedIdentityResolutionService.recalculatePersonRevenue).toHaveBeenCalledWith('user-1', 'workspace-1', 'person-1', expect.any(Object));
    expect(result).toEqual({ duplicate: false, received: true });
  });

  it('syncs the full available history when requested', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      status: 'CONNECTED',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
    } as any);
    stripeInstance.charges.list.mockResolvedValue({
      data: [
        {
          id: 'ch_older',
          paid: true,
          amount: 4900,
          amount_captured: 4900,
          currency: 'usd',
          created: 1704067200,
          customer: 'cus_older',
          billing_details: { email: 'older@example.com', name: 'Older Buyer' },
          payment_method_details: { type: 'card' },
          refunded: false,
          description: 'Starter',

          metadata: {},
          status: 'succeeded',
        },
      ],
      has_more: false,
    });
    stripeInstance.refunds.list.mockResolvedValue({ data: [], has_more: false });
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({ id: 'payment-record-1' } as any);

    const result = await service.syncAll(scope);

    expect(stripeInstance.charges.list).toHaveBeenCalledWith(expect.objectContaining({
      expand: ['data.customer', 'data.payment_intent'],
      limit: 100,
    }));
    expect(stripeInstance.charges.list).toHaveBeenCalledWith(expect.not.objectContaining({
      created: expect.anything(),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      email: 'older@example.com',
      provider: 'STRIPE',
      purchaseKind: 'unknown',
      externalId: 'ch_older',
      amount: new MoneyDecimal(49),
      currency: 'USD',
      occurredAt: new Date(1704067200 * 1000),
      sourceApp: 'express',
      sourcePlatform: 'web',
      externalIdentities: expect.arrayContaining([
        { type: 'stripe_charge_id', value: 'ch_older' },
        { type: 'stripe_customer_id', value: 'cus_older' },
      ]),
    }), expect.any(Object));
    expect(result).toEqual(expect.objectContaining({
      dateFrom: '2024-01-01',
      storedPaymentCount: 1,
      storedRefundCount: 0,
    }));
  });

  it('hydrates the webhook charge before storing the payment record', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('rk_test_12345678901234567890'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('whsec_123'),
    } as any);
    stripeInstance.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type: 'charge.succeeded',
      data: { object: { id: 'ch_1' } },
    });
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ processedAt: null } as any);
    stripeInstance.charges.retrieve.mockResolvedValue({
      id: 'ch_1',
      paid: true,
      amount: 9900,
      amount_captured: 9900,
      currency: 'usd',
      created: 1712887200,
      customer: 'cus_1',
      payment_intent: 'pi_1',
      billing_details: { email: 'buyer@example.com', name: 'Buyer' },
      payment_method_details: { type: 'card' },
      refunded: false,
      description: 'Pro Monthly',
      metadata: {},
      status: 'succeeded',
    });
    stripeInstance.invoicePayments.list.mockResolvedValue({
      has_more: false,
      data: [{
        id: 'inpay_1', created: 1712887200, status: 'paid', amount_paid: 9900, currency: 'usd',
        invoice: {
          id: 'in_1', billing_reason: 'subscription_cycle',
          parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1' } },
          metadata: { source_label: 'Invoice Label', source_type: 'invoice', payment_link_id: 'plink_1' },
          lines: { data: [{ pricing: { price_details: { price: 'price_pro', product: 'prod_pro' } } }] },
        },
      }],
    });
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({ id: 'payment-record-1' } as any);

    const result = await service.handleWebhook('payment-integration-1', Buffer.from('{}'), 'sig_1');

    expect(stripeInstance.charges.retrieve).toHaveBeenCalledWith('ch_1', {
      expand: ['customer', 'payment_intent'],
    });
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalPaymentId: 'ch_1',
        customerEmail: 'buyer@example.com',
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'STRIPE',
      purchaseKind: 'subscription',
      externalId: 'ch_1',
      planId: 'price_pro',
      productId: 'prod_pro',
      externalIdentities: expect.arrayContaining([
        { type: 'stripe_charge_id', value: 'ch_1' },
        { type: 'stripe_customer_id', value: 'cus_1' },
        { type: 'stripe_payment_intent_id', value: 'pi_1' },
        { type: 'stripe_invoice_id', value: 'in_1' },
        { type: 'stripe_subscription_id', value: 'sub_1' },
      ]),
      metadata: expect.objectContaining({
        stripeInvoiceId: 'in_1',
        stripeSubscriptionId: 'sub_1',
        stripePaymentLinkId: 'plink_1',
        sourceType: 'invoice',
        sourceLabel: 'Invoice Label',
      }),
    }), expect.any(Object));
    expect(mockedPrisma.paymentWebhookEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        paymentIntegrationId: 'payment-integration-1',
        workspaceId: 'workspace-1',
        externalEventId: 'evt_1',
        processingAttemptId: expect.any(String),
        processedAt: null,
      },
    }));
    expect(result).toEqual({ duplicate: false, received: true });
  });
});
