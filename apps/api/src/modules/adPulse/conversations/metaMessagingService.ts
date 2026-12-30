import { reportingTrackingReference } from '../smartLinks/smartLinkPagesUtils';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, ForbiddenError } from '../../../middleware/errorHandler';
import { assertActiveWorkspaceSubscription, hasActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { smartLinkPagesService } from '../smartLinks/smartLinkPagesService';
import { conversationEventService, redactConversationRawPayload, type ConversationEventType } from './conversationEventService';
import { fetchMetaProfile, type MetaMessagingProvider } from './metaProfile';
import { hashWebhookToken, secureStringEquals } from './metaWebhookSecurity';
import { messagingSubscriptionService } from './messagingSubscriptionService';

const META_MESSAGING_PROVIDERS = new Set(['instagram_messaging', 'facebook_messenger']);

type MessagingConnectionRecord = {
  id: string;
  userId: string;
  workspaceId: string;
  provider: string;
  providerAccountId: string | null;
  encryptedAccessToken?: string | null;
};
type ConnectionLookupResult = {
  connection: MessagingConnectionRecord | null;
  matchCount: number;
  reason: 'ambiguous_connection' | 'connection_not_found' | 'invalid_lookup' | null;
};
export type MetaMessagingManualConnectInput = {
  provider: MetaMessagingProvider;
  providerAccountId: string;
  displayName?: string | null;
  accessToken?: string | null;
  webhookVerifyToken?: string | null;
  permissions?: string[] | null;
  metadata?: Record<string, unknown> | null;
};

function normalizeOptionalText(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readNestedString(record: Record<string, unknown> | null, ...path: string[]) {
  let current: unknown = record;
  for (const segment of path) {
    current = asRecord(current)?.[segment];
  }

  return normalizeOptionalText(current, 1000);
}

function parseTimestamp(value: unknown) {
  const text = normalizeOptionalText(value, 40);
  if (!text) {
    return new Date();
  }

  const numeric = Number(text);
  const parsed = Number.isFinite(numeric)
    ? new Date(String(Math.trunc(numeric)).length <= 10 ? numeric * 1000 : numeric)
    : new Date(text);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function providerFromObject(value: unknown): MetaMessagingProvider | null {
  const object = normalizeOptionalText(value, 80)?.toLowerCase();
  if (object === 'instagram') {
    return 'instagram_messaging';
  }
  if (object === 'page') {
    return 'facebook_messenger';
  }

  return null;
}

function normalizeManualProvider(value: unknown): MetaMessagingProvider | null {
  const provider = normalizeOptionalText(value, 80) as MetaMessagingProvider | null;
  return provider && META_MESSAGING_PROVIDERS.has(provider) ? provider : null;
}

function defaultPermissions(provider: MetaMessagingProvider) {
  return provider === 'instagram_messaging'
    ? ['instagram_manage_messages', 'pages_manage_metadata', 'pages_read_engagement']
    : ['pages_messaging', 'pages_manage_metadata', 'pages_read_engagement'];
}

function readQueryToken(value: string | null) {
  if (!value) {
    return null;
  }

  const candidates = [value];
  if (!/^[a-z][a-z\d+.-]*:/i.test(value)) {
    candidates.push(`https://adpulse.local/?${value.replace(/^\?/, '')}`);
  }

  for (const candidate of candidates) {
    try {
      const params = new URL(candidate).searchParams;
      return normalizeOptionalText(
        params.get('adpulse_click_id')
        || params.get('sourceToken')
        || params.get('source_token')
        || params.get('tracking_token')
        || params.get('token')
        || params.get('ref'),
        120,
      );
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

function readQueryParam(value: string | null, key: string) {
  if (!value) {
    return null;
  }

  const candidates = [value];
  if (!/^[a-z][a-z\d+.-]*:/i.test(value)) {
    candidates.push(`https://adpulse.local/?${value.replace(/^\?/, '')}`);
  }

  for (const candidate of candidates) {
    try {
      return normalizeOptionalText(new URL(candidate).searchParams.get(key), 255);
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

function normalizeReferralSource(value: unknown) {
  const normalized = normalizeOptionalText(value, 150)?.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!normalized) {
    return null;
  }

  if (normalized === 'ads') {
    return 'meta_ads';
  }

  return normalized;
}

function normalizeReferralMedium(value: unknown) {
  return normalizeOptionalText(value, 150)?.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || null;
}

function extractReferralAttribution(...records: Array<Record<string, unknown> | null>) {
  const attribution = {
    token: null as string | null,
    source: null as string | null,
    medium: null as string | null,
    campaign: null as string | null,
    content: null as string | null,
    term: null as string | null,
    adId: null as string | null,
    landingUrl: null as string | null,
    externalSourceId: null as string | null,
    rawSource: null as string | null,
    rawType: null as string | null,
  };

  for (const record of records) {
    if (!record) {
      continue;
    }

    const sourceUrl = readNestedString(record, 'source_url');
    const adsContext = asRecord(record.ads_context_data);
    attribution.token ||= normalizeOptionalText(record.ref, 120) || readQueryToken(sourceUrl);
    attribution.source ||= readQueryParam(sourceUrl, 'utm_source') || normalizeReferralSource(record.source);
    attribution.medium ||= readQueryParam(sourceUrl, 'utm_medium') || normalizeReferralMedium(record.type);
    attribution.campaign ||= readQueryParam(sourceUrl, 'utm_campaign');
    attribution.content ||= readQueryParam(sourceUrl, 'utm_content')
      || normalizeOptionalText(adsContext?.ad_title, 255)
      || normalizeOptionalText(adsContext?.post_id, 255);
    attribution.term ||= readQueryParam(sourceUrl, 'utm_term');
    attribution.adId ||= normalizeOptionalText(record.ad_id, 255) || normalizeOptionalText(adsContext?.ad_id, 255);
    attribution.landingUrl ||= sourceUrl;
    attribution.externalSourceId ||= attribution.adId || attribution.token || sourceUrl;
    attribution.rawSource ||= normalizeOptionalText(record.source, 150);
    attribution.rawType ||= normalizeOptionalText(record.type, 150);
  }

  return attribution;
}

function readInlineProfile(record: Record<string, unknown> | null) {
  const firstName = readNestedString(record, 'first_name');
  const lastName = readNestedString(record, 'last_name');
  const displayName = readNestedString(record, 'name') || [firstName, lastName].filter(Boolean).join(' ') || null;
  const username = readNestedString(record, 'username');
  const email = readNestedString(record, 'email');
  const phone = readNestedString(record, 'phone') || readNestedString(record, 'phone_number');

  return {
    displayName: normalizeOptionalText(displayName, 255),
    username: normalizeOptionalText(username, 255),
    email: normalizeOptionalText(email, 320),
    phone: normalizeOptionalText(phone, 80),
  };
}

function inferMessagingDestinationProviderFromUrl(value: string | null) {
  if (!value) {
    return null;
  }

  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/^www\./, '');
    if (hostname === 'm.me' || hostname.endsWith('.m.me') || hostname === 'messenger.com' || hostname.endsWith('.messenger.com')) {
      return 'facebook_messenger' as const;
    }
    if (hostname === 'instagram.com' || hostname.endsWith('.instagram.com')) {
      return 'instagram_messaging' as const;
    }
  } catch {
    return null;
  }

  return null;
}

function tokenMatchesMessagingProvider(token: Awaited<ReturnType<typeof smartLinkPagesService.findTrackingToken>>, provider: MetaMessagingProvider) {
  if (!token) {
    return false;
  }

  const tokenMetadata = asRecord(token.metadata);
  const metadataProvider = normalizeManualProvider(tokenMetadata?.destinationProvider);
  if (metadataProvider) {
    return metadataProvider === provider;
  }

  return inferMessagingDestinationProviderFromUrl(normalizeOptionalText(token.cta.destinationUrl, 2000)) === provider;
}

function extractMessagingEvents(payload: unknown) {
  const root = asRecord(payload);
  const provider = providerFromObject(root?.object);
  const entries = Array.isArray(root?.entry) ? root.entry : [];

  if (!provider) {
    return [] as Array<{ provider: MetaMessagingProvider; accountId: string | null; event: Record<string, unknown> }>;
  }

  return entries.flatMap((entry) => {
    const entryRecord = asRecord(entry);
    const accountId = normalizeOptionalText(entryRecord?.id, 255);
    const messaging = Array.isArray(entryRecord?.messaging) ? entryRecord.messaging : [];

    return messaging
      .map((event) => asRecord(event))
      .filter((event): event is Record<string, unknown> => Boolean(event))
      .map((event) => ({ provider, accountId, event }));
  });
}

function summarizePayload(payload: unknown) {
  const root = asRecord(payload);
  const entries = Array.isArray(root?.entry) ? root.entry : [];
  const eventCount = entries.reduce((count, entry) => {
    const messaging = asRecord(entry)?.messaging;
    return count + (Array.isArray(messaging) ? messaging.length : 0);
  }, 0);

  return {
    object: normalizeOptionalText(root?.object, 80),
    entryCount: entries.length,
    eventCount,
  };
}

function summarizeWebhookEvent(event: Record<string, unknown>) {
  const message = asRecord(event.message);
  const postback = asRecord(event.postback);

  return {
    senderId: readNestedString(event, 'sender', 'id'),
    recipientId: readNestedString(event, 'recipient', 'id'),
    eventKind: message ? 'message' : postback ? 'postback' : 'unsupported',
    providerEventId: normalizeOptionalText(message?.mid, 255) || normalizeOptionalText(postback?.mid, 255),
    isEcho: message?.is_echo === true,
    hasReferral: Boolean(asRecord(event.referral) || asRecord(message?.referral) || asRecord(postback?.referral)),
  };
}

function providerEventPrefix(provider: MetaMessagingProvider) {
  return provider === 'instagram_messaging' ? 'instagram' : 'facebook_messenger';
}

function isKnownBusinessParticipant(id: string | null, businessIds: Array<string | null | undefined>) {
  return Boolean(id && businessIds.some((businessId) => businessId && businessId === id));
}

async function enrichSourceToken(userId: string, workspaceId: string | null, provider: MetaMessagingProvider, tokenValue: string | null) {
  if (!tokenValue) {
    return { token: null, smartLinkToken: null };
  }

  const smartLinkToken = await smartLinkPagesService.findTrackingToken(tokenValue);
  if (!smartLinkToken || smartLinkToken.userId !== userId || !workspaceId || smartLinkToken.page.workspaceId !== workspaceId || !tokenMatchesMessagingProvider(smartLinkToken, provider)) {
    return { token: reportingTrackingReference(tokenValue), smartLinkToken: null };
  }

  return { token: reportingTrackingReference(smartLinkToken.token), smartLinkToken };
}

export class MetaMessagingService {
  async verifyWebhookChallenge(input: { mode?: string | null; token?: string | null; challenge?: string | null }) {
    if (input.mode !== 'subscribe' || !input.token || !input.challenge) {
      logger.warn('meta_messaging_webhook_verification_failed', { reason: 'invalid_challenge_request' });
      throw new ForbiddenError('Meta messaging webhook verification failed');
    }

    const envToken = process.env.AD_PULSE_META_MESSAGING_WEBHOOK_VERIFY_TOKEN?.trim();
    if (envToken && secureStringEquals(input.token, envToken)) {
      logger.info('meta_messaging_webhook_verification_succeeded', { source: 'environment' });
      return input.challenge;
    }

    const connection = await prisma.messagingConnection.findFirst({
      where: {
        provider: { in: Array.from(META_MESSAGING_PROVIDERS) },
        webhookVerifyTokenHash: hashWebhookToken(input.token),
        status: { not: 'disconnected' },
      },
      select: { id: true },
    });

    if (!connection) {
      logger.warn('meta_messaging_webhook_verification_failed', { reason: 'verify_token_not_matched' });
      throw new ForbiddenError('Meta messaging webhook verification failed');
    }

    logger.info('meta_messaging_webhook_verification_succeeded', { source: 'stored_connection' });
    return input.challenge;
  }

  async manualConnect(scope: AdPulseTenantScope, input: MetaMessagingManualConnectInput) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const provider = normalizeManualProvider(input.provider);
    if (!provider) {
      throw new BadRequestError('Meta messaging provider must be instagram_messaging or facebook_messenger');
    }

    const providerAccountId = normalizeOptionalText(input.providerAccountId, 255);
    if (!providerAccountId) {
      throw new BadRequestError('Meta messaging provider account id is required');
    }

    return messagingSubscriptionService.connectMetaMessagingAccount({
      userId,
      workspaceId,
      provider,
      providerAccountId,
      displayName: input.displayName,
      accessToken: input.accessToken,
      webhookVerifyToken: input.webhookVerifyToken,
      permissions: input.permissions?.length ? input.permissions : defaultPermissions(provider),
      metadata: input.metadata,
    });
  }

  private async findConnection(provider: MetaMessagingProvider, accountId: string | null): Promise<ConnectionLookupResult> {
    if (!accountId || !META_MESSAGING_PROVIDERS.has(provider)) {
      return { connection: null, matchCount: 0, reason: 'invalid_lookup' };
    }

    const matches = await prisma.messagingConnection.findMany({
      where: {
        provider,
        providerAccountId: accountId,
        status: { not: 'disconnected' },
      },
      take: 2,
    });

    if (matches.length === 1) {
      return { connection: matches[0] as MessagingConnectionRecord, matchCount: 1, reason: null };
    }

    if (matches.length === 0 && provider === 'facebook_messenger') {
      const instagramMatches = await prisma.messagingConnection.findMany({
        where: {
          provider: 'instagram_messaging',
          status: { not: 'disconnected' },
          OR: [
            { metadata: { path: ['webhookSubscriptionTargetId'], equals: accountId } },
            { metadata: { path: ['linkedPageId'], equals: accountId } },
          ],
        },
        take: 2,
      });

      if (instagramMatches.length === 1) {
        return { connection: instagramMatches[0] as MessagingConnectionRecord, matchCount: 1, reason: null };
      }

      if (instagramMatches.length > 1) {
        return { connection: null, matchCount: instagramMatches.length, reason: 'ambiguous_connection' };
      }
    }

    return {
      connection: null,
      matchCount: matches.length,
      reason: matches.length > 1 ? 'ambiguous_connection' : 'connection_not_found',
    };
  }

  private async ingestMessage(input: {
    provider: MetaMessagingProvider;
    accountId: string | null;
    connection: MessagingConnectionRecord;
    event: Record<string, unknown>;
    rawPayload: Prisma.InputJsonValue;
  }) {
    const message = asRecord(input.event.message);
    const postback = asRecord(input.event.postback);
    if (!message && !postback) {
      return 0;
    }

    const isEcho = message?.is_echo === true;
    const senderId = readNestedString(input.event, 'sender', 'id');
    const recipientId = readNestedString(input.event, 'recipient', 'id');
    const providerAccountId = input.accountId || (isEcho ? senderId : recipientId) || input.connection.providerAccountId;
    const defaultExternalUserId = isEcho ? recipientId : senderId;
    const alternateExternalUserId = isEcho ? senderId : recipientId;
    const businessIds = [providerAccountId, input.accountId, input.connection.providerAccountId];
    const externalUserId = isKnownBusinessParticipant(defaultExternalUserId, businessIds) && alternateExternalUserId !== defaultExternalUserId
      ? alternateExternalUserId
      : defaultExternalUserId;
    if (!providerAccountId || !externalUserId) {
      return 0;
    }

    const occurredAt = parseTimestamp(input.event.timestamp || message?.timestamp || postback?.timestamp);
    const externalConversationId = readNestedString(message, 'conversation', 'id')
      || readNestedString(postback, 'conversation', 'id')
      || `${providerAccountId}:${externalUserId}`;
    const externalEventId = normalizeOptionalText(message?.mid, 255)
      || normalizeOptionalText(postback?.mid, 255)
      || `${externalConversationId}:${occurredAt.getTime()}`;
    const referral = asRecord(input.event.referral);
    const referralAttribution = extractReferralAttribution(
      asRecord(message?.referral),
      asRecord(postback?.referral),
      referral,
    );
    const source = await enrichSourceToken(input.connection.userId, input.connection.workspaceId, input.provider, referralAttribution.token);
    const inlineProfile = readInlineProfile(asRecord(externalUserId === senderId ? input.event.sender : input.event.recipient));
    const graphProfile = inlineProfile.displayName || inlineProfile.username
      ? null
      : (await fetchMetaProfile(input.provider, input.connection.encryptedAccessToken, externalUserId)).profile;
    const personProfile = {
      displayName: inlineProfile.displayName || graphProfile?.displayName || null,
      username: inlineProfile.username || graphProfile?.username || null,
      email: inlineProfile.email,
      phone: inlineProfile.phone,
    };
    const prefix = providerEventPrefix(input.provider);
    const eventType: ConversationEventType = isEcho ? 'first_outbound_message' : 'first_inbound_message';
    const hasReferralAttribution = Boolean(
      referralAttribution.source
      || referralAttribution.medium
      || referralAttribution.campaign
      || referralAttribution.content
      || referralAttribution.term
      || referralAttribution.adId
      || referralAttribution.landingUrl,
    );
    const commonInput = {
      userId: input.connection.userId,
      workspaceId: input.connection.workspaceId,
      provider: input.provider,
      providerAccountId,
      providerUserId: externalUserId,
      username: personProfile.username,
      email: personProfile.email,
      phone: personProfile.phone,
      displayName: personProfile.displayName,
      externalConversationId,
      occurredAt,
      direction: isEcho ? 'outbound' as const : 'inbound' as const,
      sourceToken: source.token,
      sourceType: source.smartLinkToken ? 'smart_link' as const : source.token ? 'tracked_link' as const : hasReferralAttribution ? 'utm' as const : 'unknown' as const,
      externalSourceId: reportingTrackingReference(referralAttribution.externalSourceId),
      source: source.smartLinkToken?.utmSource || referralAttribution.source,
      medium: source.smartLinkToken?.utmMedium || referralAttribution.medium,
      campaign: source.smartLinkToken?.utmCampaign || referralAttribution.campaign,
      content: source.smartLinkToken?.utmContent || referralAttribution.content,
      term: source.smartLinkToken?.utmTerm || referralAttribution.term,
      referrer: source.smartLinkToken?.visit?.referrer || null,
      landingUrl: source.smartLinkToken?.visit?.url || referralAttribution.landingUrl,
      adPlatform: referralAttribution.adId || referralAttribution.source === 'meta_ads' ? 'meta' : null,
      adId: referralAttribution.adId,
      rawPayload: input.rawPayload,
    };

    const started = await conversationEventService.ingestConversationEvent({
      ...commonInput,
      externalEventId: `${input.provider}-conversation-start:${externalConversationId}`,
      eventType: 'conversation_started',
      metadata: {
        providerEventType: `${prefix}_conversation_started`,
        providerAccountId,
        metaSenderId: senderId,
        metaRecipientId: recipientId,
        metaReferralSource: referralAttribution.rawSource,
        metaReferralType: referralAttribution.rawType,
        metaReferralAdId: referralAttribution.adId,
        metaProfileUsername: personProfile.username,
        metaProfileDisplayName: personProfile.displayName,
        messageId: externalEventId,
        smartLinkPageId: source.smartLinkToken?.pageId || null,
        smartLinkVariantId: source.smartLinkToken?.variantId || null,
        smartLinkCtaId: source.smartLinkToken?.ctaId || null,
        smartLinkVisitId: source.smartLinkToken?.visitId || null,
      },
    });

    const messageResult = await conversationEventService.ingestConversationEvent({
      ...commonInput,
      externalEventId: `${input.provider}-message:${externalEventId}`,
      eventType,
      metadata: {
        providerEventType: isEcho ? `${prefix}_outbound_message` : `${prefix}_inbound_message`,
        providerAccountId,
        metaSenderId: senderId,
        metaRecipientId: recipientId,
        metaReferralSource: referralAttribution.rawSource,
        metaReferralType: referralAttribution.rawType,
        metaReferralAdId: referralAttribution.adId,
        metaProfileUsername: personProfile.username,
        metaProfileDisplayName: personProfile.displayName,
        messageId: externalEventId,
        smartLinkPageId: source.smartLinkToken?.pageId || null,
        smartLinkVariantId: source.smartLinkToken?.variantId || null,
        smartLinkCtaId: source.smartLinkToken?.ctaId || null,
        smartLinkVisitId: source.smartLinkToken?.visitId || null,
      },
    });

    if (source.smartLinkToken) {
      await smartLinkPagesService.markTrackingTokenConsumed(source.smartLinkToken.token, {
        consumedAt: occurredAt,
        attributionTouchId: messageResult.attributionTouchId || started.attributionTouchId || null,
        metadata: {
          autoConsumedBy: `${input.provider}_webhook`,
          providerAccountId,
          externalUserId,
        },
      });
    }

    return 2;
  }

  async handleWebhook(payload: unknown) {
    const events = extractMessagingEvents(payload);
    const payloadSummary = summarizePayload(payload);
    logger.info('meta_messaging_webhook_received', payloadSummary);
    if (events.length === 0) {
      logger.info('meta_messaging_webhook_ignored', {
        ...payloadSummary,
        reason: 'no_supported_messaging_events',
      });
      return { received: true, processed: 0, skipped: 0 };
    }

    let processed = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const eventEnvelope of events) {
      const eventSummary = summarizeWebhookEvent(eventEnvelope.event);
      const lookup = await this.findConnection(eventEnvelope.provider, eventEnvelope.accountId);
      const connection = lookup.connection;
      if (!connection) {
        skipped += 1;
        logger.warn('meta_messaging_webhook_event_skipped', {
          provider: eventEnvelope.provider,
          accountId: eventEnvelope.accountId,
          reason: lookup.reason,
          matchCount: lookup.matchCount,
          ...eventSummary,
        });
        continue;
      }

      try {
        if (!await hasActiveWorkspaceSubscription({ id: connection.workspaceId, ownerUserId: connection.userId })) {
          skipped += 1;
          continue;
        }
        const resolvedProvider = normalizeManualProvider(connection.provider) || eventEnvelope.provider;
        const resolvedAccountId = resolvedProvider === eventEnvelope.provider
          ? eventEnvelope.accountId
          : normalizeOptionalText(connection.providerAccountId, 255) || eventEnvelope.accountId;
        logger.info('meta_messaging_webhook_event_processing_started', {
          provider: resolvedProvider,
          webhookObjectProvider: eventEnvelope.provider,
          accountId: eventEnvelope.accountId,
          resolvedAccountId,
          connectionId: connection.id,
          userId: connection.userId,
          workspaceId: connection.workspaceId,
          ...eventSummary,
        });
        const redactedPayload = redactConversationRawPayload({
          object: resolvedProvider === 'instagram_messaging' ? 'instagram' : 'page',
          entry: [{ id: resolvedAccountId, messaging: [eventEnvelope.event] }],
        }) as Prisma.InputJsonValue;
        const processedDelta = await this.ingestMessage({
          ...eventEnvelope,
          provider: resolvedProvider,
          accountId: resolvedAccountId,
          connection,
          rawPayload: redactedPayload,
        });
        processed += processedDelta;
        await prisma.messagingConnection.update({
          where: { id: connection.id },
          data: {
            lastEventAt: new Date(),
            lastError: null,
          },
        });
        logger.info('meta_messaging_webhook_event_processed', {
          provider: resolvedProvider,
          webhookObjectProvider: eventEnvelope.provider,
          accountId: eventEnvelope.accountId,
          resolvedAccountId,
          connectionId: connection.id,
          userId: connection.userId,
          workspaceId: connection.workspaceId,
          processedDelta,
          ...eventSummary,
        });
      } catch (error) {
        const message = 'Meta messaging webhook processing failed';
        errors.push(message);
        logger.warn('meta_messaging_webhook_event_failed', {
          provider: eventEnvelope.provider,
          accountId: eventEnvelope.accountId,
          connectionId: connection.id,
          userId: connection.userId,
          error: message,
          ...eventSummary,
        });
        await prisma.messagingConnection.update({
          where: { id: connection.id },
          data: { lastError: message },
        });
      }
    }

    if (errors.length > 0) {
      logger.warn('meta_messaging_webhook_completed', {
        eventCount: events.length,
        processed,
        skipped,
        errorCount: errors.length,
        firstError: errors[0],
      });
      throw new Error('Meta messaging webhook processing failed');
    }

    logger.info('meta_messaging_webhook_completed', {
      eventCount: events.length,
      processed,
      skipped,
      errorCount: 0,
    });

    return { received: true, processed, skipped, errors };
  }
}

export const metaMessagingService = new MetaMessagingService();
