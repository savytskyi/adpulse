import { firstPartyReportingData } from './reportingPayload';
import { attributionReferrer, reportingLandingPath } from '../../../lib/attributionPrivacy';
import type { Request, Response } from 'express';
import { BadRequestError, ForbiddenError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from './eventStoreService';
import type { AdPulseIngestionAuthedRequest } from './ingestionAuth';
import { normalizeCurrency } from '../money/reportCurrency';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';

type ExternalTrackingContext = {
  anonymousId?: string;
  sessionId?: string;
  landingPath?: string;
  landingUrl?: string;
  landingReferrer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  gclid?: string;
  fbclid?: string;
  ttclid?: string;
  msclkid?: string;
  adId?: string;
  adSetId?: string;
  externalCampaignId?: string;
  latestLandingPath?: string;
  latestLandingReferrer?: string;
  latestUtmSource?: string;
  latestUtmMedium?: string;
  latestUtmCampaign?: string;
  latestUtmContent?: string;
  latestUtmTerm?: string;
  latestGclid?: string;
  latestFbclid?: string;
  latestTtclid?: string;
  latestMsclkid?: string;
  latestAdId?: string;
  latestAdSetId?: string;
  latestExternalCampaignId?: string;
  experimentAssignments?: Record<string, string>;
};

function compactStringMap(entries: Array<[string, string | undefined]>) {
  return Object.fromEntries(entries.filter((entry): entry is [string, string] => Boolean(entry[1])));
}

function buildRawParamsFromTrackingContext(context: ExternalTrackingContext | null | undefined) {
  if (!context) {
    return null;
  }

  const rawParams = compactStringMap([
    ['analytics_anonymous_id', context.anonymousId],
    ['analytics_session_id', context.sessionId],
    ['latest_landing_path', reportingLandingPath(context.latestLandingPath) || undefined],
    ['latest_landing_referrer', attributionReferrer(context.latestLandingReferrer) || undefined],
    ['latest_utm_source', context.latestUtmSource],
    ['latest_utm_medium', context.latestUtmMedium],
    ['latest_utm_campaign', context.latestUtmCampaign],
    ['latest_utm_content', context.latestUtmContent],
    ['latest_utm_term', context.latestUtmTerm],
    ['latest_gclid', context.latestGclid],
    ['latest_fbclid', context.latestFbclid],
    ['latest_ttclid', context.latestTtclid],
    ['latest_msclkid', context.latestMsclkid],
    ['latest_ad_id', context.latestAdId],
    ['latest_adset_id', context.latestAdSetId],
    ['latest_campaign_id', context.latestExternalCampaignId],
  ]);

  if (context.experimentAssignments) {
    Object.entries(context.experimentAssignments).forEach(([key, value]) => {
      if (!key.trim() || !value.trim()) {
        return;
      }

      rawParams[`exp_${key.trim()}`] = value.trim();
    });
  }

  return Object.keys(rawParams).length > 0 ? rawParams : null;
}

function getAuthenticatedIngestionProjectId(req: Request) {
  const projectId = (req as AdPulseIngestionAuthedRequest).adPulseIngestionProjectId;
  if (!projectId) {
    throw new ForbiddenError('AdPulse ingestion project authentication is required');
  }

  return projectId;
}

function getAuthenticatedIngestionWorkspaceId(req: Request) {
  const workspaceId = (req as AdPulseIngestionAuthedRequest).adPulseIngestionWorkspaceId;
  if (!workspaceId) {
    throw new ForbiddenError('AdPulse ingestion workspace authentication is required');
  }

  return workspaceId;
}

export async function ingestFirstPartyPurchase(req: Request, res: Response): Promise<void> {
  const trackingContext = (req.body.trackingContext || {}) as ExternalTrackingContext;
  const projectId = getAuthenticatedIngestionProjectId(req);
  const workspaceId = getAuthenticatedIngestionWorkspaceId(req);
  await assertActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: projectId });
  const sourceApp = typeof req.body.sourceApp === 'string' && req.body.sourceApp.trim() ? req.body.sourceApp.trim() : 'unknown';
  const sourcePlatform = typeof req.body.sourcePlatform === 'string' && req.body.sourcePlatform.trim() ? req.body.sourcePlatform.trim() : 'unknown';
  const dataQualityFlags = [
    sourceApp === 'unknown' ? 'missing_source_app' : null,
    sourcePlatform === 'unknown' ? 'missing_source_platform' : null,
  ].filter((flag): flag is string => Boolean(flag));
  const metadata = firstPartyReportingData(req.body.metadata);
  const currency = normalizeCurrency(typeof req.body.currency === 'string' ? req.body.currency : null);
  if (!currency) {
    throw new BadRequestError('Purchase currency is required');
  }

  const purchase = await adPulseEventStoreService.recordPurchase({
    tenantId: projectId,
    workspaceId,
    email: typeof req.body.email === 'string' ? req.body.email : undefined,
    analyticsAnonymousId: typeof trackingContext.anonymousId === 'string' ? trackingContext.anonymousId : undefined,
    analyticsSessionId: typeof trackingContext.sessionId === 'string' ? trackingContext.sessionId : undefined,
    provider: req.body.provider,
    purchaseKind: req.body.purchaseKind,
    externalId: req.body.externalId,
    amount: req.body.amount,
    currency,
    occurredAt: new Date(req.body.occurredAt),
    sourceApp,
    sourcePlatform,
    planId: typeof req.body.planId === 'string' ? req.body.planId : undefined,
    productId: typeof req.body.productId === 'string' ? req.body.productId : undefined,
    metadata: dataQualityFlags.length > 0 ? { ...(metadata || {}), dataQualityFlags } : metadata,
    rawPayload: firstPartyReportingData(req.body.rawPayload),
    attributionTouch: {
      sourceType: 'checkout_context',
      source: typeof trackingContext.utmSource === 'string' ? trackingContext.utmSource : undefined,
      medium: typeof trackingContext.utmMedium === 'string' ? trackingContext.utmMedium : undefined,
      campaign: typeof trackingContext.utmCampaign === 'string' ? trackingContext.utmCampaign : undefined,
      content: typeof trackingContext.utmContent === 'string' ? trackingContext.utmContent : undefined,
      term: typeof trackingContext.utmTerm === 'string' ? trackingContext.utmTerm : undefined,
      referrer: attributionReferrer(trackingContext.landingReferrer),
      landingPath: reportingLandingPath(trackingContext.landingPath),
      landingUrl: reportingLandingPath(trackingContext.landingUrl || trackingContext.landingPath),
      gclid: typeof trackingContext.gclid === 'string' ? trackingContext.gclid : undefined,
      fbclid: typeof trackingContext.fbclid === 'string' ? trackingContext.fbclid : undefined,
      ttclid: typeof trackingContext.ttclid === 'string' ? trackingContext.ttclid : undefined,
      msclkid: typeof trackingContext.msclkid === 'string' ? trackingContext.msclkid : undefined,
      adId: typeof trackingContext.adId === 'string' ? trackingContext.adId : undefined,
      adSetId: typeof trackingContext.adSetId === 'string' ? trackingContext.adSetId : undefined,
      externalCampaignId: typeof trackingContext.externalCampaignId === 'string' ? trackingContext.externalCampaignId : undefined,
      rawParams: buildRawParamsFromTrackingContext(trackingContext),
    },
  });

  res.status(202).json({
    accepted: true,
    purchaseId: purchase?.id || null,
  });
}

