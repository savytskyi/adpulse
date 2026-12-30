import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
import crypto from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import axios from 'axios';
import prisma from '../../../lib/database';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';
import { identityResolutionService } from '../../../modules/adPulse/events/identityResolutionService';
import { PaddlePaymentService } from '../../../modules/adPulse/payments/paddlePaymentService';
import { paymentConnectionsService } from '../../../modules/adPulse/payments/paymentConnectionsService';
import { shouldProcessPaymentWebhook } from '../../../modules/adPulse/payments/paymentWebhookSubscriptionAccess';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';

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
    providerSyncCompletion: { createMany: jest.fn() },
    paymentIntegration: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    paymentRecord: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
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

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedEventStore = adPulseEventStoreService as jest.Mocked<typeof adPulseEventStoreService>;
const mockedIdentityResolution = identityResolutionService as jest.Mocked<typeof identityResolutionService>;
const mockedPaymentConnectionsService = paymentConnectionsService as jest.Mocked<typeof paymentConnectionsService>;
const mockShouldProcessPaymentWebhook = shouldProcessPaymentWebhook as jest.MockedFunction<typeof shouldProcessPaymentWebhook>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildPaddleSignature(rawBody: string, secret: string, timestamp = String(Math.floor(Date.now() / 1000))) {
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}:${rawBody}`).digest('hex');
  return `ts=${timestamp};h1=${signature}`;
}

describe('PaddlePaymentService', () => {
  const originalBackendUrl = process.env.BACKEND_URL;
  let service: PaddlePaymentService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.paymentIntegration.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockedPrisma));
    jest.useRealTimers();
    process.env.BACKEND_URL = 'https://api.example.com';
    mockedAxios.get.mockReset();
    service = new PaddlePaymentService();
    mockedPaymentConnectionsService.getOverview.mockResolvedValue({
      statuses: [
        { provider: 'paddle', label: 'Paddle', status: 'CONNECTED', isConfigured: true, accountName: 'Paddle (sandbox)', lastSyncedAt: null, connectedAt: null, supportsSync: true },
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
    mockShouldProcessPaymentWebhook.mockResolvedValue(true);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(() => {
    if (originalBackendUrl === undefined) {
      delete process.env.BACKEND_URL;
      return;
    }

    process.env.BACKEND_URL = originalBackendUrl;
  });

  it('connects Paddle credentials after verifying the API key and stores secrets encrypted', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [], meta: { pagination: { has_more: true, next: '/transactions?after=txn_1' } } } } as any)
      .mockResolvedValueOnce({ data: { data: [], meta: { pagination: { has_more: false } } } } as any)
      .mockResolvedValueOnce({ data: { data: [], meta: { pagination: { has_more: false } } } } as any);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ ...scope, id: 'paddle-int-1', generation: 0 } as any);
    const result = await service.connect(scope, {
      apiKey: 'pdl_sandbox_api_key_123',
      webhookSecret: 'paddle-webhook-secret',
      environment: 'sandbox',
    });

    expect(mockedAxios.get).toHaveBeenCalledWith('https://sandbox-api.paddle.com/transactions', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer pdl_sandbox_api_key_123' }),
      params: { per_page: 1 },
    }));
    expect(mockedAxios.get).toHaveBeenCalledWith('https://sandbox-api.paddle.com/transactions?after=txn_1', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer pdl_sandbox_api_key_123' }),
    }));
    expect(mockedAxios.get).toHaveBeenCalledWith('https://sandbox-api.paddle.com/adjustments', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer pdl_sandbox_api_key_123' }),
      params: { per_page: 1 },
    }));
    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalAccountId: 'sandbox',
        accountName: 'Paddle (sandbox)',
        encryptedApiKey: expect.any(String),
        encryptedWebhookSecret: expect.any(String),
      }),
    }));
    expect(result.statuses[0]).toEqual(expect.objectContaining({ provider: 'paddle' }));
  });

  it('requires a webhook base URL before connecting Paddle', async () => {
    delete process.env.BACKEND_URL;

    await expect(service.connect(scope, {
      apiKey: 'pdl_sandbox_api_key_123',
      webhookSecret: 'paddle-webhook-secret',
      environment: 'sandbox',
    })).rejects.toThrow('BACKEND_URL must be configured before connecting payment integrations');
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('syncs completed transactions and approved refund adjustments into normalized records', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'paddle-int-1',
      provider: 'PADDLE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('pdl_live_key_123'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('paddle-webhook-secret'),
      status: 'CONNECTED',
      metadata: { environment: 'production' },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'txn_1',
              status: 'completed',
              customer_id: 'ctm_1',
              customer: { email: 'buyer@example.com', name: 'Buyer Example' },
              subscription_id: 'sub_1',
              currency_code: 'USD',
              billed_at: '2026-04-20T10:00:00.000Z',
              details: {
                totals: { total: '4900' },
                line_items: [
                  { price_id: 'pri_1', price: { name: 'Pro Monthly' }, product_id: 'pro', product: { name: 'Pro Plan' } },
                ],
              },
            },
            {
              id: 'txn_draft',
              status: 'draft',
              currency_code: 'USD',
              details: { totals: { total: '9999' } },
            },
          ],
          meta: { pagination: { has_more: false } },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'adj_1',
              action: 'refund',
              status: 'approved',
              transaction_id: 'txn_1',
              currency_code: 'USD',
              totals: { total: '1200' },
              created_at: '2026-04-21T10:00:00.000Z',
            },
            {
              id: 'adj_rejected',
              action: 'refund',
              status: 'rejected',
              transaction_id: 'txn_1',
              currency_code: 'USD',
              totals: { total: '400' },
            },
          ],
          meta: { pagination: { has_more: false } },
        },
      } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-1',
      externalPaymentId: 'txn_1',
      amount: 49,
      currency: 'USD',
      occurredAt: new Date('2026-04-20T10:00:00.000Z'),
    } as any);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue({ id: 'payment-record-1', personId: 'person-1' } as any);

    const result = await service.syncAll(scope);

    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'paddle',
        paymentKind: 'subscription',
        externalPaymentId: 'txn_1',
        amount: new MoneyDecimal(49),
        customerEmail: 'buyer@example.com',
        productName: 'Pro Plan',
        priceName: 'Pro Monthly',
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'PADDLE',
      externalId: 'txn_1',
      amount: new MoneyDecimal(49),
      externalIdentities: expect.arrayContaining([
        { type: 'paddle_transaction_id', value: 'txn_1' },
        { type: 'paddle_customer_id', value: 'ctm_1' },
        { type: 'paddle_subscription_id', value: 'sub_1' },
      ]),
    }), mockedPrisma);
    expect(mockedIdentityResolution.resolvePerson).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'paddle',
      providerUserId: 'ctm_1',
      email: 'buyer@example.com',
    }), mockedPrisma);
    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledTimes(2);
    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: 'paddle',
        externalRefundId: 'adj_1',
        externalPaymentId: 'txn_1',
        amount: new MoneyDecimal(12),
      }),
    }));
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 1,
      storedRefundCount: 2,
    }));
  });

  it('limits recent Paddle syncs to the requested window without writing stale payments', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-28T12:00:00.000Z'));
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'paddle-int-1',
      provider: 'PADDLE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('pdl_live_key_123'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('paddle-webhook-secret'),
      status: 'CONNECTED',
      metadata: { environment: 'production' },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'txn_old',
              status: 'completed',
              currency_code: 'USD',
              billed_at: '2026-04-01T10:00:00.000Z',
              details: { totals: { total: '9900' } },
            },
          ],
          meta: { pagination: { has_more: false } },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'adj_old',
              action: 'refund',
              status: 'approved',
              transaction_id: 'txn_old',
              currency_code: 'USD',
              totals: { total: '1200' },
              created_at: '2026-04-02T10:00:00.000Z',
            },
          ],
          meta: { pagination: { has_more: false } },
        },
      } as any);

    const result = await service.syncRecent(scope, 7);

    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRefund.createMany).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
    expect(mockedIdentityResolution.resolvePerson).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'paddle-int-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'CONNECTED',
        lastSyncedAt: new Date('2026-04-28T12:00:00.000Z'),
        reconnectRequiredAt: null,
      },
    });
    expect(result).toEqual({
      dateFrom: '2026-04-21',
      dateTo: '2026-04-28',
      storedPaymentCount: 0,
      storedRefundCount: 0,
    });
  });

  it('disconnects Paddle by clearing stored credentials and returns the refreshed overview', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'paddle-int-1',
      provider: 'PADDLE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedApiKey: tokenEncryptionService.encrypt('pdl_live_key_123'),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('paddle-webhook-secret'),
      status: 'CONNECTED',
    } as any);

    const result = await service.disconnect(scope);

    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'paddle-int-1' }),
      data: {
        status: 'DISCONNECTED',
        generation: { increment: 1 },
        pendingAuthorization: null,
        encryptedApiKey: null,
        encryptedWebhookSecret: null,
        connectedAt: null,
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });
    expect(mockedPaymentConnectionsService.getOverview).toHaveBeenCalledWith(scope);
    expect(result.statuses[0]).toEqual(expect.objectContaining({ provider: 'paddle' }));
  });

  it('verifies and processes Paddle transaction webhooks idempotently', async () => {
    const event = {
      event_id: 'evt_1',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_webhook',
        status: 'completed',
        customer_id: 'ctm_webhook',
        customer: { email: 'webhook@example.com' },
        currency_code: 'EUR',
        created_at: '2026-04-22T10:00:00.000Z',
        details: { totals: { total: '2500' } },
      },
    };
    const rawBody = JSON.stringify(event);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'paddle-int-1',
      provider: 'PADDLE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedWebhookSecret: tokenEncryptionService.encrypt('paddle-webhook-secret'),
      status: 'CONNECTED',
    } as any);
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-1', processedAt: null } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({ id: 'payment-record-1' } as any);

    const result = await service.handleWebhook('paddle-int-1', rawBody, buildPaddleSignature(rawBody, 'paddle-webhook-secret'));

    expect(mockedPrisma.paymentWebhookEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: 'PADDLE',
        externalEventId: 'evt_1',
        eventType: 'transaction.completed',
        status: 'PROCESSING',
      }),
    }));
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ externalPaymentId: 'txn_webhook', amount: new MoneyDecimal(25) }),
    }));
    expect(result).toEqual({ duplicate: false, received: true, eventType: 'transaction.completed' });

    mockedPrisma.paymentWebhookEvent.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    }));
    mockedPrisma.paymentWebhookEvent.updateMany.mockResolvedValueOnce({ count: 0 } as any);
    mockedPrisma.paymentWebhookEvent.findUnique.mockResolvedValueOnce({ processedAt: new Date() } as any);
    const duplicateResult = await service.handleWebhook('paddle-int-1', rawBody, buildPaddleSignature(rawBody, 'paddle-webhook-secret'));
    expect(duplicateResult).toEqual({ duplicate: true, received: true });
    expect(mockedPrisma.paymentWebhookEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        paymentIntegrationId: 'paddle-int-1',
        workspaceId: 'workspace-1',
        externalEventId: 'evt_1',
        processedAt: null,
        OR: expect.any(Array),
      },
      data: expect.objectContaining({ status: 'PROCESSING' }),
    }));

    const currentTimestamp = String(Math.floor(Date.now() / 1000));
    await expect(service.handleWebhook('paddle-int-1', rawBody, `ts=${currentTimestamp};h1=bad`)).rejects.toThrow('Invalid Paddle webhook signature');
    await expect(service.handleWebhook('paddle-int-1', rawBody, buildPaddleSignature(rawBody, 'paddle-webhook-secret', '1712887200'))).rejects.toThrow('Paddle webhook signature timestamp is outside the allowed tolerance');
    await expect(service.handleWebhook('paddle-int-1', '{"event_id":', buildPaddleSignature('{"event_id":', 'paddle-webhook-secret'))).rejects.toThrow('Paddle webhook payload must be valid JSON');
  });

  it('marks claimed Paddle webhooks as failed when processing throws so they can be retried', async () => {
    const event = {
      event_id: 'evt_fail_1',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_fail',
        status: 'completed',
        currency_code: 'USD',
        created_at: '2026-04-22T10:00:00.000Z',
        details: { totals: { total: '2500' } },
      },
    };
    const rawBody = JSON.stringify(event);
    const failure = new Error('database unavailable');
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'paddle-int-1',
      provider: 'PADDLE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedWebhookSecret: tokenEncryptionService.encrypt('paddle-webhook-secret'),
      status: 'CONNECTED',
    } as any);
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-fail-1', processedAt: null } as any);
    mockedPrisma.paymentRecord.upsert.mockRejectedValueOnce(failure);

    await expect(service.handleWebhook('paddle-int-1', rawBody, buildPaddleSignature(rawBody, 'paddle-webhook-secret'))).rejects.toThrow('database unavailable');

    expect(mockedPrisma.paymentWebhookEvent.updateMany).toHaveBeenCalledWith({
      where: {
        paymentIntegrationId: 'paddle-int-1',
        workspaceId: 'workspace-1',
        externalEventId: 'evt_fail_1',
        processingAttemptId: expect.any(String),
        processedAt: null,
      },
      data: { status: 'FAILED', processingAttemptId: null },
    });
  });

  it('processes Paddle adjustment webhooks into normalized refunds', async () => {
    const event = {
      event_id: 'evt_refund_1',
      event_type: 'adjustment.created',
      data: {
        id: 'adj_webhook',
        action: 'refund',
        status: 'approved',
        transaction_id: 'txn_webhook',
        reason: 'customer_request',
        currency_code: 'USD',
        totals: { total: '700' },
        created_at: '2026-04-23T10:00:00.000Z',
      },
    };
    const rawBody = JSON.stringify(event);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'paddle-int-1',
      provider: 'PADDLE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedWebhookSecret: tokenEncryptionService.encrypt('paddle-webhook-secret'),
      status: 'CONNECTED',
    } as any);
    mockedPrisma.paymentWebhookEvent.create.mockResolvedValue({ id: 'event-refund-1', processedAt: null } as any);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue({ id: 'payment-record-1', personId: 'person-1' } as any);

    const result = await service.handleWebhook('paddle-int-1', rawBody, buildPaddleSignature(rawBody, 'paddle-webhook-secret'));

    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        paymentRecordId: 'payment-record-1',
        personId: 'person-1',
        provider: 'paddle',
        externalRefundId: 'adj_webhook',
        externalPaymentId: 'txn_webhook',
        amount: new MoneyDecimal(7),
        currency: 'USD',
        reason: 'customer_request',
      }),
    }));
    expect(mockedPrisma.paymentWebhookEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PROCESSED', processedAt: expect.any(Date) }),
    }));
    expect(result).toEqual({ duplicate: false, received: true, eventType: 'adjustment.created' });
  });
});
