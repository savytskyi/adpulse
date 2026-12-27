import type { Request, Response } from 'express';
import { slackAudienceService } from './slackService';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

export async function slackAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(slackAudienceService.buildCallbackRedirectUrl({
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
  }));
}

export async function startSlackAuth(req: Request, res: Response): Promise<void> {
  res.json(await slackAudienceService.startConnection(getWorkspaceTenantScope(req)));
}

export async function completeSlackAuth(req: Request, res: Response): Promise<void> {
  res.json(await slackAudienceService.completeConnection(getWorkspaceTenantScope(req), req.body.code, req.body.state));
}

export async function selectSlackChannels(req: Request, res: Response): Promise<void> {
  res.json(await slackAudienceService.selectSources(getWorkspaceTenantScope(req), req.body.connectionIds));
}

export async function syncSlackChannels(req: Request, res: Response): Promise<void> {
  res.json(await slackAudienceService.syncSelectedSources(getWorkspaceTenantScope(req)));
}

export async function disconnectSlack(req: Request, res: Response): Promise<void> {
  res.json(await slackAudienceService.disconnect(getWorkspaceTenantScope(req)));
}

export async function slackEventsWebhook(req: Request, res: Response): Promise<void> {
  const result = await slackAudienceService.handleEventsRequest(req as Request & { rawBody?: string });
  if (typeof result.challenge === 'string') {
    res.type('text/plain').send(result.challenge);
    return;
  }

  res.json(result);
}

export async function createSlackTrackedLink(req: Request, res: Response): Promise<void> {
  res.status(201).json(await slackAudienceService.createTrackedLink(getWorkspaceTenantScope(req), req.body));
}

export async function redirectSlackTrackedLink(req: Request, res: Response): Promise<void> {
  const redirectUrl = await slackAudienceService.resolveTrackedRedirect(req.params.connectionId, req.query as Record<string, unknown>);
  res.redirect(302, redirectUrl);
}
