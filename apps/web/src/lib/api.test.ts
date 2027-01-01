import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE_URL, adPulseApi, audienceApi, authApi, registerApiTokenRefresh, registerApiWorkspaceIdProvider, resolveApiBaseUrl, settingsApi, workspaceApi } from './api';

import { reportResponses } from '../test/reportResponses';

const fetchMock = vi.fn();

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
  });
}

function textResponse(body: string, init: ResponseInit = {}) {
  return new Response(body, {
    status: init.status ?? 500,
    headers: {
      'content-type': 'text/plain',
      ...(init.headers || {}),
    },
  });
}

const paymentSummary = { grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, refundCount: 0 };
const paymentsReport = {
  startDate: '2026-04-10', endDate: '2026-04-12', currency: 'USD', summary: paymentSummary,
  points: [], providerBreakdown: [], sourceBreakdown: [], insights: [], comparison: null,
};
const audienceGrowthReport = {
  dateFrom: '2026-04-10', dateTo: '2026-04-12', audienceMetric: 'growth', currency: 'USD',
  series: [], sources: { spend: [], audience: [], payments: [] },
};
const integrationSelection = [{
  id: 'account-1', name: 'Account', externalAccountId: 'external-1', isSelected: true, timezone: null, currency: 'USD',
}];

function successfulResponse(path: string) {
  const pathname = path.split('?')[0];
  if (pathname === '/auth/logout') return new Response(null, { status: 204 });
  if (pathname === '/auth/refresh') return jsonResponse({ access: 'new-access-token' });
  if (pathname === '/ad-pulse/reporting/payments') return jsonResponse(paymentsReport);
  if (pathname === '/ad-pulse/reporting/audience-growth-vs-spend') return jsonResponse(audienceGrowthReport);
  if (pathname in reportResponses) return jsonResponse(reportResponses[pathname as keyof typeof reportResponses]);
  if (pathname.endsWith('/accounts/select')) return jsonResponse(integrationSelection);
  return jsonResponse({ ok: true });
}

function expectJsonRequest(
  callIndex: number,
  {
    path,
    method = 'GET',
    token,
    workspaceId,
    body,
  }: {
    path: string;
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    token?: string;
    workspaceId?: string;
    body?: unknown;
  },
) {
  const [url, init] = fetchMock.mock.calls[callIndex] ?? [];

  expect(url).toBe(`${API_BASE_URL}${path}`);
  expect(init.method).toBe(method);
  expect(init.headers).toEqual({
    'Content-Type': 'application/json',
    'X-Client-App': 'frontend',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(workspaceId ? { 'X-Ad-Pulse-Workspace-Id': workspaceId } : {}),
  });
  expect(init.cache).toBe(method === 'GET' ? 'no-store' : undefined);
  expect(init.credentials).toBe('include');

  if (body === undefined) {
    expect(init.body).toBeUndefined();
    return;
  }

  expect(JSON.parse(String(init.body))).toEqual(body);
}

