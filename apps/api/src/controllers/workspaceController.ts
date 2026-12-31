import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { BadRequestError, ForbiddenError } from '../middleware/errorHandler';
import { DomainRatingService, normalizeDomainRatingTarget } from '../modules/adPulse/domainRating/domainRatingService';
import { lifecycleWorker } from '../modules/adPulse/scheduling/lifecycleWorker';
import { listWorkspaceProviderData, requestProviderDataDeletion } from '../modules/adPulse/workspaceDeletion/workspaceData';
import { deleteWorkspace } from '../modules/adPulse/workspaceDeletion/workspaceDeletion';
import { workspaceService } from '../services/workspaceService';

const domainRatingService = new DomainRatingService();

export async function listWorkspaces(req: Request, res: Response): Promise<void> {
  res.json({ workspaces: await workspaceService.listForUser(req.user!) });
}

export async function createWorkspace(req: Request, res: Response): Promise<void> {
  res.status(201).json(await workspaceService.createOwnedWorkspace(req.user!, req.body.name, req.body.creationKey));
}

export async function getWorkspaceMembers(req: Request, res: Response): Promise<void> {
  res.json(await workspaceService.listMembers(req.workspace!));
}

export async function updateWorkspaceSettings(req: Request, res: Response): Promise<void> {
  if (req.workspace!.role !== 'OWNER') {
    throw new ForbiddenError('Workspace owner access is required');
  }

  const domainRatingTarget = Object.prototype.hasOwnProperty.call(req.body, 'domainRatingTarget')
    ? normalizeDomainRatingTarget(req.body.domainRatingTarget)
    : undefined;

  const settings = await workspaceService.updateSettings(req.workspace!, {
    ...req.body,
    ...(domainRatingTarget !== undefined ? { domainRatingTarget } : {}),
  });

  // Ahrefs is another company's service. When it fails, the settings stay saved and the daily job asks again.
  let domainRatingUnavailable = false;
  if (domainRatingTarget) {
    try {
      await domainRatingService.syncWorkspaceDomainRating(req.workspace!.id, { target: domainRatingTarget });
    } catch {
      domainRatingUnavailable = true;
    }
  }

  res.json({ ...settings, ...(domainRatingUnavailable ? { domainRatingUnavailable } : {}) });
}

/** The name and the password are asked again, because nothing can bring the workspace back. */
export async function deleteCurrentWorkspace(req: Request, res: Response): Promise<void> {
  const user = req.user!;
  if (req.body.name !== req.workspace!.name) throw new BadRequestError('Type the workspace name exactly to delete it');
  if (user.passwordHash && !(req.body.password && await bcrypt.compare(req.body.password, user.passwordHash))) {
    throw new BadRequestError('Invalid password');
  }

  const revocations = await deleteWorkspace(req.workspace!.id, user.id);
  void lifecycleWorker.poll();
  res.json({ message: 'Workspace deleted', revocations });
}

export async function getWorkspaceData(req: Request, res: Response): Promise<void> {
  res.json({ providers: await listWorkspaceProviderData(req.workspace!.id) });
}

export async function deleteWorkspaceProviderData(req: Request, res: Response): Promise<void> {
  await requestProviderDataDeletion(req.workspace!.id, req.params.provider);
  void lifecycleWorker.poll();
  res.status(202).json({ message: 'Deletion started' });
}

export async function inviteWorkspaceMember(req: Request, res: Response): Promise<void> {
  const invitation = await workspaceService.invite(req.workspace!, req.user!, req.body.email);
  res.status(201).json(invitation);
}

export async function revokeWorkspaceInvitation(req: Request, res: Response): Promise<void> {
  await workspaceService.revokeInvitation(req.workspace!, req.params.invitationId);
  res.status(204).send();
}

export async function removeWorkspaceMember(req: Request, res: Response): Promise<void> {
  await workspaceService.removeMember(req.workspace!, req.params.memberId);
  res.status(204).send();
}

export async function previewWorkspaceInvitation(req: Request, res: Response): Promise<void> {
  res.json(await workspaceService.previewInvitation(req.user!, req.params.token));
}

export async function acceptWorkspaceInvitation(req: Request, res: Response): Promise<void> {
  res.json(await workspaceService.acceptInvitation(req.user!, req.params.token));
}
