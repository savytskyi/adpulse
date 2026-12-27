import { reportingTrackingReference } from '../smartLinks/smartLinkPagesUtils';
import { attributionReferrer, reportingLandingPath } from '../../../lib/attributionPrivacy';
import { createHash } from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { identityResolutionService, normalizeEmail, normalizePhone, normalizeProvider } from '../events/identityResolutionService';

type PrismaClientLike = typeof prisma | Prisma.TransactionClient;

export type ConversationEventType =
  | 'conversation_started'
  | 'first_inbound_message'
  | 'first_outbound_message'
  | 'message_replied'
  | 'tracked_cta_clicked';

export type ConversationSourceType = 'tracked_link' | 'smart_link' | 'utm' | 'manual' | 'unknown';
export type ConversationAttributionConfidence = 'exact' | 'strong_inferred' | 'weak_inferred' | 'unknown';
export type ConversationDirection = 'inbound' | 'outbound' | 'unknown';

export type ConversationEventInput = {
  userId: string;
  workspaceId?: string | null;
  provider: string;
  providerAccountId?: string | null;
  providerUserId?: string | null;
  externalId?: string | null;
  externalConversationId: string;
  externalEventId?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  displayName?: string | null;
  eventType: ConversationEventType;
  occurredAt: Date;
  direction?: ConversationDirection | null;
  sourceToken?: string | null;
  sourceType?: ConversationSourceType | null;
  trackedLinkId?: string | null;
  externalSourceId?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  adPlatform?: string | null;
  adAccountId?: string | null;
  campaignId?: string | null;
  adSetId?: string | null;
  adId?: string | null;
  referrer?: string | null;
  landingUrl?: string | null;
  attributionConfidence?: ConversationAttributionConfidence | null;
  metadata?: Record<string, unknown> | null;
  rawPayload?: unknown;
};

const canonicalConversationEventTypes = new Set<ConversationEventType>([
  'conversation_started',
  'first_inbound_message',
  'first_outbound_message',
  'message_replied',
  'tracked_cta_clicked',
]);
const firstMessageEventTypes = new Set<ConversationEventType>([
  'first_inbound_message',
  'first_outbound_message',
]);
const conversationActivityEventTypes: ConversationEventType[] = [
  'conversation_started',
  'first_inbound_message',
  'first_outbound_message',
  'message_replied',
];

function resolveWorkspaceId(input: { workspaceId?: string | null }) {
  const workspaceId = typeof input.workspaceId === 'string' && input.workspaceId.trim()
    ? input.workspaceId.trim()
    : null;

  if (!workspaceId) {
    throw new BadRequestError('Active workspace selection is required');
  }

  return workspaceId;
}

const redactedValue = '[redacted]';
const redactedScalarKeys = new Set([
  'authorization',
  'cookie',
  'setcookie',
  'password',
  'clientsecret',
  'accesstoken',
  'refreshtoken',
  'webhooktoken',
  'signature',
  'startparameter',
  'inviteurl',
  'invitelinkurl',
  'sourceurl',
  'body',
  'caption',
  'content',
  'html',
  'markdown',
  'message_text',
  'messagetext',
  'messagebody',
  'mrkdwn',
  'plaintext',
  'plain_text',
  'text',
]);
const redactedScalarOnlyKeys = new Set([
  'message',
  'msg',
]);
const redactedAttachmentKeys = new Set([
  'animation',
  'attachment',
  'attachments',
  'audio',
  'block',
  'blocks',
  'button',
  'buttons',
  'contact',
  'contacts',
  'captionentities',
  'document',
  'entities',
  'game',
  'file',
  'files',
  'interactive',
  'interactives',
  'location',
  'locations',
  'linkpreviewoptions',
  'photo',
  'photos',
  'poll',
  'quiz',
  'reaction',
  'reactions',
  'richtext',
  'rich_text',
  'replymarkup',
  'reply_markup',
  'sticker',
  'story',
  'template',
  'templates',
  'venue',
  'video',
  'voice',
]);
const firstSourceMetadataKeys = new Set([
  'source',
  'medium',
  'campaign',
  'content',
  'term',
  'utmSource',
  'utmMedium',
  'utmCampaign',
  'utmContent',
  'utmTerm',
  'referrer',
  'landingUrl',
  'sourceToken',
  'sourceType',
  'trackedLinkId',
  'adPlatform',
  'adAccountId',
  'campaignId',
  'adSetId',
  'adId',
]);
const compactedDedupeKeyMaxLength = 220;
const compactedExternalEventIdMaxLength = 500;

function normalizeOptionalText(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function normalizeDate(value: Date) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new BadRequestError('occurredAt must be a valid date');
  }

  return value;
}

function toJson(value: unknown) {
  return value === null || value === undefined ? Prisma.JsonNull : value as Prisma.InputJsonValue;
}

