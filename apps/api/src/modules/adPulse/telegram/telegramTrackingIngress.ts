import { attributionReferrer } from '../../../lib/attributionPrivacy';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, NotFoundError } from '../../../middleware/errorHandler';
import { TelegramApiClient } from './telegramApiClient';
import {
  buildTelegramWebhookDedupeKey,
  normalizeMyChatMemberUpdate,
  normalizeTelegramUpdate,
  type NormalizedTelegramEvent,
  type TelegramWebhookUpdate,
} from './telegramTrackingWebhook';
import type { TelegramEventTypeSlug } from './telegramTrackingTypes';
import {
  extractTelegramInviteHash,
  sanitizeOptionalText,
  toUtcDay,
  zonedDateString,
} from './telegramTrackingUtils';
import { normalizeTelegramUsername } from '../providers/telegramBots';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { audienceIngestionService } from '../audience/audienceIngestionService';
import { assertTelegramForwardingAuthorizedAsync } from './telegramForwardingAuth';
import { smartLinkPagesService } from '../smartLinks/smartLinkPagesService';
import { reportingTrackingReference } from '../smartLinks/smartLinkPagesUtils';
import {
  conversationEventService,
  redactConversationRawPayload,
} from '../conversations/conversationEventService';
import { requireStoredWorkspaceId, getUserTimeZone } from './telegramTrackingScope';
import { getCustomerBotForwardingSecret, hasCustomerBotConfigured } from './telegramTrackingIntegration';
import { type ResolvedBotContext, resolveChannelTrackerBotContext } from './telegramChannelTracker';
import { hasActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import { rebuildDailyAggregates } from './telegramDailyAggregates';

type TelegramCustomerBotWebhookRequest = {
  body: unknown;
  rawBody?: string;
  get(name: string): string | undefined;
};

type TelegramCustomerBotForwardedEventInput = {
  eventId?: string;
  eventType?: string;
  occurredAt?: string;
  telegramUserId?: string | number | null;
  telegramChatId?: string | number | null;
  telegramChatTitle?: string | null;
  telegramChatUsername?: string | null;
  telegramUsername?: string | null;
  telegramDisplayName?: string | null;
  messageId?: string | number | null;
  startParameter?: string | null;
  rawPayload?: Record<string, unknown> | null;
};

type TelegramAudienceEventTypeSlug = Exclude<TelegramEventTypeSlug, 'private_message' | 'outbound_message'>;

type TelegramConversationEventTypeSlug = Extract<TelegramEventTypeSlug, 'bot_start' | 'private_message' | 'outbound_message'>;

type TelegramTrackedLinkAttributionContext = {
  id: string;
  userId: string;
  workspaceId: string | null;
  telegramIntegrationId: string;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  adPlatform: string | null;
  adAccountId: string | null;
  campaignId: string | null;
  adSetId: string | null;
  adId: string | null;
};

type TelegramEventWorkspaceResolution = {
  userId: string;
  workspaceId: string;
  integrationId: string | null;
  trackedLinkId: string | null;
  chatConnectionId: string | null;
  trackedLink: TelegramTrackedLinkAttributionContext | null;
  smartLinkToken: Awaited<ReturnType<typeof smartLinkPagesService.findTrackingToken>>;
  timeZone: string;
};

type TelegramChatConnectionResolution = {
  id: string;
  userId: string;
  workspaceId: string;
  telegramIntegrationId: string;
};

function isTelegramWebhookUpdatePayload(value: unknown): value is TelegramWebhookUpdate {
  return Boolean(value && typeof value === 'object' && 'update_id' in value);
}

function normalizeForwardedTelegramIdentifier(value: string | number | null | undefined) {
  return value === null || value === undefined ? null : String(value);
}

function isTelegramAudienceEvent(event: NormalizedTelegramEvent): event is NormalizedTelegramEvent & { eventType: TelegramAudienceEventTypeSlug } {
  return event.eventType !== 'private_message' && event.eventType !== 'outbound_message';
}

function isTelegramConversationEvent(event: NormalizedTelegramEvent): event is NormalizedTelegramEvent & { eventType: TelegramConversationEventTypeSlug } {
  return event.eventType === 'bot_start' || event.eventType === 'private_message' || event.eventType === 'outbound_message';
}

function normalizeForwardedConversationEventType(value: unknown): TelegramConversationEventTypeSlug | null {
  if (value === 'bot_start' || value === 'private_message' || value === 'outbound_message') {
    return value;
  }

  return value === 'first_outbound_message' ? 'outbound_message' : null;
}

function trackedLinkBelongsToBotContext(
  botContext: ResolvedBotContext,
  trackedLink: Pick<TelegramTrackedLinkAttributionContext, 'userId' | 'workspaceId' | 'telegramIntegrationId'>,
) {
  if (botContext.integrationId && trackedLink.telegramIntegrationId !== botContext.integrationId) {
    return false;
  }

  if (botContext.workspaceId && trackedLink.workspaceId !== botContext.workspaceId) {
    return false;
  }

  if (botContext.userId && trackedLink.userId !== botContext.userId) {
    return false;
  }

  return true;
}

function mapTelegramInboundEventType(eventType: TelegramAudienceEventTypeSlug) {
  if (eventType === 'channel_join') {
    return 'CHANNEL_JOIN' as const;
  }

  if (eventType === 'join_request') {
    return 'JOIN_REQUEST' as const;
  }

  if (eventType === 'bot_start') {
    return 'BOT_START' as const;
  }

  return 'MEMBER_COUNT_SNAPSHOT' as const;
}

export class TelegramTrackingIngress {
  async handleCustomerBotWebhook(workspaceOrBotKey: string, request: TelegramCustomerBotWebhookRequest) {
    const { botContext, forwardingSecret } = await this.resolveCustomerBotWebhookContext(workspaceOrBotKey);
    await assertTelegramForwardingAuthorizedAsync(request, forwardingSecret);

    if (isTelegramWebhookUpdatePayload(request.body)) {
      return this.processWebhookUpdate(botContext, request.body, {
        allowedEventTypes: new Set<TelegramEventTypeSlug>(['bot_start', 'private_message']),
        allowMembershipUpdates: false,
      });
    }

    return this.handleForwardedCustomerBotEvent(botContext, request.body);
  }

  async handleChannelTrackerWebhook(update: TelegramWebhookUpdate) {
    const botContext = await resolveChannelTrackerBotContext();
    return this.processWebhookUpdate(botContext, update, {
      allowedEventTypes: new Set<TelegramEventTypeSlug>(['channel_join', 'join_request', 'member_count_snapshot']),
      allowMembershipUpdates: true,
    });
  }

  private async handleForwardedCustomerBotEvent(botContext: ResolvedBotContext, payload: unknown) {
    const input = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as TelegramCustomerBotForwardedEventInput
      : null;
    if (!input) {
      throw new BadRequestError('Unsupported Telegram forwarding payload');
    }

    const forwardedEventType = normalizeForwardedConversationEventType(input.eventType);
    if (!forwardedEventType) {
      throw new BadRequestError('Unsupported Telegram forwarding event type');
    }

    const eventId = sanitizeOptionalText(input.eventId);
    if (!eventId) {
      throw new BadRequestError('Telegram forwarding eventId is required');
    }

    const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime())) {
      throw new BadRequestError('Telegram forwarding occurredAt must be a valid ISO timestamp');
    }

    const telegramUserId = normalizeForwardedTelegramIdentifier(input.telegramUserId);
    const telegramChatId = normalizeForwardedTelegramIdentifier(input.telegramChatId)
      || telegramUserId
      || `forwarded:${eventId}`;

    const normalizedEvent: NormalizedTelegramEvent = {
      eventType: forwardedEventType,
      occurredAt,
      telegramUserId,
      telegramChatId,
      telegramChatTitle: sanitizeOptionalText(input.telegramChatTitle),
      telegramChatUsername: sanitizeOptionalText(input.telegramChatUsername),
      inviteLinkUrl: null,
      inviteLinkName: null,
      startParameter: sanitizeOptionalText(input.startParameter),
      memberCount: null,
      messageId: normalizeForwardedTelegramIdentifier(input.messageId),
      telegramUsername: sanitizeOptionalText(input.telegramUsername) || sanitizeOptionalText(input.telegramChatUsername),
      telegramDisplayName: sanitizeOptionalText(input.telegramDisplayName),
    };

    const storedEventCount = await this.storeNormalizedEvents(
      botContext,
      [normalizedEvent],
      payload as Prisma.InputJsonValue,
      (event) => `${botContext.botKey}:${eventId}:${event.eventType}`,
    );

    return {
      handled: true,
      storedEventCount,
    };
  }

  private async processWebhookUpdate(
    botContext: ResolvedBotContext,
    update: TelegramWebhookUpdate,
    options: {
      allowedEventTypes: Set<TelegramEventTypeSlug>;
      allowMembershipUpdates: boolean;
    },
  ) {
    const membershipUpdate = options.allowMembershipUpdates ? normalizeMyChatMemberUpdate(update) : null;

    if (membershipUpdate) {
      const chatConnection = await this.findSingleChatConnectionForBotContext(botContext, membershipUpdate.telegramChatId);
      if (chatConnection) {
        await prisma.telegramChatConnection.updateMany({
          where: {
            id: chatConnection.id,
            workspaceId: chatConnection.workspaceId,
          },
          data: {
            isActive: membershipUpdate.isActive,
            telegramChatTitle: membershipUpdate.telegramChatTitle || undefined,
            telegramChatUsername: membershipUpdate.telegramChatUsername || undefined,
          },
        });
      }
    }

    const normalizedEvents = normalizeTelegramUpdate(update).filter((event) => options.allowedEventTypes.has(event.eventType));
    const storedEventCount = await this.storeNormalizedEvents(
      botContext,
      normalizedEvents,
      update as unknown as Prisma.InputJsonValue,
      (event) => buildTelegramWebhookDedupeKey(botContext.botKey, update.update_id, event.eventType),
    );

    return {
      handled: membershipUpdate !== null || normalizedEvents.length > 0,
      storedEventCount,
    };
  }

  private async storeNormalizedEvents(
    botContext: ResolvedBotContext,
    normalizedEvents: NormalizedTelegramEvent[],
    rawPayload: Prisma.InputJsonValue,
    buildDedupeKey: (event: NormalizedTelegramEvent) => string,
  ) {
    const affectedDates = new Map<string, Set<string>>();
    let storedEventCount = 0;

    for (const normalizedEvent of normalizedEvents) {
      const resolution = await this.resolveEventWorkspace(botContext, normalizedEvent);
      if (!resolution || !await hasActiveWorkspaceSubscription({ id: resolution.workspaceId, ownerUserId: resolution.userId })) {
        continue;
      }

      const eventDate = toUtcDay(zonedDateString(normalizedEvent.occurredAt, resolution.timeZone));
      const dedupeKey = buildDedupeKey(normalizedEvent);
      const shouldStoreAudienceEvent = isTelegramAudienceEvent(normalizedEvent);
      const safeRawPayload = redactConversationRawPayload(rawPayload) as Prisma.InputJsonValue;

      if (shouldStoreAudienceEvent) {
        const telegramIntegrationId = resolution.integrationId;
        if (!telegramIntegrationId) {
          continue;
        }

        try {
          await prisma.telegramInboundEvent.create({
            data: {
              userId: resolution.userId,
              workspaceId: resolution.workspaceId,
              telegramIntegrationId,
              telegramTrackedLinkId: resolution.trackedLinkId,
              telegramChatConnectionId: resolution.chatConnectionId,
              eventType: mapTelegramInboundEventType(normalizedEvent.eventType),
              telegramUserId: normalizedEvent.telegramUserId,
              telegramChatId: normalizedEvent.telegramChatId,
              inviteLinkUrl: attributionReferrer(normalizedEvent.inviteLinkUrl),
              inviteLinkName: normalizedEvent.inviteLinkName,
              startParameter: reportingTrackingReference(normalizedEvent.startParameter),
              memberCount: normalizedEvent.memberCount,
              occurredAt: normalizedEvent.occurredAt,
              eventDate,
              rawPayload: safeRawPayload,
              dedupeKey,
            },
          });
          storedEventCount += 1;
        } catch (error) {
          const errorCode = error instanceof Prisma.PrismaClientKnownRequestError
            ? error.code
            : (typeof error === 'object' && error && 'code' in error ? (error as { code?: string }).code : undefined);
          // A duplicate inbound row can still have unfinished downstream writes.
          if (errorCode !== 'P2002') {
            throw error;
          }
        }
      }

      if (!normalizedEvent.telegramUserId && isTelegramConversationEvent(normalizedEvent)) {
        await this.recordTelegramConversationEvent(resolution, normalizedEvent, safeRawPayload, dedupeKey);
        continue;
      }

      if (normalizedEvent.telegramUserId) {
        let conversationResult: Awaited<ReturnType<typeof conversationEventService.ingestConversationEvent>> | null = null;
        if (isTelegramConversationEvent(normalizedEvent)) {
          conversationResult = await this.recordTelegramConversationEvent(resolution, normalizedEvent, safeRawPayload, dedupeKey);
        }

        if (!shouldStoreAudienceEvent) {
          if (resolution.smartLinkToken) {
            await smartLinkPagesService.markTrackingTokenConsumed(resolution.smartLinkToken.token, {
              consumedAt: normalizedEvent.occurredAt,
              attributionTouchId: conversationResult?.attributionTouchId || null,
              metadata: {
                telegramChatId: normalizedEvent.telegramChatId,
                telegramUserId: normalizedEvent.telegramUserId,
                autoConsumedBy: 'telegram_customer_bot_webhook',
              },
            });
          }
          continue;
        }

        const communityEvent = await adPulseEventStoreService.recordCommunityEvent({
          tenantId: resolution.userId,
          workspaceId: resolution.workspaceId,
          analyticsAnonymousId: resolution.smartLinkToken?.visitorId || undefined,
          analyticsSessionId: resolution.smartLinkToken?.sessionId || undefined,
          telegramUserId: normalizedEvent.telegramUserId,
          occurredAt: normalizedEvent.occurredAt,
          eventType: normalizedEvent.eventType === 'channel_join'
            ? 'community_join'
            : normalizedEvent.eventType === 'join_request'
              ? 'community_join_request'
              : 'telegram_bot_start',
          sourceApp: 'express',
          sourcePlatform: 'telegram',
          externalSourceId: resolution.chatConnectionId || normalizedEvent.telegramChatId,
          dedupeKey,
          metadata: {
            workspaceUserId: resolution.userId,
            telegramChatId: normalizedEvent.telegramChatId,
            telegramUserId: normalizedEvent.telegramUserId,
            inviteLinkName: normalizedEvent.inviteLinkName,
            startParameter: reportingTrackingReference(normalizedEvent.startParameter),
            trackedLinkId: resolution.trackedLink?.id || null,
            smartLinkPageId: resolution.smartLinkToken?.pageId || null,
            smartLinkVariantId: resolution.smartLinkToken?.variantId || null,
            smartLinkCtaId: resolution.smartLinkToken?.ctaId || null,
            smartLinkVisitId: resolution.smartLinkToken?.visitId || null,
          },
          rawPayload: safeRawPayload as Record<string, unknown>,
          attributionTouch: resolution.trackedLink
            ? {
                sourceType: 'telegram_tracked_link',
                sourcePlatform: resolution.trackedLink.adPlatform || 'telegram',
                externalSourceId: resolution.trackedLink.id,
                source: resolution.trackedLink.source,
                medium: resolution.trackedLink.medium,
                campaign: resolution.trackedLink.campaign,
                content: resolution.trackedLink.content,
                term: resolution.trackedLink.term,
                adId: resolution.trackedLink.adId,
                adSetId: resolution.trackedLink.adSetId,
                externalCampaignId: resolution.trackedLink.campaignId,
                metadata: {
                  telegramTrackedLinkId: resolution.trackedLink.id,
                  adPlatform: resolution.trackedLink.adPlatform,
                  adAccountId: resolution.trackedLink.adAccountId,
                },
              }
            : resolution.smartLinkToken
              ? {
                  sourceType: 'smart_link_tracking_token',
                  sourcePlatform: 'telegram',
                  externalSourceId: resolution.smartLinkToken.ctaId,
                  source: resolution.smartLinkToken.utmSource,
                  medium: resolution.smartLinkToken.utmMedium,
                  campaign: resolution.smartLinkToken.utmCampaign,
                  content: resolution.smartLinkToken.utmContent,
                  term: resolution.smartLinkToken.utmTerm,
                  referrer: resolution.smartLinkToken.visit?.referrer || null,
                  landingUrl: resolution.smartLinkToken.visit?.url || null,
                  metadata: {
                    smartLinkPageId: resolution.smartLinkToken.pageId,
                    smartLinkVariantId: resolution.smartLinkToken.variantId,
                    smartLinkCtaId: resolution.smartLinkToken.ctaId,
                    smartLinkVisitId: resolution.smartLinkToken.visitId,
                  },
                }
            : undefined,
        });

        try {
          await audienceIngestionService.ingestPublicEvent({
            projectId: resolution.userId,
            workspaceId: resolution.workspaceId,
            event: normalizedEvent.eventType === 'bot_start' ? 'custom' : 'join',
            customEventType: normalizedEvent.eventType === 'bot_start' ? 'opened_bot' : null,
            provider: 'telegram',
            providerAccountId: resolution.integrationId,
            providerUserId: normalizedEvent.telegramUserId,
            externalId: normalizedEvent.telegramUserId,
            externalEventId: dedupeKey,
            sourceId: resolution.chatConnectionId || normalizedEvent.telegramChatId,
            sourceName: normalizedEvent.telegramChatTitle || normalizedEvent.telegramChatUsername || 'Telegram source',
            sourceType: normalizedEvent.eventType === 'bot_start' ? 'bot' : 'community',
            joinedAt: normalizedEvent.eventType === 'bot_start' ? null : normalizedEvent.occurredAt.toISOString(),
            occurredAt: normalizedEvent.occurredAt.toISOString(),
            utmSource: resolution.trackedLink?.source || resolution.smartLinkToken?.utmSource || null,
            utmMedium: resolution.trackedLink?.medium || resolution.smartLinkToken?.utmMedium || null,
            utmCampaign: resolution.trackedLink?.campaign || resolution.smartLinkToken?.utmCampaign || null,
            utmContent: resolution.trackedLink?.content || resolution.smartLinkToken?.utmContent || null,
            utmTerm: resolution.trackedLink?.term || resolution.smartLinkToken?.utmTerm || null,
            properties: {
              telegramChatId: normalizedEvent.telegramChatId,
              inviteLinkName: normalizedEvent.inviteLinkName,
              startParameter: reportingTrackingReference(normalizedEvent.startParameter),
              trackedLinkId: resolution.trackedLink?.id || null,
              smartLinkPageId: resolution.smartLinkToken?.pageId || null,
            },
            rawPayload: safeRawPayload as Record<string, unknown>,
          });
        } catch (error) {
          logger.warn('telegram_audience_crm_ingestion_failed', {
            userId: resolution.userId,
            telegramChatId: normalizedEvent.telegramChatId,
            telegramUserId: normalizedEvent.telegramUserId,
            error,
          });
        }

        if (resolution.smartLinkToken) {
          await smartLinkPagesService.markTrackingTokenConsumed(resolution.smartLinkToken.token, {
            consumedAt: normalizedEvent.occurredAt,
            attributionTouchId: communityEvent?.attributionTouchId || conversationResult?.attributionTouchId || null,
            metadata: {
              telegramChatId: normalizedEvent.telegramChatId,
              telegramUserId: normalizedEvent.telegramUserId,
              autoConsumedBy: 'telegram_customer_bot_webhook',
            },
          });
        }
      }

      if (shouldStoreAudienceEvent) {
        const eventDateString = eventDate.toISOString().slice(0, 10);
        const scopeKey = `${resolution.userId}:${resolution.workspaceId}`;
        const userDates = affectedDates.get(scopeKey) || new Set<string>();
        userDates.add(eventDateString);
        affectedDates.set(scopeKey, userDates);
      }
    }

    for (const [scopeKey, dates] of affectedDates.entries()) {
      const [userId, workspaceId] = scopeKey.split(':') as [string, string];
      for (const date of dates) {
        await rebuildDailyAggregates(userId, workspaceId, date);
      }
    }

    return storedEventCount;
  }

  private async recordTelegramConversationEvent(
    resolution: TelegramEventWorkspaceResolution,
    normalizedEvent: NormalizedTelegramEvent & { eventType: TelegramConversationEventTypeSlug },
    rawPayload: Prisma.InputJsonValue,
    dedupeKey: string,
  ) {
    const telegramConversationUserId = normalizedEvent.telegramUserId
      || (normalizedEvent.telegramChatId.startsWith('forwarded:') ? null : normalizedEvent.telegramChatId);
    if (!telegramConversationUserId) {
      return null;
    }

    const trackedLink = resolution.trackedLink;
    const smartLinkToken = resolution.smartLinkToken;
    const sourceType: 'tracked_link' | 'smart_link' | 'unknown' = trackedLink ? 'tracked_link' : smartLinkToken ? 'smart_link' : 'unknown';

    const conversationInput = {
      userId: resolution.userId,
      workspaceId: resolution.workspaceId,
      provider: 'telegram',
      providerAccountId: resolution.integrationId,
      providerUserId: telegramConversationUserId,
      externalId: telegramConversationUserId,
      externalConversationId: normalizedEvent.telegramChatId,
      username: normalizedEvent.telegramUsername,
      displayName: normalizedEvent.telegramDisplayName || normalizedEvent.telegramUsername,
      occurredAt: normalizedEvent.occurredAt,
      sourceToken: trackedLink?.id || smartLinkToken?.token || null,
      sourceType,
      trackedLinkId: trackedLink?.id || null,
      externalSourceId: trackedLink?.id || smartLinkToken?.ctaId || resolution.chatConnectionId || normalizedEvent.telegramChatId,
      source: trackedLink?.source || smartLinkToken?.utmSource || null,
      medium: trackedLink?.medium || smartLinkToken?.utmMedium || null,
      campaign: trackedLink?.campaign || smartLinkToken?.utmCampaign || null,
      content: trackedLink?.content || smartLinkToken?.utmContent || null,
      term: trackedLink?.term || smartLinkToken?.utmTerm || null,
      adPlatform: trackedLink?.adPlatform || null,
      adAccountId: trackedLink?.adAccountId || null,
      campaignId: trackedLink?.campaignId || null,
      adSetId: trackedLink?.adSetId || null,
      adId: trackedLink?.adId || null,
      referrer: smartLinkToken?.visit?.referrer || null,
      landingUrl: smartLinkToken?.visit?.url || null,
      metadata: {
        telegramChatId: normalizedEvent.telegramChatId,
        telegramUserId: normalizedEvent.telegramUserId,
        messageId: normalizedEvent.messageId,
        startParameter: reportingTrackingReference(normalizedEvent.startParameter),
        trackedLinkId: trackedLink?.id || null,
        smartLinkPageId: smartLinkToken?.pageId || null,
        smartLinkVariantId: smartLinkToken?.variantId || null,
        smartLinkCtaId: smartLinkToken?.ctaId || null,
        smartLinkVisitId: smartLinkToken?.visitId || null,
        adPlatform: trackedLink?.adPlatform || null,
        adAccountId: trackedLink?.adAccountId || null,
        campaignId: trackedLink?.campaignId || null,
        adSetId: trackedLink?.adSetId || null,
        adId: trackedLink?.adId || null,
      },
      rawPayload,
    };

    if (normalizedEvent.eventType === 'bot_start' && (trackedLink || smartLinkToken)) {
      await conversationEventService.ingestConversationEvent({
        ...conversationInput,
        externalEventId: `telegram-conversation-click:${dedupeKey}`,
        eventType: 'tracked_cta_clicked',
        direction: 'unknown',
        metadata: {
          ...conversationInput.metadata,
          ctaEvent: 'telegram_bot_deep_link_opened',
        },
      });
    }

    return conversationEventService.ingestConversationEvent({
      ...conversationInput,
      externalEventId: `telegram-conversation:${dedupeKey}`,
      eventType: normalizedEvent.eventType === 'bot_start'
        ? 'conversation_started'
        : normalizedEvent.eventType === 'outbound_message'
          ? 'first_outbound_message'
          : 'first_inbound_message',
      direction: normalizedEvent.eventType === 'outbound_message' ? 'outbound' : 'inbound',
    });
  }

  private async resolveCustomerBotWebhookContext(workspaceOrBotKey: string) {
    const integration = await prisma.telegramIntegration.findUnique({
      where: { webhookKey: workspaceOrBotKey },
    });

    if (!integration || !hasCustomerBotConfigured(integration)) {
      throw new NotFoundError('Telegram bot forwarding target not found');
    }

    return {
      forwardingSecret: getCustomerBotForwardingSecret(integration)!,
      botContext: {
        botKey: workspaceOrBotKey,
          botToken: '',
          botUsername: integration.botUsername,
          userId: integration.userId,
          workspaceId: requireStoredWorkspaceId(integration.workspaceId),
          integrationId: integration.id,
        client: new TelegramApiClient('disabled-forwarding-token'),
      } satisfies ResolvedBotContext,
    };
  }

  private async findSingleChatConnectionForBotContext(
    botContext: ResolvedBotContext,
    telegramChatId: string,
  ): Promise<TelegramChatConnectionResolution | null> {
    const chatConnections = await prisma.telegramChatConnection.findMany({
      where: {
        telegramChatId,
        ...(botContext.workspaceId ? { workspaceId: botContext.workspaceId } : {}),
        ...(botContext.integrationId ? { telegramIntegrationId: botContext.integrationId } : {}),
        ...(botContext.userId ? { userId: botContext.userId } : {}),
      },
      select: {
        id: true,
        userId: true,
        workspaceId: true,
        telegramIntegrationId: true,
      },
      take: 2,
    });

    if (chatConnections.length > 1) {
      logger.warn('telegram_webhook_ambiguous_chat_connection', {
        telegramChatId,
        workspaceId: botContext.workspaceId || null,
        integrationId: botContext.integrationId || null,
        userId: botContext.userId || null,
      });
      return null;
    }

    return chatConnections[0] || null;
  }

  private async resolveEventWorkspace(botContext: ResolvedBotContext, event: NormalizedTelegramEvent): Promise<TelegramEventWorkspaceResolution | null> {
    if (event.startParameter) {
      const smartLinkToken = await smartLinkPagesService.findTrackingToken(event.startParameter);
      if (smartLinkToken && smartLinkToken.cta.type === 'TELEGRAM_BOT') {
        const tokenBotUsername = normalizeTelegramUsername(smartLinkToken.cta.destinationUrl).replace(/^@/, '').toLowerCase();
        const currentBotUsername = botContext.botUsername.replace(/^@/, '').toLowerCase();
        const tokenWorkspaceId = smartLinkToken.page.workspaceId;

        if (
          tokenBotUsername === currentBotUsername
          && tokenWorkspaceId
          && botContext.integrationId
          && botContext.userId === smartLinkToken.userId
          && botContext.workspaceId === tokenWorkspaceId
        ) {
          return {
            userId: smartLinkToken.userId,
            workspaceId: requireStoredWorkspaceId(tokenWorkspaceId),
            integrationId: botContext.integrationId,
            trackedLinkId: null,
            chatConnectionId: null,
            trackedLink: null,
            smartLinkToken,
            timeZone: await getUserTimeZone(smartLinkToken.userId, tokenWorkspaceId),
          };
        }
      }

      const trackedLink = await prisma.telegramTrackedLink.findFirst({
        where: {
          id: event.startParameter,
          isActive: true,
        },
        select: {
          id: true,
          userId: true,
          workspaceId: true,
          telegramIntegrationId: true,
          telegramChatConnectionId: true,
          source: true,
          medium: true,
          campaign: true,
          content: true,
          term: true,
          adPlatform: true,
          adAccountId: true,
          campaignId: true,
          adSetId: true,
          adId: true,
        },
      });

      if (trackedLink) {
        if (!trackedLinkBelongsToBotContext(botContext, trackedLink)) {
          return null;
        }

        return {
          userId: trackedLink.userId,
          workspaceId: requireStoredWorkspaceId(trackedLink.workspaceId),
          integrationId: trackedLink.telegramIntegrationId,
          trackedLinkId: trackedLink.id,
          chatConnectionId: trackedLink.telegramChatConnectionId,
          trackedLink,
          smartLinkToken: null,
          timeZone: await getUserTimeZone(trackedLink.userId, trackedLink.workspaceId),
        };
      }
    }

    const inviteHash = extractTelegramInviteHash(event.inviteLinkUrl);
    if (inviteHash) {
      const trackedLink = await prisma.telegramTrackedLink.findFirst({
        where: {
          inviteLinkHash: inviteHash,
          isActive: true,
        },
        select: {
          id: true,
          userId: true,
          workspaceId: true,
          telegramIntegrationId: true,
          telegramChatConnectionId: true,
          source: true,
          medium: true,
          campaign: true,
          content: true,
          term: true,
          adPlatform: true,
          adAccountId: true,
          campaignId: true,
          adSetId: true,
          adId: true,
        },
      });

      if (trackedLink) {
        if (!trackedLinkBelongsToBotContext(botContext, trackedLink)) {
          return null;
        }

        return {
          userId: trackedLink.userId,
          workspaceId: requireStoredWorkspaceId(trackedLink.workspaceId),
          integrationId: trackedLink.telegramIntegrationId,
          trackedLinkId: trackedLink.id,
          chatConnectionId: trackedLink.telegramChatConnectionId,
          trackedLink,
          smartLinkToken: null,
          timeZone: await getUserTimeZone(trackedLink.userId, trackedLink.workspaceId),
        };
      }
    }

    const chatConnection = await this.findSingleChatConnectionForBotContext(botContext, event.telegramChatId);

    if (chatConnection) {
      return {
        userId: chatConnection.userId,
        workspaceId: requireStoredWorkspaceId(chatConnection.workspaceId),
        integrationId: chatConnection.telegramIntegrationId,
        trackedLinkId: null,
        chatConnectionId: chatConnection.id,
        trackedLink: null,
        smartLinkToken: null,
        timeZone: await getUserTimeZone(chatConnection.userId, chatConnection.workspaceId),
      };
    }

    if (botContext.integrationId) {
      const integration = await prisma.telegramIntegration.findUnique({
        where: { id: botContext.integrationId },
        select: { userId: true, workspaceId: true },
      });

      if (integration) {
        const botConnection = await prisma.telegramChatConnection.findFirst({
          where: {
            userId: integration.userId,
            workspaceId: requireStoredWorkspaceId(integration.workspaceId),
            telegramIntegrationId: botContext.integrationId,
            chatType: 'BOT',
          },
          select: { id: true, telegramIntegrationId: true },
        });

        return {
          userId: integration.userId,
          workspaceId: requireStoredWorkspaceId(integration.workspaceId),
          integrationId: botConnection?.telegramIntegrationId || botContext.integrationId,
          trackedLinkId: null,
          chatConnectionId: botConnection?.id || null,
          trackedLink: null,
          smartLinkToken: null,
          timeZone: await getUserTimeZone(integration.userId, integration.workspaceId),
        };
      }
    }

    return null;
  }
}
