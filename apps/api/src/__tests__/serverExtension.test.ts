import express from 'express';
import request from 'supertest';
import type { ServerExtension } from '../serverExtension';

jest.mock('../lib/database', () => ({ __esModule: true, default: { $queryRaw: jest.fn().mockResolvedValue([{ ok: 1 }]) } }));

type ExtensionModule = typeof import('../serverExtension');

/** The choice lasts for the whole process, so every test loads the modules again. */
function load(deployment?: string) {
  if (deployment === undefined) delete process.env.ADPULSE_DEPLOYMENT;
  else process.env.ADPULSE_DEPLOYMENT = deployment;
  jest.resetModules();
  return require('../serverExtension') as ExtensionModule;
}

function commercial(module: ExtensionModule, more: Partial<ServerExtension> = {}): ServerExtension {
  return { entitlements: { ...module.communityExtension.entitlements, deniedMessage: 'Subscribe first', hasAccess: () => Promise.resolve(false) }, ...more };
}

const originalDeployment = process.env.ADPULSE_DEPLOYMENT;
afterAll(() => {
  if (originalDeployment === undefined) delete process.env.ADPULSE_DEPLOYMENT;
  else process.env.ADPULSE_DEPLOYMENT = originalDeployment;
});

describe('server extension', () => {
  it('gives full access without configuration in the community edition', async () => {
    const { serverExtension } = load();
    const { entitlements } = serverExtension();
    const workspace = { id: 'workspace-1', ownerUserId: 'user-1' };
    await expect(entitlements.hasAccess(workspace, { refreshPastDue: true })).resolves.toBe(true);
    await expect(entitlements.filterScheduledXSync([workspace])).resolves.toEqual(new Set(['workspace-1']));
  });

  it('refuses hosted mode without a commercial extension', () => {
    const module = load('hosted');
    expect(() => module.installServerExtension()).toThrow('needs the commercial extension');
    expect(() => module.serverExtension()).toThrow('needs the commercial extension');
    // Wrapping the community rules in a new object does not get around the check.
    expect(() => module.installServerExtension({ ...module.communityExtension })).toThrow('needs the commercial extension');
  });

  it.each(['Hosted', 'production', 'self-hostd'])('takes the mode %s neither for hosted nor for self-hosted', (mode) => {
    const module = load(mode);
    expect(() => module.serverExtension()).toThrow('ADPULSE_DEPLOYMENT must be self-hosted or hosted');
    expect(() => module.installServerExtension(commercial(module))).toThrow('ADPULSE_DEPLOYMENT must be self-hosted or hosted');
  });

  it('refuses a commercial extension outside hosted mode', () => {
    const module = load();
    expect(() => module.installServerExtension(commercial(module))).toThrow('needs ADPULSE_DEPLOYMENT=hosted');
  });

  it('keeps the first extension and its rules for the lifetime of the process', () => {
    const module = load('hosted');
    const first = commercial(module);
    const active = module.installServerExtension(first);
    expect(module.installServerExtension(first)).toBe(active);
    expect(() => module.installServerExtension(commercial(module))).toThrow('already fixed');
    expect(Object.isFrozen(active)).toBe(true);
    expect(() => { (active.entitlements as { hasAccess: unknown }).hasAccess = () => Promise.resolve(true); }).toThrow(TypeError);
  });

  it('sends a stable code and the text of the edition when access is missing', async () => {
    const module = load('hosted');
    module.installServerExtension(commercial(module));
    const { assertActiveWorkspaceSubscription } = require('../modules/adPulse/workspace/subscriptionAccess') as typeof import('../modules/adPulse/workspace/subscriptionAccess');
    await expect(assertActiveWorkspaceSubscription('workspace-1', 'user-1')).rejects.toMatchObject({
      statusCode: 403, code: 'ENTITLEMENT_REQUIRED', message: 'Subscribe first',
    });
  });
});

