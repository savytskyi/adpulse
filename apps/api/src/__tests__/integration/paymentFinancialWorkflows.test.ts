import { adPulseEventStoreService } from '../../modules/adPulse/events/eventStoreService';
import { identityResolutionService } from '../../modules/adPulse/events/identityResolutionService';
import type { Request, Response } from 'express';
import { PaymentRevenueReader } from '../../modules/adPulse/funnel/coreFunnelDashboardService';
import { getPaymentsReport, getPaymentsReportCsv } from '../../modules/adPulse/payments/paymentController';
import { buildInsightDeliveryContent } from '../../modules/adPulse/reportMessages/reportDeliveryContent';
import { resolveReportRanges } from '../../modules/adPulse/reportContract/reportRanges';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import axios from 'axios';
import prisma from '../../lib/database';
import { GooglePlayPaymentService } from '../../modules/adPulse/payments/googlePlayPaymentService';
import { AppleIapPaymentService } from '../../modules/adPulse/payments/appleIapPaymentService';
import { PaddlePaymentService } from '../../modules/adPulse/payments/paddlePaymentService';
import { ShopifyPaymentService } from '../../modules/adPulse/payments/shopifyPaymentService';
import { StripePaymentService } from '../../modules/adPulse/payments/stripePaymentService';
import { WayForPayPaymentService } from '../../modules/adPulse/payments/wayForPayPaymentService';
import { exportPaymentsReportCsv, PaymentReportingService } from '../../modules/adPulse/payments/paymentReportingService';
import { PaymentDailyAggregationService } from '../../modules/adPulse/payments/paymentDailyAggregationService';
import { reconcilePaymentHistory } from '../../modules/adPulse/payments/paymentReconciliation';
import { FxRateService } from '../../modules/adPulse/money/fxRateService';
import { encryptJson } from '../../modules/adPulse/payments/paymentUtils';
import { tokenEncryptionService } from '../../lib/tokenEncryption';
import type { PaymentIntegrationProvider } from '../../generated/prisma/client';

const mockStripe = {
  charges: { retrieve: jest.fn(), list: jest.fn() },
  invoicePayments: { list: jest.fn() },
  accounts: { retrieveCurrent: jest.fn() },
  webhookEndpoints: { create: jest.fn(), del: jest.fn() },
  refunds: { retrieve: jest.fn(), list: jest.fn() },
  webhooks: { constructEvent: (body: string) => JSON.parse(body) },
};
jest.mock('../../lib/stripeClient', () => ({ createStripeClient: () => mockStripe }));

const mockGoogle = {
  orders: { get: jest.fn() },
  purchases: { products: { get: jest.fn() }, subscriptions: { get: jest.fn() } },
};
jest.mock('googleapis', () => ({
  google: { auth: { GoogleAuth: jest.fn() }, androidpublisher: () => mockGoogle },
}));

// Replace Apple signature verification and token signing at the provider boundary.
jest.mock('../../modules/adPulse/payments/appleIapPaymentUtils', () => ({
  ...jest.requireActual('../../modules/adPulse/payments/appleIapPaymentUtils'),
  verifyAndDecodeSignedPayload: (value: string | null | undefined) => value ? JSON.parse(value) : null,
}));

const date = '2026-07-14';
const next = '2026-07-15';
const timestamp = new Date(`${date}T12:15:00Z`);
const nextTimestamp = new Date(`${next}T12:15:00Z`);
const range = { startDate: date, endDate: next };
const nowSeconds = Math.floor(timestamp.getTime() / 1000);
const secret = 'disposable-test-secret';
const scope = { userId: 'financial-owner', workspaceId: 'financial-workspace' };

const fakeFxProvider = { providerId: 'financial-fixture', getHistoricalRates: jest.fn().mockResolvedValue([]) };
const reporting = new PaymentReportingService(new FxRateService(fakeFxProvider));
const ledger = new PaymentDailyAggregationService();

async function integrate(provider: PaymentIntegrationProvider, extra = {}) {
  return prisma.paymentIntegration.create({
    data: {
      ...scope,
      provider,
      status: 'CONNECTED',
      encryptedWebhookSecret: tokenEncryptionService.encrypt(secret),
      encryptedApiKey: tokenEncryptionService.encrypt('fake-api-key'),
      ...extra,
    },
  });
}

function delayedResponse<T>() {
  let release!: (response: T) => void;
  let entered!: () => void;
  const response = new Promise<T>((resolve) => { release = resolve; });
  const requested = new Promise<void>((resolve) => { entered = resolve; });
  return { requested, release, read: () => { entered(); return response; } };
}

