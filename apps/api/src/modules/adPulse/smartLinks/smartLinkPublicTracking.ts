import { createHmac, timingSafeEqual } from 'node:crypto';

const VISIT_PROOF_PARAM = 'visitProof';
const TELEGRAM_BOT_START_EVENT = 'telegram_bot_start';

type HeaderReader = (name: string) => string | undefined;

function readTrackingSecret() {
  return (
    process.env.AD_PULSE_SMART_LINK_TRACKING_SECRET
    || process.env.AD_PULSE_INTERNAL_INGESTION_SECRET
    || process.env.JWT_SECRET
    || 'development-smart-link-tracking-secret'
  );
}

function safeEquals(left: string | null | undefined, right: string | null | undefined) {
  if (!left || !right) {
    return false;
  }

  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function toAllowedOrigin(value: string | undefined) {
  if (!value?.trim()) {
    return null;
  }

  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function readAllowedPublicOrigins() {
  return new Set(
    [process.env.PUBLIC_PAGES_URL, process.env.FRONTEND_URL]
      .map(toAllowedOrigin)
      .filter((origin): origin is string => Boolean(origin)),
  );
}

function requestOriginIsAllowed(originValue: string | undefined) {
  const origin = toAllowedOrigin(originValue);
  if (!origin) {
    return false;
  }

  return readAllowedPublicOrigins().has(origin);
}

export function createSmartLinkVisitProof(visitId: string) {
  return createHmac('sha256', readTrackingSecret()).update(visitId).digest('base64url');
}

export function isValidSmartLinkVisitProof(visitId: string | null | undefined, proof: string | null | undefined) {
  if (!visitId) {
    return false;
  }

  return safeEquals(createSmartLinkVisitProof(visitId), proof);
}

export function appendSmartLinkVisitProof(url: URL, visitId: string | null | undefined) {
  if (!visitId) {
    return;
  }

  url.searchParams.set(VISIT_PROOF_PARAM, createSmartLinkVisitProof(visitId));
}

export function isTrackablePublicSmartLinkRequest(readHeader: HeaderReader) {
  if (process.env.AD_PULSE_SMART_LINK_TRACK_UNTRUSTED_PUBLIC_REQUESTS === 'true') {
    return true;
  }

  if (process.env.NODE_ENV !== 'production') {
    return true;
  }

  return requestOriginIsAllowed(readHeader('origin')) || requestOriginIsAllowed(readHeader('referer'));
}

export function assertAllowedPublicTrackingEvent(input: { ctaType: string; eventType: string; sourcePlatform: string }) {
  if (input.ctaType === 'TELEGRAM_BOT' && input.eventType === TELEGRAM_BOT_START_EVENT && input.sourcePlatform === 'telegram') {
    return;
  }

  throw new Error('Tracking token event type is not allowed');
}
