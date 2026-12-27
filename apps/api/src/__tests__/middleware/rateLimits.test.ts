import { jest } from '@jest/globals';

jest.mock('express-rate-limit', () => ({
  __esModule: true,
  default: jest.fn((options) => {
    const middleware = jest.fn();
    (middleware as any).options = options;
    return middleware;
  }),
  ipKeyGenerator: (ip: string) => ip,
}));

import {
  API_RATE_LIMIT_MAX,
  USER_API_RATE_LIMIT_MAX,
  readWebhookRateLimitMax,
  readApiRateLimitMax,
  API_RATE_LIMIT_WINDOW_MS,
  AUTH_RATE_LIMIT_MAX,
  AUTH_SESSION_RATE_LIMIT_MAX,
  AUTH_SENSITIVE_RATE_LIMIT_MAX,
  AUTH_SOCIAL_RATE_LIMIT_MAX,
  createAuthSessionLimiter,
  createAuthLimiter,
  createApiLimiter,
  createPublicWriteLimiter,
  createSensitiveAuthLimiter,
  createSocialAuthLimiter,
  createWebhookLimiter,
  PUBLIC_WRITE_RATE_LIMIT_MAX,
  shouldSkipApiRateLimit,
  WEBHOOK_RATE_LIMIT_MAX,
} from '../../middleware/rateLimits';