function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function compactDedupeKey(prefix: string, value: string) {
  const key = `${prefix}:${value}`;
  if (key.length <= compactedDedupeKeyMaxLength) {
    return key;
  }

  return `${prefix}:${createHash('sha256').update(key).digest('hex')}`;
}

function normalizeExternalEventId(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized || null;
}

function hashIdentityValue(value: string | null) {
  return value ? createHash('sha256').update(value).digest('hex') : null;
}

function compactScopedExternalEventId(scopePrefix: string, identifier: string) {
  const value = `${scopePrefix}:${identifier}`;
  if (value.length <= compactedExternalEventIdMaxLength) {
    return value;
  }

  return `${scopePrefix}:hash:${createHash('sha256').update(value).digest('hex')}`;
}

function metadataRecord(value: Prisma.JsonValue | null | undefined) {
  return asRecord(value) || {};
}

function hasMeaningfulMetadataValue(value: unknown) {
  return value !== null && value !== undefined && value !== '' && value !== 'unknown';
}

function mergeConversationMetadata(existingValue: Prisma.JsonValue | null | undefined, nextValue: Record<string, unknown>) {
  const existing = metadataRecord(existingValue);
  const merged = { ...existing };

  Object.entries(nextValue).forEach(([key, value]) => {
    if (value === null || value === undefined || value === '') {
      if (!(key in merged)) {
        merged[key] = value;
      }
      return;
    }

    if (firstSourceMetadataKeys.has(key) && hasMeaningfulMetadataValue(merged[key])) {
      return;
    }

    merged[key] = value;
  });

  return merged;
}

function isGloballyScopedProviderIdentity(provider: string) {
  return provider === 'telegram' || provider === 'discord' || provider === 'slack';
}

function scopeProviderIdentityValue(provider: string, providerAccountId: string | null, value: string | null) {
  if (!value) {
    return null;
  }

  if (!providerAccountId || isGloballyScopedProviderIdentity(provider)) {
    return value;
  }

  return `${providerAccountId}:${value}`.slice(0, 500);
}

export function redactConversationRawPayload(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (depth > 8) {
    return redactedValue;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactConversationRawPayload(item, depth + 1));
  }

  const record = asRecord(value);
  if (!record) {
    return typeof value === 'string' ? reportingTrackingReference(value) : value;
  }

  return Object.fromEntries(Object.entries(record).map(([key, entryValue]) => {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    const scalarMessageValue = typeof entryValue === 'string' || typeof entryValue === 'number';
    if (
      redactedScalarKeys.has(normalizedKey)
      || redactedAttachmentKeys.has(normalizedKey)
      || (scalarMessageValue && redactedScalarOnlyKeys.has(normalizedKey))
    ) {
      return [key, redactedValue];
    }

    return [key, redactConversationRawPayload(entryValue, depth + 1)];
  }));
}

function redactConversationMetadata(value: Record<string, unknown> | null | undefined) {
  return asRecord(redactConversationRawPayload(value || {})) || {};
}

function hasAttributionHints(input: ConversationEventInput) {
  return Boolean(
    normalizeOptionalText(input.sourceToken, 255)
    || normalizeOptionalText(input.trackedLinkId, 255)
    || normalizeOptionalText(input.externalSourceId, 255)
    || normalizeOptionalText(input.source, 150)
    || normalizeOptionalText(input.medium, 150)
    || normalizeOptionalText(input.campaign, 255)
    || normalizeOptionalText(input.content, 255)
    || normalizeOptionalText(input.term, 255)
    || normalizeOptionalText(input.adPlatform, 80)
    || normalizeOptionalText(input.adAccountId, 255)
    || normalizeOptionalText(input.campaignId, 255)
    || normalizeOptionalText(input.adSetId, 255)
    || normalizeOptionalText(input.adId, 255)
    || normalizeOptionalText(input.referrer, 1000)
    || normalizeOptionalText(input.landingUrl, 2000),
  );
}

function inferSourceType(input: ConversationEventInput): ConversationSourceType {
  if (input.sourceType && input.sourceType !== 'unknown') {
    return input.sourceType;
  }

  if (normalizeOptionalText(input.trackedLinkId, 255)) {
    return 'tracked_link';
  }

  const sourceToken = normalizeOptionalText(input.sourceToken, 255);
  if (sourceToken) {
    return 'smart_link';
  }

  if (
    input.source
    || input.medium
    || input.campaign
    || input.content
    || input.term
    || input.externalSourceId
    || input.adPlatform
    || input.adAccountId
    || input.campaignId
    || input.adSetId
    || input.adId
    || input.referrer
    || input.landingUrl
  ) {
    return 'utm';
  }

  return 'unknown';
}

