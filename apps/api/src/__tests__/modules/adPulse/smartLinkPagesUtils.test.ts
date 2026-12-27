import { createHash } from 'node:crypto';
import {
  appendSmartLinkAttributionParams,
  appendVisitUtmParams,
  assertAllowedSmartLinkDestinationUrl,
  assertAllowedSmartLinkImageUrl,
  assertSafeRedirectDestinationUrl,
  extractAttributionFromUrl,
  hashIpAddress,
  isLikelyAutomatedSmartLinkUserAgent,
  selectWeightedVariant,
} from '../../../modules/adPulse/smartLinks/smartLinkPagesUtils';

describe('smartLinkPagesUtils', () => {
  const originalIpHashSalt = process.env.IP_HASH_SALT;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAllowedDestinationHosts = process.env.AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS;
  const originalAllowPrivateDestinations = process.env.AD_PULSE_SMART_LINK_ALLOW_PRIVATE_DESTINATIONS;

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }

    if (originalIpHashSalt === undefined) {
      delete process.env.IP_HASH_SALT;
    } else {
      process.env.IP_HASH_SALT = originalIpHashSalt;
    }

    if (originalAllowedDestinationHosts === undefined) {
      delete process.env.AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS;
    } else {
      process.env.AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS = originalAllowedDestinationHosts;
    }

    if (originalAllowPrivateDestinations === undefined) {
      delete process.env.AD_PULSE_SMART_LINK_ALLOW_PRIVATE_DESTINATIONS;
    } else {
      process.env.AD_PULSE_SMART_LINK_ALLOW_PRIVATE_DESTINATIONS = originalAllowPrivateDestinations;
    }
  });

  it('does not hash IP addresses without an explicit salt', () => {
    delete process.env.IP_HASH_SALT;

    expect(hashIpAddress('203.0.113.10')).toBeNull();
  });

  it('hashes IP addresses with the configured salt', () => {
    process.env.IP_HASH_SALT = 'test-salt';

    expect(hashIpAddress(' 203.0.113.10 ')).toBe(
      createHash('sha256').update('test-salt:203.0.113.10').digest('hex'),
    );
  });

  it('accepts safe HTTP redirect destinations', () => {
    expect(assertSafeRedirectDestinationUrl('https://example.com/path?utm_source=test').toString()).toBe(
      'https://example.com/path?utm_source=test',
    );
    expect(assertSafeRedirectDestinationUrl('http://example.com').toString()).toBe('http://example.com/');
  });

  it('rejects unsafe redirect destination schemes and credentials', () => {
    expect(() => assertSafeRedirectDestinationUrl('javascript:alert(1)')).toThrow('Destination URL must use http or https');
    expect(() => assertSafeRedirectDestinationUrl('https://user:pass@example.com')).toThrow('Redirect destination URL must not include credentials');
  });

  it('rejects local and private redirect destinations in production', () => {
    process.env.NODE_ENV = 'production';

    expect(() => assertSafeRedirectDestinationUrl('http://localhost:3000')).toThrow(
      'Redirect destination URL must not use a local or private host in production',
    );
    expect(() => assertSafeRedirectDestinationUrl('https://192.168.1.10/path')).toThrow(
      'Redirect destination URL must not use a local or private host in production',
    );
  });

  it('preserves UTMs and click ids without duplicating existing destination params', () => {
    expect(appendSmartLinkAttributionParams('https://example.com/offer?utm_source=existing', {
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'launch',
      gclid: 'gclid-1',
      rawParams: {
        utm_source: 'google',
        custom_param: 'keep-me',
      },
      clickId: 'apc_123',
      variantId: 'variant-a',
    })).toBe('https://example.com/offer?utm_source=existing&utm_medium=cpc&utm_campaign=launch&gclid=gclid-1&adpulse_click_id=apc_123&ap_variant=variant-a');
  });

  it('extracts attribution from tracked page URLs and safe referrer fallbacks', () => {
    expect(extractAttributionFromUrl('/p/demo?fbclid=fb-1&utm_campaign=spring&empty=', ' https://instagram.com/story '))
      .toMatchObject({
        source: 'facebook',
        campaign: 'spring',
        referrer: 'https://instagram.com',
        landingPath: '/p/demo',
        fbclid: 'fb-1',
        rawParams: {
          fbclid: 'fb-1',
          utm_campaign: 'spring',
        },
      });

    expect(extractAttributionFromUrl('p/demo?ttclid=tt-1')).toMatchObject({
      source: 'tiktok',
      landingPath: '/p/demo',
      ttclid: 'tt-1',
    });

    expect(extractAttributionFromUrl('https://example.com/p/demo', 'https://www.google.com/search?q=adpulse'))
      .toMatchObject({
        source: 'google',
        rawParams: null,
      });
  });

  it('appends visit UTMs without overwriting destination-owned campaign tags', () => {
    expect(appendVisitUtmParams('https://example.com/offer?utm_source=partner', {
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'launch',
      utmTerm: null,
      utmContent: 'headline-a',
    })).toBe('https://example.com/offer?utm_source=partner&utm_medium=cpc&utm_campaign=launch&utm_content=headline-a');
  });

  it('drops unsafe raw attribution params and can skip AdPulse click id propagation', () => {
    expect(appendSmartLinkAttributionParams('https://example.com/offer?adpulse_click_id=existing', {
      utmSource: 'newsletter',
      rawParams: {
        visitProof: 'secret-proof',
        custom_param: 'keep-me',
        ignored: 123,
        '   ': 'blank-key',
      },
      clickId: 'apc_new',
      variantId: 'variant-b',
    }, { appendAdpulseClickId: false })).toBe('https://example.com/offer?adpulse_click_id=existing&utm_source=newsletter&ap_variant=variant-b');
  });

  it('can preserve only explicit attribution params when raw query preservation is disabled', () => {
    expect(appendSmartLinkAttributionParams('https://example.com/offer', {
      utmSource: 'meta',
      rawParams: { custom_param: 'drop-me' },
      clickId: 'apc_123',
    }, { preserveQueryParams: false })).toBe('https://example.com/offer?utm_source=meta&adpulse_click_id=apc_123');
  });

  it('enforces allowed destination and image host lists with exact, wildcard, and suffix matches', () => {
    process.env.AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS = 'example.com,*.trusted.com,.assets.test';

    expect(assertAllowedSmartLinkDestinationUrl('https://example.com/checkout').hostname).toBe('example.com');
    expect(assertAllowedSmartLinkDestinationUrl('https://shop.trusted.com/checkout').hostname).toBe('shop.trusted.com');
    expect(assertAllowedSmartLinkImageUrl('https://cdn.assets.test/banner.png').hostname).toBe('cdn.assets.test');
    expect(() => assertAllowedSmartLinkDestinationUrl('https://trusted.com/checkout')).toThrow('CTA destination host is not allowed');
    expect(() => assertAllowedSmartLinkImageUrl('https://evil.test/banner.png')).toThrow('Image host is not allowed');
  });

  it('rejects private CTA hosts in production unless explicitly allowed', () => {
    process.env.NODE_ENV = 'production';

    expect(() => assertAllowedSmartLinkDestinationUrl('http://10.0.0.10/checkout')).toThrow(
      'CTA destination URL must not use a local or private host in production',
    );

    process.env.AD_PULSE_SMART_LINK_ALLOW_PRIVATE_DESTINATIONS = 'yes';

    expect(assertAllowedSmartLinkDestinationUrl('http://10.0.0.10/checkout').hostname).toBe('10.0.0.10');
  });

  it('identifies automated smart-link preview clients without flagging normal browsers', () => {
    expect(isLikelyAutomatedSmartLinkUserAgent(null)).toBe(false);
    expect(isLikelyAutomatedSmartLinkUserAgent('Mozilla/5.0 AppleWebKit Safari/605.1.15')).toBe(false);
    expect(isLikelyAutomatedSmartLinkUserAgent('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)')).toBe(true);
    expect(isLikelyAutomatedSmartLinkUserAgent('python-requests/2.31')).toBe(true);
  });

  it('selects weighted variants deterministically and handles empty variant sets', () => {
    const variants = [
      { id: 'control', trafficWeight: 1 },
      { id: 'winner', trafficWeight: 3 },
      { id: 'fallback', trafficWeight: 0 },
    ];

    expect(selectWeightedVariant([], 0.5)).toBeNull();
    expect(selectWeightedVariant(variants, 0)).toBe(variants[0]);
    expect(selectWeightedVariant(variants, 0.4)).toBe(variants[1]);
    expect(selectWeightedVariant(variants, 0.99)).toBe(variants[2]);
  });
});
