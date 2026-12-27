import type { Request, Response } from 'express';
import { telegramTrackingService } from './telegramTrackingService';
import { assertTelegramWebhookAuthorized } from './telegramWebhookAuth';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

function readStringArrayQuery(value: unknown) {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  }

  return typeof value === 'string' && value.trim().length > 0 ? [value] : undefined;
}

function readBooleanQuery(value: unknown, fallback: boolean) {
  if (value === undefined) {
    return fallback;
  }

  return value === 'true' || value === true;
}

export async function getTelegramTrackingSettings(req: Request, res: Response): Promise<void> {
  res.json(await telegramTrackingService.getSettings(getWorkspaceTenantScope(req), {
  }));
}

export async function updateTelegramTrackingSettings(req: Request, res: Response): Promise<void> {
  res.json(await telegramTrackingService.updateSettings(getWorkspaceTenantScope(req), {
    botUsername: req.body.botUsername,
  }));
}

export async function connectTelegramChannel(req: Request, res: Response): Promise<void> {
  res.json(await telegramTrackingService.connectChannel(getWorkspaceTenantScope(req), {
    channelUsername: req.body.channelUsername,
  }));
}

export async function listTelegramTrackedLinks(req: Request, res: Response): Promise<void> {
  res.json(await telegramTrackingService.listTrackedLinks(getWorkspaceTenantScope(req)));
}

export async function createTelegramTrackedLink(req: Request, res: Response): Promise<void> {
  res.status(201).json(await telegramTrackingService.createTrackedLink(getWorkspaceTenantScope(req), req.body));
}

export async function updateTelegramTrackedLink(req: Request, res: Response): Promise<void> {
  res.json(await telegramTrackingService.updateTrackedLink(getWorkspaceTenantScope(req), req.params.linkId, req.body));
}

export async function getTelegramTrackingReport(req: Request, res: Response): Promise<void> {
  res.json(await telegramTrackingService.getReport(getWorkspaceTenantScope(req), {
    dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '',
    dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : '',
    chatConnectionIds: readStringArrayQuery(req.query.chatConnectionIds),
    sources: readStringArrayQuery(req.query.sources),
    adPlatforms: readStringArrayQuery(req.query.adPlatforms),
    aggregateChats: readBooleanQuery(req.query.aggregateChats, true),
  }));
}

export async function telegramCustomerBotWebhook(req: Request, res: Response): Promise<void> {
  res.json(await telegramTrackingService.handleCustomerBotWebhook(req.params.workspaceOrBotKey, req as Request & { rawBody?: string }));
}

export async function telegramChannelTrackerWebhook(req: Request, res: Response): Promise<void> {
  assertTelegramWebhookAuthorized(req);
  res.json(await telegramTrackingService.handleChannelTrackerWebhook(req.body));
}

export async function redirectTelegramTrackedLink(req: Request, res: Response): Promise<void> {
  const redirectUrl = await telegramTrackingService.resolveRedirect(req.params.linkId, {
    headers: {
      referer: req.get('referer') || undefined,
      'user-agent': req.get('user-agent') || undefined,
    },
    query: req.query as Record<string, unknown>,
  });

  res.redirect(302, redirectUrl);
}
