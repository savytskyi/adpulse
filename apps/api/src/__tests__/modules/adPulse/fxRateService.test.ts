jest.mock('../../../lib/database', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn(),
  fxRate: {
    findMany: jest.fn(),
  },
  fxNonPublicationDate: {
    findMany: jest.fn(),
    createMany: jest.fn(),
  },
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { FxRateService } from '../../../modules/adPulse/money/fxRateService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedClosures = (prisma as any).fxNonPublicationDate as { findMany: jest.Mock; createMany: jest.Mock };

describe('FxRateService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.$transaction as jest.Mock).mockImplementation((read) => read(prisma));
    mockedPrisma.fxRate.findMany.mockResolvedValue([] as any);
    mockedPrisma.$queryRaw.mockResolvedValue([{ startedAt: new Date() }]);
    mockedPrisma.$executeRaw.mockResolvedValue(1);
    mockedClosures.findMany.mockResolvedValue([]);
    mockedClosures.createMany.mockResolvedValue({ count: 0 });
  });

  it('returns identity rates without hitting storage or the provider', async () => {
    const provider = { providerId: 'frankfurter:ECB', getHistoricalRates: jest.fn() };
    const service = new FxRateService(provider as any);

    const result = await service.getRates([{ date: '2026-04-10', baseCurrency: 'EUR', quoteCurrency: 'EUR' }]);

    expect(result.get('2026-04-10:EUR:EUR')).toBe(1);
    expect(mockedPrisma.fxRate.findMany).not.toHaveBeenCalled();
    expect(provider.getHistoricalRates).not.toHaveBeenCalled();
  });

  it('returns cached historical rates without refetching them', async () => {
    mockedPrisma.fxRate.findMany.mockResolvedValue([
      {
        provider: 'frankfurter:ECB',
        rateDate: new Date('2026-04-10T00:00:00.000Z'),
        baseCurrency: 'USD',
        quoteCurrency: 'EUR',
        rate: 0.9,
      },
    ] as any);
    const provider = { providerId: 'frankfurter:ECB', getHistoricalRates: jest.fn() };
    const service = new FxRateService(provider as any);

    const result = await service.getRates([{ date: '2026-04-10', baseCurrency: 'USD', quoteCurrency: 'EUR' }]);

    expect(result.get('2026-04-10:USD:EUR')).toBe(0.9);
    expect(provider.getHistoricalRates).not.toHaveBeenCalled();
  });

  function buildStore(initial: Array<{ date: string; rate: number }> = []) {
    const rates = new Map(initial.map(({ date, rate }) => [date, rate]));
    const closures = new Set<string>();
    mockedPrisma.fxRate.findMany.mockImplementation((async () => Array.from(rates, ([date, rate]) => ({
      provider: 'frankfurter:ECB', rateDate: new Date(`${date}T00:00:00.000Z`), baseCurrency: 'USD', quoteCurrency: 'EUR', rate,
    }))) as any);
    mockedPrisma.$executeRaw.mockImplementation(async (_sql, _id, _provider, date, _base, _quote, amount) => {
      rates.set(String(date), Number(amount));
      return 1;
    });
    mockedClosures.findMany.mockImplementation(async () => Array.from(closures, (date) => ({
      provider: 'frankfurter:ECB', rateDate: new Date(`${date}T00:00:00.000Z`), baseCurrency: 'USD', quoteCurrency: 'EUR',
    })));
    mockedClosures.createMany.mockImplementation(async ({ data }: any) => {
      data.forEach((row: any) => closures.add(row.rateDate.toISOString().slice(0, 10)));
    });
    return { rates, closures };
  }

  describe('cache state', () => {
    const monday = '2026-04-06';
    const tuesday = '2026-04-07';
    const usd = (date: string) => ({ date, baseCurrency: 'USD', quoteCurrency: 'EUR' });
    const source = [
      { date: '2026-04-02', rate: 0.88 },
      { date: '2026-04-03', rate: 0.89 },
      { date: monday, rate: 0.9 },
      { date: tuesday, rate: 0.93 },
      { date: '2026-04-08', rate: 0.94 },
    ];


    function buildProvider(published = source) {
      return {
        providerId: 'frankfurter:ECB',
        getHistoricalRates: jest.fn(async ({ startDate, endDate }: { startDate: string; endDate: string }) => (
          published.filter(({ date }) => date >= startDate && date <= endDate)
        )),
      };
    }

    it('returns the same rate whether or not an earlier date is cached', async () => {
      buildStore();
      const cold = await new FxRateService(buildProvider() as any).getRates([usd(tuesday)]);
      buildStore([{ date: monday, rate: 0.9 }]);
      const warm = await new FxRateService(buildProvider() as any).getRates([usd(tuesday)]);

      expect(cold.get('2026-04-07:USD:EUR')).toBe(0.93);
      expect(warm).toEqual(cold);
    });

    it('carries a rate over a weekend only after a later publication proves the closure', async () => {
      const store = buildStore();
      const provider = buildProvider();
      const service = new FxRateService(provider as any);

      const first = await service.resolveRates([usd('2026-04-05')]);
      expect(first.get('2026-04-05:USD:EUR')).toEqual(expect.objectContaining({ rate: 0.89, effectiveDate: '2026-04-03', status: 'non_publication' }));
      expect(store.closures.has('2026-04-04')).toBe(true);
      expect(store.closures.has('2026-04-05')).toBe(true);
      expect(store.closures.has(tuesday)).toBe(false);

      const second = await service.resolveRates([usd('2026-04-05')]);
      expect(second).toEqual(first);
      expect(provider.getHistoricalRates).toHaveBeenCalledTimes(1);
    });

    it('marks an unpublished current date as provisional, stores nothing for it, and settles later', async () => {
      const store = buildStore();
      const onProvisional = jest.fn();
      const early = new FxRateService(buildProvider(source.slice(0, 3)) as any, () => new Date('2026-04-07T09:00:00.000Z'));

      const morning = await early.getRates([usd(tuesday)], { onProvisional });
      expect(morning.get('2026-04-07:USD:EUR')).toBe(0.9);
      expect(onProvisional).toHaveBeenCalledWith(expect.objectContaining({ date: tuesday, effectiveDate: monday, status: 'provisional' }));
      expect(store.rates.has(tuesday)).toBe(false);
      expect(store.closures.has(tuesday)).toBe(false);

      const settled = await new FxRateService(buildProvider() as any).resolveRates([usd(tuesday)]);
      expect(settled.get('2026-04-07:USD:EUR')).toEqual(expect.objectContaining({ rate: 0.93, status: 'exact' }));
    });

    it('fails during an outage instead of serving an older cached rate for a past date', async () => {
      buildStore([{ date: monday, rate: 0.9 }]);
      const provider = { providerId: 'frankfurter:ECB', getHistoricalRates: jest.fn().mockRejectedValue(new Error('down')) };

      await expect(new FxRateService(provider as any).getRates([usd(tuesday)])).rejects.toThrow('Reporting could not load historical FX rates');
    });
  });

  it('fetches, caches, and returns missing historical rates', async () => {
    buildStore();
    const provider = {
      providerId: 'frankfurter:ECB',
      getHistoricalRates: jest.fn().mockResolvedValue([
        { date: '2026-04-09', rate: 0.89 },
        { date: '2026-04-10', rate: 0.9 },
      ]),
    };
    const service = new FxRateService(provider as any);

    const result = await service.getRates([
      { date: '2026-04-09', baseCurrency: 'USD', quoteCurrency: 'EUR' },
      { date: '2026-04-10', baseCurrency: 'USD', quoteCurrency: 'EUR' },
    ]);

    expect(provider.getHistoricalRates).toHaveBeenCalledWith({
      baseCurrency: 'USD',
      quoteCurrency: 'EUR',
      startDate: '2026-04-02',
      endDate: '2026-04-17',
    });
    expect(mockedPrisma.$executeRaw).toHaveBeenCalledTimes(2);
    expect(result).toEqual(new Map([
      ['2026-04-09:USD:EUR', 0.89],
      ['2026-04-10:USD:EUR', 0.9],
    ]));
  });

  it('fetches a short lookback window to resolve market-closed dates', async () => {
    buildStore();
    const provider = {
      providerId: 'frankfurter:ECB',
      getHistoricalRates: jest.fn().mockResolvedValue([
        { date: '2026-04-02', rate: 0.9 },
      ]),
    };
    const service = new FxRateService(provider as any);

    const result = await service.getRates([
      { date: '2026-04-03', baseCurrency: 'USD', quoteCurrency: 'EUR' },
      { date: '2026-04-06', baseCurrency: 'USD', quoteCurrency: 'EUR' },
    ]);

    expect(provider.getHistoricalRates).toHaveBeenCalledWith({
      baseCurrency: 'USD',
      quoteCurrency: 'EUR',
      startDate: '2026-03-27',
      endDate: '2026-04-13',
    });
    expect(mockedPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(result).toEqual(new Map([
      ['2026-04-03:USD:EUR', 0.9],
      ['2026-04-06:USD:EUR', 0.9],
    ]));
  });

  it('rejects requests when a historical rate is missing', async () => {
    const provider = {
      providerId: 'frankfurter:ECB',
      getHistoricalRates: jest.fn().mockResolvedValue([]),
    };
    const service = new FxRateService(provider as any);

    await expect(service.getRates([
      { date: '2026-04-10', baseCurrency: 'USD', quoteCurrency: 'EUR' },
    ])).rejects.toThrow(BadRequestError);
  });

  it('wraps upstream provider failures in a user-safe reporting error', async () => {
    const provider = {
      providerId: 'frankfurter:ECB',
      getHistoricalRates: jest.fn().mockRejectedValue(new Error('upstream down')),
    };
    const service = new FxRateService(provider as any);

    await expect(service.getRates([
      { date: '2026-04-10', baseCurrency: 'USD', quoteCurrency: 'EUR' },
    ])).rejects.toThrow('Reporting could not load historical FX rates. Try again in a moment.');
  });
});
