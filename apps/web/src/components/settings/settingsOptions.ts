export const timezones = ['UTC', ...Intl.supportedValuesOf('timeZone').filter((timezone) => timezone !== 'UTC')];
// Currencies that the reference exchange rates cover. See `frankfurterFxRateProvider.ts` in the API.
export const currencies = ['EUR', 'USD', 'GBP', 'AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'HKD', 'HUF', 'IDR', 'ILS', 'INR',
  'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'ZAR'];
/** A stored value outside the list stays selectable, so that the form does not show another one instead. */
export function withCurrent(options: string[], current: string | null | undefined) {
  return current && !options.includes(current) ? [current, ...options] : options;
}

export const EMAIL_NOT_CONFIGURED_MESSAGE = 'This server has no email service, so AdPulse cannot send emails. Ask your operator to set one up.';
