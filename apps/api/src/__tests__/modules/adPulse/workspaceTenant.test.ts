jest.mock('../../../lib/database', () => ({
  workspace: {
    findFirst: jest.fn(),
  },
}));

import {
  resolveTenantWorkspaceScope,
  tenantCreate,
  tenantWhere,
} from '../../../modules/adPulse/workspace/workspaceTenant';

describe('workspaceTenant', () => {
  it('returns normalized tenant scopes for valid input', async () => {
    await expect(resolveTenantWorkspaceScope({
      userId: ' user-1 ',
      workspaceId: ' workspace-1 ',
    })).resolves.toEqual({ userId: 'user-1', workspaceId: 'workspace-1' });

    expect(tenantWhere({ userId: 'user-1', workspaceId: 'workspace-1' })).toEqual({
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });
    expect(tenantCreate({ userId: 'user-1', workspaceId: 'workspace-1' })).toEqual({
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });
  });

  it('rejects malformed runtime scopes before Prisma filters are built', async () => {
    await expect(resolveTenantWorkspaceScope('user-1' as any)).rejects.toThrow('Active workspace selection is required');
    await expect(resolveTenantWorkspaceScope({ userId: 'user-1' } as any)).rejects.toThrow('Active workspace selection is required');

    expect(() => tenantWhere({ userId: 'user-1', workspaceId: '   ' } as any)).toThrow('Active workspace selection is required');
  });
});