export async function ingestEvents(req: Request, res: Response): Promise<void> {
  const projectId = getAuthenticatedIngestionProjectId(req);
  const workspaceId = getAuthenticatedIngestionWorkspaceId(req);
  await assertActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: projectId });
  const events = await adPulseEventStoreService.recordEvents(
    (req.body.events || []).map((event: Record<string, unknown>) => {
      const sourceApp = typeof event.sourceApp === 'string' && event.sourceApp.trim() ? event.sourceApp.trim() : 'unknown';
      const sourcePlatform = typeof event.sourcePlatform === 'string' && event.sourcePlatform.trim() ? event.sourcePlatform.trim() : 'unknown';
      const metadata = firstPartyReportingData(event.metadata);
      const dataQualityFlags = [
        sourceApp === 'unknown' ? 'missing_source_app' : null,
        sourcePlatform === 'unknown' ? 'missing_source_platform' : null,
      ].filter((flag): flag is string => Boolean(flag));

      return {
        tenantId: projectId,
        workspaceId,
        email: typeof event.email === 'string' ? event.email : undefined,
        analyticsAnonymousId: typeof event.analyticsAnonymousId === 'string' ? event.analyticsAnonymousId : undefined,
        analyticsSessionId: typeof event.analyticsSessionId === 'string' ? event.analyticsSessionId : undefined,
        telegramUserId: typeof event.telegramUserId === 'string' ? event.telegramUserId : undefined,
        type: String(event.type || ''),
        domain: String(event.domain || ''),
        sourceApp,
        sourcePlatform,
        externalSourceId: typeof event.externalSourceId === 'string' ? event.externalSourceId : undefined,
        occurredAt: new Date(String(event.occurredAt || '')),
        dedupeKey: typeof event.dedupeKey === 'string' ? event.dedupeKey : undefined,
        metadata: dataQualityFlags.length > 0 ? { ...(metadata || {}), dataQualityFlags } : metadata,
        rawPayload: firstPartyReportingData(event.rawPayload),
      };
    }),
  );

  res.status(202).json({
    accepted: true,
    eventCount: events.length,
    eventIds: events.map((event) => event?.id || null),
  });
}
