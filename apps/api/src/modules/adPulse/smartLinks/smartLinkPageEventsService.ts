import { attributionReferrer } from '../../../lib/attributionPrivacy';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, NotFoundError } from '../../../middleware/errorHandler';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import { isValidSmartLinkVisitProof } from './smartLinkPublicTracking';
import {
  hashIpAddress,
  isLikelyAutomatedSmartLinkUserAgent,
  sanitizeOptionalText,
} from './smartLinkPagesUtils';
import type {
  SmartLinkEventName,
  SmartLinkPageEventResponse,
  SmartLinkPageExperimentResponse,
  SmartLinkPageInsightResponse,
} from './smartLinkPagesTypes';
import { smartLinkEventNameValues } from './smartLinkPagesTypes';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type AttributionInput = {
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  term?: string | null;
  content?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  liFatId?: string | null;
  msclkid?: string | null;
  referrer?: string | null;
};

type RecordEventInput = {
  projectId: string;
  workspaceId: string;
  pageId: string;
  variantId?: string | null;
  visitId?: string | null;
  visitorId: string;
  sessionId?: string | null;
  clickId?: string | null;
  eventName: SmartLinkEventName;
  attribution?: AttributionInput | null;
  providerDispatchStatus?: Record<string, unknown> | null;
  userAgent?: string | null;
  ipAddress?: string | undefined;
  country?: string | null;
  device?: string | null;
  metadata?: Record<string, unknown> | null;
};

type PublicEventInput = {
  visitorId?: string | null;
  sessionId?: string | null;
  visitId?: string | null;
  visitProof?: string | null;
  variantId?: string | null;
  clickId?: string | null;
  eventName?: SmartLinkEventName | string | null;
  currentUrl?: string | null;
  referrer?: string | null;
  providerDispatchStatus?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
};

const conversionEventNames = ['ADPULSE_LEAD', 'ADPULSE_PURCHASE', 'ADPULSE_SIGNUP'];

type InsightEventGroup = {
  dimension: 'total' | 'variant' | 'source' | 'device';
  key: string | null;
  events: bigint;
  views: bigint;
  clicks: bigint;
  conversions: bigint;
  firstEventAt: Date | null;
};
const publicEventNames = new Set<SmartLinkEventName>([
  'ADPULSE_CTA_CLICK',
  'ADPULSE_REDIRECT',
  'ADPULSE_FORM_SUBMIT',
  'ADPULSE_TELEGRAM_OPEN',
  'ADPULSE_SLACK_OPEN',
  'ADPULSE_DISCORD_OPEN',
  'ADPULSE_WHATSAPP_OPEN',
  'ADPULSE_APP_STORE_OPEN',
  'ADPULSE_LEAD',
  'ADPULSE_SIGNUP',
  'ADPULSE_CUSTOM',
]);

function toNullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value == null ? Prisma.JsonNull : value as Prisma.InputJsonValue;
}

function assertSmartLinkEventName(value: unknown): SmartLinkEventName {
  const eventName = sanitizeOptionalText(value, 80) as SmartLinkEventName | null;
  if (!eventName || !smartLinkEventNameValues.includes(eventName)) {
    throw new BadRequestError('Smart Link event name is not supported');
  }

  return eventName;
}

function sanitizeMetadataValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return sanitizeOptionalText(value, 1000);
  }

  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.slice(0, 20).map(sanitizeMetadataValue).filter((item) => item !== undefined);
  }

  if (value && typeof value === 'object') {
    return sanitizeMetadata(value as Record<string, unknown>, 10);
  }

  return undefined;
}

function sanitizeMetadata(value: Record<string, unknown> | null | undefined, maxKeys = 30) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const entries = Object.entries(value).slice(0, maxKeys).flatMap(([key, entry]) => {
    const sanitizedKey = sanitizeOptionalText(key, 80);
    const sanitizedValue = sanitizeMetadataValue(entry);
    return sanitizedKey && sanitizedValue !== undefined ? [[sanitizedKey, sanitizedValue] as const] : [];
  });

  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

export function inferSmartLinkDevice(userAgent: string | null | undefined) {
  const normalized = sanitizeOptionalText(userAgent, 1000)?.toLowerCase() || '';
  if (!normalized) {
    return null;
  }

  // Windows phones also claim to be Android.
  if (normalized.includes('windows phone')) {
    return 'mobile';
  }

  // Android phones say "Mobile". Android tablets do not.
  if (/ipad|tablet|kindle|silk/.test(normalized) || (normalized.includes('android') && !normalized.includes('mobile'))) {
    return 'tablet';
  }

  if (/iphone|ipod|android|mobile/.test(normalized)) {
    return 'mobile';
  }

  return /windows|macintosh|mac os|linux|x11|cros/.test(normalized) ? 'desktop' : null;
}

