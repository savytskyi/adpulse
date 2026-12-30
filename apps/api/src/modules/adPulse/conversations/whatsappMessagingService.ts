import { reportingTrackingReference } from '../smartLinks/smartLinkPagesUtils';
import { createHash } from 'node:crypto';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, ForbiddenError } from '../../../middleware/errorHandler';
import { assertActiveWorkspaceSubscription, hasActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { normalizePhone } from '../events/identityResolutionService';
import { smartLinkPagesService } from '../smartLinks/smartLinkPagesService';
import { conversationEventService, redactConversationRawPayload, type ConversationEventType } from './conversationEventService';
import { hashWebhookToken, secureStringEquals } from './metaWebhookSecurity';
import { messagingSubscriptionService } from './messagingSubscriptionService';

const WHATSAPP_PROVIDER = 'whatsapp_business';
const WHATSAPP_CTA_TYPE = 'WHATSAPP';
const TOKEN_REGEX = /(?:^|[\s?&])(?:ap|adpulse|adpulse_click_id|sourceToken|source_token)[:=]([A-Za-z0-9_-]{6,120})/i;
const WHATSAPP_PHONE_IDENTIFIER_KEYS = new Set(['from', 'wa_id', 'recipient_id', 'phone', 'phone_number', 'display_phone_number']);

export type WhatsAppManualConnectInput = {
  wabaId?: string | null;
  phoneNumberId: string;
  displayName?: string | null;
  accessToken?: string | null;
  webhookVerifyToken?: string | null;
  permissions?: string[] | null;
  metadata?: Record<string, unknown> | null;
};

type WhatsAppConnectionRecord = {
  id: string;
  userId: string;
  workspaceId: string;
  providerAccountId: string | null;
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

function hashWhatsAppPhone(value: string | null) {
  const normalized = normalizeWhatsAppPhone(value);
  return normalized ? createHash('sha256').update(normalized).digest('hex') : null;
}

function normalizeWhatsAppPhone(value: string | null) {
  const digits = value?.replace(/\D/g, '') || '';
  return digits.length >= 8 && digits.length <= 15
    ? `+${digits}`
    : normalizePhone(value);
}

function hashWhatsAppUserId(value: string | null) {
  const phoneHash = hashWhatsAppPhone(value);
  return phoneHash ? `wa_hash:${phoneHash}` : null;
}

function redactWhatsAppIdentifierValue(value: unknown) {
  const normalized = normalizeOptionalText(value, 255);
  const phoneHash = hashWhatsAppPhone(normalized);
  return phoneHash ? `wa_hash:${phoneHash}` : '[redacted]';
}

function redactWhatsAppPhoneIdentifiers(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 8) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactWhatsAppPhoneIdentifiers(item, depth + 1));
  }

  const record = asRecord(value);
  if (!record) {
    return value;
  }

  return Object.fromEntries(Object.entries(record).map(([key, entryValue]) => {
    if (WHATSAPP_PHONE_IDENTIFIER_KEYS.has(key.toLowerCase())) {
      return [key, redactWhatsAppIdentifierValue(entryValue)];
    }

    return [key, redactWhatsAppPhoneIdentifiers(entryValue, depth + 1)];
  }));
}

function redactWhatsAppRawPayload(value: unknown) {
  return redactWhatsAppPhoneIdentifiers(redactConversationRawPayload(value));
}

