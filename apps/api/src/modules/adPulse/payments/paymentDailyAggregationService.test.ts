import { MoneyDecimal } from '../money/paymentMoney';
jest.mock('../../../lib/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

import { PaymentDailyAggregationService } from './paymentDailyAggregationService';

describe('PaymentDailyAggregationService', () => {
  it('aggregates daily payments and refunds into idempotent payment history rows', async () => {
    const upsertDailyPaymentMetrics = jest.fn(async (rows) => ({ upserted: rows.length, skipped: 0 }));
    const recordSyncSuccess = jest.fn();
    const service = new PaymentDailyAggregationService({
      upsertDailyPaymentMetrics,
      recordSyncSuccess,
      recordSyncFailure: jest.fn(),
    } as any, {
      reportConfig: { findFirst: jest.fn().mockResolvedValue(null) },
      paymentRecord: {
        findMany: jest.fn().mockResolvedValue([
          {
            userId: 'user-1',
            paymentIntegrationId: 'integration-1',
            provider: 'stripe',
            paymentKind: 'subscription',
            amount: 100,
            currency: 'eur',
            occurredAt: new Date('2026-05-08T10:00:00.000Z'),
            externalPaymentId: 'pay-1',
            externalCustomerId: 'cus-1',
            customerEmail: 'buyer@example.com',
            customerName: 'Buyer',
            sourceType: 'checkout',
            sourceLabel: 'Stripe Checkout',
            productId: 'prod-1',
            productName: 'Pro Plan',
            priceId: 'price-1',
            priceName: 'Monthly',
            subscriptionId: 'sub-1',
            invoiceId: 'inv-1',
            paymentLinkId: null,
            metadata: { billingReason: 'subscription_cycle', fee: 3, tax: 8, discount: 5 },
            rawPayload: { billing_details: { address: { country: 'DE' } }, balance_transaction: { currency: 'eur' } },
            paymentIntegration: {
              id: 'integration-1',
              externalAccountId: 'acct-1',
              accountName: 'Stripe Account',
              metadata: { defaultCurrency: 'eur' },
            },
          },
        ]),
      },
      paymentRefund: {
        findMany: jest.fn().mockResolvedValue([
          {
            userId: 'user-1',
            paymentIntegrationId: 'integration-1',
            provider: 'stripe',
            amount: 25,
            currency: 'EUR',
            occurredAt: new Date('2026-05-08T12:00:00.000Z'),
            externalRefundId: 'refund-1',
            externalPaymentId: 'pay-1',
            reason: 'requested_by_customer',
            metadata: { status: 'succeeded' },
            rawPayload: { status: 'succeeded' },
            paymentRecord: {
              externalPaymentId: 'pay-1',
              productId: 'prod-1',
              productName: 'Pro Plan',
              priceId: 'price-1',
              priceName: 'Monthly',
              subscriptionId: 'sub-1',
              paymentKind: 'subscription',
            },
            paymentIntegration: {
              id: 'integration-1',
              externalAccountId: 'acct-1',
              accountName: 'Stripe Account',
              metadata: { defaultCurrency: 'eur' },
            },
          },
        ]),
      },
    } as any);

    const result = await service.aggregateForUser({ userId: 'user-1', workspaceId: 'workspace-1' }, 30, new Date('2026-05-09T00:00:00.000Z'));

    expect(result).toEqual(expect.objectContaining({ upserted: 1, skipped: 0, paymentCount: 1, refundCount: 1 }));
    expect(upsertDailyPaymentMetrics).toHaveBeenCalledTimes(1);
    const rows = upsertDailyPaymentMetrics.mock.calls[0][0];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(expect.objectContaining({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      source: 'stripe',
      integrationId: 'integration-1',
      accountScopeId: 'acct-1',
      date: '2026-05-08',
      currency: 'EUR',
      grossRevenue: new MoneyDecimal(100),
      refunds: new MoneyDecimal(25),
      netRevenue: new MoneyDecimal(75),
      ordersCount: 1,
      paidOrdersCount: 1,
      refundedOrdersCount: 1,
      uniqueCustomers: 1,
      fees: new MoneyDecimal(3),
    }));
    expect(rows[0].rawMetrics).toEqual(expect.objectContaining({
      paymentCount: 1,
      refundCount: 1,
      taxes: 8,
      discounts: 5,
      dimensions: expect.objectContaining({
        paymentKinds: { subscription: 1 },
        purchaseRecurrence: { recurring: 1 },
        settlementCurrencies: { EUR: 2 },
        customerCountries: { DE: 1 },
      }),
      payments: [expect.objectContaining({
        productId: 'prod-1',
        priceId: 'price-1',
        purchaseRecurrence: 'recurring',
        customerCountry: 'DE',
        rawPayload: expect.objectContaining({ billing_details: expect.any(Object) }),
      })],
      refunds: [expect.objectContaining({
        paymentProductId: 'prod-1',
        rawPayload: expect.objectContaining({ status: 'succeeded' }),
      })],
    }));
    expect(recordSyncSuccess).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      sourceType: 'PAYMENTS',
      connectionId: 'integration-1',
    }));
  });

  it('adds cents of fees, taxes, discounts and product revenue without drift', async () => {
    const upsertDailyPaymentMetrics = jest.fn(async (rows) => ({ upserted: rows.length, skipped: 0 }));
    const payments = [0.1, 0.2].map((value, index) => ({
      userId: 'user-1', workspaceId: 'workspace-1', paymentIntegrationId: 'integration-1', provider: 'stripe',
      paymentKind: 'one_time', amount: new MoneyDecimal(value), currency: 'EUR', occurredAt: new Date('2026-05-08T10:00:00.000Z'),
      externalPaymentId: `pay-${index}`, productId: 'prod-1', metadata: { fee: value, tax: value, discount: value },
    }));
    const service = new PaymentDailyAggregationService({
      upsertDailyPaymentMetrics, recordSyncSuccess: jest.fn(), recordSyncFailure: jest.fn(),
    } as any, {
      reportConfig: { findFirst: jest.fn().mockResolvedValue(null) },
      paymentRecord: { findMany: jest.fn().mockResolvedValue(payments) },
      paymentRefund: { findMany: jest.fn().mockResolvedValue([]) },
    } as any);

    await service.aggregateForUser({ userId: 'user-1', workspaceId: 'workspace-1' }, 30, new Date('2026-05-09T00:00:00.000Z'));

    const [row] = upsertDailyPaymentMetrics.mock.calls[0][0];
    expect(String(row.fees)).toBe('0.3');
    expect(row.rawMetrics).toEqual(expect.objectContaining({ fees: 0.3, taxes: 0.3, discounts: 0.3 }));
    expect(row.rawMetrics.dimensions.products).toEqual([expect.objectContaining({ grossRevenue: 0.3 })]);
  });
});