function mapEvent(row: Prisma.SmartLinkPageEventGetPayload<{}>): SmartLinkPageEventResponse {
  const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
    ? row.metadata as Record<string, unknown>
    : null;

  return {
    id: row.id,
    pageId: row.pageId,
    variantId: row.variantId,
    visitId: row.visitId,
    visitorId: row.visitorId,
    sessionId: row.sessionId,
    clickId: row.clickId,
    eventName: row.eventName as SmartLinkEventName,
    utmSource: row.utmSource,
    utmCampaign: row.utmCampaign,
    device: row.device,
    country: row.country,
    metadata,
    createdAt: row.createdAt.toISOString(),
  };
}

function experimentGoalDbToApi(value: string) {
  return value as SmartLinkPageExperimentResponse['primaryGoal'];
}

function experimentStatusDbToApi(value: string) {
  return value as SmartLinkPageExperimentResponse['status'];
}

export class SmartLinkPageEventsService {
  async recordPageEvent(input: RecordEventInput) {
    const visitorId = sanitizeOptionalText(input.visitorId, 120);
    if (!visitorId) {
      return null;
    }

    const attribution = input.attribution || null;
    const metadata = sanitizeMetadata(input.metadata);
    const providerDispatchStatus = sanitizeMetadata(input.providerDispatchStatus);

    return prisma.smartLinkPageEvent.create({
      data: {
        projectId: input.projectId,
        workspaceId: input.workspaceId,
        pageId: input.pageId,
        variantId: input.variantId || null,
        visitId: input.visitId || null,
        visitorId,
        sessionId: sanitizeOptionalText(input.sessionId, 120),
        clickId: sanitizeOptionalText(input.clickId, 120),
        eventName: input.eventName,
        providerDispatchStatus: toNullableJson(providerDispatchStatus),
        utmSource: attribution?.source || null,
        utmMedium: attribution?.medium || null,
        utmCampaign: attribution?.campaign || null,
        utmTerm: attribution?.term || null,
        utmContent: attribution?.content || null,
        gclid: attribution?.gclid || null,
        fbclid: attribution?.fbclid || null,
        ttclid: attribution?.ttclid || null,
        liFatId: attribution?.liFatId || null,
        msclkid: attribution?.msclkid || null,
        referrer: attributionReferrer(attribution?.referrer),
        ipHash: hashIpAddress(input.ipAddress),
        country: sanitizeOptionalText(input.country, 80),
        device: sanitizeOptionalText(input.device, 80) || inferSmartLinkDevice(input.userAgent),
        metadata: toNullableJson(metadata),
      },
    });
  }

