export function formatMoney(amount: number | null, currency = 'EUR'): string {
  if (amount === null || !Number.isFinite(amount)) {
    return 'n/a';
  }

  // Older records can hold a code that Intl refuses. The amount is still worth showing.
  if (!/^[A-Za-z]{3}$/.test(currency)) {
    return `${currency} ${formatNumber(amount)}`;
  }

  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency,
    // A whole amount from 100 up needs no decimals. Anything else keeps both, so 100.5 is not "100.5".
    ...(amount >= 100 && Number.isInteger(Math.round(amount * 100) / 100) ? { minimumFractionDigits: 0 } : {}),
  }).format(amount);
}

/** The value of a person who paid in several currencies: converted, or as it was paid if a rate is missing. */
export function formatLifetimeValue(
  value: { amount: number | null; exact?: string | null; currency: string | null; byCurrency?: Array<{ currency: string; amount: number }> },
  fallbackCurrency: string,
): string {
  if (value.exact != null) {
    const formatter = new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency: value.currency || fallbackCurrency,
      ...(value.amount !== null && value.amount >= 100 && /^\d+(?:\.0+)?$/.test(value.exact) ? { minimumFractionDigits: 0 } : {}),
    });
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
    return new Intl.NumberFormat('en-IE', { currency, maximumFractionDigits: digits, minimumFractionDigits: digits, style: 'currency' }).format(value);
  }

  // en-IE writes thousands as "k" and "m". The other figures in the reports use "K" and "M".
  const symbol = new Intl.NumberFormat('en-IE', { currency, style: 'currency' }).formatToParts(0).find((part) => part.type === 'currency')?.value ?? currency;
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