describe('rate limits', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('skips the global limiter for webhook and public write routes with dedicated limiters', () => {
    expect(shouldSkipApiRateLimit('POST', '/api/integrations/telegram/customer-bot/webhook/workspace-1')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/integrations/telegram/channel-tracker/webhook')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/webhooks/billing')).toBe(false);
    expect(shouldSkipApiRateLimit('POST', '/api/webhooks/billing?x=1', ['/api/webhooks/billing'])).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/telegram/webhook')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/telegram/webhook?source=telegram')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/telegram/webhook/update')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/ingestion/purchase')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/public/smart-links/page-1/visit')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/payments/stripe/webhook/integration-1')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/payments/apple-iap/webhook/integration-1')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/payments/google-play/webhook/integration-1')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/payments/shopify/webhook/integration-1')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/payments/paddle/webhook/integration-1')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/integrations/slack/events')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/integrations/slack/events?type=url_verification')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/integrations/discord/events/guild-1')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/integrations/meta/messaging/webhook')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/integrations/meta-messaging/webhook')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/integrations/whatsapp-messaging/webhook')).toBe(true);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/attribution/webhooks/appsflyer/account-1')).toBe(true);
    expect(shouldSkipApiRateLimit('GET', '/api/users/me')).toBe(false);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/publicity')).toBe(false);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/telegram/webhooked')).toBe(false);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/telegram/webhooked?source=telegram')).toBe(false);
    expect(shouldSkipApiRateLimit('POST', '/api/ad-pulse/integrations/discord/eventstream')).toBe(false);
  });

  it('skips the global limiter for preflight requests', () => {
    expect(shouldSkipApiRateLimit('OPTIONS', '/api/users/me')).toBe(true);
  });

  it('uses the expected rate limit window', () => {
    expect(API_RATE_LIMIT_WINDOW_MS).toBe(15 * 60 * 1000);
  });

  it('uses the expected request caps', () => {
    expect(API_RATE_LIMIT_MAX).toBe(500);
    expect(USER_API_RATE_LIMIT_MAX).toBe(3000);
    expect(WEBHOOK_RATE_LIMIT_MAX).toBe(6000);
    expect(PUBLIC_WRITE_RATE_LIMIT_MAX).toBe(120);
    expect(AUTH_RATE_LIMIT_MAX).toBe(60);
    expect(AUTH_SESSION_RATE_LIMIT_MAX).toBe(300);
    expect(AUTH_SENSITIVE_RATE_LIMIT_MAX).toBe(20);
    expect(AUTH_SOCIAL_RATE_LIMIT_MAX).toBe(60);
  });

  it('creates limiter middleware', () => {
    expect(typeof createApiLimiter()).toBe('function');
  });

  it('passes the configured request caps to the limiter middleware', () => {
    const apiLimiter = createApiLimiter() as any;
    const webhookLimiter = createWebhookLimiter() as any;
    const publicWriteLimiter = createPublicWriteLimiter() as any;
    const authLimiter = createAuthLimiter() as any;
    const authSessionLimiter = createAuthSessionLimiter() as any;
    const sensitiveAuthLimiter = createSensitiveAuthLimiter() as any;
    const socialAuthLimiter = createSocialAuthLimiter() as any;

    expect(apiLimiter.options.max({ headers: {} })).toBe(USER_API_RATE_LIMIT_MAX);
    expect(webhookLimiter.options.max).toBe(WEBHOOK_RATE_LIMIT_MAX);
    expect(publicWriteLimiter.options.max).toBe(PUBLIC_WRITE_RATE_LIMIT_MAX);
    expect(authLimiter.options.max).toBe(AUTH_RATE_LIMIT_MAX);
    expect(authSessionLimiter.options.max).toBe(AUTH_SESSION_RATE_LIMIT_MAX);
    expect(sensitiveAuthLimiter.options.max).toBe(AUTH_SENSITIVE_RATE_LIMIT_MAX);
    expect(socialAuthLimiter.options.max).toBe(AUTH_SOCIAL_RATE_LIMIT_MAX);
  });

  it('uses a shared store for rate limit counters in production', () => {
    process.env.NODE_ENV = 'production';

    const apiLimiter = createApiLimiter() as any;
    const webhookLimiter = createWebhookLimiter() as any;
    const authLimiter = createAuthLimiter() as any;
    const authSessionLimiter = createAuthSessionLimiter() as any;
    const sensitiveAuthLimiter = createSensitiveAuthLimiter() as any;
    const socialAuthLimiter = createSocialAuthLimiter() as any;

    expect(apiLimiter.options.store).toEqual(expect.objectContaining({ prefix: 'api' }));
    expect(webhookLimiter.options.store).toEqual(expect.objectContaining({ prefix: 'webhook' }));
    expect(authLimiter.options.store).toEqual(expect.objectContaining({ prefix: 'auth' }));
    expect(authSessionLimiter.options.store).toEqual(expect.objectContaining({ prefix: 'auth-session' }));
    expect(sensitiveAuthLimiter.options.store).toEqual(expect.objectContaining({ prefix: 'auth-sensitive' }));
    expect(socialAuthLimiter.options.store).toEqual(expect.objectContaining({ prefix: 'auth-social' }));
  });

  it('skips auth-specific limiters for preflight requests only', () => {
    const authLimiter = createAuthLimiter() as any;
    const authSessionLimiter = createAuthSessionLimiter() as any;
    const sensitiveAuthLimiter = createSensitiveAuthLimiter() as any;
    const socialAuthLimiter = createSocialAuthLimiter() as any;

    expect(authLimiter.options.skip({ method: 'OPTIONS' })).toBe(true);
    expect(authLimiter.options.skip({ method: 'POST' })).toBe(false);
    expect(authLimiter.options.skipSuccessfulRequests).toBe(true);
    expect(authSessionLimiter.options.skip({ method: 'OPTIONS' })).toBe(true);
    expect(authSessionLimiter.options.skip({ method: 'POST' })).toBe(false);
    expect(authSessionLimiter.options.skipSuccessfulRequests).toBe(true);
    expect(sensitiveAuthLimiter.options.skip({ method: 'OPTIONS' })).toBe(true);
    expect(sensitiveAuthLimiter.options.skip({ method: 'POST' })).toBe(false);
    expect(socialAuthLimiter.options.skip({ method: 'OPTIONS' })).toBe(true);
    expect(socialAuthLimiter.options.skip({ method: 'POST' })).toBe(false);
  });

  it('exposes a skip callback for API routes', () => {
    const limiter = createApiLimiter(['/api/webhooks/billing']) as any;
    const { skip } = limiter.options;

    expect(skip({ method: 'POST', originalUrl: '/api/integrations/telegram/customer-bot/webhook/workspace-1' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/integrations/telegram/channel-tracker/webhook' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/webhooks/billing' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/telegram/webhook' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/telegram/webhook?source=telegram' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/telegram/webhook/update' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/ingestion/purchase' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/public/smart-links/page-1/visit' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/payments/stripe/webhook/integration-1' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/payments/apple-iap/webhook/integration-1' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/payments/google-play/webhook/integration-1' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/payments/shopify/webhook/integration-1' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/payments/paddle/webhook/integration-1' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/integrations/slack/events' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/integrations/slack/events?type=url_verification' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/integrations/discord/events/guild-1' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/integrations/meta/messaging/webhook' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/integrations/meta-messaging/webhook' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook' })).toBe(true);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/attribution/webhooks/appsflyer/account-1' })).toBe(true);
    expect(skip({ method: 'OPTIONS', originalUrl: '/api/users/me' })).toBe(true);
    expect(skip({ method: 'GET', originalUrl: '/api/users/me' })).toBe(false);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/telegram/webhooked' })).toBe(false);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/telegram/webhooked?source=telegram' })).toBe(false);
    expect(skip({ method: 'POST', originalUrl: '/api/ad-pulse/integrations/discord/eventstream' })).toBe(false);
  });

  it('gives a self-hosted team more room and accepts an operator limit', () => {
    expect(readApiRateLimitMax(false, { ADPULSE_DEPLOYMENT: 'hosted' })).toBe(API_RATE_LIMIT_MAX);
    expect(readApiRateLimitMax(true, {})).toBe(USER_API_RATE_LIMIT_MAX);
    expect(readWebhookRateLimitMax({ ADPULSE_WEBHOOK_RATE_LIMIT: '20000' })).toBe(20000);
    expect(readWebhookRateLimitMax({ ADPULSE_WEBHOOK_RATE_LIMIT: '0' })).toBe(WEBHOOK_RATE_LIMIT_MAX);
    expect(readApiRateLimitMax(false, { ADPULSE_DEPLOYMENT: 'self-hosted' })).toBe(USER_API_RATE_LIMIT_MAX);
    expect(readApiRateLimitMax(false, { ADPULSE_DEPLOYMENT: 'self-hosted', ADPULSE_API_RATE_LIMIT: '9000' })).toBe(9000);
    for (const invalid of ['', '0', '-5', 'many']) {
      expect(readApiRateLimitMax(false, { ADPULSE_API_RATE_LIMIT: invalid })).toBe(USER_API_RATE_LIMIT_MAX);
    }
  });
});
