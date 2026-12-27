import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { retryDatabaseConflicts } from '../../../lib/databaseConflict';
import { BadRequestError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { identityResolutionService, normalizeEmail, normalizePhone, normalizeProvider } from '../events/identityResolutionService';

export type PublicAudienceEventInput = {
  projectId: string;
  workspaceId: string;
  event: 'signup' | 'lead' | 'purchase' | 'refund' | 'join' | 'leave' | 'click' | 'custom';
  customEventType?: string | null;
  externalId?: string | null;
  externalEventId?: string | null;
  provider?: string | null;
  providerAccountId?: string | null;
  providerUserId?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  sourceId?: string | null;
  sourceName?: string | null;
  sourceType?: string | null;
  joinedAt?: string | null;
  leftAt?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  clickId?: string | null;
  sessionId?: string | null;
  amount?: number | null;
  currency?: string | null;
  properties?: Record<string, unknown> | null;
  occurredAt?: string | null;
  rawPayload: Record<string, unknown>;
};

const EVENT_TYPE_BY_PUBLIC_EVENT: Record<PublicAudienceEventInput['event'], string> = {
  signup: 'signed_up',
  lead: 'submitted_lead',
  purchase: 'purchased',
  refund: 'refunded',
  join: 'joined_community',
  leave: 'left_community',
  click: 'clicked_cta',
  custom: 'custom',
};

const COMMUNITY_EVENT_TYPES = new Set(['joined_community', 'left_community']);
const AUDIENCE_PERSON_IDENTITY_TYPE = 'audience_person_id';

function normalizeOptionalText(value: string | null | undefined, maxLength = 500) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function toJson(value: Record<string, unknown> | null | undefined) {
  return value && Object.keys(value).length > 0 ? value as Prisma.InputJsonValue : Prisma.JsonNull;
}

function parseDate(value: string | null | undefined, fallback = new Date()) {
  if (!value) {
    return fallback;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestError('occurredAt must be a valid ISO date');
  }

  return parsed;
}

function normalizeCurrency(value: string | null | undefined) {
  return normalizeOptionalText(value, 10)?.toUpperCase() || null;
}

function readStringProperty(properties: Record<string, unknown> | null | undefined, key: string, maxLength = 255) {
  const value = properties?.[key];
  return typeof value === 'string' ? normalizeOptionalText(value, maxLength) : null;
}

function buildMembershipAttributionFields(input: Pick<PublicAudienceEventInput,
  'utmSource' | 'utmMedium' | 'utmCampaign' | 'utmContent' | 'utmTerm' | 'clickId' | 'sessionId' | 'properties'
>) {
  const utmSource = normalizeOptionalText(input.utmSource, 150);

  return {
    acquisitionSource: utmSource,
    campaignId: readStringProperty(input.properties, 'campaignId')
      || readStringProperty(input.properties, 'externalCampaignId')
      || normalizeOptionalText(input.utmCampaign, 255),
    utmSource,
    utmMedium: normalizeOptionalText(input.utmMedium, 150),
    utmCampaign: normalizeOptionalText(input.utmCampaign, 255),
    utmContent: normalizeOptionalText(input.utmContent, 255),
    utmTerm: normalizeOptionalText(input.utmTerm, 255),
    clickId: normalizeOptionalText(input.clickId, 255),
    sessionId: normalizeOptionalText(input.sessionId, 255),
  };
}

function nonNullFields<T extends Record<string, string | null>>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null)) as Partial<T>;
}

function buildExternalIdentities(input: PublicAudienceEventInput, provider: string) {
  return [
    input.phone ? { type: 'phone', value: input.phone } : null,
    input.externalId ? { type: 'custom_external_id', value: input.externalId } : null,
    input.providerUserId ? { type: `${provider}_user_id`, value: input.providerUserId } : null,
  ].filter((identity): identity is { type: string; value: string } => Boolean(identity));
}

function buildPurchaseExternalIdentities(input: PublicAudienceEventInput, provider: string, personId: string) {
  return [
    ...buildExternalIdentities(input, provider),
    { type: AUDIENCE_PERSON_IDENTITY_TYPE, value: personId },
  ];
}

