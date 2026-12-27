import { Prisma } from '../../../generated/prisma/client';
import { BadRequestError } from '../../../middleware/errorHandler';
import { assertSafeRedirectDestinationUrl } from '../smartLinks/smartLinkPagesUtils';

export function getTelegramPublicBaseUrl() {
  return (process.env.BACKEND_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
}

export function buildTelegramCustomerBotForwardingUrl(workspaceKey: string) {
  return `${getTelegramPublicBaseUrl()}/api/integrations/telegram/customer-bot/webhook/${workspaceKey}`;
}

export function buildTelegramChannelTrackerWebhookUrl() {
  return `${getTelegramPublicBaseUrl()}/api/integrations/telegram/channel-tracker/webhook`;
}

export function buildTelegramRedirectUrl(linkId: string) {
  return `${getTelegramPublicBaseUrl()}/r/tg/${linkId}`;
}

export function extractTelegramInviteHash(url: string | null | undefined) {
  if (!url) {
    return null;
  }

  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1] || '';
    return lastSegment.replace(/^\+/, '') || null;
  } catch {
    const normalized = url.split('?')[0]?.split('#')[0] || '';
    const lastSegment = normalized.split('/').filter(Boolean).pop() || '';
    return lastSegment.replace(/^\+/, '') || null;
  }
}

export function zonedDateString(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  return formatter.format(date);
}

export function toUtcDay(dateString: string) {
  return new Date(`${dateString}T00:00:00.000Z`);
}

export function buildDimensionKey(dimensions: Record<string, unknown> | null | undefined) {
  if (!dimensions || Object.keys(dimensions).length === 0) {
    return 'all';
  }

  return JSON.stringify(
    Object.keys(dimensions)
      .sort()
      .reduce<Record<string, unknown>>((accumulator, key) => {
        accumulator[key] = dimensions[key] ?? null;
        return accumulator;
      }, {}),
  );
}

export function toNullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value == null ? Prisma.JsonNull : value as Prisma.InputJsonValue;
}

export function sanitizeOptionalText(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function normalizeExternalRedirectUrl(value: unknown) {
  const normalized = sanitizeOptionalText(value);
  if (!normalized) {
    throw new BadRequestError('External destination URL is required');
  }

  if (normalized.length > 2000) {
    throw new BadRequestError('External destination URL must be 2000 characters or less');
  }

  try {
    return assertSafeRedirectDestinationUrl(normalized).toString();
  } catch (error) {
    throw new BadRequestError(error instanceof Error ? error.message : 'External destination URL is invalid');
  }
}