  async recordPublicEvent(pageSlug: string, input: PublicEventInput, options: { userAgent?: string | null; ipAddress?: string; trackingAllowed?: boolean }) {
    const eventName = assertSmartLinkEventName(input.eventName);
    if (!publicEventNames.has(eventName)) {
      throw new BadRequestError('Smart Link event cannot be recorded from the public runtime');
    }

    const visitorId = sanitizeOptionalText(input.visitorId, 120);
    if (!visitorId) {
      throw new BadRequestError('visitorId is required');
    }

    const page = await prisma.smartLinkPage.findUnique({
      where: { slug: pageSlug },
      select: {
        id: true,
        userId: true,
        workspaceId: true,
        status: true,
        variants: { where: { status: 'ACTIVE' }, select: { id: true } },
      },
    });
    if (!page || page.status !== 'PUBLISHED') {
      throw new NotFoundError('Published Smart Link Page not found');
    }

    if (!page.workspaceId) {
      throw new NotFoundError('Published Smart Link Page not found');
    }

    await assertActiveWorkspaceSubscription({ id: page.workspaceId, ownerUserId: page.userId });

    if (options.trackingAllowed === false || (isLikelyAutomatedSmartLinkUserAgent(options.userAgent) && process.env.AD_PULSE_SMART_LINK_TRACK_BOTS !== 'true')) {
      return { handled: false };
    }

    const visitId = sanitizeOptionalText(input.visitId, 120);
    const visitProof = sanitizeOptionalText(input.visitProof, 300);
    const visit = visitId
      ? await this.loadVerifiedVisit(page.workspaceId, page.id, visitId, visitProof)
      : null;
    if (!visit) {
      throw new BadRequestError('A verified Smart Link visit is required for this event');
    }

    const attribution = {
        source: visit.utmSource,
        medium: visit.utmMedium,
        campaign: visit.utmCampaign,
        term: visit.utmTerm,
        content: visit.utmContent,
        gclid: visit.gclid,
        fbclid: visit.fbclid,
        ttclid: visit.ttclid,
        liFatId: visit.liFatId,
        msclkid: visit.msclkid,
        referrer: attributionReferrer(visit.referrer),
      };

    const activeVariantIds = new Set(page.variants.map((variant) => variant.id));
    const variantId = visit?.variantId || sanitizeOptionalText(input.variantId, 120) || null;

    if (variantId && !activeVariantIds.has(variantId) && variantId !== visit?.variantId) {
      throw new BadRequestError('variantId is not active for this Smart Link Page');
    }

    await this.recordPageEvent({
      projectId: page.userId,
      workspaceId: page.workspaceId,
      pageId: page.id,
      variantId,
      visitId: visit?.id || null,
      visitorId,
      sessionId: visit?.sessionId || input.sessionId || null,
      clickId: visit?.clickId || input.clickId || null,
      eventName,
      attribution,
      providerDispatchStatus: Object.fromEntries(Object.entries(input.providerDispatchStatus || {})
        .filter(([id, status]) => /^[a-z0-9_-]{1,120}$/i.test(id) && (status === 'dispatched' || status === 'failed'))),
      userAgent: options.userAgent || null,
      ipAddress: options.ipAddress,
      metadata: {
        ctaId: typeof input.metadata?.ctaId === 'string' && /^[a-z0-9_-]{1,120}$/i.test(input.metadata.ctaId)
          ? input.metadata.ctaId : undefined,
        ctaType: typeof input.metadata?.ctaType === 'string' && /^[a-z_]{1,40}$/.test(input.metadata.ctaType)
          ? input.metadata.ctaType : undefined,
      },
    });

    return { handled: true };
  }

