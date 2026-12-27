import type { Request, Response } from 'express';
import { BadRequestError } from '../../../middleware/errorHandler';
import { isReportCalendarDate } from '../reportContract/reportCalendar';
import { conversationQueryService } from './conversationQueryService';
import { metaMessagingAuthService } from './metaMessagingAuthService';
import { assertMetaStyleWebhookSignature } from './metaWebhookSecurity';
import { metaMessagingService } from './metaMessagingService';
import { messagingSubscriptionService } from './messagingSubscriptionService';
import { whatsappMessagingAuthService } from './whatsappMessagingAuthService';
import { whatsappMessagingService } from './whatsappMessagingService';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

function getMetaMessagingAppSecret() {
  return process.env.AD_PULSE_META_MESSAGING_APP_SECRET?.trim()
    || process.env.AD_PULSE_META_APP_SECRET?.trim()
    || process.env.FACEBOOK_APP_SECRET?.trim()
    || '';
}

function assertMetaMessagingWebhookAuthorized(req: Request & { rawBody?: string }) {
  assertMetaStyleWebhookSignature(req, getMetaMessagingAppSecret(), 'Meta messaging');
}

function readLimit(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readDateQuery(value: unknown, endOfDay = false) {
  if (value === undefined || value === '') return null;
  if (typeof value !== 'string' || !value.trim()) throw new BadRequestError('Enter valid conversation dates.');

  const normalized = value.trim();
  // Date-only inputs cover a UTC day; existing timestamp inputs represent an instant.
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    if (!isReportCalendarDate(normalized)) throw new BadRequestError('Enter valid conversation dates.');
    return new Date(`${normalized}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
  }

  const timestampDay = /^(\d{4}-\d{2}-\d{2})T/.exec(normalized)?.[1];
  if (timestampDay && !isReportCalendarDate(timestampDay)) throw new BadRequestError('Enter valid conversation dates.');
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) throw new BadRequestError('Enter valid conversation dates.');
  return date;
}

function readConversationFilters(query: Request['query']) {
  const startDate = readDateQuery(query.startDate);
  const endDate = readDateQuery(query.endDate, true);
  if (startDate && endDate && startDate > endDate) {
    throw new BadRequestError('End date must be on or after start date.');
  }

  return {
    provider: typeof query.provider === 'string' ? query.provider : null,
    providerAccountId: typeof query.providerAccountId === 'string' ? query.providerAccountId : null,
    source: typeof query.source === 'string' ? query.source : null,
    startDate,
    endDate,
    convertedOnly: query.convertedOnly === 'true' || query.convertedOnly === '1',
  };
}

export async function getConversationSummary(req: Request, res: Response): Promise<void> {
  res.json(await conversationQueryService.getSummary(getWorkspaceTenantScope(req), readConversationFilters(req.query)));
}

export async function listConversationEvents(req: Request, res: Response): Promise<void> {
  res.json({
    events: await conversationQueryService.listEvents(getWorkspaceTenantScope(req), readLimit(req.query.limit), readConversationFilters(req.query)),
  });
}

export async function getConversationTimeline(req: Request, res: Response): Promise<void> {
  const personId = typeof req.query.personId === 'string' ? req.query.personId : '';
  res.json(await conversationQueryService.getTimeline(getWorkspaceTenantScope(req), personId));
}

export async function getMessagingIntegrationsOverview(req: Request, res: Response): Promise<void> {
  res.json(await conversationQueryService.getMessagingIntegrationsOverview(getWorkspaceTenantScope(req)));
}

export async function metaMessagingAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(metaMessagingAuthService.buildCallbackRedirectUrl({
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
    error_reason: typeof req.query.error_reason === 'string' ? req.query.error_reason : null,
  }));
}

export async function whatsappMessagingAuthCallback(req: Request, res: Response): Promise<void> {
  res.redirect(whatsappMessagingAuthService.buildCallbackRedirectUrl({
    code: typeof req.query.code === 'string' ? req.query.code : null,
    state: typeof req.query.state === 'string' ? req.query.state : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
    error_reason: typeof req.query.error_reason === 'string' ? req.query.error_reason : null,
  }));
}

export async function startMetaMessagingAuth(req: Request, res: Response): Promise<void> {
  res.json(await metaMessagingAuthService.startConnection(getWorkspaceTenantScope(req), req.body.provider));
}

export async function startWhatsAppMessagingAuth(req: Request, res: Response): Promise<void> {
  res.json(await whatsappMessagingAuthService.startConnection(getWorkspaceTenantScope(req)));
}

export async function completeMetaMessagingAuth(req: Request, res: Response): Promise<void> {
  res.json(await metaMessagingAuthService.completeConnection(getWorkspaceTenantScope(req), req.body.provider, req.body.code, req.body.state));
}

export async function completeWhatsAppMessagingAuth(req: Request, res: Response): Promise<void> {
  res.json(await whatsappMessagingAuthService.completeConnection(getWorkspaceTenantScope(req), req.body.code, req.body.state));
}

export async function listMetaMessagingAccounts(req: Request, res: Response): Promise<void> {
  res.json(await metaMessagingAuthService.listAvailableAccounts(getWorkspaceTenantScope(req), String(req.query.provider || '')));
}

export async function listWhatsAppMessagingAccounts(req: Request, res: Response): Promise<void> {
  res.json(await whatsappMessagingAuthService.listAvailableAccounts(getWorkspaceTenantScope(req)));
}

export async function selectMetaMessagingAccounts(req: Request, res: Response): Promise<void> {
  res.json(await metaMessagingAuthService.selectAccounts(getWorkspaceTenantScope(req), req.body.provider, req.body.accountIds));
}

export async function selectWhatsAppMessagingAccounts(req: Request, res: Response): Promise<void> {
  res.json(await whatsappMessagingAuthService.selectAccounts(getWorkspaceTenantScope(req), req.body.accountIds));
}

export async function disconnectMessagingProvider(req: Request, res: Response): Promise<void> {
  await messagingSubscriptionService.disconnectMessagingProvider(getWorkspaceTenantScope(req), req.params.provider);
  res.json(await conversationQueryService.getMessagingIntegrationsOverview(getWorkspaceTenantScope(req)));
}

export async function verifyMetaMessagingWebhook(req: Request, res: Response): Promise<void> {
  const challenge = await metaMessagingService.verifyWebhookChallenge({
    mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : null,
    token: typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : null,
    challenge: typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : null,
  });

  res.status(200).send(challenge);
}

export async function handleMetaMessagingWebhook(req: Request, res: Response): Promise<void> {
  assertMetaMessagingWebhookAuthorized(req as Request & { rawBody?: string });
  res.status(202).json(await metaMessagingService.handleWebhook(req.body));
}

export async function manualConnectMetaMessaging(req: Request, res: Response): Promise<void> {
  await metaMessagingService.manualConnect(getWorkspaceTenantScope(req), req.body);
  res.status(201).json(await conversationQueryService.getMessagingIntegrationsOverview(getWorkspaceTenantScope(req)));
}

export async function manualConnectWhatsAppMessaging(req: Request, res: Response): Promise<void> {
  await whatsappMessagingService.manualConnect(getWorkspaceTenantScope(req), req.body);
  res.status(201).json(await conversationQueryService.getMessagingIntegrationsOverview(getWorkspaceTenantScope(req)));
}

export async function verifyWhatsAppMessagingWebhook(req: Request, res: Response): Promise<void> {
  const challenge = await whatsappMessagingService.verifyWebhookChallenge({
    mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : null,
    token: typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : null,
    challenge: typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : null,
  });

  res.status(200).send(challenge);
}

export async function handleWhatsAppMessagingWebhook(req: Request, res: Response): Promise<void> {
  assertMetaStyleWebhookSignature(req as Request & { rawBody?: string }, whatsappMessagingService.appSecret, 'WhatsApp messaging');
  res.status(202).json(await whatsappMessagingService.handleWebhook(req.body));
}
