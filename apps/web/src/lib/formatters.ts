// Reuse formatters across report rows, retaining only the most recent currency.
type Precision = 'standard' | 'trim' | 0 | 2;
const formats = new Map<Precision, Intl.NumberFormat>();
let lastCurrency = '';

function currencyFormat(currency: string, precision: Precision = 'standard') {
  // Older records can hold a code that Intl refuses. The amount is still worth showing.
  if (!/^[A-Za-z]{3}$/.test(currency)) return null;
  if (currency !== lastCurrency) {
    formats.clear();
    lastCurrency = currency;
  }
  let formatter = formats.get(precision);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency,
      minimumFractionDigits: precision === 'standard' ? undefined : precision === 'trim' ? 0 : precision,
      maximumFractionDigits: typeof precision === 'number' ? precision : undefined,
    });
    formats.set(precision, formatter);
  }
  return formatter;
}

export function formatMoney(amount: number | null, currency = 'EUR'): string {
  if (amount === null || !Number.isFinite(amount)) {
    return 'n/a';
  }

  // Whole amounts from 100 up need no trailing zeros.
  const trim = amount >= 100 && Number.isInteger(Math.round(amount * 100) / 100);
  return currencyFormat(currency, trim ? 'trim' : 'standard')?.format(amount) ?? `${currency} ${formatNumber(amount)}`;
}

/** The value of a person who paid in several currencies: converted, or as it was paid if a rate is missing. */
export function formatLifetimeValue(
  value: { amount: number | null; exact?: string | null; currency: string | null; byCurrency?: Array<{ currency: string; amount: number }> },
  fallbackCurrency: string,
): string {
  if (value.exact != null) {
    const currency = value.currency || fallbackCurrency;
    const trim = value.amount !== null && value.amount >= 100 && /^\d+(?:\.0+)?$/.test(value.exact);
    const formatter = currencyFormat(currency, trim ? 'trim' : 'standard');
    if (!formatter) return `${currency} ${value.exact}`;
    // Modern Intl accepts decimal strings and formats their exact mathematical value.
    return (formatter.format as (amount: string | number) => string)(value.exact);
  }
  if (value.exact === null && value.byCurrency?.length) {
    return `Unavailable (${value.byCurrency.map((part) => formatMoney(part.amount, part.currency)).join(' + ')})`;
  }
  if (value.amount === null && value.byCurrency?.length) {
    return value.byCurrency.map((part) => formatMoney(part.amount, part.currency)).join(' + ');
  }

  return formatMoney(value.amount, value.currency || fallbackCurrency);
}

export function formatNumber(value: number | null, maximumFractionDigits = 2): string {
  if (value === null) {
    return 'n/a';
  }

  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits,
  }).format(value);
}

export function formatCount(value: number | null, maximumFractionDigits = 2): string {
  if (value === null) {
    return 'n/a';
  }

  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Number.isInteger(value) ? 0 : maximumFractionDigits,
  }).format(value);
}

export function formatRelativeDate(value: string | null, timeZone?: string): string {
  if (!value) {
    return 'Not yet';
  }

  return new Intl.DateTimeFormat('en-IE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(value));
}

/** A short day for chart axes, such as "11 Dec". */
export function formatAxisDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? date : new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(parsed);
}

/** Money for chart axes, such as "US$13K". Only values below 10 need decimals. */
export function formatAxisMoney(value: number, currency = 'EUR'): string {
  if (Math.abs(value) < 1000) {
    const digits = Number.isInteger(value) || Math.abs(value) >= 10 ? 0 : 2;
    return currencyFormat(currency, digits)?.format(value) ?? formatMoney(value, currency);
  }

  // en-IE writes thousands as "k" and "m". The other figures in the reports use "K" and "M".
  const symbol = currencyFormat(currency)?.formatToParts(0).find((part) => part.type === 'currency')?.value ?? `${currency} `;
  const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, notation: 'compact' }).format(Math.abs(value));
  return `${value < 0 ? '-' : ''}${symbol}${amount}`;
}

/** Text that comes from elsewhere may already end with a full stop. */
export function endSentence(text: string): string {
  return /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
}

export function humanizeStatus(value: string): string {
  return value.toLowerCase().replace(/_/g, ' ');
}
