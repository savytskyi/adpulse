import crypto from 'node:crypto';
import type { Prisma } from '../../../generated/prisma/client';
import { BadRequestError } from '../../../middleware/errorHandler';
import { normalizeOptionalText } from './paymentUtils';
import { currencyDecimalPlaces, decodePaymentUnits } from '../money/paymentMoney';

export const PADDLE_PROVIDER = 'paddle';
export const PADDLE_PROVIDER_DB = 'PADDLE';
export const PADDLE_RECENT_SYNC_DAYS = 30;
export const PADDLE_WEBHOOK_SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;

export type PaddleEnvironment = 'production' | 'sandbox';

export type PaddleConnectInput = {
  apiKey: string;
  webhookSecret: string;
  environment: PaddleEnvironment;
};

export type PaddleCredentials = {
  apiKey: string;
  environment: PaddleEnvironment;
};

export type PaddleListResponse<T> = {
  data?: T[];
  meta?: {
    pagination?: {
      has_more?: boolean;
      next?: string | null;
    };
  };
};

export type PaddleTransaction = {
  id?: string | null;
  status?: string | null;
  customer_id?: string | null;
  customer?: {
    id?: string | null;
    email?: string | null;
    name?: string | null;
  } | null;
  subscription_id?: string | null;
  invoice_id?: string | null;
  currency_code?: string | null;
  billed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  details?: {
    totals?: {
      total?: string | number | null;
    } | null;
    line_items?: PaddleLineItem[] | null;
  } | null;
  totals?: {
    total?: string | number | null;
  } | null;
  items?: PaddleLineItem[] | null;
};

export type PaddleAdjustment = {
  id?: string | null;
  action?: string | null;
  status?: string | null;
  transaction_id?: string | null;
  reason?: string | null;
  currency_code?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  totals?: {
    total?: string | number | null;
  } | null;
};

type PaddleLineItem = {
  price_id?: string | null;
  price?: {
    id?: string | null;
    name?: string | null;
  } | null;
  product_id?: string | null;
  product?: {
    id?: string | null;
    name?: string | null;
  } | null;
};

function secureEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function parsePaddleSignatureHeader(signature: string) {
  const entries = signature
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const separatorIndex = part.indexOf('=');
      return separatorIndex > 0
        ? [part.slice(0, separatorIndex).trim(), part.slice(separatorIndex + 1).trim()]
        : null;
    })
    .filter((entry): entry is [string, string] => Boolean(entry));

  return {
    timestamp: entries.find(([key]) => key === 'ts')?.[1] || null,
    signatures: entries.filter(([key]) => key === 'h1').map(([, value]) => value),
  };
}