function inferAttributionConfidence(input: ConversationEventInput, sourceType: ConversationSourceType): ConversationAttributionConfidence {
  if (input.attributionConfidence) {
    return input.attributionConfidence;
  }

  if (sourceType === 'tracked_link' || sourceType === 'smart_link') {
    return 'weak_inferred';
  }

  if ((input.providerUserId || input.externalId || input.email || input.phone) && sourceType === 'utm') {
    return 'strong_inferred';
  }

  return sourceType === 'unknown' ? 'unknown' : 'weak_inferred';
}

function buildConversationKey(input: { userId: string; provider: string; providerAccountId: string | null; externalConversationId: string }) {
  return [
    input.userId,
    input.provider,
    input.providerAccountId || 'accountless',
    input.externalConversationId,
  ].join(':');
}

function buildExternalEventIds(input: ConversationEventInput, provider: string, providerAccountId: string | null, externalConversationId: string, occurredAt: Date) {
  const accountScope = providerAccountId || 'accountless';
  const scopePrefix = `${provider}:${accountScope}`;
  const suppliedExternalEventId = normalizeExternalEventId(input.externalEventId);
  if (suppliedExternalEventId) {
    return {
      externalEventId: compactScopedExternalEventId(scopePrefix, suppliedExternalEventId),
      legacyExternalEventId: suppliedExternalEventId,
    };
  }

  return {
    externalEventId: compactScopedExternalEventId(scopePrefix, `${externalConversationId}:${input.eventType}:${occurredAt.toISOString()}`),
    legacyExternalEventId: null,
  };
}

function buildExternalIdentities(provider: string, providerAccountId: string | null, input: ConversationEventInput) {
  const normalizedPhone = normalizePhone(input.phone);

  return [
    input.providerUserId ? { type: `${provider}_user_id`, value: scopeProviderIdentityValue(provider, providerAccountId, input.providerUserId) } : null,
    input.externalId ? { type: `${provider}_external_id`, value: scopeProviderIdentityValue(provider, providerAccountId, input.externalId) } : null,
    normalizedPhone ? { type: 'phone', value: normalizedPhone } : null,
  ].filter((identity): identity is { type: string; value: string } => Boolean(identity));
}

function hasStrongIdentityHint(input: Pick<ConversationEventInput, 'providerUserId' | 'externalId' | 'email' | 'phone'>) {
  return Boolean(
    normalizeOptionalText(input.providerUserId, 255)
    || normalizeOptionalText(input.externalId, 500)
    || normalizeOptionalText(input.email, 320)
    || normalizeOptionalText(input.phone, 80),
  );
}

function identityHasStrongValue(identity: {
  providerUserId: string | null;
  externalId: string | null;
  normalizedEmail: string | null;
  normalizedPhone: string | null;
}) {
  return Boolean(identity.providerUserId || identity.externalId || identity.normalizedEmail || identity.normalizedPhone);
}

function resolveConversationStartedAt(input: {
  existingStartedAt?: Date | null;
  occurredAt: Date;
  eventType: ConversationEventType;
  existingConversationHasActivity: boolean;
}) {
  if (!input.existingStartedAt) {
    return input.occurredAt;
  }

  if (input.eventType !== 'tracked_cta_clicked' && !input.existingConversationHasActivity) {
    return input.occurredAt;
  }

  return input.existingStartedAt < input.occurredAt ? input.existingStartedAt : input.occurredAt;
}

export class ConversationEventService {
  private async hasConversationActivity(client: PrismaClientLike, input: {
    userId: string;
    workspaceId: string;
    provider: string;
    conversationId: string;
  }) {
    const existingActivity = await client.personEvent.findFirst({
      where: {
        projectId: input.userId,
        workspaceId: input.workspaceId,
        provider: input.provider,
        eventType: { in: conversationActivityEventTypes },
        properties: { path: ['conversationId'], equals: input.conversationId },
      },
      select: { id: true },
    });

    return Boolean(existingActivity);
  }

  private async resolveEventType(input: {
    eventType: ConversationEventType;
    userId: string;
    workspaceId: string;
    personId: string;
    provider: string;
    conversationId?: string | null;
    occurredAt: Date;
  }, client: PrismaClientLike = prisma) {
    if (!firstMessageEventTypes.has(input.eventType)) {
      return input.eventType;
    }

    const existingFirstMessage = await client.personEvent.findFirst({
      where: {
        projectId: input.userId,
        workspaceId: input.workspaceId,
        personId: input.personId,
        provider: input.provider,
        eventType: input.eventType,
        ...(input.conversationId ? { properties: { path: ['conversationId'], equals: input.conversationId } } : {}),
      },
      orderBy: [
        { occurredAt: 'asc' },
        { createdAt: 'asc' },
      ],
      select: { id: true, occurredAt: true, adPulseEventId: true },
    });

    if (!existingFirstMessage) {
      return input.eventType;
    }

    if (!existingFirstMessage.occurredAt || existingFirstMessage.occurredAt <= input.occurredAt) {
      return 'message_replied';
    }

    await client.personEvent.update({
      where: { id: existingFirstMessage.id },
      data: { eventType: 'message_replied' },
    });
    if (existingFirstMessage.adPulseEventId) {
      await client.adPulseEvent.update({
        where: { id: existingFirstMessage.adPulseEventId },
        data: { type: 'message_replied' },
      });
    }

    return input.eventType;
  }

