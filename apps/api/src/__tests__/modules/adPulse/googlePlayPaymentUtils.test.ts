import {
  mapGooglePlayEventType,
  mapGooglePlayProductType,
  microsToAmount,
  parseGoogleDeveloperNotification,
  parseGooglePlayProductCatalog,
  readGooglePlayCatalogEntry,
} from '../../../modules/adPulse/payments/googlePlayPaymentUtils';

describe('googlePlayPaymentUtils', () => {
  it('parses Pub/Sub developer notifications while preserving the message id', () => {
    const notificationPayload = {
      packageName: 'com.adpulse.android',
      eventTimeMillis: '1712887200000',
      subscriptionNotification: {
        notificationType: 4,
        purchaseToken: 'purchase-token-1',
        subscriptionId: 'pro_monthly',
      },
    };

    expect(parseGoogleDeveloperNotification({
      message: {
        messageId: 'message-1',
        data: Buffer.from(JSON.stringify(notificationPayload)).toString('base64'),
      },
    })).toEqual({
      messageId: 'message-1',
      notification: notificationPayload,
    });

    expect(parseGoogleDeveloperNotification({ message: { messageId: 'message-2' } })).toEqual({
      messageId: 'message-2',
      notification: null,
    });
    expect(parseGoogleDeveloperNotification({ message: { messageId: 'message-3', data: 'not-json' } })).toEqual({
      messageId: 'message-3',
      notification: null,
    });
  });

  it('maps Google Play subscription, one-time, voided, and unknown notifications', () => {
    expect(mapGooglePlayEventType({ voidedPurchaseNotification: { orderId: 'GPA.1' } })).toBe('refund');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 1 } })).toBe('renewal');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 2 } })).toBe('renewal');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 7 } })).toBe('renewal');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 4 } })).toBe('purchase');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 12 } })).toBe('refund');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 3 } })).toBe('cancel');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 10 } })).toBe('cancel');
    expect(mapGooglePlayEventType({ subscriptionNotification: { notificationType: 13 } })).toBe('expire');
    expect(mapGooglePlayEventType({ oneTimeProductNotification: { notificationType: 1 } })).toBe('purchase');
    expect(mapGooglePlayEventType({ oneTimeProductNotification: { notificationType: 2 } })).toBeNull();
    expect(mapGooglePlayProductType({ subscriptionNotification: { notificationType: 4 } })).toBe('subscription');
    expect(mapGooglePlayProductType({ oneTimeProductNotification: { notificationType: 1 } })).toBe('one_time');
  });

  it('normalizes Google Play micros amounts and product catalog entries', () => {
    const catalog = parseGooglePlayProductCatalog(JSON.stringify({
      ' coins_100 ': { amount: 4.999, currency: ' usd ', label: ' 100 Coins ' },
      pro_monthly: { amount: 14.99, currency: 'EUR', label: ' ' },
    }));

    expect(microsToAmount('14990000')).toBe(14.99);
    expect(microsToAmount(1234567)).toBe(1.234567);
    expect(microsToAmount('not-money')).toBeNull();
    expect(microsToAmount(null)).toBeNull();
    expect(catalog).toEqual({
      coins_100: { amount: 4.999, currency: 'usd', label: '100 Coins' },
      pro_monthly: { amount: 14.99, currency: 'EUR' },
    });
    expect(parseGooglePlayProductCatalog(null)).toEqual({});
    expect(readGooglePlayCatalogEntry(catalog, ' coins_100 ')).toEqual({ amount: 4.999, currency: 'usd', label: '100 Coins' });
    expect(readGooglePlayCatalogEntry(catalog, 'missing')).toBeNull();
    expect(readGooglePlayCatalogEntry(null, 'coins_100')).toBeNull();
  });

  it('rejects malformed Google Play product catalogs before storing integration metadata', () => {
    expect(() => parseGooglePlayProductCatalog('not-json')).toThrow();
    expect(() => parseGooglePlayProductCatalog('[]')).toThrow('must be a JSON object keyed by product id');
    expect(() => parseGooglePlayProductCatalog(JSON.stringify({ coins_100: { amount: 0, currency: 'USD' } }))).toThrow('invalid catalog entry for coins_100');
    expect(() => parseGooglePlayProductCatalog(JSON.stringify({ coins_100: { amount: 4.99 } }))).toThrow('invalid catalog entry for coins_100');
    expect(() => parseGooglePlayProductCatalog(JSON.stringify({ coins_100: '4.99' }))).toThrow('invalid catalog entry for coins_100');
  });
});
