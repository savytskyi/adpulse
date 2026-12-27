import { requireWorkspaceHeader, requireWorkspaceOwner, requireWorkspaceWrite, WORKSPACE_HEADER } from '../../middleware/workspace';

describe('workspace middleware', () => {
  it('allows the workspace owner', () => {
    const next = jest.fn();

    requireWorkspaceOwner({
      user: { id: 'owner-1' },
      workspace: { ownerUserId: 'owner-1' },
    } as any, {} as any, next);

    expect(next).toHaveBeenCalledWith();
  });

  it('rejects owner-role members who are not the workspace owner', () => {
    const next = jest.fn();

    requireWorkspaceOwner({
      user: { id: 'member-1' },
      workspace: { ownerUserId: 'owner-1', role: 'OWNER', canWrite: true },
    } as any, {} as any, next);

    expect(next.mock.calls[0]?.[0]).toMatchObject({ statusCode: 403 });
  });

  it('allows write access only when the resolved workspace can be written', () => {
    const ownerNext = jest.fn();
    const guestNext = jest.fn();

    requireWorkspaceWrite({ workspace: { canWrite: true } } as any, {} as any, ownerNext);
    requireWorkspaceWrite({ workspace: { canWrite: false } } as any, {} as any, guestNext);

    expect(ownerNext).toHaveBeenCalledWith();
    expect(guestNext.mock.calls[0]?.[0]).toMatchObject({ statusCode: 403 });
  });

  it('requires an explicit active workspace header', () => {
    const selectedNext = jest.fn();
    const missingNext = jest.fn();
    const blankNext = jest.fn();

    requireWorkspaceHeader({ get: jest.fn((name) => name === WORKSPACE_HEADER ? 'workspace-1' : undefined) } as any, {} as any, selectedNext);
    requireWorkspaceHeader({ get: jest.fn(() => undefined) } as any, {} as any, missingNext);
    requireWorkspaceHeader({ get: jest.fn(() => '   ') } as any, {} as any, blankNext);

    expect(selectedNext).toHaveBeenCalledWith();
    expect(missingNext.mock.calls[0]?.[0]).toMatchObject({ statusCode: 400, message: 'Active workspace selection is required' });
    expect(blankNext.mock.calls[0]?.[0]).toMatchObject({ statusCode: 400, message: 'Active workspace selection is required' });
  });
});
