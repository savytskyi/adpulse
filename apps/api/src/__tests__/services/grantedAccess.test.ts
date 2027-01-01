import prisma from '../../lib/database';
import { requireWorkspaceOwner, requireWorkspaceWrite } from '../../middleware/workspace';
import { communityExtension, installServerExtension } from '../../serverExtension';
import { WorkspaceService } from '../../services/workspaceService';

/** A suspended owner closes the workspace for everybody. */
const openOwner = { isActive: true, isDeleted: false, status: 'ACTIVE' };

jest.mock('../../lib/database', () => ({
  __esModule: true,
  default: { workspace: { findFirst: jest.fn(), findMany: jest.fn() }, workspaceMember: { findFirst: jest.fn(), findMany: jest.fn() } },
}));

// An edition may add access through this one function. What it answers must never reach the rights of the owner.
const grantedAccess = jest.fn();
installServerExtension({ ...communityExtension, grantedAccess });

const db = prisma as unknown as { workspace: Record<string, jest.Mock>; workspaceMember: Record<string, jest.Mock> };
const service = new WorkspaceService();
const person = { id: 'person', name: 'Person', email: 'person@example.com' } as never;
const own = { id: 'own', name: 'Own', ownerUserId: 'person' };
const client = { id: 'client', name: 'Client', ownerUserId: 'agency' };

/** The first lookup is the default workspace of the person, the second the membership in the requested one. */
const givenMembership = (workspace: object | null) => {
  db.workspaceMember.findFirst.mockReset().mockResolvedValue(null)
    .mockResolvedValueOnce({ workspaceId: 'own', workspace: own }).mockResolvedValueOnce(workspace && { role: 'GUEST', workspace });
};

beforeEach(() => {
  jest.clearAllMocks();
  grantedAccess.mockReset().mockResolvedValue([]);
  db.workspace.findFirst.mockResolvedValue(client);
});

it('refuses a person without a membership and without a grant', async () => {
  givenMembership(null);
  await expect(service.resolveAccess(person, 'client')).rejects.toThrow('Workspace access is required');
  expect(grantedAccess).toHaveBeenCalledWith('person', 'client');
});

it('ignores a grant for another workspace', async () => {
  givenMembership(null);
  grantedAccess.mockResolvedValue([{ workspaceId: 'other', role: 'X', canWrite: true }]);
  await expect(service.resolveAccess(person, 'client')).rejects.toThrow('Workspace access is required');
});

it('refuses a grant for a workspace that is being deleted', async () => {
  givenMembership(null);
  db.workspace.findFirst.mockResolvedValue(null);
  grantedAccess.mockResolvedValue([{ workspaceId: 'client', role: 'X', canWrite: true }]);
  await expect(service.resolveAccess(person, 'client')).rejects.toThrow('Workspace access is required');
  expect(db.workspace.findFirst).toHaveBeenCalledWith({ where: { id: 'client', deletionRequestedAt: null, owner: openOwner } });
});

it.each([[true, null], [false, null], [true, client], [false, client]] as const)('gives work without ownership (canWrite %s, guest %j)', async (canWrite, membership) => {
  givenMembership(membership);
  grantedAccess.mockResolvedValue([{ workspaceId: 'client', role: 'X', canWrite }]);
  const workspace = await service.resolveAccess(person, 'client');
  expect(workspace).toMatchObject({ id: 'client', ownerUserId: 'agency', role: 'GUEST', canWrite, grantedRole: 'X' });

  const req = { user: { id: 'person' }, workspace } as never;
  const write = jest.fn();
  requireWorkspaceWrite(req, {} as never, write);
  expect(write.mock.calls[0]).toEqual(canWrite ? [] : [expect.objectContaining({ statusCode: 403 })]);
  const owner = jest.fn();
  requireWorkspaceOwner(req, {} as never, owner);
  expect(owner).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  for (const attempt of [
    () => service.listMembers(workspace), () => service.updateSettings(workspace, { name: 'X' }), () => service.invite(workspace, person, 'a@example.com'),
    () => service.revokeInvitation(workspace, 'id'), () => service.removeMember(workspace, 'id'),
  ]) await expect(attempt()).rejects.toThrow('Workspace owner access is required');
});

it('never asks about the own workspace of a person', async () => {
  givenMembership(own);
  await expect(service.resolveAccess(person, 'own')).resolves.toMatchObject({ role: 'OWNER', canWrite: true });
  expect(grantedAccess).not.toHaveBeenCalled();
});

it('lists every workspace once, and the owner stays the owner', async () => {
  const row = (workspace: object) => ({ ...workspace, owner: { name: 'N', email: 'n@example.com' }, _count: { members: 1 }, createdAt: new Date(0) });
  givenMembership(null);
  db.workspaceMember.findMany.mockResolvedValue([{ workspaceId: 'own', workspace: row(own) }, { workspaceId: 'client', workspace: row(client) }]);
  db.workspace.findMany.mockResolvedValue([row({ id: 'added', name: 'Added', ownerUserId: 'agency' })]);
  grantedAccess.mockResolvedValue(['own', 'client', 'added'].map((workspaceId) => ({ workspaceId, role: 'X', canWrite: true })));
  const list = await service.listForUser(person);
  expect(list.map(({ id, role, canWrite, grantedRole }) => [id, role, canWrite, grantedRole])).toEqual([
    ['own', 'OWNER', true, undefined], ['client', 'GUEST', true, 'X'], ['added', 'GUEST', true, 'X'],
  ]);
  expect(db.workspace.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['added'] }, deletionRequestedAt: null, owner: openOwner } }));
});