describe('api clients', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    registerApiTokenRefresh(null);
    registerApiWorkspaceIdProvider(null);
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    registerApiTokenRefresh(null);
    registerApiWorkspaceIdProvider(null);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('resolveApiBaseUrl', () => {
    it('prefers the configured API base URL', () => {
      vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com/root/');
      vi.stubEnv('MODE', 'production');

      expect(resolveApiBaseUrl({ hostname: 'app.example.com' } as Location)).toBe('https://api.example.com/root');
    });

    it('allows the localhost fallback during local development', () => {
      vi.stubEnv('VITE_API_BASE_URL', '');
      vi.stubEnv('MODE', 'development');

      expect(resolveApiBaseUrl({ hostname: 'localhost' } as Location)).toBe('http://localhost:3000/api');
    });

    it('fails closed outside local development when the API base URL is missing', () => {
      vi.stubEnv('VITE_API_BASE_URL', '');
      vi.stubEnv('MODE', 'production');

      expect(() => resolveApiBaseUrl({ hostname: 'app.example.com' } as Location)).toThrow(
        'VITE_API_BASE_URL must be configured outside local development.',
      );
    });
  });

  it('encodes public Smart Link page slugs in request paths', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        page: { id: 'page-1', name: 'Spring sale', slug: 'spring-sale', publicUrl: 'https://pages.example/p/spring-sale' },
        selectedVariant: { id: 'variant-1', name: 'Original', content: [], ctas: [] },
        tracking: null, visit: null,
      }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await adPulseApi.renderPublicSmartLinkPage('spring sale/launch?x=1', {
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      selectedVariantId: null,
      currentUrl: 'https://pages.example/p/spring%20sale',
      referrer: null,
    });
    await adPulseApi.recordPublicSmartLinkPageEvent('spring sale/launch?x=1', {
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      eventName: 'ADPULSE_CTA_CLICK',
      metadata: { ctaId: 'cta-1' },
    });

    expectJsonRequest(0, {
      path: '/ad-pulse/public/pages/spring%20sale%2Flaunch%3Fx%3D1/render',
      method: 'POST',
      body: {
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        selectedVariantId: null,
        currentUrl: 'https://pages.example/p/spring%20sale',
        referrer: null,
      },
    });
    expectJsonRequest(1, {
      path: '/ad-pulse/public/pages/spring%20sale%2Flaunch%3Fx%3D1/events',
      method: 'POST',
      body: {
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        eventName: 'ADPULSE_CTA_CLICK',
        metadata: { ctaId: 'cta-1' },
      },
    });
  });

  it('distinguishes an empty success from a JSON response', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(adPulseApi.getReportSummary('token-1')).rejects.toThrow('Expected a JSON response body');
    fetchMock.mockResolvedValueOnce(jsonResponse({ summary: null }));
    await expect(authApi.logout('token-1')).rejects.toThrow('Expected an empty response body');
  });

  it.each([
    {
      label: 'login',
      call: () => authApi.login('user@example.com', 'secret'),
      path: '/auth/login',
      method: 'POST' as const,
      body: { email: 'user@example.com', password: 'secret' },
    },
    {
      label: 'login with attribution',
      call: () => authApi.login('user@example.com', 'secret', { source: 'google', gclid: 'gclid-123' } as never, {
        firstTouch: { source: 'google', gclid: 'gclid-123' },
        latestTouch: { source: 'facebook', fbclid: 'fb-1' },
        touches: [{ source: 'google', gclid: 'gclid-123' }, { source: 'facebook', fbclid: 'fb-1' }],
      } as never),
      path: '/auth/login',
      method: 'POST' as const,
      body: {
        email: 'user@example.com',
        password: 'secret',
        attribution: { source: 'google', gclid: 'gclid-123' },
        attributionContext: {
          firstTouch: { source: 'google', gclid: 'gclid-123' },
          latestTouch: { source: 'facebook', fbclid: 'fb-1' },
          touches: [{ source: 'google', gclid: 'gclid-123' }, { source: 'facebook', fbclid: 'fb-1' }],
        },
      },
    },
    {
      label: 'register',
      call: () => authApi.register('Example User', 'user@example.com', 'secret'),
      path: '/auth/register',
      method: 'POST' as const,
      body: { name: 'Example User', email: 'user@example.com', password: 'secret' },
    },
    {
      label: 'register with attribution',
      call: () => authApi.registerWithAttribution('Example User', 'user@example.com', 'secret', { source: 'google' } as never),
      path: '/auth/register',
      method: 'POST' as const,
      body: { name: 'Example User', email: 'user@example.com', password: 'secret', attribution: { source: 'google' } },
    },
    {
      label: 'google social login',
      call: () => authApi.socialLogin('google', 'google-id-token', undefined, { source: 'google' } as never),
      path: '/auth/google',
      method: 'POST' as const,
      body: { authToken: 'google-id-token', attribution: { source: 'google' } },
    },
    {
      label: 'apple social login',
      call: () => authApi.socialLogin('apple', 'apple-id-token', 'Apple User', null, {
        firstTouch: null,
        latestTouch: null,
        touches: [],
      }),
      path: '/auth/apple',
      method: 'POST' as const,
      body: {
        authToken: 'apple-id-token',
        name: 'Apple User',
        attributionContext: {
          firstTouch: null,
          latestTouch: null,
          touches: [],
        },
      },
    },
    {
      label: 'refresh token',
      call: () => authApi.refresh(),
      path: '/auth/refresh',
      method: 'POST' as const,
    },
    {
      label: 'logout',
      call: () => authApi.logout('token-1'),
      path: '/auth/logout',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'load profile',
      call: () => authApi.getProfile('token-1'),
      path: '/users/me',
      token: 'token-1',
    },
    {
      label: 'load email verification status',
      call: () => authApi.getEmailVerificationStatus('token-1'),
      path: '/auth/email-verification-status',
      token: 'token-1',
    },
    {
      label: 'resend verification email',
      call: () => authApi.resendVerificationEmail('token-1'),
      path: '/auth/resend-verification',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'request password reset',
      call: () => authApi.requestPasswordReset('user@example.com'),
      path: '/auth/password-reset',
      method: 'POST' as const,
      body: { email: 'user@example.com' },
    },
    {
      label: 'confirm password reset',
      call: () => authApi.confirmPasswordReset('uid-1', 'token-2', 'secret'),
      path: '/auth/password-reset/confirm/uid-1/token-2',
      method: 'POST' as const,
      body: { password: 'secret' },
    },
    {
      label: 'load change marker campaigns',
      call: () => adPulseApi.listChangeMarkerCampaigns('token-1'),
      path: '/ad-pulse/changes/campaigns',
      token: 'token-1',
    },
    {
      label: 'create change marker',
      call: () => adPulseApi.createChangeMarker('token-1', {
        accountId: 'account-1',
        platform: 'meta',
        campaignId: 'campaign-1',
        date: '2026-04-12',
        type: 'changed_offer',
        note: 'Updated CTA',
      }),
      path: '/ad-pulse/changes',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        accountId: 'account-1',
        platform: 'meta',
        campaignId: 'campaign-1',
        date: '2026-04-12',
        type: 'changed_offer',
        note: 'Updated CTA',
      },
    },
    {
      label: 'update change marker',
      call: () => adPulseApi.updateChangeMarker('token-1', 'marker-1', { note: 'Updated note' }),
      path: '/ad-pulse/changes/marker-1',
      method: 'PATCH' as const,
      token: 'token-1',
      body: { note: 'Updated note' },
    },
    {
      label: 'load integrations',
      call: () => adPulseApi.getIntegrations('token-1'),
      path: '/ad-pulse/integrations',
      token: 'token-1',
    },
    {
      label: 'load payment integrations overview',
      call: () => adPulseApi.getPaymentConnectionsOverview('token-1'),
      path: '/ad-pulse/integrations/payments/overview',
      token: 'token-1',
    },
    {
      label: 'load messaging integrations overview',
      call: () => adPulseApi.getMessagingIntegrationsOverview('token-1'),
      path: '/ad-pulse/integrations/messaging/overview',
      token: 'token-1',
    },
    {
      label: 'disconnect a messaging provider',
      call: () => adPulseApi.disconnectMessagingProvider('token-1', 'whatsapp_business_messaging'),
      path: '/ad-pulse/integrations/messaging/whatsapp_business_messaging/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'load attribution integrations overview',
      call: () => adPulseApi.getAttributionConnectionsOverview('token-1'),
      path: '/ad-pulse/integrations/attribution/overview',
      token: 'token-1',
    },
    {
      label: 'load conversation summary',
      call: () => adPulseApi.getConversationSummary('token-1'),
      path: '/ad-pulse/conversations/summary',
      token: 'token-1',
    },
    {
      label: 'load conversation events',
      call: () => adPulseApi.getConversationEvents('token-1', 25),
      path: '/ad-pulse/conversations/events?limit=25',
      token: 'token-1',
    },
    {
      label: 'load conversation timeline',
      call: () => adPulseApi.getConversationTimeline('token-1', 'person-1'),
      path: '/ad-pulse/conversations/timeline?personId=person-1',
      token: 'token-1',
    },
    {
      label: 'connect AppsFlyer attribution',
      call: () => adPulseApi.connectAttributionProvider('token-1', 'appsflyer', {
        accountName: 'Main AppsFlyer workspace',
        apiToken: 'api-token-1234567890',
        webhookSecret: 'webhook-secret',
        apps: [
          {
            externalAppId: 'pulse-ios',
            name: 'Pulse iOS',
            appPlatform: 'ios',
            bundleId: 'com.adpulse.ios',
            currency: 'USD',
          },
        ],
      }),
      path: '/ad-pulse/integrations/attribution/appsflyer/connect',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        accountName: 'Main AppsFlyer workspace',
        apiToken: 'api-token-1234567890',
        webhookSecret: 'webhook-secret',
        apps: [
          {
            externalAppId: 'pulse-ios',
            name: 'Pulse iOS',
            appPlatform: 'ios',
            bundleId: 'com.adpulse.ios',
            currency: 'USD',
          },
        ],
      },
    },
    {
      label: 'sync AppsFlyer attribution',
      call: () => adPulseApi.syncAttributionProvider('token-1', 'appsflyer', {
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        pullEvents: true,
        pullCohorts: true,
      }),
      path: '/ad-pulse/integrations/attribution/appsflyer/sync',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        pullEvents: true,
        pullCohorts: true,
      },
    },
    {
      label: 'disconnect AppsFlyer attribution',
      call: () => adPulseApi.disconnectAttributionProvider('token-1', 'appsflyer'),
      path: '/ad-pulse/integrations/attribution/appsflyer/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'connect Stripe payments',
      call: () => adPulseApi.connectStripePayments('token-1', 'rk_test_12345678901234567890'),
      path: '/ad-pulse/integrations/payments/stripe/connect',
      method: 'POST' as const,
      token: 'token-1',
      body: { apiKey: 'rk_test_12345678901234567890' },
    },
    {
      label: 'connect Apple App Store payments',
      call: () => adPulseApi.connectAppleIapPayments('token-1', {
        appName: 'Pulse iOS',
        bundleId: 'com.adpulse.ios',
        appAppleId: '123456789',
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
        webhookSecret: 'apple-webhook-secret',
        environment: 'production',
      }),
      path: '/ad-pulse/integrations/payments/apple-iap/connect',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        appName: 'Pulse iOS',
        bundleId: 'com.adpulse.ios',
        appAppleId: '123456789',
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
        webhookSecret: 'apple-webhook-secret',
        environment: 'production',
      },
    },
    {
      label: 'connect Google Play payments',
      call: () => adPulseApi.connectGooglePlayPayments('token-1', {
        appName: 'Pulse Android',
        packageName: 'com.adpulse.android',
        serviceAccountJson: '{"client_email":"service@example.com","private_key":"-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"}',
        webhookSecret: 'google-webhook-secret',
        productCatalogJson: '{"coins_100":{"amount":4.99,"currency":"USD","label":"100 Coins"}}',
      }),
      path: '/ad-pulse/integrations/payments/google-play/connect',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        appName: 'Pulse Android',
        packageName: 'com.adpulse.android',
        serviceAccountJson: '{"client_email":"service@example.com","private_key":"-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"}',
        webhookSecret: 'google-webhook-secret',
        productCatalogJson: '{"coins_100":{"amount":4.99,"currency":"USD","label":"100 Coins"}}',
      },
    },
    {
      label: 'connect Paddle payments',
      call: () => adPulseApi.connectPaddlePayments('token-1', {
        apiKey: 'pdl_sandbox_1234567890',
        webhookSecret: 'paddle-webhook-secret',
        environment: 'sandbox',
      }),
      path: '/ad-pulse/integrations/payments/paddle/connect',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        apiKey: 'pdl_sandbox_1234567890',
        webhookSecret: 'paddle-webhook-secret',
        environment: 'sandbox',
      },
    },
    {
      label: 'sync Stripe payments',
      call: () => adPulseApi.syncStripePayments('token-1'),
      path: '/ad-pulse/integrations/payments/stripe/sync',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'start Shopify payments OAuth',
      call: () => adPulseApi.startShopifyPayments('token-1', {
        shop: 'mystore.myshopify.com',
        redirectUri: 'https://app.example.com/app/integrations?platform=shopify',
      }),
      path: '/ad-pulse/integrations/payments/shopify/start',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        shop: 'mystore.myshopify.com',
        redirectUri: 'https://app.example.com/app/integrations?platform=shopify',
      },
    },
    {
      label: 'complete Shopify payments OAuth',
      call: () => adPulseApi.completeShopifyPayments('token-1', {
        code: 'code-1',
        state: 'state-1',
        shop: 'mystore.myshopify.com',
        hmac: 'signed-hmac',
        platform: 'shopify',
        host: 'host-value',
        timestamp: '1712887200',
      }),
      path: '/ad-pulse/integrations/payments/shopify/complete',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        code: 'code-1',
        state: 'state-1',
        shop: 'mystore.myshopify.com',
        hmac: 'signed-hmac',
        platform: 'shopify',
        host: 'host-value',
        timestamp: '1712887200',
      },
    },
    {
      label: 'sync Shopify payments',
      call: () => adPulseApi.syncShopifyPayments('token-1'),
      path: '/ad-pulse/integrations/payments/shopify/sync',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'sync Paddle payments',
      call: () => adPulseApi.syncPaddlePayments('token-1'),
      path: '/ad-pulse/integrations/payments/paddle/sync',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'disconnect Stripe payments',
      call: () => adPulseApi.disconnectStripePayments('token-1'),
      path: '/ad-pulse/integrations/payments/stripe/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'disconnect Apple App Store payments',
      call: () => adPulseApi.disconnectAppleIapPayments('token-1'),
      path: '/ad-pulse/integrations/payments/apple-iap/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'disconnect Google Play payments',
      call: () => adPulseApi.disconnectGooglePlayPayments('token-1'),
      path: '/ad-pulse/integrations/payments/google-play/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'disconnect Shopify payments',
      call: () => adPulseApi.disconnectShopifyPayments('token-1'),
      path: '/ad-pulse/integrations/payments/shopify/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'disconnect Paddle payments',
      call: () => adPulseApi.disconnectPaddlePayments('token-1'),
      path: '/ad-pulse/integrations/payments/paddle/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'start integration',
      call: () => adPulseApi.startIntegration('token-1', 'meta', 'https://app.example.com/app/integrations?platform=meta'),
      path: '/ad-pulse/integrations/meta/connect/start',
      method: 'POST' as const,
      token: 'token-1',
      body: { redirectUri: 'https://app.example.com/app/integrations?platform=meta' },
    },
    {
      label: 'complete integration',
      call: () => adPulseApi.completeIntegration('token-1', 'meta', 'code-1', 'state-1', 'https://app.example.com/app/integrations?platform=meta'),
      path: '/ad-pulse/integrations/meta/connect/callback',
      method: 'POST' as const,
      token: 'token-1',
      body: { code: 'code-1', state: 'state-1', redirectUri: 'https://app.example.com/app/integrations?platform=meta' },
    },
    {
      label: 'disconnect integration',
      call: () => adPulseApi.disconnectIntegration('token-1', 'meta'),
      path: '/ad-pulse/integrations/meta/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'sync integration accounts',
      call: () => adPulseApi.syncIntegrationAccounts('token-1', 'meta'),
      path: '/ad-pulse/integrations/meta/accounts/sync',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'select integration accounts',
      call: () => adPulseApi.selectIntegrationAccounts('token-1', 'meta', ['account-1', 'account-2']),
      path: '/ad-pulse/integrations/meta/accounts/select',
      method: 'POST' as const,
      token: 'token-1',
      body: { accountIds: ['account-1', 'account-2'] },
    },
    {
      label: 'start Instagram audience connection',
      call: () => adPulseApi.startInstagramConnection('token-1'),
      path: '/ad-pulse/integrations/instagram/start',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'complete Instagram audience connection',
      call: () => adPulseApi.completeInstagramConnection('token-1', 'code-1', 'state-1'),
      path: '/ad-pulse/integrations/instagram/token',
      method: 'POST' as const,
      token: 'token-1',
      body: { code: 'code-1', state: 'state-1' },
    },
    {
      label: 'select Instagram sources',
      call: () => adPulseApi.selectInstagramSources('token-1', ['source-1', 'source-2']),
      path: '/ad-pulse/integrations/instagram/select',
      method: 'POST' as const,
      token: 'token-1',
      body: { connectionIds: ['source-1', 'source-2'] },
    },
    {
      label: 'sync Instagram audience history',
      call: () => adPulseApi.syncInstagram('token-1', 90),
      path: '/ad-pulse/integrations/instagram/sync',
      method: 'POST' as const,
      token: 'token-1',
      body: { days: 90 },
    },
    {
      label: 'disconnect Instagram sources',
      call: () => adPulseApi.disconnectInstagram('token-1'),
      path: '/ad-pulse/integrations/instagram/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'get organic social connections',
      call: () => adPulseApi.getOrganicSocialConnections('token-1', 'workspace-1'),
      path: '/ad-pulse/integrations/organic-social/overview',
      method: 'GET' as const,
      token: 'token-1',
      workspaceId: 'workspace-1',
    },
    {
      label: 'start X organic social connection',
      call: () => adPulseApi.startOrganicSocialConnection('token-1', 'x', 'workspace-1'),
      path: '/ad-pulse/integrations/organic-social/x/start',
      method: 'POST' as const,
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: {},
    },
    {
      label: 'complete Threads organic social connection',
      call: () => adPulseApi.completeOrganicSocialConnection('token-1', 'threads', 'code-1', 'state-1'),
      path: '/ad-pulse/integrations/organic-social/threads/token',
      method: 'POST' as const,
      token: 'token-1',
      body: { code: 'code-1', state: 'state-1' },
    },
    {
      label: 'disconnect Reddit organic social connection',
      call: () => adPulseApi.disconnectOrganicSocialConnection('token-1', 'reddit', 'workspace-1'),
      path: '/ad-pulse/integrations/organic-social/reddit/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: {},
    },
    {
      label: 'sync Reddit organic social metrics',
      call: () => adPulseApi.syncOrganicSocialConnection('token-1', 'reddit', 90, 'workspace-1'),
      path: '/ad-pulse/integrations/organic-social/reddit/sync',
      method: 'POST' as const,
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: { days: 90 },
    },
    {
      label: 'start Facebook Pages audience connection',
      call: () => adPulseApi.startFacebookPagesConnection('token-1'),
      path: '/ad-pulse/integrations/facebook-pages/start',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'complete Facebook Pages audience connection',
      call: () => adPulseApi.completeFacebookPagesConnection('token-1', 'code-1', 'state-1'),
      path: '/ad-pulse/integrations/facebook-pages/token',
      method: 'POST' as const,
      token: 'token-1',
      body: { code: 'code-1', state: 'state-1' },
    },
    {
      label: 'select Facebook Pages sources',
      call: () => adPulseApi.selectFacebookPages('token-1', ['page-1', 'page-2']),
      path: '/ad-pulse/integrations/facebook-pages/select',
      method: 'POST' as const,
      token: 'token-1',
      body: { connectionIds: ['page-1', 'page-2'] },
    },
    {
      label: 'sync Facebook Pages audience history',
      call: () => adPulseApi.syncFacebookPages('token-1', 90),
      path: '/ad-pulse/integrations/facebook-pages/sync',
      method: 'POST' as const,
      token: 'token-1',
      body: { days: 90 },
    },
    {
      label: 'disconnect Facebook Pages sources',
      call: () => adPulseApi.disconnectFacebookPages('token-1'),
      path: '/ad-pulse/integrations/facebook-pages/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'start Slack audience connection',
      call: () => adPulseApi.startSlackConnection('token-1'),
      path: '/ad-pulse/integrations/slack/start',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'complete Slack audience connection',
      call: () => adPulseApi.completeSlackConnection('token-1', 'code-1', 'state-1'),
      path: '/ad-pulse/integrations/slack/token',
      method: 'POST' as const,
      token: 'token-1',
      body: { code: 'code-1', state: 'state-1' },
    },
    {
      label: 'select Slack channels',
      call: () => adPulseApi.selectSlackChannels('token-1', ['channel-1', 'channel-2']),
      path: '/ad-pulse/integrations/slack/select',
      method: 'POST' as const,
      token: 'token-1',
      body: { connectionIds: ['channel-1', 'channel-2'] },
    },
    {
      label: 'sync Slack channels',
      call: () => adPulseApi.syncSlack('token-1'),
      path: '/ad-pulse/integrations/slack/sync',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'disconnect Slack channels',
      call: () => adPulseApi.disconnectSlack('token-1'),
      path: '/ad-pulse/integrations/slack/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'create Slack tracked link',
      call: () => adPulseApi.createSlackTrackedLink('token-1', {
        connectionId: 'channel-1',
        destinationUrl: 'https://example.com/checkout',
        source: 'instagram',
        campaign: 'launch',
        slackUserId: 'slack-user-1',
      }),
      path: '/ad-pulse/integrations/slack/tracked-link',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        connectionId: 'channel-1',
        destinationUrl: 'https://example.com/checkout',
        source: 'instagram',
        campaign: 'launch',
        slackUserId: 'slack-user-1',
      },
    },
    {
      label: 'start Discord audience connection',
      call: () => adPulseApi.startDiscordConnection('token-1'),
      path: '/ad-pulse/integrations/discord/start',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'complete Discord audience connection',
      call: () => adPulseApi.completeDiscordConnection('token-1', 'code-1', 'state-1'),
      path: '/ad-pulse/integrations/discord/token',
      method: 'POST' as const,
      token: 'token-1',
      body: { code: 'code-1', state: 'state-1' },
    },
    {
      label: 'select Discord servers',
      call: () => adPulseApi.selectDiscordServers('token-1', ['server-1', 'server-2']),
      path: '/ad-pulse/integrations/discord/select',
      method: 'POST' as const,
      token: 'token-1',
      body: { connectionIds: ['server-1', 'server-2'] },
    },
    {
      label: 'sync Discord servers',
      call: () => adPulseApi.syncDiscord('token-1'),
      path: '/ad-pulse/integrations/discord/sync',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'disconnect Discord servers',
      call: () => adPulseApi.disconnectDiscord('token-1'),
      path: '/ad-pulse/integrations/discord/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'create Discord tracked link',
      call: () => adPulseApi.createDiscordTrackedLink('token-1', {
        connectionId: 'server-1',
        destinationUrl: 'https://discord.gg/adpulse',
        source: 'instagram',
        campaign: 'launch',
        discordUserId: 'discord-user-1',
      }),
      path: '/ad-pulse/integrations/discord/tracked-link',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        connectionId: 'server-1',
        destinationUrl: 'https://discord.gg/adpulse',
        source: 'instagram',
        campaign: 'launch',
        discordUserId: 'discord-user-1',
      },
    },
    {
      label: 'start YouTube audience connection',
      call: () => adPulseApi.startYouTubeConnection('token-1'),
      path: '/ad-pulse/integrations/youtube/start',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'complete YouTube audience connection',
      call: () => adPulseApi.completeYouTubeConnection('token-1', 'code-1', 'state-1'),
      path: '/ad-pulse/integrations/youtube/token',
      method: 'POST' as const,
      token: 'token-1',
      body: { code: 'code-1', state: 'state-1' },
    },
    {
      label: 'select YouTube channels',
      call: () => adPulseApi.selectYouTubeChannels('token-1', ['channel-1', 'channel-2']),
      path: '/ad-pulse/integrations/youtube/select',
      method: 'POST' as const,
      token: 'token-1',
      body: { connectionIds: ['channel-1', 'channel-2'] },
    },
    {
      label: 'sync YouTube channels',
      call: () => adPulseApi.syncYouTube('token-1', 90),
      path: '/ad-pulse/integrations/youtube/sync',
      method: 'POST' as const,
      token: 'token-1',
      body: { days: 90 },
    },
    {
      label: 'disconnect YouTube channels',
      call: () => adPulseApi.disconnectYouTube('token-1'),
      path: '/ad-pulse/integrations/youtube/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'connect telegram',
      call: () => adPulseApi.connectTelegram('token-1'),
      path: '/ad-pulse/telegram/connect',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'load telegram tracking settings',
      call: () => adPulseApi.getTelegramTrackingSettings('token-1'),
      path: '/ad-pulse/telegram/settings',
      token: 'token-1',
    },
    {
      label: 'update telegram tracking settings',
      call: () => adPulseApi.updateTelegramTrackingSettings('token-1', { botUsername: '@workspace_growth_bot' }),
      path: '/ad-pulse/telegram/settings',
      method: 'PATCH' as const,
      token: 'token-1',
      body: { botUsername: '@workspace_growth_bot' },
    },
    {
      label: 'load telegram customer bot sender settings',
      call: () => adPulseApi.getTelegramCustomerBotSenderSettings('token-1'),
      path: '/ad-pulse/telegram/customer-bot-sender',
      token: 'token-1',
    },
    {
      label: 'update telegram customer bot sender settings',
      call: () => adPulseApi.updateTelegramCustomerBotSenderSettings('token-1', {
        botToken: '123456789:sender-bot-token',
        chatUsername: '@growthdaily',
      }),
      path: '/ad-pulse/telegram/customer-bot-sender',
      method: 'PATCH' as const,
      token: 'token-1',
      body: {
        botToken: '123456789:sender-bot-token',
        chatUsername: '@growthdaily',
      },
    },
    {
      label: 'send telegram customer bot sender test',
      call: () => adPulseApi.testTelegramCustomerBotSender('token-1'),
      path: '/ad-pulse/telegram/customer-bot-sender/test',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'disconnect telegram customer bot sender',
      call: () => adPulseApi.disconnectTelegramCustomerBotSender('token-1'),
      path: '/ad-pulse/telegram/customer-bot-sender/disconnect',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'connect telegram channel',
      call: () => adPulseApi.connectTelegramChannel('token-1', '@growthdaily'),
      path: '/ad-pulse/telegram/channels',
      method: 'POST' as const,
      token: 'token-1',
      body: { channelUsername: '@growthdaily' },
    },
    {
      label: 'list telegram tracked links',
      call: () => adPulseApi.getTelegramTrackedLinks('token-1'),
      path: '/ad-pulse/telegram/links',
      token: 'token-1',
    },
    {
      label: 'create telegram tracked link',
      call: () => adPulseApi.createTelegramTrackedLink('token-1', {
        telegramChatConnectionId: 'chat-1',
        destinationType: 'channel',
        source: 'instagram',
      }),
      path: '/ad-pulse/telegram/links',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        telegramChatConnectionId: 'chat-1',
        destinationType: 'channel',
        source: 'instagram',
      },
    },
    {
      label: 'update telegram tracked link',
      call: () => adPulseApi.updateTelegramTrackedLink('token-1', 'link-1', { isActive: false, campaign: 'spring' }),
      path: '/ad-pulse/telegram/links/link-1',
      method: 'PATCH' as const,
      token: 'token-1',
      body: { isActive: false, campaign: 'spring' },
    },
    {
      label: 'update telegram',
      call: () => adPulseApi.updateTelegram('token-1', true),
      path: '/ad-pulse/telegram',
      method: 'PATCH' as const,
      token: 'token-1',
      body: { isEnabled: true },
    },
    {
      label: 'send telegram test',
      call: () => adPulseApi.testTelegram('token-1'),
      path: '/ad-pulse/telegram/test',
      method: 'POST' as const,
      token: 'token-1',
    },
    {
      label: 'load telegram tracking report',
      call: () => adPulseApi.getTelegramTrackingReport('token-1', {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-02',
        chatConnectionIds: ['chat-1'],
        sources: ['instagram'],
        adPlatforms: ['meta'],
        aggregateChats: false,
      }),
      path: '/ad-pulse/reports/telegram?dateFrom=2026-04-01&dateTo=2026-04-02&chatConnectionIds=chat-1&sources=instagram&adPlatforms=meta&aggregateChats=false',
      token: 'token-1',
    },
    {
      label: 'load report config',
      call: () => adPulseApi.getReportConfig('token-1'),
      path: '/ad-pulse/reports/config',
      token: 'token-1',
    },
    {
      label: 'update report config without the config id',
      call: () => adPulseApi.updateReportConfig('token-1', {
        id: 'cfg-1',
        timezone: 'UTC',
        deliveryTime: '08:00',
        deliveryCadence: 'daily',
        deliveryWeekday: 1,
        reportPeriod: 'yesterday',
        comparisonMode: 'previousPeriod',
        includedPlatforms: ['meta', 'google'],
        includedAccountIds: ['account-1'],
        deliveryChannels: ['email', 'telegram'],
        isEnabled: true,
      }),
      path: '/ad-pulse/reports/config',
      method: 'PUT' as const,
      token: 'token-1',
      body: {
        timezone: 'UTC',
        deliveryTime: '08:00',
        deliveryCadence: 'daily',
        deliveryWeekday: 1,
        reportPeriod: 'yesterday',
        comparisonMode: 'previousPeriod',
        includedPlatforms: ['meta', 'google'],
        includedAccountIds: ['account-1'],
        deliveryChannels: ['email', 'telegram'],
        isEnabled: true,
      },
    },
    {
      label: 'load latest report',
      call: () => adPulseApi.getLatestReport('token-1'),
      path: '/ad-pulse/reports/latest',
      token: 'token-1',
    },
    {
      label: 'load a report run',
      call: () => adPulseApi.getReportRun('token-1', 'run-1'),
      path: '/ad-pulse/reports/run-1',
      token: 'token-1',
    },
    {
      label: 'list report runs',
      call: () => adPulseApi.listReportRuns('token-1'),
      path: '/ad-pulse/reports/runs',
      token: 'token-1',
    },
    {
      label: 'preview report',
      call: () => adPulseApi.previewReport('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }),
      path: '/ad-pulse/reports/preview',
      method: 'POST' as const,
      token: 'token-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12' },
    },
    {
      label: 'load report trend with comparison options',
      call: () => adPulseApi.getReportTrend('token-1', { startDate: '2026-04-10', endDate: '2026-04-12', includeComparison: true, comparisonMode: 'previousDay' }),
      path: '/ad-pulse/reports/trend',
      method: 'POST' as const,
      token: 'token-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12', includeComparison: true, comparisonMode: 'previousDay' },
    },
    {
      label: 'load report hourly breakdown',
      call: () => adPulseApi.getReportHourly('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }),
      path: '/ad-pulse/reports/hourly',
      method: 'POST' as const,
      token: 'token-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12' },
    },
    {
      label: 'load report summary',
      call: () => adPulseApi.getReportSummary('token-1', { startDate: '2026-04-10', endDate: '2026-04-12', includeComparison: true, comparisonMode: 'previousDay' }),
      path: '/ad-pulse/reports/summary',
      method: 'POST' as const,
      token: 'token-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12', includeComparison: true, comparisonMode: 'previousDay' },
    },
    {
      label: 'load payments report',
      call: () => adPulseApi.getPaymentsReport('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }),
      path: '/ad-pulse/reporting/payments?startDate=2026-04-10&endDate=2026-04-12',
      token: 'token-1',
    },
    {
      label: 'load mobile attribution report',
      call: () => adPulseApi.getMobileAttributionReport('token-1', {
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        providers: ['appsflyer'],
        campaignIds: ['cmp-1'],
      }),
      path: '/ad-pulse/reporting/mobile-attribution?startDate=2026-04-10&endDate=2026-04-12&providers=appsflyer&campaignIds=cmp-1',
      token: 'token-1',
    },
    {
      label: 'load report distribution',
      call: () => adPulseApi.getReportDistribution('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }),
      path: '/ad-pulse/reports/distribution',
      method: 'POST' as const,
      token: 'token-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12' },
    },
    {
      label: 'load report conversion breakdown',
      call: () => adPulseApi.getReportConversionBreakdown('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }),
      path: '/ad-pulse/reports/conversion-breakdown',
      method: 'POST' as const,
      token: 'token-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12' },
    },
    {
      label: 'load report breakdown',
      call: () => adPulseApi.getReportBreakdown('token-1', {
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        campaignId: 'campaign-1',
        entityLevel: 'adset',
      }),
      path: '/ad-pulse/reports/breakdown',
      method: 'POST' as const,
      token: 'token-1',
      body: {
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        campaignId: 'campaign-1',
        entityLevel: 'adset',
      },
    },
    {
      label: 'send report now',
      call: () => adPulseApi.sendReportNow('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }),
      path: '/ad-pulse/reports/send-now',
      method: 'POST' as const,
      token: 'token-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12' },
    },
    {
      label: 'resend latest report',
      call: () => adPulseApi.resendLatestReport('token-1'),
      path: '/ad-pulse/reports/resend-last',
      method: 'POST' as const,
      token: 'token-1',
      body: {},
    },
    {
      label: 'run the scheduler',
      call: () => adPulseApi.runScheduler('token-1', 'workspace-1'),
      path: '/ad-pulse/scheduler/run',
      method: 'POST' as const,
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: {},
    },
    {
      label: 'load settings profile',
      call: () => settingsApi.getProfile('token-1'),
      path: '/settings/profile',
      token: 'token-1',
    },
    {
      label: 'update settings profile',
      call: () => settingsApi.updateProfile('token-1', {
        name: 'Example User',
        bio: 'Running paid social',
        birthdate: '2026-01-01',
      }),
      path: '/settings/profile',
      method: 'PUT' as const,
      token: 'token-1',
      body: {
        name: 'Example User',
        bio: 'Running paid social',
        birthdate: '2026-01-01',
      },
    },
    {
      label: 'request an email update',
      call: () => settingsApi.requestEmailUpdate('token-1', 'new@example.com'),
      path: '/settings/email/request-update',
      method: 'POST' as const,
      token: 'token-1',
      body: { newEmail: 'new@example.com' },
    },
    {
      label: 'delete an account',
      call: () => settingsApi.deleteAccount('token-1', 'secret'),
      path: '/settings/account',
      method: 'DELETE' as const,
      token: 'token-1',
      body: { password: 'secret' },
    },
  ])('builds the $label request', async ({ call, path, method, token, workspaceId, body }) => {
    fetchMock.mockResolvedValueOnce(successfulResponse(path));

    await call();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectJsonRequest(0, { path, method, token, workspaceId, body });
  });

  it('adds explicit workspace headers to report requests', async () => {
    fetchMock.mockImplementation((url: string) => Promise.resolve(successfulResponse(url.slice(API_BASE_URL.length))));

    await adPulseApi.getReportConfig('token-1', 'workspace-1');
    await adPulseApi.getLatestReport('token-1', 'workspace-1');
    await adPulseApi.getReportRun('token-1', 'run-1', 'workspace-1');
    await adPulseApi.listReportRuns('token-1', 'workspace-1');
    await adPulseApi.previewReport('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }, 'workspace-1');
    await adPulseApi.sendReportNow('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }, 'workspace-1');
    await adPulseApi.resendLatestReport('token-1', 'workspace-1');

    expectJsonRequest(0, { path: '/ad-pulse/reports/config', token: 'token-1', workspaceId: 'workspace-1' });
    expectJsonRequest(1, { path: '/ad-pulse/reports/latest', token: 'token-1', workspaceId: 'workspace-1' });
    expectJsonRequest(2, { path: '/ad-pulse/reports/run-1', token: 'token-1', workspaceId: 'workspace-1' });
    expectJsonRequest(3, { path: '/ad-pulse/reports/runs', token: 'token-1', workspaceId: 'workspace-1' });
    expectJsonRequest(4, {
      path: '/ad-pulse/reports/preview',
      method: 'POST',
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12' },
    });
    expectJsonRequest(5, {
      path: '/ad-pulse/reports/send-now',
      method: 'POST',
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: { startDate: '2026-04-10', endDate: '2026-04-12' },
    });
    expectJsonRequest(6, {
      path: '/ad-pulse/reports/resend-last',
      method: 'POST',
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: {},
    });
  });

  it('adds explicit workspace headers to scoped analytics and Telegram requests', async () => {
    fetchMock.mockImplementation((url: string) => Promise.resolve(successfulResponse(url.slice(API_BASE_URL.length))));

    const requests = [
      {
        call: () => adPulseApi.getInsights('token-1', { startDate: '2026-04-10', endDate: '2026-04-12', limit: 4 }, 'workspace-1'),
        expected: { path: '/ad-pulse/insights?startDate=2026-04-10&endDate=2026-04-12&limit=4', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.getReportTrend('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }, 'workspace-1'),
        expected: { path: '/ad-pulse/reports/trend', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { startDate: '2026-04-10', endDate: '2026-04-12' } },
      },
      {
        call: () => adPulseApi.getReportHourly('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }, 'workspace-1'),
        expected: { path: '/ad-pulse/reports/hourly', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { startDate: '2026-04-10', endDate: '2026-04-12' } },
      },
      {
        call: () => adPulseApi.getReportConversionBreakdown('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }, 'workspace-1'),
        expected: { path: '/ad-pulse/reports/conversion-breakdown', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { startDate: '2026-04-10', endDate: '2026-04-12' } },
      },
      {
        call: () => adPulseApi.getReportBreakdown('token-1', { startDate: '2026-04-10', endDate: '2026-04-12', entityLevel: 'campaign' }, 'workspace-1'),
        expected: { path: '/ad-pulse/reports/breakdown', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { startDate: '2026-04-10', endDate: '2026-04-12', entityLevel: 'campaign' } },
      },
      {
        call: () => adPulseApi.getAudienceGrowthVsSpend('token-1', { dateFrom: '2026-04-10', dateTo: '2026-04-12', aggregateSpend: false }, 'workspace-1'),
        expected: { path: '/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-10&dateTo=2026-04-12&aggregateSpend=false', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.getPaymentsReport('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }, 'workspace-1'),
        expected: { path: '/ad-pulse/reporting/payments?startDate=2026-04-10&endDate=2026-04-12', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.getOrganicSocialReport('token-1', { dateFrom: '2026-04-10', dateTo: '2026-04-12', providers: ['instagram', 'threads'], sourceIds: ['ig-1'], sourceKeys: ['instagram:ig-1'] }, 'workspace-1'),
        expected: { path: '/ad-pulse/reporting/organic-social?dateFrom=2026-04-10&dateTo=2026-04-12&providers=instagram&providers=threads&sourceIds=ig-1&sourceKeys=instagram%3Aig-1', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.startInstagramConnection('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/instagram/start', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: {} },
      },
      {
        call: () => adPulseApi.selectInstagramSources('token-1', ['ig-1'], 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/instagram/select', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { connectionIds: ['ig-1'] } },
      },
      {
        call: () => adPulseApi.syncInstagram('token-1', 90, 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/instagram/sync', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { days: 90 } },
      },
      {
        call: () => adPulseApi.disconnectInstagram('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/instagram/disconnect', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: {} },
      },
      {
        call: () => adPulseApi.startFacebookPagesConnection('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/facebook-pages/start', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: {} },
      },
      {
        call: () => adPulseApi.selectFacebookPages('token-1', ['page-1'], 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/facebook-pages/select', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { connectionIds: ['page-1'] } },
      },
      {
        call: () => adPulseApi.syncFacebookPages('token-1', 30, 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/facebook-pages/sync', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { days: 30 } },
      },
      {
        call: () => adPulseApi.disconnectFacebookPages('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/integrations/facebook-pages/disconnect', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: {} },
      },
      {
        call: () => adPulseApi.getCoreFunnelDashboard('token-1', { startDate: '2026-04-10', endDate: '2026-04-12' }, 'workspace-1'),
        expected: { path: '/ad-pulse/dashboard/core-funnel?startDate=2026-04-10&endDate=2026-04-12', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.getMobileAttributionReport('token-1', { startDate: '2026-04-10', endDate: '2026-04-12', providers: ['appsflyer'] }, 'workspace-1'),
        expected: { path: '/ad-pulse/reporting/mobile-attribution?startDate=2026-04-10&endDate=2026-04-12&providers=appsflyer', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.getTelegramTrackingReport('token-1', { dateFrom: '2026-04-10', dateTo: '2026-04-12', aggregateChats: true }, 'workspace-1'),
        expected: { path: '/ad-pulse/reports/telegram?dateFrom=2026-04-10&dateTo=2026-04-12&aggregateChats=true', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.connectTelegram('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/connect', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.updateTelegramTrackingSettings('token-1', { botUsername: '@growthdaily' }, 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/settings', method: 'PATCH' as const, token: 'token-1', workspaceId: 'workspace-1', body: { botUsername: '@growthdaily' } },
      },
      {
        call: () => adPulseApi.getTelegramCustomerBotSenderSettings('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/customer-bot-sender', token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.updateTelegramCustomerBotSenderSettings('token-1', { botToken: '123456789:sender-bot-token', chatUsername: '@growthdaily' }, 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/customer-bot-sender', method: 'PATCH' as const, token: 'token-1', workspaceId: 'workspace-1', body: { botToken: '123456789:sender-bot-token', chatUsername: '@growthdaily' } },
      },
      {
        call: () => adPulseApi.testTelegramCustomerBotSender('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/customer-bot-sender/test', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1' },
      },
      {
        call: () => adPulseApi.disconnectTelegramCustomerBotSender('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/customer-bot-sender/disconnect', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: {} },
      },
      {
        call: () => adPulseApi.connectTelegramChannel('token-1', '@growthdaily', 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/channels', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { channelUsername: '@growthdaily' } },
      },
      {
        call: () => adPulseApi.createTelegramTrackedLink('token-1', { telegramChatConnectionId: 'chat-1', destinationType: 'channel' }, 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/links', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1', body: { telegramChatConnectionId: 'chat-1', destinationType: 'channel' } },
      },
      {
        call: () => adPulseApi.updateTelegramTrackedLink('token-1', 'link-1', { isActive: false }, 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/links/link-1', method: 'PATCH' as const, token: 'token-1', workspaceId: 'workspace-1', body: { isActive: false } },
      },
      {
        call: () => adPulseApi.updateTelegram('token-1', true, 'workspace-1'),
        expected: { path: '/ad-pulse/telegram', method: 'PATCH' as const, token: 'token-1', workspaceId: 'workspace-1', body: { isEnabled: true } },
      },
      {
        call: () => adPulseApi.testTelegram('token-1', 'workspace-1'),
        expected: { path: '/ad-pulse/telegram/test', method: 'POST' as const, token: 'token-1', workspaceId: 'workspace-1' },
      },
    ];

    for (const [index, requestCase] of requests.entries()) {
      await requestCase.call();
      expectJsonRequest(index, requestCase.expected);
    }
  });

  it('rejects unsafe integration platform path segments before issuing requests', async () => {
    expect(() => adPulseApi.startIntegration('token-1', 'meta/../google', 'https://app.example.com/app/integrations?platform=meta')).toThrow('Unsupported integration platform');
    expect(() => adPulseApi.completeIntegration('token-1', 'meta?admin=true', 'code-1', 'state-1', 'https://app.example.com/app/integrations?platform=meta')).toThrow('Unsupported integration platform');
    expect(() => adPulseApi.disconnectIntegration('token-1', '../meta')).toThrow('Unsupported integration platform');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('builds query strings from optional filters without dropping false values', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ items: [] }))
      .mockResolvedValueOnce(jsonResponse([]));

    await adPulseApi.getInsights('token-1', {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      accountIds: ['account-1', 'account-2'],
      limit: 3,
      forceFresh: true,
    });
    await adPulseApi.listChangeMarkers('token-1', {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      accountId: 'account-1',
      includeEvaluation: false,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${API_BASE_URL}/ad-pulse/insights?startDate=2026-04-10&endDate=2026-04-12&accountIds=account-1&accountIds=account-2&limit=3&forceFresh=true`,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `${API_BASE_URL}/ad-pulse/changes?startDate=2026-04-10&endDate=2026-04-12&accountId=account-1&includeEvaluation=false`,
    );
  });

  it('serializes audience people filters without dropping false or zero-valued filters', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ people: [], total: 0 }));

    await audienceApi.listPeople('token-1', {
      search: 'buyer@example.com',
      provider: '',
      source: undefined,
      hasPurchase: false,
      joinedAfter: '2026-04-01',
      joinedBefore: '',
      minLtv: 0,
      maxLtv: 100,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${API_BASE_URL}/audience/people?search=buyer%40example.com&hasPurchase=false&joinedAfter=2026-04-01&minLtv=0&maxLtv=100`,
    );
    expectJsonRequest(0, {
      path: '/audience/people?search=buyer%40example.com&hasPurchase=false&joinedAfter=2026-04-01&minLtv=0&maxLtv=100',
      token: 'token-1',
    });
  });

  it('encodes scoped campaign ids for audience growth vs spend requests', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(audienceGrowthReport));

    await adPulseApi.getAudienceGrowthVsSpend('token-1', {
      dateFrom: '2026-04-10',
      dateTo: '2026-04-10',
      campaignIds: ['11111111-1111-4111-8111-111111111111:urn:li:sponsoredCampaign:456'],
      aggregateSpend: false,
      aggregateAudience: true,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${API_BASE_URL}/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-10&dateTo=2026-04-10&campaignIds=11111111-1111-4111-8111-111111111111%3Aurn%3Ali%3AsponsoredCampaign%3A456&aggregateSpend=false&aggregateAudience=true`,
    );
  });

  it('rejects malformed report and account selection payloads before using them', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ ...paymentsReport, summary: { ...paymentSummary, netReceived: '0' } }))
      .mockResolvedValueOnce(jsonResponse({ ...audienceGrowthReport, series: [{ key: 'audience', label: 'Audience', type: 'audience_growth', data: null }] }))
      .mockResolvedValueOnce(jsonResponse([{ ...integrationSelection[0], isSelected: null }]));

    await expect(adPulseApi.getPaymentsReport('token-1', {})).rejects.toThrow('Invalid payments report response');
    await expect(adPulseApi.getAudienceGrowthVsSpend('token-1', { dateFrom: '2026-04-10', dateTo: '2026-04-10' })).rejects.toThrow('Invalid audience growth report response');
    await expect(adPulseApi.selectIntegrationAccounts('token-1', 'meta', [])).rejects.toThrow('Invalid integration selection response');
  });

  it('returns undefined for 204 responses', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(adPulseApi.deleteChangeMarker('token-1', 'marker-1')).resolves.toBeUndefined();

    expectJsonRequest(0, {
      path: '/ad-pulse/changes/marker-1',
      method: 'DELETE',
      token: 'token-1',
    });
  });

  it('adds the selected workspace header to authenticated json requests', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-1');
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    await adPulseApi.getIntegrations('token-1');

    expectJsonRequest(0, {
      path: '/ad-pulse/integrations',
      token: 'token-1',
      workspaceId: 'workspace-1',
    });
  });

  it('uses an explicit OAuth completion workspace header over the selected workspace provider', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-current');
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    await adPulseApi.completeIntegration(
      'token-1',
      'google',
      'code-1',
      'state-1',
      'https://app.example.com/app/integrations?platform=google',
      'workspace-original',
    );

    expectJsonRequest(0, {
      path: '/ad-pulse/integrations/google/connect/callback',
      method: 'POST',
      token: 'token-1',
      workspaceId: 'workspace-original',
      body: {
        code: 'code-1',
        state: 'state-1',
        redirectUri: 'https://app.example.com/app/integrations?platform=google',
      },
    });
  });

  it('adds the selected workspace header to authenticated downloads', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-1');
    const clickMock = vi.fn();
    const link = document.createElement('a');
    link.click = clickMock;
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      if (tagName === 'a') {
        return link;
      }

      return originalCreateElement(tagName);
    });
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:report'), revokeObjectURL: vi.fn() });
    fetchMock.mockResolvedValueOnce(textResponse('campaign,data', {
      status: 200,
      headers: { 'content-type': 'text/csv' },
    }));

    await adPulseApi.downloadReportCsv('token-1', 'run-1');

    expect(fetchMock.mock.calls[0]?.[1]).toEqual({
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer token-1',
        'X-Ad-Pulse-Workspace-Id': 'workspace-1',
      },
    });

    createElementSpy.mockRestore();
  });

  it('adds explicit workspace headers to report CSV downloads', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-current');
    const clickMock = vi.fn();
    const link = document.createElement('a');
    link.click = clickMock;
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      if (tagName === 'a') {
        return link;
      }

      return originalCreateElement(tagName);
    });
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:report'), revokeObjectURL: vi.fn() });
    fetchMock.mockResolvedValueOnce(textResponse('campaign,data', {
      status: 200,
      headers: { 'content-type': 'text/csv' },
    }));

    await adPulseApi.downloadReportCsv('token-1', 'run-1', 'workspace-1');

    expect(fetchMock.mock.calls[0]?.[1]).toEqual({
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer token-1',
        'X-Ad-Pulse-Workspace-Id': 'workspace-1',
      },
    });

    createElementSpy.mockRestore();
  });

  it('builds workspace management requests', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-1');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ workspaces: [{ id: 'workspace-1' }] }))
      .mockResolvedValueOnce(jsonResponse({ id: 'workspace-2' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'workspace-1', name: 'New Client Workspace', domainRatingTarget: 'client.example' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'invite-1' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse({ workspaceName: 'Client Workspace' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'workspace-guest' }));

    await expect(workspaceApi.list('token-1')).resolves.toEqual([{ id: 'workspace-1' }]);
    const creationKey = crypto.randomUUID();
    await workspaceApi.create('token-1', 'Client Workspace', creationKey);
    await workspaceApi.updateSettings('token-1', { name: 'New Client Workspace', domainRatingTarget: 'client.example' });
    await workspaceApi.inviteMember('token-1', 'guest@example.com');
    await workspaceApi.revokeInvitation('token-1', 'invite-1');
    await workspaceApi.previewInvitation('token-1', 'invite-token');
    await workspaceApi.acceptInvitation('token-1', 'invite-token');

    expectJsonRequest(0, { path: '/workspaces', token: 'token-1' });
    expectJsonRequest(1, {
      path: '/workspaces',
      method: 'POST',
      token: 'token-1',
      body: { name: 'Client Workspace', creationKey },
    });
    expectJsonRequest(2, {
      path: '/workspaces/current/settings',
      method: 'PATCH',
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: { name: 'New Client Workspace', domainRatingTarget: 'client.example' },
    });
    expectJsonRequest(3, {
      path: '/workspaces/current/invitations',
      method: 'POST',
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: { email: 'guest@example.com' },
    });
    expectJsonRequest(4, {
      path: '/workspaces/current/invitations/invite-1',
      method: 'DELETE',
      token: 'token-1',
      workspaceId: 'workspace-1',
    });
    expectJsonRequest(5, {
      path: '/workspaces/invitations/open',
      method: 'POST',
      token: 'token-1',
      body: { token: 'invite-token' },
    });
    expectJsonRequest(6, {
      path: '/workspaces/invitations/accept',
      method: 'POST',
      token: 'token-1',
      body: { token: 'invite-token' },
    });
  });

  it('does not add the selected workspace header to unscoped authenticated requests', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-1');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'user-1' }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await authApi.getProfile('token-1');
    await settingsApi.requestEmailUpdate('token-1', 'alex@example.com');
    await authApi.logout('token-1');

    expectJsonRequest(0, { path: '/users/me', token: 'token-1' });
    expectJsonRequest(1, {
      path: '/settings/email/request-update',
      method: 'POST',
      token: 'token-1',
      body: { newEmail: 'alex@example.com' },
    });
    expectJsonRequest(2, {
      path: '/auth/logout',
      method: 'POST',
      token: 'token-1',
    });
  });

  it('adds the selected workspace header to settings profile requests', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-1');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'user-1', preferredCurrency: 'GBP' }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await settingsApi.getProfile('token-1');
    await settingsApi.updateProfile('token-1', {
      name: 'Alex',
      bio: '',
      birthdate: null,
      preferredCurrency: 'GBP',
    });

    expectJsonRequest(0, {
      path: '/settings/profile',
      token: 'token-1',
      workspaceId: 'workspace-1',
    });
    expectJsonRequest(1, {
      path: '/settings/profile',
      method: 'PUT',
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: {
        name: 'Alex',
        bio: '',
        birthdate: null,
        preferredCurrency: 'GBP',
      },
    });
  });

  it('adds explicit workspace headers to workspace-scoped settings profile requests', async () => {
    registerApiWorkspaceIdProvider(() => 'workspace-current');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'user-1', preferredCurrency: 'GBP' }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await settingsApi.getProfile('token-1', 'workspace-1');
    await settingsApi.updateProfile('token-1', {
      name: 'Alex',
      bio: '',
      birthdate: null,
      preferredCurrency: 'GBP',
    }, 'workspace-1');

    expectJsonRequest(0, {
      path: '/settings/profile',
      token: 'token-1',
      workspaceId: 'workspace-1',
    });
    expectJsonRequest(1, {
      path: '/settings/profile',
      method: 'PUT',
      token: 'token-1',
      workspaceId: 'workspace-1',
      body: {
        name: 'Alex',
        bio: '',
        birthdate: null,
        preferredCurrency: 'GBP',
      },
    });
  });

  it.each([
    { label: 'no body', body: null },
    { label: 'empty body', body: '' },
    { label: 'blank body', body: '  \n\t  ' },
  ])('returns undefined for successful 200 responses with $label', async ({ body }) => {
    fetchMock.mockResolvedValueOnce(new Response(body, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));

    await expect(authApi.logout('token-1')).resolves.toBeUndefined();

    expectJsonRequest(0, {
      path: '/auth/logout',
      method: 'POST',
      token: 'token-1',
    });
  });

  it('returns null for a successful refresh response without a token body', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(authApi.refresh()).resolves.toBeNull();

    expectJsonRequest(0, {
      path: '/auth/refresh',
      method: 'POST',
    });
  });

  it('retries a json request once after refreshing an expired access token', async () => {
    const refreshHandler = vi.fn().mockResolvedValue('token-2');
    registerApiTokenRefresh(refreshHandler);

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: 'Token expired' }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await expect(adPulseApi.getReportConfig('token-1')).resolves.toEqual({ ok: true });

    expect(refreshHandler).toHaveBeenCalledWith('token-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expectJsonRequest(0, {
      path: '/ad-pulse/reports/config',
      token: 'token-1',
    });
    expectJsonRequest(1, {
      path: '/ad-pulse/reports/config',
      token: 'token-2',
    });
  });

  it('preserves the original workspace header when retrying json requests after token refresh', async () => {
    let workspaceId = 'workspace-1';
    const refreshHandler = vi.fn().mockImplementation(async () => {
      workspaceId = 'workspace-2';
      return 'token-2';
    });
    registerApiWorkspaceIdProvider(() => workspaceId);
    registerApiTokenRefresh(refreshHandler);

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: 'Token expired' }, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await expect(adPulseApi.getReportConfig('token-1')).resolves.toEqual({ ok: true });

    expectJsonRequest(0, {
      path: '/ad-pulse/reports/config',
      token: 'token-1',
      workspaceId: 'workspace-1',
    });
    expectJsonRequest(1, {
      path: '/ad-pulse/reports/config',
      token: 'token-2',
      workspaceId: 'workspace-1',
    });
  });

  it('retries downloads once after refreshing an expired access token', async () => {
    const refreshHandler = vi.fn().mockResolvedValue('token-2');
    registerApiTokenRefresh(refreshHandler);

    const clickMock = vi.fn();
    const link = document.createElement('a');
    link.click = clickMock;
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      if (tagName === 'a') {
        return link;
      }

      return originalCreateElement(tagName);
    });

    const createObjectURL = vi.fn(() => 'blob:report');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    fetchMock
      .mockResolvedValueOnce(textResponse('Unauthorized', { status: 401 }))
      .mockResolvedValueOnce(textResponse('campaign,data', {
        status: 200,
        headers: { 'content-type': 'text/csv' },
      }));

    await adPulseApi.downloadReportCsv('token-1', 'run-1');

    expect(refreshHandler).toHaveBeenCalledWith('token-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]).toEqual({
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer token-1',
      },
    });
    expect(fetchMock.mock.calls[1]?.[1]).toEqual({
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer token-2',
      },
    });

    createElementSpy.mockRestore();
  });

  it('preserves the original workspace header when retrying downloads after token refresh', async () => {
    let workspaceId = 'workspace-1';
    const refreshHandler = vi.fn().mockImplementation(async () => {
      workspaceId = 'workspace-2';
      return 'token-2';
    });
    registerApiWorkspaceIdProvider(() => workspaceId);
    registerApiTokenRefresh(refreshHandler);

    const clickMock = vi.fn();
    const link = document.createElement('a');
    link.click = clickMock;
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      if (tagName === 'a') {
        return link;
      }

      return originalCreateElement(tagName);
    });
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:report'), revokeObjectURL: vi.fn() });

    fetchMock
      .mockResolvedValueOnce(textResponse('Unauthorized', { status: 401 }))
      .mockResolvedValueOnce(textResponse('campaign,data', {
        status: 200,
        headers: { 'content-type': 'text/csv' },
      }));

    await adPulseApi.downloadReportCsv('token-1', 'run-1');

    expect(fetchMock.mock.calls[0]?.[1]).toEqual({
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer token-1',
        'X-Ad-Pulse-Workspace-Id': 'workspace-1',
      },
    });
    expect(fetchMock.mock.calls[1]?.[1]).toEqual({
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer token-2',
        'X-Ad-Pulse-Workspace-Id': 'workspace-1',
      },
    });

    createElementSpy.mockRestore();
  });

  it('keeps the original unauthorized error when refresh does not return a token', async () => {
    const refreshHandler = vi.fn().mockResolvedValue(null);
    registerApiTokenRefresh(refreshHandler);

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Token expired' }, { status: 401 }));

    await expect(adPulseApi.getReportConfig('token-1')).rejects.toMatchObject({
      message: 'Token expired',
      status: 401,
    });

    expect(refreshHandler).toHaveBeenCalledWith('token-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the original unauthorized error when token refresh rejects', async () => {
    const refreshHandler = vi.fn().mockRejectedValue(new Error('refresh service unavailable'));
    registerApiTokenRefresh(refreshHandler);

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Token expired' }, { status: 401 }));

    await expect(adPulseApi.getReportConfig('token-1')).rejects.toMatchObject({
      message: 'Token expired',
      status: 401,
    });

    expect(refreshHandler).toHaveBeenCalledWith('token-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('downloads report CSVs through a temporary anchor element', async () => {
    const clickMock = vi.fn();
    const link = document.createElement('a');
    link.click = clickMock;
    const originalCreateElement = document.createElement.bind(document);

    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      if (tagName === 'a') {
        return link;
      }

      return originalCreateElement(tagName);
    });

    const createObjectURL = vi.fn(() => 'blob:report');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    fetchMock.mockResolvedValueOnce(textResponse('campaign,data', {
      status: 200,
      headers: { 'content-type': 'text/csv' },
    }));

    await adPulseApi.downloadReportCsv('token-1', 'run-1');

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`${API_BASE_URL}/ad-pulse/reports/run-1/export.csv`);
    expect(init).toEqual({
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer token-1',
      },
    });
    expect(link.href).toBe('blob:report');
    expect(link.download).toBe('ad-pulse-run-1.csv');
    expect(clickMock).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:report');

    createElementSpy.mockRestore();
  });

  it('surfaces json API errors with the parsed error payload', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Invalid credentials' }, { status: 401 }));

    await expect(authApi.login('user@example.com', 'bad-password')).rejects.toMatchObject({
      name: 'ApiRequestError',
      message: 'Invalid credentials',
      method: 'POST',
      path: '/auth/login',
      status: 401,
    });
  });

  it('returns a generic download error and normalized route', async () => {
    fetchMock.mockResolvedValueOnce(textResponse(' Download failed ', { status: 502 }));

    await expect(adPulseApi.downloadReportCsv('token-1', 'run-1')).rejects.toMatchObject({
      name: 'ApiRequestError',
      message: 'Request failed',
      method: 'GET',
      path: '/ad-pulse/reports/:runId/export.csv',
      status: 502,
    });
  });

  it('falls back to the message field and to a generic request error when parsing fails', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: 'Email already in use' }, { status: 409 }))
      .mockResolvedValueOnce(new Response('not-json', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      }));

    await expect(authApi.register('Example User', 'user@example.com', 'secret')).rejects.toMatchObject({
      message: 'Email already in use',
      status: 409,
    });

    await expect(settingsApi.getProfile('token-1')).rejects.toMatchObject({
      message: 'Request failed',
      status: 500,
    });
  });

  it('redacts sensitive API path parameters on errors', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Reset failed' }, { status: 400 }));

    await expect(authApi.confirmPasswordReset('uid-1', 'reset-token-1', 'new-password')).rejects.toMatchObject({
      message: 'Reset failed',
      path: '/auth/password-reset/confirm/:uidb64/:token',
      status: 400,
    });
  });

  it('redacts sensitive query parameters on API errors', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Invalid report filters' }, { status: 400 }));

    try {
      await adPulseApi.getPaymentsReport('token-1', {
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        token: 'secret-token',
        signature: 'signed-payload',
        api_key: 'private-api-key',
      } as never);
      throw new Error('Expected request to fail');
    } catch (error) {
      expect(error).toMatchObject({
        message: 'Invalid report filters',
        path: '/ad-pulse/reporting/payments',
        status: 400,
      });
      expect((error as { path: string }).path).not.toContain('secret-token');
      expect((error as { path: string }).path).not.toContain('signed-payload');
      expect((error as { path: string }).path).not.toContain('private-api-key');
    }
  });

  it('shares a pending connection overview between the app shell and the page', async () => {
    fetchMock.mockImplementation(async () => jsonResponse([]));

    await Promise.all([adPulseApi.getIntegrations('token-1', 'ws-1'), adPulseApi.getIntegrations('token-1', 'ws-1'), adPulseApi.getIntegrations('token-1', 'ws-2')]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await adPulseApi.getIntegrations('token-1', 'ws-1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each(['before', 'during'])('reads the connections again after a change if a read started %s it', async (when) => {
    let finishOldRead!: (response: Response) => void;
    let finishChange!: (response: Response) => void;
    const oldRead = new Promise<Response>((resolve) => { finishOldRead = resolve; });
    const change = new Promise<Response>((resolve) => { finishChange = resolve; });
    let reads = 0;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      if (init.method !== 'GET') return change;
      reads += 1;
      return reads === 1 ? oldRead : Promise.resolve(jsonResponse([{ platform: 'google' }]));
    });

    const early = when === 'before' ? adPulseApi.getIntegrations('token-1', 'ws-1') : null;
    const write = adPulseApi.deleteChangeMarker('token-1', 'marker-1', 'ws-1');
    const stale = early ?? adPulseApi.getIntegrations('token-1', 'ws-1');
    finishChange(new Response(null, { status: 204 }));
    await write;

    await expect(adPulseApi.getIntegrations('token-1', 'ws-1')).resolves.toEqual([{ platform: 'google' }]);
    finishOldRead(jsonResponse([]));
    await expect(stale).resolves.toEqual([]);
  });
});
