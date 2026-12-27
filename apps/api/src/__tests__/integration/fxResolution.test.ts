import prisma from '../../lib/database';
import { FxRateService, buildFxRateLookupKey } from '../../modules/adPulse/money/fxRateService';

it('uses the corrected rate in the same resolution that persists it', async () => {
  const identity = { baseCurrency: 'USD', quoteCurrency: 'EUR' };
  const lookup = (date: string) => ({ ...identity, date });
  await prisma.fxRate.create({ data: {
    provider: 'acceptance-fx-correction', rateDate: new Date('2026-11-19'), rate: 0.9, ...identity,
  } });
  const provider = {
    providerId: 'acceptance-fx-correction',
    getHistoricalRates: jest.fn().mockResolvedValue([{ date: '2026-11-18', rate: 0.79 }, { date: '2026-11-19', rate: 0.8 }]),
  };
  const service = new FxRateService(provider);
  const currentKey = buildFxRateLookupKey(lookup('2026-11-19'));
  const earlierKey = buildFxRateLookupKey(lookup('2026-11-18'));
  const resolution = await service.getRates([lookup('2026-11-18'), lookup('2026-11-19')]);
  const stored = await prisma.fxRate.findFirstOrThrow({ where: {
    provider: provider.providerId, rateDate: new Date('2026-11-19'), ...identity,
  } });
  expect(stored.rate).toBe(0.8);
  expect(resolution.get(earlierKey)).toBe(0.79);
  expect(resolution.get(currentKey)).toBe(0.8);
});

it('keeps a completed correction when an older overlapping provider fetch finishes later', async () => {
  const identity = { baseCurrency: 'USD', quoteCurrency: 'EUR' };
  const lookup = (date: string) => ({ ...identity, date });
  const correctedDate = '2026-11-19';
  const { promise: entered, resolve: markEntered } = Promise.withResolvers<void>();
  const { promise: release, resolve: resume } = Promise.withResolvers<void>();
  const provider = {
    providerId: 'acceptance-out-of-order-fx',
    getHistoricalRates: jest.fn(async ({ startDate }: { startDate: string }) => {
      if (startDate === '2026-11-10') {
        markEntered();
        await release;
        return [{ date: '2026-11-17', rate: 0.78 }, { date: correctedDate, rate: 0.9 }];
      }
      return [{ date: '2026-11-18', rate: 0.79 }, { date: correctedDate, rate: 0.8 }];
    }),
  };
  const rateRow = { provider: provider.providerId, rateDate: new Date(correctedDate), ...identity };
  await prisma.fxRate.create({ data: { ...rateRow, rate: 0.9 } });
  const service = new FxRateService(provider);
  const oldWindow = service.getRates([lookup('2026-11-17'), lookup(correctedDate)]);
  await entered;
  const correctedKey = buildFxRateLookupKey(lookup(correctedDate));
  let corrected;
  try {
    corrected = await service.getRates([lookup('2026-11-18'), lookup(correctedDate)]);
    expect((await prisma.fxRate.findFirstOrThrow({ where: rateRow })).rate).toBe(0.8);
  } finally {
    resume();
  }

  const delayed = await oldWindow;
  expect((await prisma.fxRate.findFirstOrThrow({ where: rateRow })).rate).toBe(0.8);
  expect(corrected.get(correctedKey)).toBe(0.8);
  expect(delayed.get(buildFxRateLookupKey(lookup('2026-11-17')))).toBe(0.78);
  expect(delayed.get(correctedKey)).toBe(0.8);
  expect((await service.getRates([lookup(correctedDate)])).get(correctedKey)).toBe(0.8);
});
