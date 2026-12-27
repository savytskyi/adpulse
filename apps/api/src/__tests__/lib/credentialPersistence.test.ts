import { matchesMobileWebhookEndpoint, storeMobileWebhookEndpoint } from '../../modules/adPulse/payments/paymentUtils';
import { paymentReportingPayload } from '../../modules/adPulse/events/reportingPayload';
import { redactOrganicSocialTokenPayload } from '../../modules/adPulse/organicSocial/tokenPayloadRedaction';
import { matchesOAuthState, storeOAuthState } from '../../utils/oauthState';
import { sameOriginProviderUrl } from '../../lib/providerUrl';

describe('credential persistence boundaries', () => {
  it('keeps reporting fields and excludes signatures, receipts, token payloads and signed URLs', () => {
    const payment = paymentReportingPayload({
      id: 'charge-1',
      client_secret: 'synthetic-client-secret',
      receipt_url: 'https://example.test/synthetic-receipt',
      customer: { id: 'customer-1', authorization: 'synthetic-auth' },
      balance_transaction: { fee: 100, currency: 'usd', cookie: 'synthetic-cookie' },
      landingUrl: '/pricing?signature=synthetic-hmac#synthetic-fragment',
      metadata: { credential: 'synthetic-metadata' },
    });
    expect(payment).toMatchObject({
      id: 'charge-1', customer: { id: 'customer-1' },
      balance_transaction: { fee: 100, currency: 'usd' }, landingUrl: '/pricing',
    });
    expect(JSON.stringify(payment)).not.toContain('synthetic-');

    const token = redactOrganicSocialTokenPayload({
      expires_in: 3600, token_type: 'Bearer', access_token: 'synthetic-access', error: 'synthetic-error',
      shortLived: { refreshToken: 'synthetic-refresh', cookie: 'synthetic-cookie' },
    });
    expect(token).toMatchObject({ expires_in: 3600, token_type: 'bearer' });
    expect(JSON.stringify(token)).not.toContain('synthetic-');
  });

  it('accepts legacy OAuth states and verifies new states without storing their plaintext', () => {
    const state = 'synthetic-oauth-state';
    const stored = storeOAuthState(state);
    expect(stored).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(stored).not.toContain(state);
    expect(matchesOAuthState(stored, state)).toBe(true);
    expect(matchesOAuthState(stored, stored)).toBe(false);
    expect(matchesOAuthState(stored, 'different-state')).toBe(false);
    expect(matchesOAuthState(state, state)).toBe(true);
  });

  it('stores a digest for mobile payment endpoint credentials and accepts existing URLs', () => {
    const token = 'synthetic-webhook-token';
    const stored = storeMobileWebhookEndpoint(token);
    expect(stored).not.toContain(token);
    expect(matchesMobileWebhookEndpoint(stored, token)).toBe(true);
    expect(matchesMobileWebhookEndpoint(token, token)).toBe(true);
    expect(matchesMobileWebhookEndpoint(stored, stored)).toBe(false);
  });

  it('limits credentialed pagination to the expected HTTPS origin', () => {
    const base = 'https://graph.example.test/v1/accounts';
    expect(sameOriginProviderUrl('?cursor=page-2', base)).toBe(base + '?cursor=page-2');
    for (const url of ['//other.example.test/page', 'http://graph.example.test/page', 'https://user:pass@graph.example.test/page']) {
      expect(sameOriginProviderUrl(url, base)).toBeNull();
    }
  });
});
