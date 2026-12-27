import prisma from '../../lib/database';
import { EmailService } from '../../services/emailService';
import { FxRateService } from '../../modules/adPulse/money/fxRateService';
import { PaymentReportingService, exportPaymentsReportCsv } from '../../modules/adPulse/payments/paymentReportingService';

it('does not present a never-synchronized provider as a verified empty ledger', async () => {
  const userId = 'acceptance-owner';
  const workspaceId = 'acceptance-cash';
  await prisma.user.create({ data: { id: userId, email: 'owner@example.test', name: 'Owner', preferredCurrency: 'EUR' } });
  await prisma.workspace.create({ data: { id: workspaceId, name: 'Cash', ownerUserId: userId } });
  await prisma.paymentIntegration.create({ data: { userId, workspaceId, provider: 'STRIPE', status: 'CONNECTED' } });
  const range = { startDate: '2026-10-10', endDate: '2026-10-10' };
  const report = await new PaymentReportingService().getPaymentsReport({ userId, workspaceId }, range);
  const csv = exportPaymentsReportCsv(report);
  const [header, summary] = csv.trim().split('\n').map((line) => line.split(','));
  expect({
    state: (report.availability as { state?: unknown } | undefined)?.state,
    summary: report.summary,
    csvGross: summary?.[header!.indexOf('grossReceived')],
    csvNet: summary?.[header!.indexOf('netReceived')],
  }).toEqual({ state: 'never_synced', summary: null, csvGross: '', csvNet: '' });
});

const mockStripe = {
  charges: { list: jest.fn() },
  refunds: { list: jest.fn() },
  invoicePayments: { list: jest.fn() },
};

jest.mock('../../lib/stripeClient', () => ({ createStripeClient: () => mockStripe }));

let mockProviderCorrected = false;
let mockBeforeCorrection: (() => Promise<void>) | undefined;
const mockRates: Record<string, number> = {
  'USD:EUR': 0.9, 'JPY:EUR': 0.006, 'EUR:USD': 1.25, 'JPY:USD': 0.0075,
};