function buildAttributionTouch(input: PublicAudienceEventInput, provider: string, options: {
  sourceType: string;
  externalSourceId?: string | null;
  personEventId?: string | null;
}) {
  const source = normalizeOptionalText(input.utmSource, 150);
  const medium = normalizeOptionalText(input.utmMedium, 150);
  const campaign = normalizeOptionalText(input.utmCampaign, 255);
  const content = normalizeOptionalText(input.utmContent, 255);
  const term = normalizeOptionalText(input.utmTerm, 255);
  const clickId = normalizeOptionalText(input.clickId, 255);
  const sessionId = normalizeOptionalText(input.sessionId, 255);
  const hasAttributionHints = Boolean(source || medium || campaign || content || term || clickId || sessionId);
  if (!hasAttributionHints) {
    return undefined;
  }

  return {
    sourceType: options.sourceType,
    sourcePlatform: provider,
    externalSourceId: options.externalSourceId,
    source,
    medium,
    campaign,
    content,
    term,
    rawParams: {
      clickId,
      sessionId,
    },
    metadata: options.personEventId ? { personEventId: options.personEventId } : {},
  };
}

function mapPublicEventType(input: PublicAudienceEventInput) {
  if (input.event === 'custom') {
    return normalizeOptionalText(input.customEventType, 100) || 'custom';
  }

  return EVENT_TYPE_BY_PUBLIC_EVENT[input.event];
}

export class AudienceIngestionService {
  private async resolveAudienceSource(tx: Prisma.TransactionClient, input: PublicAudienceEventInput) {
    const provider = normalizeProvider(input.provider || 'unknown');
    const externalSourceId = normalizeOptionalText(input.sourceId, 255) || 'unknown_source';
    const sourceType = normalizeOptionalText(input.sourceType, 80) || 'unknown';
    const name = normalizeOptionalText(input.sourceName, 255) || 'Unknown source';
    const dataQualityFlags = [
      input.provider ? null : 'missing_provider',
      input.sourceId ? null : 'missing_source',
      input.sourceType ? null : 'missing_source_type',
    ].filter((flag): flag is string => Boolean(flag));

    return tx.audienceSource.upsert({
      where: {
        workspaceId_provider_externalSourceId: {
          workspaceId: input.workspaceId,
          provider,
          externalSourceId,
        },
      },
      update: {
        sourceType,
        name,
        status: dataQualityFlags.length > 0 ? 'unknown' : 'active',
        metadata: toJson({ ingestion: 'public_webhook', dataQualityFlags }),
      },
      create: {
        projectId: input.projectId,
        workspaceId: input.workspaceId,
        provider,
        sourceType,
        name,
        externalSourceId,
        status: dataQualityFlags.length > 0 ? 'unknown' : 'active',
        metadata: toJson({ ingestion: 'public_webhook', dataQualityFlags }),
      },
    });
  }

  private async upsertMembership(tx: Prisma.TransactionClient, input: {
    projectId: string;
    workspaceId: string;
    personId: string;
    audienceSourceId: string;
    provider: string;
    providerUserId?: string | null;
    eventType: string;
    occurredAt: Date;
    rawPayload: Record<string, unknown>;
    properties?: Record<string, unknown> | null;
    joinedAt?: string | null;
    leftAt?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
    utmContent?: string | null;
    utmTerm?: string | null;
    clickId?: string | null;
    sessionId?: string | null;
  }) {
    if (input.eventType !== 'joined_community' && input.eventType !== 'left_community') {
      return null;
    }

    const joinedAt = input.eventType === 'joined_community'
      ? parseDate(input.joinedAt, input.occurredAt)
      : undefined;
    const leftAt = input.eventType === 'left_community'
      ? parseDate(input.leftAt, input.occurredAt)
      : undefined;
    const attributionFields = input.eventType === 'joined_community'
      ? buildMembershipAttributionFields(input)
      : null;

    return tx.audienceMembership.upsert({
      where: {
        workspaceId_personId_audienceSourceId: {
          workspaceId: input.workspaceId,
          personId: input.personId,
          audienceSourceId: input.audienceSourceId,
        },
      },
      create: {
        projectId: input.projectId,
        workspaceId: input.workspaceId,
        personId: input.personId,
        audienceSourceId: input.audienceSourceId,
        provider: input.provider,
        providerUserId: normalizeOptionalText(input.providerUserId, 255),
        joinedAt: joinedAt || null,
        leftAt: leftAt || null,
        ...(attributionFields || {}),
        status: input.eventType === 'joined_community' ? 'active' : 'left',
        rawPayload: toJson(input.rawPayload),
      },
      update: {
        providerUserId: normalizeOptionalText(input.providerUserId, 255),
        ...(joinedAt ? { joinedAt } : {}),
        ...(leftAt ? { leftAt } : {}),
        ...(attributionFields ? nonNullFields(attributionFields) : {}),
        status: input.eventType === 'joined_community' ? 'active' : 'left',
        rawPayload: toJson(input.rawPayload),
      },
    });
  }