function parseTimestamp(value: unknown) {
  const text = normalizeOptionalText(value, 40);
  if (!text) {
    return new Date();
  }

  const numeric = Number(text);
  const parsed = Number.isFinite(numeric) ? new Date(numeric * 1000) : new Date(text);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function readNestedString(record: Record<string, unknown>, ...path: string[]) {
  let current: unknown = record;
  for (const segment of path) {
    current = asRecord(current)?.[segment];
  }

  return normalizeOptionalText(current, 1000);
}

function findContactForWhatsAppId(value: Record<string, unknown>, waId: string | null) {
  const contacts = Array.isArray(value.contacts)
    ? value.contacts.map((contact) => asRecord(contact)).filter((contact): contact is Record<string, unknown> => Boolean(contact))
    : [];
  const normalizedWaId = normalizeOptionalText(waId, 255);
  const normalizedPhone = normalizeWhatsAppPhone(normalizedWaId);

  return contacts.find((contact) => {
    const contactWaId = normalizeOptionalText(contact.wa_id, 255);
    return Boolean(
      contactWaId
      && (contactWaId === normalizedWaId || normalizeWhatsAppPhone(contactWaId) === normalizedPhone),
    );
  }) || null;
}

function readWhatsAppContactName(value: Record<string, unknown>, waId: string | null) {
  const contact = findContactForWhatsAppId(value, waId);
  return contact ? readNestedString(contact, 'profile', 'name') || readNestedString(contact, 'name') : null;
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
        || params.get('token'),
        120,
      );
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

export function extractWhatsAppSourceToken(message: Record<string, unknown>) {
  const referralUrl = readNestedString(message, 'referral', 'source_url');
  const referralToken = readQueryToken(referralUrl);
  if (referralToken) {
    return referralToken;
  }

  const textBody = readNestedString(message, 'text', 'body');
  const queryToken = readQueryToken(textBody);
  if (queryToken) {
    return queryToken;
  }

  const regexMatch = textBody?.match(TOKEN_REGEX);
  return normalizeOptionalText(regexMatch?.[1], 120);
}

function extractChanges(payload: unknown) {
  const root = asRecord(payload);
  const entries = Array.isArray(root?.entry) ? root.entry : [];

  return entries.flatMap((entry) => {
    const entryRecord = asRecord(entry);
    const changes = Array.isArray(entryRecord?.changes) ? entryRecord.changes : [];
    return changes.map((change) => ({
      wabaId: normalizeOptionalText(entryRecord?.id, 255),
      change: asRecord(change),
    }));
  });
}

function getWhatsAppAppSecret() {
  return process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET?.trim()
    || process.env.AD_PULSE_META_MESSAGING_APP_SECRET?.trim()
    || process.env.AD_PULSE_META_APP_SECRET?.trim()
    || process.env.FACEBOOK_APP_SECRET?.trim()
    || '';
}

async function enrichSourceToken(userId: string, workspaceId: string | null, tokenValue: string | null) {
  if (!tokenValue) {
    return { token: null, smartLinkToken: null };
  }

  const smartLinkToken = await smartLinkPagesService.findTrackingToken(tokenValue);
  if (!smartLinkToken || smartLinkToken.userId !== userId || !workspaceId || smartLinkToken.page.workspaceId !== workspaceId || smartLinkToken.cta.type !== WHATSAPP_CTA_TYPE) {
    return { token: reportingTrackingReference(tokenValue), smartLinkToken: null };
  }

  return { token: reportingTrackingReference(smartLinkToken.token), smartLinkToken };
}

export class WhatsAppMessagingService {
  get appSecret() {
    return getWhatsAppAppSecret();
  }

  async manualConnect(scope: AdPulseTenantScope, input: WhatsAppManualConnectInput) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const phoneNumberId = normalizeOptionalText(input.phoneNumberId, 255);
    if (!phoneNumberId) {
      throw new BadRequestError('WhatsApp phone number id is required');
    }

    return messagingSubscriptionService.connectWhatsAppMessagingAccounts({
      userId,
      workspaceId,
      wabaId: input.wabaId,
      phoneNumberId,
      displayName: input.displayName,
      accessToken: input.accessToken,
      webhookVerifyToken: input.webhookVerifyToken,
      permissions: input.permissions,
      metadata: input.metadata,
    });
  }

  async verifyWebhookChallenge(input: { mode?: string | null; token?: string | null; challenge?: string | null }) {
    if (input.mode !== 'subscribe' || !input.token || !input.challenge) {
      throw new ForbiddenError('WhatsApp messaging webhook verification failed');
    }

    const envToken = process.env.AD_PULSE_WHATSAPP_MESSAGING_WEBHOOK_VERIFY_TOKEN?.trim();
    if (envToken && secureStringEquals(input.token, envToken)) {
      return input.challenge;
    }

    const connection = await prisma.messagingConnection.findFirst({
      where: {
        provider: WHATSAPP_PROVIDER,
        webhookVerifyTokenHash: hashWebhookToken(input.token),
        status: { not: 'disconnected' },
      },
      select: { id: true },
    });

    if (!connection) {
      throw new ForbiddenError('WhatsApp messaging webhook verification failed');
    }

    return input.challenge;
  }

  private resolveSingleConnection(matches: WhatsAppConnectionRecord[], context: { phoneNumberId: string | null; wabaId: string | null }) {
    if (matches.length === 0) {
      return null;
    }

    if (matches.length > 1) {
      logger.warn('whatsapp_messaging_webhook_workspace_resolution_ambiguous', {
        phoneNumberId: context.phoneNumberId,
        wabaId: context.wabaId,
        connectionIds: matches.map((connection) => connection.id),
        workspaceIds: matches.map((connection) => connection.workspaceId),
      });
      return null;
    }

    return matches[0];
  }

  private async findConnection(phoneNumberId: string | null, wabaId: string | null) {
    if (!phoneNumberId && !wabaId) {
      return null;
    }

    if (phoneNumberId) {
      const exactPhoneMatches = await prisma.messagingConnection.findMany({
        where: {
          provider: WHATSAPP_PROVIDER,
          providerAccountId: phoneNumberId,
          status: { not: 'disconnected' },
        },
        select: { id: true, userId: true, workspaceId: true, providerAccountId: true },
        take: 2,
      });

      if (exactPhoneMatches.length !== 0) {
        return this.resolveSingleConnection(exactPhoneMatches, { phoneNumberId, wabaId });
      }

      return null;
    }

    if (!wabaId) {
      return null;
    }

    const matches = await prisma.messagingConnection.findMany({
      where: {
        provider: WHATSAPP_PROVIDER,
        status: { not: 'disconnected' },
        OR: [
          { providerAccountId: wabaId },
          { metadata: { path: ['wabaId'], equals: wabaId } },
        ],
      },
      select: { id: true, userId: true, workspaceId: true, providerAccountId: true },
      take: 2,
    });

    return this.resolveSingleConnection(matches, { phoneNumberId, wabaId });
  }

  private async ingestInboundMessage(input: {
    connection: WhatsAppConnectionRecord;
    value: Record<string, unknown>;
    wabaId: string | null;
    phoneNumberId: string | null;
    message: Record<string, unknown>;
    rawPayload: unknown;
  }) {
    const waId = normalizeOptionalText(input.message.from, 255);
    if (!waId) {
      return 0;
    }

    const messageId = normalizeOptionalText(input.message.id, 255)
      || `${hashWhatsAppUserId(waId) || 'wa_unknown'}:${normalizeOptionalText(input.message.timestamp, 80) || Date.now()}`;
    const occurredAt = parseTimestamp(input.message.timestamp);
    const phoneHash = hashWhatsAppPhone(waId);
    const phone = normalizeWhatsAppPhone(waId);
    const displayName = readWhatsAppContactName(input.value, waId);
    const providerUserId = hashWhatsAppUserId(waId);
    if (!providerUserId) {
      return 0;
    }

    const externalConversationId = readNestedString(input.message, 'conversation', 'id')
      || `${input.phoneNumberId || input.connection.providerAccountId || input.wabaId || 'account'}:${providerUserId}`;
    const source = await enrichSourceToken(input.connection.userId, input.connection.workspaceId, extractWhatsAppSourceToken(input.message));
    const baseMetadata = {
      wabaId: input.wabaId,
      phoneNumberId: input.phoneNumberId,
      messageId,
      phoneHash,
      smartLinkPageId: source.smartLinkToken?.pageId || null,
      smartLinkVariantId: source.smartLinkToken?.variantId || null,
      smartLinkCtaId: source.smartLinkToken?.ctaId || null,
      smartLinkVisitId: source.smartLinkToken?.visitId || null,
    };
    const commonInput = {
      userId: input.connection.userId,
      workspaceId: input.connection.workspaceId,
      provider: WHATSAPP_PROVIDER,
      providerAccountId: input.phoneNumberId || input.connection.providerAccountId || input.wabaId,
      providerUserId,
      externalConversationId,
      username: null,
      phone,
      displayName,
      occurredAt,
      direction: 'inbound' as const,
      sourceToken: source.token,
      sourceType: source.smartLinkToken ? 'smart_link' as const : source.token ? 'tracked_link' as const : 'unknown' as const,
      source: source.smartLinkToken?.utmSource || null,
      medium: source.smartLinkToken?.utmMedium || null,
      campaign: source.smartLinkToken?.utmCampaign || null,
      content: source.smartLinkToken?.utmContent || null,
      term: source.smartLinkToken?.utmTerm || null,
      referrer: source.smartLinkToken?.visit?.referrer || null,
      landingUrl: source.smartLinkToken?.visit?.url || null,
      rawPayload: input.rawPayload,
    };

    const started = await conversationEventService.ingestConversationEvent({
      ...commonInput,
      externalEventId: `whatsapp-conversation-start:${externalConversationId}`,
      eventType: 'conversation_started',
      metadata: {
        ...baseMetadata,
        providerEventType: 'whatsapp_conversation_started',
      },
    });
    const inbound = await conversationEventService.ingestConversationEvent({
      ...commonInput,
      externalEventId: `whatsapp-message:${messageId}`,
      eventType: 'first_inbound_message',
      metadata: {
        ...baseMetadata,
        providerEventType: 'whatsapp_inbound_message',
      },
    });

    if (source.smartLinkToken) {
      await smartLinkPagesService.markTrackingTokenConsumed(source.smartLinkToken.token, {
        consumedAt: occurredAt,
        attributionTouchId: inbound.attributionTouchId || started.attributionTouchId || null,
        metadata: {
          autoConsumedBy: 'whatsapp_messaging_webhook',
          waIdHash: phoneHash,
          phoneNumberId: input.phoneNumberId,
        },
      });
    }

    return 2;
  }

  private async ingestOutboundStatus(input: {
    connection: WhatsAppConnectionRecord;
    wabaId: string | null;
    phoneNumberId: string | null;
    status: Record<string, unknown>;
    rawPayload: unknown;
  }) {
    const statusValue = normalizeOptionalText(input.status.status, 80);
    if (statusValue !== 'sent') {
      return 0;
    }

    const recipientId = normalizeOptionalText(input.status.recipient_id, 255);
    if (!recipientId) {
      return 0;
    }

    const statusId = normalizeOptionalText(input.status.id, 255)
      || `${hashWhatsAppUserId(recipientId) || 'wa_unknown'}:${normalizeOptionalText(input.status.timestamp, 80) || Date.now()}`;
    const occurredAt = parseTimestamp(input.status.timestamp);
    const phoneHash = hashWhatsAppPhone(recipientId);
    const phone = normalizeWhatsAppPhone(recipientId);
    const providerUserId = hashWhatsAppUserId(recipientId);
    if (!providerUserId) {
      return 0;
    }

    const externalConversationId = readNestedString(input.status, 'conversation', 'id')
      || `${input.phoneNumberId || input.connection.providerAccountId || input.wabaId || 'account'}:${providerUserId}`;
    const originType = readNestedString(input.status, 'conversation', 'origin', 'type');
    const commonInput = {
      userId: input.connection.userId,
      workspaceId: input.connection.workspaceId,
      provider: WHATSAPP_PROVIDER,
      providerAccountId: input.phoneNumberId || input.connection.providerAccountId || input.wabaId,
      providerUserId,
      phone,
      externalConversationId,
      occurredAt,
      direction: 'outbound' as const,
      metadata: {
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        statusId,
        status: statusValue,
        originType,
        phoneHash,
      },
      rawPayload: input.rawPayload,
    };

    await conversationEventService.ingestConversationEvent({
      ...commonInput,
      externalEventId: `whatsapp-conversation-start:${externalConversationId}`,
      eventType: 'conversation_started',
      metadata: {
        ...commonInput.metadata,
        providerEventType: 'whatsapp_conversation_started',
      },
    });

    await conversationEventService.ingestConversationEvent({
      ...commonInput,
      externalEventId: `whatsapp-status:${statusId}:sent`,
      eventType: 'first_outbound_message' as ConversationEventType,
      metadata: {
        ...commonInput.metadata,
        providerEventType: originType === 'marketing' ? 'whatsapp_template_sent' : 'whatsapp_first_outbound_message',
      },
    });

    return 2;
  }

  async handleWebhook(payload: unknown) {
    const changes = extractChanges(payload);
    if (changes.length === 0) {
      return { received: true, processed: 0, skipped: 0 };
    }

    let processed = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const { wabaId, change } of changes) {
      const value = asRecord(change?.value);
      const phoneNumberId = readNestedString(value || {}, 'metadata', 'phone_number_id');
      const connection = await this.findConnection(phoneNumberId, wabaId);
      if (!value || !connection) {
        skipped += 1;
        continue;
      }

      try {
        if (!await hasActiveWorkspaceSubscription({ id: connection.workspaceId, ownerUserId: connection.userId })) {
          skipped += 1;
          continue;
        }
        const messages = Array.isArray(value.messages) ? value.messages.map((message) => asRecord(message)).filter((message): message is Record<string, unknown> => Boolean(message)) : [];
        const statuses = Array.isArray(value.statuses) ? value.statuses.map((status) => asRecord(status)).filter((status): status is Record<string, unknown> => Boolean(status)) : [];
        const redactedPayload = redactWhatsAppRawPayload({ wabaId, value });

        for (const message of messages) {
          processed += await this.ingestInboundMessage({ connection, value, wabaId, phoneNumberId, message, rawPayload: redactedPayload });
        }
        for (const status of statuses) {
          processed += await this.ingestOutboundStatus({ connection, wabaId, phoneNumberId, status, rawPayload: redactedPayload });
        }

        await prisma.messagingConnection.update({
          where: { id: connection.id },
          data: {
            lastEventAt: new Date(),
            lastError: null,
          },
        });
      } catch (error) {
        const message = 'WhatsApp webhook processing failed';
        errors.push(message);
        await prisma.messagingConnection.update({
          where: { id: connection.id },
          data: { lastError: message },
        });
      }
    }

    if (errors.length > 0) {
      throw new Error('WhatsApp messaging webhook processing failed');
    }

    return { received: true, processed, skipped, errors };
  }
}

export const whatsappMessagingService = new WhatsAppMessagingService();
