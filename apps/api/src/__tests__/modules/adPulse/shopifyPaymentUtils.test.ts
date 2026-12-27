import crypto from 'node:crypto';
import {
  normalizeShopifyShopDomain,
  parseShopifyAmount,
  resolvePrimaryShopifyLineItem,
  resolveShopifyCustomerEmail,
  resolveShopifyCustomerId,
  resolveShopifyCustomerName,
  resolveShopifyCustomerPhone,
  resolveShopifyOrderAttributionTouch,
  resolveShopifyOrderAmount,
  resolveShopifyOrderCurrency,
  resolveShopifyRefundAmount,
  resolveShopifyRefundCurrency,
  resolveShopifyRefundExternalId,
  verifyShopifyOAuthHmac,
  verifyShopifyWebhookHmac,
  type ShopifyOAuthInput,
} from '../../../modules/adPulse/payments/shopifyPaymentUtils';

function buildOAuthHmac(input: Record<string, string | number | null | undefined>, secret: string) {
  const message = Object.entries(input)
    .filter(([key, value]) => key !== 'hmac' && key !== 'signature' && value !== undefined && value !== null && value !== '')
    .map(([key, value]) => [key, String(value)] as const)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

function buildWebhookHmac(rawBody: string, secret: string) {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
}

describe('shopifyPaymentUtils', () => {
  it('normalizes Shopify store domains and rejects non-Shopify hosts', () => {
    expect(normalizeShopifyShopDomain(' Demo-Store ')).toBe('demo-store.myshopify.com');
    expect(normalizeShopifyShopDomain('https://DEMO-store.myshopify.com/admin/orders')).toBe('demo-store.myshopify.com');

    expect(() => normalizeShopifyShopDomain('')).toThrow('Shopify store is required');
    expect(() => normalizeShopifyShopDomain('example.com')).toThrow('Enter the store myshopify.com domain');
    expect(() => normalizeShopifyShopDomain('-bad.myshopify.com')).toThrow('Enter the store myshopify.com domain');
  });

  it('verifies OAuth signatures from sorted params and webhook signatures over the exact raw body', () => {
    const oauthParams = {
      code: 'code-1',
      state: 'state-1',
      shop: 'demo.myshopify.com',
      timestamp: '1712887200',
      platform: 'shopify',
      host: '',
    } satisfies Omit<ShopifyOAuthInput, 'hmac'>;
    const hmac = buildOAuthHmac(oauthParams, 'client-secret').toUpperCase();
    const rawBody = JSON.stringify({ id: 1001, total_price: '149.99' });
    const signature = buildWebhookHmac(rawBody, 'client-secret');

    expect(() => verifyShopifyOAuthHmac({ ...oauthParams, hmac }, 'client-secret')).not.toThrow();
    expect(() => verifyShopifyOAuthHmac({ ...oauthParams, hmac: `${hmac.slice(0, -2)}00` }, 'client-secret')).toThrow('Invalid Shopify OAuth signature');
    expect(() => verifyShopifyWebhookHmac(rawBody, signature, 'client-secret')).not.toThrow();
    expect(() => verifyShopifyWebhookHmac(`${rawBody}\n`, signature, 'client-secret')).toThrow('Invalid Shopify webhook signature');
  });

  it('resolves Shopify order money and customer fields from primary and fallback payload shapes', () => {
    const order = {
      id: 1001,
      currency: 'usd',
      total_price: '120.555',
      total_price_set: { shop_money: { amount: '149.994', currency_code: 'eur' } },
      email: 'order@example.com',
      contact_email: 'contact@example.com',
      phone: '+1 555 0100',
      customer: { id: 501, email: 'customer@example.com', phone: '+1 555 0200', first_name: 'Ada', last_name: 'Lovelace' },
      billing_address: { name: 'Billing Buyer', phone: '+1 555 0300' },
      shipping_address: { first_name: 'Shipping', last_name: 'Buyer', phone: '+1 555 0400' },
      line_items: [{ id: 1, title: 'Growth Course' }],
    };

    expect(parseShopifyAmount('12.345')?.toString()).toBe('12.345');
    expect(parseShopifyAmount('not-money')).toBeNull();
    expect(resolveShopifyOrderAmount(order)?.toString()).toBe('149.994');
    expect(resolveShopifyOrderCurrency(order)).toBe('EUR');
    expect(resolveShopifyCustomerEmail(order)).toBe('order@example.com');
    expect(resolveShopifyCustomerPhone(order)).toBe('+1 555 0100');
    expect(resolveShopifyCustomerName(order)).toBe('Ada Lovelace');
    expect(resolveShopifyCustomerId(order)).toBe('501');
    expect(resolvePrimaryShopifyLineItem(order)).toEqual({ id: 1, title: 'Growth Course' });

    expect(resolveShopifyOrderAmount({ current_total_price: '15.50' })).toBeNull();
    expect(resolveShopifyCustomerName({ billing_address: { first_name: 'Grace', last_name: 'Hopper' } })).toBe('Grace Hopper');
    expect(resolveShopifyCustomerName({ shipping_address: { name: 'Shipping Buyer' } })).toBe('Shipping Buyer');
    expect(resolvePrimaryShopifyLineItem({ line_items: [] })).toBeNull();
  });

  it('resolves Shopify refund ids, amounts, and currencies across transaction and adjustment shapes', () => {
    expect(resolveShopifyRefundExternalId({ id: 7001 }, 1001)).toBe('1001:7001');
    expect(resolveShopifyRefundExternalId({ admin_graphql_api_id: 'gid://shopify/Refund/7002' }, null)).toBe('gid://shopify/Refund/7002');
    expect(resolveShopifyRefundExternalId({}, 1001)).toBeNull();
    expect(resolveShopifyRefundAmount({
      transactions: [
        { kind: 'sale', status: 'success', amount: '999.00', currency: 'USD' },
        { kind: 'refund', status: 'failure', amount: '25.00', currency: 'USD' },
        { kind: 'refund', status: 'success', amount: '-20.12', currency: 'USD' },
        { status: 'success', amount: '4.50', currency: 'USD' },
      ],
      refund_line_items: [{ subtotal: '999.00', total_tax: '999.00' }],
    }).toString()).toBe('20.12');
    expect(resolveShopifyRefundAmount({
      refund_line_items: [
        {
          subtotal_set: { shop_money: { amount: '12.00', currency_code: 'USD' } },
          total_tax: '1.25',
        },
      ],
      order_adjustments: [
        { amount_set: { shop_money: { amount: '-2.50', currency_code: 'USD' } } },
        { amount: '-1.25' },
      ],
    }).toString()).toBe('0');
    expect(resolveShopifyRefundAmount({ transactions: [{ kind: 'refund', status: 'failure', amount: '20.00' }] }).toString()).toBe('0');
    expect(resolveShopifyRefundCurrency({ transactions: [{ kind: 'refund', currency: 'eur' }] }, { currency: 'USD' })).toBe('EUR');
    expect(resolveShopifyRefundCurrency({}, { presentment_currency: 'cad' })).toBeNull();
  });

  it('builds checkout attribution from Shopify landing site, referrer, and note attributes', () => {
    const touch = resolveShopifyOrderAttributionTouch({
      id: 1001,
      source_name: 'web',
      landing_site: '/products/course?utm_source=google&utm_medium=cpc&gclid=gclid-1&email=buyer%40example.com',
      referring_site: 'https://www.google.com/search?q=course',
      note_attributes: [
        { name: 'utm_campaign', value: 'launch' },
        { name: 'ad_id', value: 'ad-1' },
      ],
    });

    expect(touch).toEqual(expect.objectContaining({
      sourceType: 'checkout_context',
      sourcePlatform: 'web',
      source: 'google',
      medium: 'cpc',
      campaign: 'launch',
      referrer: 'https://www.google.com/search?q=course',
      landingPath: '/products/course',
      landingUrl: '/products/course?utm_source=google&utm_medium=cpc&gclid=gclid-1&email=buyer%40example.com',
      gclid: 'gclid-1',
      adId: 'ad-1',
      metadata: expect.objectContaining({
        provider: 'shopify',
        shopifyOrderId: '1001',
        sourceName: 'web',
      }),
    }));
    expect(touch?.rawParams).toEqual(expect.not.objectContaining({
      email: 'buyer@example.com',
    }));
  });
});