jest.mock('../../modules/adPulse/money/frankfurterFxRateProvider', () => ({
  FrankfurterFxRateProvider: class {
    readonly providerId = 'acceptance-fx';
    async getHistoricalRates(input: { baseCurrency: string; quoteCurrency: string; startDate: string; endDate: string }) {
      const rate = mockRates[`${input.baseCurrency}:${input.quoteCurrency}`];
      const day = '2026-11-19';
      const previous = '2026-11-18';
      const includes = (date: string) => input.startDate <= date && input.endDate >= date;
      if (mockProviderCorrected) {
        if (input.baseCurrency === 'USD' && input.quoteCurrency === 'EUR') await mockBeforeCorrection?.();
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      return [
        ...(mockProviderCorrected && input.baseCurrency === 'USD' && input.quoteCurrency === 'EUR' && includes(previous)
          ? [{ date: previous, rate: 0.79 }] : []),
        ...(rate && includes(day) ? [{ date: day, rate }] : []),
      ];
    }
  },
}));

beforeEach(() => {
  mockProviderCorrected = false;
  mockBeforeCorrection = undefined;
  mockRates['USD:EUR'] = 0.9;
});
afterEach(() => jest.restoreAllMocks());

it.each(['JSON first, warm', 'CSV first, cold', 'concurrent JSON and CSV'])('reconciles the imported FX correction (%s)', async (sequence) => {
  const request = (await import('supertest')).default;
  const { createApp } = await import('../../app');
  const { issueAccessToken } = await import('./sessionFixture');
  const { StripePaymentService } = await import('../../modules/adPulse/payments/stripePaymentService');
  const { tokenEncryptionService } = await import('../../lib/tokenEncryption');
  const { randomUUID } = await import('node:crypto');
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const scope = { userId, workspaceId };
  const user = await prisma.user.create({ data: {
    id: userId, email: 'financial-owner@example.com', name: 'Owner', preferredCurrency: 'EUR',
  } });
  await prisma.workspace.create({ data: {
    id: workspaceId, name: 'Money', ownerUserId: userId, complimentaryAccessUntil: new Date('2099-01-01'),
    members: { create: { userId, role: 'OWNER' } },
    reportConfigs: { create: { userId, timezone: 'UTC', comparisonMode: 'NONE', deliveryChannels: ['EMAIL'] } },
  } });
  await prisma.paymentIntegration.create({ data: {
    ...scope, status: 'CONNECTED', provider: 'STRIPE',
    encryptedApiKey: tokenEncryptionService.encrypt('synthetic-stripe-fixture'),
  } });
  const app = createApp();
  const access = await issueAccessToken(user);
  const api = (method: 'get' | 'put' | 'post', url: string) => request(app)[method](`/api${url}`)
    .set('Authorization', `Bearer ${access}`).set('x-ad-pulse-workspace-id', workspaceId);
  const day = '2026-11-19';
  const date = { startDate: day, endDate: day };
  const paidAt = Date.parse(`${day}T08:30:00Z`) / 1000;
  const capture = (id: string, amount: number, currency: string, created = paidAt) => ({
    id, amount, amount_captured: amount, currency, created, paid: true, payment_intent: `pi_${id}`,
  });
  const captures = [
    capture('ch_usd', 10_001, 'usd'), capture('ch_jpy', 1_000, 'jpy'),
    capture('ch_eur', 1, 'eur'), capture('ch_earlier', 20_000, 'usd', paidAt - 86_400),
  ];
  mockStripe.charges.list.mockImplementation(async ({ expand }) => {
    if (expand.some((part: string) => part.includes('invoice'))) throw new Error('Stripe Basil removed the Charge.invoice expansion');
    return { data: captures, has_more: false };
  });
  mockStripe.invoicePayments.list.mockResolvedValue({ data: [], has_more: false });
  mockStripe.refunds.list.mockResolvedValue({ data: [], has_more: false });
  const stripe = new StripePaymentService();
  const sales = () => api('get', '/ad-pulse/reporting/payments').query(date).expect(200);
  const preview = () => api('post', '/ad-pulse/reports/preview').send(date).expect(200);
  const preference = (preferredCurrency: string) => api('put', '/settings/profile').send({ preferredCurrency }).expect(200);
  const ledger = () => prisma.paymentRecord.findMany({ where: scope, orderBy: { externalPaymentId: 'asc' } });
  await stripe.syncAll(scope);
  expect((await ledger()).map(({ externalPaymentId, amount, currency }) => [externalPaymentId, amount.toString(), currency])).toEqual([
    ['ch_earlier', '200', 'USD'], ['ch_eur', '0.01', 'EUR'], ['ch_jpy', '1000', 'JPY'], ['ch_usd', '100.01', 'USD'],
  ]);
  const first = await sales();
  expect(first.body).toMatchObject({
    currency: 'EUR', availability: { state: 'complete' }, summary: { paymentCount: 3, exact: { netReceived: '96.019' } },
  });
  const saved = (await preview()).body.runId;
  expect(typeof saved).toBe('string');
  const original = await prisma.reportRun.findUniqueOrThrow({ where: { id: saved } });
  const email = jest.spyOn(EmailService.prototype, 'sendAdPulseReportEmail').mockResolvedValue(true as never);
  const sent = await api('post', '/ad-pulse/reports/send-now').send(date).expect(200);
  expect(email).toHaveBeenCalledTimes(1);
  const delivered = await prisma.reportRun.findUniqueOrThrow({ where: { id: sent.body.runId } });
  expect(delivered.kind).toBe('MANUAL_DELIVERY');
  expect(sent.body.cash).toMatchObject({ currency: 'EUR', summary: { exact: { netReceived: '96.019' } } });

  await preference('USD');
  expect((await sales()).body).toMatchObject({ currency: 'USD', summary: { exact: { netReceived: '107.5225' } } });
  mockStripe.refunds.list.mockResolvedValue({ data: [
    { id: 're_settled', amount: 15_000, charge: 'ch_earlier', status: 'succeeded', currency: 'usd', created: paidAt + 60 },
    { id: 're_pending', amount: 1, charge: 'ch_eur', status: 'pending', currency: 'eur', created: paidAt + 90 },
  ], has_more: false });
  await stripe.syncAll(scope);
  await stripe.syncAll(scope);
  expect(await prisma.paymentRefund.count({ where: scope })).toBe(2);
  expect((await sales()).body).toMatchObject({
    summary: { paymentCount: 3, refundCount: 1, exact: { grossReceived: '107.5225', refunds: '150', netReceived: '-42.4775' } },
  });
  await preference('EUR');
  const before = (await sales()).body;
  expect(before.summary.exact).toEqual({ grossReceived: '96.019', refunds: '135', netReceived: '-38.981' });
  const refunds = await prisma.paymentRefund.findMany({ where: scope, orderBy: { externalRefundId: 'asc' } });
  expect(refunds.map(({ currency, amount, state, occurredAt }) => [currency, amount.toString(), state, occurredAt.toISOString().slice(0, 10)])).toEqual([
    ['EUR', '0.01', 'PENDING', day], ['USD', '150', 'SETTLED', day],
  ]);

  const exportCsv = (readRevision?: string) => api('get', '/ad-pulse/reporting/payments/export.csv')
    .query(readRevision ? { ...date, readRevision } : date);
  const pair = { provider: 'acceptance-fx', baseCurrency: 'USD', quoteCurrency: 'EUR' };
  const existing = { ...pair, rateDate: new Date(day) };
  // USD 100.01 × .80 + JPY 1000 × .006 + EUR .01 = EUR 86.018.
  // USD 150 × .80 = EUR 120. The comparison charge uses .79 on its own UTC date: 200 × .79 = 158.
  const corrected = { grossReceived: '86.018', refunds: '120', netReceived: '-33.982' };
  mockRates['USD:EUR'] = 0.8;
  mockProviderCorrected = true;

  let firstJson;
  let firstCsv;
  if (sequence === 'CSV first, cold') {
    await prisma.fxRate.deleteMany({ where: { provider: pair.provider, quoteCurrency: 'EUR' } });
    firstCsv = await exportCsv().expect(200);
    firstJson = await sales();
  } else if (sequence === 'concurrent JSON and CSV') {
    const { promise: entered, resolve: markEntered } = Promise.withResolvers<void>();
    const { promise: twoReads, resolve: markTwoReads } = Promise.withResolvers<void>();
    const { promise: release, resolve: proceed } = Promise.withResolvers<void>();
    const resolveRates = FxRateService.prototype.resolveRates;
    let reads = 0;
    jest.spyOn(FxRateService.prototype, 'resolveRates').mockImplementation(function (this: FxRateService, ...args) {
      if (++reads === 2) markTwoReads();
      return resolveRates.apply(this, args);
    });
    mockBeforeCorrection = async () => { markEntered(); await release; };
    const pendingJson = sales().then((response) => response);
    await entered;
    const pendingCsv = exportCsv().expect(200).then((response) => response);
    try {
      await twoReads;
      expect((await prisma.fxRate.findFirstOrThrow({ where: existing })).rate).toBe(0.9);
    } finally {
      proceed();
    }
    [firstJson, firstCsv] = await Promise.all([pendingJson, pendingCsv]);
  } else {
    firstJson = await sales();
    firstCsv = await exportCsv().expect(200);
  }
  expect(firstJson.body.summary.exact).toEqual(corrected);
  expect(firstJson.body.points[0].exact).toEqual(corrected);
  expect(firstJson.body.providerBreakdown[0].exact).toEqual(corrected);
  expect(firstJson.body.sourceBreakdown[0].exact).toEqual(corrected);
  expect(firstJson.body.comparisonAvailability.summary.exact.netReceived).toBe('158');
  expect(firstCsv.text).toContain(',EUR,86.018,120,-33.982,3,1,');
  expect(firstCsv.text).toContain(',EUR,158,0,158,1,0,');
  const revision = firstJson.body.provenance.readRevision;
  expect(firstCsv.text).toContain(revision);
  expect(revision).not.toBe(before.provenance.readRevision);
  expect((await prisma.fxRate.findMany({ where: pair, orderBy: { rateDate: 'asc' } }))
    .filter(({ rateDate }) => rateDate >= new Date('2026-11-18'))
    .map(({ rateDate, rate }) => [rateDate.toISOString().slice(0, 10), rate])).toEqual([['2026-11-18', 0.79], [day, 0.8]]);
  const repeat = await sales();
  expect(repeat.body.provenance.readRevision).toBe(revision);
  expect(repeat.body.summary.exact).toEqual(corrected);
  expect((await exportCsv(revision).expect(200)).text).toContain(revision);
  await exportCsv(before.provenance.readRevision).expect(409);

  if (sequence === 'concurrent JSON and CSV') {
    // Pause a read after its rate snapshot, then commit a newer rate and ledger amount together.
    const { promise: captured, resolve: markCaptured } = Promise.withResolvers<void>();
    const { promise: release, resolve: resume } = Promise.withResolvers<void>();
    const resolveStoredRates = FxRateService.prototype.resolveStoredRates;
    jest.spyOn(FxRateService.prototype, 'resolveStoredRates').mockImplementationOnce(async function (this: FxRateService, ...args) {
      const rates = await resolveStoredRates.apply(this, args);
      markCaptured();
      await release;
      return rates;
    });
    const inProgress = sales().then((response) => response);
    try {
      await captured;
      await prisma.$transaction([
        prisma.fxRate.updateMany({ where: existing, data: { rate: 0.75 } }),
        prisma.paymentRecord.updateMany({ where: { ...scope, externalPaymentId: 'ch_usd' }, data: { amount: '110.01' } }),
      ]);
    } finally {
      resume();
    }
    expect((await inProgress).body).toMatchObject({ summary: { exact: corrected }, provenance: { readRevision: revision } });
    // 110.01 × .75 + 6 + .01 = 88.5175. 150 × .75 = 112.5.
    expect((await sales()).body.summary.exact).toEqual({ grossReceived: '88.5175', refunds: '112.5', netReceived: '-23.9825' });
    await exportCsv(revision).expect(409);
  }
  expect(email).toHaveBeenCalledTimes(1);
  for (const run of [original, delivered]) {
    expect((await api('get', `/ad-pulse/reports/${run.id}`).expect(200)).body).toMatchObject({
      currency: 'EUR', cash: { summary: { exact: { netReceived: '96.019' } } },
    });
    const savedExport = await api('get', `/ad-pulse/reports/${run.id}/export.csv`).expect(200);
    expect(savedExport.text).toContain(',complete,96.019,0,96.019,3,0');
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id: run.id } })).toEqual(run);
  }
});
