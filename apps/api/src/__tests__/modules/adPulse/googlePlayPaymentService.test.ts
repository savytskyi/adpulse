import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
import prisma from '../../../lib/database';
import { GooglePlayPaymentService } from '../../../modules/adPulse/payments/googlePlayPaymentService';
import { paymentConnectionsService } from '../../../modules/adPulse/payments/paymentConnectionsService';
import { shouldProcessPaymentWebhook } from '../../../modules/adPulse/payments/paymentWebhookSubscriptionAccess';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'fixture' }]),
    paymentIntegration: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    paymentWebhookEvent: {
      create: jest.fn(),
      upsert: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    paymentRecord: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    paymentRefund: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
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

jest.mock('googleapis', () => {
  const googleAuthMock = jest.fn();
  const subscriptionsGetMock = jest.fn();
  const productsGetMock = jest.fn();
  const androidPublisherMock = jest.fn(() => ({
    orders: {
      get: jest.fn(async ({ orderId }: { orderId: string }) => ({
        data: {
          orderId, state: 'PROCESSED', createTime: '2024-04-12T02:00:00Z',
          total: orderId === 'GPA.1234' ? { currencyCode: 'USD', units: '14', nanos: 990000000 }
            : { currencyCode: 'USD', units: '3', nanos: 990000000 },
        },
      })),
    },
    purchases: {
      subscriptions: {
        get: subscriptionsGetMock,
      },
      products: {
        get: productsGetMock,
      },
    },
  }));

  return {
    google: {
      auth: {
        GoogleAuth: googleAuthMock,
      },
      androidpublisher: androidPublisherMock,
    },
    __googlePlayTestMocks: {
      googleAuthMock,
      subscriptionsGetMock,
      productsGetMock,
      androidPublisherMock,
    },
  };
});

jest.mock('../../../modules/adPulse/payments/paymentConnectionsService', () => ({
  paymentConnectionsService: {
    getOverview: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordPurchase: jest.fn(),
  },
}));

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedPaymentConnectionsService = paymentConnectionsService as jest.Mocked<typeof paymentConnectionsService>;
const mockedEventStore = adPulseEventStoreService as jest.Mocked<typeof adPulseEventStoreService>;
const mockShouldProcessPaymentWebhook = shouldProcessPaymentWebhook as jest.MockedFunction<typeof shouldProcessPaymentWebhook>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };
const { __googlePlayTestMocks } = jest.requireMock('googleapis') as {
  __googlePlayTestMocks: {
    googleAuthMock: jest.Mock;
    subscriptionsGetMock: jest.Mock;
    productsGetMock: jest.Mock;
    androidPublisherMock: jest.Mock;
  };
};
const {
  subscriptionsGetMock,
  productsGetMock,
} = __googlePlayTestMocks;

