import { createHash, randomBytes } from 'node:crypto';
import { secureStringEqual } from '../../../utils/secureCompare';
import { Prisma } from '../../../generated/prisma/client';
import { normalizeCurrency } from '../money/reportCurrency';
import { BadRequestError } from '../../../middleware/errorHandler';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';

export const ADPULSE_WEBHOOK_TOKEN_HEADER = 'x-adpulse-webhook-token';
export const ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM = 'webhookToken';

export function requirePaymentCurrency(value: string | null | undefined, message = 'Payment currency is required') {
  const currency = normalizeCurrency(value);
  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    throw new BadRequestError(message);
  }

  return currency;
}

export function toNullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

export function normalizeOptionalText(value: string | null | undefined, maxLength = 255) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

export function resolvePaymentWebhookBaseUrl() {
  const configuredBaseUrl = process.env.BACKEND_URL?.trim();

  if (!configuredBaseUrl) {
    return null;
  }

  return configuredBaseUrl.replace(/\/$/, '');
}

export function requirePaymentWebhookBaseUrl() {
  const baseUrl = resolvePaymentWebhookBaseUrl();
  if (!baseUrl) {
    throw new BadRequestError('BACKEND_URL must be configured before connecting payment integrations');
  }

  return baseUrl;
}

export function buildPaymentWebhookUrl(pathname: string, query?: Record<string, string | null | undefined>) {
  const baseUrl = requirePaymentWebhookBaseUrl();
  const url = new URL(`${baseUrl}${pathname}`);

  Object.entries(query || {}).forEach(([key, value]) => {
    if (!value) {
      return;
    }

    url.searchParams.set(key, value);
  });

  return url.toString();
}

export function createPaymentWebhookToken() {
  return randomBytes(24).toString('hex');
}

const endpointDigestPrefix = 'sha256:';

export function storeMobileWebhookEndpoint(token?: string | null) {
  if (token?.startsWith(endpointDigestPrefix)) return token;
  const digest = createHash('sha256').update(token || createPaymentWebhookToken()).digest('hex');
  return `${endpointDigestPrefix}${digest}`;
}

export function matchesMobileWebhookEndpoint(stored?: string | null, supplied?: string | null) {
  if (!stored || !supplied || supplied.startsWith(endpointDigestPrefix)) return false;
  const candidate = stored.startsWith(endpointDigestPrefix) ? storeMobileWebhookEndpoint(supplied) : supplied;
  return secureStringEqual(stored, candidate);
}

export function encryptJson(value: unknown) {
  return tokenEncryptionService.encrypt(JSON.stringify(value));
}

export function decryptJson<T>(value: string | null | undefined): T | null {
  const decrypted = tokenEncryptionService.decrypt(value);
  if (!decrypted) {
    return null;
  }

  return JSON.parse(decrypted) as T;
}

export function readMetadataRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function readMetadataText(value: unknown, key: string) {
  const record = readMetadataRecord(value);
  const rawValue = record?.[key];
  return typeof rawValue === 'string' && rawValue.trim() ? rawValue.trim() : null;
}
