import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartLinkEventName, SmartLinkPublicTracking, SmartLinkPublicTrackingProvider, TrackingProvider } from './types';

const { posthogCaptureMock, posthogInitMock } = vi.hoisted(() => ({
  posthogCaptureMock: vi.fn(),
  posthogInitMock: vi.fn(),
}));

vi.mock('posthog-js', () => ({
  default: {
    init: posthogInitMock,
    capture: posthogCaptureMock,
  },
}));

vi.mock('./api', () => ({
  resolveApiBaseUrl: () => 'https://api.example.com',
}));

function createProvider(overrides: Partial<SmartLinkPublicTrackingProvider> & { provider: TrackingProvider }): SmartLinkPublicTrackingProvider {
  return {
    id: `${overrides.provider.toLowerCase()}-provider`,
    name: overrides.provider,
    config: {},
    ...overrides,
  };
}

function createTracking({
  providers,
  eventMappings = {},
}: {
  providers: SmartLinkPublicTrackingProvider[];
  eventMappings?: Partial<Record<SmartLinkEventName, Partial<Record<TrackingProvider, string>>>>;
}): SmartLinkPublicTracking {
  return {
    profileId: 'profile-1',
    profileName: 'Main',
    providers,
    eventMappings,
  } as SmartLinkPublicTracking;
}

async function loadSmartPageTracking() {
  vi.resetModules();
  return import('./smartPageTracking');
}

function readBlobText(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('Unable to read blob'));
    reader.readAsText(blob);
  });
}

