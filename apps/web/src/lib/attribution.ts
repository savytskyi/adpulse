import { attributionParams, attributionReferrer, attributionText, campaignLandingPath } from './attributionPrivacy';
import type { AttributionContext, AttributionData } from './types';

const STORAGE_KEY = 'ad-pulse-attribution';
const RAW_PARAM_ALLOWLIST = new Set(['analytics_anonymous_id', 'analytics_session_id']);
const MAX_STORED_TOUCHES = 20;
const MAX_TOUCH_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function hasMeaningfulAttributionValue(attribution: AttributionData) {
  return Object.entries(attribution).some(([key, value]) => key !== 'firstSeenAt'
    && key !== 'landingPath'
    && key !== 'landingUrl'
    && value !== null);
}

function mergeRawParams(
  existingRawParams: Record<string, string> | null,
  nextRawParams: Record<string, string> | null,
) {
  if (!existingRawParams) {
    return nextRawParams;
  }

  if (!nextRawParams) {
    return existingRawParams;
  }

  return {
    ...nextRawParams,
    ...existingRawParams,
  };
}

function mergeAttribution(existing: AttributionData, next: AttributionData): AttributionData {
  return {
    source: existing.source ?? next.source,
    medium: existing.medium ?? next.medium,
    campaign: existing.campaign ?? next.campaign,
    content: existing.content ?? next.content,
    term: existing.term ?? next.term,
    referrer: existing.referrer ?? next.referrer,
    landingPath: existing.landingPath ?? next.landingPath,
    landingUrl: existing.landingUrl ?? next.landingUrl,
    gclid: existing.gclid ?? next.gclid,
    fbclid: existing.fbclid ?? next.fbclid,
    ttclid: existing.ttclid ?? next.ttclid,
    msclkid: existing.msclkid ?? next.msclkid,
    adId: existing.adId ?? next.adId,
    adSetId: existing.adSetId ?? next.adSetId,
    externalCampaignId: existing.externalCampaignId ?? next.externalCampaignId,
    rawParams: mergeRawParams(existing.rawParams, next.rawParams),
    firstSeenAt: existing.firstSeenAt || next.firstSeenAt,
  };
}

function safeTouch(value: unknown): AttributionData | null {
  if (!value || typeof value !== 'object') return null;
  const touch = value as Partial<AttributionData>;
  const time = typeof touch.firstSeenAt === 'string' ? Date.parse(touch.firstSeenAt) : NaN;
  if (!Number.isFinite(time)) return null;

  const landingPath = campaignLandingPath(touch.landingPath);
  const landingUrl = campaignLandingPath(touch.landingUrl);
  if ((touch.landingPath && !landingPath) || (touch.landingUrl && !landingUrl)) return null;

  const attribution: AttributionData = {
    source: attributionText(touch.source),
    medium: attributionText(touch.medium),
    campaign: attributionText(touch.campaign),
    content: attributionText(touch.content),
    term: attributionText(touch.term),
    referrer: attributionReferrer(touch.referrer),
    landingPath,
    landingUrl,
    gclid: attributionText(touch.gclid),
    fbclid: attributionText(touch.fbclid),
    ttclid: attributionText(touch.ttclid),
    msclkid: attributionText(touch.msclkid),
    adId: attributionText(touch.adId),
    adSetId: attributionText(touch.adSetId),
    externalCampaignId: attributionText(touch.externalCampaignId),
    rawParams: attributionParams(touch.rawParams, RAW_PARAM_ALLOWLIST),
    firstSeenAt: new Date(time).toISOString(),
  };
  return hasMeaningfulAttributionValue(attribution) ? attribution : null;
}

function attributionFingerprint(attribution: AttributionData) {
  return JSON.stringify({
    source: attribution.source,
    medium: attribution.medium,
    campaign: attribution.campaign,
    content: attribution.content,
    term: attribution.term,
    referrer: attribution.referrer,
    landingPath: attribution.landingPath,
    landingUrl: attribution.landingUrl,
    gclid: attribution.gclid,
    fbclid: attribution.fbclid,
    ttclid: attribution.ttclid,
    msclkid: attribution.msclkid,
    adId: attribution.adId,
    adSetId: attribution.adSetId,
    externalCampaignId: attribution.externalCampaignId,
  });
}

