import { generateKeyPairSync } from 'crypto';
import jwt from 'jsonwebtoken';
import {
  buildAppleRefundId,
  mapAppleNotificationEventType,
  mapAppleProductType,
  normalizeAppleAmount,
  resolveAppleOccurredAt,
  resolveAppleRevocationOccurredAt,
  verifyAndDecodeSignedPayload,
} from '../../../modules/adPulse/payments/appleIapPaymentUtils';

const appleKeys = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});

function base64UrlJson(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('appleIapPaymentUtils', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAppleJwsPublicKey = process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM = appleKeys.publicKey;
  });

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }

    if (originalAppleJwsPublicKey === undefined) {
      delete process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM;
    } else {
      process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM = originalAppleJwsPublicKey;
    }
  });

  it('verifies ES256 Apple signed payloads with the configured non-production key', () => {
    const signedPayload = jwt.sign({ transactionId: 'txn-1', productId: 'pro_monthly' }, appleKeys.privateKey, {
      algorithm: 'ES256',
      noTimestamp: true,
    });

    expect(verifyAndDecodeSignedPayload<{ transactionId: string; productId: string }>(signedPayload)).toEqual({
      transactionId: 'txn-1',
      productId: 'pro_monthly',
    });
  });

  it('returns null for missing, malformed, unsigned, or production payloads without a certificate chain', () => {
    const signedPayload = jwt.sign({ transactionId: 'txn-1' }, appleKeys.privateKey, {
      algorithm: 'ES256',
      noTimestamp: true,
    });
    const unsignedPayload = `${base64UrlJson({ alg: 'none' })}.${base64UrlJson({ transactionId: 'txn-1' })}.signature`;

    expect(verifyAndDecodeSignedPayload(null)).toBeNull();
    expect(verifyAndDecodeSignedPayload('not-a-jws')).toBeNull();
    expect(verifyAndDecodeSignedPayload(unsignedPayload)).toBeNull();

    process.env.NODE_ENV = 'production';
    expect(verifyAndDecodeSignedPayload(signedPayload)).toBeNull();
  });

  it('maps Apple notification and transaction signals to product payment events', () => {
    expect(mapAppleNotificationEventType({ notificationType: 'REFUND' }, null)).toBe('refund');
    expect(mapAppleNotificationEventType({ notificationType: 'REVOKE' }, null)).toBeNull();
    expect(mapAppleNotificationEventType({}, { revocationDate: '1712973600000' })).toBe('refund');
    expect(mapAppleNotificationEventType({ notificationType: 'DID_RENEW' }, null)).toBe('renewal');
    expect(mapAppleNotificationEventType({ notificationType: 'SUBSCRIBED', subtype: 'FREE_TRIAL' }, null)).toBe('trial_started');
    expect(mapAppleNotificationEventType({ notificationType: 'SUBSCRIBED', subtype: 'INITIAL_BUY' }, null)).toBe('purchase');
    expect(mapAppleNotificationEventType({ notificationType: 'DID_CHANGE_RENEWAL_STATUS' }, null)).toBe('cancel');
    expect(mapAppleNotificationEventType({ notificationType: 'DID_FAIL_TO_RENEW' }, null)).toBe('cancel');
    expect(mapAppleNotificationEventType({ notificationType: 'EXPIRED' }, null)).toBe('expire');
    expect(mapAppleNotificationEventType({}, { transactionReason: 'RENEWAL' })).toBe('renewal');
    expect(mapAppleNotificationEventType({}, { transactionId: 'txn-1' })).toBe('purchase');
    expect(mapAppleNotificationEventType({}, null)).toBeNull();
  });

  it('normalizes Apple product type, amount, occurrence dates, and refund ids', () => {
    const fallback = new Date('2026-04-15T12:00:00.000Z');

    expect(mapAppleProductType('Auto-Renewable Subscription')).toBe('subscription');
    expect(mapAppleProductType('Consumable')).toBe('one_time');
    expect(mapAppleProductType(null)).toBe('one_time');
    expect(normalizeAppleAmount(14990)?.toString()).toBe('14.99');
    expect(normalizeAppleAmount(Number.NaN)).toBeNull();
    expect(resolveAppleOccurredAt({ purchaseDate: '1712887200000', originalPurchaseDate: '1712800800000' }, fallback)).toEqual(new Date('2024-04-12T02:00:00.000Z'));
    expect(resolveAppleOccurredAt({ originalPurchaseDate: 1712800800000 }, fallback)).toEqual(new Date('2024-04-11T02:00:00.000Z'));
    expect(resolveAppleOccurredAt({ purchaseDate: 'invalid' }, fallback)).toBe(fallback);
    expect(resolveAppleRevocationOccurredAt({ revocationDate: 1712973600000 }, fallback)).toEqual(new Date('2024-04-13T02:00:00.000Z'));
    expect(resolveAppleRevocationOccurredAt({}, fallback)).toBe(fallback);
    expect(buildAppleRefundId({ transactionId: 'txn-1', revocationDate: 1712973600000 })).toBe('apple-refund:txn-1');
    expect(buildAppleRefundId({ transactionId: 'txn-1' })).toBe('apple-refund:txn-1');
    expect(buildAppleRefundId({})).toBeNull();
  });
});
