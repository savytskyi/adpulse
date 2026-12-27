jest.mock('../../middleware/auth', () => ({
  authenticate: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../middleware/workspace', () => ({
  requireWorkspaceHeader: jest.fn((_req: any, _res: any, next: any) => next()),
  resolveWorkspace: jest.fn((_req: any, _res: any, next: any) => next()),
  requireWorkspaceOwner: jest.fn((_req: any, _res: any, next: any) => next()),
  requireWorkspaceWrite: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../middleware/errorHandler', () => ({
  asyncHandler: jest.fn((handler: any) => handler),
}));

jest.mock('../../middleware/validation', () => ({
  validate: jest.fn(() => (_req: any, _res: any, next: any) => next()),
  audienceSchemas: {
    mergePeople: {},
    addIdentity: {},
  },
}));

jest.mock('../../modules/adPulse/workspace/subscriptionAccess', () => ({
  requireActiveSubscription: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../modules/adPulse/audience/audienceController', () => ({
  addAudienceIdentity: jest.fn(),
  deleteAudienceIdentity: jest.fn(),
  deleteAudiencePerson: jest.fn(),
  getAudienceOverview: jest.fn(),
  getAudiencePerson: jest.fn(),
  getAudienceWebhookSetup: jest.fn(),
  listAudienceEvents: jest.fn(),
  listAudiencePeople: jest.fn(),
  listAudienceSources: jest.fn(),
  mergeAudiencePeople: jest.fn(),
  rotateAudienceWebhookSecret: jest.fn(),
}));

import audienceRoutes from '../../routes/audience';
import { requireWorkspaceHeader, requireWorkspaceWrite } from '../../middleware/workspace';
import { requireActiveSubscription } from '../../modules/adPulse/workspace/subscriptionAccess';

describe('Audience API subscription gate', () => {
  it('requires an active workspace selection before audience API routes', () => {
    const hasGlobalWorkspaceGate = (audienceRoutes as any).stack.some((entry: any) => (
      !entry.route && entry.handle === requireWorkspaceHeader
    ));

    expect(hasGlobalWorkspaceGate).toBe(true);
  });

  it('does not require an active subscription before audience API routes', () => {
    const hasGlobalGate = (audienceRoutes as any).stack.some((entry: any) => (
      !entry.route && entry.handle === requireActiveSubscription
    ));

    expect(hasGlobalGate).toBe(false);
  });

  it.each([
    ['get', '/overview'],
    ['get', '/people'],
    ['get', '/people/:id'],
    ['get', '/sources'],
    ['get', '/events'],
  ])('allows workspace members to read free audience data for %s %s', (method, path) => {
    const layer = (audienceRoutes as any).stack.find((entry: any) => entry.route?.path === path && entry.route.methods[method]);
    expect(layer?.route?.stack?.some((entry: any) => entry.handle === requireWorkspaceWrite)).toBe(false);
    expect(layer?.route?.stack?.some((entry: any) => entry.handle === requireActiveSubscription)).toBe(false);
  });

  it.each([
    ['get', '/webhook'],
    ['post', '/webhook/rotate'],
  ])('allows owners to manage free audience webhooks for %s %s', (method, path) => {
    const layer = (audienceRoutes as any).stack.find((entry: any) => entry.route?.path === path && entry.route.methods[method]);
    expect(layer?.route?.stack?.some((entry: any) => entry.handle === requireWorkspaceWrite)).toBe(true);
    expect(layer?.route?.stack?.some((entry: any) => entry.handle === requireActiveSubscription)).toBe(false);
  });

  it.each([
    ['delete', '/people/:id'],
    ['post', '/people/:id/merge'],
    ['post', '/people/:id/identity'],
    ['delete', '/people/:id/identity/:identityId'],
  ])('requires workspace write access without subscription for free audience mutations %s %s', (method, path) => {
    const layer = (audienceRoutes as any).stack.find((entry: any) => entry.route?.path === path && entry.route.methods[method]);
    expect(layer?.route?.stack?.some((entry: any) => entry.handle === requireWorkspaceWrite)).toBe(true);
    expect(layer?.route?.stack?.some((entry: any) => entry.handle === requireActiveSubscription)).toBe(false);
  });
});