  async listPageEvents(scope: AdPulseTenantScope, pageId: string): Promise<SmartLinkPageEventResponse[]> {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });
    await this.assertOwnedPage(scope, pageId);

    const events = await prisma.smartLinkPageEvent.findMany({
      where: { pageId, projectId: scope.userId, workspaceId: scope.workspaceId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return events.map(mapEvent);
  }

  async getCurrentExperiment(scope: AdPulseTenantScope, pageId: string): Promise<SmartLinkPageExperimentResponse | null> {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });
    const page = await this.assertOwnedPage(scope, pageId);
    const experiment = await prisma.smartLinkPageExperiment.findFirst({
      where: { pageId, projectId: scope.userId, workspaceId: scope.workspaceId, status: 'RUNNING' },
      orderBy: { startedAt: 'desc' },
    });

    if (experiment) {
      return {
        id: experiment.id,
        pageId: experiment.pageId,
        name: experiment.name,
        status: experimentStatusDbToApi(experiment.status),
        primaryGoal: experimentGoalDbToApi(experiment.primaryGoal),
        startedAt: experiment.startedAt.toISOString(),
        endedAt: experiment.endedAt?.toISOString() || null,
      };
    }

    if (page.trafficMode !== 'AB_TEST') {
      return null;
    }

    return {
      id: null,
      pageId: page.id,
      name: `${page.name} A/B test`,
      status: 'RUNNING',
      primaryGoal: 'CTA_CLICK',
      startedAt: page.updatedAt.toISOString(),
      endedAt: null,
    };
  }

  async getPageInsights(scope: AdPulseTenantScope, pageId: string): Promise<SmartLinkPageInsightResponse[]> {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });
    const page = await prisma.smartLinkPage.findFirst({
      where: { id: pageId, userId: scope.userId, workspaceId: scope.workspaceId },
      include: { variants: true },
    });
    if (!page) {
      throw new NotFoundError('Smart Link Page not found');
    }

    const end = new Date();
    const now = end.toISOString();
    const groups = await prisma.$queryRaw<InsightEventGroup[]>`
      WITH grouped AS (
        SELECT CASE
          WHEN GROUPING("variantId") = 0 THEN 'variant'
          WHEN GROUPING("source") = 0 THEN 'source'
          WHEN GROUPING("device") = 0 THEN 'device'
          ELSE 'total'
        END AS dimension,
        COALESCE("variantId", "source", "device") AS key,
        COUNT(*) AS events,
        COUNT(*) FILTER (WHERE "eventName" = 'ADPULSE_PAGE_VIEW') AS views,
        COUNT(*) FILTER (WHERE "eventName" = 'ADPULSE_CTA_CLICK') AS clicks,
        COUNT(*) FILTER (WHERE "eventName" = ANY(${conversionEventNames}::text[])) AS conversions,
        MIN("createdAt") AS "firstEventAt"
        FROM (
          SELECT "variantId", COALESCE(NULLIF("utmSource", ''), 'Direct / unknown') AS "source",
            COALESCE(NULLIF("device", ''), 'unknown') AS "device", "eventName", "createdAt"
          FROM "SmartLinkPageEvent"
          WHERE "pageId" = ${pageId} AND "projectId" = ${scope.userId}
            AND "workspaceId" = ${scope.workspaceId} AND "createdAt" <= ${end}
        ) AS recorded
        GROUP BY GROUPING SETS ((), ("variantId"), ("source"), ("device"))
      )
      SELECT * FROM grouped
      WHERE dimension IN ('total', 'variant') OR (dimension = 'device' AND key IN ('mobile', 'desktop'))
      UNION ALL
      (
        SELECT * FROM grouped
        WHERE dimension = 'source' AND views > 0
        ORDER BY views DESC, key
        LIMIT 5
      )
    `;

    const totals = groups.find((group) => group.dimension === 'total');
    const counts = (group?: InsightEventGroup) => ({
      views: Number(group?.views ?? 0),
      clicks: Number(group?.clicks ?? 0),
      conversions: Number(group?.conversions ?? 0),
    });
    const checked: string[] = [];
    const observation = {
      scope: 'all_recorded_history' as const,
      firstEventAt: totals?.firstEventAt?.toISOString() ?? null,
      end: now,
      completeness: 'complete' as const,
      eventCount: Number(totals?.events ?? 0),
      ...counts(totals),
      checked,
    };

    if (observation.eventCount === 0) {
      return [{
        id: 'generated:no-data',
        type: 'NO_EVENT_DATA',
        severity: 'INFO',
        title: 'No Smart Page event data yet',
        description: 'Publish the page and send traffic to start generating conversion insights.',
        observation,
        metadata: null,
        createdAt: now,
      }];
    }

    const describe = (group: InsightEventGroup) => {
      const row = counts(group);
      return {
        ...row,
        outcomeEventsPer100Views: row.views > 0 ? 100 * row.conversions / row.views : null,
      };
    };
    const byVariant = new Map(page.variants.map(({ id, name }) => [id, name]));

    return [{
      id: 'generated:recorded-events',
      type: 'RECORDED_EVENT_ACTIVITY',
      severity: 'INFO',
      title: 'Recorded event activity',
      description: 'Outcome events count leads, signups and purchases. One visit can produce several outcome events. Traffic and page versions can differ across the observation period, so these counts do not support winner or budget recommendations.',
      observation,
      metadata: {
        variants: groups.filter((group) => group.dimension === 'variant' && group.key !== null)
          .map((group) => ({ id: group.key, name: byVariant.get(group.key!), ...describe(group) })),
        sources: groups.filter((group) => group.dimension === 'source')
          .map((group) => ({ source: group.key, ...describe(group) })),
        devices: groups.filter((group) => group.dimension === 'device')
          .map((group) => ({ device: group.key, ...describe(group) })),
      },
      createdAt: now,
    }];
  }

  private async loadVerifiedVisit(workspaceId: string, pageId: string, visitId: string | null, visitProof: string | null) {
    if (!visitId || !isValidSmartLinkVisitProof(visitId, visitProof)) {
      throw new BadRequestError('Invalid Smart Link visit proof');
    }

    const visit = await prisma.smartLinkPageVisit.findFirst({
      where: { id: visitId, workspaceId, pageId },
    });
    if (!visit) {
      throw new NotFoundError('Smart Link visit not found');
    }

    return visit;
  }

  private async assertOwnedPage(scope: AdPulseTenantScope, pageId: string) {
    const page = await prisma.smartLinkPage.findFirst({
      where: { id: pageId, userId: scope.userId, workspaceId: scope.workspaceId },
      select: { id: true, name: true, trafficMode: true, updatedAt: true },
    });
    if (!page) {
      throw new NotFoundError('Smart Link Page not found');
    }

    return page;
  }
}

export const smartLinkPageEventsService = new SmartLinkPageEventsService();

export async function safeRecordSmartLinkPageEvent(input: RecordEventInput) {
  try {
    return await smartLinkPageEventsService.recordPageEvent(input);
  } catch (error) {
    logger.warn('smart_link_page_event_record_failed', {
      pageId: input.pageId,
      variantId: input.variantId || null,
      eventName: input.eventName,
      message: error instanceof Error ? error.message : 'Unknown Smart Link event logging error',
    });
    return null;
  }
}
