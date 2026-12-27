import type { Request, Response } from 'express';
import { BadRequestError } from '../../../middleware/errorHandler';
import { attributionService } from './attributionService';
import { ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER, type AttributionProviderSlug } from './types';
import { isSupportedAttributionProvider } from './providers';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function readOptionalDate(value: unknown) {
  return typeof value === 'string' && datePattern.test(value) ? value : undefined;
}

function readStringArrayQuery(value: unknown) {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }

  return typeof value === 'string' ? [value] : undefined;
}

function readProviderQuery(value: unknown) {
  return (readStringArrayQuery(value) || []).filter((provider): provider is AttributionProviderSlug => isSupportedAttributionProvider(provider));
}

function readOptionalPositiveInt(value: unknown) {
  if (value === undefined) {
    return undefined;
  }

  const parsed = typeof value === 'string' ? Number(value) : Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new BadRequestError('maxRetentionDay must be a positive integer');
  }

  return parsed;
}

function readWebhookToken(req: Request) {
  const headerValue = req.headers[ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER];
  return typeof headerValue === 'string' && headerValue.trim() ? headerValue.trim() : undefined;
}

export async function getAttributionConnectionsOverview(req: Request, res: Response): Promise<void> {
  res.json(await attributionService.getOverview(getWorkspaceTenantScope(req)));
}

export async function connectAttributionProvider(req: Request, res: Response): Promise<void> {
  res.json(await attributionService.connectProvider(getWorkspaceTenantScope(req), req.params.provider, req.body));
}

export async function syncAttributionProvider(req: Request, res: Response): Promise<void> {
  res.json(await attributionService.syncProvider(getWorkspaceTenantScope(req), req.params.provider, req.body));
}

export async function disconnectAttributionProvider(req: Request, res: Response): Promise<void> {
  res.json(await attributionService.disconnectProvider(getWorkspaceTenantScope(req), req.params.provider));
}

export async function handleAttributionWebhook(req: Request, res: Response): Promise<void> {
  const token = readWebhookToken(req);
  if (!token) {
    throw new BadRequestError(`Missing attribution webhook token header: ${ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER}`);
  }

  res.json(await attributionService.handleWebhook(req.params.provider, req.params.accountId, token, req.body));
}

export async function getMobileAttributionReport(req: Request, res: Response): Promise<void> {
  const startDate = readOptionalDate(req.query.startDate);
  const endDate = readOptionalDate(req.query.endDate);

  if ((req.query.startDate && !startDate) || (req.query.endDate && !endDate)) {
    throw new BadRequestError('startDate and endDate must be valid YYYY-MM-DD values');
  }

  res.json(await attributionService.getMobileAttributionReport(getWorkspaceTenantScope(req), {
    startDate,
    endDate,
    providers: readProviderQuery(req.query.providers),
    appIds: readStringArrayQuery(req.query.appIds),
    mediaSources: readStringArrayQuery(req.query.mediaSources),
    campaignIds: readStringArrayQuery(req.query.campaignIds),
    maxRetentionDay: readOptionalPositiveInt(req.query.maxRetentionDay),
  }));
}

export async function getMobileAttributionCohorts(req: Request, res: Response): Promise<void> {
  const startDate = readOptionalDate(req.query.startDate);
  const endDate = readOptionalDate(req.query.endDate);

  if ((req.query.startDate && !startDate) || (req.query.endDate && !endDate)) {
    throw new BadRequestError('startDate and endDate must be valid YYYY-MM-DD values');
  }

  res.json(await attributionService.getMobileAttributionCohorts(getWorkspaceTenantScope(req), {
    startDate,
    endDate,
    providers: readProviderQuery(req.query.providers),
    appIds: readStringArrayQuery(req.query.appIds),
    mediaSources: readStringArrayQuery(req.query.mediaSources),
    campaignIds: readStringArrayQuery(req.query.campaignIds),
    maxRetentionDay: readOptionalPositiveInt(req.query.maxRetentionDay),
  }));
}
