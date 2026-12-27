import prisma from '../../../lib/database';
import { Prisma } from '../../../generated/prisma/client';
import { PaymentReportingService } from '../../../modules/adPulse/payments/paymentReportingService';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
    user: {
      findUnique: jest.fn(),
    },
    reportConfig: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    paymentIntegration: { findMany: jest.fn().mockResolvedValue([]) },
    paymentRecord: {
      findMany: jest.fn(),
    },
    paymentRefund: {
      findMany: jest.fn(),
    },
  },
}));

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('PaymentReportingService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.$transaction as jest.Mock).mockImplementation((read) => read(prisma));
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([]);
    mockedPrisma.user.findUnique.mockResolvedValue({ preferredCurrency: 'USD' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC', reportPeriod: 'LAST_7_DAYS' } as any);
    mockedPrisma.reportConfig.findFirst.mockResolvedValue({ timezone: 'UTC', reportPeriod: 'LAST_7_DAYS' } as any);
  });

  it('queries payment reports by selected workspace for same-owner isolation', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([] as any);
    const service = new PaymentReportingService({
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any);
    const selectedScope = { userId: 'user-1', workspaceId: 'workspace-2' };

    await service.getPaymentsReport(selectedScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-11',
      includeSourceContributionPoints: true,
    });

    expect(mockedPrisma.reportConfig.findFirst).toHaveBeenCalledWith({
      where: selectedScope,
      select: { timezone: true, reportPeriod: true },
    });
    for (const call of mockedPrisma.paymentRecord.findMany.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({
        where: expect.objectContaining(selectedScope),
      }));
    }
    for (const call of mockedPrisma.paymentRefund.findMany.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({
        where: expect.objectContaining(selectedScope),
      }));
    }
  });

  it('observes coverage before the ledger and keeps an observed unconfigured provider outside complete coverage', async () => {
    mockedPrisma.paymentIntegration.findMany.mockResolvedValueOnce([{
      provider: 'STRIPE', generation: 1, status: 'CONNECTED', lastSyncedAt: new Date('2026-04-15'),
      coverageWindows: [{ generation: 1, coveredFrom: new Date('2026-04-10'), coveredUntil: new Date('2026-04-11') }],
    }] as never);
    mockedPrisma.paymentRecord.findMany.mockResolvedValueOnce([
      { provider: 'paddle', amount: 25, currency: 'USD', occurredAt: new Date('2026-04-10T12:00:00Z') },
    ] as never);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    const report = await new PaymentReportingService().getPaymentsReport(scope, {
      startDate: '2026-04-10', endDate: '2026-04-10', comparisonRange: null,
    });
    expect(mockedPrisma.paymentIntegration.findMany.mock.invocationCallOrder[0]).toBeLessThan(mockedPrisma.paymentRecord.findMany.mock.invocationCallOrder[0]!);
    expect(report.availability).toMatchObject({ state: 'partial', uncoveredProviders: ['paddle'] });
    expect(report.summary?.exact?.netReceived).toBe('25');
  });

  it('builds payment summaries, comparison deltas, and insights from normalized records', async () => {
    mockedPrisma.paymentIntegration.findMany.mockResolvedValueOnce([{
      provider: 'STRIPE', generation: 1, status: 'CONNECTED', lastSyncedAt: new Date('2026-04-15'),
      coverageWindows: [{ generation: 1, coveredFrom: new Date('2026-03-01'), coveredUntil: new Date('2026-04-15') }],
    }] as never);
    mockedPrisma.paymentRecord.findMany
      .mockResolvedValueOnce([
        {
          provider: 'stripe',
          externalPaymentId: 'payment-1',
          customerEmail: 'buyer@example.com',
          amount: 120,
          currency: 'USD',
          occurredAt: new Date('2026-04-10T10:00:00.000Z'),
          sourceLabel: 'Pro Monthly',
          sourceType: 'price',
          productName: 'Pro',
          priceName: 'Pro Monthly',
        },
        {
          provider: 'stripe',
          externalPaymentId: 'payment-2',
          customerEmail: 'buyer@example.com',
          amount: 80,
          currency: 'USD',
          occurredAt: new Date('2026-04-11T10:00:00.000Z'),
          sourceLabel: 'Coaching',
          sourceType: 'product',
          productName: 'Coaching',
          priceName: null,
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          provider: 'stripe',
          externalPaymentId: 'payment-3',
          customerEmail: 'buyer-older@example.com',
          amount: 60,
          currency: 'USD',
          occurredAt: new Date('2026-04-03T10:00:00.000Z'),
          sourceLabel: 'Pro Monthly',
          sourceType: 'price',
          productName: 'Pro',
          priceName: 'Pro Monthly',
        },
      ] as any);
    mockedPrisma.paymentRefund.findMany
      .mockResolvedValueOnce([
        {
          provider: 'stripe',
          amount: 20,
          currency: 'USD',
          occurredAt: new Date('2026-04-11T12:00:00.000Z'),
          externalPaymentId: 'ch_1',
          paymentRecord: {
            sourceLabel: 'Pro Monthly',
            sourceType: 'price',
            productName: 'Pro',
            priceName: 'Pro Monthly',
          },
        },
      ] as any)
      .mockResolvedValueOnce([] as any);

    const fxRateService = {
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const service = new PaymentReportingService(fxRateService);
    const result = await service.getPaymentsReport(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-11',
      includeSourceContributionPoints: true,
    });

    expect(result.summary).toMatchObject({
      grossReceived: 200,
      refunds: 20,
      netReceived: 180,
      paymentCount: 2,
      uniquePayerCount: 0,
      unidentifiedPaymentCount: 2,
      refundCount: 1,
    });
    expect(result.comparison).toEqual(expect.objectContaining({
      summary: expect.objectContaining({
        grossReceived: 60,
        refunds: 0,
        netReceived: 60,
        uniquePayerCount: 0,
      }),
      deltas: expect.objectContaining({
        grossReceived: 233.33,
        netReceived: 200,
        uniquePayerCount: 0,
      }),
    }));
    expect(result.insights).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'payment_growth' }),
    ]));
    expect(result.sourceBreakdown[0]).toEqual(expect.objectContaining({
      label: 'Pro Monthly',
      grossReceived: 120,
      refunds: 20,
      netReceived: 100,
    }));
    expect(result.points).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: '2026-04-10', grossReceived: 120, netReceived: 120 }),
      expect.objectContaining({ date: '2026-04-11', grossReceived: 80, refunds: 20, netReceived: 60 }),
    ]));
    expect(result.sourceContributionPoints).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: '2026-04-10', label: 'Pro Monthly', grossReceived: 120, netReceived: 120 }),
      expect.objectContaining({ date: '2026-04-11', label: 'Pro Monthly', refunds: 20, netReceived: -20 }),
      expect.objectContaining({ date: '2026-04-11', label: 'Coaching', grossReceived: 80, netReceived: 80 }),
    ]));
  });

  it('detects payment drops and refund spikes while counting stable payer identifiers', async () => {
    mockedPrisma.paymentIntegration.findMany.mockResolvedValueOnce([{
      provider: 'SHOPIFY', generation: 1, status: 'CONNECTED', lastSyncedAt: new Date('2026-04-15'),
      coverageWindows: [{ generation: 1, coveredFrom: new Date('2026-03-01'), coveredUntil: new Date('2026-04-15') }],
    }] as never);
    mockedPrisma.paymentRecord.findMany
      .mockResolvedValueOnce([
        {
          provider: 'shopify',
          externalCustomerId: ' customer-1 ',
          externalPaymentId: 'payment-1',
          customerEmail: 'ignored@example.com',
          amount: 100,
          currency: 'USD',
          occurredAt: new Date('2026-04-10T10:00:00.000Z'),
          productName: 'Creator Course',
          priceName: null,
          sourceLabel: null,
          sourceType: null,
        },
        {
          provider: 'shopify',
          externalPaymentId: null,
          customerEmail: null,
          metadata: { phone: ' +15551234567 ' },
          amount: 20,
          currency: 'USD',
          occurredAt: new Date('2026-04-11T10:00:00.000Z'),
          sourceLabel: 'Add-on',
          sourceType: 'product',
          productName: 'Add-on',
          priceName: null,
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          provider: 'shopify',
          externalPaymentId: 'previous-payment-1',
          amount: 300,
          currency: 'USD',
          occurredAt: new Date('2026-04-08T10:00:00.000Z'),
          sourceLabel: 'Creator Course',
          sourceType: 'product',
        },
      ] as any);
    mockedPrisma.paymentRefund.findMany
      .mockResolvedValueOnce([
        {
          provider: 'shopify',
          externalPaymentId: 'payment-1',
          amount: 60,
          currency: 'USD',
          occurredAt: new Date('2026-04-11T12:00:00.000Z'),
          paymentRecord: null,
        },
      ] as any)
      .mockResolvedValueOnce([] as any);
    // The refund has no linked payment row, so its source is looked up by the provider's payment id.
    mockedPrisma.paymentRecord.findMany.mockResolvedValueOnce([
      { provider: 'shopify', externalPaymentId: 'payment-1', productName: 'Creator Course', priceName: null, sourceLabel: null, sourceType: null },
    ] as any);

    const service = new PaymentReportingService({
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any);

    const result = await service.getPaymentsReport(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-11',
    });

    expect(result.summary).toMatchObject({
      grossReceived: 120,
      refunds: 60,
      netReceived: 60,
      paymentCount: 2,
      uniquePayerCount: 1,
      unidentifiedPaymentCount: 1,
      refundCount: 1,
    });
    expect(result.comparison?.summary).toEqual(expect.objectContaining({
      grossReceived: 300,
      netReceived: 300,
      uniquePayerCount: 0,
    }));
    expect(result.insights).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'payment_drop', tone: 'warning' }),
      expect.objectContaining({ type: 'refund_spike', tone: 'warning' }),
    ]));
    expect(result.insights).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'payment_growth' }),
    ]));
    expect(result.providerBreakdown).toEqual([
      expect.objectContaining({
        label: 'Shopify',
        grossReceived: 120,
        refunds: 60,
        netReceived: 60,
        uniquePayerCount: 1,
      }),
    ]);
    expect(result.sourceBreakdown).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Creator Course', grossReceived: 100, refunds: 60, netReceived: 40, sourceType: null }),
    ]));
    expect(result.sourceBreakdown).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'payment-1', sourceType: 'refund' }),
    ]));
  });

  it('groups omitted sales and refund sources into a reconciled Other row', async () => {
    mockedPrisma.paymentRecord.findMany
      .mockResolvedValueOnce(Array.from({ length: 11 }, (_, index) => ({
        provider: 'stripe',
        externalPaymentId: `payment-${index}`,
        amount: 200 - index,
        currency: 'USD',
        occurredAt: new Date('2026-04-10T10:00:00.000Z'),
        sourceLabel: `Source ${index}`,
        sourceType: 'price',
      })) as any)
      .mockResolvedValueOnce([] as any);
    mockedPrisma.paymentRefund.findMany
      .mockResolvedValueOnce([
        {
          provider: 'stripe',
          amount: 25,
          currency: 'USD',
          occurredAt: new Date('2026-04-10T12:00:00.000Z'),
          externalPaymentId: 'refund-only-source',
          paymentRecord: null,
        },
      ] as any)
      .mockResolvedValueOnce([] as any);

    const service = new PaymentReportingService({
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any);

    const result = await service.getPaymentsReport(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      includeSourceContributionPoints: true,
    });

    expect(result.sourceBreakdown.length).toBe(11);
    expect(result.sourceBreakdown).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Other sources', refunds: 25, refundCount: 1, sourceType: 'other_sources' }),
    ]));
    expect(result.sourceContributionPoints).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Other sources', refunds: 25, refundCount: 1, netReceived: 165 }),
    ]));
  });

  it('returns provider-scoped daily rows for payment chart overlays', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        externalPaymentId: 'payment-1',
        amount: 99,
        currency: 'USD',
        occurredAt: new Date('2026-04-10T10:00:00.000Z'),
      },
    ] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        amount: 9,
        currency: 'USD',
        occurredAt: new Date('2026-04-10T12:00:00.000Z'),
      },
    ] as any);

    const fxRateService = {
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const service = new PaymentReportingService(fxRateService);
    const result = await service.getDailyPaymentRows(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-11',
      paymentProviders: ['stripe'],
    });

    expect(result.sources).toEqual([
      {
        provider: 'stripe',
        providerLabel: 'Stripe',
        sourceId: 'stripe',
        sourceName: 'Stripe',
      },
    ]);
    expect(result.rows).toEqual([
      {
        date: '2026-04-10',
        provider: 'stripe',
        sourceId: 'stripe',
        sourceName: 'Stripe',
        grossAmount: 99,
        refundAmount: 9,
        netAmount: 90,
        paymentCount: 1,
        refundCount: 1,
      },
    ]);
  });

  it('converts Decimal payment amounts before summarizing daily rows', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        externalPaymentId: 'payment-1',
        amount: new Prisma.Decimal('10.125'),
        currency: 'USD',
        occurredAt: new Date('2026-04-10T10:00:00.000Z'),
      },
    ] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        amount: new Prisma.Decimal('0.125'),
        currency: 'USD',
        occurredAt: new Date('2026-04-10T12:00:00.000Z'),
      },
    ] as any);

    const service = new PaymentReportingService({
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any);
    const result = await service.getDailyPaymentRows(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      paymentProviders: ['stripe'],
    });

    expect(result.rows[0]).toEqual(expect.objectContaining({
      grossAmount: 10.125,
      refundAmount: 0.125,
      netAmount: 10,
    }));
  });

  it('still exposes payment sources for refund-only windows', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        amount: 15,
        currency: 'USD',
        occurredAt: new Date('2026-04-10T12:00:00.000Z'),
      },
    ] as any);

    const fxRateService = {
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const service = new PaymentReportingService(fxRateService);
    const result = await service.getDailyPaymentRows(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      paymentProviders: ['stripe'],
    });

    expect(result.sources).toEqual([
      {
        provider: 'stripe',
        providerLabel: 'Stripe',
        sourceId: 'stripe',
        sourceName: 'Stripe',
      },
    ]);
    expect(result.rows[0]).toEqual(expect.objectContaining({
      refundAmount: 15,
      netAmount: -15,
      refundCount: 1,
    }));
  });

  it('labels Apple and Google payment providers in daily rows', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        provider: 'apple_iap',
        externalPaymentId: 'payment-apple',
        amount: 12.99,
        currency: 'USD',
        occurredAt: new Date('2026-04-10T10:00:00.000Z'),
      },
      {
        provider: 'google_play',
        externalPaymentId: 'payment-google',
        amount: 9.99,
        currency: 'USD',
        occurredAt: new Date('2026-04-10T12:00:00.000Z'),
      },
      {
        provider: 'wayforpay',
        externalPaymentId: 'payment-wayforpay',
        amount: 19.99,
        currency: 'USD',
        occurredAt: new Date('2026-04-10T14:00:00.000Z'),
      },
    ] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([] as any);

    const fxRateService = {
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const service = new PaymentReportingService(fxRateService);
    const result = await service.getDailyPaymentRows(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    });

    expect(result.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'apple_iap', providerLabel: 'Apple App Store', sourceName: 'Apple App Store' }),
      expect.objectContaining({ provider: 'google_play', providerLabel: 'Google Play', sourceName: 'Google Play' }),
      expect.objectContaining({ provider: 'wayforpay', providerLabel: 'WayForPay', sourceName: 'WayForPay' }),
    ]));
  });

  it('filters the payments report by provider when requested', async () => {
    mockedPrisma.paymentRecord.findMany
      .mockResolvedValueOnce([] as any)
      .mockResolvedValueOnce([] as any);
    mockedPrisma.paymentRefund.findMany
      .mockResolvedValueOnce([] as any)
      .mockResolvedValueOnce([] as any);

    const fxRateService = {
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const service = new PaymentReportingService(fxRateService);

    await service.getPaymentsReport(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      paymentProviders: ['wayforpay'],
    });

    expect(mockedPrisma.paymentRecord.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({
        provider: { in: ['wayforpay'] },
      }),
    }));
    expect(mockedPrisma.paymentRefund.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({
        provider: { in: ['wayforpay'] },
      }),
    }));
  });

  it('leaves unmeasured daily rows unavailable when a payment is missing an FX rate', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        amount: 99,
        currency: 'EUR',
        occurredAt: new Date('2026-04-10T10:00:00.000Z'),
      },
    ] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([] as any);

    const fxRateService = {
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const service = new PaymentReportingService(fxRateService);

    await expect(service.getDailyPaymentRows(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      paymentProviders: ['stripe'],
    })).resolves.toMatchObject({
      currency: 'USD',
      timezone: 'UTC',
      availability: { state: 'unavailable', excludedMovements: 1 },
      rows: [],
      sources: [
        {
          provider: 'stripe',
          providerLabel: 'Stripe',
          sourceId: 'stripe',
          sourceName: 'Stripe',
        },
      ],
      warnings: [
        expect.objectContaining({
          code: 'missing_fx_rate',
        }),
      ],
    });
  });

  it('adds a warning insight when FX rates are missing for payment conversion', async () => {
    mockedPrisma.paymentRecord.findMany
      .mockResolvedValueOnce([
        {
          provider: 'stripe',
          amount: 99,
          currency: 'EUR',
          occurredAt: new Date('2026-04-10T10:00:00.000Z'),
        },
      ] as any)
      .mockResolvedValueOnce([] as any);
    mockedPrisma.paymentRefund.findMany
      .mockResolvedValueOnce([] as any)
      .mockResolvedValueOnce([] as any);

    const fxRateService = {
      resolveStoredRates: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const service = new PaymentReportingService(fxRateService);
    const result = await service.getPaymentsReport(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      paymentProviders: ['stripe'],
    });

    expect(result.insights).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'fx_rate_missing',
        tone: 'warning',
      }),
    ]));
  });
});
