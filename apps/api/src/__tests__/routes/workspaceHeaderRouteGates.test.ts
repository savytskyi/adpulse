import workspaceRoutes from '../../routes/workspaces';
import { requireWorkspaceHeader, requireWorkspaceOwner } from '../../middleware/workspace';

function routeLayer(router: any, method: string, path: string) {
  return router.stack.find((entry: any) => entry.route?.path === path && entry.route.methods[method]);
}

function routeHasHandle(router: any, method: string, path: string, handle: unknown) {
  return Boolean(routeLayer(router, method, path)?.route?.stack?.some((entry: any) => entry.handle === handle));
}

function stackIndex(router: any, predicate: (entry: any) => boolean) {
  return router.stack.findIndex(predicate);
}

describe('workspace header route gates', () => {
  it('keeps workspace list, creation, and invite acceptance unscoped', () => {
    expect(routeHasHandle(workspaceRoutes, 'get', '/', requireWorkspaceHeader)).toBe(false);
    expect(routeHasHandle(workspaceRoutes, 'post', '/', requireWorkspaceHeader)).toBe(false);
    expect(routeHasHandle(workspaceRoutes, 'get', '/invitations/:token', requireWorkspaceHeader)).toBe(false);
    expect(routeHasHandle(workspaceRoutes, 'post', '/invitations/:token/accept', requireWorkspaceHeader)).toBe(false);
  });

  it('requires selected workspace before current workspace management routes', () => {
    const headerGateIndex = stackIndex(workspaceRoutes, (entry) => !entry.route && entry.handle === requireWorkspaceHeader);
    const membersRouteIndex = stackIndex(workspaceRoutes, (entry) => entry.route?.path === '/current/members');

    expect(headerGateIndex).toBeGreaterThan(-1);
    expect(membersRouteIndex).toBeGreaterThan(headerGateIndex);
  });

  it.each([
    ['get', '/current/members'],
    ['post', '/current/invitations'],
    ['delete', '/current/invitations/:invitationId'],
    ['delete', '/current/members/:memberId'],
  ])('requires owner access for workspace management %s %s', (method, path) => {
    expect(routeHasHandle(workspaceRoutes, method, path, requireWorkspaceOwner)).toBe(true);
  });
});
