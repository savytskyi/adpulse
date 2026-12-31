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
  requireAccessTo: jest.fn((purpose: string) => Object.assign((_req: any, _res: any, next: any) => next(), { purpose })),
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
import { requireWorkspaceHeader, requireWorkspaceOwner, requireWorkspaceWrite } from '../../middleware/workspace';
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

  const handles = (method: string, path: string) => (audienceRoutes as any).stack
    .find((entry: any) => entry.route?.path === path && entry.route.methods[method]).route.stack.map((entry: any) => entry.handle);

  it.each(['/overview', '/people', '/people/:id', '/sources', '/events'])('lets members with access to stored data read %s', (path) => {
    expect(handles('get', path).some((handle: any) => handle.purpose === 'read')).toBe(true);
    expect(handles('get', path)).not.toContain(requireWorkspaceWrite);
  });

  it.each([
    ['get', '/webhook'], ['post', '/webhook/rotate'], ['post', '/people/:id/merge'], ['post', '/people/:id/identity'],
  ])('needs the owner and full access for %s %s', (method, path) => {
    expect(handles(method, path)).toEqual(expect.arrayContaining([requireActiveSubscription, requireWorkspaceWrite]));
  });

  it.each([
    ['/people/:id', requireWorkspaceOwner], ['/people/:id/identity/:identityId', requireWorkspaceWrite],
  ])('lets the owner delete %s without access', (path, guard) => {
    expect(handles('delete', path)).toContain(guard);
    expect(handles('delete', path)).not.toContain(requireActiveSubscription);
    expect(handles('delete', path).some((handle: any) => handle.purpose)).toBe(false);
  });
});