function parseTouchTime(attribution: AttributionData) {
  const timestamp = attribution.firstSeenAt ? Date.parse(attribution.firstSeenAt) : NaN;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function pruneTouches(touches: AttributionData[], now = Date.now()) {
  return touches
    .filter((touch) => now - parseTouchTime(touch) <= MAX_TOUCH_AGE_MS)
    .slice(-MAX_STORED_TOUCHES);
}

function appendTouch(touches: AttributionData[], attribution: AttributionData) {
  const nextFingerprint = attributionFingerprint(attribution);
  if (touches.some((touch) => attributionFingerprint(touch) === nextFingerprint)) {
    return pruneTouches(touches);
  }

  return pruneTouches([...touches, attribution]);
}

function normalizeContext(value: unknown): AttributionContext | null {
  const legacyTouch = safeTouch(value);
  if (legacyTouch) {
    return { firstTouch: legacyTouch, latestTouch: legacyTouch, touches: [legacyTouch] };
  }
  if (!value || typeof value !== 'object') return null;

  const rawContext = value as Partial<AttributionContext>;
  const touches = Array.isArray(rawContext.touches)
    ? pruneTouches(rawContext.touches.map(safeTouch).filter((touch): touch is AttributionData => touch !== null))
    : [];
  const firstTouch = safeTouch(rawContext.firstTouch) ?? touches[0] ?? null;
  const latestTouch = safeTouch(rawContext.latestTouch) ?? touches[touches.length - 1] ?? firstTouch;

  if (!firstTouch && !latestTouch && touches.length === 0) {
    return null;
  }

  return {
    firstTouch,
    latestTouch,
    touches: pruneTouches(touches),
  };
}

function inferSource(params: URLSearchParams, referrer: string | null): string | null {
  const explicitSource = attributionText(params.get('utm_source'));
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

export function extractAttribution(url: URL, referrer: string | null): AttributionData | null {
  const pagePath = campaignLandingPath(url.href);
  if (!pagePath) return null;

  const params = url.searchParams;
  const landingReferrer = attributionReferrer(params.get('landing_referrer')) || attributionReferrer(referrer);
  const landingPath = campaignLandingPath(params.get('landing_path')) || pagePath;
  const landingUrl = campaignLandingPath(params.get('landing_url')) || landingPath;
  const rawParams = attributionParams(params, RAW_PARAM_ALLOWLIST);

  const attribution: AttributionData = {
    source: inferSource(params, landingReferrer),
    medium: attributionText(params.get('utm_medium')),
    campaign: attributionText(params.get('utm_campaign')),
    content: attributionText(params.get('utm_content')),
    term: attributionText(params.get('utm_term')),
    referrer: landingReferrer,
    landingPath,
    landingUrl,
    gclid: attributionText(params.get('gclid')),
    fbclid: attributionText(params.get('fbclid')),
    ttclid: attributionText(params.get('ttclid')),
    msclkid: attributionText(params.get('msclkid')),
    adId: attributionText(params.get('ad_id') || params.get('adid') || params.get('fb_ad_id')),
    adSetId: attributionText(params.get('adset_id') || params.get('fb_adset_id')),
    externalCampaignId: attributionText(params.get('campaign_id') || params.get('utm_id') || params.get('fb_campaign_id')),
    rawParams,
    firstSeenAt: new Date().toISOString(),
  };

  return hasMeaningfulAttributionValue(attribution) ? attribution : null;
}

export function storeAttribution(input: AttributionData | null) {
  const attribution = safeTouch(input);
  if (!attribution) {
    return;
  }

  const existing = getStoredAttributionContext();
  const nextContext: AttributionContext = existing
    ? {
      firstTouch: existing.firstTouch ? mergeAttribution(existing.firstTouch, attribution) : attribution,
      latestTouch: attribution,
      touches: appendTouch(existing.touches, attribution),
    }
    : {
      firstTouch: attribution,
      latestTouch: attribution,
      touches: [attribution],
    };

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextContext));
  } catch {
    // Attribution is optional when storage is disabled.
  }
}

export function getStoredAttribution(): AttributionData | null {
  return getStoredAttributionContext()?.firstTouch || null;
}

export function getStoredAttributionContext(): AttributionContext | null {
  try {
    const rawValue = window.localStorage.getItem(STORAGE_KEY);
    if (!rawValue) return null;
    let context: AttributionContext | null = null;
    try {
      context = normalizeContext(JSON.parse(rawValue));
    } catch {
      // Invalid legacy data can be removed along with unsafe touch data.
    }
    if (!context) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      const normalized = JSON.stringify(context);
      if (normalized !== rawValue) window.localStorage.setItem(STORAGE_KEY, normalized);
    }
    return context;
  } catch {
    return null;
  }
}

export function captureAttributionFromBrowser() {
  if (typeof window === 'undefined') {
    return null;
  }

  getStoredAttributionContext();
  const attribution = extractAttribution(new URL(window.location.href), document.referrer || null);
  storeAttribution(attribution);
  return attribution;
}
