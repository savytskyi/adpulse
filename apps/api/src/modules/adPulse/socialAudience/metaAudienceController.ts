import type { Request, Response } from 'express';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';
import { SocialAudienceService } from './socialAudienceService';

const socialAudienceService = new SocialAudienceService();

export async function instagramAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(socialAudienceService.buildCallbackRedirectUrl('instagram', {
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
    error_reason: typeof req.query.error_reason === 'string' ? req.query.error_reason : null,
  }));
}

export async function startInstagramAuth(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.startConnection(getWorkspaceTenantScope(req), 'instagram'));
}

export async function completeInstagramAuth(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.completeConnection(getWorkspaceTenantScope(req), 'instagram', req.body.code, req.body.state));
}

export async function getInstagramStatus(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.getProviderStatus(getWorkspaceTenantScope(req), 'instagram'));
}

export async function syncInstagram(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.syncSelectedSources(getWorkspaceTenantScope(req), 'instagram', req.body.days || 30));
}

export async function disconnectInstagram(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.disconnectProvider(getWorkspaceTenantScope(req), 'instagram'));
}

export async function facebookPagesAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(socialAudienceService.buildCallbackRedirectUrl('facebook_page', {
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
    error_reason: typeof req.query.error_reason === 'string' ? req.query.error_reason : null,
  }));
}

export async function getAudienceConnectionsOverview(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.getOverview(getWorkspaceTenantScope(req)));
}

export async function startFacebookPagesAuth(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.startConnection(getWorkspaceTenantScope(req), 'facebook_page'));
}

export async function completeFacebookPagesAuth(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.completeConnection(getWorkspaceTenantScope(req), 'facebook_page', req.body.code, req.body.state));
}

export async function getFacebookPagesStatus(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.getProviderStatus(getWorkspaceTenantScope(req), 'facebook_page'));
}

export async function listFacebookPages(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.listProviderSources(getWorkspaceTenantScope(req), 'facebook_page'));
}

export async function selectFacebookPages(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.selectSources(getWorkspaceTenantScope(req), 'facebook_page', req.body.connectionIds));
}

export async function syncFacebookPages(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.syncSelectedSources(getWorkspaceTenantScope(req), 'facebook_page', req.body.days || 30));
}

export async function disconnectFacebookPages(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.disconnectProvider(getWorkspaceTenantScope(req), 'facebook_page'));
}

export async function listInstagramAccounts(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.listProviderSources(getWorkspaceTenantScope(req), 'instagram'));
}

export async function selectInstagramAccounts(req: Request, res: Response): Promise<void> {
  res.json(await socialAudienceService.selectSources(getWorkspaceTenantScope(req), 'instagram', req.body.connectionIds));
}
