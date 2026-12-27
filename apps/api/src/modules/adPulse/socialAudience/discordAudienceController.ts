import type { Request, Response } from 'express';
import { discordAudienceService } from './discordService';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

export async function discordAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(discordAudienceService.buildCallbackRedirectUrl({
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
  }));
}

export async function startDiscordAuth(req: Request, res: Response): Promise<void> {
  res.json(await discordAudienceService.startConnection(getWorkspaceTenantScope(req)));
}

export async function completeDiscordAuth(req: Request, res: Response): Promise<void> {
  res.json(await discordAudienceService.completeConnection(getWorkspaceTenantScope(req), req.body.code, req.body.state));
}

export async function selectDiscordServers(req: Request, res: Response): Promise<void> {
  res.json(await discordAudienceService.selectSources(getWorkspaceTenantScope(req), req.body.connectionIds));
}

export async function syncDiscordServers(req: Request, res: Response): Promise<void> {
  res.json(await discordAudienceService.syncSelectedSources(getWorkspaceTenantScope(req)));
}

export async function disconnectDiscord(req: Request, res: Response): Promise<void> {
  res.json(await discordAudienceService.disconnect(getWorkspaceTenantScope(req)));
}

export async function discordEventsWebhook(req: Request, res: Response): Promise<void> {
  res.json(await discordAudienceService.handleEventsRequest(req as Request & { rawBody?: string }));
}

export async function createDiscordTrackedLink(req: Request, res: Response): Promise<void> {
  res.status(201).json(await discordAudienceService.createTrackedLink(getWorkspaceTenantScope(req), req.body));
}

export async function redirectDiscordTrackedLink(req: Request, res: Response): Promise<void> {
  const redirectUrl = await discordAudienceService.resolveTrackedRedirect(req.params.connectionId, req.query as Record<string, unknown>);
  res.redirect(302, redirectUrl);
}
