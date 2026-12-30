import { BadRequestError } from '../../../middleware/errorHandler';
import type { NextFunction, Request, Response } from 'express';
import { audienceIngestionService } from './audienceIngestionService';
import { audienceQueryService } from './audienceQueryService';
import { isReportCalendarDate } from '../reportContract/reportCalendar';
import { webhookSecretService } from '../events/webhookSecretService';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import { getWorkspaceActorUserId, getWorkspaceTenantScope } from '../workspace/workspaceScope';

type AudienceAuthedRequest = Request & { audienceProjectId?: string; audienceWorkspaceId?: string };

function readNumberQuery(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readLtvQuery(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 64 || !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) {
    throw new BadRequestError('Lifetime value bounds must be decimal amounts in the workspace reporting currency');
  }
  return value.trim();
}

function readBooleanQuery(value: unknown, field: string) {
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new BadRequestError(`${field} must be true or false`);
}

function readDateQuery(value: unknown, field: string, endOfDay = false) {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && isReportCalendarDate(value)) {
    return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)
      && isReportCalendarDate(value.slice(0, 10))) {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  throw new BadRequestError(`${field} must be a valid YYYY-MM-DD or ISO timestamp with an offset`);
}

export async function ingestPublicAudienceEvent(req: Request, res: Response): Promise<void> {
  const projectId = (req as AudienceAuthedRequest).audienceProjectId;
  const workspaceId = (req as AudienceAuthedRequest).audienceWorkspaceId;
  await assertActiveWorkspaceSubscription({ id: workspaceId!, ownerUserId: projectId! });
  const result = await audienceIngestionService.ingestPublicEvent({
    ...req.body,
    projectId: projectId!,
    workspaceId: workspaceId!,
    rawPayload: req.body,
  });

  res.status(result.duplicate ? 200 : 202).json({
    accepted: true,
    duplicate: result.duplicate,
    personId: result.personId,
    eventId: result.eventId,
  });
}

export async function authenticatePublicAudienceRequest(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const auth = await webhookSecretService.authenticateRequest(req);
  (req as AudienceAuthedRequest).audienceProjectId = auth.projectId;
  (req as AudienceAuthedRequest).audienceWorkspaceId = auth.workspaceId;
  next();
}

export async function getAudienceOverview(req: Request, res: Response): Promise<void> {
  res.json(await audienceQueryService.getOverview(getWorkspaceTenantScope(req)));
}

export async function listAudiencePeople(req: Request, res: Response): Promise<void> {
  res.json(await audienceQueryService.listPeople(getWorkspaceTenantScope(req), {
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
    source: typeof req.query.source === 'string' ? req.query.source : undefined,
    hasPurchase: readBooleanQuery(req.query.hasPurchase, 'hasPurchase'),
    joinedAfter: readDateQuery(req.query.joinedAfter, 'joinedAfter'),
    joinedBefore: readDateQuery(req.query.joinedBefore, 'joinedBefore', true),
    firstSeenAfter: readDateQuery(req.query.firstSeenAfter, 'firstSeenAfter'),
    firstSeenBefore: readDateQuery(req.query.firstSeenBefore, 'firstSeenBefore', true),
    minLtv: readLtvQuery(req.query.minLtv),
    maxLtv: readLtvQuery(req.query.maxLtv),
    cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
    limit: readNumberQuery(req.query.limit),
  }));
}

export async function getAudiencePerson(req: Request, res: Response): Promise<void> {
  res.json(await audienceQueryService.getPerson(getWorkspaceTenantScope(req), req.params.id));
}

export async function listAudienceSources(req: Request, res: Response): Promise<void> {
  res.json(await audienceQueryService.listSources(getWorkspaceTenantScope(req)));
}

export async function listAudienceEvents(req: Request, res: Response): Promise<void> {
  res.json(await audienceQueryService.listEvents(getWorkspaceTenantScope(req), readNumberQuery(req.query.limit)));
}

export async function mergeAudiencePeople(req: Request, res: Response): Promise<void> {
  res.json(await audienceQueryService.mergePeople(getWorkspaceTenantScope(req), req.params.id, req.body.duplicatePersonId, getWorkspaceActorUserId(req)));
}

export async function addAudienceIdentity(req: Request, res: Response): Promise<void> {
  res.status(201).json(await audienceQueryService.addIdentity(getWorkspaceTenantScope(req), req.params.id, req.body, getWorkspaceActorUserId(req)));
}

export async function deleteAudienceIdentity(req: Request, res: Response): Promise<void> {
  await audienceQueryService.deleteIdentity(getWorkspaceTenantScope(req), req.params.id, req.params.identityId, getWorkspaceActorUserId(req));
  res.status(204).send();
}

export async function deleteAudiencePerson(req: Request, res: Response): Promise<void> {
  await audienceQueryService.deletePerson(getWorkspaceTenantScope(req), req.params.id, getWorkspaceActorUserId(req));
  res.status(204).send();
}

export async function getAudienceWebhookSetup(req: Request, res: Response): Promise<void> {
  res.json(await webhookSecretService.getSetup(getWorkspaceTenantScope(req)));
}

export async function rotateAudienceWebhookSecret(req: Request, res: Response): Promise<void> {
  res.json(await webhookSecretService.rotateSecret(getWorkspaceTenantScope(req), getWorkspaceActorUserId(req)));
}
