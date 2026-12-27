import { attributionParams, attributionReferrer, campaignQueryKeys } from '../../../lib/attributionPrivacy';
import { createHash, randomBytes } from 'node:crypto';
import { appendSmartLinkVisitProof } from './smartLinkPublicTracking';

export const SMART_LINK_TRACKING_TOKEN_PREFIX = 'aps_';
export const SMART_LINK_CLICK_ID_PREFIX = 'apc_';

export const TRACKING_TOKEN_DIGEST_PREFIX = 'sha256:';

export function trackingTokenDigest(token: string): string {
  return `${TRACKING_TOKEN_DIGEST_PREFIX}${createHash('sha256').update(token).digest('hex')}`;
}

export function reportingTrackingReference(value?: string | null) {
  return value && (value.startsWith(SMART_LINK_TRACKING_TOKEN_PREFIX) || value.startsWith(SMART_LINK_CLICK_ID_PREFIX))
    ? trackingTokenDigest(value) : value ?? null;
}

type AttributionSnapshot = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  term: string | null;
  content: string | null;
  referrer: string | null;
  landingPath: string | null;
  landingUrl: string | null;
  gclid: string | null;
  fbclid: string | null;
  ttclid: string | null;
  liFatId: string | null;
  msclkid: string | null;
  rawParams: Record<string, string> | null;
};

type DestinationAttributionContext = {
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  liFatId?: string | null;
  msclkid?: string | null;
  rawParams?: unknown;
  clickId?: string | null;
  variantId?: string | null;
};

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

function clean(value: string | null | undefined, maxLength = 500) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

export function sanitizeOptionalText(value: unknown, maxLength = 500) {
  return clean(typeof value === 'string' ? value : null, maxLength);
}

export const MAX_SMART_LINK_SLUG_LENGTH = 80;

export function normalizeSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SMART_LINK_SLUG_LENGTH);
}

export function getSmartLinkFrontendBaseUrl() {
  return trimTrailingSlash(
    process.env.PUBLIC_PAGES_URL?.trim()
      || process.env.FRONTEND_URL?.trim()
      || 'http://localhost:5173',
  );
}

export function getSmartLinkBackendBaseUrl() {
  return trimTrailingSlash(
    process.env.BACKEND_URL?.trim()
      || process.env.FRONTEND_URL?.trim()
      || 'http://localhost:3000',
  );
}

export function buildSmartLinkPublicUrl(slug: string) {
  return `${getSmartLinkFrontendBaseUrl()}/p/${encodeURIComponent(slug)}`;
}

export function buildSmartLinkRedirectUrl(ctaId: string, visitId?: string | null) {
  const url = new URL(`${getSmartLinkBackendBaseUrl()}/r/page-cta/${encodeURIComponent(ctaId)}`);
  if (visitId) {
    url.searchParams.set('visitId', visitId);
    appendSmartLinkVisitProof(url, visitId);
  }
  return url.toString();
}

export function buildSmartLinkTrackingWebhookUrl() {
  return `${getSmartLinkBackendBaseUrl()}/api/ad-pulse/public/tracking-tokens/consume`;
}

export function generateTrackingToken() {
  return `${SMART_LINK_TRACKING_TOKEN_PREFIX}${randomBytes(12).toString('base64url')}`;
}

export function generateSmartLinkClickId() {
  return `${SMART_LINK_CLICK_ID_PREFIX}${randomBytes(12).toString('base64url')}`;
}

export function hashIpAddress(ipAddress: string | undefined) {
  const normalized = clean(ipAddress, 200);
  if (!normalized) {
    return null;
  }

  const salt = process.env.IP_HASH_SALT?.trim();
  if (!salt) {
    return null;
  }

  return createHash('sha256').update(`${salt}:${normalized}`).digest('hex');
}

function inferSource(params: URLSearchParams, referrer: string | null) {
  const explicitSource = clean(params.get('utm_source'));
  if (explicitSource) {
    return explicitSource;
  }

  if (params.get('gclid')) {
    return 'google';
  }

  if (params.get('fbclid')) {
    return 'facebook';
  }

  if (params.get('ttclid')) {
    return 'tiktok';
  }

  const normalizedReferrer = referrer?.toLowerCase() || '';
  if (normalizedReferrer.includes('instagram')) {
    return 'instagram';
  }
  if (normalizedReferrer.includes('facebook')) {
    return 'facebook';
  }
  if (normalizedReferrer.includes('google')) {
    return 'google';
  }

  return null;
}

