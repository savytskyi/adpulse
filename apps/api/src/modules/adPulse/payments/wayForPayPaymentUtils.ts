import { createHmac } from 'crypto';
import { BadRequestError } from '../../../middleware/errorHandler';

export const WAYFORPAY_PROVIDER = 'wayforpay';
export const WAYFORPAY_API_URL = 'https://api.wayforpay.com/api';
export const WAYFORPAY_HISTORY_SYNC_DAYS = 365;
export const WAYFORPAY_RECENT_SYNC_DAYS = 7;
export const WAYFORPAY_SYNC_WINDOW_DAYS = 31;

export type WayForPayCredentials = {
  merchantAccount: string;
  secretKey: string;
};

export type WayForPayConnectInput = {
  merchantAccount: string;
  secretKey: string;
};

export type WayForPayTransaction = {
  transactionType?: string;
  orderReference?: string;
  createdDate?: string | number;
  amount?: string | number;
  currency?: string;
  transactionStatus?: string;
  processingDate?: string | number;
  reasonCode?: string | number;
  reason?: string;
  email?: string;
  phone?: string;
  paymentSystem?: string;
  cardPan?: string;
  cardType?: string;
  issuerBankCountry?: string;
  issuerBankName?: string;
  fee?: string | number;
  settlementDate?: string | number;
};

export type WayForPayTransactionListResponse = {
  reason?: string;
  reasonCode?: string | number;
  transactionList?: WayForPayTransaction[];
};

export type WayForPayCheckStatusResponse = {
  merchantAccount?: string;
  orderReference?: string;
  amount?: string | number;
  currency?: string;
  authCode?: string;
  createdDate?: string | number;
  processingDate?: string | number;
  cardPan?: string;
  cardType?: string;
  issuerBankCountry?: string;
  issuerBankName?: string;
  transactionStatus?: string;
  reason?: string;
  reasonCode?: string | number;
  settlementDate?: string | number;
  settlementAmount?: string | number;
  fee?: string | number;
  refundAmount?: string | number;
};

export class WayForPayApiError extends Error {
  constructor(
    message: string,
    readonly reasonCode?: string | number | null,
  ) {
    super(message);
    this.name = 'WayForPayApiError';
  }
}

function normalizeRequiredText(value: string, fieldName: string, maxLength = 191) {
  const normalized = value.trim();
  if (!normalized) {
    throw new BadRequestError(`${fieldName} is required`);
  }

  return normalized.slice(0, maxLength);
}

export function normalizeWayForPayCredentials(input: WayForPayConnectInput): WayForPayCredentials {
  return {
    merchantAccount: normalizeRequiredText(input.merchantAccount, 'WayForPay merchant account'),
    secretKey: normalizeRequiredText(input.secretKey, 'WayForPay secret key', 255),
  };
}

export function buildWayForPaySignature(secretKey: string, parts: Array<string | number | null | undefined>) {
  const payload = parts.map((part) => String(part ?? '')).join(';');
  return createHmac('md5', secretKey).update(payload, 'utf8').digest('hex');
}

export function normalizeWayForPayEmail(value: string | null | undefined) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  return normalized || null;
}

export function normalizeWayForPayPhone(value: string | null | undefined) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.replace(/[^\d+]/g, '').trim();
  return normalized || null;
}

export function normalizeWayForPayAmount(value: string | number | null | undefined) {
  const numericValue = typeof value === 'string' ? Number(value) : value;
  return typeof numericValue === 'number' && Number.isFinite(numericValue) ? numericValue : null;
}

export function normalizeWayForPayTimestamp(value: string | number | null | undefined) {
  const numericValue = typeof value === 'string' ? Number(value) : value;
  if (typeof numericValue !== 'number' || !Number.isFinite(numericValue) || numericValue <= 0) {
    return null;
  }

  return new Date(numericValue * 1000);
}

function normalizeWayForPayStatusValue(value: string | null | undefined) {
  return (value || '').trim().toLowerCase().replace(/\s+/g, '');
}

export type NormalizedWayForPayPaymentStatus = 'PAID' | 'PARTIALLY_REFUNDED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED' | 'FAILED' | 'UNKNOWN';

export function normalizeWayForPayPaymentStatus(status: string | null | undefined): NormalizedWayForPayPaymentStatus {
  const normalized = normalizeWayForPayStatusValue(status);

  if (normalized === 'approved') {
    return 'PAID';
  }

  if (normalized === 'refundinprocessing') return 'REFUND_PENDING';

  if (normalized === 'partiallyrefunded') return 'PARTIALLY_REFUNDED';

  if (normalized === 'refunded') {
    return 'REFUNDED';
  }

  if (normalized === 'refunded/voided' || normalized === 'voided') {
    return 'VOIDED';
  }

  if (normalized === 'declined' || normalized === 'expired') {
    return 'FAILED';
  }

  return 'UNKNOWN';
}

export function hasWayForPayGrossPaymentStatus(status: string | null | undefined) {
  const normalized = normalizeWayForPayPaymentStatus(status);
  return normalized === 'PAID' || normalized === 'REFUNDED' || normalized === 'PARTIALLY_REFUNDED' || normalized === 'REFUND_PENDING';
}

export function hasWayForPayRefundState(status: string | null | undefined) {
  const normalized = normalizeWayForPayPaymentStatus(status);
  return normalized === 'REFUNDED' || normalized === 'PARTIALLY_REFUNDED';
}

export function resolveWayForPayOccurredAt(input: {
  createdDate?: string | number;
  processingDate?: string | number;
}) {
  return normalizeWayForPayTimestamp(input.processingDate)
    || normalizeWayForPayTimestamp(input.createdDate)
    || new Date();
}

export function resolveWayForPayPaymentKind(transactionType: string | null | undefined) {
  const normalized = (transactionType || '').trim().toLowerCase();
  return normalized.includes('regular') || normalized.includes('recurr') ? 'subscription' : 'one_time';
}

export function buildWayForPayPaymentExternalId(merchantAccount: string, orderReference: string) {
  return `${merchantAccount}:${orderReference}`;
}

export function buildWayForPayRefundExternalId(paymentExternalId: string) {
  return `${paymentExternalId}:refund`;
}

export function buildWayForPayPayerKey(input: {
  externalCustomerId?: string | null;
  customerEmail?: string | null;
  phone?: string | null;
  externalPaymentId: string;
}) {
  const externalCustomerId = input.externalCustomerId?.trim();
  if (externalCustomerId) {
    return `external:${externalCustomerId}`;
  }

  const customerEmail = normalizeWayForPayEmail(input.customerEmail);
  if (customerEmail) {
    return `email:${customerEmail}`;
  }

  const phone = normalizeWayForPayPhone(input.phone);
  if (phone) {
    return `phone:${phone}`;
  }

  return `payment:${input.externalPaymentId}`;
}
