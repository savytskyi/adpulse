import crypto from 'node:crypto';
import { Prisma, type User, type WorkspaceRole } from '../generated/prisma/client';
import prisma from '../lib/database';
import { isSelfHosted } from '../config/deployment';
import { isUserAccountActive } from '../utils/userAccountStatus';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../middleware/errorHandler';
import { normalizeDomainRatingTarget } from '../modules/adPulse/domainRating/domainRatingService';
import { serverExtension, type GrantedAccess } from '../serverExtension';
import { EmailService } from './emailService';
import { findUserByEmail, sameEmail } from './userEmail';

const INVITATION_TOKEN_BYTES = 32;
const INVITATION_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeEmail(email: string | null | undefined) {
  return email?.trim().toLowerCase() || null;
}

function hashToken(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateInvitationToken() {
  return crypto.randomBytes(INVITATION_TOKEN_BYTES).toString('base64url');
}

function defaultWorkspaceName(user: Pick<User, 'name' | 'email'>) {
  return user.name?.trim() || user.email?.trim() || 'Workspace';
}

function normalizeWorkspaceName(name: string | null | undefined) {
  const normalized = name?.trim();
  if (!normalized) {
    throw new BadRequestError('Workspace name is required');
  }

  return normalized.slice(0, 120);
}

/** Behind `#`, so that no server, proxy or referrer sees the token. */
function buildAcceptUrl(token: string) {
  const frontendBaseUrl = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
  return frontendBaseUrl
    ? `${frontendBaseUrl}/app/settings#workspaceInvite=${encodeURIComponent(token)}`
    : `/app/settings#workspaceInvite=${encodeURIComponent(token)}`;
}

/**
 * Anybody can register an address that is not theirs and hold a forwarded link. A self-hosted server without email cannot
 * confirm an address, so there the invited address alone counts, as it always did.
 */
function assertVerifiedGuest(user: Pick<User, 'emailVerified'>) {
  if (user.emailVerified || (isSelfHosted() && !new EmailService().isConfigured())) return;
  throw new ForbiddenError('Confirm your email address first. You can request the message again in the settings of your account. Then open the invitation again.', 'EMAIL_NOT_VERIFIED');
}

/** An edition changes the people of an owner under the same lock, so two of its decisions never pass each other. */
const lockOwner = (tx: Prisma.TransactionClient, ownerUserId: string) => tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${ownerUserId} FOR NO KEY UPDATE`;

function isExpired(expiresAt: Date) {
  return expiresAt <= new Date();
}

/**
 * A suspended or deleted owner closes their workspaces for everybody, and no others. The data stays, and the access of
 * guests and staff comes back with the account.
 */
const openWorkspace = { owner: { isActive: true, isDeleted: false, status: 'ACTIVE' } } as const;

export type WorkspaceAccess = {
  id: string;
  name: string;
  ownerUserId: string;
  role: WorkspaceRole;
  canWrite: boolean;
  grantedRole?: string;
  isDefaultOwnerWorkspace?: boolean;
};

/** The owner is always the owner. A grant only adds to what a guest may do. */
function describeAccess(isActualOwner: boolean, granted: GrantedAccess | undefined) {
  return { canWrite: isActualOwner || granted?.canWrite === true, ...(granted && !isActualOwner ? { grantedRole: granted.role } : {}) };
}

export function toWorkspaceAccess(input: {
  workspace: {
    id: string;
    name: string;
    ownerUserId: string;
  };
  role: WorkspaceRole;
  userId: string;
  granted?: GrantedAccess;
  isDefaultOwnerWorkspace?: boolean;
}): WorkspaceAccess {
  const isActualOwner = input.workspace.ownerUserId === input.userId;

  return {
    id: input.workspace.id,
    name: input.workspace.name,
    ownerUserId: input.workspace.ownerUserId,
    role: isActualOwner ? 'OWNER' : 'GUEST',
    ...describeAccess(isActualOwner, input.granted),
    ...(input.isDefaultOwnerWorkspace === undefined ? {} : { isDefaultOwnerWorkspace: input.isDefaultOwnerWorkspace }),
  };
}

export class WorkspaceService {
  private async findDefaultOwnerMembership(userId: string, db = prisma as Prisma.TransactionClient) {
    return db.workspaceMember.findFirst({
      where: {
        userId,
        role: 'OWNER',
        workspace: {
          ownerUserId: userId,
        },
      },
      include: { workspace: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async ensureDefaultWorkspace(user: Pick<User, 'id' | 'name' | 'email'>) {
    const existingMembership = await this.findDefaultOwnerMembership(user.id);

    if (existingMembership) {
      return existingMembership.workspace;
    }

    return prisma.$transaction(async (tx) => {
      // The owner exists before the workspace does. Lock it while checking and creating.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      const racedMembership = await this.findDefaultOwnerMembership(user.id, tx);
      if (racedMembership) return racedMembership.workspace;

      return tx.workspace.create({
        data: {
          name: defaultWorkspaceName(user),
          ownerUserId: user.id,
          members: { create: { userId: user.id, role: 'OWNER' } },
        },
      });
    });
  }

  private async findGranted(userId: string, workspaceId?: string): Promise<readonly GrantedAccess[]> {
    return await serverExtension().grantedAccess?.(userId, workspaceId) ?? [];
  }

  async listForUser(user: User) {
    await this.ensureDefaultWorkspace(user);

    const include = {
      owner: { select: { id: true, name: true, email: true } },
      _count: { select: { members: true } },
    } as const;
    const [memberships, granted] = await Promise.all([
      prisma.workspaceMember.findMany({
        where: { userId: user.id, workspace: openWorkspace },
        include: { workspace: { include } },
        orderBy: { createdAt: 'asc' },
      }),
      this.findGranted(user.id),
    ]);
    const grants = new Map(granted.map((grant) => [grant.workspaceId, grant]));
    const known = new Set(memberships.map(({ workspaceId }) => workspaceId));
    const addedIds = [...grants.keys()].filter((id) => !known.has(id));
    const added = addedIds.length === 0 ? [] : await prisma.workspace.findMany({
      where: { id: { in: addedIds }, deletionRequestedAt: null, ...openWorkspace }, include, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });

    return [...memberships.map(({ workspace }) => workspace), ...added].map((workspace) => {
      const isActualOwner = workspace.ownerUserId === user.id;

      return {
        id: workspace.id,
        name: workspace.name,
        ownerUserId: workspace.ownerUserId,
        ownerName: workspace.owner.name,
        ownerEmail: workspace.owner.email,
        domainRatingTarget: workspace.domainRatingTarget,
        role: isActualOwner ? 'OWNER' : 'GUEST',
        ...describeAccess(isActualOwner, grants.get(workspace.id)),
        memberCount: workspace._count.members,
        createdAt: workspace.createdAt.toISOString(),
      };
    });
  }

  async createOwnedWorkspace(user: User, nameInput: string, creationKey?: string) {
    await this.ensureDefaultWorkspace(user);
    const name = normalizeWorkspaceName(nameInput);
    const workspace = await prisma.$transaction(async (tx) => {
      if (creationKey) {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
        const existing = await tx.workspace.findUnique({
          where: { ownerUserId_creationKey: { ownerUserId: user.id, creationKey } },
          include: { _count: { select: { members: true } } },
        });
        if (existing) return existing;
      }

      return tx.workspace.create({
        data: {
          name,
          ownerUserId: user.id,
          creationKey,
          members: { create: { userId: user.id, role: 'OWNER' } },
        },
        include: { _count: { select: { members: true } } },
      });
    });

    return {
      ...toWorkspaceAccess({ workspace, role: 'OWNER', userId: user.id }),
      ownerName: user.name,
      ownerEmail: user.email,
      domainRatingTarget: workspace.domainRatingTarget,
      memberCount: workspace._count.members,
      createdAt: workspace.createdAt.toISOString(),
    };
  }

  async resolveAccess(user: User, requestedWorkspaceId?: string | null): Promise<WorkspaceAccess> {
    const workspaceId = requestedWorkspaceId?.trim();
    if (!workspaceId) {
      throw new BadRequestError('Active workspace selection is required');
    }

    const actorDefaultWorkspace = await this.ensureDefaultWorkspace(user);

    const membership = await prisma.workspaceMember.findFirst({
      where: {
        userId: user.id,
        workspaceId,
        workspace: openWorkspace,
      },
      include: { workspace: true },
    });

    const granted = membership?.workspace.ownerUserId === user.id
      ? undefined
      : (await this.findGranted(user.id, workspaceId)).find((grant) => grant.workspaceId === workspaceId);
    const workspace = membership?.workspace
      ?? (granted ? await prisma.workspace.findFirst({ where: { id: workspaceId, deletionRequestedAt: null, ...openWorkspace } }) : null);

    if (!workspace) {
      throw new ForbiddenError('Workspace access is required');
    }

    const ownerDefaultMembership = workspace.ownerUserId === user.id
      ? null
      : await this.findDefaultOwnerMembership(workspace.ownerUserId);
    const defaultOwnerWorkspaceId = workspace.ownerUserId === user.id
      ? actorDefaultWorkspace.id
      : ownerDefaultMembership?.workspaceId || null;

    return toWorkspaceAccess({
      workspace,
      role: membership?.role ?? 'GUEST',
      userId: user.id,
      granted,
      isDefaultOwnerWorkspace: workspace.id === defaultOwnerWorkspaceId,
    });
  }

  async listMembers(access: WorkspaceAccess) {
    if (access.role !== 'OWNER') {
      throw new ForbiddenError('Workspace owner access is required');
    }

    await prisma.workspaceInvitation.updateMany({
      where: {
        workspaceId: access.id,
        status: 'PENDING',
        expiresAt: { lte: new Date() },
      },
      data: { status: 'EXPIRED' },
    });

    const [members, invitations] = await Promise.all([
      prisma.workspaceMember.findMany({
        where: { workspaceId: access.id },
        include: { user: { select: { id: true, email: true, name: true, profilePhotoUrl: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.workspaceInvitation.findMany({
        where: { workspaceId: access.id, status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      members: members.map((member) => ({
        id: member.id,
        userId: member.userId,
        role: member.userId === access.ownerUserId ? 'OWNER' : 'GUEST',
        name: member.user.name,
        email: member.user.email,
        profilePhotoUrl: member.user.profilePhotoUrl,
        createdAt: member.createdAt.toISOString(),
      })),
      invitations: invitations.map((invitation) => ({
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: isExpired(invitation.expiresAt) ? 'EXPIRED' : invitation.status,
        expiresAt: invitation.expiresAt.toISOString(),
        createdAt: invitation.createdAt.toISOString(),
      })),
    };
  }

  async updateSettings(access: WorkspaceAccess, input: { name?: string; domainRatingTarget?: string | null }) {
    if (access.role !== 'OWNER') {
      throw new ForbiddenError('Workspace owner access is required');
    }

    const name = Object.prototype.hasOwnProperty.call(input, 'name')
      ? normalizeWorkspaceName(input.name)
      : undefined;
    const domainRatingTarget = Object.prototype.hasOwnProperty.call(input, 'domainRatingTarget')
      ? normalizeDomainRatingTarget(input.domainRatingTarget)
      : undefined;

    const workspace = await prisma.workspace.update({
      where: { id: access.id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(domainRatingTarget !== undefined ? { domainRatingTarget } : {}),
      },
      select: {
        name: true,
        domainRatingTarget: true,
        id: true,
        updatedAt: true,
      },
    });

    return {
      name: workspace.name,
      domainRatingTarget: workspace.domainRatingTarget,
      id: workspace.id,
      updatedAt: workspace.updatedAt.toISOString(),
    };
  }

  async invite(access: WorkspaceAccess, inviter: User, emailInput: string) {
    if (access.role !== 'OWNER') {
      throw new ForbiddenError('Workspace owner access is required');
    }

    const email = normalizeEmail(emailInput);
    if (!email) {
      throw new BadRequestError('Invite email is required');
    }

    if (normalizeEmail(inviter.email) === email) {
      throw new BadRequestError('You are already the workspace owner');
    }

    const invitedUser = await findUserByEmail(email);
    if (invitedUser) {
      const existingMember = await prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: access.id,
            userId: invitedUser.id,
          },
        },
      });

      if (existingMember) {
        throw new ConflictError('This user already has access to the workspace');
      }
    }

    const now = new Date();
    await prisma.workspaceInvitation.updateMany({
      where: {
        workspaceId: access.id,
        email: sameEmail(email),
        status: 'PENDING',
        expiresAt: { lte: now },
      },
      data: { status: 'EXPIRED' },
    });

    const existingPending = await prisma.workspaceInvitation.findFirst({
      where: {
        workspaceId: access.id,
        email: sameEmail(email),
        status: 'PENDING',
        expiresAt: { gt: now },
      },
    });

    if (existingPending) {
      throw new ConflictError('An active invitation already exists for this email');
    }

    const token = generateInvitationToken();
    let invitation;
    try {
      invitation = await prisma.$transaction(async (tx) => {
        await lockOwner(tx, access.ownerUserId);
        await serverExtension().assertMayBeGuest?.(tx, { workspace: access, email });
        return tx.workspaceInvitation.create({
          data: {
            workspaceId: access.id,
            email,
            tokenHash: hashToken(token),
            role: 'GUEST',
            invitedByUserId: inviter.id,
            expiresAt: new Date(now.getTime() + INVITATION_EXPIRY_MS),
          },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError('An active invitation already exists for this email');
      }

      throw error;
    }

    try {
      await new EmailService().sendWorkspaceInvitationEmail({
        to: email,
        invitedByName: inviter.name,
        workspaceName: access.name,
        acceptUrl: buildAcceptUrl(token),
      });
    } catch (error) {
      await prisma.workspaceInvitation.update({
        where: { id: invitation.id },
        data: { status: 'REVOKED' },
      });
      throw error;
    }

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  async previewInvitation(user: User, token: string) {
    const invitation = await prisma.workspaceInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { workspace: { include: { owner: { select: { isActive: true, isDeleted: true, status: true } } } }, invitedByUser: { select: { name: true, email: true } } },
    });

    if (!invitation || invitation.status !== 'PENDING' || !isUserAccountActive(invitation.workspace.owner)) {
      throw new NotFoundError('Workspace invitation not found');
    }

    if (isExpired(invitation.expiresAt)) {
      await prisma.workspaceInvitation.updateMany({
        where: { id: invitation.id, workspaceId: invitation.workspaceId },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestError('Workspace invitation has expired');
    }

    const userEmail = normalizeEmail(user.email);
    if (!userEmail || userEmail !== normalizeEmail(invitation.email)) {
      throw new ForbiddenError('Sign in with the invited email address to view this invitation');
    }
    assertVerifiedGuest(user);

    return {
      email: invitation.email,
      workspaceName: invitation.workspace.name,
      invitedByName: invitation.invitedByUser.name,
      invitedByEmail: invitation.invitedByUser.email,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  async acceptInvitation(user: User, token: string) {
    const invitation = await prisma.workspaceInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { workspace: { include: { owner: { select: { isActive: true, isDeleted: true, status: true } } } } },
    });

    if (!invitation || invitation.status !== 'PENDING' || !isUserAccountActive(invitation.workspace.owner)) {
      throw new NotFoundError('Workspace invitation not found');
    }

    if (isExpired(invitation.expiresAt)) {
      await prisma.workspaceInvitation.update({ where: { id: invitation.id }, data: { status: 'EXPIRED' } });
      throw new BadRequestError('Workspace invitation has expired');
    }

    const userEmail = normalizeEmail(user.email);
    if (!userEmail || userEmail !== normalizeEmail(invitation.email)) {
      throw new ForbiddenError('Sign in with the invited email address to accept this invitation');
    }
    assertVerifiedGuest(user);

    const claimAttemptedAt = new Date();
    const acceptedRole: WorkspaceRole = 'GUEST';
    const membershipRole: WorkspaceRole = invitation.workspace.ownerUserId === user.id ? 'OWNER' : acceptedRole;

    await prisma.$transaction(async (tx) => {
      await lockOwner(tx, invitation.workspace.ownerUserId);
      await serverExtension().assertMayBeGuest?.(tx, { workspace: invitation.workspace, email: userEmail, userId: user.id });
      const claimedInvitation = await tx.workspaceInvitation.updateMany({
        where: {
          id: invitation.id,
          tokenHash: hashToken(token),
          email: sameEmail(invitation.email),
          status: 'PENDING',
          expiresAt: { gt: claimAttemptedAt },
        },
        data: {
          status: 'ACCEPTED',
          acceptedByUserId: user.id,
          acceptedAt: new Date(),
        },
      });

      if (claimedInvitation.count !== 1) {
        throw new NotFoundError('Workspace invitation not found');
      }

      await tx.workspaceMember.upsert({
        where: {
          workspaceId_userId: {
            workspaceId: invitation.workspaceId,
            userId: user.id,
          },
        },
        create: {
          workspaceId: invitation.workspaceId,
          userId: user.id,
          role: membershipRole,
        },
        update: { role: membershipRole },
      });
    });

    return toWorkspaceAccess({ workspace: invitation.workspace, role: acceptedRole, userId: user.id });
  }

  async revokeInvitation(access: WorkspaceAccess, invitationId: string) {
    if (access.role !== 'OWNER') {
      throw new ForbiddenError('Workspace owner access is required');
    }

    const invitation = await prisma.workspaceInvitation.findFirst({
      where: { id: invitationId, workspaceId: access.id, status: 'PENDING' },
    });

    if (!invitation) {
      throw new NotFoundError('Workspace invitation not found');
    }

    await prisma.workspaceInvitation.updateMany({
      where: { id: invitation.id, workspaceId: access.id },
      data: { status: 'REVOKED' },
    });
  }

  async removeMember(access: WorkspaceAccess, memberId: string) {
    if (access.role !== 'OWNER') {
      throw new ForbiddenError('Workspace owner access is required');
    }

    const member = await prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId: access.id },
    });

    if (!member) {
      throw new NotFoundError('Workspace member not found');
    }

    if (member.userId === access.ownerUserId) {
      throw new BadRequestError('Workspace owner cannot be removed');
    }

    await prisma.workspaceMember.deleteMany({ where: { id: member.id, workspaceId: access.id } });
  }
}

export const workspaceService = new WorkspaceService();
