import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
jest.mock('../../../lib/database', () => ({
  attributedConversion: {
    findMany: jest.fn(),
  },
  paymentRecord: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  paymentIntegration: {
    findFirst: jest.fn(),
  },
  adPulsePurchase: { findMany: jest.fn() },
  adPulseDailyAdMetric: { groupBy: jest.fn() },
  reportCampaignRow: { groupBy: jest.fn() },
  adAccount: { findMany: jest.fn() },
}));

import prisma from '../../../lib/database';
import {
  applyAttributedRevenueToDatedCampaignRows,
  applyAttributedRevenueToHourlyCampaignRows,
  applyAttributedRevenueToPerformanceRows,
  loadAttributedRevenueCredits,
  reconcileAttributedRevenue,
} from '../../../modules/adPulse/reportData/attributedRevenue';
import { aggregateCampaignRows } from '../../../modules/adPulse/adMetrics/reportRowCurrency';
import { summarizeRows } from '../../../modules/adPulse/reportData/reportSummaries';
import type { CampaignReportRow, PerformanceMetricRow } from '../../../modules/adPulse/types';

const mockedPrisma = prisma as unknown as {
  attributedConversion: {
    findMany: jest.Mock;
  };
  paymentRecord: {
    findMany: jest.Mock;
    findFirst: jest.Mock;
  };
  paymentIntegration: {
    findFirst: jest.Mock;
  };
  adPulsePurchase: { findMany: jest.Mock };
  adPulseDailyAdMetric: { groupBy: jest.Mock };
  reportCampaignRow: { groupBy: jest.Mock };
  adAccount: { findMany: jest.Mock };
};

const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildRow(overrides: Partial<CampaignReportRow> = {}): CampaignReportRow {
  return {
    platform: 'google',
    accountId: 'account-1',
    accountName: 'Google Main',
    campaignId: 'campaign-1',
    campaignName: 'Launch',
    status: 'ENABLED',
    spend: 10,
    impressions: 100,
    clicks: 10,
    ctr: 10,
    cpc: 1,
    cpm: 100,
    conversions: 1,
    cpa: 10,
    instagramFollows: null,
    costPerInstagramFollow: null,
    instagramProfileVisits: null,
    costPerInstagramProfileVisit: null,
    revenue: 999,
    roas: 99.9,
    deltas: {},
    ...overrides,
  };
}

function buildPerformanceRow(overrides: Partial<PerformanceMetricRow> = {}): PerformanceMetricRow {
  return {
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Meta Main',
    entityLevel: 'subcampaign',
    entityId: 'ad-1',
    entityName: 'Ad 1',
    entityType: 'meta_ad',
    adSetId: 'adset-1',
    adSetName: 'Ad Set 1',
    campaignId: 'campaign-1',
    campaignName: 'Launch',
    status: 'ENABLED',
    spend: 25,
    impressions: 200,
    clicks: 20,
    ctr: 10,
    cpc: 1.25,
    cpm: 125,
    conversions: 2,
    cpa: 12.5,
    instagramFollows: null,
    costPerInstagramFollow: null,
    instagramProfileVisits: null,
    costPerInstagramProfileVisit: null,
    revenue: 999,
    roas: 39.96,
    ...overrides,
  };
}

const payment = (overrides: Record<string, unknown> = {}) => ({
  provider: 'stripe', externalPaymentId: 'payment-1', amount: 100, currency: 'USD', occurredAt: new Date('2026-04-10T12:00:00.000Z'), ...overrides,
});
const conversion = (overrides: Record<string, unknown> = {}) => ({
  id: 'conversion-1', revenueAmount: 100, currency: 'USD', source: 'google', campaignId: 'campaign-1', adId: null,
  conversionEvent: { purchase: { provider: 'STRIPE', externalId: 'payment-1' } }, credits: [], ...overrides,
});
const storedCredit = (overrides: Record<string, unknown> = {}) => ({
  source: 'google', adPlatform: 'google', adAccountId: null, campaignId: 'campaign-1', adId: null, share: '1', ...overrides,
});
const load = (overrides: Record<string, unknown> = {}) => loadAttributedRevenueCredits({
  scope, range: { start: '2026-04-10', end: '2026-04-10' }, targetCurrency: 'USD', fxRateService: { getRates: jest.fn().mockResolvedValue(new Map()) }, ...overrides,
});

