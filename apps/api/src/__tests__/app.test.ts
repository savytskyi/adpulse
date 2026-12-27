import request from 'supertest';

const originalFrontendUrl = process.env.FRONTEND_URL;
const originalAdminUrl = process.env.ADMIN_URL;
const originalNodeEnv = process.env.NODE_ENV;

jest.mock('../middleware/rateLimits', () => ({
  createApiLimiter: jest.fn(() => (_req: any, res: any) => {
    res.status(429).json({ error: 'Too many requests from this IP, please try again later.' });
  }),
  createPublicWriteLimiter: jest.fn(() => (_req: any, _res: any, next: any) => next()),
  createSensitiveAuthLimiter: jest.fn(() => (_req: any, _res: any, next: any) => next()),
  createWebhookLimiter: jest.fn(() => (_req: any, _res: any, next: any) => next()),
  createRedirectLimiter: jest.fn(() => (_req: any, _res: any, next: any) => next()),
}));

jest.mock('../lib/database', () => ({
  __esModule: true,
  default: {
    $queryRaw: jest.fn().mockResolvedValue([{ ok: 1 }]),
  },
}));

jest.mock('../middleware/logger', () => ({
  requestLogger: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../lib/logger', () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('../middleware/errorHandler', () => ({
  asyncHandler: jest.fn((handler: any) => handler),
  ForbiddenError: class ForbiddenError extends Error {
    statusCode = 403;
  },
  errorHandler: jest.fn((error: Error, _req: any, res: any, _next: any) => {
    res.status((error as Error & { statusCode?: number }).statusCode || 500).json({ error: error.message });
  }),
}));

jest.mock('../routes/auth', () => ({
  __esModule: true,
  default: require('express').Router(),
}));

jest.mock('../routes/user', () => {
  const express = require('express');
  const router = express.Router();

  router.get('/me', (_req: any, res: any) => {
    res.json({ id: 'user-1' });
  });

  return { __esModule: true, default: router };
});

jest.mock('../routes/integrations', () => ({
  __esModule: true,
  default: require('express').Router(),
}));

jest.mock('../routes/redirects', () => ({
  __esModule: true,
  default: require('express').Router(),
}));

jest.mock('../routes/settings', () => ({
  __esModule: true,
  default: require('express').Router(),
}));

jest.mock('../modules/adPulse/routes', () => ({
  __esModule: true,
  default: require('express').Router(),
}));

import { createApiLimiter, createWebhookLimiter } from '../middleware/rateLimits';
import { createApp } from '../app';

const createApiLimiterMock = createApiLimiter as jest.MockedFunction<typeof createApiLimiter>;
const createWebhookLimiterMock = createWebhookLimiter as jest.MockedFunction<typeof createWebhookLimiter>;