describe('provider to ledger to report on PostgreSQL', () => {
  beforeEach(async () => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    fakeFxProvider.getHistoricalRates.mockResolvedValue([]);
    await prisma.user.create({ data: { id: scope.userId, name: 'Owner', preferredCurrency: 'EUR' } });
    await prisma.workspace.create({
      data: { id: scope.workspaceId, ownerUserId: scope.userId, name: 'Disposable', complimentaryAccessUntil: new Date('2099-01-01') },
    });
  });

  it.each([
    ['Europe/Rome', '2026-03-29', '2026-03-28T23:00:00Z', '2026-03-29T22:00:00Z'],
    ['America/New_York', '2026-11-01', '2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z'],
  ])('uses the same DST-day payment totals in each reporting surface for %s', async (timezone, date, lower, upper) => {
    await prisma.reportConfig.create({ data: { ...scope, timezone } });
    const paymentIntegrationId = (await integrate('STRIPE')).id;
    const start = new Date(lower);
    const end = new Date(upper);
    const payment = {
      ...scope, paymentIntegrationId, provider: 'stripe', currency: 'EUR', paymentKind: 'one_time',
    };
    await prisma.paymentRecord.createMany({
      data: [
        { ...payment, externalPaymentId: 'previous', occurredAt: new Date(+start - 1), amount: 70 },
        { ...payment, externalPaymentId: 'start', occurredAt: start, amount: 100 },
        { ...payment, externalPaymentId: 'last', occurredAt: new Date(+end - 1), amount: 5 },
        { ...payment, externalPaymentId: 'next', occurredAt: end, amount: 90 },
      ],
    });
    await prisma.paymentRefund.create({
      data: { ...scope, paymentIntegrationId, provider: 'stripe', externalRefundId: 'refund',
        currency: 'EUR', amount: 30, occurredAt: new Date(+start + 1000), state: 'SETTLED' },
    });

    await prisma.paymentCoverageWindow.create({ data: {
      paymentIntegrationId, generation: 0, coveredFrom: new Date(+start - 3 * 86_400_000), coveredUntil: end,
    } });
    const deliveryAt = new Date(+end + 3_600_000);
    const scheduled = resolveReportRanges(timezone, 'YESTERDAY', 'PREVIOUS_PERIOD', deliveryAt);
    expect(scheduled.currentRange).toEqual({ start: date, end: date });
    const query = { startDate: date, endDate: date };
    const req = { query, workspace: { id: scope.workspaceId, ownerUserId: scope.userId } } as unknown as Request;
    const res = {
      json: jest.fn(), send: jest.fn(), type: jest.fn(), attachment: jest.fn(),
    };
    await getPaymentsReport(req, res as unknown as Response);
    await getPaymentsReportCsv(req, res as unknown as Response);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      timezone,
      summary: expect.objectContaining({ grossReceived: 105, refunds: 30, netReceived: 75 }),
      points: [expect.objectContaining({ date, netReceived: 75 })],
      comparison: expect.objectContaining({ summary: expect.objectContaining({ netReceived: 70 }) }),
    }));
    expect(res.send.mock.calls[0][0]).toContain(`day,,${date},EUR,105,30,75,2,1,0,2,${timezone}`);

    expect((await reporting.getDailyPaymentRows(scope, query)).rows).toEqual([
      expect.objectContaining({ date, netAmount: 75 }),
    ]);
    const funnelRows = await new PaymentRevenueReader().loadDailyRevenue(scope, {
      range: scheduled.currentRange,
      targetCurrency: 'EUR',
    });
    expect(funnelRows.map((row) => [row.date, row.value])).toEqual([[date, 75]]);

    await ledger.aggregateForUser(scope, 1, start);
    const daily = await prisma.adPulseDailyPaymentMetric.findFirstOrThrow({ where: scope });
    expect([daily.date.toISOString().slice(0, 10), daily.timezone, daily.netRevenue.toString()]).toEqual([date, timezone, '75']);

    const delivery = await buildInsightDeliveryContent(scope, {
      range: scheduled.currentRange,
      periodLabel: scheduled.periodLabel,
      reportContentMode: 'custom',
      customReportTemplate: '{for r in revenue:}\n{r.name} net {r.netRaw}\n{endfor}',
      useLatestInsightsView: true,
    }, async () => false);
    expect(delivery.message).toContain('Stripe net 75');
  });

  it('requires scoped charge and refund enumeration before an absent movement becomes verified zero', async () => {
    const stripe = new StripePaymentService();
    const reference = new Date();
    const today = reference.toISOString().slice(0, 10);
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    const selected = { startDate: yesterday, endDate: yesterday };
    const state = async () => (await reporting.getPaymentsReport(scope, selected)).availability?.state;
    expect(await state()).toBe('no_source');
    const connected = await integrate('STRIPE');
    expect(await state()).toBe('never_synced');
    mockStripe.charges.list.mockResolvedValue({ data: [], has_more: false });
    mockStripe.refunds.list.mockResolvedValue({ data: [], has_more: false });
    await stripe.syncRecent(scope, 2);
    const window = await prisma.paymentCoverageWindow.findFirstOrThrow();
    expect(window.paymentIntegrationId).toBe(connected.id);
    expect(window.coveredFrom.toISOString().slice(0, 10)).not.toBe(date);

    const zero = await reporting.getPaymentsReport(scope, selected);
    expect(zero.availability?.state).toBe('verified_zero');
    expect(zero.summary?.exact).toEqual({ grossReceived: '0', refunds: '0', netReceived: '0' });
    expect(zero.comparison).toBeNull(); // The first half-open interval does not cover the whole preceding day.
    expect((await reporting.getPaymentsReport(scope, range)).availability?.state).toBe('unavailable');

    const paddle = await integrate('PADDLE', { status: 'RECONNECT_REQUIRED' });
    const mixed = await reporting.getPaymentsReport(scope, selected);
    expect(mixed.availability).toMatchObject({ state: 'unavailable', uncoveredProviders: ['paddle'] });
    expect(mixed.summary).toBeNull();
    expect(exportPaymentsReportCsv(mixed)).toContain(`summary,Cash payments,${yesterday}/${yesterday},EUR,,,,,,,`);
    const capturedAt = Math.floor((Date.parse(yesterday) + 3600000) / 1000);
    mockStripe.charges.list.mockResolvedValue({ data: [
      { id: 'usd-capture', paid: true, amount: 1, amount_captured: 1, currency: 'usd', created: capturedAt },
      { id: 'second-usd-capture', paid: true, amount: 1, amount_captured: 1, currency: 'usd', created: capturedAt + 1 },
      { id: 'eur-cent', paid: true, amount: 1, amount_captured: 1, currency: 'eur', created: capturedAt + 2 },
    ], has_more: false });
    fakeFxProvider.getHistoricalRates.mockResolvedValue([{ date: yesterday, rate: 0.4 }]);
    await stripe.syncRecent(scope, 2);
    const partial = await reporting.getPaymentsReport(scope, selected);
    expect(partial.summary?.exact.netReceived).toBe('0.018');
    expect(partial.availability?.state).toBe('partial');
    expect(partial.comparison).toBeNull();
    expect(exportPaymentsReportCsv(partial)).toContain(',EUR,0.018,0,0.018,3,0,');
    await prisma.paymentIntegration.update({ where: { id: paddle.id }, data: { status: 'DISCONNECTED' } });
    const complete = await reporting.getPaymentsReport(scope, selected);
    expect(complete.availability?.state).toBe('complete');
    expect(complete.summary?.exact.netReceived).toBe('0.018');
  });

  it('uses the pinned Basil invoice-payment contract for full, partial and unallocated captures', async () => {
    const stripe = new StripePaymentService();
    const account = await integrate('STRIPE');
    const capture = (id: string, amount: number, intent: string | null = `pi_${id}`) => ({
      id, amount, amount_captured: amount, currency: 'eur', paid: true, created: nowSeconds, payment_intent: intent,
    });
    const direct = capture('direct', 1900);
    const first = capture('first', 450);
    const second = capture('second', 550);
    const split = capture('split', 1100);
    const legacy = capture('legacy', 200, null);
    const recurring = { id: 'in_plan', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_plan' } },
      billing_reason: 'subscription_cycle', lines: { data: [{ pricing: { price_details: { price: 'price_plan', product: 'prod_plan' } } }] } };
    const manual = { id: 'in_manual', billing_reason: 'manual' };
    const allocation = (id: string, invoice: object, amount_paid: number) => ({
      id, created: nowSeconds, invoice, amount_paid, currency: 'eur', status: 'paid',
    });
    mockStripe.charges.list.mockImplementation(async ({ expand }) => {
      if (expand.some((path: string) => path.includes('invoice'))) throw new Error('Stripe Basil rejects Charge.invoice');
      return { data: [direct, first, second, split, legacy], has_more: false };
    });
    mockStripe.charges.retrieve.mockImplementation(async (_id, { expand }) => {
      if (expand.some((path: string) => path.includes('invoice'))) throw new Error('Stripe Basil rejects Charge.invoice');
      return split;
    });
    mockStripe.invoicePayments.list.mockImplementation(async ({ payment, starting_after }) => {
      const byIntent: Record<string, object[]> = {
        pi_first: [allocation('ip_1', recurring, 450)],
        pi_second: [allocation('ip_2', recurring, 550)],
        pi_split: starting_after ? [allocation('ip_4', manual, 400)] : [allocation('ip_3', recurring, 700)],
      };
      return { data: byIntent[payment.payment_intent] ?? [], has_more: payment.payment_intent === 'pi_split' && !starting_after };
    });
    mockStripe.refunds.list.mockResolvedValue({
      data: [{ id: 're_split', amount: 300, charge: split.id, status: 'succeeded', currency: 'eur', created: nowSeconds }], has_more: false,
    });
    const service = new StripePaymentService();
    await service.syncAll(scope);
    await stripe.handleWebhook(account.id, JSON.stringify({ id: 'evt_split', type: 'charge.updated', data: { object: { id: split.id } } }), 'fixture');
    const rows = await prisma.paymentRecord.findMany({ where: scope, orderBy: { externalPaymentId: 'asc' } });
    expect(rows.map((row) => [row.externalPaymentId, row.paymentKind, row.invoiceId, row.amount.toString()])).toEqual([
      ['direct', 'one_time', null, '19'], ['first', 'subscription', 'in_plan', '4.5'], ['legacy', 'unknown', null, '2'],
      ['second', 'subscription', 'in_plan', '5.5'], ['split', 'unknown', null, '11'],
    ]);
    expect(rows.at(-1)?.metadata).toMatchObject({ invoiceAllocations: [
      { invoiceId: 'in_plan', amountPaid: 700 }, { invoiceId: 'in_manual', amountPaid: 400 },
    ] });
    expect(await prisma.adPulsePurchase.count()).toBe(5);
    expect(await prisma.paymentRefund.count()).toBe(1);
    expect((await reporting.getPaymentsReport(scope, range)).summary).toMatchObject({ grossReceived: 42, refunds: 3, netReceived: 39 });
    expect(mockStripe.invoicePayments.list).toHaveBeenCalledWith(expect.objectContaining({
      payment: { type: 'payment_intent', payment_intent: 'pi_split' }, starting_after: 'ip_3',
    }));
  });

  it('surfaces a first-sync error and allows an unknown Stripe capture to be reclassified in place', async () => {
    process.env.BACKEND_URL = 'https://api.example.test';
    const stripe = new StripePaymentService();
    const charge = { id: 'ch_retry', amount: 700, amount_captured: 700, paid: true, currency: 'eur', created: nowSeconds, payment_intent: 'pi_retry' };
    mockStripe.accounts.retrieveCurrent.mockResolvedValue({ id: 'acct_retry' });
    mockStripe.webhookEndpoints.create.mockResolvedValue({ id: 'we_retry', secret });
    mockStripe.charges.list.mockResolvedValue({ data: [charge], has_more: false });
    mockStripe.refunds.list.mockResolvedValue({ data: [], has_more: false });
    mockStripe.invoicePayments.list.mockRejectedValueOnce(new Error('Unavailable'));
    await expect(stripe.connect(scope, 'rk_test_fixture')).rejects.toThrow('initial payment sync failed');
    const account = await prisma.paymentIntegration.findFirstOrThrow({ where: { provider: 'STRIPE' } });
    expect(account).toMatchObject({ status: 'CONNECTED', lastSyncedAt: null });
    const before = await prisma.adPulsePurchase.findFirstOrThrow();
    expect(before.purchaseKind).toBe('unknown');
    mockStripe.invoicePayments.list.mockResolvedValue({ data: [], has_more: false });
    await stripe.syncAll(scope);
    expect(await prisma.adPulsePurchase.findMany()).toMatchObject([{ id: before.id, purchaseKind: 'one_time' }]);
    expect(await prisma.adPulseEvent.count({ where: { purchaseId: before.id } })).toBe(1);
  });

  it('records an additional Stripe capture during an invoice lookup failure and ignores a smaller delayed snapshot', async () => {
    const stripe = new StripePaymentService();
    const account = await integrate('STRIPE');
    const capture = { id: 'ch_multi', amount: 1500, amount_captured: 700, paid: true,
      currency: 'eur', created: nowSeconds, payment_intent: 'pi_multi' };
    mockStripe.charges.list.mockResolvedValue({ data: [capture], has_more: false });
    mockStripe.refunds.list.mockResolvedValue({ data: [], has_more: false });
    mockStripe.invoicePayments.list.mockResolvedValue({ data: [], has_more: false });
    await stripe.syncAll(scope);
    mockStripe.charges.retrieve.mockResolvedValue({ ...capture, amount_captured: 1500 });
    mockStripe.invoicePayments.list.mockRejectedValueOnce(new Error('invoice payments unavailable'));
    const event = JSON.stringify({ id: 'evt_multi', type: 'charge.captured', data: { object: { id: capture.id } } });
    await expect(stripe.handleWebhook(account.id, event, 'fixture')).rejects.toThrow('invoice payments unavailable');
    expect((await prisma.paymentRecord.findFirstOrThrow()).amount.toString()).toBe('15');
    expect((await prisma.adPulsePurchase.findFirstOrThrow()).amount.toString()).toBe('15');
    expect(await prisma.paymentWebhookEvent.findFirst()).toMatchObject({ status: 'FAILED', processedAt: null });
    await stripe.syncAll(scope);
    expect((await prisma.paymentRecord.findFirstOrThrow()).amount.toString()).toBe('15');
    await stripe.handleWebhook(account.id, event, 'fixture');
    expect(await prisma.adPulsePurchase.count()).toBe(1);
    expect(await prisma.paymentWebhookEvent.findFirst()).toMatchObject({ status: 'PROCESSED' });
  });

  it('drops Stripe list and webhook results captured before a disconnect and same-account reconnect', async () => {
    process.env.BACKEND_URL = 'https://api.example.test';
    const stripe = new StripePaymentService();
    const account = await integrate('STRIPE', { externalAccountId: 'acct_fixture' });
    const control = await integrate('PADDLE');
    const capture = { id: 'ch_old', amount: 500, amount_captured: 500, paid: true, currency: 'eur', created: nowSeconds };
    const latePage = delayedResponse<{ data: typeof capture[]; has_more: boolean }>();
    const lateCharge = delayedResponse<typeof capture>();
    mockStripe.charges.list.mockImplementationOnce(latePage.read);
    mockStripe.charges.retrieve.mockImplementationOnce(lateCharge.read);
    const syncing = expect(stripe.syncAll(scope)).rejects.toThrow('superseded');
    const webhook = stripe.handleWebhook(account.id, JSON.stringify({
      id: 'evt_pending', type: 'charge.succeeded', data: { object: { id: capture.id } },
    }), 'fixture');
    await Promise.all([latePage.requested, lateCharge.requested]);

    await stripe.disconnect(scope);
    mockStripe.accounts.retrieveCurrent.mockResolvedValue({ id: 'acct_fixture' });
    mockStripe.webhookEndpoints.create.mockResolvedValue({ id: 'we_fixture', secret });
    mockStripe.charges.list.mockResolvedValue({ data: [{ ...capture, id: 'ch_new' }], has_more: false });
    mockStripe.refunds.list.mockResolvedValue({ data: [], has_more: false });
    await stripe.connect(scope, 'rk_test_replacement');
    const newConnection = await prisma.paymentIntegration.findUniqueOrThrow({ where: { id: account.id } });
    latePage.release({ data: [capture], has_more: false });
    lateCharge.release(capture);
    await syncing;
    await webhook;
    expect(await prisma.paymentRecord.findMany()).toMatchObject([{ externalPaymentId: 'ch_new' }]);
    expect(await prisma.adPulsePurchase.count()).toBe(1);
    expect(await prisma.paymentWebhookEvent.findFirst({ where: { externalEventId: 'evt_pending' } }))
      .toMatchObject({ status: 'SUPERSEDED', processedAt: null });
    expect(await prisma.paymentIntegration.findUnique({ where: { id: account.id } })).toMatchObject({
      generation: newConnection.generation, lastSyncedAt: newConnection.lastSyncedAt, status: 'CONNECTED',
    });
    expect(await prisma.paymentIntegration.findUnique({ where: { id: control.id } })).toMatchObject({ status: 'CONNECTED', generation: 0 });
  });

  it('drops a Paddle provider page after credential replacement without disconnect', async () => {
    process.env.BACKEND_URL = 'https://api.example.test';
    const paddle = new PaddlePaymentService();
    const connection = await integrate('PADDLE', { externalAccountId: 'sandbox', metadata: { environment: 'sandbox' } });
    const transaction = { id: 'txn_old', currency_code: 'JPY', details: { totals: { total: '1200' } },
      status: 'completed', billed_at: new Date().toISOString() };
    const empty = { data: { data: [], meta: { pagination: { has_more: false } } } };
    const late = delayedResponse<object>();
    jest.spyOn(axios, 'get').mockImplementationOnce(late.read).mockResolvedValue(empty);
    const result = expect(paddle.syncAll(scope)).rejects.toThrow('superseded');
    await late.requested;
    await paddle.connect(scope, { apiKey: 'pdl_sandbox_replacement', webhookSecret: 'paddle-webhook-replacement', environment: 'sandbox' });
    late.release({ data: { ...empty.data, data: [transaction] } });
    await result;
    expect(await prisma.paymentRecord.count()).toBe(0);
    expect(await prisma.adPulsePurchase.count()).toBe(0);
    expect(await prisma.paymentIntegration.findUnique({ where: { id: connection.id } })).toMatchObject({ status: 'CONNECTED', generation: 1 });
  });

  it('ingests Stripe JPY and two-decimal exceptions, deduplicates out-of-order transitions, and reconciles each view', async () => {
    const stripe = new StripePaymentService();
    const account = await integrate('STRIPE');
    const charge = { id: 'ch_jpy', amount: 10000, amount_captured: 10000, currency: 'jpy', paid: true,
      created: nowSeconds, customer: 'same-provider-id', receipt_email: 'buyer@example.test',
      metadata: { utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'summer' } };
    const refunds = new Map([
      ['re_a', { id: 're_a', amount: 2000, currency: 'jpy', charge: charge.id, created: nowSeconds + 86_400, status: 'pending' }],
      ['re_b', { id: 're_b', amount: 1000, currency: 'jpy', charge: charge.id, created: nowSeconds + 86_400, status: 'succeeded' }],
    ]);
    mockStripe.charges.retrieve.mockResolvedValue(charge);
    mockStripe.refunds.retrieve.mockImplementation((id) => Promise.resolve(refunds.get(id)));
    const event = (id: string, type: string, objectId: string) => stripe.handleWebhook(account.id,
      JSON.stringify({ id, type, data: { object: { id: objectId, status: 'pending' } } }), 'fake-signature');

    await event('before-charge', 'refund.created', 're_b');
    await event('charge', 'charge.succeeded', charge.id);
    await event('pending', 'refund.created', 're_a');
    let completeStaleRead!: () => void;
    let staleReadStarted!: () => void;
    const requested = new Promise<void>((resolve) => { staleReadStarted = resolve; });
    const outdated = { ...refunds.get('re_a')! };
    mockStripe.refunds.retrieve.mockImplementationOnce(() => new Promise((resolve) => {
      completeStaleRead = () => resolve(outdated);
      staleReadStarted();
    }));
    const stale = event('stale-concurrent', 'refund.created', 're_a');
    await requested;
    refunds.get('re_a')!.status = 'succeeded';
    await event('settled', 'refund.updated', 're_a');
    completeStaleRead();
    await stale;
    await event('late-created', 'refund.created', 're_a');
    expect(await event('settled', 'refund.updated', 're_a')).toMatchObject({ duplicate: true });
    expect((await prisma.paymentRefund.findMany({ where: scope })).map((row) => row.state)).toEqual(['SETTLED', 'SETTLED']);
    await ledger.aggregateRecentForAll(30);
    expect((await prisma.adPulseDailyPaymentMetric.findFirstOrThrow({ where: { ...scope, date: new Date(next) } })).netRevenue.toString()).toBe('-3000');

    refunds.get('re_a')!.status = 'failed';
    await event('failed', 'refund.failed', 're_a');
    const rows = await prisma.paymentRefund.findMany({ where: scope, orderBy: { externalRefundId: 'asc' } });
    expect(rows.map((row) => [row.amount.toString(), row.state, Boolean(row.paymentRecordId)]))
      .toEqual([['2000', 'FAILED', true], ['1000', 'SETTLED', true]]);
    const payment = await prisma.paymentRecord.findFirstOrThrow({ where: scope });
    expect(payment.amount.toString()).toBe('10000');
    expect((await prisma.person.findUniqueOrThrow({ where: { id: payment.personId! } })).ltvAmount).toBe(9000);
    const purchase = await prisma.adPulsePurchase.findFirstOrThrow({ where: { workspaceId: scope.workspaceId }, include: { attributionCredits: true } });
    expect(purchase.amount.toString()).toBe('10000');
    expect(purchase.attributionCredits.length).toBeGreaterThan(0);
    expect(purchase.attributionCredits.every((credit) => credit.revenueCredit.eq(10000))).toBe(true);

    const otherCurrencies = [
      { id: 'ch_isk', currency: 'isk', amount: 500, stored: '5' },
      { id: 'ch_ugx', currency: 'ugx', amount: 500, stored: '5' },
      { id: 'ch_usd', currency: 'usd', amount: 109, stored: '1.09' },
    ];
    for (const { id, currency, amount, stored } of otherCurrencies) {
      mockStripe.charges.retrieve.mockResolvedValueOnce({ ...charge, id, currency, amount, amount_captured: amount, created: nowSeconds - 864_000 });
      await event(id, 'charge.succeeded', id);
      expect((await prisma.paymentRecord.findFirstOrThrow({ where: { ...scope, externalPaymentId: id } })).amount.toString()).toBe(stored);
    }
    await prisma.fxRate.createMany({ data: [
      { provider: fakeFxProvider.providerId, baseCurrency: 'JPY', quoteCurrency: 'EUR', rateDate: new Date(date), rate: 0.006005 },
      { provider: fakeFxProvider.providerId, baseCurrency: 'JPY', quoteCurrency: 'EUR', rateDate: new Date(next), rate: 0.006005 },
    ] });
    const report = await reporting.getPaymentsReport(scope, { ...range, paymentProviders: ['stripe'], includeSourceContributionPoints: true });
    expect(report.summary).toMatchObject({ grossReceived: 60.05, refunds: 6.005, netReceived: 54.045, paymentCount: 1, refundCount: 1 });
    expect(report.points.map((row) => row.netReceived)).toEqual([60.05, -6.005]);
    expect(report.sourceBreakdown.map((row) => row.netReceived)).toEqual([54.045]);
    expect(report.sourceContributionPoints.map((row) => row.netReceived)).toEqual([60.05, -6.005]);
    expect((await reporting.getDailyPaymentRows(scope, range)).rows.map((row) => row.netAmount)).toEqual([60.05, -6.005]);
    expect(exportPaymentsReportCsv(report)).toContain('summary,Cash payments,2026-07-14/2026-07-15,EUR,60.05,6.005,54.045,1,1,1,0');
    await ledger.aggregateRecentForAll(30);
    expect((await prisma.adPulseDailyPaymentMetric.findMany({ where: { ...scope, currency: 'JPY' }, orderBy: { date: 'asc' } }))
      .map((row) => [row.currency, row.netRevenue.toString()])).toEqual([['JPY', '10000'], ['JPY', '-1000']]);
  });

  it('uses the entire signed scope and keeps anonymous and provider-scoped payers distinct', async () => {
    const stripe = await integrate('STRIPE');
    const paddle = await integrate('PADDLE');
    const person = await prisma.person.create({ data: { projectId: scope.userId, workspaceId: scope.workspaceId, normalizedEmail: 'known@example.test' } });
    await prisma.paymentRecord.createMany({ data: Array.from({ length: 11 }, (_, i) => ({
      ...scope, paymentIntegrationId: i % 2 ? stripe.id : paddle.id, provider: i % 2 ? 'stripe' : 'paddle',
      externalPaymentId: `charge-${i}`, occurredAt: timestamp, currency: 'EUR', amount: '100.005',
      paymentKind: 'one_time', sourceLabel: `Source ${i}`, sourceType: 'campaign',
      personId: i < 2 ? person.id : null, externalCustomerId: i >= 2 && i <= 3 ? 'same' : null,
    })) });
    await prisma.paymentRefund.create({ data: {
      ...scope, paymentIntegrationId: stripe.id, provider: 'stripe', externalRefundId: 'orphan',
      occurredAt: nextTimestamp, currency: 'EUR', amount: '200', state: 'SETTLED',
    } });
    const report = await reporting.getPaymentsReport(scope, range);
    expect(report.omittedSourceCount).toBe(2);
    expect(report.summary).toMatchObject({ grossReceived: 1100.055, refunds: 200, netReceived: 900.055, uniquePayerCount: 3, unidentifiedPaymentCount: 7 });
    expect(report.sourceBreakdown.at(-1)).toMatchObject({ label: 'Other sources', grossReceived: 100.005, refunds: 200, netReceived: -99.995 });
    // Eleven payments of 100.005 and one refund of 200, added in integer thousandths.
    const expectedTotals = { grossReceived: 1_100_055, refunds: 200_000, netReceived: 900_055 };
    for (const view of [report.sourceBreakdown, report.providerBreakdown, report.points]) {
      for (const metric of ['grossReceived', 'refunds', 'netReceived'] as const) {
        expect(view.reduce((total, row) => total + Math.round(row[metric] * 1000), 0)).toBe(expectedTotals[metric]);
      }
    }
    expect(report.sourceContributionPoints).toEqual([]);
    expect(exportPaymentsReportCsv(report)).toContain('source,Other sources,2026-07-14/2026-07-15,EUR,100.005,200,-99.995');
    expect((await reporting.getPaymentsReport(scope, { startDate: next, endDate: next, paymentProviders: ['paddle'] })).summary).toBeNull();
  });

  it('reports the same missing FX exclusions in the summary, daily rows, and CSV', async () => {
    const stripe = await integrate('STRIPE');
    await prisma.paymentRecord.create({ data: {
      ...scope, paymentIntegrationId: stripe.id, provider: 'stripe', externalPaymentId: 'fx-missing',
      occurredAt: timestamp, currency: 'JPY', amount: '10000', paymentKind: 'one_time',
    } });
    const report = await reporting.getPaymentsReport(scope, range);
    expect(report.summary).toBeNull();
    expect(report.availability?.data).toBe('unavailable');
    expect(report.provenance?.completeness).toBe('unavailable');
    expect(report.points).toEqual([]);
    expect(report.sourceBreakdown).toEqual([]);
    expect(report.insights).toContainEqual(expect.objectContaining({ type: 'fx_rate_missing' }));
    expect(exportPaymentsReportCsv(report)).toContain('warning,Exchange rates were unavailable for');
    const daily = await reporting.getDailyPaymentRows(scope, range);
    expect(daily.rows).toEqual([]);
    expect(daily.warnings).not.toHaveLength(0);
  });

  it.each([date, next])('suppresses cash comparison and comparison insights if FX is missing on %s', async (missingDate) => {
    const stripe = await integrate('STRIPE');
    await prisma.paymentRecord.createMany({
      data: [
        { ...scope, paymentIntegrationId: stripe.id, provider: 'stripe', externalPaymentId: 'earlier',
          occurredAt: timestamp, currency: missingDate === date ? 'JPY' : 'EUR', amount: 100, paymentKind: 'one_time' },
        { ...scope, paymentIntegrationId: stripe.id, provider: 'stripe', externalPaymentId: 'later',
          occurredAt: nextTimestamp, currency: missingDate === next ? 'JPY' : 'EUR', amount: 100, paymentKind: 'one_time' },
      ],
    });

    const report = await reporting.getPaymentsReport(scope, { startDate: next, endDate: next });
    expect(report.summary?.netReceived).toBe(missingDate === next ? undefined : 100);
    expect(report.provenance?.completeness).toBe(missingDate === next ? 'unavailable' : 'partial');
    expect(report.comparison).toBeNull();
    expect(report.comparisonAvailability?.availability.excludedMovements).toBe(missingDate === date ? 1 : 0);
    expect(report.insights.map((insight) => insight.type)).toEqual(missingDate === next ? ['payment_coverage', 'fx_rate_missing'] : ['payment_coverage']);
  });

  it('repairs historical Stripe amounts and linked credits with a read-only preview and repeatable apply', async () => {
    const account = await integrate('STRIPE');
    const payment = await prisma.paymentRecord.create({ data: {
      ...scope, paymentIntegrationId: account.id, provider: 'stripe', externalPaymentId: 'legacy', paymentKind: 'one_time',
      occurredAt: timestamp, currency: 'JPY', amount: 100, metadata: { amountCaptured: 10000 },
    } });
    await prisma.paymentRefund.create({ data: {
      ...scope, paymentIntegrationId: account.id, paymentRecordId: payment.id, provider: 'stripe', externalRefundId: 'legacy-refund',
      occurredAt: nextTimestamp, currency: 'JPY', amount: 50, state: 'SETTLED', metadata: { status: 'failed' }, rawPayload: { amount: 5000 },
    } });
    const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId: scope.workspaceId } });
    const purchase = await prisma.adPulsePurchase.create({ data: {
      workspaceId: scope.workspaceId, profileId: profile.id, provider: 'STRIPE', purchaseKind: 'one_time',
      externalId: payment.externalPaymentId, amount: 100, currency: 'JPY', occurredAt: timestamp,
    } });
    const touches = await Promise.all(['first', 'second', 'third'].map((fingerprint) => prisma.adPulseAttributionTouch.create({
      data: { workspaceId: scope.workspaceId, profileId: profile.id, sourceApp: 'fixture', sourceType: 'web', fingerprint, occurredAt: timestamp },
    })));
    await prisma.adPulsePurchaseAttributionCredit.createMany({ data: touches.map((touch) => ({
      workspaceId: scope.workspaceId, purchaseId: purchase.id, touchId: touch.id, model: 'linear', credit: 1 / 3, revenueCredit: '33.333333333',
    })) });
    expect(await reconcilePaymentHistory(scope, range)).toMatchObject({ mode: 'dry-run', stripePaymentsToChange: 1,
      stripeRefundsToChange: 1, linkedPurchasesToChange: 1, creditsToChange: 3 });
    expect((await prisma.paymentRecord.findUniqueOrThrow({ where: { id: payment.id } })).amount.toString()).toBe('100');
    await reconcilePaymentHistory(scope, { ...range, apply: true });
    expect(await reconcilePaymentHistory(scope, { ...range, apply: true })).toMatchObject({
      stripePaymentsToChange: 0, stripeRefundsToChange: 0, linkedPurchasesToChange: 0, creditsToChange: 0,
    });
    expect((await prisma.adPulsePurchase.findUniqueOrThrow({ where: { id: purchase.id } })).amount.toString()).toBe('10000');
    expect((await prisma.adPulsePurchaseAttributionCredit.aggregate({
      where: { purchaseId: purchase.id }, _sum: { revenueCredit: true },
    }))._sum.revenueCredit?.toString()).toBe('10000');
    expect((await prisma.paymentRefund.findFirstOrThrow({ where: scope }))).toMatchObject({ state: 'FAILED' });
    expect((await prisma.adPulseDailyPaymentMetric.findMany({ where: scope, orderBy: { date: 'asc' } })).map((row) => row.netRevenue.toString()))
      .toEqual(['10000', '0']);
  });

  it.each(['purchase', 'person', 'link', 'revenue'])('rolls back a WayForPay observation interrupted at %s and replays it once', async (stage) => {
    await integrate('WAYFORPAY', { encryptedApiKey: encryptJson({ merchantAccount: 'fixture', secretKey: secret }) });
    const transaction = { orderReference: 'paid', transactionStatus: 'Approved', amount: '12.345', currency: 'KWD', createdDate: nowSeconds,
      email: 'atomic@example.test', phone: '+15551234567', cardPan: '4111****1111', issuerBankName: 'Synthetic Bank', fee: '0.345' };
    const boundary = jest.spyOn(axios, 'post').mockImplementation(async (_url, data: { transactionType: string }) => ({
      data: data.transactionType === 'CHECK_STATUS' ? { ...transaction, refundAmount: '2.345' } : { transactionList: [transaction] },
    }));
    const provider = new WayForPayPaymentService();
    const failure = new Error('fixture interruption');
    if (stage === 'purchase') jest.spyOn(adPulseEventStoreService, 'recordPurchase').mockRejectedValueOnce(failure);
    if (stage === 'person') jest.spyOn(identityResolutionService, 'resolvePerson').mockRejectedValueOnce(failure);
    if (stage === 'link') jest.spyOn(adPulseEventStoreService, 'linkPurchaseToPerson').mockRejectedValueOnce(failure);
    if (stage === 'revenue') jest.spyOn(identityResolutionService, 'recalculatePersonRevenue').mockRejectedValueOnce(failure);

    await expect(provider.syncRecent(scope)).rejects.toThrow('fixture interruption');
    expect(boundary).toHaveBeenCalledTimes(1);
    expect(await Promise.all([prisma.paymentRecord.count(), prisma.adPulsePurchase.count(), prisma.adPulseEvent.count(),
      prisma.adPulseExternalIdentity.count(), prisma.person.count(), prisma.personIdentity.count(), prisma.paymentRefund.count()]))
      .toEqual([0, 0, 0, 0, 0, 0, 0]);

    await provider.syncRecent(scope);
    await provider.syncRecent(scope);
    const payment = await prisma.paymentRecord.findFirstOrThrow();
    expect(payment.metadata).toEqual({ fee: 0.345 });
    expect(payment.personId).toBeTruthy();
    expect(await prisma.adPulsePurchase.findMany()).toMatchObject([{ personId: payment.personId }]);
    expect(await prisma.paymentRefund.findMany()).toMatchObject([{ personId: payment.personId, paymentRecordId: payment.id, state: 'SETTLED' }]);
  });

  it('retains the current WayForPay state when an older credential failure or refund read arrives late', async () => {
    const provider = new WayForPayPaymentService();
    const account = await integrate('WAYFORPAY', { externalAccountId: 'fixture', encryptedApiKey: encryptJson({ merchantAccount: 'fixture', secretKey: secret }) });
    const lateFailure = delayedResponse<object>();
    const transport = jest.spyOn(axios, 'post').mockImplementationOnce(lateFailure.read)
      .mockResolvedValue({ data: { transactionList: [] } });
    const failed = expect(provider.syncRecent(scope)).rejects.toThrow('Invalid signature');
    await lateFailure.requested;
    await provider.syncRecent(scope);
    const good = await prisma.paymentIntegration.findUniqueOrThrow({ where: { id: account.id } });
    lateFailure.release({ data: { reasonCode: 1113, reason: 'Invalid signature' } });
    await failed;
    expect(await prisma.paymentIntegration.findUnique({ where: { id: account.id } })).toMatchObject({
      generation: good.generation, status: 'CONNECTED', lastSyncedAt: good.lastSyncedAt, reconnectRequiredAt: null,
    });

    const lateRefund = delayedResponse<object>();
    const capture = { orderReference: 'paid-before-disconnect', amount: '12', currency: 'EUR', transactionStatus: 'Approved', createdDate: nowSeconds };
    transport.mockResolvedValueOnce({ data: { transactionList: [capture] } }).mockImplementationOnce(lateRefund.read);
    const interrupted = expect(provider.syncRecent(scope)).rejects.toThrow('superseded');
    await lateRefund.requested;
    await provider.disconnect(scope);
    lateRefund.release({ data: { ...capture, refundAmount: '4', transactionStatus: 'Refunded' } });
    await interrupted;
    expect(await prisma.paymentRecord.count()).toBe(1);
    expect(await prisma.adPulsePurchase.count()).toBe(1);
    expect(await prisma.paymentRefund.count()).toBe(0);
  });

  it('stores successful WayForPay cumulative refunds once and excludes in-progress and voided activity', async () => {
    await integrate('WAYFORPAY', { encryptedApiKey: encryptJson({ merchantAccount: 'fixture', secretKey: secret }) });
    const tx = { orderReference: 'paid', transactionStatus: 'Approved', amount: '12.345', currency: 'KWD', createdDate: nowSeconds, email: 'buyer@example.test' };
    let status = { ...tx, refundAmount: '2.345', processingDate: nowSeconds + 86_400 };
    jest.spyOn(axios, 'post').mockImplementation(async (_url, data: any) => ({
      data: data.transactionType === 'CHECK_STATUS' ? status : {
        transactionList: [tx, { ...tx, orderReference: 'void', transactionStatus: 'Voided' }],
      },
    }));
    const provider = new WayForPayPaymentService();
    await provider.syncRecent(scope, 1);
    status = { ...status, transactionStatus: 'RefundInProcessing', refundAmount: '12.345' };
    await provider.syncRecent(scope, 1);
    expect((await prisma.paymentRefund.findFirstOrThrow({ where: scope })).amount.toString()).toBe('2.345');
    status = { ...status, transactionStatus: 'Refunded', refundAmount: '3.333' };
    await provider.syncRecent(scope, 1);
    expect(await prisma.paymentRecord.count({ where: scope })).toBe(1);
    const refunds = await prisma.paymentRefund.findMany({ where: scope });
    expect(refunds.map((row) => [row.amount.toString(), row.state])).toEqual([['3.333', 'SETTLED']]);
    await prisma.user.update({ where: { id: scope.userId }, data: { preferredCurrency: 'KWD' } });
    expect((await reporting.getPaymentsReport(scope, range)).summary)
      .toMatchObject({ grossReceived: 12.345, refunds: 3.333, netReceived: 9.012 });
  });

  it('settles only successful Shopify refund transactions and ignores stale order snapshots', async () => {
    const account = await integrate('SHOPIFY', { externalAccountId: 'fixture.myshopify.com' });
    const provider = new ShopifyPaymentService();
    const order = { id: 401, currency: 'EUR', total_price: '55.657', financial_status: 'partially_refunded', processed_at: timestamp.toISOString() };
    const refund = {
      id: 501, order_id: order.id, created_at: nextTimestamp.toISOString(),
      refund_line_items: [{ subtotal: '25.22' }],
      transactions: [{ id: 701, kind: 'refund', amount: '5.012', currency: 'EUR', status: 'pending' }],
    };
    const event = (id: string, data: object) => {
      const rawBody = JSON.stringify(data);
      return provider.handleWebhook(account.id, {
        rawBody, signature: createHmac('sha256', secret).update(rawBody).digest('base64'),
        topic: 'orders/updated', webhookId: id, shopDomain: 'fixture.myshopify.com',
      });
    };
    const old = { ...order, updated_at: nextTimestamp.toISOString(), refunds: [refund] };
    await event('pending', old);
    expect((await reporting.getPaymentsReport(scope, range)).summary.refunds).toBe(0);
    const newer = { ...old, updated_at: new Date(nextTimestamp.getTime() + 1000).toISOString(),
      refunds: [{ ...refund, transactions: [{ ...refund.transactions[0], status: 'success' }, { ...refund.transactions[0], id: 702, status: 'failure' }] }] };
    await event('success', newer);
    await event('stale', old);
    expect(await event('success', newer)).toMatchObject({ duplicate: true });
    expect((await prisma.paymentRefund.findFirstOrThrow({ where: scope })).amount.toString()).toBe('5.012');
    expect((await reporting.getPaymentsReport(scope, range)).summary).toMatchObject({ grossReceived: 55.657, refunds: 5.012, netReceived: 50.645 });
  });

  it('handles Paddle partial approvals and rejection snapshots in provider order', async () => {
    const account = await integrate('PADDLE');
    const provider = new PaddlePaymentService();
    const update = (id: string, type: string, data: object) => {
      const rawBody = JSON.stringify({ event_id: id, event_type: type, data });
      const now = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', secret).update(`${now}:${rawBody}`).digest('hex');
      return provider.handleWebhook(account.id, rawBody, `ts=${now};h1=${signature}`);
    };
    const adjustment = { id: 'adj_1', action: 'refund', transaction_id: 'paddle-paid', currency_code: 'JPY',
      created_at: nextTimestamp.toISOString(), updated_at: nextTimestamp.toISOString(), totals: { total: '-301' }, status: 'pending_approval' };
    await update('pending', 'adjustment.created', adjustment);
    await update('paid', 'transaction.completed', { id: 'paddle-paid', currency_code: 'JPY', details: { totals: { total: '1200' } },
      status: 'completed', billed_at: timestamp.toISOString(), customer_id: 'paddle-customer' });
    await update('approved', 'adjustment.updated', { ...adjustment, status: 'approved', updated_at: new Date(nextTimestamp.getTime() + 1000).toISOString() });
    await update('old', 'adjustment.updated', adjustment);
    await update('rejected', 'adjustment.updated', { ...adjustment, id: 'adj_2', status: 'rejected' });
    await ledger.aggregateForUser(scope, 2, nextTimestamp);
    expect((await prisma.paymentRefund.findMany({ where: scope, orderBy: { externalRefundId: 'asc' } }))
      .map((row) => [row.amount.toString(), row.state])).toEqual([['301', 'SETTLED'], ['301', 'FAILED']]);
    expect((await prisma.adPulseDailyPaymentMetric.findMany({ where: scope, orderBy: { date: 'asc' } }))
      .map((row) => row.netRevenue.toString())).toEqual(['1200', '-301']);
  });

  describe('Paddle chargebacks', () => {
    // The shapes follow Paddle's documentation. Which status it gives to a chargeback has not been seen in a live account.
    const provider = new PaddlePaymentService();
    const later = (seconds: number) => new Date(nextTimestamp.getTime() + seconds * 1000).toISOString();
    const transaction = { id: 'txn', currency_code: 'EUR', details: { totals: { total: '10000' } }, status: 'completed', billed_at: timestamp.toISOString(), customer_id: 'ctm' };
    const adjust = (id: string, action: string, extra: object = {}) => ({
      id, action, transaction_id: 'txn', currency_code: 'EUR', reason: 'fraud', status: 'approved', created_at: later(0), updated_at: later(0), totals: { total: '10000' }, ...extra,
    });
    const chargeback = adjust('adj_cb', 'chargeback');
    const reversal = adjust('adj_rev', 'chargeback_reverse', { created_at: later(60), updated_at: later(60) });
    let account: Awaited<ReturnType<typeof integrate>>;
    let events = 0;
    const send = (type: string, data: object, id = `event-${events += 1}`) => {
      const rawBody = JSON.stringify({ event_id: id, event_type: type, data });
      const now = Math.floor(Date.now() / 1000);
      return provider.handleWebhook(account.id, rawBody, `ts=${now};h1=${createHmac('sha256', secret).update(`${now}:${rawBody}`).digest('hex')}`);
    };
    const pay = () => send('transaction.completed', transaction);
    const cash = async () => {
      const { summary } = await reporting.getPaymentsReport(scope, range);
      return [summary.grossReceived, summary.refunds, summary.netReceived];
    };
    const states = async () => Object.fromEntries((await prisma.paymentRefund.findMany({ where: scope })).map((row) => [row.externalRefundId, row.state]));
    beforeEach(async () => { account = await integrate('PADDLE'); });

    it('lower net once, also in the daily figures and for the person, however often they arrive', async () => {
      await pay();
      await send('adjustment.created', chargeback, 'same');
      await send('adjustment.created', chargeback, 'same');
      await send('adjustment.updated', chargeback);
      expect(await cash()).toEqual([100, 100, 0]);
      expect(await prisma.paymentRefund.findFirstOrThrow({ where: scope })).toMatchObject({ state: 'SETTLED', reason: 'chargeback', metadata: { action: 'chargeback', providerReason: 'fraud' } });
      await ledger.aggregateForUser(scope, 2, nextTimestamp);
      const day = await prisma.adPulseDailyPaymentMetric.findFirstOrThrow({ where: { ...scope, netRevenue: { lt: 0 } } });
      expect([day.chargebacks.toString(), day.netRevenue.toString()]).toEqual(['100', '-100']);
      const { personId } = await prisma.paymentRecord.findFirstOrThrow({ where: scope });
      expect((await prisma.person.findUniqueOrThrow({ where: { id: personId! } })).ltvAmount).toBe(0);
    });

    it.each([
      ['in order', [chargeback, reversal]],
      ['the reversal first', [reversal, chargeback]],
      ['the original marked as reversed, and no reversal', [chargeback, { ...chargeback, status: 'reversed', updated_at: later(60) }]],
      ['both signals', [chargeback, reversal, { ...chargeback, status: 'reversed', updated_at: later(60) }]],
      ['the spelling of the documentation of the status', [chargeback, { ...reversal, action: 'chargeback_reversal' }]],
      ['an old copy of the chargeback last', [chargeback, reversal, chargeback]],
      ['a newer copy of the chargeback last', [chargeback, reversal, { ...chargeback, updated_at: later(90) }]],
    ])('count nothing after a won dispute: %s', async (_name, adjustments) => {
      await pay();
      for (const adjustment of adjustments) await send('adjustment.updated', adjustment);
      expect([await cash(), (await states()).adj_cb]).toEqual([[100, 0, 100], 'CANCELED']);
    });

    it('give the same result when both events arrive at once, before the payment', async () => {
      await Promise.all([send('adjustment.created', reversal), send('adjustment.created', chargeback), pay()]);
      expect(await states()).toEqual({ adj_cb: 'CANCELED', adj_rev: 'CANCELED' });
      expect(await cash()).toEqual([100, 0, 100]);
    });

    it('wait for the approval of Paddle, in both directions', async () => {
      await pay();
      await send('adjustment.created', { ...chargeback, status: 'pending_approval' });
      expect(await cash()).toEqual([100, 0, 100]);
      await send('adjustment.updated', { ...chargeback, updated_at: later(10) });
      await send('adjustment.created', { ...reversal, status: 'pending_approval' });
      expect(await cash()).toEqual([100, 100, 0]);
      await send('adjustment.updated', { ...reversal, status: 'rejected', updated_at: later(70) });
      expect(await cash()).toEqual([100, 100, 0]);
    });

    it('take back only the amount that a reversal names', async () => {
      await pay();
      await send('adjustment.created', { ...chargeback, totals: { total: '3000' } });
      await send('adjustment.created', adjust('adj_cb2', 'chargeback', { totals: { total: '2000' }, created_at: later(5) }));
      await send('adjustment.created', { ...reversal, totals: { total: '2000' } });
      expect(await cash()).toEqual([100, 30, 70]);
      // Nothing of this amount was charged back, so it is not guessed which one it means.
      await send('adjustment.created', { ...reversal, id: 'adj_rev2', totals: { total: '1000' } });
      expect(await cash()).toEqual([100, 30, 70]);
    });

    it('return the amount of a warning only once, and nothing for a credit', async () => {
      await pay();
      await send('adjustment.created', adjust('adj_credit', 'credit'));
      expect(await cash()).toEqual([100, 0, 100]);
      await send('adjustment.created', adjust('adj_warning', 'chargeback_warning'));
      expect(await cash()).toEqual([100, 100, 0]);
      await send('adjustment.created', { ...chargeback, created_at: later(30), updated_at: later(30) });
      expect(await cash()).toEqual([100, 100, 0]);
      await send('adjustment.created', reversal);
      expect([await cash(), await states()]).toEqual([[100, 0, 100], { adj_cb: 'CANCELED', adj_rev: 'CANCELED', adj_warning: 'CANCELED' }]);
    });

    it('keep a refund of the same payment apart', async () => {
      await pay();
      await send('adjustment.created', adjust('adj_refund', 'refund', { totals: { total: '2500' }, reason: 'chargeback prevention' }));
      await send('adjustment.created', { ...chargeback, totals: { total: '7500' } });
      await send('adjustment.created', { ...reversal, totals: { total: '7500' } });
      expect([await cash(), await states()]).toEqual([[100, 25, 75], { adj_cb: 'CANCELED', adj_rev: 'CANCELED', adj_refund: 'SETTLED' }]);
    });

    it('of stored payments are caught up by the next sync whatever their age, and others are not', async () => {
      await pay();
      const old = new Date(nextTimestamp.getTime() + 86_400_000 * 2);
      jest.useFakeTimers({ now: new Date(old.getTime() + 86_400_000 * 60), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
      try {
        const data = { '/transactions': [], '/adjustments': [chargeback, { ...chargeback, id: 'adj_other', transaction_id: 'never-stored' }, adjust('adj_refund', 'refund')] };
        jest.spyOn(axios, 'get').mockImplementation(async (url) => ({ data: { data: data[new URL(String(url)).pathname as keyof typeof data], meta: { pagination: { has_more: false } } } }));
        expect(await provider.syncRecent(scope)).toMatchObject({ storedRefundCount: 1 });
        expect(await provider.syncRecent(scope)).toMatchObject({ storedRefundCount: 0 });
      } finally { jest.useRealTimers(); }
      expect([await states(), await cash()]).toEqual([{ adj_cb: 'SETTLED' }, [100, 100, 0]]);
    });
  });

  it('does not store an Apple verification that finishes after disconnect', async () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const persistedKey = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const apple = new AppleIapPaymentService();
    const account = await integrate('APPLE_IAP', { externalAccountId: 'com.fixture.app',
      encryptedApiKey: encryptJson({ issuerId: 'issuer', keyId: 'key', privateKey: persistedKey }) });
    const transaction = { transactionId: 'apple_late', bundleId: 'com.fixture.app', price: 2500, currency: 'EUR', purchaseDate: timestamp.getTime() };
    const late = delayedResponse<object>();
    jest.spyOn(axios, 'get').mockImplementationOnce(late.read);
    const event = apple.handleWebhook(account.id, secret, {
      signedPayload: JSON.stringify({ notificationUUID: 'apple_late_event', notificationType: 'ONE_TIME_CHARGE',
        data: { signedTransactionInfo: JSON.stringify(transaction) } }),
    });
    await late.requested;
    await apple.disconnect(scope);
    late.release({ data: { signedTransactionInfo: JSON.stringify(transaction) } });
    await event;
    expect(await prisma.paymentRecord.count()).toBe(0);
    expect(await prisma.adPulsePurchase.count()).toBe(0);
    expect(await prisma.paymentWebhookEvent.findFirst()).toMatchObject({ status: 'SUPERSEDED' });
  });

  it('does not store a Google Play order response after disconnect', async () => {
    const google = new GooglePlayPaymentService();
    const account = await integrate('GOOGLE_PLAY', { externalAccountId: 'com.fixture.app',
      encryptedApiKey: encryptJson({ client_email: 'fixture@example.test', private_key: 'fixture' }) });
    const orderId = 'GPA.synthetic';
    mockGoogle.purchases.products.get.mockResolvedValue({ data: { orderId } });
    const late = delayedResponse<object>();
    mockGoogle.orders.get.mockImplementationOnce(late.read);
    const event = google.handleWebhook(account.id, secret, { message: { messageId: 'google_late',
      data: Buffer.from(JSON.stringify({ packageName: 'com.fixture.app',
        oneTimeProductNotification: { notificationType: 1, purchaseToken: 'fixture-token', sku: 'product' },
      })).toString('base64') } });
    await late.requested;
    await google.disconnect(scope);
    late.release({ data: { orderId, total: { currencyCode: 'EUR', units: '20' }, state: 'PROCESSED', createTime: timestamp.toISOString() } });
    await event;
    expect(await prisma.paymentRecord.count()).toBe(0);
    expect(await prisma.adPulsePurchase.count()).toBe(0);
    expect(await prisma.paymentWebhookEvent.findFirst()).toMatchObject({ status: 'SUPERSEDED' });
  });

  it('preserves Apple milliunits, handles refund reversal before an outdated notification, and excludes Family Sharing', async () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const account = await integrate('APPLE_IAP', {
      externalAccountId: 'com.fixture.app',
      encryptedApiKey: encryptJson({ issuerId: 'fixture', keyId: 'fixture', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
    });
    const provider = new AppleIapPaymentService();
    const transaction = { transactionId: '100', bundleId: 'com.fixture.app', currency: 'KWD', price: 9055,
      purchaseDate: timestamp.getTime(), appAccountToken: 'buyer' };
    const deliver = async (id: string, type: string, data: object, offset: number) => {
      get.mockResolvedValueOnce({ data: { signedTransactionInfo: JSON.stringify(data) } });
      return provider.handleWebhook(account.id, secret, {
        signedPayload: JSON.stringify({ notificationUUID: id, notificationType: type, signedDate: nextTimestamp.getTime() + offset,
          data: { bundleId: transaction.bundleId, signedTransactionInfo: JSON.stringify(data) } }),
      });
    };
    const get = jest.spyOn(axios, 'get');
    const refunded = { ...transaction, revocationDate: nextTimestamp.getTime(), revocationPercentage: 33333, revocationType: 'REFUND_PRORATED' };
    await deliver('refund', 'REFUND', refunded, 0);
    expect((await prisma.paymentRefund.findFirstOrThrow({ where: scope })).amount.toString()).toBe('3.01830315');
    await deliver('reversed', 'REFUND_REVERSED', transaction, 2000);
    await deliver('stale', 'REFUND', refunded, 1000);
    await deliver('family', 'REVOKE', { ...refunded, transactionId: 'family', revocationType: 'FAMILY_REVOKE' }, 3000);
    expect(await prisma.paymentRecord.count({ where: scope })).toBe(1);
    expect((await prisma.paymentRecord.findFirstOrThrow({ where: scope })).amount.toString()).toBe('9.055');
    const report = await reporting.getPaymentsReport(scope, { ...range, reportingCurrency: 'KWD' });
    expect(report.summary).toMatchObject({ grossReceived: 9.055, refunds: 0, exact: { netReceived: '9.055' } });
    expect(exportPaymentsReportCsv(report)).toContain(',KWD,9.055,0,9.055,');
  });

  it('loads Google order totals and partial refund history even when the refund notification arrives first', async () => {
    const account = await integrate('GOOGLE_PLAY', { externalAccountId: 'com.fixture.android', encryptedApiKey: encryptJson({}) });
    const provider = new GooglePlayPaymentService();
    const orderId = 'GPA.fixture';
    const currencyCode = 'EUR';
    const purchaseToken = 'fixture-token';
    const event = (id: string, data: object) => provider.handleWebhook(account.id, secret, {
      message: { messageId: id, data: Buffer.from(JSON.stringify({ packageName: 'com.fixture.android', ...data })).toString('base64') },
    });
    const partial = { createTime: nextTimestamp.toISOString(), processTime: nextTimestamp.toISOString(), state: 'PROCESSED_SUCCESSFULLY',
      refundDetails: { total: { currencyCode, units: '1', nanos: 123456789 } } };
    const order = { orderId, purchaseToken, state: 'PARTIALLY_REFUNDED', createTime: timestamp.toISOString(), lastEventTime: nextTimestamp.toISOString(),
      total: { currencyCode, units: '9', nanos: 123456789 }, orderHistory: { partialRefundEvents: [partial, {
        ...partial, createTime: new Date(nextTimestamp.getTime() + 1000).toISOString(), state: 'PENDING',
      }] } };
    mockGoogle.orders.get.mockResolvedValue({ data: order });
    mockGoogle.purchases.products.get.mockResolvedValue({ data: { orderId, obfuscatedExternalAccountId: 'account', priceAmountMicros: '100000000' } });
    const voided = { voidedPurchaseNotification: { orderId, purchaseToken, productType: 2 } };
    await event('void-first', voided);
    await event('purchase-late', { oneTimeProductNotification: { notificationType: 1, sku: 'sku', purchaseToken } });
    await event('different-message-same-refund', voided);
    expect(await prisma.paymentRecord.count({ where: scope })).toBe(1);
    expect((await prisma.paymentRecord.findFirstOrThrow({ where: scope })).amount.toString()).toBe('9.123456789');
    expect((await prisma.paymentRefund.findMany({ where: scope, orderBy: { state: 'asc' } }))
      .map((row) => [row.amount.toString(), row.state])).toEqual([['1.123456789', 'PENDING'], ['1.123456789', 'SETTLED']]);
    expect((await reporting.getPaymentsReport(scope, range)).summary).toMatchObject({ grossReceived: 9.123456789, refunds: 1.123456789, netReceived: 8, uniquePayerCount: 1 });
  });
});