  private async syncConversationStartedAt(client: PrismaClientLike, input: {
    userId: string;
    workspaceId: string;
    provider: string;
    conversationId: string;
  }) {
    const earliestActivity = await client.personEvent.findFirst({
      where: {
        projectId: input.userId,
        workspaceId: input.workspaceId,
        provider: input.provider,
        eventType: { in: conversationActivityEventTypes },
        properties: { path: ['conversationId'], equals: input.conversationId },
      },
      orderBy: [
        { occurredAt: 'asc' },
        { createdAt: 'asc' },
      ],
      select: { occurredAt: true },
    });

    if (!earliestActivity) {
      return;
    }

    await client.conversation.update({
      where: { id: input.conversationId },
      data: { startedAt: earliestActivity.occurredAt },
    });
  }

  private async shouldReplaceConversationPerson(client: PrismaClientLike, input: {
    existingPersonId: string | null;
    resolvedPersonId: string;
    identityHints: Pick<ConversationEventInput, 'providerUserId' | 'externalId' | 'email' | 'phone'>;
  }) {
    if (!input.existingPersonId || input.existingPersonId === input.resolvedPersonId) {
      return true;
    }

    if (!hasStrongIdentityHint(input.identityHints)) {
      return false;
    }

    const existingPerson = await client.person.findUnique({
      where: { id: input.existingPersonId },
      select: {
        normalizedEmail: true,
        normalizedPhone: true,
        identities: {
          select: {
            providerUserId: true,
            externalId: true,
            normalizedEmail: true,
            normalizedPhone: true,
          },
        },
      },
    });

    if (!existingPerson) {
      return true;
    }

    return !existingPerson.normalizedEmail
      && !existingPerson.normalizedPhone
      && !existingPerson.identities.some(identityHasStrongValue);
  }

  private async reassignWeakConversationPerson(client: PrismaClientLike, input: {
    userId: string;
    workspaceId: string;
    provider: string;
    conversationId: string;
    previousPersonId: string;
    nextPersonId: string;
    attributionTouchId?: string | null;
  }) {
    await Promise.all([
      client.personEvent.updateMany({
        where: {
          projectId: input.userId,
          workspaceId: input.workspaceId,
          provider: input.provider,
          personId: input.previousPersonId,
          properties: { path: ['conversationId'], equals: input.conversationId },
        },
        data: { personId: input.nextPersonId },
      }),
      client.adPulseEvent.updateMany({
        where: {
          domain: 'conversation',
          workspaceId: input.workspaceId,
          personId: input.previousPersonId,
          metadata: { path: ['conversationId'], equals: input.conversationId },
          OR: [
            { userId: input.userId },
            { tenantId: input.userId },
          ],
        },
        data: { personId: input.nextPersonId },
      }),
      input.attributionTouchId
        ? client.adPulseAttributionTouch.updateMany({
            where: { id: input.attributionTouchId, workspaceId: input.workspaceId, personId: input.previousPersonId },
            data: { personId: input.nextPersonId },
          })
        : Promise.resolve({ count: 0 }),
    ]);
  }