describe('smart page tracking dispatch', () => {
  const originalFetch = globalThis.fetch;
  const originalSendBeacon = navigator.sendBeacon;

  beforeEach(() => {
    window.fbq = vi.fn();
    window.gtag = vi.fn();
    window.history.pushState(null, '', '/');
    posthogCaptureMock.mockClear();
    posthogInitMock.mockReset().mockReturnValue({ capture: posthogCaptureMock });
  });

  afterEach(() => {
    document.head.querySelectorAll('script[id^="adpulse-"]').forEach((script) => script.remove());
    delete window.fbq;
    delete window.gtag;
    delete window.lintrk;
    delete window.mixpanel;
    delete window.ttq;
    delete window.dataLayer;
    delete window._linkedin_data_partner_ids;
    delete window._linkedin_partner_id;
    Object.defineProperty(document, 'referrer', { configurable: true, value: '' });
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: originalSendBeacon });
    vi.stubGlobal('fetch', originalFetch);
    vi.clearAllMocks();
  });

  it('installs browser providers with trimmed config and avoids duplicate initialization', async () => {
    const { installSmartPageTracking } = await loadSmartPageTracking();
    window.ttq = { load: vi.fn() };
    window.mixpanel = { init: vi.fn() };

    const tracking = createTracking({
      providers: [
        createProvider({ id: 'google-1', provider: 'GOOGLE_GTAG', name: 'Google', config: { measurementId: ' G-123 ' } }),
        createProvider({ id: 'tiktok-1', provider: 'TIKTOK_PIXEL', name: 'TikTok', config: { pixelId: ' tt-123 ' } }),
        createProvider({ id: 'linkedin-1', provider: 'LINKEDIN_INSIGHT', name: 'LinkedIn', config: { partnerId: ' li-123 ' } }),
        createProvider({ id: 'posthog-1', provider: 'POSTHOG', name: 'PostHog', config: { apiKey: ' ph-key ', host: '  ' } }),
        createProvider({ id: 'mixpanel-1', provider: 'MIXPANEL', name: 'Mixpanel', config: { token: ' mp-token ' } }),
      ],
    });

    installSmartPageTracking(tracking);
    installSmartPageTracking(tracking);

    expect(window.gtag).toHaveBeenCalledWith('js', expect.any(Date));
    expect(window.gtag).toHaveBeenCalledWith('config', 'G-123', expect.objectContaining({ send_page_view: false }));
    expect(window.gtag).toHaveBeenCalledTimes(2);
    expect(document.getElementById('adpulse-google-G-123')).toHaveAttribute('src', 'https://www.googletagmanager.com/gtag/js?id=G-123');
    expect(document.getElementById('adpulse-tiktok-pixel')).toHaveAttribute('src', 'https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=tt-123&lib=ttq');
    expect(document.getElementById('adpulse-linkedin-insight')).toHaveAttribute('src', 'https://snap.licdn.com/li.lms-analytics/insight.min.js');
    expect(document.getElementById('adpulse-mixpanel')).toHaveAttribute('src', 'https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js');
    expect(window.ttq.load).toHaveBeenCalledWith('tt-123');
    expect(window.ttq.load).toHaveBeenCalledTimes(1);
    expect(window._linkedin_partner_id).toBe('li-123');
    expect(window._linkedin_data_partner_ids).toEqual(['li-123']);
    expect(posthogInitMock).toHaveBeenCalledWith('ph-key', expect.objectContaining({ api_host: 'https://app.posthog.com', persistence: 'memory' }), 'smart-page-posthog-1');
    expect(posthogInitMock).toHaveBeenCalledTimes(1);
    expect(window.mixpanel.init).toHaveBeenCalledWith('mp-token', expect.objectContaining({ autocapture: false, disable_persistence: true }));
    expect(window.mixpanel.init).toHaveBeenCalledTimes(1);
  });

  it('skips provider installation when required config is blank', async () => {
    const { installSmartPageTracking } = await loadSmartPageTracking();

    installSmartPageTracking(createTracking({
      providers: [
        createProvider({ id: 'meta-blank', provider: 'META_PIXEL', config: { pixelId: '  ' } }),
        createProvider({ id: 'posthog-blank', provider: 'POSTHOG', config: { apiKey: '' } }),
      ],
    }));

    expect(window.fbq).not.toHaveBeenCalled();
    expect(posthogInitMock).not.toHaveBeenCalled();
    expect(document.getElementById('adpulse-meta-pixel')).not.toBeInTheDocument();
  });

  it('uses Meta standard tracking for standard event mappings', async () => {
    const { dispatchSmartPageBrowserEvent } = await loadSmartPageTracking();
    const tracking = createTracking({
      providers: [createProvider({ id: 'meta-1', provider: 'META_PIXEL', name: 'Meta', config: { pixelId: '123' } })],
      eventMappings: {
        ADPULSE_PAGE_VIEW: { META_PIXEL: 'PageView' },
      },
    });

    const statuses = dispatchSmartPageBrowserEvent(tracking, 'ADPULSE_PAGE_VIEW', { pageId: 'page-1' });

    expect(window.fbq).toHaveBeenCalledWith('track', 'PageView', { pageId: 'page-1' });
    expect(statuses).toEqual({ 'meta-1': 'dispatched' });
  });

  it('uses Meta custom tracking for non-standard event names', async () => {
    const { dispatchSmartPageBrowserEvent } = await loadSmartPageTracking();
    const tracking = createTracking({
      providers: [createProvider({ id: 'meta-1', provider: 'META_PIXEL', name: 'Meta', config: { pixelId: '123' } })],
      eventMappings: {
        ADPULSE_CTA_CLICK: { META_PIXEL: 'OfferClicked' },
      },
    });

    const statuses = dispatchSmartPageBrowserEvent(tracking, 'ADPULSE_CTA_CLICK', { ctaId: 'cta-1' });

    expect(window.fbq).toHaveBeenCalledWith('trackCustom', 'OfferClicked', { ctaId: 'cta-1' });
    expect(statuses).toEqual({ 'meta-1': 'dispatched' });
  });

  it('formats Google Ads conversion send_to from conversion id and label', async () => {
    const { dispatchSmartPageBrowserEvent } = await loadSmartPageTracking();
    const tracking = createTracking({
      providers: [createProvider({
        id: 'ads-1',
        provider: 'GOOGLE_ADS',
        name: 'Google Ads',
        config: { adsConversionId: 'AW-123', defaultConversionLabel: 'abc123' },
      })],
      eventMappings: {
        ADPULSE_PURCHASE: { GOOGLE_ADS: 'conversion' },
      },
    });

    const statuses = dispatchSmartPageBrowserEvent(tracking, 'ADPULSE_PURCHASE', { value: 25 });

    expect(window.gtag).toHaveBeenCalledWith('event', 'conversion', { send_to: 'AW-123/abc123', value: 25 });
    expect(statuses).toEqual({ 'ads-1': 'dispatched' });
  });

  it('continues dispatching other providers when one browser provider throws', async () => {
    const { dispatchSmartPageBrowserEvent, installSmartPageTracking } = await loadSmartPageTracking();
    window.fbq = vi.fn((command) => {
      if (command !== 'init') throw new Error('blocked by browser');
    });
    const tracking = createTracking({
      providers: [
        createProvider({ id: 'meta-1', provider: 'META_PIXEL', name: 'Meta', config: { pixelId: '123' } }),
        createProvider({ id: 'posthog-1', provider: 'POSTHOG', name: 'PostHog', config: { apiKey: 'ph-key' } }),
      ],
      eventMappings: {
        ADPULSE_LEAD: {
          META_PIXEL: 'Lead',
          POSTHOG: 'Lead captured',
        },
      },
    });

    installSmartPageTracking(tracking);
    const statuses = dispatchSmartPageBrowserEvent(tracking, 'ADPULSE_LEAD', { leadId: 'lead-1' });

    expect(posthogCaptureMock).toHaveBeenCalledWith('Lead captured', { leadId: 'lead-1' });
    expect(statuses).toEqual({ 'meta-1': 'failed', 'posthog-1': 'dispatched' });
  });

  it('returns no dispatch statuses when tracking or event mappings are unavailable', async () => {
    const { dispatchSmartPageBrowserEvent } = await loadSmartPageTracking();

    expect(dispatchSmartPageBrowserEvent(null, 'ADPULSE_PAGE_VIEW')).toEqual({});
    expect(dispatchSmartPageBrowserEvent(createTracking({
      providers: [createProvider({ id: 'meta-1', provider: 'META_PIXEL', name: 'Meta', config: { pixelId: '123' } })],
      eventMappings: {},
    }), 'ADPULSE_PAGE_VIEW')).toEqual({});
    expect(window.fbq).not.toHaveBeenCalled();
  });

  it('sends server-side tracking with sendBeacon when available', async () => {
    const { sendSmartPageEvent } = await loadSmartPageTracking();
    const sendBeacon = vi.fn<(url: string, data?: BodyInit | null) => boolean>(() => true);
    const fetchMock = vi.fn();
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon });
    Object.defineProperty(document, 'referrer', { configurable: true, value: 'https://ads.example/source' });
    vi.stubGlobal('fetch', fetchMock);
    window.history.pushState(null, '', '/launch?utm_source=google&webhookToken=synthetic-webhook#synthetic-fragment');

    await sendSmartPageEvent('spring sale', {
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      eventName: 'ADPULSE_CTA_CLICK',
      providerDispatchStatus: { meta: 'dispatched' },
      metadata: { ctaId: 'cta-1' },
    });

    expect(sendBeacon).toHaveBeenCalledWith('https://api.example.com/ad-pulse/public/pages/spring%20sale/events', expect.any(Blob));
    const beaconBody = sendBeacon.mock.calls[0]?.[1];
    expect(beaconBody).toBeInstanceOf(Blob);
    const beaconPayload = JSON.parse(await readBlobText(beaconBody as Blob));
    expect(beaconPayload).toMatchObject({
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      eventName: 'ADPULSE_CTA_CLICK',
      providerDispatchStatus: { meta: 'dispatched' },
      metadata: { ctaId: 'cta-1' },
      currentUrl: 'http://localhost:3000/launch?utm_source=google',
      referrer: 'https://ads.example',
    });
    expect(JSON.stringify(beaconPayload)).not.toContain('synthetic-');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to keepalive fetch when sendBeacon is unavailable and swallows network failures', async () => {
    const { sendSmartPageEvent } = await loadSmartPageTracking();
    const sendBeacon = vi.fn<(url: string, data?: BodyInit | null) => boolean>(() => false);
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon });
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendSmartPageEvent('checkout', {
      visitorId: 'visitor-2',
      visitId: 'visit-1',
      eventName: 'ADPULSE_PURCHASE',
      metadata: { value: 42 },
    })).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/ad-pulse/public/pages/checkout/events', expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
    }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      visitorId: 'visitor-2',
      visitId: 'visit-1',
      eventName: 'ADPULSE_PURCHASE',
      metadata: { value: 42 },
      referrer: null,
    });
  });
});
