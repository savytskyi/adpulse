import type { NextFunction, Request, Response } from 'express';
import { BadRequestError, ForbiddenError } from '../../../middleware/errorHandler';
import { serverExtension, type AccessCheckOptions, type WorkspaceRef } from '../../../serverExtension';

// The routes and jobs ask here whether a workspace may be used. The answer comes from the entitlement policy of the
// running edition, see serverExtension.ts. The community edition allows every workspace.

/** The web app recognizes a refusal by this code, never by the text. */
export const ENTITLEMENT_REQUIRED = 'ENTITLEMENT_REQUIRED';

export const workspaceSubscriptionMaintenanceOptions: Required<AccessCheckOptions> = {
  refreshPastDue: true,
};

export function hasActiveWorkspaceSubscription(workspace: WorkspaceRef, options: AccessCheckOptions = {}): Promise<boolean> {
  return serverExtension().entitlements.hasAccess(workspace, options);
}

export async function assertActiveWorkspaceSubscription(workspace: WorkspaceRef, options: AccessCheckOptions = {}): Promise<void> {
  const { entitlements } = serverExtension();
  if (!await entitlements.hasAccess(workspace, options)) {
    throw new ForbiddenError(entitlements.deniedMessage, ENTITLEMENT_REQUIRED);
  }
}

export async function requireActiveSubscription(req: Request, _res: Response, next: NextFunction) {
  try {
    if (!req.workspace) {
      throw new BadRequestError('Active workspace selection is required');
    }

    await assertActiveWorkspaceSubscription(req.workspace, {
      refreshPastDue: req.workspace.canWrite,
    });
    next();
  } catch (error) {
    next(error);
  }
}
