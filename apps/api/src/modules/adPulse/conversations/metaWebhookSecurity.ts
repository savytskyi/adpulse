import crypto from 'node:crypto';
import type { Request } from 'express';
import { ForbiddenError } from '../../../middleware/errorHandler';

export const META_SIGNATURE_HEADER = 'x-hub-signature-256';

export function secureStringEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function hashWebhookToken(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function assertMetaStyleWebhookSignature(req: Request & { rawBody?: string }, appSecret: string, providerLabel: string) {
  if (!appSecret) {
    throw new ForbiddenError(`${providerLabel} webhook app secret is not configured`);
  }

  const rawBody = typeof req.rawBody === 'string' ? req.rawBody : null;
  if (!rawBody) {
    throw new ForbiddenError(`${providerLabel} webhook raw body is unavailable`);
  }

  const providedSignature = req.get(META_SIGNATURE_HEADER)?.trim().toLowerCase() || '';
  if (!providedSignature.startsWith('sha256=')) {
    throw new ForbiddenError(`${providerLabel} webhook signature is required`);
  }

  const expectedSignature = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  if (!secureStringEquals(providedSignature, expectedSignature)) {
    throw new ForbiddenError(`Invalid ${providerLabel} webhook signature`);
  }
}
