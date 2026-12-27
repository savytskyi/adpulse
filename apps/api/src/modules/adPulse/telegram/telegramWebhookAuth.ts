import crypto from 'node:crypto';
import type { Request } from 'express';
import { ForbiddenError } from '../../../middleware/errorHandler';

export const TELEGRAM_WEBHOOK_SECRET_HEADER = 'x-telegram-bot-api-secret-token';

function secureEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function getTelegramWebhookSecret() {
  return process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN?.trim()
    || process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN?.trim()
    || '';
}

export function isTelegramWebhookAuthorized(request: Pick<Request, 'get'>) {
  const configuredSecret = getTelegramWebhookSecret();

  if (!configuredSecret) {
    return process.env.NODE_ENV !== 'production'
      && process.env.AD_PULSE_TELEGRAM_ALLOW_UNAUTHENTICATED_WEBHOOKS === 'true';
  }

  const providedSecret = request.get(TELEGRAM_WEBHOOK_SECRET_HEADER)?.trim() || '';
  return secureEquals(providedSecret, configuredSecret);
}

export function assertTelegramWebhookAuthorized(request: Pick<Request, 'get'>) {
  const configuredSecret = getTelegramWebhookSecret();

  if (isTelegramWebhookAuthorized(request)) {
    return;
  }

  if (!configuredSecret) {
    throw new ForbiddenError('Telegram webhook secret is not configured');
  }

  throw new ForbiddenError('Invalid Telegram webhook secret');
}