  /**
   * Stores everything of one event or nothing. If the same event arrives twice at once, the database rejects one of
   * them, and its second attempt finds the stored event.
   */
  async ingestPublicEvent(input: PublicAudienceEventInput) {
    return retryDatabaseConflicts(() => prisma.$transaction((tx) => this.ingestInTransaction(tx, input), { timeout: 15_000 }));
  }

  private async ingestInTransaction(tx: Prisma.TransactionClient, input: PublicAudienceEventInput) {
    const provider = normalizeProvider(input.provider || 'unknown');
    const occurredAt = parseDate(input.occurredAt || null);
    const eventType = mapPublicEventType(input);
    const externalEventId = normalizeOptionalText(input.externalEventId, 255);

    if (eventType === 'purchased' && (typeof input.amount !== 'number' || input.amount <= 0 || !normalizeCurrency(input.currency))) {
      throw new BadRequestError('purchase events require amount and currency');
    }

    if (externalEventId) {
      const existingEvent = await tx.personEvent.findFirst({
        where: {
          projectId: input.projectId,
          workspaceId: input.workspaceId,
          provider,
          externalEventId,
        },
        select: {
          id: true,
          personId: true,
        },
      });

      if (existingEvent) {
        return {
          duplicate: true,
          personId: existingEvent.personId,
          eventId: existingEvent.id,
        };
      }
    }

    const source = await this.resolveAudienceSource(tx, input);
    const externalSourceId = source.externalSourceId || source.id;
    const analyticsSessionId = normalizeOptionalText(input.sessionId, 255) || undefined;
    const resolved = await identityResolutionService.resolvePerson({
      projectId: input.projectId,
      workspaceId: input.workspaceId,
      provider,
      providerAccountId: input.providerAccountId || source.externalSourceId,
      providerUserId: input.providerUserId,
      externalId: input.externalId,
      username: input.username,
      email: input.email,
      phone: input.phone,
      displayName: input.name,
      firstName: input.firstName,
      lastName: input.lastName,
      avatarUrl: input.avatarUrl,
      identityConfidence: input.email || input.phone || input.providerUserId || input.externalId ? 'strong' : 'weak',
      rawPayload: input.rawPayload,
      occurredAt,
      metadata: {
        sourceId: source.id,
        sourceName: source.name,
        normalizedEmail: normalizeEmail(input.email),
        normalizedPhone: normalizePhone(input.phone),
      },
    }, tx);

    const membership = await this.upsertMembership(tx, {
      projectId: input.projectId,
      workspaceId: input.workspaceId,
      personId: resolved.person.id,
      audienceSourceId: source.id,
      provider,
      providerUserId: input.providerUserId,
      eventType,
      occurredAt,
      rawPayload: input.rawPayload,
      properties: input.properties,
      joinedAt: input.joinedAt,
      leftAt: input.leftAt,
      utmSource: input.utmSource,
      utmMedium: input.utmMedium,
      utmCampaign: input.utmCampaign,
      utmContent: input.utmContent,
      utmTerm: input.utmTerm,
      clickId: input.clickId,
      sessionId: input.sessionId,
    });

    let purchase;
    const idempotentPurchaseExternalId = eventType === 'purchased'
      ? externalEventId || normalizeOptionalText(input.externalId, 255)
      : null;

    if (eventType === 'purchased' && idempotentPurchaseExternalId) {
      const purchaseAmount = input.amount as number;
      const purchaseCurrency = normalizeCurrency(input.currency)!;
      purchase = await adPulseEventStoreService.recordPurchase({
        tenantId: input.projectId,
        workspaceId: input.workspaceId,
        personId: resolved.person.id,
        email: input.email || undefined,
        analyticsSessionId,
        externalIdentities: buildPurchaseExternalIdentities(input, provider, resolved.person.id),
        provider: provider.toUpperCase(),
        purchaseKind: 'one_time',
        externalId: idempotentPurchaseExternalId,
        amount: purchaseAmount,
        currency: purchaseCurrency,
        occurredAt,
        sourceApp: 'audience_crm',
        sourcePlatform: provider,
        metadata: {
          sourceId: source.id,
          utmSource: input.utmSource || null,
          utmMedium: input.utmMedium || null,
          utmCampaign: input.utmCampaign || null,
          utmContent: input.utmContent || null,
          utmTerm: input.utmTerm || null,
          clickId: input.clickId || null,
          sessionId: input.sessionId || null,
        },
        rawPayload: input.rawPayload,
        attributionTouch: buildAttributionTouch(input, provider, {
          sourceType: 'checkout_context',
          externalSourceId,
        }),
      }, tx);
    }

    const personEvent = await tx.personEvent.create({
      data: {
        projectId: input.projectId,
        workspaceId: input.workspaceId,
        personId: resolved.person.id,
        eventType,
        provider,
        audienceSourceId: source.id,
        occurredAt,
        externalEventId,
        utmSource: normalizeOptionalText(input.utmSource, 150),
        utmMedium: normalizeOptionalText(input.utmMedium, 150),
        utmCampaign: normalizeOptionalText(input.utmCampaign, 255),
        utmContent: normalizeOptionalText(input.utmContent, 255),
        utmTerm: normalizeOptionalText(input.utmTerm, 255),
        clickId: normalizeOptionalText(input.clickId, 255),
        sessionId: normalizeOptionalText(input.sessionId, 255),
        amount: typeof input.amount === 'number' ? input.amount : null,
        currency: normalizeCurrency(input.currency),
        properties: toJson(input.properties),
        rawPayload: toJson(input.rawPayload),
      },
    });

    if (eventType === 'purchased') {
      const purchaseAmount = input.amount as number;
      const purchaseCurrency = normalizeCurrency(input.currency)!;
      purchase = purchase || await adPulseEventStoreService.recordPurchase({
        tenantId: input.projectId,
        workspaceId: input.workspaceId,
        personId: resolved.person.id,
        email: input.email || undefined,
        analyticsSessionId,
        externalIdentities: buildPurchaseExternalIdentities(input, provider, resolved.person.id),
        provider: provider.toUpperCase(),
        purchaseKind: 'one_time',
        externalId: idempotentPurchaseExternalId || personEvent.id,
        amount: purchaseAmount,
        currency: purchaseCurrency,
        occurredAt,
        sourceApp: 'audience_crm',
        sourcePlatform: provider,
        metadata: {
          personEventId: personEvent.id,
          sourceId: source.id,
          utmSource: input.utmSource || null,
          utmMedium: input.utmMedium || null,
          utmCampaign: input.utmCampaign || null,
          utmContent: input.utmContent || null,
          utmTerm: input.utmTerm || null,
          clickId: input.clickId || null,
          sessionId: input.sessionId || null,
        },
        rawPayload: input.rawPayload,
        attributionTouch: buildAttributionTouch(input, provider, {
          sourceType: 'checkout_context',
          externalSourceId,
          personEventId: personEvent.id,
        }),
      }, tx);

      if (purchase) {
        await tx.personEvent.update({
          where: { id: personEvent.id },
          data: { adPulsePurchaseId: purchase.id },
        });
        await adPulseEventStoreService.linkPurchaseToPerson(input.workspaceId, purchase.id, resolved.person.id, tx);
      }
    }

    if (COMMUNITY_EVENT_TYPES.has(eventType)) {
      const adPulseEvent = await adPulseEventStoreService.recordCommunityEvent({
        tenantId: input.projectId,
        workspaceId: input.workspaceId,
        personId: resolved.person.id,
        email: input.email || undefined,
        analyticsSessionId,
        telegramUserId: provider === 'telegram' ? input.providerUserId || undefined : undefined,
        externalIdentities: buildExternalIdentities(input, provider),
        occurredAt,
        eventType,
        sourceApp: 'audience_crm',
        sourcePlatform: provider,
        externalSourceId,
        dedupeKey: `audience:${provider}:${externalEventId || personEvent.id}`,
        metadata: {
          personId: resolved.person.id,
          personEventId: personEvent.id,
          membershipId: membership?.id || null,
          sourceId: source.id,
          sourceName: source.name,
          utmSource: input.utmSource || null,
          utmMedium: input.utmMedium || null,
          utmCampaign: input.utmCampaign || null,
          clickId: input.clickId || null,
          sessionId: input.sessionId || null,
        },
        rawPayload: input.rawPayload,
        attributionTouch: buildAttributionTouch(input, provider, {
          sourceType: 'audience_community_event',
          externalSourceId,
          personEventId: personEvent.id,
        }),
      }, tx);

      if (adPulseEvent) {
        await tx.personEvent.update({
          where: { id: personEvent.id },
          data: { adPulseEventId: adPulseEvent.id },
        });

        if (membership) {
          await tx.audienceMembership.update({
            where: { id: membership.id },
            data: { adPulseEventId: adPulseEvent.id },
          });
        }
      }
    }

    if (eventType === 'purchased' || eventType === 'refunded') {
      await identityResolutionService.recalculatePersonRevenue(input.projectId, input.workspaceId, resolved.person.id, tx);
    }

    return {
      duplicate: false,
      personId: resolved.person.id,
      eventId: personEvent.id,
    };
  }
}

export const audienceIngestionService = new AudienceIngestionService();