function parsePaddleDate(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function readFirstLineItem(transaction: PaddleTransaction) {
  return transaction.details?.line_items?.[0] || transaction.items?.[0] || null;
}

export function normalizePaddleCredentials(input: PaddleConnectInput) {
  const apiKey = normalizeOptionalText(input.apiKey, 512);
  if (!apiKey) {
    throw new BadRequestError('Paddle API key is required');
  }

  const webhookSecret = normalizeOptionalText(input.webhookSecret, 512);
  if (!webhookSecret) {
    throw new BadRequestError('Paddle webhook secret is required');
  }

  const environment = input.environment === 'sandbox' ? 'sandbox' : 'production';
  return { apiKey, webhookSecret, environment } satisfies PaddleConnectInput;
}

export function getPaddleApiBaseUrl(environment: PaddleEnvironment) {
  return environment === 'sandbox' ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com';
}

export function verifyPaddleWebhookSignature(input: {
  rawBody: string;
  signature: string;
  webhookSecret: string;
  nowMs?: number;
  toleranceMs?: number;
}) {
  const parsed = parsePaddleSignatureHeader(input.signature);
  if (!parsed.timestamp || parsed.signatures.length === 0) {
    throw new BadRequestError('Invalid Paddle webhook signature');
  }

  const timestampSeconds = Number(parsed.timestamp);
  if (!Number.isFinite(timestampSeconds)) {
    throw new BadRequestError('Invalid Paddle webhook signature timestamp');
  }

  const timestampMs = timestampSeconds * 1000;
  const nowMs = input.nowMs ?? Date.now();
  const toleranceMs = input.toleranceMs ?? PADDLE_WEBHOOK_SIGNATURE_TOLERANCE_MS;
  if (Math.abs(nowMs - timestampMs) > toleranceMs) {
    throw new BadRequestError('Paddle webhook signature timestamp is outside the allowed tolerance');
  }

  const expectedSignature = crypto
    .createHmac('sha256', input.webhookSecret)
    .update(`${parsed.timestamp}:${input.rawBody}`)
    .digest('hex');

  if (!parsed.signatures.some((signature) => secureEquals(signature, expectedSignature))) {
    throw new BadRequestError('Invalid Paddle webhook signature');
  }
}

export function parsePaddleMoneyAmount(value: string | number | null | undefined, currencyCode: string | null | undefined) {
  const currency = currencyCode?.trim().toUpperCase();
  return currency && /^[A-Z]{3}$/.test(currency)
    ? decodePaymentUnits(value, currencyDecimalPlaces(currency))
    : null;
}

export function resolvePaddleTransactionAmount(transaction: PaddleTransaction) {
  return parsePaddleMoneyAmount(
    transaction.details?.totals?.total ?? transaction.totals?.total,
    transaction.currency_code,
  );
}

export function resolvePaddleAdjustmentAmount(adjustment: PaddleAdjustment) {
  return parsePaddleMoneyAmount(adjustment.totals?.total, adjustment.currency_code);
}

export function resolvePaddleTransactionOccurredAt(transaction: PaddleTransaction) {
  return parsePaddleDate(transaction.billed_at)
    || parsePaddleDate(transaction.created_at)
    || parsePaddleDate(transaction.updated_at)
    || new Date();
}

export function resolvePaddleAdjustmentOccurredAt(adjustment: PaddleAdjustment) {
  return parsePaddleDate(adjustment.created_at)
    || parsePaddleDate(adjustment.updated_at)
    || new Date();
}

export function isPaidPaddleTransaction(transaction: PaddleTransaction) {
  const status = normalizeOptionalText(transaction.status, 80)?.toLowerCase();
  return status === 'completed' || status === 'paid';
}

const PADDLE_CASH_ACTIONS = ['refund', 'chargeback', 'chargeback_warning', 'chargeback_reverse', 'chargeback_warning_reverse'] as const;
export type PaddleCashAction = typeof PADDLE_CASH_ACTIONS[number];

/**
 * The adjustments that move money between the customer and the seller. A credit lowers what a customer owes and returns no
 * cash, so it is none of them. Paddle's documentation writes both "reverse" and "reversal".
 */
export function readPaddleCashAction(action: unknown): PaddleCashAction | null {
  const name = typeof action === 'string' ? action.trim().toLowerCase().replace(/_reversal$/, '_reverse') : null;
  return PADDLE_CASH_ACTIONS.find((known) => known === name) ?? null;
}

export type PaddleDisputeRow = { id: string; amount: Prisma.Decimal; currency: string; occurredAt: Date; state: string; metadata: unknown };

/**
 * The state of every chargeback row of one transaction. Paddle links a reversal to its chargeback only through the
 * transaction, so it takes the earliest one of the same amount. A chargeback replaces the warning about it, because the
 * same money cannot go back twice. The result depends only on the rows, never on the order in which they arrived.
 */
export function settlePaddleDisputes(rows: PaddleDisputeRow[]) {
  const disputes = rows.flatMap((row) => {
    const { action, status } = (row.metadata ?? {}) as { action?: unknown; status?: unknown };
    const kind = readPaddleCashAction(action);
    if (!kind || kind === 'refund') return [];
    const isReversed = typeof status === 'string' && status.toLowerCase() === 'reversed';
    return [{ ...row, kind, isReversed, settled: paddleRefundState(typeof status === 'string' ? status : null) }];
  }).sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || (a.id < b.id ? -1 : 1));
  const states = new Map(disputes.map(({ id, kind, settled }) => [id, kind.endsWith('_reverse') ? 'CANCELED' : settled]));
  const claimed = new Set<string>();
  const claim = (row: typeof disputes[number], kind: PaddleCashAction) => {
    const candidates = disputes.filter((other) => other.kind === kind && !claimed.has(other.id) && (other.isReversed || other.settled === 'SETTLED')
      && other.currency === row.currency && other.amount.equals(row.amount) && other.occurredAt <= row.occurredAt);
    // One that Paddle has marked as reversed is the one that the reversal is about.
    const match = candidates.find(({ isReversed }) => isReversed) ?? candidates[0];
    if (!match) return;
    claimed.add(match.id);
    states.set(match.id, 'CANCELED');
  };
  for (const row of disputes) {
    if (row.settled !== 'SETTLED') continue;
    if (row.kind === 'chargeback_reverse') claim(row, 'chargeback');
    if (row.kind === 'chargeback_warning_reverse') claim(row, 'chargeback_warning');
  }
  for (const row of disputes) if (row.kind === 'chargeback' && (row.settled === 'SETTLED' || row.isReversed)) claim(row, 'chargeback_warning');
  return states;
}

export function resolvePaddleCustomerId(transaction: PaddleTransaction) {
  return normalizeOptionalText(transaction.customer_id || transaction.customer?.id || null, 191);
}

export function resolvePaddleCustomerEmail(transaction: PaddleTransaction) {
  return normalizeOptionalText(transaction.customer?.email || null, 320);
}

export function resolvePaddleCustomerName(transaction: PaddleTransaction) {
  return normalizeOptionalText(transaction.customer?.name || null, 255);
}

export function resolvePaddlePaymentKind(transaction: PaddleTransaction) {
  return normalizeOptionalText(transaction.subscription_id || null, 191) ? 'subscription' : 'one_time';
}

export function resolvePaddleLineItemContext(transaction: PaddleTransaction) {
  const lineItem = readFirstLineItem(transaction);
  return {
    productId: normalizeOptionalText(lineItem?.product_id || lineItem?.product?.id || null, 191),
    productName: normalizeOptionalText(lineItem?.product?.name || null, 255),
    priceId: normalizeOptionalText(lineItem?.price_id || lineItem?.price?.id || null, 191),
    priceName: normalizeOptionalText(lineItem?.price?.name || null, 255),
  };
}


export function paddleRefundState(status: string | null | undefined) {
  switch (status?.toLowerCase()) {
    case 'approved': return 'SETTLED';
    case 'pending_approval': return 'PENDING';
    case 'rejected': return 'FAILED';
    // Set on a chargeback or credit that a later adjustment has reversed.
    case 'reversed':
    case 'canceled':
    case 'cancelled': return 'CANCELED';
    default: return 'UNKNOWN';
  }
}
