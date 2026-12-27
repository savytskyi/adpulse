import type { Request, Response } from 'express';
import { youtubeAudienceService } from './youtubeService';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

export async function youtubeAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(youtubeAudienceService.buildCallbackRedirectUrl({
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
  }));
}

export async function startYouTubeAuth(req: Request, res: Response): Promise<void> {
  res.json(await youtubeAudienceService.startConnection(getWorkspaceTenantScope(req)));
}

export async function completeYouTubeAuth(req: Request, res: Response): Promise<void> {
  res.json(await youtubeAudienceService.completeConnection(getWorkspaceTenantScope(req), req.body.code, req.body.state));
}

export async function selectYouTubeChannels(req: Request, res: Response): Promise<void> {
  res.json(await youtubeAudienceService.selectSources(getWorkspaceTenantScope(req), req.body.connectionIds));
}

export async function syncYouTubeChannels(req: Request, res: Response): Promise<void> {
  res.json(await youtubeAudienceService.syncSelectedSources(getWorkspaceTenantScope(req), req.body.days || 30));
}

export async function disconnectYouTube(req: Request, res: Response): Promise<void> {
  res.json(await youtubeAudienceService.disconnect(getWorkspaceTenantScope(req)));
}