export function extractAttributionFromUrl(currentUrl: string, referrerInput?: string | null): AttributionSnapshot {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(currentUrl, 'https://adpulse.invalid');
  } catch {
    parsedUrl = new URL('https://adpulse.invalid/');
  }

  const referrer = attributionReferrer(referrerInput);
  const rawParams = attributionParams(parsedUrl.searchParams, campaignQueryKeys);
  const params = new URLSearchParams(rawParams || {});
  const landingPath = /^\/[ps]\/[a-z0-9-]{1,120}\/?$/i.test(parsedUrl.pathname) ? parsedUrl.pathname : null;

  return {
    source: inferSource(params, referrer),
    medium: clean(params.get('utm_medium')),
    campaign: clean(params.get('utm_campaign')),
    term: clean(params.get('utm_term')),
    content: clean(params.get('utm_content')),
    referrer,
    landingPath,
    landingUrl: landingPath,
    gclid: clean(params.get('gclid')),
    fbclid: clean(params.get('fbclid')),
    ttclid: clean(params.get('ttclid')),
    liFatId: clean(params.get('li_fat_id')),
    msclkid: clean(params.get('msclkid')),
    rawParams,
  };
}

export function appendVisitUtmParams(destinationUrl: string, visit: {
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
}) {
  const parsed = new URL(destinationUrl);
  const values: Record<string, string | null | undefined> = {
    utm_source: visit.utmSource,
    utm_medium: visit.utmMedium,
    utm_campaign: visit.utmCampaign,
    utm_term: visit.utmTerm,
    utm_content: visit.utmContent,
  };

  Object.entries(values).forEach(([key, value]) => {
    if (value && !parsed.searchParams.has(key)) {
      parsed.searchParams.set(key, value);
    }
  });

  return parsed.toString();
}

export function appendSmartLinkAttributionParams(destinationUrl: string, attribution: DestinationAttributionContext, options?: {
  preserveQueryParams?: boolean;
  appendAdpulseClickId?: boolean;
}) {
  const parsed = new URL(destinationUrl);
  const preserveQueryParams = options?.preserveQueryParams !== false;
  const appendAdpulseClickId = options?.appendAdpulseClickId !== false;

  const explicitValues: Record<string, string | null | undefined> = {
    utm_source: attribution.utmSource,
    utm_medium: attribution.utmMedium,
    utm_campaign: attribution.utmCampaign,
    utm_term: attribution.utmTerm,
    utm_content: attribution.utmContent,
    gclid: attribution.gclid,
    fbclid: attribution.fbclid,
    ttclid: attribution.ttclid,
    li_fat_id: attribution.liFatId,
    msclkid: attribution.msclkid,
  };

  if (preserveQueryParams) {
    Object.entries(attributionParams(attribution.rawParams, campaignQueryKeys) || {}).forEach(([key, value]) => {
      if (!parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, value);
      }
    });
  }

  Object.entries(explicitValues).forEach(([key, value]) => {
    if (value && !parsed.searchParams.has(key)) {
      parsed.searchParams.set(key, value);
    }
  });

  if (appendAdpulseClickId && attribution.clickId && !parsed.searchParams.has('adpulse_click_id')) {
    parsed.searchParams.set('adpulse_click_id', attribution.clickId);
  }

  if (attribution.variantId && !parsed.searchParams.has('ap_variant')) {
    parsed.searchParams.set('ap_variant', attribution.variantId);
  }

  return parsed.toString();
}

function readBooleanEnv(name: string) {
  return ['1', 'true', 'yes'].includes(String(process.env[name] || '').trim().toLowerCase());
}

