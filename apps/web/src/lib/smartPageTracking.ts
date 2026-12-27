import posthog, { type PostHog } from 'posthog-js';
import { attributionParams, attributionReferrer, attributionText, campaignQueryKeys } from './attributionPrivacy';
import { clearLegacyAnalyticsStorage, privatePostHogOptions } from './telemetry';
import { resolveApiBaseUrl } from './api';
import type { SmartLinkEventName, SmartLinkPublicTracking, SmartLinkPublicTrackingProvider } from './types';

declare global {
  interface Window {
    dataLayer?: unknown[];
    fbq?: (...args: unknown[]) => void;
    gtag?: (...args: unknown[]) => void;
    lintrk?: (...args: unknown[]) => void;
    mixpanel?: { init?: (token: string, config?: Record<string, boolean>) => void; track?: (eventName: string, properties?: Record<string, unknown>) => void };
    ttq?: { load?: (pixelId: string) => void; page?: () => void; track?: (eventName: string, properties?: Record<string, unknown>) => void };
    _linkedin_data_partner_ids?: string[];
    _linkedin_partner_id?: string;
  }
}

const posthogInstances = new Map<string, PostHog>();
const providerEventNames = new Map<string, Set<string>>();

export function smartPageBrowserLocation() {
  const url = new URL(window.location.href);
  const campaignParams = attributionParams(url.searchParams, campaignQueryKeys);
  url.search = new URLSearchParams(campaignParams || {}).toString();
  url.hash = '';
  return { currentUrl: url.href, referrer: attributionReferrer(document.referrer) };
}

function canLoadBrowserPixels() {
  const location = new URL(window.location.href);
  return !location.hash
    && [...location.searchParams].every(([key, value]) => campaignQueryKeys.has(key) && attributionText(value) === value)
    && (!document.referrer || new URL(document.referrer).href === `${attributionReferrer(document.referrer)}/`);
}

const installedScripts = new Set<string>();
const initializedProviders = new Set<string>();
const metaStandardEvents = new Set(['PageView', 'Lead', 'Purchase', 'CompleteRegistration', 'ViewContent']);

