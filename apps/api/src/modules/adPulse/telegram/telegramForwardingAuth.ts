import crypto from 'node:crypto';
import { ForbiddenError } from '../../../middleware/errorHandler';
import { reserveReplayNonce } from '../../../lib/replayNonceStore';

export const TELEGRAM_FORWARDING_SIGNATURE_HEADER = 'x-adpulse-signature';
export const TELEGRAM_FORWARDING_TIMESTAMP_HEADER = 'x-adpulse-timestamp';
export const TELEGRAM_FORWARDING_NONCE_HEADER = 'x-adpulse-nonce';
export const TELEGRAM_FORWARDING_MAX_AGE_MS = 5 * 60 * 1000;

type TelegramForwardingRequest = {
  rawBody?: string;
  get(name: string): string | undefined;
};

type ReplayNonceStore = Map<string, number>;
type AuthorizationOptions = {
  now?: number;
  nonceStore?: ReplayNonceStore;
};

const usedTelegramForwardingNonces: ReplayNonceStore = new Map();

type ValidatedTelegramForwardingRequest = {
  nonce: string;
  expiresAt: number;
  now: number;
};

function secureEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function readHeader(request: TelegramForwardingRequest, name: string) {
  return request.get(name)?.trim() || '';
}

function pruneExpiredNonces(nonceStore: ReplayNonceStore, now: number) {
  nonceStore.forEach((expiresAt, nonce) => {
    if (expiresAt <= now) {
      nonceStore.delete(nonce);
    }
  });
}

function normalizeSignature(signature: string) {
  return signature.replace(/^sha256=/i, '').toLowerCase();
}

export function createTelegramForwardingSignature(secret: string, timestamp: string, nonce: string, rawBody: string) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${rawBody}`)
    .digest('hex');
}

function rememberNonce(nonceStore: ReplayNonceStore, nonce: string, expiresAt: number, now: number) {
  pruneExpiredNonces(nonceStore, now);

  if (nonceStore.has(nonce)) {
    throw new ForbiddenError('Replay detected for Telegram forwarding request');
  }

  nonceStore.set(nonce, expiresAt);
}

function validateTelegramForwardingRequest(
  request: TelegramForwardingRequest,
  secret: string,
  nowOverride?: number,
): ValidatedTelegramForwardingRequest {
  if (!secret.trim()) {
    throw new ForbiddenError('Telegram forwarding secret is not configured');
  }

  if (typeof request.rawBody !== 'string') {
    throw new ForbiddenError('Telegram forwarding raw body is unavailable');
  }

  const timestamp = readHeader(request, TELEGRAM_FORWARDING_TIMESTAMP_HEADER);
  if (!timestamp) {
    throw new ForbiddenError('Missing Telegram forwarding timestamp');
  }

  const parsedTimestamp = Number(timestamp);
  if (!Number.isSafeInteger(parsedTimestamp)) {
    throw new ForbiddenError('Invalid Telegram forwarding timestamp');
  }

  const now = nowOverride ?? Date.now();
  if (Math.abs(now - parsedTimestamp) > TELEGRAM_FORWARDING_MAX_AGE_MS) {
    throw new ForbiddenError('Stale Telegram forwarding timestamp');
  }

  const nonce = readHeader(request, TELEGRAM_FORWARDING_NONCE_HEADER);
  if (!nonce) {
    throw new ForbiddenError('Missing Telegram forwarding nonce');
  }

  const providedSignature = normalizeSignature(readHeader(request, TELEGRAM_FORWARDING_SIGNATURE_HEADER));
  if (!providedSignature) {
    throw new ForbiddenError('Missing Telegram forwarding signature');
  }

  const expectedSignature = createTelegramForwardingSignature(secret, timestamp, nonce, request.rawBody);
  if (!secureEquals(providedSignature, expectedSignature)) {
    throw new ForbiddenError('Invalid Telegram forwarding signature');
  }

  return {
    nonce,
    expiresAt: parsedTimestamp + TELEGRAM_FORWARDING_MAX_AGE_MS,
    now,
  };
}

export function assertTelegramForwardingAuthorized(
  request: TelegramForwardingRequest,
  secret: string,
  options: AuthorizationOptions = {},
) {
  const validation = validateTelegramForwardingRequest(request, secret, options.now);
  rememberNonce(options.nonceStore ?? usedTelegramForwardingNonces, validation.nonce, validation.expiresAt, validation.now);
}

export async function assertTelegramForwardingAuthorizedAsync(
  request: TelegramForwardingRequest,
  secret: string,
  options: AuthorizationOptions = {},
) {
  const validation = validateTelegramForwardingRequest(request, secret, options.now);

  if (options.nonceStore) {
    rememberNonce(options.nonceStore, validation.nonce, validation.expiresAt, validation.now);
    return;
  }

  const reserved = await reserveReplayNonce('telegram-forwarding', validation.nonce, validation.expiresAt, validation.now);
  if (!reserved) {
    throw new ForbiddenError('Replay detected for Telegram forwarding request');
  }
}