describe('access purposes', () => {
  const request = (canWrite = true) => ({ workspace: { id: 'w1', ownerUserId: 'o1', canWrite }, params: { platform: 'meta' } }) as any;

  it('tells the policy what the access is for and which provider', async () => {
    const module = load('hosted');
    const hasAccess = jest.fn().mockResolvedValue(true);
    const extension = commercial(module);
    module.installServerExtension({ ...extension, entitlements: { ...extension.entitlements, hasAccess } });
    const access = require('../modules/adPulse/workspace/subscriptionAccess') as typeof import('../modules/adPulse/workspace/subscriptionAccess');
    const next = jest.fn();
    await access.requireActiveSubscription(request(false), {} as any, next);
    await access.requireAccessTo('connect')(request(), {} as any, next);
    await access.requireAccessTo('connect', 'stripe')(request(), {} as any, next);
    expect(hasAccess.mock.calls.map(([, options]) => options)).toEqual([
      { refreshPastDue: false },
      { refreshPastDue: true, purpose: 'connect', provider: 'meta' },
      { refreshPastDue: true, purpose: 'connect', provider: 'stripe' },
    ]);
    expect(next.mock.calls).toEqual([[], [], []]);
    hasAccess.mockResolvedValue(false);
    await access.requireAccessTo('read')(request(), {} as any, next);
    expect(next).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'ENTITLEMENT_REQUIRED' }));
  });

  it('reports a completed sync, and a failing listener does not fail the sync', async () => {
    const module = load('hosted');
    const onProviderSyncCompleted = jest.fn().mockRejectedValue(new Error('down'));
    module.installServerExtension(commercial(module, { onProviderSyncCompleted }));
    const { reportProviderSyncCompleted } = require('../modules/adPulse/workspace/subscriptionAccess') as typeof import('../modules/adPulse/workspace/subscriptionAccess');
    const workspace = { id: 'w1', ownerUserId: 'o1' };
    await expect(reportProviderSyncCompleted(workspace, 'meta')).resolves.toBeUndefined();
    expect(onProviderSyncCompleted).toHaveBeenCalledWith({ workspace, provider: 'meta' });
  });
});

describe('extension routes', () => {
  it('lets the edition refuse a request before any route and its body', async () => {
    const module = load('hosted');
    const seen: string[] = [];
    const extension = commercial(module, {
      requestGuard: (req, res, next) => {
        seen.push(`${req.originalUrl} ${String(req.body)}`);
        if (req.method === 'POST') res.status(403).json({ code: 'READ_ONLY' });
        else next();
      },
    });
    const { createApp } = require('../app') as typeof import('../app');
    const app = createApp({ extension });

    await request(app).post('/api/auth/register').send({ email: 'a@example.test' }).expect(403, { code: 'READ_ONLY' });
    await request(app).get('/api/auth/capabilities').expect(200);
    await request(app).get('/health').expect(200);
    expect(seen).toEqual(['/api/auth/register undefined', '/api/auth/capabilities undefined']);
  });

  it('answers a health path of the edition like its own, without a rate limit, and community has no such path (CORE-10)', async () => {
    const module = load('hosted');
    const { createApp } = require('../app') as typeof import('../app');
    let isReady = true;
    const readinessCheck = () => (isReady ? Promise.resolve() : Promise.reject(new Error('down')));
    const app = createApp({ readinessCheck, extension: commercial(module, { healthPath: '/health/edition' }) });
    const { body, headers } = await request(app).get('/health/edition').expect(200);
    expect(body).toMatchObject({ status: 'OK', database: 'OK' });
    expect(Object.keys(headers).filter((name) => name.startsWith('x-ratelimit') || name.startsWith('ratelimit'))).toEqual([]);
    isReady = false;
    await request(app).get('/health/edition').expect(503);
    await request(app).get('/health').expect(503);

    load();
    const community = (require('../app') as typeof import('../app')).createApp({ readinessCheck: () => Promise.resolve() });
    await request(community).get('/health').expect(200);
    await request(community).get('/health/edition').expect(404);
  });

  it('mounts the routes of the edition and hands its signed webhooks the raw body', async () => {
    const module = load('hosted');
    const router = express.Router();
    router.post('/hook', (req, res) => { res.json({ raw: Buffer.isBuffer(req.body), body: String(req.body) }); });
    router.post('/json', (req, res) => { res.json(req.body); });
    const extension = commercial(module, { routes: [{ path: '/api/extra', router }], rawBodyWebhooks: ['/api/extra/hook'] });
    const { createApp } = require('../app') as typeof import('../app');
    const app = createApp({ extension });

    await request(app).post('/api/extra/hook').type('json').send('{"a": 1}').expect(200, { raw: true, body: '{"a": 1}' });
    await request(app).post('/api/extra/json').send({ a: 1 }).expect(200, { a: 1 });
  });

  it.each([
    ['get', '/api/ad-pulse/billing'], ['get', '/api/subscriptions/plans'], ['post', '/api/subscriptions/create-stripe-subscription'],
    ['post', '/api/payments/create-setup-intent'], ['post', '/api/webhooks/stripe'], ['get', '/api/admin/users'],
    ['get', '/api/ad-pulse/attribution/summary'], ['get', '/api/settings/faqs'], ['get', '/api/settings/privacy-policy'],
  ] as const)('has no %s %s in the community edition', async (method, path) => {
    load();
    const { createApp } = require('../app') as typeof import('../app');
    const response = await request(createApp())[method](path);
    // Paths under /api/ad-pulse and /api/settings ask for a session first, whatever the path is.
    expect([401, 404]).toContain(response.status);
    if (!path.startsWith('/api/ad-pulse')) expect(response.status).toBe(404);
  });
});
