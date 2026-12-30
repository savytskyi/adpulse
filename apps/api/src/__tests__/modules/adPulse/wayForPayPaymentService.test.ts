import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
import axios from 'axios';
import prisma from '../../../lib/database';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';
import { identityResolutionService } from '../../../modules/adPulse/events/identityResolutionService';
import { paymentConnectionsService } from '../../../modules/adPulse/payments/paymentConnectionsService';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { WayForPayPaymentService } from '../../../modules/adPulse/payments/wayForPayPaymentService';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'fixture' }]),
    $executeRaw: jest.fn(),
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
    },
    paymentRefund: {
      findUnique: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
    },
    adPulsePurchase: {
      update: jest.fn(),
    },
  },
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
const mockedIdentityResolutionService = identityResolutionService as jest.Mocked<typeof identityResolutionService>;
const mockedPaymentConnectionsService = paymentConnectionsService as jest.Mocked<typeof paymentConnectionsService>;
const mockedEventStore = adPulseEventStoreService as jest.Mocked<typeof adPulseEventStoreService>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('WayForPayPaymentService', () => {
  let service: WayForPayPaymentService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.paymentIntegration.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockedPrisma));
    mockedAxios.post.mockReset();
    service = new WayForPayPaymentService();
    mockedPaymentConnectionsService.getOverview.mockResolvedValue({
      statuses: [
        { provider: 'stripe', label: 'Stripe', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: true },
        { provider: 'apple_iap', label: 'Apple App Store', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: false },
        { provider: 'google_play', label: 'Google Play', status: 'DISCONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, supportsSync: false },
        { provider: 'wayforpay', label: 'WayForPay', status: 'CONNECTED', isConfigured: true, accountName: 'merchant_test_1', lastSyncedAt: null, connectedAt: '2026-04-12T00:00:00.000Z', appName: 'merchant_test_1', appIdentifier: 'merchant_test_1', appIdentifierLabel: 'Merchant account', supportsSync: true },
      ],
    });
    mockedEventStore.recordPurchase.mockResolvedValue({ id: 'purchase-1' } as any);
    mockedEventStore.linkPurchaseToPerson.mockResolvedValue(undefined as any);
    mockedIdentityResolutionService.resolvePerson.mockResolvedValue({
      person: { id: 'person-1' },
      created: false,
    } as any);
    mockedIdentityResolutionService.recalculatePersonRevenue.mockResolvedValue(undefined as any);
    mockedPrisma.paymentRecord.update.mockResolvedValue({ id: 'payment-record-1' } as any);
    mockedPrisma.adPulsePurchase.update.mockResolvedValue({ id: 'purchase-1' } as any);
  });

  it('connects WayForPay credentials and triggers the initial payment sync', async () => {
    mockedAxios.post.mockResolvedValue({
      data: {
        reason: 'Ok',
        reasonCode: 1100,
        transactionList: [],
      },
    } as any);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.paymentIntegration.upsert.mockResolvedValue({ ...scope, id: 'wayforpay-int-1', generation: 0 } as any);
    const result = await service.connect(scope, {
      merchantAccount: 'merchant_test_1',
      secretKey: 'secret-123456',
    });

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.wayforpay.com/api',
      expect.objectContaining({
        transactionType: 'TRANSACTION_LIST',
        merchantAccount: 'merchant_test_1',
      }),
      expect.any(Object),
    );
    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalAccountId: 'merchant_test_1',
        encryptedApiKey: expect.any(String),
      }),
    }));
    expect(result.statuses[3]).toEqual(expect.objectContaining({ provider: 'wayforpay' }));
  });

  it('syncs approved WayForPay transactions, creates refunds from refund states, and records attributed purchases', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'wayforpay-int-1',
      provider: 'WAYFORPAY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'merchant_test_1',
      externalAccountId: 'merchant_test_1',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        merchantAccount: 'merchant_test_1',
        secretKey: 'secret-123456',
      })),
      status: 'CONNECTED',
    } as any);
    mockedAxios.post
      .mockResolvedValueOnce({
        data: {
          reason: 'Ok',
          reasonCode: 1100,
          transactionList: [
            {
              transactionType: 'PURCHASE',
              orderReference: 'order-1',
              createdDate: '1712887200',
              processingDate: '1712887200',
              amount: '149.99',
              currency: 'UAH',
              transactionStatus: 'Refunded',
              email: 'buyer@example.com',
              phone: '+380971112233',
              paymentSystem: 'card',
              reasonCode: '1100',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          reason: 'Ok',
          reasonCode: 1100,
          orderReference: 'order-1',
          amount: '149.99',
          currency: 'UAH',
          processingDate: '1712888200',
          transactionStatus: 'Refunded',
          refundAmount: '149.99',
        },
      } as any);
    mockedPrisma.paymentRecord.upsert.mockResolvedValue({
      id: 'payment-record-1',
      externalPaymentId: 'merchant_test_1:order-1',
      amount: 149.99,
      currency: 'UAH',
      occurredAt: new Date('2024-04-11T10:00:00.000Z'),
    } as any);

    const result = await service.syncRecent(scope, 7);

    expect(mockedPrisma.paymentRecord.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        workspaceId: scope.workspaceId,
        provider: 'wayforpay',
        externalPaymentId: 'merchant_test_1:order-1',
        customerEmail: 'buyer@example.com',
        metadata: expect.objectContaining({
          fee: null,
        }),
      }),
    }));
    expect(mockedPrisma.paymentRefund.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        workspaceId: scope.workspaceId,
        provider: 'wayforpay',
        externalRefundId: 'merchant_test_1:order-1:refund',
        amount: new MoneyDecimal(149.99),
      }),
    }));
    expect(mockedEventStore.recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'WAYFORPAY',
      email: 'buyer@example.com',
      externalId: 'merchant_test_1:order-1',
      amount: new MoneyDecimal(149.99),
      externalIdentities: expect.arrayContaining([
        expect.objectContaining({ type: 'phone', value: '+380971112233' }),
      ]),
    }), mockedPrisma);
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 1,
      storedRefundCount: 1,
    }));
  });

  it('does not treat voided WayForPay transactions as gross revenue', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'wayforpay-int-1',
      provider: 'WAYFORPAY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'merchant_test_1',
      externalAccountId: 'merchant_test_1',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        merchantAccount: 'merchant_test_1',
        secretKey: 'secret-123456',
      })),
      status: 'CONNECTED',
    } as any);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        reason: 'Ok',
        reasonCode: 1100,
        transactionList: [
          {
            transactionType: 'PURCHASE',
            orderReference: 'order-voided',
            createdDate: '1712887200',
            processingDate: '1712887200',
            amount: '149.99',
            currency: 'UAH',
            transactionStatus: 'Refunded/Voided',
            email: 'buyer@example.com',
            reasonCode: '1100',
          },
        ],
      },
    } as any);

    const result = await service.syncRecent(scope, 7);

    expect(mockedPrisma.paymentRecord.upsert).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentRefund.createMany).not.toHaveBeenCalled();
    expect(mockedEventStore.recordPurchase).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      storedPaymentCount: 0,
      storedRefundCount: 0,
    }));
  });

  it('marks WayForPay as reconnect required when credential-based sync fails', async () => {
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue({
      id: 'wayforpay-int-1',
      provider: 'WAYFORPAY',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      accountName: 'merchant_test_1',
      externalAccountId: 'merchant_test_1',
      encryptedApiKey: tokenEncryptionService.encrypt(JSON.stringify({
        merchantAccount: 'merchant_test_1',
        secretKey: 'wrong-secret',
      })),
      status: 'CONNECTED',
    } as any);
    mockedAxios.post.mockResolvedValue({
      data: {
        reason: 'Invalid signature.',
        reasonCode: 1113,
      },
    } as any);

    await expect(service.syncRecent(scope, 7)).rejects.toThrow('Invalid signature.');

    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'wayforpay-int-1' }),
      data: expect.objectContaining({
        status: 'RECONNECT_REQUIRED',
      }),
    }));
  });

});
