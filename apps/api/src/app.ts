import { requestRoutePrefix } from './lib/requestDiagnostics';
import express, { type RequestHandler } from 'express';
import path from 'node:path';
import cors from 'cors';
import helmet from 'helmet';
import prisma from './lib/database';
import { createApiLimiter, createPublicWriteLimiter, createWebhookLimiter } from './middleware/rateLimits';
import authRoutes from './routes/auth';
import userRoutes from './routes/user';
import integrationRoutes from './routes/integrations';
import redirectRoutes from './routes/redirects';
import settingsRoutes from './routes/settings';
import audienceRoutes from './routes/audience';
import audiencePublicRoutes from './routes/audiencePublic';
import workspaceRoutes from './routes/workspaces';
import adPulseRoutes from './modules/adPulse/routes';
import { smartLinkPagesService } from './modules/adPulse/smartLinks/smartLinkPagesService';
import { captureAdPulseIngestionRawBody } from './modules/adPulse/events/ingestionAuth';

import { errorHandler, ForbiddenError } from './middleware/errorHandler';
import { requestLogger } from './middleware/logger';
import { installServerExtension, type ServerExtension } from './serverExtension';

type ReadinessCheck = () => Promise<void>;

function normalizeOrigin(origin: string | undefined): string | null {
  const value = origin?.trim();
  if (!value) {
    return null;
  }

  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}

function buildAllowedOrigins() {
  const configuredOrigins = [
    process.env.FRONTEND_URL,
    process.env.ADMIN_URL,
  ]
    .map(normalizeOrigin)
    .filter((origin): origin is string => Boolean(origin));

  if (process.env.NODE_ENV === 'production') {
    return Array.from(new Set([
      ...configuredOrigins,
      'https://appleid.apple.com',
    ]));
  }

  return Array.from(new Set([
    normalizeOrigin(process.env.FRONTEND_URL) || 'http://localhost:3000',
    'http://localhost:5173',
    normalizeOrigin(process.env.ADMIN_URL) || 'http://localhost:5174',
    'https://appleid.apple.com',
  ]));
}

