import { BadRequestError } from '../../../middleware/errorHandler';

// Active ISO 4217 currencies, plus the codes that were replaced in this decade and still occur in older sales.
// Precious metals, test codes and cryptocurrencies have no published daily rate, so a report cannot use them.
const supportedCurrencies = new Set((
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP '
  + 'CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HRK HTG HUF '
  + 'IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK '
  + 'MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR '
  + 'SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS '
  + 'VES VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG ZWL'
).split(' '));

/** Checks an uppercase code. Data that people or their own systems send must pass. Provider data is stored as it is. */
export function isSupportedCurrency(currency: string): boolean {
  return supportedCurrencies.has(currency);
}

export function listSupportedCurrencies(): string[] {
  return Array.from(supportedCurrencies);
}

export function normalizeCurrency(value: string | null | undefined): string | null {
  const normalizedValue = value?.trim().toUpperCase();
  return normalizedValue || null;
}

export function resolveMoneyCurrency(preferredCurrency?: string | null): string {
  return normalizeCurrency(preferredCurrency) || 'EUR';
}

export function resolveReportingCurrencyState(currencies: Array<string | null | undefined>) {
  const normalizedCurrencies = currencies.map(normalizeCurrency);

  return {
    currencies: Array.from(new Set(normalizedCurrencies.filter((currency): currency is string => Boolean(currency)))).sort(),
    hasMissingCurrency: normalizedCurrencies.some((currency) => currency === null),
    selectionCount: normalizedCurrencies.length,
  };
}

export function assertCompatibleReportingCurrency(
  currencies: Array<string | null | undefined>,
  options: {
    mixedCurrencyMessage?: string;
    missingCurrencyMessage?: string;
  } = {},
) {
  const currencyState = resolveReportingCurrencyState(currencies);

  if (currencyState.selectionCount <= 1) {
    return currencyState.currencies[0] || null;
  }

  if (currencyState.currencies.length > 1) {
    throw new BadRequestError(
      options.mixedCurrencyMessage
      || 'Reporting currently supports one currency at a time. Filter to a single-currency account or platform before continuing.',
    );
  }

  if (currencyState.hasMissingCurrency) {
    throw new BadRequestError(
      options.missingCurrencyMessage
      || 'Reporting cannot combine multiple accounts until each selected account has a known currency. Filter to one account or resync account metadata before continuing.',
    );
  }

  return currencyState.currencies[0] || null;
}

export function assertKnownReportingCurrencies(
  currencies: Array<string | null | undefined>,
  message = 'Reporting requires a known currency for each selected account. Resync account metadata before continuing.',
) {
  const currencyState = resolveReportingCurrencyState(currencies);

  if (currencyState.selectionCount === 0) {
    return [] as string[];
  }

  if (currencyState.hasMissingCurrency) {
    throw new BadRequestError(message);
  }

  return currencyState.currencies;
}
