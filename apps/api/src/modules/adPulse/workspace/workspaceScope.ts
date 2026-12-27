import type { Request } from 'express';
import { BadRequestError, UnauthorizedError } from '../../../middleware/errorHandler';

function requireResolvedWorkspace(req: Request) {
  if (!req.workspace) {
    throw new BadRequestError('Active workspace selection is required');
  }

  return req.workspace;
}

export function getWorkspaceTenantScope(req: Request) {
  const workspace = requireResolvedWorkspace(req);
  return {
    userId: workspace.ownerUserId,
    workspaceId: workspace.id,
  };
}

export function getWorkspaceActorUserId(req: Request) {
  if (!req.user) {
    throw new UnauthorizedError();
  }

  return req.user.id;
}

export function getWorkspaceOwnerUserId(req: Request) {
  return requireResolvedWorkspace(req).ownerUserId;
}
