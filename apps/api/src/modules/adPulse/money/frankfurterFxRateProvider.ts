import { requireProviderRows } from '../../../lib/providerPagination';
import { providerAxios, withProviderRetry } from '../../../lib/providerRequests';

export interface HistoricalFxRate {
  date: string;
  rate: number;
}

export interface HistoricalFxRateProvider {
  readonly providerId: string;
  getHistoricalRates(input: {
    baseCurrency: string;
    quoteCurrency: string;
    startDate: string;
    endDate: string;
  }): Promise<HistoricalFxRate[]>;
}

type FrankfurterHistoricalRateRow = {
  date?: unknown;
  rate?: unknown;
};

export class FrankfurterFxRateProvider implements HistoricalFxRateProvider {
  readonly providerId: string;

  private readonly baseUrl: string;

  private readonly sourceProvider: string | null;

  constructor(
    private readonly httpClient: Pick<typeof providerAxios, 'get'> = providerAxios,
    options: {
      baseUrl?: string;
      sourceProvider?: string | null;
    } = {},
  ) {
    this.baseUrl = (options.baseUrl || process.env.AD_PULSE_FX_BASE_URL || 'https://api.frankfurter.dev/v2').replace(/\/$/, '');
    this.sourceProvider = options.sourceProvider === undefined
      ? (process.env.AD_PULSE_FX_SOURCE_PROVIDER || 'ECB')
      : options.sourceProvider;
    this.providerId = this.sourceProvider ? `frankfurter:${this.sourceProvider}` : 'frankfurter';
  }

  async getHistoricalRates(input: {
    baseCurrency: string;
    quoteCurrency: string;
    startDate: string;
    endDate: string;
  }): Promise<HistoricalFxRate[]> {
    const configuredRates = await this.fetchHistoricalRates(input, this.sourceProvider);

    if (configuredRates.length > 0 || !this.sourceProvider) {
      return configuredRates;
    }

    return this.fetchHistoricalRates(input, null);
  }

  private async fetchHistoricalRates(input: {
    baseCurrency: string;
    quoteCurrency: string;
    startDate: string;
    endDate: string;
  }, sourceProvider: string | null): Promise<HistoricalFxRate[]> {
    const request = () => this.httpClient.get<FrankfurterHistoricalRateRow[]>(`${this.baseUrl}/rates`, {
      params: {
        from: input.startDate,
        to: input.endDate,
        base: input.baseCurrency,
        quotes: input.quoteCurrency,
        ...(sourceProvider ? { providers: sourceProvider } : {}),
      },
    });
    let response: Awaited<ReturnType<typeof request>>;
    try {
      response = await withProviderRetry(request);
    } catch (error) {
      // 422 is the answer for a currency that this source does not quote. It is a missing rate, not an outage.
      if ((error as { response?: { status?: number } }).response?.status === 422) return [];
      throw error;
    }

    const rows = requireProviderRows(response.data);

    return rows
      .map((row) => ({
        date: typeof row.date === 'string' ? row.date : '',
        rate: typeof row.rate === 'number' ? row.rate : Number.NaN,
      }))
      .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(row.rate));
  }
}
