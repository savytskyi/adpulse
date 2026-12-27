import { getWorkspaceActorUserId, getWorkspaceOwnerUserId, getWorkspaceTenantScope } from '../../../modules/adPulse/workspace/workspaceScope';

describe('workspaceScope', () => {
  it('uses the resolved workspace owner in the explicit tenant scope', () => {
    const req = {
      user: { id: 'caller-1' },
      workspace: {
        id: 'workspace-1',
        ownerUserId: 'owner-1',
        isDefaultOwnerWorkspace: true,
      },
    } as any;

    expect(getWorkspaceOwnerUserId(req)).toBe('owner-1');
    expect(getWorkspaceTenantScope(req)).toEqual({ userId: 'owner-1', workspaceId: 'workspace-1' });
  });

  it('does not special-case non-default owner workspaces', () => {
    const req = {
      user: { id: 'owner-1' },
      workspace: {
        id: 'workspace-2',
        ownerUserId: 'owner-1',
        isDefaultOwnerWorkspace: false,
      },
    } as any;

    expect(getWorkspaceTenantScope(req)).toEqual({ userId: 'owner-1', workspaceId: 'workspace-2' });
  });

  it('keeps actor identity explicit and separate from workspace owner identity', () => {
    const req = {
      user: { id: 'caller-1' },
      workspace: {
        ownerUserId: 'owner-1',
      },
    } as any;

    expect(getWorkspaceActorUserId(req)).toBe('caller-1');
  });

  it('does not fall back to the authenticated user when workspace is missing', () => {
    const req = { user: { id: 'caller-1' } } as any;

    expect(() => getWorkspaceOwnerUserId(req)).toThrow('Active workspace selection is required');
    expect(() => getWorkspaceTenantScope(req)).toThrow('Active workspace selection is required');
  });

  it('requires an authenticated actor when actor identity is requested', () => {
    expect(() => getWorkspaceActorUserId({ workspace: { ownerUserId: 'owner-1' } } as any)).toThrow('Unauthorized');
  });
});
