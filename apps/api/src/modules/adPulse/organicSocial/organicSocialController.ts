import type { Request, Response } from 'express';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';
import { organicSocialAuthService } from './authService';
import { organicSocialMetricsService } from './metricsService';
import type { OrganicSocialProviderSlug } from './organicSocialTypes';
import { organicSocialSyncService } from './syncService';

type OrganicSocialReportQuery = {
  dateFrom: string;
  dateTo: string;
  providers: OrganicSocialProviderSlug[];
  sourceIds?: string[];
  sourceKeys?: string[];
};

export async function organicSocialAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(organicSocialAuthService.buildCallbackRedirectUrl(req.params.provider, {
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
    error_description: typeof req.query.error_description === 'string' ? req.query.error_description : null,
  }));
}

export async function getOrganicSocialConnectionsOverview(req: Request, res: Response): Promise<void> {
  res.json(await organicSocialAuthService.getOverview(getWorkspaceTenantScope(req)));
}

export async function startOrganicSocialAuth(req: Request, res: Response): Promise<void> {
  res.json(await organicSocialAuthService.startConnection(getWorkspaceTenantScope(req), req.params.provider));
}

export async function completeOrganicSocialAuth(req: Request, res: Response): Promise<void> {
  res.json(await organicSocialAuthService.completeConnection(getWorkspaceTenantScope(req), req.params.provider, req.body.code, req.body.state));
}

export async function disconnectOrganicSocialProvider(req: Request, res: Response): Promise<void> {
  res.json(await organicSocialAuthService.disconnectProvider(getWorkspaceTenantScope(req), req.params.provider));
}

export async function syncOrganicSocialProvider(req: Request, res: Response): Promise<void> {
  res.json(await organicSocialSyncService.syncProvider(getWorkspaceTenantScope(req), req.params.provider, req.body.days || 30));
}

export async function getOrganicSocialReport(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as OrganicSocialReportQuery;

  res.json(await organicSocialMetricsService.getReport(getWorkspaceTenantScope(req), {
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    providers: query.providers,
    sourceIds: query.sourceIds,
    sourceKeys: query.sourceKeys,
  }));
}
