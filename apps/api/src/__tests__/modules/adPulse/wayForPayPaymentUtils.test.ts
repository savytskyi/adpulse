import crypto from 'node:crypto';
import {
  buildWayForPayPayerKey,
  buildWayForPayPaymentExternalId,
  buildWayForPayRefundExternalId,
  buildWayForPaySignature,
  hasWayForPayGrossPaymentStatus,
  hasWayForPayRefundState,
  normalizeWayForPayAmount,
  normalizeWayForPayCredentials,
  normalizeWayForPayEmail,
  normalizeWayForPayPhone,
  normalizeWayForPayTimestamp,
  resolveWayForPayOccurredAt,
  resolveWayForPayPaymentKind,
} from '../../../modules/adPulse/payments/wayForPayPaymentUtils';

describe('wayForPayPaymentUtils', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('normalizes required credentials and rejects blank inputs before storing secrets', () => {
    expect(normalizeWayForPayCredentials({ merchantAccount: ' merchant ', secretKey: ' secret ' })).toEqual({
      merchantAccount: 'merchant',
      secretKey: 'secret',
    });
    expect(normalizeWayForPayCredentials({ merchantAccount: 'm', secretKey: 's'.repeat(300) }).secretKey).toHaveLength(255);
    expect(() => normalizeWayForPayCredentials({ merchantAccount: ' ', secretKey: 'secret' })).toThrow('WayForPay merchant account is required');
    expect(() => normalizeWayForPayCredentials({ merchantAccount: 'merchant', secretKey: ' ' })).toThrow('WayForPay secret key is required');
  });

  it('builds WayForPay signatures from semicolon-delimited values including empty placeholders', () => {
    const parts = ['merchant', null, 'order-1', undefined, 14.99];
    const expected = crypto.createHmac('md5', 'secret').update('merchant;;order-1;;14.99', 'utf8').digest('hex');

    expect(buildWayForPaySignature('secret', parts)).toBe(expected);
  });

  it('normalizes payer contact fields, amounts, timestamps, and external ids', () => {
    expect(normalizeWayForPayEmail(' Buyer@Example.COM ')).toBe('buyer@example.com');
    expect(normalizeWayForPayEmail(' ')).toBeNull();
    expect(normalizeWayForPayEmail(null)).toBeNull();
    expect(normalizeWayForPayPhone(' +1 (555) 010-0200 ')).toBe('+15550100200');
    expect(normalizeWayForPayPhone(' ext. abc ')).toBeNull();
    expect(normalizeWayForPayAmount('14.99')).toBe(14.99);
    expect(normalizeWayForPayAmount('not-money')).toBeNull();
    expect(normalizeWayForPayTimestamp('1712887200')).toEqual(new Date('2024-04-12T02:00:00.000Z'));
    expect(normalizeWayForPayTimestamp(0)).toBeNull();
    expect(buildWayForPayPaymentExternalId('merchant', 'order-1')).toBe('merchant:order-1');
    expect(buildWayForPayRefundExternalId('merchant:order-1')).toBe('merchant:order-1:refund');
  });

  it('classifies statuses, occurrence dates, payment kind, and payer keys', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-15T12:00:00.000Z'));

    expect(hasWayForPayGrossPaymentStatus(' Approved ')).toBe(true);
    expect(hasWayForPayGrossPaymentStatus('Refund In Processing')).toBe(true);
    expect(hasWayForPayGrossPaymentStatus('Declined')).toBe(false);
    expect(hasWayForPayRefundState('Refunded / Voided')).toBe(false);
    expect(hasWayForPayRefundState('Approved')).toBe(false);
    expect(resolveWayForPayOccurredAt({ createdDate: '1712800800', processingDate: '1712887200' })).toEqual(new Date('2024-04-12T02:00:00.000Z'));
    expect(resolveWayForPayOccurredAt({ createdDate: '1712800800' })).toEqual(new Date('2024-04-11T02:00:00.000Z'));
    expect(resolveWayForPayOccurredAt({})).toEqual(new Date('2026-04-15T12:00:00.000Z'));
    expect(resolveWayForPayPaymentKind('Regular payment')).toBe('subscription');
    expect(resolveWayForPayPaymentKind('recurring payment')).toBe('subscription');
    expect(resolveWayForPayPaymentKind('purchase')).toBe('one_time');
    expect(buildWayForPayPayerKey({ externalCustomerId: ' customer-1 ', customerEmail: 'buyer@example.com', phone: '+1555', externalPaymentId: 'payment-1' })).toBe('external:customer-1');
    expect(buildWayForPayPayerKey({ customerEmail: ' Buyer@Example.COM ', phone: '+1555', externalPaymentId: 'payment-1' })).toBe('email:buyer@example.com');
    expect(buildWayForPayPayerKey({ phone: '+1 (555) 010-0200', externalPaymentId: 'payment-1' })).toBe('phone:+15550100200');
    expect(buildWayForPayPayerKey({ externalPaymentId: 'payment-1' })).toBe('payment:payment-1');
  });
});