describe('createApp', () => {
  afterEach(() => {
    jest.clearAllMocks();

    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }

    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }

    if (originalAdminUrl === undefined) {
      delete process.env.ADMIN_URL;
      return;
    }

    process.env.ADMIN_URL = originalAdminUrl;
  });

  it('returns API metadata at the root path', async () => {
    const response = await request(createApp()).get('/');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      service: 'AdPulse API',
      status: 'OK',
      health: '/health',
    });
  });

  it('returns a health payload without requiring an origin header', async () => {
    const response = await request(createApp()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'OK',
      database: 'OK',
      timestamp: expect.any(String),
    });
  });

  it('returns service unavailable when readiness checks fail', async () => {
    const response = await request(createApp({
      readinessCheck: async () => {
        throw new Error('database unavailable');
      },
    })).get('/health');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: 'ERROR',
      database: 'ERROR',
      timestamp: expect.any(String),
    });
  });

  it('trusts local and private proxy hops for forwarded client IPs', () => {
    expect(createApp().get('trust proxy')).toBe('loopback, linklocal, uniquelocal');
  });

  it('serves allowed preflight requests before the API limiter runs', async () => {
    const response = await request(createApp())
      .options('/api/users/me')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('keeps CORS headers on throttled API responses', async () => {
    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'http://localhost:5173');

    expect(response.status).toBe(429);
    expect(response.body).toEqual({ error: 'Too many requests from this IP, please try again later.' });
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('mounts the AdPulse Telegram webhook under the webhook limiter', async () => {
    createApiLimiterMock.mockImplementationOnce(() => (_req: any, _res: any, next: any) => next());
    createWebhookLimiterMock.mockImplementationOnce(() => (_req: any, res: any) => {
      res.status(429).json({ error: 'webhook limited' });
    });

    const response = await request(createApp())
      .post('/api/ad-pulse/telegram/webhook')
      .send({ update_id: 1 });

    expect(response.status).toBe(429);
    expect(response.body).toEqual({ error: 'webhook limited' });
  });

  it('does not apply the Telegram webhook limiter to sibling paths', async () => {
    createApiLimiterMock.mockImplementationOnce(() => (_req: any, _res: any, next: any) => next());
    createWebhookLimiterMock.mockImplementationOnce(() => (_req: any, res: any) => {
      res.status(429).json({ error: 'webhook limited' });
    });

    const response = await request(createApp())
      .post('/api/ad-pulse/telegram/webhooked')
      .send({ update_id: 1 });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Route not found' });
  });



  it('allows the default frontend origin when the environment is unset', async () => {
    delete process.env.FRONTEND_URL;

    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'http://localhost:3000');

    expect(response.status).toBe(429);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('allows the configured frontend origin from the environment', async () => {
    process.env.FRONTEND_URL = 'https://frontend.example';

    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'https://frontend.example');

    expect(response.status).toBe(429);
    expect(response.headers['access-control-allow-origin']).toBe('https://frontend.example');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('normalizes configured frontend URL paths before matching CORS origins', async () => {
    process.env.FRONTEND_URL = 'https://frontend.example/app/';

    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'https://frontend.example');

    expect(response.status).toBe(429);
    expect(response.headers['access-control-allow-origin']).toBe('https://frontend.example');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('allows the configured admin origin from the environment', async () => {
    process.env.ADMIN_URL = 'https://admin.example';

    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'https://admin.example');

    expect(response.status).toBe(429);
    expect(response.headers['access-control-allow-origin']).toBe('https://admin.example');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not allow localhost fallback origins in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://frontend.example';
    process.env.ADMIN_URL = 'https://admin.example';

    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'http://localhost:5173');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Not allowed by CORS' });
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows configured origins in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://frontend.example';
    process.env.ADMIN_URL = 'https://admin.example';

    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'https://frontend.example');

    expect(response.status).toBe(429);
    expect(response.headers['access-control-allow-origin']).toBe('https://frontend.example');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it.each([
    ['http://localhost:8787', false],
    ['HTTP://LOCALHOST:8788/', false],
    ['https://adpulse.example', true],
    [undefined, true],
  ])('upgrades insecure requests only where the site can be served over HTTPS (%s)', async (url, upgrades) => {
    process.env.NODE_ENV = 'production';
    if (url) process.env.FRONTEND_URL = url;
    else delete process.env.FRONTEND_URL;

    const policy = (await request(createApp()).get('/health')).headers['content-security-policy'].split(';').sort();
    const upgrade = 'upgrade-insecure-requests';

    expect(policy.includes(upgrade)).toBe(upgrades);
    expect(policy.filter((directive: string) => directive !== upgrade)).toEqual([
      "base-uri 'self'", "default-src 'self'", "font-src 'self' https: data:", "form-action 'self'", "frame-ancestors 'self'",
      "img-src 'self' data:", "object-src 'none'", "script-src 'self'", "script-src-attr 'none'", "style-src 'self' https: 'unsafe-inline'",
    ]);
  });

  it('rejects requests from disallowed origins', async () => {
    const response = await request(createApp())
      .get('/api/users/me')
      .set('Origin', 'https://evil.example');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Not allowed by CORS' });
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns a JSON 404 payload for unknown routes', async () => {
    const response = await request(createApp()).get('/missing');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Route not found' });
  });
});
