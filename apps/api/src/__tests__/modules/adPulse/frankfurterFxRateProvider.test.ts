jest.mock('axios');

import axios from 'axios';
import { FrankfurterFxRateProvider } from '../../../modules/adPulse/money/frankfurterFxRateProvider';

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('FrankfurterFxRateProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requests historical rates from Frankfurter with the configured provider source', async () => {
    mockedAxios.get.mockResolvedValue({
      data: [
        { date: '2026-04-10', rate: 0.9 },
        { date: '2026-04-11', rate: 0.91 },
      ],
    } as any);

    const provider = new FrankfurterFxRateProvider();
    const result = await provider.getHistoricalRates({
      baseCurrency: 'USD',
      quoteCurrency: 'EUR',
      startDate: '2026-04-10',
      endDate: '2026-04-11',
    });

    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.frankfurter.dev/v2/rates', expect.objectContaining({
      params: {
        from: '2026-04-10',
        to: '2026-04-11',
        base: 'USD',
        quotes: 'EUR',
        providers: 'ECB',
      },
    }));
    expect(result).toEqual([
      { date: '2026-04-10', rate: 0.9 },
      { date: '2026-04-11', rate: 0.91 },
    ]);
  });

  it('filters malformed provider rows', async () => {
    mockedAxios.get.mockResolvedValue({
      data: [
        { date: '2026-04-10', rate: 0.9 },
        { date: null, rate: 1 },
        { date: '2026-04-11', rate: 'oops' },
      ],
    } as any);

    const provider = new FrankfurterFxRateProvider();
    const result = await provider.getHistoricalRates({
      baseCurrency: 'USD',
      quoteCurrency: 'EUR',
      startDate: '2026-04-10',
      endDate: '2026-04-11',
    });

    expect(result).toEqual([{ date: '2026-04-10', rate: 0.9 }]);
  });

  it('retries without a provider filter when the configured source returns no rows', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({ data: [] } as any)
      .mockResolvedValueOnce({
        data: [
          { date: '2026-02-23', rate: 0.01961 },
        ],
      } as any);

    const provider = new FrankfurterFxRateProvider();
    const result = await provider.getHistoricalRates({
      baseCurrency: 'UAH',
      quoteCurrency: 'EUR',
      startDate: '2026-02-23',
      endDate: '2026-02-23',
    });

    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://api.frankfurter.dev/v2/rates', expect.objectContaining({
      params: {
        from: '2026-02-23',
        to: '2026-02-23',
        base: 'UAH',
        quotes: 'EUR',
        providers: 'ECB',
      },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://api.frankfurter.dev/v2/rates', expect.objectContaining({
      params: {
        from: '2026-02-23',
        to: '2026-02-23',
        base: 'UAH',
        quotes: 'EUR',
      },
    }));
    expect(result).toEqual([
      { date: '2026-02-23', rate: 0.01961 },
    ]);
  });
});
