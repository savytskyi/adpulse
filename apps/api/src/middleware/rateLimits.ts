import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { isSelfHosted } from '../config/deployment';
import { TokenService } from '../services/tokenService';
import { PrismaRateLimitStore } from './prismaRateLimitStore';

export const API_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
/** For one address without a sign-in. */
export const API_RATE_LIMIT_MAX = 500;
/** For one signed-in person, and for one address of a self-hosted installation. */
export const USER_API_RATE_LIMIT_MAX = 3000;
/** A provider sends the events of every workspace from the same few addresses. */
export const WEBHOOK_RATE_LIMIT_MAX = 6000;
export const PUBLIC_WRITE_RATE_LIMIT_MAX = 120;
export const REDIRECT_RATE_LIMIT_MAX = 240;
export const AUTH_RATE_LIMIT_MAX = 60;
export const AUTH_SESSION_RATE_LIMIT_MAX = 300;
export const AUTH_SENSITIVE_RATE_LIMIT_MAX = 20;
export const AUTH_SOCIAL_RATE_LIMIT_MAX = 60;

const isPathOrChild = (path: string, basePath: string): boolean =>
  path === basePath || path.startsWith(`${basePath}/`);

const getPathname = (path: string): string => path.split('?')[0] || path;

export const shouldSkipApiRateLimit = (method: string, path: string, extensionWebhooks: readonly string[] = []): boolean => {
  const pathname = getPathname(path);

  return method === 'OPTIONS'
    || extensionWebhooks.some((webhook) => isPathOrChild(pathname, webhook))
    || isPathOrChild(pathname, '/api/ad-pulse/ingestion')
    || isPathOrChild(pathname, '/api/ad-pulse/public')
    || isPathOrChild(pathname, '/api/public/audience')
    || isPathOrChild(pathname, '/api/integrations/telegram/customer-bot/webhook')
    || isPathOrChild(pathname, '/api/integrations/telegram/channel-tracker/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/telegram/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/payments/stripe/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/payments/apple-iap/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/payments/google-play/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/payments/shopify/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/payments/paddle/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/integrations/slack/events')
    || isPathOrChild(pathname, '/api/ad-pulse/integrations/discord/events')
    || isPathOrChild(pathname, '/api/ad-pulse/integrations/meta/messaging/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/integrations/meta-messaging/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/integrations/whatsapp-messaging/webhook')
    || isPathOrChild(pathname, '/api/ad-pulse/attribution/webhooks');
};

function readConfiguredLimit(value: string | undefined) {
  const configured = Number(value);
  return Number.isInteger(configured) && configured > 0 ? configured : null;
}

/** One page load makes about 20 requests. Sign-in, webhooks and public writes have their own limits. */
export function readApiRateLimitMax(isSignedIn: boolean, env: NodeJS.ProcessEnv = process.env) {
  return readConfiguredLimit(env.ADPULSE_API_RATE_LIMIT)
    ?? (isSignedIn || isSelfHosted(env) ? USER_API_RATE_LIMIT_MAX : API_RATE_LIMIT_MAX);
}

export const readWebhookRateLimitMax = (env: NodeJS.ProcessEnv = process.env) =>
  readConfiguredLimit(env.ADPULSE_WEBHOOK_RATE_LIMIT) ?? WEBHOOK_RATE_LIMIT_MAX;

/**
 * People in one office share an address, so a signed-in request counts for its person. Only a token with a valid
 * signature counts: an invented one must not open a new allowance. The route still does the real sign-in check.
 */
function readSignedInUser(req: Pick<Request, 'headers'>) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
  if (!token) return null;
  try {
    return TokenService.verifyAccessToken(token).userId || null;
  } catch {
    return null;
  }
}

export function apiRateLimitKey(req: Pick<Request, 'headers' | 'ip'>) {
  const userId = readSignedInUser(req);
  return userId ? `user:${userId}` : ipKeyGenerator(req.ip || '');
}

function buildSharedStore(prefix: string) {
  return process.env.NODE_ENV === 'production'
    ? { store: new PrismaRateLimitStore(prefix) }
    : {};
}

export const createApiLimiter = (extensionWebhooks: readonly string[] = []) =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: (req) => readApiRateLimitMax(readSignedInUser(req) !== null),
    keyGenerator: apiRateLimitKey,
    message: 'Too many requests, please try again later.',
    skip: (req) => shouldSkipApiRateLimit(req.method, req.originalUrl, extensionWebhooks),
    ...buildSharedStore('api'),
  });

export const createWebhookLimiter = () =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: readWebhookRateLimitMax(),
    message: 'Too many webhook requests from this IP, please try again later.',
    ...buildSharedStore('webhook'),
  });

export const createPublicWriteLimiter = () =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: PUBLIC_WRITE_RATE_LIMIT_MAX,
    message: 'Too many public write requests from this IP, please try again later.',
    ...buildSharedStore('public-write'),
  });

export const createRedirectLimiter = () =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: REDIRECT_RATE_LIMIT_MAX,
    message: 'Too many redirect requests from this IP, please try again later.',
    ...buildSharedStore('redirect'),
  });

export const createAuthLimiter = () =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: AUTH_RATE_LIMIT_MAX,
    message: 'Too many authentication requests, please try again later.',
    skip: (req) => req.method === 'OPTIONS',
    skipSuccessfulRequests: true,
    ...buildSharedStore('auth'),
  });

export const createAuthSessionLimiter = () =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: AUTH_SESSION_RATE_LIMIT_MAX,
    message: 'Too many session requests, please try again later.',
    skip: (req) => req.method === 'OPTIONS',
    skipSuccessfulRequests: true,
    ...buildSharedStore('auth-session'),
  });

export const createSensitiveAuthLimiter = () =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: AUTH_SENSITIVE_RATE_LIMIT_MAX,
    message: 'Too many verification attempts, please try again later.',
    skip: (req) => req.method === 'OPTIONS',
    ...buildSharedStore('auth-sensitive'),
  });

export const createSocialAuthLimiter = () =>
  rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: AUTH_SOCIAL_RATE_LIMIT_MAX,
    message: 'Too many social authentication attempts, please try again later.',
    skip: (req) => req.method === 'OPTIONS',
    ...buildSharedStore('auth-social'),
  });