function readCsvEnv(name: string) {
  return String(process.env[name] || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function isLocalOrPrivateHost(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isIpv6 = normalized.includes(':');
  if (normalized === 'localhost' || normalized.endsWith('.localhost') || normalized.endsWith('.local')) {
    return true;
  }

  if (isIpv6 && (normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80:'))) {
    return true;
  }

  if (/^127\./.test(normalized) || /^10\./.test(normalized) || /^169\.254\./.test(normalized) || /^192\.168\./.test(normalized)) {
    return true;
  }

  const match = normalized.match(/^172\.(\d{1,2})\./);
  if (match) {
    const secondOctet = Number(match[1]);
    return secondOctet >= 16 && secondOctet <= 31;
  }

  return false;
}

function hostMatchesPattern(hostname: string, pattern: string) {
  const host = hostname.toLowerCase();
  const normalizedPattern = pattern.toLowerCase();

  if (normalizedPattern.startsWith('*.')) {
    const suffix = normalizedPattern.slice(1);
    return host.endsWith(suffix) && host !== normalizedPattern.slice(2);
  }

  if (normalizedPattern.startsWith('.')) {
    return host.endsWith(normalizedPattern) && host !== normalizedPattern.slice(1);
  }

  return host === normalizedPattern;
}

export function assertHttpDestinationUrl(destinationUrl: string) {
  const parsed = new URL(destinationUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Destination URL must use http or https');
  }
  return parsed;
}

export function assertSafeRedirectDestinationUrl(destinationUrl: string) {
  const parsed = assertHttpDestinationUrl(destinationUrl);
  if (parsed.username || parsed.password) {
    throw new Error('Redirect destination URL must not include credentials');
  }

  if (process.env.NODE_ENV === 'production' && isLocalOrPrivateHost(parsed.hostname)) {
    throw new Error('Redirect destination URL must not use a local or private host in production');
  }

  return parsed;
}

export function requiresSmartLinkDestinationAllowlist() {
  return process.env.NODE_ENV === 'production'
    && !readBooleanEnv('AD_PULSE_SMART_LINK_ALLOW_UNRESTRICTED_PUBLIC_DESTINATIONS')
    && readCsvEnv('AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS').length === 0;
}

export function assertAllowedSmartLinkDestinationUrl(destinationUrl: string, options?: { draft?: boolean }) {
  const parsed = assertHttpDestinationUrl(destinationUrl);
  if (parsed.username || parsed.password) {
    throw new Error('CTA destination URL must not include credentials');
  }

  const allowedHosts = readCsvEnv('AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS');
  const isPrivateDestination = isLocalOrPrivateHost(parsed.hostname);
  if (
    process.env.NODE_ENV === 'production'
    && isPrivateDestination
    && !readBooleanEnv('AD_PULSE_SMART_LINK_ALLOW_PRIVATE_DESTINATIONS')
  ) {
    throw new Error('CTA destination URL must not use a local or private host in production');
  }

  if (!options?.draft && allowedHosts.length > 0) {
    if (!allowedHosts.some((host) => hostMatchesPattern(parsed.hostname, host))) {
      throw new Error('CTA destination host is not allowed');
    }
  } else if (!options?.draft && !isPrivateDestination && requiresSmartLinkDestinationAllowlist()) {
    throw new Error('CTA destination host allowlist must be configured in production. Set AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS to your destination hostnames in the installation environment and recreate the app service.');
  }

  return parsed;
}

export function assertAllowedSmartLinkImageUrl(imageUrl: string) {
  const parsed = assertHttpDestinationUrl(imageUrl);
  if (parsed.username || parsed.password) {
    throw new Error('Image URL must not include credentials');
  }

  const allowedHosts = readCsvEnv('AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS');
  if (allowedHosts.length > 0 && !allowedHosts.some((host) => hostMatchesPattern(parsed.hostname, host))) {
    throw new Error('Image host is not allowed');
  }

  if (
    process.env.NODE_ENV === 'production'
    && isLocalOrPrivateHost(parsed.hostname)
    && !readBooleanEnv('AD_PULSE_SMART_LINK_ALLOW_PRIVATE_DESTINATIONS')
  ) {
    throw new Error('Image URL must not use a local or private host in production');
  }

  return parsed;
}

export function isLikelyAutomatedSmartLinkUserAgent(userAgent: string | null | undefined) {
  const normalized = clean(userAgent, 1000)?.toLowerCase() || '';
  if (!normalized) {
    return false;
  }

  return /\b(bot|crawler|spider|preview|facebookexternalhit|slackbot|discordbot|telegrambot|whatsapp|curl|wget|python-requests|headlesschrome)\b/.test(normalized);
}

export function selectWeightedVariant<T extends { id: string; trafficWeight: number }>(variants: T[], randomValue = Math.random()) {
  const normalizedVariants = variants.length > 0 ? variants : [];
  const totalWeight = normalizedVariants.reduce((sum, variant) => sum + Math.max(1, variant.trafficWeight || 0), 0);
  if (totalWeight <= 0 || normalizedVariants.length === 0) {
    return null;
  }

  let cursor = randomValue * totalWeight;
  for (const variant of normalizedVariants) {
    cursor -= Math.max(1, variant.trafficWeight || 0);
    if (cursor < 0) {
      return variant;
    }
  }

  return normalizedVariants[normalizedVariants.length - 1] || null;
}
