import { Prisma } from '../../../generated/prisma/client';

export const MoneyDecimal = Prisma.Decimal.clone({ precision: 40 });

// Keep provider amounts in major units after decoding. Round only at a named
// storage or reporting boundary.
export function readMoney(value: unknown): Prisma.Decimal | null {
  if (Prisma.Decimal.isDecimal(value)) return value.isFinite() ? new MoneyDecimal(value) : null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'string' && !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const amount = new MoneyDecimal(typeof value === 'string' ? value.trim() : value);
  return amount.isFinite() ? amount : null;
}

export function decodePaymentUnits(value: unknown, exponent: number): Prisma.Decimal | null {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  const units = readMoney(value);
  return units?.isInteger() ? units.div(new MoneyDecimal(10).pow(exponent)) : null;
}

const stripeZeroDecimalCurrencies = new Set(
  'BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF'.split(' '),
);

export function stripeAmount(value: unknown, currency: string) {
  // ISK and UGX retain Stripe's two-decimal wire format. HUF and TWD
  // zero-decimal payout rules do not apply to charges and refunds.
  return decodePaymentUnits(value, stripeZeroDecimalCurrencies.has(currency.toUpperCase()) ? 0 : 2);
}

export function currencyDecimalPlaces(currency: string) {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function paymentPayerKey(payment: {
  personId?: string | null;
  provider: string;
  paymentIntegrationId?: string | null;
  externalCustomerId?: string | null;
  person?: { workspaceId: string; normalizedEmail: string | null; normalizedPhone: string | null; identities: Array<{ id: string }> } | null;
  workspaceId?: string;
}) {
  // Some legacy payment-only profiles were synthesized from a transaction ID.
  const person = payment.person;
  if (payment.personId && (person === undefined || (person?.workspaceId === payment.workspaceId
    && (person?.normalizedEmail || person?.normalizedPhone || person?.identities.length)))) {
    return JSON.stringify(['person', payment.personId]);
  }
  const customerId = payment.externalCustomerId?.trim();
  return customerId ? JSON.stringify([payment.provider, payment.paymentIntegrationId, customerId]) : null;
}

export const paymentPayerPersonSelect = {
  workspaceId: true,
  normalizedEmail: true,
  normalizedPhone: true,
  identities: {
    where: { OR: [
      { providerUserId: { not: null } },
      { normalizedEmail: { not: null } },
      { normalizedPhone: { not: null } },
    ] },
    select: { id: true },
    take: 1,
  },
} satisfies Prisma.PersonSelect;

export function convertPaymentAmount(amount: unknown, rate: number) {
  const value = readMoney(amount);
  if (!value) throw new Error('Invalid ledger amount');
  return value.times(rate);
}

export function stripeRefundState(status: string | null | undefined) {
  switch (status) {
    case 'succeeded': return 'SETTLED';
    case 'pending':
    case 'requires_action': return 'PENDING';
    case 'failed': return 'FAILED';
    case 'canceled': return 'CANCELED';
    default: return 'UNKNOWN';
  }
}

/** Reads a stored amount for arithmetic in reports. Anything that is not a finite number counts as 0. */
export function moneyToNumber(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  if (value && typeof value === 'object') {
    const decimalValue = value as { toNumber?: () => number; toString?: () => string };
    if (typeof decimalValue.toNumber === 'function') {
      const parsed = decimalValue.toNumber();
      return Number.isFinite(parsed) ? parsed : 0;
    }

    if (typeof decimalValue.toString === 'function') {
      const parsed = Number(decimalValue.toString());
      return Number.isFinite(parsed) ? parsed : 0;
    }
  }

  return 0;
}