export async function checkReadiness(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

export function createApp(options: { readinessCheck?: ReadinessCheck; extension?: ServerExtension } = {}) {
  const { healthPath, rawBodyWebhooks = [], requestGuard, routes = [] } = installServerExtension(options.extension);
  const app = express();
  const readinessCheck = options.readinessCheck || checkReadiness;
  // Trust local/private ingress hops so req.ip and rate limiting use the forwarded client IP in containerized deployments.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(requestLogger);
  app.use(['/api', '/r'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  const allowedOrigins = buildAllowedOrigins();

  // Safari upgrades requests even on localhost, so an installation served over HTTP would lose its own scripts and API.
  const servedOverHttp = normalizeOrigin(process.env.FRONTEND_URL)?.startsWith('http://');
  app.use(helmet({
    referrerPolicy: { policy: 'no-referrer' },
    contentSecurityPolicy: servedOverHttp ? { directives: { upgradeInsecureRequests: null } } : undefined,
  }));
  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      callback(new ForbiddenError('Not allowed by CORS'));
    },
    credentials: true,
  }));

  const apiLimiter = createApiLimiter(rawBodyWebhooks);
  const webhookLimiter = createWebhookLimiter();
  const publicWriteLimiter = createPublicWriteLimiter();

  app.use('/api/', apiLimiter);
  if (requestGuard) app.use(['/api', '/r'], requestGuard);
  app.use('/api/integrations/telegram/customer-bot/webhook', webhookLimiter);
  app.use('/api/integrations/telegram/channel-tracker/webhook', webhookLimiter);
  app.use('/api/ad-pulse/telegram/webhook', webhookLimiter);
  app.use('/api/ad-pulse/payments/stripe/webhook', webhookLimiter);
  app.use('/api/ad-pulse/payments/apple-iap/webhook', webhookLimiter);
  app.use('/api/ad-pulse/payments/google-play/webhook', webhookLimiter);
  app.use('/api/ad-pulse/payments/shopify/webhook', webhookLimiter);
  app.use('/api/ad-pulse/payments/paddle/webhook', webhookLimiter);
  app.use('/api/ad-pulse/integrations/slack/events', webhookLimiter);
  app.use('/api/ad-pulse/integrations/discord/events', webhookLimiter);
  app.use('/api/ad-pulse/integrations/meta/messaging/webhook', webhookLimiter);
  app.use('/api/ad-pulse/integrations/meta-messaging/webhook', webhookLimiter);
  app.use('/api/ad-pulse/integrations/whatsapp-messaging/webhook', webhookLimiter);
  app.use('/api/ad-pulse/attribution/webhooks', webhookLimiter);
  app.use('/api/ad-pulse/ingestion', webhookLimiter);
  app.use('/api/ad-pulse/public', publicWriteLimiter);
  app.use('/api/public/audience', webhookLimiter);
  for (const path of rawBodyWebhooks) {
    app.use(path, webhookLimiter, express.raw({ type: 'application/json', limit: '1mb' }));
  }
  app.use('/api/ad-pulse/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }));
  app.use('/api/auth', express.json({ limit: '128kb' }));
  app.use('/api/auth', express.urlencoded({ extended: false, limit: '128kb', parameterLimit: 50 }));
  app.use([
    '/api/ad-pulse/ingestion',
    '/api/ad-pulse/payments/apple-iap/webhook',
    '/api/ad-pulse/payments/google-play/webhook',
    '/api/ad-pulse/payments/shopify/webhook',
    '/api/ad-pulse/payments/paddle/webhook',
    '/api/ad-pulse/attribution/webhooks',
  ], express.json({ limit: '1mb', verify: captureAdPulseIngestionRawBody }));
  app.use(['/api/public/audience', '/api/ad-pulse/public'], express.json({ limit: '256kb', verify: captureAdPulseIngestionRawBody }));
  app.use(express.json({ limit: '10mb', verify: captureAdPulseIngestionRawBody }));
  app.use(express.urlencoded({ extended: true, limit: '256kb', parameterLimit: 100 }));

  app.use('/api/auth', requestRoutePrefix('/api/auth'), authRoutes);
  app.use('/api/integrations', requestRoutePrefix('/api/integrations'), integrationRoutes);
  app.use('/api/users', requestRoutePrefix('/api/users'), userRoutes);
  for (const { path: routePath, router } of routes) {
    app.use(routePath, requestRoutePrefix(routePath), router);
  }
  app.use('/api/settings', requestRoutePrefix('/api/settings'), settingsRoutes);
  app.use('/api/audience', requestRoutePrefix('/api/audience'), audienceRoutes);
  app.use('/api/public/audience', requestRoutePrefix('/api/public/audience'), audiencePublicRoutes);
  app.use('/api/workspaces', requestRoutePrefix('/api/workspaces'), workspaceRoutes);
  app.use('/api/ad-pulse', requestRoutePrefix('/api/ad-pulse'), adPulseRoutes);
  app.use('/r', requestRoutePrefix('/r'), redirectRoutes);

  const frontendDirectory = process.env.ADPULSE_FRONTEND_DIR?.trim();
  if (frontendDirectory) {
    const frontendPath = path.resolve(frontendDirectory);
    app.use('/assets', express.static(path.join(frontendPath, 'assets'), { immutable: true, maxAge: '1y' }));
    app.get('/THIRD-PARTY-NOTICES.txt', (_req, res) => {
      res.sendFile(path.join(frontendPath, 'THIRD-PARTY-NOTICES.txt'));
    });
    app.get(['/p', '/s', '/p/:slug', '/s/:slug', '/p/*remainder', '/s/*remainder'], async (req, res) => {
      const slug = typeof req.params.slug === 'string' ? req.params.slug : null;
      const available = slug !== null && await smartLinkPagesService.isPublicPageAvailable(slug);
      res.set('Cache-Control', 'no-store');
      res.status(available ? 200 : 404).sendFile(path.join(frontendPath, 'index.html'), { cacheControl: false });
    });
    app.get(/^\/(?!api(?:\/|$)|r(?:\/|$)|assets(?:\/|$)|health(?:\/|$))/, (_req, res) => {
      res.sendFile(path.join(frontendPath, 'index.html'), { maxAge: 0 });
    });
  }

  app.get('/', (_req, res) => {
    res.json({
      service: 'AdPulse API',
      status: 'OK',
      health: '/health',
    });
  });

  const answerHealth: RequestHandler = async (_req, res) => {
    try {
      await readinessCheck();
      res.json({ status: 'OK', database: 'OK', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'ERROR', database: 'ERROR', timestamp: new Date().toISOString() });
    }
  };
  app.get('/health', answerHealth);
  if (healthPath) app.get(healthPath, answerHealth);

  app.use(errorHandler);
  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  return app;
}
