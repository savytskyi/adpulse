import crypto from 'node:crypto';
import { BadRequestError, UnauthorizedError } from '../../../middleware/errorHandler';
import { getDiscordClientId, getDiscordClientSecret } from '../providers/discordApp';
import { assertSafeRedirectDestinationUrl } from '../smartLinks/smartLinkPagesUtils';

export const DISCORD_AUTH_PROVIDER = 'discord';
export const DISCORD_PROVIDER = 'discord';

export const DISCORD_EVENT_SIGNATURE_HEADER = 'x-ad-pulse-discord-signature';
export const DISCORD_EVENT_TIMESTAMP_HEADER = 'x-ad-pulse-discord-timestamp';

const DISCORD_SIGNATURE_VERSION = 'v1';
const DISCORD_MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;

export type DiscordTrackedLinkFields = {
  connectionId: string;
  destinationUrl: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  discordUserId?: string | null;
  email?: string | null;
  anonymousId?: string | null;
  sessionId?: string | null;
};

export function getDiscordBotToken() {
  return process.env.AD_PULSE_DISCORD_BOT_TOKEN?.trim() || '';
}

export function getDiscordBotPermissions() {
  return process.env.AD_PULSE_DISCORD_BOT_PERMISSIONS?.trim() || '0';
}

export function getDiscordEventsSecret() {
  return process.env.AD_PULSE_DISCORD_EVENTS_SECRET?.trim()
    || process.env.AD_PULSE_INTERNAL_INGESTION_SECRET?.trim()
    || '';
}

export function getDiscordLinkSigningSecret() {
  return process.env.AD_PULSE_DISCORD_LINK_SIGNING_SECRET?.trim()
    || process.env.AD_PULSE_INTERNAL_INGESTION_SECRET?.trim()
    || getDiscordEventsSecret();
}

export function isDiscordConfigured() {
  return Boolean(getDiscordClientId() && getDiscordClientSecret() && getDiscordBotToken());
}

export function getDiscordPublicBaseUrl() {
  return (process.env.BACKEND_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

export function getDiscordFrontendIntegrationsUrl() {
  return `${process.env.FRONTEND_URL || 'http://localhost:5173'}/app/integrations`;
}

export function getDiscordRedirectUri() {
  return process.env.AD_PULSE_DISCORD_REDIRECT_URI
    || `${getDiscordPublicBaseUrl()}/api/ad-pulse/integrations/discord/callback`;
}

export function buildDiscordEventsUrl() {
  return `${getDiscordPublicBaseUrl()}/api/ad-pulse/integrations/discord/events`;
}

export function normalizeOptionalText(value: unknown, maxLength = 255) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

export function normalizeHttpUrl(value: unknown, fieldName = 'URL') {
  const normalized = normalizeOptionalText(value, 2000);
  if (!normalized) {
    throw new BadRequestError(`${fieldName} is required`);
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new BadRequestError(`${fieldName} must be a valid URL`);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new BadRequestError(`${fieldName} must use http or https`);
  }

  try {
    assertSafeRedirectDestinationUrl(parsed.toString());
  } catch (error) {
    const message = error instanceof Error ? error.message : `${fieldName} is not safe`;
    throw new BadRequestError(message
      .replace(/^Redirect destination URL/, fieldName)
      .replace(/^Destination URL/, fieldName));
  }

  return parsed.toString();
}

function secureEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function hmacSha256(secret: string, value: string) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

function normalizeEventTimestamp(timestamp: string) {
  const parsed = Number(timestamp);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }

  return parsed < 10_000_000_000 ? parsed * 1000 : parsed;
}

export function createDiscordEventSignature(secret: string, timestamp: string, rawBody: string) {
  return `${DISCORD_SIGNATURE_VERSION}=${hmacSha256(secret, `${DISCORD_SIGNATURE_VERSION}:${timestamp}:${rawBody}`)}`;
}

export function verifyDiscordEventSignature(input: {
  eventsSecret: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  rawBody: string | null | undefined;
  now?: number;
}) {
  if (!input.eventsSecret) {
    throw new BadRequestError('Discord events signing secret is not configured');
  }

  if (!input.timestamp || !input.signature || typeof input.rawBody !== 'string') {
    throw new UnauthorizedError('Discord event signature is required');
  }

  const timestampMs = normalizeEventTimestamp(input.timestamp);
  if (!timestampMs || Math.abs((input.now ?? Date.now()) - timestampMs) > DISCORD_MAX_SIGNATURE_AGE_MS) {
    throw new UnauthorizedError('Discord event timestamp is invalid');
  }

  const expectedSignature = createDiscordEventSignature(input.eventsSecret, input.timestamp, input.rawBody);
  if (!secureEquals(input.signature, expectedSignature)) {
    throw new UnauthorizedError('Invalid Discord event signature');
  }
}

function buildTrackedLinkSigningPayload(fields: DiscordTrackedLinkFields) {
  return [
    fields.connectionId,
    fields.destinationUrl,
    fields.source || '',
    fields.medium || '',
    fields.campaign || '',
    fields.content || '',
    fields.term || '',
    fields.discordUserId || '',
    fields.email || '',
    fields.anonymousId || '',
    fields.sessionId || '',
  ].join('\n');
}

export function signDiscordTrackedLink(fields: DiscordTrackedLinkFields, secret = getDiscordLinkSigningSecret()) {
  if (!secret) {
    throw new BadRequestError('Discord tracked link signing secret is not configured');
  }

  return hmacSha256(secret, buildTrackedLinkSigningPayload(fields));
}

export function verifyDiscordTrackedLink(fields: DiscordTrackedLinkFields, signature: string | null | undefined, secret = getDiscordLinkSigningSecret()) {
  if (!signature) {
    throw new UnauthorizedError('Discord tracked link signature is required');
  }

  const expectedSignature = signDiscordTrackedLink(fields, secret);
  if (!secureEquals(signature, expectedSignature)) {
    throw new UnauthorizedError('Invalid Discord tracked link signature');
  }
}

export function buildDiscordTrackedRedirectUrl(fields: DiscordTrackedLinkFields) {
  const params = new URLSearchParams({
    url: fields.destinationUrl,
    sig: signDiscordTrackedLink(fields),
  });

  const optionalParams: Array<[string, string | null | undefined]> = [
    ['source', fields.source],
    ['medium', fields.medium],
    ['campaign', fields.campaign],
    ['content', fields.content],
    ['term', fields.term],
    ['discordUserId', fields.discordUserId],
    ['email', fields.email],
    ['anonymousId', fields.anonymousId],
    ['sessionId', fields.sessionId],
  ];

  optionalParams.forEach(([key, value]) => {
    if (typeof value === 'string' && value) {
      params.set(key, value);
    }
  });

  return `${getDiscordPublicBaseUrl()}/r/discord/${fields.connectionId}?${params.toString()}`;
}