  private async createPersonEventRecord(client: PrismaClientLike, data: Prisma.PersonEventUncheckedCreateInput) {
    try {
      const personEvent = await client.personEvent.create({ data });
      return { personEvent, eventType: data.eventType };
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }

      const personEvent = await client.personEvent.findFirstOrThrow({
        where: {
          projectId: data.projectId,
          workspaceId: data.workspaceId,
          provider: data.provider,
          externalEventId: data.externalEventId,
        },
      });
      return { personEvent, eventType: personEvent.eventType };
    }
  }

  private async createConversationPersonEvent(input: {
    data: Prisma.PersonEventUncheckedCreateInput;
    userId: string;
    workspaceId: string;
    personId: string;
    provider: string;
    conversationId: string;
  }) {
    if (!firstMessageEventTypes.has(input.data.eventType as ConversationEventType)) {
      const result = await this.createPersonEventRecord(prisma, input.data);
      if (conversationActivityEventTypes.includes(result.eventType as ConversationEventType)) {
        await this.syncConversationStartedAt(prisma, input);
      }
      return result;
    }

    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ locked: number }>>`
        WITH lock AS (
          SELECT pg_advisory_xact_lock(hashtext(${input.userId}), hashtext(${input.conversationId}))
        )
        SELECT 1::int AS "locked" FROM lock
      `;
      const eventType = await this.resolveEventType({
        eventType: input.data.eventType as ConversationEventType,
        userId: input.userId,
        workspaceId: input.workspaceId,
        personId: input.personId,
        provider: input.provider,
        conversationId: input.conversationId,
        occurredAt: input.data.occurredAt as Date,
      }, tx);

      const result = await this.createPersonEventRecord(tx, {
        ...input.data,
        eventType,
      });
      if (conversationActivityEventTypes.includes(result.eventType as ConversationEventType)) {
        await this.syncConversationStartedAt(tx, input);
      }

      return result;
    });
  }

  async ingestConversationEvent(input: ConversationEventInput) {
    if (!canonicalConversationEventTypes.has(input.eventType)) {
      throw new BadRequestError('Unsupported conversation event type');
    }

    const userId = normalizeOptionalText(input.userId, 191);
    const workspaceId = resolveWorkspaceId(input);
    const provider = normalizeProvider(input.provider);
    const providerAccountId = normalizeOptionalText(input.providerAccountId, 255);
    const providerUserId = normalizeOptionalText(input.providerUserId, 255);
    const externalId = normalizeOptionalText(input.externalId, 500);
    const externalConversationId = normalizeOptionalText(input.externalConversationId, 255);
    const occurredAt = normalizeDate(input.occurredAt);
    const sourceType = inferSourceType(input);
    const attributionConfidence = inferAttributionConfidence({ ...input, providerUserId }, sourceType);
    const sourceToken = normalizeOptionalText(input.sourceToken, 255);
    const trackedLinkId = normalizeOptionalText(input.trackedLinkId, 255);
    const clickId = trackedLinkId || sourceToken;
    const source = normalizeOptionalText(input.source, 150);
    const medium = normalizeOptionalText(input.medium, 150);
    const campaign = normalizeOptionalText(input.campaign, 255);
    const content = normalizeOptionalText(input.content, 255);
    const term = normalizeOptionalText(input.term, 255);
    const adPlatform = normalizeOptionalText(input.adPlatform, 80);
    const adAccountId = normalizeOptionalText(input.adAccountId, 255);
    const campaignId = normalizeOptionalText(input.campaignId, 255);
    const adSetId = normalizeOptionalText(input.adSetId, 255);
    const adId = normalizeOptionalText(input.adId, 255);
    const referrer = attributionReferrer(input.referrer);
    const landingUrl = reportingLandingPath(input.landingUrl);
    const emailHash = hashIdentityValue(normalizeEmail(input.email));
    const phoneHash = hashIdentityValue(normalizePhone(input.phone));
    const { externalEventId, legacyExternalEventId } = buildExternalEventIds(input, provider, providerAccountId, externalConversationId || 'unknown', occurredAt);
    const redactedRawPayload = redactConversationRawPayload(input.rawPayload || input.metadata || {});
    const redactedMetadata = redactConversationMetadata(input.metadata);
    const identityExternalId = scopeProviderIdentityValue(
      provider,
      providerAccountId,
      externalId || (!providerAccountId || isGloballyScopedProviderIdentity(provider) ? providerUserId : null),
    );

    if (!userId || !externalConversationId) {
      throw new BadRequestError('Conversation events require userId and externalConversationId');
    }

    const conversationKey = buildConversationKey({ userId, provider, providerAccountId, externalConversationId });

    const existingEvent = await prisma.personEvent.findFirst({
      where: {
        projectId: userId,
        workspaceId,
        provider,
        externalEventId: legacyExternalEventId ? { in: [externalEventId, legacyExternalEventId] } : externalEventId,
      },
      select: {
        id: true,
        personId: true,
        eventType: true,
        occurredAt: true,
        adPulseEventId: true,
      },
    });

    if (existingEvent) {
      let adPulseEventId = existingEvent.adPulseEventId || null;
      const existingConversation = await prisma.conversation.findFirst({
        where: { workspaceId, conversationKey },
        select: { id: true, attributionTouchId: true, sourceToken: true, sourceType: true, trackedLinkId: true },
      });
      if (existingEvent.adPulseEventId === null && existingEvent.personId) {
        const repairedAdPulseEvent = await adPulseEventStoreService.recordEvent({
          tenantId: userId,
          workspaceId,
          personId: existingEvent.personId,
          email: input.email || undefined,
          telegramUserId: provider === 'telegram' ? providerUserId || undefined : undefined,
          type: existingEvent.eventType,
          domain: 'conversation',
          sourceApp: 'express',
          sourcePlatform: provider,
          externalSourceId: normalizeOptionalText(input.externalSourceId, 255) || externalConversationId,
          occurredAt: existingEvent.occurredAt,
          dedupeKey: compactDedupeKey('conversation', externalEventId),
          metadata: {
            ...redactedMetadata,
            conversationId: existingConversation?.id || null,
            personEventId: existingEvent.id,
            externalConversationId,
            sourceToken: existingConversation?.sourceToken || sourceToken,
            sourceType: existingConversation?.sourceType || sourceType,
            trackedLinkId: existingConversation?.trackedLinkId || trackedLinkId,
            source,
            medium,
            campaign,
            content,
            term,
            adPlatform,
            adAccountId,
            campaignId,
            adSetId,
            adId,
            referrer,
            landingUrl,
            attributionConfidence,
            repairedFromPersonEvent: true,
          },
          rawPayload: redactedRawPayload as Record<string, unknown>,
          attributionTouchId: existingConversation?.attributionTouchId || null,
        });

        adPulseEventId = repairedAdPulseEvent?.id || null;
        await prisma.personEvent.update({
          where: { id: existingEvent.id },
          data: { adPulseEventId },
        });
      }

      return {
        duplicate: true,
        personId: existingEvent.personId,
        eventId: existingEvent.id,
        adPulseEventId,
        attributionTouchId: existingConversation?.attributionTouchId || null,
      };
    }

    const existingConversation = await prisma.conversation.findFirst({ where: { workspaceId, conversationKey } });
    const incomingIdentityHints = {
      providerUserId,
      externalId,
      email: input.email,
      phone: input.phone,
    };
    const shouldReuseExistingWeakPerson = Boolean(
      existingConversation?.personId
      && !hasStrongIdentityHint(incomingIdentityHints),
    );
    const resolved = shouldReuseExistingWeakPerson
      ? null
      : await identityResolutionService.resolvePerson({
          projectId: userId,
          workspaceId,
          provider,
          providerAccountId,
          providerUserId,
          externalId: identityExternalId,
          username: normalizeOptionalText(input.username, 255),
          email: normalizeOptionalText(input.email, 320),
          phone: normalizeOptionalText(input.phone, 80),
          displayName: normalizeOptionalText(input.displayName, 255) || normalizeOptionalText(input.username, 255),
          identityConfidence: providerUserId || externalId || input.email || input.phone ? 'strong' : 'weak',
          rawPayload: redactedRawPayload as Record<string, unknown>,
          occurredAt,
          metadata: {
            providerAccountId,
            externalConversationId,
          },
        });
    const shouldUseResolvedPerson = resolved
      ? await this.shouldReplaceConversationPerson(prisma, {
          existingPersonId: existingConversation?.personId || null,
          resolvedPersonId: resolved.person.id,
          identityHints: incomingIdentityHints,
        })
      : false;
    const conversationPersonId = shouldUseResolvedPerson && resolved
      ? resolved.person.id
      : existingConversation?.personId || resolved?.person.id;

    if (!conversationPersonId) {
      throw new BadRequestError('Conversation events require a resolvable person');
    }
    let replacedConversationPersonId = existingConversation?.personId && existingConversation.personId !== conversationPersonId
      ? existingConversation.personId
      : null;
    let replacedConversationAttributionTouchId = existingConversation?.attributionTouchId || null;
    const existingConversationHasActivity = existingConversation
      ? await this.hasConversationActivity(prisma, { userId, workspaceId, provider, conversationId: existingConversation.id })
      : false;
    const attributionSourceKey = trackedLinkId || sourceToken || normalizeOptionalText(input.externalSourceId, 255) || externalConversationId;
    const attributionTouch = hasAttributionHints(input)
      ? await adPulseEventStoreService.recordAttributionTouch({
          tenantId: userId,
          workspaceId,
          personId: conversationPersonId,
          email: input.email || undefined,
          telegramUserId: provider === 'telegram' ? providerUserId || undefined : undefined,
          externalIdentities: buildExternalIdentities(provider, providerAccountId, { ...input, providerUserId, externalId }),
          sourceApp: 'express',
          sourceType: sourceType === 'tracked_link'
            ? `${provider}_tracked_link`
            : sourceType === 'smart_link'
              ? 'smart_link_tracking_token'
              : 'conversation_utm',
          sourcePlatform: adPlatform || provider,
          externalSourceId: normalizeOptionalText(input.externalSourceId, 255) || trackedLinkId || sourceToken || externalConversationId,
          occurredAt,
          dedupeKey: compactDedupeKey('conversation-touch', `${conversationKey}:${attributionSourceKey}`),
          source: source || (sourceType === 'tracked_link' ? provider : null),
          medium,
          campaign,
          content,
          term,
          referrer,
          landingUrl,
          adId,
          adSetId,
          externalCampaignId: campaignId,
          rawParams: {
            sourceToken,
            trackedLinkId,
            clickId,
            click_id: clickId,
            adpulse_click_id: clickId,
            adPlatform,
            adAccountId,
            campaignId,
            adSetId,
            adId,
          },
          metadata: {
            eventType: input.eventType,
            provider,
            externalConversationId,
            adPlatform,
            adAccountId,
            campaignId,
            adSetId,
            adId,
          },
        })
      : null;

    const conversationMetadataInput = {
      ...redactedMetadata,
      providerUserId,
      externalEventId,
      source,
      medium,
      campaign,
      content,
      term,
      utmSource: source,
      utmMedium: medium,
      utmCampaign: campaign,
      utmContent: content,
      utmTerm: term,
      referrer,
      landingUrl,
      sourceToken,
      sourceType,
      trackedLinkId,
      adPlatform,
      adAccountId,
      campaignId,
      adSetId,
      adId,
      emailHash: emailHash || normalizeOptionalText(redactedMetadata.emailHash, 128),
      phoneHash: phoneHash || normalizeOptionalText(redactedMetadata.phoneHash, 128),
    };

    const conversationData = {
      userId,
      workspaceId,
      personId: conversationPersonId,
      provider,
      providerAccountId,
      externalConversationId,
      conversationKey,
      startedAt: resolveConversationStartedAt({
        existingStartedAt: existingConversation?.startedAt || null,
        occurredAt,
        eventType: input.eventType,
        existingConversationHasActivity,
      }),
      latestActivityAt: existingConversation && existingConversation.latestActivityAt > occurredAt ? existingConversation.latestActivityAt : occurredAt,
      direction: input.direction || (input.eventType === 'first_outbound_message' ? 'outbound' : input.eventType === 'conversation_started' || input.eventType === 'first_inbound_message' || input.eventType === 'message_replied' ? 'inbound' : 'unknown'),
      sourceToken,
      sourceType,
      trackedLinkId,
      attributionTouchId: attributionTouch?.id || null,
      attributionConfidence,
      metadata: toJson(mergeConversationMetadata(existingConversation?.metadata, conversationMetadataInput)),
      rawPayload: toJson(redactedRawPayload),
    };

    const conversation = existingConversation
      ? await prisma.conversation.update({
          where: { id: existingConversation.id },
          data: {
            personId: conversationPersonId,
            startedAt: conversationData.startedAt,
            latestActivityAt: conversationData.latestActivityAt,
            direction: existingConversation.direction === 'unknown' ? conversationData.direction : existingConversation.direction,
            sourceToken: existingConversation.sourceToken || sourceToken,
            sourceType: existingConversation.sourceType === 'unknown' || !existingConversation.sourceType ? sourceType : existingConversation.sourceType,
            trackedLinkId: existingConversation.trackedLinkId || trackedLinkId,
            attributionTouchId: existingConversation.attributionTouchId || attributionTouch?.id || null,
            attributionConfidence: existingConversation.attributionConfidence === 'unknown' ? attributionConfidence : existingConversation.attributionConfidence,
            metadata: conversationData.metadata,
            rawPayload: conversationData.rawPayload,
          },
        })
      : await prisma.conversation.create({ data: conversationData }).catch(async (error) => {
          if (!isUniqueConstraintError(error)) {
            throw error;
          }

          const concurrentlyCreatedConversation = await prisma.conversation.findFirst({ where: { workspaceId, conversationKey } });
          if (!concurrentlyCreatedConversation) {
            throw error;
          }
          const concurrentlyCreatedHasActivity = await this.hasConversationActivity(prisma, { userId, workspaceId, provider, conversationId: concurrentlyCreatedConversation.id });
          const shouldUseResolvedForConcurrentConversation = await this.shouldReplaceConversationPerson(prisma, {
            existingPersonId: concurrentlyCreatedConversation.personId || null,
            resolvedPersonId: resolved!.person.id,
            identityHints: {
              providerUserId,
              externalId,
              email: input.email,
              phone: input.phone,
            },
          });
          const concurrentConversationPersonId = shouldUseResolvedForConcurrentConversation
            ? resolved!.person.id
            : concurrentlyCreatedConversation.personId || resolved!.person.id;
          if (attributionTouch?.id && concurrentConversationPersonId !== resolved!.person.id) {
            await prisma.adPulseAttributionTouch.updateMany({
              where: {
                id: attributionTouch.id,
                workspaceId,
                OR: [
                  { personId: null },
                  { personId: resolved!.person.id },
                ],
              },
              data: { personId: concurrentConversationPersonId },
            });
          }
          if (concurrentlyCreatedConversation.personId && concurrentlyCreatedConversation.personId !== concurrentConversationPersonId) {
            replacedConversationPersonId = concurrentlyCreatedConversation.personId;
            replacedConversationAttributionTouchId = concurrentlyCreatedConversation.attributionTouchId || null;
          }

          return prisma.conversation.update({
            where: { id: concurrentlyCreatedConversation.id },
            data: {
              personId: concurrentConversationPersonId,
              startedAt: resolveConversationStartedAt({
                existingStartedAt: concurrentlyCreatedConversation.startedAt,
                occurredAt,
                eventType: input.eventType,
                existingConversationHasActivity: concurrentlyCreatedHasActivity,
              }),
              latestActivityAt: concurrentlyCreatedConversation.latestActivityAt > conversationData.latestActivityAt ? concurrentlyCreatedConversation.latestActivityAt : conversationData.latestActivityAt,
              direction: concurrentlyCreatedConversation.direction === 'unknown' ? conversationData.direction : concurrentlyCreatedConversation.direction,
              sourceToken: concurrentlyCreatedConversation.sourceToken || sourceToken,
              sourceType: concurrentlyCreatedConversation.sourceType === 'unknown' || !concurrentlyCreatedConversation.sourceType ? sourceType : concurrentlyCreatedConversation.sourceType,
              trackedLinkId: concurrentlyCreatedConversation.trackedLinkId || trackedLinkId,
              attributionTouchId: concurrentlyCreatedConversation.attributionTouchId || attributionTouch?.id || null,
              attributionConfidence: concurrentlyCreatedConversation.attributionConfidence === 'unknown' ? attributionConfidence : concurrentlyCreatedConversation.attributionConfidence,
              metadata: toJson(mergeConversationMetadata(concurrentlyCreatedConversation.metadata, conversationMetadataInput)),
              rawPayload: conversationData.rawPayload,
            },
          });
        });

    if (replacedConversationPersonId) {
      await this.reassignWeakConversationPerson(prisma, {
        userId,
        workspaceId,
        provider,
        conversationId: conversation.id,
        previousPersonId: replacedConversationPersonId,
        nextPersonId: conversation.personId || conversationPersonId,
        attributionTouchId: replacedConversationAttributionTouchId,
      });
    }

    const eventPersonId = conversation.personId || conversationPersonId;

    const { personEvent, eventType } = await this.createConversationPersonEvent({
      userId,
      workspaceId,
      personId: eventPersonId,
      provider,
      conversationId: conversation.id,
      data: {
        projectId: userId,
        workspaceId,
        personId: eventPersonId,
        eventType: input.eventType,
        provider,
        occurredAt,
        externalEventId,
        utmSource: source,
        utmMedium: medium,
        utmCampaign: campaign,
        utmContent: content,
        utmTerm: term,
        clickId,
        sessionId: null,
        properties: toJson({
          ...redactedMetadata,
          conversationId: conversation.id,
          externalConversationId,
          sourceType,
          source,
          medium,
          campaign,
          content,
          term,
          adPlatform,
          adAccountId,
          campaignId,
          adSetId,
          adId,
          attributionConfidence,
        }),
        rawPayload: toJson(redactedRawPayload),
      },
    });
    let recordedEventType = eventType;
    const currentPersonEventBeforeRecord = await prisma.personEvent.findUnique({
      where: { id: personEvent.id },
      select: { eventType: true },
    });
    if (currentPersonEventBeforeRecord?.eventType) {
      recordedEventType = currentPersonEventBeforeRecord.eventType;
    }

    const adPulseEvent = await adPulseEventStoreService.recordEvent({
      tenantId: userId,
      workspaceId,
      personId: eventPersonId,
      email: input.email || undefined,
      telegramUserId: provider === 'telegram' ? providerUserId || undefined : undefined,
      type: recordedEventType,
      domain: 'conversation',
      sourceApp: 'express',
      sourcePlatform: provider,
      externalSourceId: normalizeOptionalText(input.externalSourceId, 255) || externalConversationId,
      occurredAt,
      dedupeKey: compactDedupeKey('conversation', externalEventId),
      metadata: {
        ...redactedMetadata,
        conversationId: conversation.id,
        personEventId: personEvent.id,
        externalConversationId,
        sourceToken,
        sourceType,
        trackedLinkId,
        source,
        medium,
        campaign,
        content,
        term,
        referrer,
        landingUrl,
        adPlatform,
        adAccountId,
        campaignId,
        adSetId,
        adId,
        attributionConfidence,
      },
      rawPayload: redactedRawPayload as Record<string, unknown>,
      attributionTouchId: attributionTouch?.id || conversation.attributionTouchId || null,
    });

    await prisma.personEvent.update({
      where: { id: personEvent.id },
      data: { adPulseEventId: adPulseEvent?.id || null },
    });
    const currentPersonEventAfterLink = adPulseEvent?.id
      ? await prisma.personEvent.findUnique({
          where: { id: personEvent.id },
          select: { eventType: true },
        })
      : null;
    if (adPulseEvent?.id && currentPersonEventAfterLink?.eventType && currentPersonEventAfterLink.eventType !== recordedEventType) {
      recordedEventType = currentPersonEventAfterLink.eventType;
      await prisma.adPulseEvent.update({
        where: { id: adPulseEvent.id },
        data: { type: recordedEventType },
      });
    }

    return {
      duplicate: false,
      conversationId: conversation.id,
      personId: eventPersonId,
      eventId: personEvent.id,
      adPulseEventId: adPulseEvent?.id || null,
      attributionTouchId: adPulseEvent?.attributionTouchId || attributionTouch?.id || conversation.attributionTouchId || null,
      eventType: recordedEventType,
    };
  }
}

export const conversationEventService = new ConversationEventService();
