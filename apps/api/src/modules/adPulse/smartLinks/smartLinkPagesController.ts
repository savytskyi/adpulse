import type { Request, Response } from 'express';
import { smartLinkPageEventsService } from './smartLinkPageEventsService';
import { isTrackablePublicSmartLinkRequest } from './smartLinkPublicTracking';
import { smartLinkPagesService } from './smartLinkPagesService';
import { getWorkspaceTenantScope } from '../workspace/workspaceScope';

export async function listSmartLinkPageTemplates(_req: Request, res: Response): Promise<void> {
  res.json(smartLinkPagesService.listTemplates());
}

export async function listSmartLinkPages(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPagesService.listPages(getWorkspaceTenantScope(req)));
}

export async function getSmartLinkPage(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPagesService.getPage(getWorkspaceTenantScope(req), req.params.pageId));
}

export async function createSmartLinkPage(req: Request, res: Response): Promise<void> {
  res.status(201).json(await smartLinkPagesService.createPage(getWorkspaceTenantScope(req), req.body));
}

export async function saveSmartLinkPage(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPagesService.savePage(getWorkspaceTenantScope(req), req.params.pageId, req.body));
}

export async function duplicateSmartLinkPage(req: Request, res: Response): Promise<void> {
  res.status(201).json(await smartLinkPagesService.duplicatePage(getWorkspaceTenantScope(req), req.params.pageId, req.body?.revision));
}

export async function archiveSmartLinkPage(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPagesService.archivePage(getWorkspaceTenantScope(req), req.params.pageId, req.body.revision));
}

export async function getSmartLinkPageAnalytics(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPagesService.getPageAnalytics(getWorkspaceTenantScope(req), req.params.pageId));
}

export async function getSmartLinkPageEvents(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPageEventsService.listPageEvents(getWorkspaceTenantScope(req), req.params.pageId));
}

export async function getSmartLinkPageInsights(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPageEventsService.getPageInsights(getWorkspaceTenantScope(req), req.params.pageId));
}

export async function getCurrentSmartLinkPageExperiment(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPageEventsService.getCurrentExperiment(getWorkspaceTenantScope(req), req.params.pageId));
}

export async function renderPublicSmartLinkPage(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPagesService.renderPublicPage({
    pageSlug: req.params.pageSlug,
    visitorId: req.body.visitorId,
    sessionId: req.body.sessionId,
    selectedVariantId: req.body.selectedVariantId,
    currentUrl: req.body.currentUrl,
    referrer: req.body.referrer,
    userAgent: req.get('user-agent') || null,
    ipAddress: req.ip,
    trackingAllowed: isTrackablePublicSmartLinkRequest((name) => req.get(name)),
  }));
}

export async function consumePublicTrackingToken(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPagesService.consumeTrackingToken(req.body));
}

export async function recordPublicSmartLinkPageEvent(req: Request, res: Response): Promise<void> {
  res.json(await smartLinkPageEventsService.recordPublicEvent(req.params.pageSlug, req.body, {
    userAgent: req.get('user-agent') || null,
    ipAddress: req.ip,
    trackingAllowed: isTrackablePublicSmartLinkRequest((name) => req.get(name)),
  }));
}

export async function redirectSmartLinkPageCta(req: Request, res: Response): Promise<void> {
  const redirectUrl = await smartLinkPagesService.resolveRedirect(req.params.ctaId, {
    visitId: typeof req.query.visitId === 'string' ? req.query.visitId : null,
    visitProof: typeof req.query.visitProof === 'string' ? req.query.visitProof : null,
    visitorId: typeof req.query.visitorId === 'string' ? req.query.visitorId : null,
    userAgent: req.get('user-agent') || null,
  });

  res.redirect(302, redirectUrl);
}
