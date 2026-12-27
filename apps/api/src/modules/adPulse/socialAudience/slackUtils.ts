import crypto from 'node:crypto';
import { BadRequestError, UnauthorizedError } from '../../../middleware/errorHandler';
import { assertSafeRedirectDestinationUrl } from '../smartLinks/smartLinkPagesUtils';

export const SLACK_AUTH_PROVIDER = 'slack';
export const SLACK_PROVIDER = 'slack';

const SLACK_SIGNATURE_VERSION = 'v0';
const SLACK_MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;

export type SlackTrackedLinkFields = {
  connectionId: string;
  destinationUrl: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  slackUserId?: string | null;
  email?: string | null;
  anonymousId?: string | null;
  sessionId?: string | null;
};

export function getSlackClientId() {
  return process.env.AD_PULSE_SLACK_CLIENT_ID?.trim() || '';
}

export function getSlackClientSecret() {
  return process.env.AD_PULSE_SLACK_CLIENT_SECRET?.trim() || '';
}

export function getSlackSigningSecret() {
  return process.env.AD_PULSE_SLACK_SIGNING_SECRET?.trim() || '';
}

export function getSlackLinkSigningSecret() {
  return process.env.AD_PULSE_SLACK_LINK_SIGNING_SECRET?.trim()
    || process.env.AD_PULSE_INTERNAL_INGESTION_SECRET?.trim()
    || getSlackSigningSecret();
}

export function isSlackConfigured() {
  return Boolean(getSlackClientId() && getSlackClientSecret() && getSlackSigningSecret());
}

export function getSlackPublicBaseUrl() {
  return (process.env.BACKEND_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

export function getSlackFrontendIntegrationsUrl() {
  return `${process.env.FRONTEND_URL || 'http://localhost:5173'}/app/integrations`;
}

export function getSlackRedirectUri() {
  return process.env.AD_PULSE_SLACK_REDIRECT_URI
    || `${getSlackPublicBaseUrl()}/api/ad-pulse/integrations/slack/callback`;
}

export function buildSlackEventsUrl() {
  return `${getSlackPublicBaseUrl()}/api/ad-pulse/integrations/slack/events`;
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

export function createSlackRequestSignature(signingSecret: string, timestamp: string, rawBody: string) {
  return `${SLACK_SIGNATURE_VERSION}=${hmacSha256(signingSecret, `${SLACK_SIGNATURE_VERSION}:${timestamp}:${rawBody}`)}`;
}

export function verifySlackRequestSignature(input: {
  signingSecret: string;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  rawBody: string | null | undefined;
  now?: number;
}) {
  if (!input.signingSecret) {
    throw new BadRequestError('Slack signing secret is not configured');
  }

  if (!input.timestamp || !input.signature || typeof input.rawBody !== 'string') {
    throw new UnauthorizedError('Slack request signature is required');
  }

  const parsedTimestamp = Number(input.timestamp);
  const timestampMs = parsedTimestamp * 1000;
  if (!Number.isSafeInteger(parsedTimestamp) || Math.abs((input.now ?? Date.now()) - timestampMs) > SLACK_MAX_SIGNATURE_AGE_MS) {
    throw new UnauthorizedError('Slack request timestamp is invalid');
  }

  const expectedSignature = createSlackRequestSignature(input.signingSecret, input.timestamp, input.rawBody);
  if (!secureEquals(input.signature, expectedSignature)) {
    throw new UnauthorizedError('Invalid Slack request signature');
  }
}

function buildTrackedLinkSigningPayload(fields: SlackTrackedLinkFields) {
  return [
    fields.connectionId,
    fields.destinationUrl,
    fields.source || '',
    fields.medium || '',
    fields.campaign || '',
    fields.content || '',
    fields.term || '',
    fields.slackUserId || '',
    fields.email || '',
    fields.anonymousId || '',
    fields.sessionId || '',
  ].join('\n');
}

export function signSlackTrackedLink(fields: SlackTrackedLinkFields, secret = getSlackLinkSigningSecret()) {
  if (!secret) {
    throw new BadRequestError('Slack tracked link signing secret is not configured');
  }

  return hmacSha256(secret, buildTrackedLinkSigningPayload(fields));
}

export function verifySlackTrackedLink(fields: SlackTrackedLinkFields, signature: string | null | undefined, secret = getSlackLinkSigningSecret()) {
  if (!signature) {
    throw new UnauthorizedError('Slack tracked link signature is required');
  }

  const expectedSignature = signSlackTrackedLink(fields, secret);
  if (!secureEquals(signature, expectedSignature)) {
    throw new UnauthorizedError('Invalid Slack tracked link signature');
  }
}

export function buildSlackTrackedRedirectUrl(fields: SlackTrackedLinkFields) {
  const params = new URLSearchParams({
    url: fields.destinationUrl,
    sig: signSlackTrackedLink(fields),
  });

  const optionalParams: Array<[string, string | null | undefined]> = [
    ['source', fields.source],
    ['medium', fields.medium],
    ['campaign', fields.campaign],
    ['content', fields.content],
    ['term', fields.term],
    ['slackUserId', fields.slackUserId],
    ['email', fields.email],
    ['anonymousId', fields.anonymousId],
    ['sessionId', fields.sessionId],
  ];

  optionalParams.forEach(([key, value]) => {
    if (typeof value === 'string' && value) {
      params.set(key, value);
    }
  });

  return `${getSlackPublicBaseUrl()}/r/slack/${fields.connectionId}?${params.toString()}`;
}
