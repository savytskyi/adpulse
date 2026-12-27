import { Prisma } from '../../../generated/prisma/client';
import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
import { generateKeyPairSync } from 'crypto';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import prisma from '../../../lib/database';
import { AppleIapPaymentService } from '../../../modules/adPulse/payments/appleIapPaymentService';
import { paymentConnectionsService } from '../../../modules/adPulse/payments/paymentConnectionsService';
import { shouldProcessPaymentWebhook } from '../../../modules/adPulse/payments/paymentWebhookSubscriptionAccess';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'fixture' }]),
    $executeRaw: jest.fn(),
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

jest.mock('axios');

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

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedPaymentConnectionsService = paymentConnectionsService as jest.Mocked<typeof paymentConnectionsService>;
const mockedEventStore = adPulseEventStoreService as jest.Mocked<typeof adPulseEventStoreService>;
const mockShouldProcessPaymentWebhook = shouldProcessPaymentWebhook as jest.MockedFunction<typeof shouldProcessPaymentWebhook>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };
const appleKeys = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});

function buildSignedPayload(payload: Record<string, unknown>) {
  return jwt.sign(payload, appleKeys.privateKey, {
    algorithm: 'ES256',
    header: { kid: 'test-key' },
  });
}

describe('AppleIapPaymentService', () => {
  let service: AppleIapPaymentService;
  const originalAppleJwsPublicKey = process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.paymentWebhookEvent.create.mockReset();
    mockedPrisma.paymentWebhookEvent.updateMany.mockReset().mockResolvedValue({ count: 1 });
    mockedPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockedPrisma));
    process.env.BACKEND_URL = 'https://api.example.com';
    process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM = appleKeys.publicKey;
    service = new AppleIapPaymentService();
    mockedPaymentConnectionsService.getOverview.mockResolvedValue({
      statuses: [
        { provider: 'stripe', label: 'Stripe', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: true },
        { provider: 'apple_iap', label: 'Apple App Store', status: 'CONNECTED', isConfigured: true, accountName: 'Pulse iOS', lastSyncedAt: null, connectedAt: '2026-04-12T00:00:00.000Z', appName: 'Pulse iOS', appIdentifier: 'com.adpulse.ios', appIdentifierLabel: 'Bundle ID', environment: 'production', webhookUrl: 'https://api.example.com/api/ad-pulse/payments/apple-iap/webhook/apple-int-1', webhookHeaderName: 'x-adpulse-webhook-token', hasWebhookSecret: true, supportsSync: false },
        { provider: 'google_play', label: 'Google Play', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: false },
      ],
    });
    mockedEventStore.recordPurchase.mockResolvedValue({ id: 'purchase-1' } as any);
    mockShouldProcessPaymentWebhook.mockResolvedValue(true);
  });

  afterAll(() => {
    if (originalAppleJwsPublicKey === undefined) {
      delete process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM;
      return;
    }

    process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM = originalAppleJwsPublicKey;
  });

  it('connects Apple App Store credentials and returns the overview', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ id: 'apple-int-1' } as any);

    const result = await service.connect(scope, {
      appName: 'Pulse iOS',
      bundleId: 'com.adpulse.ios',
      appAppleId: '123456789',
      issuerId: 'issuer-1',
      keyId: 'key-1',
      privateKey: appleKeys.privateKey,
      webhookSecret: 'apple-webhook-secret',
      environment: 'production',
    });

    expect(mockedPrisma.paymentIntegration.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'APPLE_IAP',
        externalAccountId: 'com.adpulse.ios',
        accountName: 'Pulse iOS',
        encryptedApiKey: expect.any(String),
        encryptedWebhookSecret: expect.any(String),
        webhookEndpointId: expect.any(String),
      }),
    }));
    expect(mockedPaymentConnectionsService.getOverview).toHaveBeenCalledWith(scope);
    expect(result.statuses[1]).toEqual(expect.objectContaining({ provider: 'apple_iap' }));
  });

  it('verifies Apple purchase notifications and stores normalized payments', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'apple-int-1',
      provider: 'APPLE_IAP',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse iOS',
      externalAccountId: 'com.adpulse.ios',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: appleKeys.privateKey,
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: { appName: 'Pulse iOS', bundleId: 'com.adpulse.ios', environment: 'production' },
    } as any);
    mockedPrisma.paymentWebhookEvent.upsert.mockResolvedValue({ processedAt: null } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-1',
      externalPaymentId: 'txn-1',
      amount: 14.99,
      currency: 'USD',
    } as any);
    mockedAxios.get.mockResolvedValue({
      data: {
        signedTransactionInfo: buildSignedPayload({
          transactionId: 'txn-1',
          originalTransactionId: 'orig-1',
          appAccountToken: 'app-account-1',
          productId: 'pro_monthly',
          type: 'Auto-Renewable Subscription',
          price: 14990,
          currency: 'USD',
          purchaseDate: 1712887200000,
          storefront: 'USA',
        }),
      },
    } as any);

    const result = await service.handleWebhook('apple-int-1', 'secret-1', {
      signedPayload: buildSignedPayload({
        notificationUUID: 'notif-1',
        notificationType: 'SUBSCRIBED',
        subtype: 'INITIAL_BUY',
        data: {
          signedTransactionInfo: buildSignedPayload({
            transactionId: 'txn-1',
            productId: 'pro_monthly',
            type: 'Auto-Renewable Subscription',
            price: 14990,
            currency: 'USD',
            purchaseDate: 1712887200000,
          }),
        },
      }),
    });

    expect(mockedAxios.get).toHaveBeenCalledWith(
      'https://api.storekit.itunes.apple.com/inApps/v1/transactions/txn-1',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: expect.stringContaining('Bearer ') }) }),
    );
    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'apple_iap',
        externalPaymentId: 'txn-1',
        amount: new MoneyDecimal(14.99),
        sourceLabel: 'Pulse iOS',
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'APPLE_IAP',
      externalId: 'txn-1',
      amount: new MoneyDecimal(14.99),
      externalIdentities: expect.arrayContaining([
        expect.objectContaining({ type: 'apple_app_account_token', value: 'app-account-1' }),
      ]),
    }), mockedPrisma);
    expect(result).toEqual(expect.objectContaining({ duplicate: false, received: true, eventType: 'purchase' }));
  });

  it('treats an already processed Apple notification as a duplicate', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'apple-int-1',
      provider: 'APPLE_IAP',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse iOS',
      externalAccountId: 'com.adpulse.ios',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: appleKeys.privateKey,
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: { appName: 'Pulse iOS', bundleId: 'com.adpulse.ios', environment: 'production' },
    } as any);
    mockedPrisma.paymentWebhookEvent.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Duplicate', {
      code: 'P2002', clientVersion: 'test',
    }));
    mockedPrisma.paymentWebhookEvent.updateMany.mockResolvedValueOnce({ count: 0 });
    mockedPrisma.paymentWebhookEvent.findUnique.mockResolvedValueOnce({ processedAt: new Date('2026-04-12T00:00:00.000Z') } as any);

    const result = await service.handleWebhook('apple-int-1', 'secret-1', {
      signedPayload: buildSignedPayload({ notificationUUID: 'notif-1', notificationType: 'SUBSCRIBED' }),
    });

    expect(result).toEqual({ duplicate: true, received: true });
    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
  });

  it('uses the Apple revocation date and transaction identity to dedupe refunds', async () => {
    const revocationTimestamp = 1712973600000;

    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'apple-int-1',
      provider: 'APPLE_IAP',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse iOS',
      externalAccountId: 'com.adpulse.ios',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: appleKeys.privateKey,
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: { appName: 'Pulse iOS', bundleId: 'com.adpulse.ios', environment: 'production' },
    } as any);
    mockedPrisma.paymentWebhookEvent.upsert.mockResolvedValue({ processedAt: null } as any);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue({ id: 'payment-record-1', amount: 14.99, currency: 'USD' } as any);
    mockedAxios.get.mockResolvedValue({
      data: {
        signedTransactionInfo: buildSignedPayload({
          transactionId: 'txn-1',
          originalTransactionId: 'orig-1',
          productId: 'pro_monthly',
          type: 'Auto-Renewable Subscription',
          price: 14990,
          currency: 'USD',
          purchaseDate: 1712887200000,
          revocationDate: revocationTimestamp,
          bundleId: 'com.adpulse.ios',
        }),
      },
    } as any);

    await service.handleWebhook('apple-int-1', 'secret-1', {
      signedPayload: buildSignedPayload({
        notificationUUID: 'notif-refund-1',
        notificationType: 'REFUND',
        data: {
          signedTransactionInfo: buildSignedPayload({
            transactionId: 'txn-1',
            revocationDate: revocationTimestamp,
          }),
        },
      }),
    });

    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalRefundId: 'apple-refund:txn-1',
        occurredAt: new Date(revocationTimestamp),
      }),
    }));
  });

  it('rejects Apple webhook requests with an invalid token', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'apple-int-1',
      provider: 'APPLE_IAP',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse iOS',
      externalAccountId: 'com.adpulse.ios',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: appleKeys.privateKey,
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: { appName: 'Pulse iOS', bundleId: 'com.adpulse.ios', environment: 'production' },
    } as any);

    await expect(service.handleWebhook('apple-int-1', 'wrong-token', {
      signedPayload: buildSignedPayload({ notificationUUID: 'notif-1', notificationType: 'SUBSCRIBED' }),
    })).rejects.toThrow('Invalid Apple App Store webhook token');

    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
  });

  it('rejects unsigned Apple webhook payloads before recording the event', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'apple-int-1',
      provider: 'APPLE_IAP',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'Pulse iOS',
      externalAccountId: 'com.adpulse.ios',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: appleKeys.privateKey,
      })),
      encryptedWebhookSecret: tokenEncryptionService.encrypt('secret-1'),
      metadata: { appName: 'Pulse iOS', bundleId: 'com.adpulse.ios', environment: 'production' },
    } as any);

    const unsignedPayload = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from(JSON.stringify({ notificationUUID: 'notif-1' })).toString('base64url')}.signature`;

    await expect(service.handleWebhook('apple-int-1', 'secret-1', {
      signedPayload: unsignedPayload,
    })).rejects.toThrow('Apple signedPayload is missing a notification UUID');

    expect(mockedPrisma.paymentWebhookEvent.create).not.toHaveBeenCalled();
  });
});