describe('GooglePlayPaymentService', () => {
  let service: GooglePlayPaymentService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.paymentWebhookEvent.create.mockReset();
    mockedPrisma.paymentWebhookEvent.updateMany.mockReset().mockResolvedValue({ count: 1 });
    mockedPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockedPrisma));
    process.env.BACKEND_URL = 'https://api.example.com';
    service = new GooglePlayPaymentService();
    mockedPaymentConnectionsService.getOverview.mockResolvedValue({
      statuses: [
        { provider: 'stripe', label: 'Stripe', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: true },
        { provider: 'apple_iap', label: 'Apple App Store', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: false },
        { provider: 'google_play', label: 'Google Play', status: 'CONNECTED', isConfigured: true, accountName: 'Pulse Android', lastSyncedAt: null, connectedAt: '2026-04-12T00:00:00.000Z', appName: 'Pulse Android', appIdentifier: 'com.adpulse.android', appIdentifierLabel: 'Package name', webhookUrl: 'https://api.example.com/api/ad-pulse/payments/google-play/webhook/google-int-1', webhookHeaderName: 'x-adpulse-webhook-token', hasWebhookSecret: true, supportsSync: false },
      ],
    });
    mockedEventStore.recordPurchase.mockResolvedValue({ id: 'purchase-1' } as any);
    mockShouldProcessPaymentWebhook.mockResolvedValue(true);
  });

  it('connects Google Play credentials and returns the overview', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ id: 'google-int-1' } as any);

    const result = await service.connect(scope, {
      appName: 'Pulse Android',
      packageName: 'com.adpulse.android',
      serviceAccountJson: '{"client_email":"service@example.com","private_key":"-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"}',
      webhookSecret: 'google-webhook-secret',
      productCatalogJson: '{"coins_100":{"amount":4.99,"currency":"USD","label":"100 Coins"}}',
    });

    expect(mockedPrisma.paymentIntegration.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'GOOGLE_PLAY',
        externalAccountId: 'com.adpulse.android',
        accountName: 'Pulse Android',
        encryptedApiKey: expect.any(String),
        encryptedWebhookSecret: expect.any(String),
        webhookEndpointId: expect.any(String),
        metadata: expect.objectContaining({
          productCatalog: {
            coins_100: {
              amount: 4.99,
              currency: 'USD',
              label: '100 Coins',
            },
          },
        }),
      }),
    }));
    expect(result.statuses[2]).toEqual(expect.objectContaining({ provider: 'google_play' }));
  });

  it('verifies Google Play subscription purchases and stores normalized payments', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'google-int-1',
      provider: 'GOOGLE_PLAY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse Android',
      externalAccountId: 'com.adpulse.android',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        client_email: 'service@example.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: { appName: 'Pulse Android', packageName: 'com.adpulse.android' },
    } as any);
    mockedPrisma.paymentWebhookEvent.upsert.mockResolvedValue({ processedAt: null } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-1',
      externalPaymentId: 'GPA.1234',
      amount: 14.99,
      currency: 'USD',
    } as any);
    subscriptionsGetMock.mockResolvedValue({
      data: {
        orderId: 'GPA.1234',
        linkedPurchaseToken: 'synthetic-linked-purchase-token',
        priceAmountMicros: '14990000',
        priceCurrencyCode: 'USD',
        countryCode: 'US',
        obfuscatedExternalAccountId: 'account-1',
      },
    });

    const body = {
      message: {
        messageId: 'message-1',
        data: Buffer.from(JSON.stringify({
          packageName: 'com.adpulse.android',
          eventTimeMillis: '1712887200000',
          subscriptionNotification: {
            notificationType: 4,
            purchaseToken: 'synthetic-google-purchase-token',
            subscriptionId: 'pro_monthly',
          },
        })).toString('base64'),
      },
    };

    const result = await service.handleWebhook('google-int-1', 'secret-1', body);

    expect(subscriptionsGetMock).toHaveBeenCalledWith({
      packageName: 'com.adpulse.android',
      subscriptionId: 'pro_monthly',
      token: 'synthetic-google-purchase-token',
    });
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'google_play',
        externalPaymentId: 'GPA.1234',
        amount: new MoneyDecimal(14.99),
        sourceLabel: 'Pulse Android',
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'GOOGLE_PLAY',
      externalId: 'GPA.1234',
      amount: new MoneyDecimal(14.99),
      externalIdentities: expect.arrayContaining([
        expect.objectContaining({ type: 'google_play_obfuscated_account_id', value: 'account-1' }),
      ]),
    }), mockedPrisma);
    const stored = JSON.stringify([
      mockedPrisma.paymentWebhookEvent.upsert.mock.calls,
      mockedPrisma.paymentRecord.upsert.mock.calls,
      mockedEventStore.recordPurchase.mock.calls,
    ]);
    expect(stored).not.toContain('synthetic-');
    expect(result).toEqual(expect.objectContaining({ duplicate: false, received: true, eventType: 'purchase' }));
  });

  it('rejects Google Play notifications with an invalid webhook token', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'google-int-1',
      provider: 'GOOGLE_PLAY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse Android',
      externalAccountId: 'com.adpulse.android',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        client_email: 'service@example.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: { appName: 'Pulse Android', packageName: 'com.adpulse.android' },
    } as any);

    await expect(service.handleWebhook('google-int-1', 'wrong-token', {
      message: {
        data: Buffer.from(JSON.stringify({
          packageName: 'com.adpulse.android',
          subscriptionNotification: {
            notificationType: 4,
            purchaseToken: 'purchase-token-1',
            subscriptionId: 'pro_monthly',
          },
        })).toString('base64'),
      },
    })).rejects.toThrow('Invalid Google Play webhook token');

    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
  });

  it('uses the Google order total and only uses the catalog for its product label', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'google-int-1',
      provider: 'GOOGLE_PLAY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse Android',
      externalAccountId: 'com.adpulse.android',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        client_email: 'service@example.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: {
        appName: 'Pulse Android',
        packageName: 'com.adpulse.android',
        productCatalog: {
          coins_100: {
            amount: 4.99,
            currency: 'USD',
            label: '100 Coins',
          },
        },
      },
    } as any);
    mockedPrisma.paymentWebhookEvent.upsert.mockResolvedValue({ processedAt: null } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-2',
      paymentKind: 'one_time',
      externalPaymentId: 'GPA.5678',
      amount: 4.99,
      currency: 'USD',
    } as any);
    productsGetMock.mockResolvedValue({
      data: {
        orderId: 'GPA.5678',
        obfuscatedExternalAccountId: 'account-2',
      },
    });

    const body = {
      message: {
        messageId: 'message-2',
        data: Buffer.from(JSON.stringify({
          packageName: 'com.adpulse.android',
          eventTimeMillis: '1712887200000',
          oneTimeProductNotification: {
            notificationType: 1,
            purchaseToken: 'purchase-token-2',
            sku: 'coins_100',
          },
        })).toString('base64'),
      },
    };

    const result = await service.handleWebhook('google-int-1', 'secret-1', body);

    expect(productsGetMock).toHaveBeenCalledWith({
      packageName: 'com.adpulse.android',
      productId: 'coins_100',
      token: 'purchase-token-2',
    });
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalPaymentId: 'GPA.5678',
        amount: new MoneyDecimal(3.99),
        currency: 'USD',
        productName: '100 Coins',
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'GOOGLE_PLAY',
      purchaseKind: 'one_time',
      externalId: 'GPA.5678',
      amount: new MoneyDecimal(3.99),
    }), mockedPrisma);
    expect(result).toEqual(expect.objectContaining({ duplicate: false, received: true, eventType: 'purchase' }));
  });
});
