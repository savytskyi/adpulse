import { buildPaymentAttributionTouch } from '../../../modules/adPulse/payments/paymentAttributionUtils';

describe('paymentAttributionUtils', () => {
  it('extracts checkout attribution from metadata and landing URLs without keeping unrelated query params', () => {
    const touch = buildPaymentAttributionTouch({
      sourceType: 'checkout_context',
      sourcePlatform: 'web',
      metadataRecords: [{
        utmSource: 'google',
        landing_referrer: 'https://www.google.com/search?q=growth',
        landing_url: 'https://store.example/products/course?utm_medium=cpc&utm_campaign=launch&gclid=gclid-1&ad_id=ad-1&email=buyer%40example.com',
      }],
      metadata: { provider: 'stripe' },
    });

    expect(touch).toEqual(expect.objectContaining({
      sourceType: 'checkout_context',
      sourcePlatform: 'web',
      source: 'google',
      medium: 'cpc',
      campaign: 'launch',
      referrer: 'https://www.google.com/search?q=growth',
      landingPath: '/products/course',
      landingUrl: 'https://store.example/products/course?utm_medium=cpc&utm_campaign=launch&gclid=gclid-1&ad_id=ad-1&email=buyer%40example.com',
      gclid: 'gclid-1',
      adId: 'ad-1',
      metadata: { provider: 'stripe' },
    }));
    expect(touch?.rawParams).toEqual(expect.objectContaining({
      utmSource: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'launch',
      gclid: 'gclid-1',
      ad_id: 'ad-1',
    }));
    expect(touch?.rawParams).toEqual(expect.not.objectContaining({
      email: 'buyer@example.com',
    }));
  });

  it('infers source from click ids and referrers when explicit UTM source is missing', () => {
    expect(buildPaymentAttributionTouch({
      sourceType: 'checkout_context',
      landingUrl: '/checkout?fbclid=fb-1&utm_campaign=retargeting',
    })).toEqual(expect.objectContaining({
      source: 'facebook',
      fbclid: 'fb-1',
      campaign: 'retargeting',
    }));

    expect(buildPaymentAttributionTouch({
      sourceType: 'checkout_context',
      landingUrl: '/products/course',
      referrer: 'https://instagram.com/stories/example',
    })).toEqual(expect.objectContaining({
      source: 'instagram',
      referrer: 'https://instagram.com/stories/example',
    }));
  });

  it('does not create empty direct touches for unhelpful root landing pages', () => {
    expect(buildPaymentAttributionTouch({
      sourceType: 'checkout_context',
      landingUrl: '/',
    })).toBeNull();

    expect(buildPaymentAttributionTouch({
      sourceType: 'checkout_context',
      landingUrl: 'https://store.example/',
    })).toBeNull();
  });

  it('keeps non-root landing pages as attribution hints even without UTMs', () => {
    expect(buildPaymentAttributionTouch({
      sourceType: 'checkout_context',
      landingUrl: '/pages/spring-drop',
    })).toEqual(expect.objectContaining({
      landingPath: '/pages/spring-drop',
      landingUrl: '/pages/spring-drop',
    }));
  });

  it('keeps AdPulse click ids as meaningful checkout attribution even without UTMs', () => {
    expect(buildPaymentAttributionTouch({
      sourceType: 'checkout_context',
      metadataRecords: [{ adpulse_click_id: 'apc_123' }],
    })).toEqual(expect.objectContaining({
      rawParams: expect.objectContaining({
        adpulse_click_id: 'apc_123',
        clickId: 'apc_123',
      }),
    }));
  });
});
