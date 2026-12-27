import { createHash } from 'node:crypto';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    reportConfig: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentRecord: { findMany: jest.fn() },
    paymentIntegration: { findMany: jest.fn().mockResolvedValue([]) },
    paymentRefund: { findMany: jest.fn() },
    attributedConversion: { findMany: jest.fn() },
    adPulsePurchase: { findMany: jest.fn() },
  },
}));

import prisma from '../../../lib/database';
import { PaymentRevenueReader } from '../../../modules/adPulse/funnel/coreFunnelDashboardService';

const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

const mockedPrisma = prisma as unknown as {
  paymentRecord: { findMany: jest.Mock };
  paymentRefund: { findMany: jest.Mock };
  attributedConversion: { findMany: jest.Mock };
  adPulsePurchase: { findMany: jest.Mock };
};

function scopeTenantValue(tenantId: string, value: string) {
  const scope = `t_${createHash('sha256').update(tenantId).digest('hex').slice(0, 16)}`;
  return `${scope}:${value}`.slice(0, 500);
}

describe('PaymentRevenueReader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([]);
  });

  it('splits net payment revenue by provider and original payment attribution', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      { provider: 'stripe', externalPaymentId: 'ch_attributed', amount: 100, currency: 'USD', occurredAt: new Date('2026-04-01T10:00:00.000Z') },
      { provider: 'stripe', externalPaymentId: 'ch_direct', amount: 80, currency: 'USD', occurredAt: new Date('2026-04-01T11:00:00.000Z') },
      { provider: 'PADDLE', externalPaymentId: 'txn_attributed', amount: 40, currency: 'USD', occurredAt: new Date('2026-04-01T12:00:00.000Z') },
    ]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        externalPaymentId: 'ch_attributed',
        amount: 30,
        currency: 'USD',
        occurredAt: new Date('2026-04-02T10:00:00.000Z'),
        paymentRecord: { provider: 'stripe', externalPaymentId: 'ch_attributed' },
      },
    ]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([
      {
        source: 'meta',
        conversionEvent: { purchase: { provider: 'STRIPE', externalId: scopeTenantValue('user-1', 'ch_attributed') } },
      },
      {
        source: 'direct',
        conversionEvent: { purchase: { provider: 'stripe', externalId: 'ch_direct' } },
      },
      {
        source: 'google',
        conversionEvent: { purchase: { provider: 'PADDLE', externalId: 'txn_attributed' } },
      },
    ]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-02' },
      targetCurrency: 'USD',
    });

    expect(mockedPrisma.paymentRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1' }),
    }));

    expect(mockedPrisma.attributedConversion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        projectId: 'user-1',
        workspaceId: 'workspace-1',
        conversionEvent: { purchase: expect.objectContaining({ externalId: expect.any(Object) }) },
      }),
    }));
    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual(expect.arrayContaining([
      { date: '2026-04-01', source: 'stripe', value: 100 },
      { date: '2026-04-01', source: 'stripe:not_attributed', value: 80 },
      { date: '2026-04-01', source: 'paddle', value: 40 },
      { date: '2026-04-02', source: 'stripe', value: -30 },
    ]));
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual(expect.arrayContaining([
      { date: '2026-04-01', source: 'meta', target: 'stripe', value: 100 },
      { date: '2026-04-01', source: 'not_attributed', target: 'stripe:not_attributed', value: 80 },
      { date: '2026-04-01', source: 'google', target: 'paddle', value: 40 },
      { date: '2026-04-02', source: 'meta', target: 'stripe', value: -30 },
    ]));
  });

  it('falls back to purchase attribution when canonical conversion rows are not available', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      { provider: 'shopify', externalPaymentId: '1001', amount: 150, currency: 'USD', occurredAt: new Date('2026-04-01T10:00:00.000Z') },
      { provider: 'stripe', externalPaymentId: 'ch_direct', amount: 80, currency: 'USD', occurredAt: new Date('2026-04-01T11:00:00.000Z') },
    ]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([
      {
        provider: 'SHOPIFY',
        externalId: scopeTenantValue('user-1', '1001'),
        attributedTouch: { source: 'google', sourcePlatform: 'web', gclid: 'gclid-1' },
      },
    ]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(mockedPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: [{ tenantId: 'user-1' }, { userId: 'user-1' }],
        workspaceId: 'workspace-1',
        externalId: expect.any(Object),
      }),
    }));
    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual(expect.arrayContaining([
      { date: '2026-04-01', source: 'shopify', value: 150 },
      { date: '2026-04-01', source: 'stripe:not_attributed', value: 80 },
    ]));
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual(expect.arrayContaining([
      { date: '2026-04-01', source: 'google', target: 'shopify', value: 150 },
      { date: '2026-04-01', source: 'not_attributed', target: 'stripe:not_attributed', value: 80 },
    ]));
  });

  it('keeps payment record source inputs for not-attributed payment buckets', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      { provider: 'stripe', externalPaymentId: 'ch_website', amount: 100, currency: 'USD', occurredAt: new Date('2026-04-01T10:00:00.000Z'), sourceType: 'website', sourceLabel: 'Website checkout' },
      { provider: 'paddle', externalPaymentId: 'txn_facebook', amount: 80, currency: 'USD', occurredAt: new Date('2026-04-01T11:00:00.000Z'), sourceType: 'facebook_page', sourceLabel: 'Facebook Page checkout' },
      { provider: 'stripe', externalPaymentId: 'ch_checkout', amount: 60, currency: 'USD', occurredAt: new Date('2026-04-01T12:00:00.000Z'), sourceType: 'checkout', sourceLabel: 'Discord' },
      { provider: 'stripe', externalPaymentId: 'ch_direct', amount: 40, currency: 'USD', occurredAt: new Date('2026-04-01T13:00:00.000Z'), sourceType: 'direct', sourceLabel: 'Direct / unattributed checkout' },
    ]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual(expect.arrayContaining([
      { date: '2026-04-01', source: 'stripe:not_attributed', value: 200 },
      { date: '2026-04-01', source: 'paddle:not_attributed', value: 80 },
    ]));
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual(expect.arrayContaining([
      { date: '2026-04-01', source: 'website', target: 'stripe:not_attributed', value: 100 },
      { date: '2026-04-01', source: 'facebook_page', target: 'paddle:not_attributed', value: 80 },
      { date: '2026-04-01', source: 'discord', target: 'stripe:not_attributed', value: 60 },
      { date: '2026-04-01', source: 'not_attributed', target: 'stripe:not_attributed', value: 40 },
    ]));
  });

  it('uses canonical attribution inputs for attributed payment buckets', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      { provider: 'stripe', externalPaymentId: 'ch_website', amount: 100, currency: 'USD', occurredAt: new Date('2026-04-01T10:00:00.000Z'), sourceType: 'website', sourceLabel: 'Website checkout' },
      { provider: 'paddle', externalPaymentId: 'txn_facebook', amount: 80, currency: 'USD', occurredAt: new Date('2026-04-01T11:00:00.000Z'), sourceType: 'facebook_page', sourceLabel: 'Facebook Page checkout' },
    ]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([
      {
        source: 'meta',
        conversionEvent: { purchase: { provider: 'stripe', externalId: 'ch_website' } },
      },
      {
        source: 'tiktok',
        conversionEvent: { purchase: { provider: 'paddle', externalId: 'txn_facebook' } },
      },
    ]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual(expect.arrayContaining([
      { date: '2026-04-01', source: 'stripe', value: 100 },
      { date: '2026-04-01', source: 'paddle', value: 80 },
    ]));
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual([
      { date: '2026-04-01', source: 'meta', target: 'stripe', value: 100 },
      { date: '2026-04-01', source: 'tiktok', target: 'paddle', value: 80 },
    ]);
  });

  it('uses purchase fallback attribution when canonical attribution is direct', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      { provider: 'stripe', externalPaymentId: 'ch_direct', amount: 90, currency: 'USD', occurredAt: new Date('2026-04-01T10:00:00.000Z'), sourceType: 'facebook_page', sourceLabel: 'Facebook Page checkout' },
    ]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([
      {
        source: 'direct',
        conversionEvent: { purchase: { provider: 'stripe', externalId: 'ch_direct' } },
      },
    ]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        externalId: 'ch_direct',
        attributedTouch: { source: 'tiktok', sourcePlatform: 'web', ttclid: 'ttclid-1' },
        attributionCredits: [],
      },
    ]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual([{ date: '2026-04-01', source: 'stripe', value: 90 }]);
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual([{ date: '2026-04-01', source: 'tiktok', target: 'stripe', value: 90 }]);
  });

  it('excludes legacy purchase rows that are not tied to selected-workspace payments', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      { provider: 'stripe', externalPaymentId: 'ch_direct', amount: 80, currency: 'USD', occurredAt: new Date('2026-04-01T11:00:00.000Z') },
    ]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(mockedPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'workspace-1', externalId: expect.any(Object) }),
    }));
    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual([{ date: '2026-04-01', source: 'stripe:not_attributed', value: 80 }]);
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual([{ date: '2026-04-01', source: 'not_attributed', target: 'stripe:not_attributed', value: 80 }]);
  });

  it('does not query legacy purchase attribution without scoped payment candidates', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(mockedPrisma.adPulsePurchase.findMany).not.toHaveBeenCalled();
    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual([]);
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual([]);
  });

  it('does not query attributed conversions without scoped payment candidates', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([]);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([]);

    const result = await new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) }).loadDailyRevenueWithFlowLinks(scope, {
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(mockedPrisma.attributedConversion.findMany).not.toHaveBeenCalled();
    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual([]);
    expect(result.flowLinks.map(({ exact: _exact, ...link }) => link)).toEqual([]);
  });
});