function configString(provider: SmartLinkPublicTrackingProvider, key: string) {
  const value = provider.config[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function loadScript(id: string, src: string) {
  if (installedScripts.has(id) || document.getElementById(id)) {
    installedScripts.add(id);
    return;
  }

  const script = document.createElement('script');
  script.id = id;
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
  installedScripts.add(id);
}

function installMeta(provider: SmartLinkPublicTrackingProvider) {
  const pixelId = configString(provider, 'pixelId');
  if (!pixelId || initializedProviders.has(provider.id)) {
    return;
  }

  window.fbq = window.fbq || function fbq(...args: unknown[]) {
    ((window.fbq as unknown as { queue?: unknown[] }).queue ||= []).push(args);
  };
  loadScript('adpulse-meta-pixel', 'https://connect.facebook.net/en_US/fbevents.js');
  window.fbq('init', pixelId);
  initializedProviders.add(provider.id);
}

function installGoogle(provider: SmartLinkPublicTrackingProvider) {
  const tagId = configString(provider, 'measurementId') || configString(provider, 'adsConversionId');
  if (!tagId || initializedProviders.has(provider.id)) {
    return;
  }

  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag(...args: unknown[]) {
    window.dataLayer?.push(args);
  };
  loadScript(`adpulse-google-${tagId}`, `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tagId)}`);
  window.gtag('js', new Date());
  window.gtag('config', tagId, { send_page_view: false, page_location: smartPageBrowserLocation().currentUrl });
  initializedProviders.add(provider.id);
}

function installTikTok(provider: SmartLinkPublicTrackingProvider) {
  const pixelId = configString(provider, 'pixelId');
  if (!pixelId || initializedProviders.has(provider.id)) {
    return;
  }

  window.ttq = window.ttq || {};
  loadScript('adpulse-tiktok-pixel', `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${encodeURIComponent(pixelId)}&lib=ttq`);
  window.ttq.load?.(pixelId);
  initializedProviders.add(provider.id);
}

function installLinkedIn(provider: SmartLinkPublicTrackingProvider) {
  const partnerId = configString(provider, 'partnerId');
  if (!partnerId || initializedProviders.has(provider.id)) {
    return;
  }

  window._linkedin_partner_id = partnerId;
  window._linkedin_data_partner_ids = window._linkedin_data_partner_ids || [];
  if (!window._linkedin_data_partner_ids.includes(partnerId)) {
    window._linkedin_data_partner_ids.push(partnerId);
  }
  loadScript('adpulse-linkedin-insight', 'https://snap.licdn.com/li.lms-analytics/insight.min.js');
  initializedProviders.add(provider.id);
}

function installPostHog(provider: SmartLinkPublicTrackingProvider) {
  const apiKey = configString(provider, 'apiKey');
  if (!apiKey || initializedProviders.has(provider.id)) {
    return;
  }

  clearLegacyAnalyticsStorage(apiKey);
  const instance = posthog.init(apiKey, {
    ...privatePostHogOptions,
    api_host: configString(provider, 'host') || 'https://app.posthog.com',
    person_profiles: 'never',
    before_send(event) {
      if (!event || !providerEventNames.get(provider.id)?.has(event.event)) return null;
      return {
        uuid: event.uuid,
        event: event.event,
        timestamp: event.timestamp,
        properties: {
          token: apiKey,
          distinct_id: posthogInstances.get(provider.id)?.get_distinct_id(),
          ...pixelProperties(event.properties),
        },
      };
    },
  }, `smart-page-${provider.id}`);
  if (instance) posthogInstances.set(provider.id, instance);
  initializedProviders.add(provider.id);
}

function installMixpanel(provider: SmartLinkPublicTrackingProvider) {
  const token = configString(provider, 'token');
  if (!token || initializedProviders.has(provider.id)) {
    return;
  }

  const config = { autocapture: false, track_pageview: false, save_referrer: false, disable_persistence: true };
  if (!installedScripts.has('adpulse-mixpanel')) {
    const script = document.createElement('script');
    script.id = 'adpulse-mixpanel';
    script.async = true;
    script.src = 'https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js';
    script.onload = () => window.mixpanel?.init?.(token, config);
    document.head.appendChild(script);
    installedScripts.add('adpulse-mixpanel');
  }
  window.mixpanel?.init?.(token, config);
  initializedProviders.add(provider.id);
}

function googleAdsSendTo(provider: SmartLinkPublicTrackingProvider) {
  const conversionId = configString(provider, 'adsConversionId');
  const conversionLabel = configString(provider, 'defaultConversionLabel');
  if (conversionId && conversionLabel) {
    return `${conversionId}/${conversionLabel}`;
  }

  return conversionId || conversionLabel;
}

export function installSmartPageTracking(tracking: SmartLinkPublicTracking | null | undefined) {
  if (!canLoadBrowserPixels()) return;
  tracking?.providers.forEach((provider) => {
    if (provider.provider === 'META_PIXEL') installMeta(provider);
    if (provider.provider === 'GOOGLE_GTAG' || provider.provider === 'GOOGLE_ANALYTICS_4' || provider.provider === 'GOOGLE_ADS') installGoogle(provider);
    if (provider.provider === 'TIKTOK_PIXEL') installTikTok(provider);
    if (provider.provider === 'LINKEDIN_INSIGHT') installLinkedIn(provider);
    if (provider.provider === 'POSTHOG') installPostHog(provider);
    if (provider.provider === 'MIXPANEL') installMixpanel(provider);
  });
}

function pixelProperties(input: Record<string, unknown> = {}) {
  const keys = ['pageId', 'pageSlug', 'variantId', 'visitId', 'clickId', 'ctaId', 'ctaType', 'leadId'];
  const properties: Record<string, string | number> = Object.fromEntries(keys.flatMap((key) => {
    const value = input[key];
    return typeof value === 'string' && /^[a-z0-9_-]{1,120}$/i.test(value) ? [[key, value]] : [];
  }));
  if (typeof input.value === 'number' && Number.isFinite(input.value)) properties.value = input.value;
  if (typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency)) properties.currency = input.currency;
  return properties;
}

export function dispatchSmartPageBrowserEvent(tracking: SmartLinkPublicTracking | null | undefined, eventName: SmartLinkEventName, properties: Record<string, unknown> = {}) {
  if (!tracking || !canLoadBrowserPixels()) {
    return {};
  }

  properties = pixelProperties(properties);
  const statuses: Record<string, string> = {};
  tracking.providers.forEach((provider) => {
    const providerEvent = tracking.eventMappings[eventName]?.[provider.provider];
    if (!providerEvent) {
      return;
    }

    try {
      if (provider.provider === 'META_PIXEL') window.fbq?.(metaStandardEvents.has(providerEvent) ? 'track' : 'trackCustom', providerEvent, properties);
      if (provider.provider === 'GOOGLE_GTAG' || provider.provider === 'GOOGLE_ANALYTICS_4') window.gtag?.('event', providerEvent, properties);
      if (provider.provider === 'GOOGLE_ADS') {
        const sendTo = providerEvent === 'conversion' ? googleAdsSendTo(provider) : null;
        window.gtag?.('event', providerEvent, sendTo ? { send_to: sendTo, ...properties } : properties);
      }
      if (provider.provider === 'TIKTOK_PIXEL') window.ttq?.track?.(providerEvent, properties);
      if (provider.provider === 'LINKEDIN_INSIGHT') window.lintrk?.('track', properties);
      if (provider.provider === 'POSTHOG') {
        const allowed = providerEventNames.get(provider.id) || new Set<string>();
        allowed.add(providerEvent);
        providerEventNames.set(provider.id, allowed);
        const instance = posthogInstances.get(provider.id);
        if (!instance) {
          statuses[provider.id] = 'failed';
          return;
        }
        instance.capture(providerEvent, properties);
      }
      if (provider.provider === 'MIXPANEL') window.mixpanel?.track?.(providerEvent, properties);
      statuses[provider.id] = 'dispatched';
    } catch {
      statuses[provider.id] = 'failed';
    }
  });

  return statuses;
}

export function sendSmartPageEvent(pageSlug: string, input: {
  visitorId: string;
  sessionId?: string | null;
  visitId?: string | null;
  visitProof?: string | null;
  variantId?: string | null;
  clickId?: string | null;
  eventName: SmartLinkEventName;
  providerDispatchStatus?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}) {
  const url = `${resolveApiBaseUrl()}/ad-pulse/public/pages/${encodeURIComponent(pageSlug)}/events`;
  const payload = JSON.stringify({
    ...input,
    ...smartPageBrowserLocation(),
  });

  if (navigator.sendBeacon) {
    const blob = new Blob([payload], { type: 'application/json' });
    if (navigator.sendBeacon(url, blob)) {
      return Promise.resolve();
    }
  }

  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).then(() => undefined).catch(() => undefined);
}
