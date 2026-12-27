import type { NextFunction, Request, Response } from 'express';
import { BadRequestError, ForbiddenError } from './errorHandler';
import { workspaceService } from '../services/workspaceService';
import { runWithWorkspaceScope } from '../modules/adPulse/workspace/workspaceRequestContext';

export const WORKSPACE_HEADER = 'x-ad-pulse-workspace-id';

export function requireWorkspaceHeader(req: Request, _res: Response, next: NextFunction) {
  if (!req.get(WORKSPACE_HEADER)?.trim()) {
    next(new BadRequestError('Active workspace selection is required'));
    return;
  }

  next();
}

export async function resolveWorkspace(req: Request, _res: Response, next: NextFunction) {
  try {
    const requestedWorkspaceId = req.get(WORKSPACE_HEADER)?.trim() || null;
    req.workspace = await workspaceService.resolveAccess(req.user!, requestedWorkspaceId);
    runWithWorkspaceScope({ userId: req.workspace.ownerUserId, workspaceId: req.workspace.id }, next);
  } catch (error) {
    next(error);
  }
}

export function requireWorkspaceWrite(req: Request, _res: Response, next: NextFunction) {
  if (!req.workspace?.canWrite) {
    next(new ForbiddenError('Workspace owner access is required'));
    return;
  }

  next();
}

export function requireWorkspaceOwner(req: Request, _res: Response, next: NextFunction) {
  if (!req.workspace || req.workspace.ownerUserId !== req.user?.id) {
    next(new ForbiddenError('Workspace owner access is required'));
    return;
  }

  next();
}
