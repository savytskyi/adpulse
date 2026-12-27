import { BadRequestError } from '../../../middleware/errorHandler';
import {
  assertKnownReportingCurrencies,
  assertCompatibleReportingCurrency,
  normalizeCurrency,
  resolveReportingCurrencyState,
} from '../../../modules/adPulse/money/reportCurrency';

describe('reportCurrency', () => {
  it('normalizes uppercase ISO currency codes', () => {
    expect(normalizeCurrency(' eur ')).toBe('EUR');
    expect(normalizeCurrency(null)).toBeNull();
  });

  it('tracks distinct known currencies and missing account currency metadata', () => {
    expect(resolveReportingCurrencyState(['usd', 'USD', null, ' eur '])).toEqual({
      currencies: ['EUR', 'USD'],
      hasMissingCurrency: true,
      selectionCount: 4,
    });
  });

  it('returns the shared currency for compatible multi-account selections', () => {
    expect(assertCompatibleReportingCurrency(['usd', 'USD'])).toBe('USD');
    expect(assertCompatibleReportingCurrency([null])).toBeNull();
  });

  it('rejects mixed or incomplete multi-account currency selections', () => {
    expect(() => assertCompatibleReportingCurrency(['USD', 'EUR'])).toThrow(BadRequestError);
    expect(() => assertCompatibleReportingCurrency(['USD', null])).toThrow(BadRequestError);
  });

  it('allows mixed currencies when each selected account has known metadata', () => {
    expect(assertKnownReportingCurrencies(['USD', 'EUR'])).toEqual(['EUR', 'USD']);
    expect(() => assertKnownReportingCurrencies(['USD', null])).toThrow(BadRequestError);
  });
});
