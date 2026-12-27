import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAttributionFromBrowser, extractAttribution, getStoredAttribution, getStoredAttributionContext, storeAttribution } from './attribution';
import type { AttributionData } from './types';

function createAttributionTouch(overrides: Partial<AttributionData> = {}): AttributionData {
  return {
    source: 'google',
    medium: 'cpc',
    campaign: 'brand',
    content: null,
    term: null,
    referrer: null,
    landingPath: '/register',
    landingUrl: '/register',
    gclid: 'gclid-1',
    fbclid: null,
    ttclid: null,
    msclkid: null,
    adId: null,
    adSetId: null,
    externalCampaignId: null,
    rawParams: null,
    firstSeenAt: '2026-04-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('attribution helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('extracts attribution details from url parameters', () => {
    const attribution = extractAttribution(
      new URL('https://app.example.com/register?utm_source=google&utm_medium=cpc&utm_campaign=brand&gclid=abc123&ad_id=ad-1'),
      'https://www.google.com',
    );

    expect(attribution).toEqual(
      expect.objectContaining({
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        gclid: 'abc123',
        adId: 'ad-1',
      }),
    );
  });

  it('ignores plain path-only visits until meaningful attribution data exists', () => {
    const attribution = extractAttribution(
      new URL('https://app.example.com/register'),
      null,
    );

    expect(attribution).toBeNull();
  });

  it('captures first-touch attribution from the browser only once', () => {
    window.history.replaceState({}, '', '/register?fbclid=fb-1');
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      value: 'https://instagram.com',
    });

    captureAttributionFromBrowser();
    const firstCapture = getStoredAttribution();
    captureAttributionFromBrowser();
    const secondCapture = getStoredAttribution();

    expect(firstCapture).toEqual(expect.objectContaining({ source: 'facebook', fbclid: 'fb-1' }));
    expect(secondCapture).toEqual(firstCapture);
  });

  it('backfills missing marketing fields from a later visit without dropping the original touch', () => {
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      value: 'https://www.google.com',
    });

    window.history.replaceState({}, '', '/register');
    captureAttributionFromBrowser();

    window.history.replaceState({}, '', '/register?utm_source=google&utm_medium=cpc&utm_campaign=brand&gclid=gclid-123');
    captureAttributionFromBrowser();

    expect(getStoredAttribution()).toEqual(
      expect.objectContaining({
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        gclid: 'gclid-123',
        referrer: 'https://www.google.com',
        landingPath: '/register',
        landingUrl: '/register',
      }),
    );
    expect(getStoredAttributionContext()?.latestTouch).toEqual(
      expect.objectContaining({
        medium: 'cpc',
        campaign: 'brand',
        gclid: 'gclid-123',
      }),
    );
  });

  it('stores first touch, latest touch, and deduped touch history', () => {
    window.history.replaceState({}, '', '/register?utm_source=google&utm_medium=cpc&utm_campaign=intro&gclid=gclid-1');
    captureAttributionFromBrowser();

    window.history.replaceState({}, '', '/register?utm_source=google&utm_medium=cpc&utm_campaign=intro&gclid=gclid-1');
    captureAttributionFromBrowser();

    window.history.replaceState({}, '', '/register?utm_source=facebook&utm_medium=paid_social&utm_campaign=retargeting&fbclid=fb-1');
    captureAttributionFromBrowser();

    const context = getStoredAttributionContext();

    expect(context?.firstTouch).toEqual(expect.objectContaining({ source: 'google', campaign: 'intro', gclid: 'gclid-1' }));
    expect(context?.latestTouch).toEqual(expect.objectContaining({ source: 'facebook', campaign: 'retargeting', fbclid: 'fb-1' }));
    expect(context?.touches).toEqual([
      expect.objectContaining({ source: 'google', campaign: 'intro', gclid: 'gclid-1' }),
      expect.objectContaining({ source: 'facebook', campaign: 'retargeting', fbclid: 'fb-1' }),
    ]);
  });

  it('reads legacy single-touch storage as first-touch context', () => {
    const legacyAttribution = extractAttribution(
      new URL('https://app.example.com/register?utm_source=google&utm_medium=cpc&utm_campaign=brand'),
      null,
    );
    window.localStorage.setItem('ad-pulse-attribution', JSON.stringify(legacyAttribution));

    expect(getStoredAttribution()).toEqual(expect.objectContaining({ source: 'google', campaign: 'brand' }));
    expect(getStoredAttributionContext()).toEqual(expect.objectContaining({
      firstTouch: expect.objectContaining({ source: 'google', campaign: 'brand' }),
      latestTouch: expect.objectContaining({ source: 'google', campaign: 'brand' }),
      touches: [expect.objectContaining({ source: 'google', campaign: 'brand' })],
    }));
  });

  it('prefers bridged landing data when coming from the marketing site', () => {
    const attribution = extractAttribution(
      new URL(
        'https://app.example.com/register?utm_source=google&utm_medium=cpc&utm_campaign=brand&campaign_id=cmp-9&ad_id=ad-4&analytics_anonymous_id=landing-anon-1&landing_path=%2Fpricing%3Futm_source%3Dgoogle&utm_ref=ignored&landing_url=%2Fpricing%3Futm_source%3Dgoogle&landing_referrer=https%3A%2F%2Fwww.google.com',
      ),
      'https://adpulse.example/pricing',
    );

    expect(attribution).toEqual(
      expect.objectContaining({
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        externalCampaignId: 'cmp-9',
        adId: 'ad-4',
        referrer: 'https://www.google.com',
        landingPath: '/pricing',
        landingUrl: '/pricing',
      }),
    );
    expect(attribution?.rawParams).toEqual(expect.objectContaining({ analytics_anonymous_id: 'landing-anon-1' }));
    expect(attribution?.rawParams).toEqual(
      expect.not.objectContaining({
        landing_path: '/pricing?utm_source=google',
        landing_url: '/pricing?utm_source=google',
        landing_referrer: 'https://www.google.com',
      }),
    );
  });

  it('does not store arbitrary raw query parameters in attribution context', () => {
    const attribution = extractAttribution(
      new URL('https://app.example.com/register?utm_source=google&email=buyer%40example.com&token=secret&analytics_anonymous_id=anon-1&analytics_session_id=session-1'),
      null,
    );

    expect(attribution?.rawParams).toEqual({
      analytics_anonymous_id: 'anon-1',
      analytics_session_id: 'session-1',
    });
  });

  it.each([null, 'https://www.google.com/?code=synthetic-referrer'])(
    'skips reset routes and OAuth callbacks before collecting attribution (%s)',
    (referrer) => {
      for (const path of [
        '/auth/reset-password/synthetic-user/synthetic-token',
        '/reset-password/synthetic-user/synthetic-token',
        '/app/integrations',
        '/unregistered/synthetic-token',
      ]) {
        expect(extractAttribution(new URL(`https://app.example.com${path}?utm_source=google&code=synthetic-code`), referrer)).toBeNull();
      }
    },
  );

  it('rewrites legacy touch history without reset paths, query strings, or unknown params', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-04'));
    const clean = createAttributionTouch({
      landingUrl: '/register?webhookToken=synthetic-webhook#synthetic-fragment',
      referrer: 'https://example.test/reset-password/synthetic-referrer?code=synthetic-code',
      rawParams: { analytics_anonymous_id: 'anon-1', authorization: 'synthetic-auth' },
    });
    const unsafe = createAttributionTouch({
      landingPath: '/reset-password/synthetic-uid/synthetic-token',
    });
    window.localStorage.setItem('ad-pulse-attribution', JSON.stringify({
      firstTouch: unsafe,
      latestTouch: clean,
      touches: [unsafe, clean],
    }));
    expect(getStoredAttributionContext()).toMatchObject({
      firstTouch: { landingPath: '/register', landingUrl: '/register', referrer: 'https://example.test' },
      touches: [{ rawParams: { analytics_anonymous_id: 'anon-1' } }],
    });
    expect(window.localStorage.getItem('ad-pulse-attribution')).not.toContain('synthetic-');
  });

  it('ignores corrupted stored attribution instead of crashing auth flows', () => {
    window.localStorage.setItem('ad-pulse-attribution', '{not-valid-json');

    expect(getStoredAttribution()).toBeNull();
    expect(getStoredAttributionContext()).toBeNull();
  });

  it('prunes expired and overflowing touch history when storing a new attribution touch', () => {
    const now = new Date('2026-04-27T12:00:00.000Z');
    const expiredTouch = createAttributionTouch({ campaign: 'expired', firstSeenAt: '2026-02-01T00:00:00.000Z', gclid: 'expired' });
    const recentTouches = Array.from({ length: 20 }, (_, index) => createAttributionTouch({
      campaign: `recent-${index}`,
      firstSeenAt: new Date(now.getTime() - (20 - index) * 24 * 60 * 60 * 1000).toISOString(),
      gclid: `recent-${index}`,
    }));

    vi.useFakeTimers();
    vi.setSystemTime(now);
    window.localStorage.setItem('ad-pulse-attribution', JSON.stringify({
      firstTouch: expiredTouch,
      latestTouch: recentTouches[recentTouches.length - 1],
      touches: [expiredTouch, ...recentTouches],
    }));

    storeAttribution(createAttributionTouch({ campaign: 'new-touch', firstSeenAt: now.toISOString(), gclid: 'new-touch' }));

    const context = getStoredAttributionContext();
    expect(context?.touches).toHaveLength(20);
    expect(context?.touches).toEqual(expect.not.arrayContaining([
      expect.objectContaining({ campaign: 'expired' }),
      expect.objectContaining({ campaign: 'recent-0' }),
    ]));
    expect(context!.touches[context!.touches.length - 1]).toEqual(expect.objectContaining({ campaign: 'new-touch' }));
    expect(context?.latestTouch).toEqual(expect.objectContaining({ campaign: 'new-touch' }));
  });
});
