import prisma from '../../lib/database';
import { Prisma } from '../../generated/prisma/client';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../middleware/errorHandler';
import { WorkspaceService } from '../../services/workspaceService';
import { EmailService } from '../../services/emailService';

jest.mock('../../lib/database', () => ({
  __esModule: true,
  default: {
    subscription: {
      updateMany: jest.fn(),
    },
    user: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    workspace: {
      create: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    workspaceInvitation: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    workspaceMember: {
      create: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

jest.mock('../../services/emailService', () => ({
  EmailService: jest.fn().mockImplementation(() => ({
    sendWorkspaceInvitationEmail: jest.fn(),
    isConfigured: () => true,
  })),
}));

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const MockedEmailService = EmailService as jest.MockedClass<typeof EmailService>;

describe('WorkspaceService', () => {
  let service: WorkspaceService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new WorkspaceService();
    mockedPrisma.workspaceInvitation.updateMany.mockResolvedValue({ count: 0 } as any);
    (mockedPrisma.$transaction as jest.Mock).mockImplementation(async (callback: (tx: any) => Promise<unknown>) => callback({
      user: {
        create: mockedPrisma.user.create,
      },
      workspace: {
        create: mockedPrisma.workspace.create,
        findMany: mockedPrisma.workspace.findMany,
      },
      workspaceMember: {
        create: mockedPrisma.workspaceMember.create,
        findFirst: mockedPrisma.workspaceMember.findFirst,
        upsert: jest.fn(),
      },
      workspaceInvitation: {
        create: mockedPrisma.workspaceInvitation.create,
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $queryRaw: jest.fn(),
    }));
  });

  it('returns an existing default workspace', async () => {
    const workspace = { id: 'workspace-1', name: 'Owner', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst.mockResolvedValue({ workspaceId: workspace.id, workspace } as any);

    await expect(service.ensureDefaultWorkspace({ id: 'owner-1', name: 'Owner', email: 'owner@example.com' } as any)).resolves.toBe(workspace);

    expect(mockedPrisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('recovers when another request creates the default workspace first', async () => {
    const workspace = { id: 'workspace-1', name: 'Owner', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ workspaceId: workspace.id, workspace } as any);

    await expect(service.ensureDefaultWorkspace({ id: 'owner-1', name: 'Owner', email: 'owner@example.com' } as any)).resolves.toBe(workspace);

    expect(mockedPrisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('creates an additional owned workspace before requiring a subscription', async () => {
    const defaultWorkspace = { id: 'workspace-default', name: 'Owner', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst.mockResolvedValue({ workspaceId: defaultWorkspace.id, workspace: defaultWorkspace } as any);
    mockedPrisma.workspace.create.mockResolvedValue({
      id: 'workspace-2',
      name: 'Client Brand',
      ownerUserId: 'owner-1',
      createdAt: new Date(),
      _count: { members: 1 },
    } as any);

    await expect(service.createOwnedWorkspace({
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      preferredCurrency: 'USD',
    } as any, ' Client Brand ')).resolves.toEqual(expect.objectContaining({
      id: 'workspace-2',
      name: 'Client Brand',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }));

    expect(mockedPrisma.user.create).not.toHaveBeenCalled();
    expect(mockedPrisma.workspace.create).toHaveBeenCalledWith({
      data: {
        name: 'Client Brand',
        ownerUserId: 'owner-1',
        members: { create: { userId: 'owner-1', role: 'OWNER' } },
      },
      include: { _count: { select: { members: true } } },
    });

  });

  it('allows the same real user to own multiple workspaces without creating data users', async () => {
    const defaultWorkspace = { id: 'workspace-default', name: 'Owner', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst.mockResolvedValue({ workspaceId: defaultWorkspace.id, workspace: defaultWorkspace } as any);
    mockedPrisma.workspace.create
      .mockResolvedValueOnce({
        id: 'workspace-2',
        name: 'Client Brand',
        ownerUserId: 'owner-1',
      createdAt: new Date(),
      _count: { members: 1 },
      } as any)
      .mockResolvedValueOnce({
        id: 'workspace-3',
        name: 'Second Brand',
        ownerUserId: 'owner-1',
      createdAt: new Date(),
      _count: { members: 1 },
      } as any);

    await service.createOwnedWorkspace({
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      preferredCurrency: 'USD',
    } as any, 'Client Brand');
    await service.createOwnedWorkspace({
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      preferredCurrency: 'USD',
    } as any, 'Second Brand');

    expect(mockedPrisma.user.create).not.toHaveBeenCalled();
    expect(mockedPrisma.workspace.create).toHaveBeenNthCalledWith(1, {
      data: {
        name: 'Client Brand',
        ownerUserId: 'owner-1',
        members: { create: { userId: 'owner-1', role: 'OWNER' } },
      },
      include: { _count: { select: { members: true } } },
    });
    expect(mockedPrisma.workspace.create).toHaveBeenNthCalledWith(2, {
      data: {
        name: 'Second Brand',
        ownerUserId: 'owner-1',
        members: { create: { userId: 'owner-1', role: 'OWNER' } },
      },
      include: { _count: { select: { members: true } } },
    });
  });

  it('does not lock or create separate workspace data users for new workspaces', async () => {
    const lockOwner = jest.fn();
    const defaultWorkspace = { id: 'workspace-default', name: 'Owner', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst.mockResolvedValue({ workspaceId: defaultWorkspace.id, workspace: defaultWorkspace } as any);
    mockedPrisma.workspace.create.mockResolvedValue({
      id: 'workspace-2',
      name: 'Client Brand',
      ownerUserId: 'owner-1',
      createdAt: new Date(),
      _count: { members: 1 },
    } as any);
    (mockedPrisma.$transaction as jest.Mock).mockImplementationOnce(async (callback: (tx: any) => Promise<unknown>) => callback({
      workspace: { create: mockedPrisma.workspace.create },
      workspaceMember: { create: mockedPrisma.workspaceMember.create },
      $queryRaw: lockOwner,
    }));

    await service.createOwnedWorkspace({
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      preferredCurrency: 'USD',
    } as any, 'Client Brand');

    expect(lockOwner).not.toHaveBeenCalled();
    expect(mockedPrisma.user.create).not.toHaveBeenCalled();
  });

  it('requires an explicit workspace id when resolving access', async () => {
    await expect(service.resolveAccess({ id: 'member-1', name: 'Member', email: 'member@example.com' } as any, '   '))
      .rejects.toThrow(BadRequestError);

    expect(mockedPrisma.workspaceMember.findFirst).not.toHaveBeenCalled();
  });

  it('treats malformed owner-role memberships as read-only unless the user is the workspace owner', async () => {
    const workspace = { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst
      .mockResolvedValueOnce({ workspaceId: 'workspace-default', workspace: { id: 'workspace-default', name: 'Guest', ownerUserId: 'guest-1' } } as any)
      .mockResolvedValueOnce({ workspaceId: workspace.id, role: 'OWNER', workspace } as any);

    await expect(service.resolveAccess({ id: 'member-1', name: 'Member', email: 'member@example.com' } as any, 'workspace-1'))
      .resolves.toEqual(expect.objectContaining({ role: 'GUEST', canWrite: false }));
  });

  it('marks the owner default workspace when resolving access', async () => {
    const defaultWorkspace = { id: 'workspace-default', name: 'Owner', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst
      .mockResolvedValueOnce({ workspaceId: defaultWorkspace.id, workspace: defaultWorkspace } as any)
      .mockResolvedValueOnce({ workspaceId: defaultWorkspace.id, role: 'OWNER', workspace: defaultWorkspace } as any);

    await expect(service.resolveAccess({ id: 'owner-1', name: 'Owner', email: 'owner@example.com' } as any, 'workspace-default'))
      .resolves.toEqual(expect.objectContaining({ id: 'workspace-default', isDefaultOwnerWorkspace: true }));
  });

  it('marks additional owner workspaces as non-default for legacy AdPulse data', async () => {
    const defaultWorkspace = { id: 'workspace-default', name: 'Owner', ownerUserId: 'owner-1' };
    const secondWorkspace = { id: 'workspace-2', name: 'Brand 2', ownerUserId: 'owner-1' };
    mockedPrisma.workspaceMember.findFirst
      .mockResolvedValueOnce({ workspaceId: defaultWorkspace.id, workspace: defaultWorkspace } as any)
      .mockResolvedValueOnce({ workspaceId: secondWorkspace.id, role: 'OWNER', workspace: secondWorkspace } as any);

    await expect(service.resolveAccess({ id: 'owner-1', name: 'Owner', email: 'owner@example.com' } as any, 'workspace-2'))
      .resolves.toEqual(expect.objectContaining({ id: 'workspace-2', isDefaultOwnerWorkspace: false }));
  });

  it('updates workspace name and domain settings for owners', async () => {
    mockedPrisma.workspace.update.mockResolvedValue({
      id: 'workspace-1',
      name: 'New Workspace',
      domainRatingTarget: 'example.com',
      updatedAt: new Date('2026-06-11T12:00:00.000Z'),
    } as any);

    await expect(service.updateSettings({
      id: 'workspace-1',
      name: 'Old Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, {
      name: ' New Workspace ',
      domainRatingTarget: ' https://www.Example.com/path ',
    })).resolves.toEqual({
      id: 'workspace-1',
      name: 'New Workspace',
      domainRatingTarget: 'example.com',
      updatedAt: '2026-06-11T12:00:00.000Z',
    });

    expect(mockedPrisma.workspace.update).toHaveBeenCalledWith({
      where: { id: 'workspace-1' },
      data: {
        name: 'New Workspace',
        domainRatingTarget: 'example.com',
      },
      select: {
        name: true,
        domainRatingTarget: true,
        id: true,
        updatedAt: true,
      },
    });
  });

  it('normalizes listed workspace roles from the canonical owner relationship', async () => {
    mockedPrisma.workspaceMember.findFirst.mockResolvedValue({
      workspaceId: 'workspace-default',
      workspace: { id: 'workspace-default', name: 'Owner Workspace', ownerUserId: 'member-1' },
    } as any);
    mockedPrisma.workspaceMember.findMany.mockResolvedValue([
      {
        role: 'GUEST',
        workspace: {
          id: 'workspace-owned',
          name: 'Owned Workspace',
          ownerUserId: 'member-1',
          owner: { name: 'Member', email: 'member@example.com' },
          _count: { members: 1 },
          createdAt: new Date('2026-05-21T00:00:00.000Z'),
        },
      },
      {
        role: 'OWNER',
        workspace: {
          id: 'workspace-guest',
          name: 'Guest Workspace',
          ownerUserId: 'owner-1',
          owner: { name: 'Owner', email: 'owner@example.com' },
          _count: { members: 2 },
          createdAt: new Date('2026-05-21T00:00:00.000Z'),
        },
      },
    ] as any);

    await expect(service.listForUser({ id: 'member-1', name: 'Member', email: 'member@example.com' } as any)).resolves.toEqual([
      expect.objectContaining({ id: 'workspace-owned', role: 'OWNER', canWrite: true }),
      expect.objectContaining({ id: 'workspace-guest', role: 'GUEST', canWrite: false }),
    ]);
  });

  it('expires stale pending invitations before listing workspace members', async () => {
    mockedPrisma.workspaceMember.findMany.mockResolvedValue([]);
    mockedPrisma.workspaceInvitation.findMany.mockResolvedValue([]);

    await expect(service.listMembers({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    })).resolves.toEqual({ members: [], invitations: [] });

    expect(mockedPrisma.workspaceInvitation.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        status: 'PENDING',
        expiresAt: { lte: expect.any(Date) },
      },
      data: { status: 'EXPIRED' },
    });
    expect(mockedPrisma.workspaceInvitation.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('rejects workspace access after membership is removed', async () => {
    const defaultWorkspace = { id: 'workspace-default', name: 'Guest', ownerUserId: 'guest-1' };
    mockedPrisma.workspaceMember.findFirst
      .mockResolvedValueOnce({ workspaceId: defaultWorkspace.id, workspace: defaultWorkspace } as any)
      .mockResolvedValueOnce(null as any);

    await expect(service.resolveAccess({ id: 'guest-1', name: 'Guest', email: 'guest@example.com' } as any, 'removed-workspace'))
      .rejects.toThrow(ForbiddenError);
  });

  it('rejects duplicate pending invitations for the same workspace email', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue(null);
    mockedPrisma.workspaceInvitation.findFirst.mockResolvedValue({ id: 'invite-1' } as any);

    await expect(service.invite({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, { id: 'owner-1', email: 'owner@example.com', name: 'Owner' } as any, ' Guest@Example.com '))
      .rejects.toThrow(ConflictError);

    expect(mockedPrisma.workspaceInvitation.create).not.toHaveBeenCalled();
    expect(MockedEmailService).not.toHaveBeenCalled();
  });

  it('rejects inviting the workspace owner email', async () => {
    await expect(service.invite({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, { id: 'owner-1', email: 'Owner@Example.com', name: 'Owner' } as any, ' owner@example.com '))
      .rejects.toThrow(BadRequestError);

    expect(mockedPrisma.workspaceInvitation.create).not.toHaveBeenCalled();
  });

  it('rejects inviting an existing workspace member', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'guest-1' } as any);
    mockedPrisma.workspaceMember.findUnique.mockResolvedValue({ id: 'member-1' } as any);

    await expect(service.invite({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, { id: 'owner-1', email: 'owner@example.com', name: 'Owner' } as any, 'guest@example.com'))
      .rejects.toThrow(ConflictError);

    expect(mockedPrisma.workspaceMember.findUnique).toHaveBeenCalledWith({
      where: {
        workspaceId_userId: {
          workspaceId: 'workspace-1',
          userId: 'guest-1',
        },
      },
    });
    expect(mockedPrisma.workspaceInvitation.create).not.toHaveBeenCalled();
  });

  it('expires stale pending invitations before creating a fresh invitation', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue(null);
    mockedPrisma.workspaceInvitation.findFirst.mockResolvedValue(null);
    mockedPrisma.workspaceInvitation.create.mockResolvedValue({
      id: 'invite-2',
      email: 'guest@example.com',
      role: 'GUEST',
      status: 'PENDING',
      expiresAt: new Date('2030-05-28T00:00:00.000Z'),
    } as any);

    await expect(service.invite({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, { id: 'owner-1', email: 'owner@example.com', name: 'Owner' } as any, ' Guest@Example.com '))
      .resolves.toEqual(expect.objectContaining({ id: 'invite-2', email: 'guest@example.com' }));

    expect(mockedPrisma.workspaceInvitation.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        email: { equals: 'guest@example.com', mode: 'insensitive' },
        status: 'PENDING',
        expiresAt: { lte: expect.any(Date) },
      },
      data: { status: 'EXPIRED' },
    });
    expect(mockedPrisma.workspaceInvitation.create).toHaveBeenCalled();
  });

  it('maps invite creation unique races to a conflict', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue(null);
    mockedPrisma.workspaceInvitation.findFirst.mockResolvedValue(null);
    mockedPrisma.workspaceInvitation.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    }));

    await expect(service.invite({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, { id: 'owner-1', email: 'owner@example.com', name: 'Owner' } as any, 'guest@example.com'))
      .rejects.toThrow(ConflictError);

    expect(MockedEmailService).not.toHaveBeenCalled();
  });

  it('revokes a pending invitation if the email cannot be sent', async () => {
    const sendWorkspaceInvitationEmail = jest.fn().mockRejectedValue(new Error('Mailgun not configured'));
    MockedEmailService.mockImplementationOnce(() => ({ sendWorkspaceInvitationEmail }) as any);
    mockedPrisma.user.findUnique.mockResolvedValue(null);
    mockedPrisma.workspaceInvitation.findFirst.mockResolvedValue(null);
    mockedPrisma.workspaceInvitation.create.mockResolvedValue({
      id: 'invite-1',
      email: 'guest@example.com',
      role: 'GUEST',
      status: 'PENDING',
      expiresAt: new Date('2026-05-28T00:00:00.000Z'),
    } as any);

    await expect(service.invite({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, { id: 'owner-1', email: 'owner@example.com', name: 'Owner' } as any, 'guest@example.com'))
      .rejects.toThrow('Mailgun not configured');

    expect(mockedPrisma.workspaceInvitation.update).toHaveBeenCalledWith({
      where: { id: 'invite-1' },
      data: { status: 'REVOKED' },
    });
  });

  it('previews invitations only for the invited email address', async () => {
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      email: 'guest@example.com',
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000),
      workspace: { name: 'Client Workspace', owner: { isActive: true } },
      invitedByUser: { name: 'Owner', email: 'owner@example.com' },
    } as any);

    await expect(service.previewInvitation({ id: 'guest-1', email: 'Guest@Example.com', emailVerified: true } as any, 'token'))
      .resolves.toEqual(expect.objectContaining({ email: 'guest@example.com', workspaceName: 'Client Workspace' }));

    await expect(service.previewInvitation({ id: 'other-1', email: 'other@example.com' } as any, 'token'))
      .rejects.toThrow(ForbiddenError);
  });

  describe('with an address that nobody confirmed', () => {
    const guest = { id: 'guest-1', email: 'guest@example.com', emailVerified: false } as any;
    const deployment = process.env.ADPULSE_DEPLOYMENT;
    afterEach(() => {
      if (deployment === undefined) delete process.env.ADPULSE_DEPLOYMENT;
      else process.env.ADPULSE_DEPLOYMENT = deployment;
    });
    beforeEach(() => {
      mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
        id: 'invite-1', workspaceId: 'workspace-1', email: 'guest@example.com', status: 'PENDING', role: 'GUEST', expiresAt: new Date(Date.now() + 60_000),
        workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } }, invitedByUser: { name: 'Owner', email: 'owner@example.com' },
      } as any);
    });

    it.each([['hosted', true], ['hosted', false], ['self-hosted', true]])('refuses a guest on a %s server with email %s', async (kind, hasEmail) => {
      process.env.ADPULSE_DEPLOYMENT = kind;
      MockedEmailService.mockImplementation(() => ({ isConfigured: () => hasEmail }) as any);
      await expect(service.previewInvitation(guest, 'token')).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
      await expect(service.acceptInvitation(guest, 'token')).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
      expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('opens nothing of an owner whose account is suspended', async () => {
      const invitation = await (mockedPrisma.workspaceInvitation.findUnique as jest.Mock)();
      mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({ ...invitation, workspace: { ...invitation.workspace, owner: { isActive: false } } } as any);
      const confirmed = { ...guest, emailVerified: true };
      await expect(service.previewInvitation(confirmed, 'token')).rejects.toThrow(NotFoundError);
      await expect(service.acceptInvitation(confirmed, 'token')).rejects.toThrow(NotFoundError);
    });

    it('lets a guest in on a self-hosted server that cannot send email', async () => {
      delete process.env.ADPULSE_DEPLOYMENT;
      MockedEmailService.mockImplementation(() => ({ isConfigured: () => false }) as any);
      await expect(service.previewInvitation(guest, 'token')).resolves.toMatchObject({ workspaceName: 'Workspace' });
      await expect(service.acceptInvitation(guest, 'token')).resolves.toMatchObject({ role: 'GUEST' });
      await expect(service.acceptInvitation({ ...guest, email: 'other@example.com' }, 'token')).rejects.toThrow(ForbiddenError);
    });
  });

  it('rejects invitation acceptance from a different email address', async () => {
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      workspaceId: 'workspace-1',
      email: 'guest@example.com',
      status: 'PENDING',
      role: 'GUEST',
      expiresAt: new Date(Date.now() + 60_000),
      workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } },
    } as any);

    await expect(service.acceptInvitation({ id: 'user-1', email: 'other@example.com' } as any, 'token'))
      .rejects.toThrow(ForbiddenError);
  });

  it('marks expired invitations before rejecting acceptance', async () => {
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      workspaceId: 'workspace-1',
      email: 'guest@example.com',
      status: 'PENDING',
      role: 'GUEST',
      expiresAt: new Date(Date.now() - 60_000),
      workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } },
    } as any);

    await expect(service.acceptInvitation({ id: 'guest-1', email: 'guest@example.com', emailVerified: true } as any, 'token'))
      .rejects.toThrow(BadRequestError);

    expect(mockedPrisma.workspaceInvitation.update).toHaveBeenCalledWith({
      where: { id: 'invite-1' },
      data: { status: 'EXPIRED' },
    });
  });

  it.each(['ACCEPTED', 'REVOKED'])('rejects reused %s invitations without adding membership', async (status) => {
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      workspaceId: 'workspace-1',
      email: 'guest@example.com',
      status,
      role: 'GUEST',
      expiresAt: new Date(Date.now() + 60_000),
      workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } },
    } as any);

    await expect(service.acceptInvitation({ id: 'guest-1', email: 'guest@example.com', emailVerified: true } as any, 'token'))
      .rejects.toThrow(NotFoundError);

    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('claims an invitation before adding membership during acceptance', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const upsert = jest.fn().mockResolvedValue({});
    (mockedPrisma.$transaction as jest.Mock).mockImplementationOnce(async (callback: (tx: any) => Promise<unknown>) => callback({
      workspaceInvitation: { updateMany },
      workspaceMember: { upsert },
      $queryRaw: jest.fn(),
    }));
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      workspaceId: 'workspace-1',
      email: 'guest@example.com',
      status: 'PENDING',
      role: 'GUEST',
      expiresAt: new Date(Date.now() + 60_000),
      workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } },
    } as any);

    await expect(service.acceptInvitation({ id: 'guest-1', email: 'guest@example.com', emailVerified: true } as any, 'token'))
      .resolves.toEqual(expect.objectContaining({ id: 'workspace-1', role: 'GUEST', canWrite: false }));

    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'invite-1',
        tokenHash: expect.any(String),
        email: { equals: 'guest@example.com', mode: 'insensitive' },
        status: 'PENDING',
        expiresAt: { gt: expect.any(Date) },
      }),
      data: expect.objectContaining({ status: 'ACCEPTED', acceptedByUserId: 'guest-1' }),
    });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId_userId: { workspaceId: 'workspace-1', userId: 'guest-1' } },
      create: { workspaceId: 'workspace-1', userId: 'guest-1', role: 'GUEST' },
    }));
  });

  it('accepts malformed owner-role invitations as guest access only', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const upsert = jest.fn().mockResolvedValue({});
    (mockedPrisma.$transaction as jest.Mock).mockImplementationOnce(async (callback: (tx: any) => Promise<unknown>) => callback({
      workspaceInvitation: { updateMany },
      workspaceMember: { upsert },
      $queryRaw: jest.fn(),
    }));
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      workspaceId: 'workspace-1',
      email: 'guest@example.com',
      status: 'PENDING',
      role: 'OWNER',
      expiresAt: new Date(Date.now() + 60_000),
      workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } },
    } as any);

    await expect(service.acceptInvitation({ id: 'guest-1', email: 'guest@example.com', emailVerified: true } as any, 'token'))
      .resolves.toEqual(expect.objectContaining({ id: 'workspace-1', role: 'GUEST', canWrite: false }));

    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: { workspaceId: 'workspace-1', userId: 'guest-1', role: 'GUEST' },
      update: { role: 'GUEST' },
    }));
  });

  it('normalizes existing memberships to guest access when an invitation is accepted', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const upsert = jest.fn().mockResolvedValue({});
    (mockedPrisma.$transaction as jest.Mock).mockImplementationOnce(async (callback: (tx: any) => Promise<unknown>) => callback({
      workspaceInvitation: { updateMany },
      workspaceMember: { upsert },
      $queryRaw: jest.fn(),
    }));
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      workspaceId: 'workspace-1',
      email: 'guest@example.com',
      status: 'PENDING',
      role: 'OWNER',
      expiresAt: new Date(Date.now() + 60_000),
      workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } },
    } as any);

    await service.acceptInvitation({ id: 'guest-1', email: 'guest@example.com', emailVerified: true } as any, 'token');

    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId_userId: { workspaceId: 'workspace-1', userId: 'guest-1' } },
      create: { workspaceId: 'workspace-1', userId: 'guest-1', role: 'GUEST' },
      update: { role: 'GUEST' },
    }));
  });

  it('rejects invitation acceptance when another request already claimed the token', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const upsert = jest.fn();
    (mockedPrisma.$transaction as jest.Mock).mockImplementationOnce(async (callback: (tx: any) => Promise<unknown>) => callback({
      workspaceInvitation: { updateMany },
      workspaceMember: { upsert },
      $queryRaw: jest.fn(),
    }));
    mockedPrisma.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invite-1',
      workspaceId: 'workspace-1',
      email: 'guest@example.com',
      status: 'PENDING',
      role: 'GUEST',
      expiresAt: new Date(Date.now() + 60_000),
      workspace: { id: 'workspace-1', name: 'Workspace', ownerUserId: 'owner-1', owner: { isActive: true } },
    } as any);

    await expect(service.acceptInvitation({ id: 'guest-1', email: 'guest@example.com', emailVerified: true } as any, 'token'))
      .rejects.toThrow(NotFoundError);

    expect(upsert).not.toHaveBeenCalled();
  });

  it('allows removing a non-owner member even when the stored role has drifted to owner', async () => {
    mockedPrisma.workspaceMember.findFirst.mockResolvedValue({
      id: 'member-1',
      userId: 'guest-1',
      role: 'OWNER',
    } as any);

    await expect(service.removeMember({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'owner-1',
      role: 'OWNER',
      canWrite: true,
    }, 'member-1')).resolves.toBeUndefined();

    expect(mockedPrisma.workspaceMember.deleteMany).toHaveBeenCalledWith({ where: { id: 'member-1', workspaceId: 'workspace-1' } });
  });
});
