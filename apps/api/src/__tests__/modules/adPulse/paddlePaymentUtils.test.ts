import crypto from 'node:crypto';
import {
  parsePaddleMoneyAmount,
  resolvePaddleTransactionAmount,
  verifyPaddleWebhookSignature,
} from '../../../modules/adPulse/payments/paddlePaymentUtils';

function buildPaddleSignature(rawBody: string, secret: string, timestamp = '1712887200') {
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}:${rawBody}`).digest('hex');
  return `ts=${timestamp};h1=${signature}`;
}

describe('paddlePaymentUtils', () => {
  it('verifies Paddle webhook signatures over the timestamp and raw body', () => {
    const rawBody = JSON.stringify({ event_id: 'evt_1' });
    const signature = buildPaddleSignature(rawBody, 'webhook-secret');
    const nowMs = 1712887200 * 1000;

    expect(() => verifyPaddleWebhookSignature({ rawBody, signature, webhookSecret: 'webhook-secret', nowMs })).not.toThrow();
    expect(() => verifyPaddleWebhookSignature({ rawBody, signature: `${signature.slice(0, -2)}00`, webhookSecret: 'webhook-secret', nowMs })).toThrow('Invalid Paddle webhook signature');
    expect(() => verifyPaddleWebhookSignature({ rawBody: `${rawBody}\n`, signature, webhookSecret: 'webhook-secret', nowMs })).toThrow('Invalid Paddle webhook signature');
  });

  it('rejects stale or malformed Paddle webhook signature timestamps', () => {
    const rawBody = JSON.stringify({ event_id: 'evt_1' });
    const signature = buildPaddleSignature(rawBody, 'webhook-secret', '1712887200');

    expect(() => verifyPaddleWebhookSignature({ rawBody, signature, webhookSecret: 'webhook-secret', nowMs: 1712887200 * 1000 + 300001 })).toThrow('Paddle webhook signature timestamp is outside the allowed tolerance');
    expect(() => verifyPaddleWebhookSignature({ rawBody, signature: 'ts=not-a-number;h1=abc', webhookSecret: 'webhook-secret', nowMs: 1712887200 * 1000 })).toThrow('Invalid Paddle webhook signature timestamp');
  });

  it('normalizes Paddle minor-unit amounts without dividing zero-decimal currencies', () => {
    expect(parsePaddleMoneyAmount('1299', 'USD')?.toString()).toBe('12.99');
    expect(parsePaddleMoneyAmount(1299, 'EUR')?.toString()).toBe('12.99');
    expect(parsePaddleMoneyAmount('500', 'JPY')?.toString()).toBe('500');
    expect(parsePaddleMoneyAmount('not-money', 'USD')).toBeNull();
  });

  it('reads transaction totals from the current and fallback Paddle shapes', () => {
    expect(resolvePaddleTransactionAmount({ currency_code: 'USD', details: { totals: { total: '2500' } } })?.toString()).toBe('25');
    expect(resolvePaddleTransactionAmount({ currency_code: 'USD', totals: { total: '1200' } })?.toString()).toBe('12');
    expect(resolvePaddleTransactionAmount({ currency_code: 'USD', details: { totals: { total: null } } })).toBeNull();
  });
});
