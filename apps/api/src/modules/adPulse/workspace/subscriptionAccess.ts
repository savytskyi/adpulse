import type { NextFunction, Request, Response } from 'express';
import { BadRequestError, ForbiddenError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import { serverExtension, type AccessCheckOptions, type AccessPurpose, type WorkspaceRef } from '../../../serverExtension';

// The routes and jobs ask here whether a workspace may be used. The answer comes from the entitlement policy of the
// running edition, see serverExtension.ts. The community edition allows every workspace.

/** The web app recognizes a refusal by this code, never by the text. */
export const ENTITLEMENT_REQUIRED = 'ENTITLEMENT_REQUIRED';

export const workspaceSubscriptionMaintenanceOptions: AccessCheckOptions = {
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

async function checkRequest(req: Request, next: NextFunction, options: AccessCheckOptions) {
  try {
    if (!req.workspace) {
      throw new BadRequestError('Active workspace selection is required');
    }

    await assertActiveWorkspaceSubscription(req.workspace, {
      refreshPastDue: req.workspace.canWrite,
      ...options,
    });
    next();
  } catch (error) {
    next(error);
  }
}

export function requireActiveSubscription(req: Request, _res: Response, next: NextFunction) {
  return checkRequest(req, next, {});
}

/** Without a provider the one in the path counts. A `connect` route checks the right to write first. */
export function requireAccessTo(purpose: Exclude<AccessPurpose, 'use'>, provider?: string) {
  return (req: Request, _res: Response, next: NextFunction) => (
    checkRequest(req, next, { purpose, provider: provider ?? req.params.platform })
  );
}

/** See `onProviderSyncCompleted`. The data is stored already, so a failure here must not fail the sync. */
export async function reportProviderSyncCompleted(workspace: WorkspaceRef, provider: string): Promise<void> {
  try {
    await serverExtension().onProviderSyncCompleted?.({ workspace, provider });
  } catch (error) {
    logger.error('provider_sync_completion_failed', { workspaceId: workspace.id, provider, error });
  }
}