describe('attributed revenue reporting helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([payment()]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([]);
    mockedPrisma.adPulseDailyAdMetric.groupBy.mockResolvedValue([]);
    mockedPrisma.reportCampaignRow.groupBy.mockResolvedValue([]);
    mockedPrisma.adAccount.findMany.mockResolvedValue([]);
    mockedPrisma.paymentRecord.findFirst.mockResolvedValue(null);
    mockedPrisma.paymentIntegration.findFirst.mockResolvedValue(null);
  });

  const dated = (date: string, overrides: Partial<CampaignReportRow> = {}) => ({ date, sourceCurrency: 'EUR', row: buildRow(overrides) });
  const credit = (overrides: Record<string, unknown> = {}) => ({
    date: '2026-04-10', platform: 'google' as const, accountId: null, campaignId: 'campaign-1', revenue: 60, ...overrides,
  });

  it('uses timestamp and ID across batches and sums precise credits without counting legacy matches twice', async () => {
    const occurredAt = new Date('2026-04-10T00:00:00Z');
    const payments = Array.from({ length: 1_001 }, (_, index) => payment({
      id: `row-${String(index).padStart(4, '0')}`, externalPaymentId: `charge-${index}`, occurredAt,
      currency: 'USD', amount: new MoneyDecimal('1.000000001'),
    }));
    mockedPrisma.paymentRecord.findMany
      .mockResolvedValueOnce(payments.slice(0, 1_000) as never)
      .mockResolvedValueOnce(payments.slice(1_000) as never);
    const credits = [storedCredit({ share: '0.5' }), storedCredit({ share: '0.5' })];
    mockedPrisma.attributedConversion.findMany
      .mockResolvedValueOnce([
        conversion({ conversionEvent: { purchase: { id: 'legacy', provider: 'stripe', externalId: 'charge-0' } }, credits }),
        conversion({ conversionEvent: { purchase: { id: 'duplicate', provider: 'stripe', externalId: 'charge-0' } },
          credits: [storedCredit({ campaignId: 'other' })] }),
      ] as never)
      .mockResolvedValueOnce([
        conversion({ conversionEvent: { purchase: { id: 'final', provider: 'stripe', externalId: 'charge-1000' } }, credits }),
      ] as never);

    const result = await load({ aggregation: 'day' });

    expect(mockedPrisma.paymentRecord.findMany.mock.calls[1][0]).toMatchObject({
      take: 1_000, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      where: { occurredAt: { gte: occurredAt }, OR: [{ occurredAt: { gt: occurredAt } }, { id: { gt: 'row-0999' } }] },
    });
    expect(result.credits).toHaveLength(2);
    expect(result.credits.find((credit) => credit.campaignId === 'campaign-1')?.revenue?.toString()).toBe('2.000000002');
    expect(result.credits.find((credit) => credit.unassignedReason)?.revenue?.toString()).toBe('999.000000999');
  });

  it('replaces provider conversion value with attributed revenue and keeps both under their own names', () => {
    const { rows, unassigned } = applyAttributedRevenueToDatedCampaignRows([
      dated('2026-04-10', { campaignId: 'campaign-1', spend: 10, revenue: 999 }),
      dated('2026-04-10', { campaignId: 'campaign-2', spend: 20, revenue: 50 }),
      dated('2026-04-10', { campaignId: 'campaign-3', spend: 20, revenue: null }),
    ], [credit({ revenue: 75 })]);

    expect(rows.map(({ row }) => [row.revenue, row.roas, row.providerConversionValue])).toEqual([
      [75, 7.5, 999],
      [0, 0, 50],
      [0, 0, undefined],
    ]);
    expect(unassigned).toEqual([]);
  });

  it('adds a revenue-only row when a conversion lands on a day without delivery', () => {
    const { rows, unassigned } = applyAttributedRevenueToDatedCampaignRows([
      dated('2026-04-10', { spend: 10 }),
    ], [credit({ date: '2026-04-12' })]);

    expect(unassigned).toEqual([]);
    expect(rows).toEqual([
      expect.objectContaining({ date: '2026-04-10', row: expect.objectContaining({ spend: 10, revenue: 0, roas: 0 }) }),
      expect.objectContaining({
        date: '2026-04-12',
        row: expect.objectContaining({
          campaignId: 'campaign-1', accountId: 'account-1', spend: 0, clicks: 0, impressions: 0, conversions: null, revenue: 60, roas: null,
        }),
      }),
    ]);
  });

  it('accounts for every credit exactly once, with a reason when no row can own it', () => {
    const { rows, unassigned, assigned } = applyAttributedRevenueToDatedCampaignRows([
      dated('2026-04-10', { accountId: 'account-1', campaignId: 'shared' }),
      dated('2026-04-11', { accountId: 'account-2', campaignId: 'shared' }),
      dated('2026-04-10', { accountId: 'account-1', campaignId: 'campaign-1' }),
    ], [
      credit({ campaignId: 'shared', revenue: 100 }),
      credit({ campaignId: 'shared', accountId: 'account-2', date: '2026-04-11', revenue: 7 }),
      credit({ campaignId: 'gone', revenue: 20 }),
      credit({ campaignId: null, platform: null, revenue: 3 }),
      credit({ revenue: 60 }),
    ]);

    expect(rows.map(({ row }) => row.revenue)).toEqual([0, 7, 60]);
    expect(unassigned).toEqual([
      { date: '2026-04-10', reason: 'ambiguousCampaign', revenue: 100, concernsReportedCampaign: true },
      { date: '2026-04-10', reason: 'campaignNotInReport', revenue: 20 },
      { date: '2026-04-10', reason: 'noCampaign', revenue: 3 },
    ]);
    expect(reconcileAttributedRevenue({ assigned, unassigned, available: true, narrowed: false })).toEqual({
      status: 'available',
      dateBasis: 'conversion_day',
      attributionModel: 'last_click',
      attributionModelVersion: 'v2',
      assigned: 67,
      unassigned: 123,
      total: 190,
      unassignedByReason: { noCampaign: 3, campaignNotInReport: 20, ambiguousCampaign: 100, notAttributed: 0 },
    });
  });

  it('does not guess who owns unassigned revenue in a filtered report', () => {
    expect(reconcileAttributedRevenue({
      assigned: 10, unassigned: [{ date: '2026-04-10', reason: 'campaignNotInReport', revenue: 5 }], available: true, narrowed: true,
    })).toEqual(expect.objectContaining({ status: 'available', assigned: 10, unassigned: null, total: null, unassignedByReason: null }));
  });

  it('reports revenue as unavailable without a payment source and as zero with one', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([]);
    const load = () => loadAttributedRevenueCredits({
      scope, range: { start: '2026-04-10', end: '2026-04-10' }, targetCurrency: 'EUR', fxRateService: { getRates: jest.fn().mockResolvedValue(new Map()) },
    });

    const unavailable = await load();
    expect(unavailable.available).toBe(false);
    expect(applyAttributedRevenueToDatedCampaignRows([dated('2026-04-10')], unavailable.credits, unavailable.available).rows[0]?.row)
      .toEqual(expect.objectContaining({ revenue: null, roas: null, providerConversionValue: 999 }));

    mockedPrisma.paymentIntegration.findFirst.mockResolvedValue({ id: 'integration-1' });
    const zero = await load();
    expect(zero.available).toBe(true);
    expect(applyAttributedRevenueToDatedCampaignRows([dated('2026-04-10')], zero.credits, zero.available).rows[0]?.row)
      .toEqual(expect.objectContaining({ revenue: 0, roas: 0 }));
  });

  it('marks ad revenue unknown when two accounts share the entity ID', () => {
    const rows = applyAttributedRevenueToPerformanceRows([
      buildPerformanceRow({ accountId: 'account-1' }),
      buildPerformanceRow({ accountId: 'account-2' }),
    ], [credit({ platform: 'meta', adId: 'ad-1' })]);

    expect(rows.map((row) => row.revenue)).toEqual([null, null]);
  });

  it('keeps hourly attribution revenue in the purchase hour only', () => {
    const rows = [
      { date: '2026-04-10', dayOfWeek: 5, hour: 9, row: buildRow({ campaignId: 'campaign-1', revenue: 20, roas: 2 }) },
      { date: '2026-04-10', dayOfWeek: 5, hour: 10, row: buildRow({ campaignId: 'campaign-1', revenue: 20, roas: 2 }) },
    ];

    const result = applyAttributedRevenueToHourlyCampaignRows(rows, [
      {
        date: '2026-04-10',
        hour: 10,
        platform: 'google',
        accountId: 'account-1',
        campaignId: 'campaign-1',
        revenue: 50,
      },
    ]);

    expect(result.rows).toEqual([
      expect.objectContaining({ hour: 9, row: expect.objectContaining({ revenue: 0, roas: 0 }) }),
      expect.objectContaining({ hour: 10, row: expect.objectContaining({ revenue: 50, roas: 5 }) }),
    ]);
  });

  it('applies canonical revenue to matching lower-level ad rows', () => {
    const rows = [
      buildPerformanceRow({ entityId: 'ad-1', campaignId: 'campaign-1' }),
      buildPerformanceRow({ entityId: 'ad-2', campaignId: 'campaign-1', entityName: 'Ad 2' }),
    ];

    const result = applyAttributedRevenueToPerformanceRows(rows, [
      {
        date: '2026-04-10',
        platform: 'meta',
        accountId: null,
        campaignId: 'campaign-1',
        adId: 'ad-1',
        revenue: 100,
      },
    ]);

    expect(result).toEqual([
      expect.objectContaining({ entityId: 'ad-1', revenue: 100, roas: 4 }),
      expect.objectContaining({ entityId: 'ad-2', revenue: 0, roas: 0 }),
    ]);
  });

  it('loads attribution credits from purchase touches and converts purchase currency', async () => {
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion()]);
    const fxRateService = {
      getRates: jest.fn().mockResolvedValue(new Map([['2026-04-10:USD:EUR', 0.9]])),
    };

    const result = await loadAttributedRevenueCredits({
      scope,
      range: { start: '2026-04-10', end: '2026-04-10' },
      targetCurrency: 'EUR',
      fxRateService,
    });

    expect(mockedPrisma.paymentRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1' }),
    }));
    expect(mockedPrisma.attributedConversion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        projectId: 'user-1',
        workspaceId: 'workspace-1',
        attributionModel: 'last_click',
        attributionModelVersion: 'v2',
        conversionEvent: { purchase: expect.objectContaining({ externalId: expect.any(Object) }) },
      }),
    }));
    expect(result).toEqual({
      available: true,
      credits: [{ date: '2026-04-10', hour: 12, platform: 'google', accountId: null, campaignId: 'campaign-1', adId: null, revenue: new MoneyDecimal(90) }],
      warnings: [],
      unverifiedAccounts: [],
    });
  });

  it('reads named payments of any date, and names the sale behind each credit', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([{
      id: 'payment-1', provider: 'stripe', shopifyPurchaseId: null, shopifyRedactedAt: null, externalPaymentId: 'purchase-1',
      amount: 90, currency: 'EUR', occurredAt: new Date('2026-01-10T12:00:00.000Z'),
    }]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);

    const result = await loadAttributedRevenueCredits({
      scope, range: { start: '2026-04-10', end: '2026-04-10' }, targetCurrency: 'EUR', fxRateService: { getRates: jest.fn().mockResolvedValue(new Map()) },
      paymentIds: ['payment-1'], withSales: true,
    });

    const { where } = mockedPrisma.paymentRecord.findMany.mock.calls.at(-1)[0];
    expect(where).toEqual({ userId: 'user-1', workspaceId: 'workspace-1', id: { in: ['payment-1'] }, occurredAt: undefined });
    expect(result.credits).toEqual([expect.objectContaining({
      date: '2026-01-10', campaignId: null, unassignedReason: 'notAttributed', sale: { paymentId: 'payment-1', weight: '1', source: null, touchedAt: null },
    })]);
  });

  it('names the source and the time of each credited touch', async () => {
    const touchTime = new Date('2026-03-28T09:00:00.000Z');
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([{
      id: 'row-1', provider: 'stripe', shopifyPurchaseId: null, shopifyRedactedAt: null, externalPaymentId: 'payment-1',
      amount: 100, currency: 'USD', occurredAt: new Date('2026-04-10T12:00:00.000Z'),
    }]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion({ credits: [
      storedCredit({ share: '0.5', touchTime }), storedCredit({ source: 'telegram', adPlatform: null, campaignId: null, share: '0.5' }),
    ] })]);

    const { credits } = await load({ withSales: true });

    expect(credits.map(({ platform, sale }) => [platform, sale])).toEqual([
      ['google', { paymentId: 'row-1', weight: '0.5', source: 'google', touchedAt: touchTime }],
      [null, { paymentId: 'row-1', weight: '0.5', source: 'telegram', touchedAt: null }],
    ]);
  });

  it('retains the campaign identity of an unconverted credit and reports the missing rate', async () => {
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion()]);
    const fxRateService = {
      getRates: jest.fn().mockResolvedValue(new Map()),
    };

    const result = await loadAttributedRevenueCredits({
      scope,
      range: { start: '2026-04-10', end: '2026-04-10' },
      targetCurrency: 'EUR',
      fxRateService,
    });

    expect(result).toEqual({
      available: true,
      credits: [{ date: '2026-04-10', hour: 12, platform: 'google', accountId: null, campaignId: 'campaign-1', adId: null, revenue: null }],
      warnings: [expect.objectContaining({ code: 'missing_fx_rate', message: expect.stringContaining('USD') })],
      unverifiedAccounts: [],
    });
  });

  it('keeps an unconverted late sale in campaign coverage and preserves the converted subtotal', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      payment(),
      payment({ externalPaymentId: 'late-payment', currency: 'BRL', occurredAt: new Date('2026-04-11T12:00:00Z') }),
    ]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([
      conversion(),
      conversion({
        id: 'late-conversion',
        currency: 'BRL',
        conversionEvent: { purchase: { provider: 'STRIPE', externalId: 'late-payment' } },
      }),
    ]);
    const result = await load({ range: { start: '2026-04-10', end: '2026-04-11' } });
    const inputRows = [dated('2026-04-10'), dated('2026-04-10', { campaignId: 'other' })];
    const { rows, assigned, assignedIncomplete } = applyAttributedRevenueToDatedCampaignRows(inputRows, result.credits, result.available);

    expect(rows[0]?.row).toMatchObject({ revenue: 100, roas: 10 });
    expect(rows[2]).toMatchObject({ date: '2026-04-11', row: { spend: 0, revenue: null, roas: null, partialMetrics: ['revenue'] } });
    const campaigns = aggregateCampaignRows(rows.map(({ row }) => row));
    expect(campaigns[0]).toMatchObject({ revenue: null, roas: null, partialMetrics: ['revenue'] });
    expect(campaigns[1]).toMatchObject({ revenue: 0, roas: 0 });
    expect(summarizeRows(campaigns)).toMatchObject({ revenue: null, roas: null });
    expect({ assigned, assignedIncomplete }).toEqual({ assigned: 100, assignedIncomplete: true });

    const unrelated = applyAttributedRevenueToDatedCampaignRows([inputRows[1]!], result.credits, result.available);
    expect(unrelated.assignedIncomplete).toBe(false);
    expect(unrelated.rows[0]?.row.roas).toBe(0);
  });

  it('suppresses hourly and lower-level ROAS only where an unconverted credit can belong', () => {
    const ads = [buildPerformanceRow(), buildPerformanceRow({ entityId: 'ad-2' })];
    const adCredit = credit({ platform: 'meta', adId: 'ad-1', revenue: null });
    const rows = applyAttributedRevenueToPerformanceRows(ads, [adCredit, { ...adCredit, revenue: 50 }]);
    expect(rows[0]).toMatchObject({ revenue: null, roas: null, partialMetrics: ['revenue'] });
    expect(rows[1]).toMatchObject({ revenue: 0, roas: 0 });

    const hour = (value: number) => ({ ...dated('2026-04-10'), hour: value, dayOfWeek: 5 });
    const { rows: hourlyRows } = applyAttributedRevenueToHourlyCampaignRows(
      [hour(11), hour(12)], [credit({ hour: 12, revenue: null }), credit({ hour: 11, revenue: 20 })],
    );
    expect(hourlyRows[0]?.row).toMatchObject({ revenue: 20, roas: 2 });
    expect(hourlyRows[1]?.row).toMatchObject({ revenue: null, roas: null, partialMetrics: ['revenue'] });
  });

  it('loads attribution credits for a selected attribution model', async () => {
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([]);

    await loadAttributedRevenueCredits({
      scope,
      range: { start: '2026-04-10', end: '2026-04-10' },
      targetCurrency: 'EUR',
      fxRateService: { getRates: jest.fn().mockResolvedValue(new Map()) },
      attributionModel: 'community_aware',
    });

    expect(mockedPrisma.attributedConversion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        attributionModel: 'community_aware',
        attributionModelVersion: 'v2',
      }),
    }));
  });

  it('splits a multi-touch sale so that the parts equal the sale', async () => {
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion({
      source: 'multi_touch', campaignId: null,
      credits: [
        storedCredit({ share: '0.333333333333' }),
        storedCredit({ share: '0.333333333333', source: 'facebook', adPlatform: 'meta', campaignId: 'campaign-2' }),
        storedCredit({ share: '0.333333333334', source: 'telegram', adPlatform: null, campaignId: null }),
      ],
    })]);

    const { credits } = await load({ attributionModel: 'linear' });

    expect(credits.map(({ platform, campaignId, revenue }) => [platform, campaignId, Number(revenue)])).toEqual([
      ['google', 'campaign-1', expect.closeTo(100 / 3, 12)],
      ['meta', 'campaign-2', expect.closeTo(100 / 3, 12)],
      [null, null, expect.closeTo(100 / 3, 12)],
    ]);
    const { assigned, unassigned } = applyAttributedRevenueToDatedCampaignRows([
      dated('2026-04-10'), dated('2026-04-10', { platform: 'meta', campaignId: 'campaign-2' }),
    ], credits);
    expect(reconcileAttributedRevenue({ assigned, unassigned, available: true, narrowed: false, attributionModel: 'linear' }))
      .toEqual(expect.objectContaining({ assigned: expect.closeTo(200 / 3, 12), unassigned: expect.closeTo(100 / 3, 12), total: 100 }));
  });

  it('matches a payment to its conversion by provider, not by ID alone', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([payment(), payment({ provider: 'shopify', amount: 40 })]);
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion()]);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([{ provider: 'SHOPIFY', externalId: 'payment-1' }]);

    const { credits, warnings } = await load();

    expect(credits.map(({ campaignId, revenue, unassignedReason }) => [campaignId, Number(revenue), unassignedReason])).toEqual([
      ['campaign-1', 100, undefined], [null, 40, 'notAttributed'],
    ]);
    expect(warnings).toEqual([expect.objectContaining({ code: 'attribution_incomplete', message: expect.stringContaining('1 sale has') })]);
    expect(applyAttributedRevenueToDatedCampaignRows([dated('2026-04-10')], credits).unassigned)
      .toEqual([{ date: '2026-04-10', reason: 'notAttributed', revenue: new MoneyDecimal(40) }]);
  });

  it('counts a payment once when it was recorded as two purchases', async () => {
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion(), conversion({ id: 'conversion-2', campaignId: 'campaign-2' })]);
    expect((await load()).credits.map(({ campaignId, revenue }) => [campaignId, Number(revenue)])).toEqual([['campaign-1', 100]]);
  });

  it('keeps a campaign ambiguous when its second account is outside the filter', async () => {
    mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion()]);
    mockedPrisma.adPulseDailyAdMetric.groupBy.mockResolvedValue([
      { platform: 'GOOGLE', externalAccountId: 'account-1', entityId: 'campaign-1' },
      { platform: 'GOOGLE', externalAccountId: 'account-2', entityId: 'campaign-1' },
    ]);

    const { credits } = await load();
    const { rows, unassigned } = applyAttributedRevenueToDatedCampaignRows([dated('2026-04-10')], credits);

    expect(rows[0]?.row.revenue).toBe(0);
    expect(unassigned).toEqual([{ date: '2026-04-10', reason: 'ambiguousCampaign', revenue: new MoneyDecimal(100), concernsReportedCampaign: true }]);
  });

  it('uses the account named by the touch and ignores one that is not in the workspace', async () => {
    mockedPrisma.adAccount.findMany.mockResolvedValue([{ id: 'internal-2', externalAccountId: 'act_2', platformConnection: { platform: 'META' } }]);
    const named = (adAccountId: string) => {
      mockedPrisma.attributedConversion.findMany.mockResolvedValue([conversion({ credits: [storedCredit({ adPlatform: 'meta', adAccountId })] })]);
      return load();
    };

    expect((await named('2')).credits[0]?.accountId).toBe('2');
    expect((await named('internal-2')).credits[0]?.accountId).toBe('2');
    expect((await named('someone-else')).credits[0]?.accountId).toBeNull();
  });
});
