import { Prisma } from '../../../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, NotFoundError } from '../../../middleware/errorHandler';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  telegramChatTypeDbToSlug,
  telegramDestinationTypeDbToSlug,
  type TelegramTrackedLinkItemResponse,
} from './telegramTrackingTypes';
import { getOrCreateIntegration } from './telegramTrackingIntegration';
import { resolveChannelTrackerBotContext, ensureChannelTrackerWebhookConfigured } from './telegramChannelTracker';
import {
  buildTelegramRedirectUrl,
  extractTelegramInviteHash,
  normalizeExternalRedirectUrl,
  sanitizeOptionalText,
} from './telegramTrackingUtils';

type LoadedTrackedLink = Prisma.TelegramTrackedLinkGetPayload<{
  include: {
    telegramIntegration: true;
    chatConnection: true;
  };
}>;

function normalizeAdPlatformValue(value: string | null) {
  if (!value) {
    return null;
  }

  return value.trim().toLowerCase();
}

function buildInviteLinkName(linkId: string) {
  return `ap_${linkId.replace(/-/g, '').slice(0, 24)}`;
}

function mapTrackedLinkRow(row: LoadedTrackedLink): TelegramTrackedLinkItemResponse {
  return {
    id: row.id,
    telegramChatConnectionId: row.telegramChatConnectionId,
    telegramChatId: row.telegramChatId,
    telegramChatTitle: row.chatConnection.telegramChatTitle,
    telegramChatUsername: row.chatConnection.telegramChatUsername,
    chatType: telegramChatTypeDbToSlug[row.chatConnection.chatType],
    inviteLinkUrl: row.inviteLinkUrl || null,
    redirectUrl: buildTelegramRedirectUrl(row.id),
    source: row.source || null,
    medium: row.medium || null,
    campaign: row.campaign || null,
    content: row.content || null,
    term: row.term || null,
    adPlatform: row.adPlatform || null,
    adAccountId: row.adAccountId || null,
    campaignId: row.campaignId || null,
    adSetId: row.adSetId || null,
    adId: row.adId || null,
    destinationType: telegramDestinationTypeDbToSlug[row.destinationType],
    destinationUrl: row.destinationUrl || null,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listTrackedLinks(scope: AdPulseTenantScope): Promise<TelegramTrackedLinkItemResponse[]> {
  const { userId, workspaceId } = scope;
  const links = await prisma.telegramTrackedLink.findMany({
    where: { userId, workspaceId },
    include: {
      telegramIntegration: true,
      chatConnection: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  return links.map(mapTrackedLinkRow);
}

export async function createTrackedLink(scope: AdPulseTenantScope, input: {
  telegramChatConnectionId: string;
  destinationType: 'channel' | 'bot' | 'external';
  destinationUrl?: string | null;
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
}): Promise<TelegramTrackedLinkItemResponse> {
  const { userId, workspaceId } = scope;
  const integration = await getOrCreateIntegration(scope);

  const connection = await prisma.telegramChatConnection.findFirst({
    where: {
      id: input.telegramChatConnectionId,
      userId,
      workspaceId,
      isActive: true,
    },
  });

  if (!connection) {
    throw new NotFoundError('Telegram destination not found');
  }

  if (input.destinationType === 'channel' && connection.chatType === 'BOT') {
    throw new BadRequestError('Select a connected channel for channel invite links');
  }

  if (input.destinationType === 'bot' && connection.chatType !== 'BOT') {
    throw new BadRequestError('Select the connected bot destination for bot start links');
  }

  const externalDestinationUrl = input.destinationType === 'external'
    ? normalizeExternalRedirectUrl(input.destinationUrl)
    : null;

  const linkId = randomUUID();
  let inviteLinkUrl: string | null = null;
  let inviteLinkHash: string | null = null;

  if (input.destinationType === 'channel') {
    const botContext = await resolveChannelTrackerBotContext();
    await ensureChannelTrackerWebhookConfigured(botContext);
    const inviteLink = await botContext.client.createChatInviteLink(connection.telegramChatId, {
      name: buildInviteLinkName(linkId),
    });
    inviteLinkUrl = inviteLink.invite_link;
    inviteLinkHash = extractTelegramInviteHash(inviteLink.invite_link);
  }

  const created = await prisma.telegramTrackedLink.create({
    data: {
      id: linkId,
      userId,
      workspaceId,
      telegramIntegrationId: integration.id,
      telegramChatConnectionId: connection.id,
      telegramChatId: connection.telegramChatId,
      inviteLinkHash,
      inviteLinkUrl,
      destinationUrl: externalDestinationUrl,
      source: sanitizeOptionalText(input.source),
      medium: sanitizeOptionalText(input.medium),
      campaign: sanitizeOptionalText(input.campaign),
      content: sanitizeOptionalText(input.content),
      term: sanitizeOptionalText(input.term),
      adPlatform: normalizeAdPlatformValue(sanitizeOptionalText(input.adPlatform)),
      adAccountId: sanitizeOptionalText(input.adAccountId),
      campaignId: sanitizeOptionalText(input.campaignId),
      adSetId: sanitizeOptionalText(input.adSetId),
      adId: sanitizeOptionalText(input.adId),
      destinationType: input.destinationType === 'channel' ? 'CHANNEL' : input.destinationType === 'bot' ? 'BOT' : 'EXTERNAL',
    },
    include: {
      telegramIntegration: true,
      chatConnection: true,
    },
  });

  logger.info('telegram_tracked_link_created', {
    userId,
    trackedLinkId: created.id,
    destinationType: created.destinationType,
    telegramChatId: created.telegramChatId,
  });

  return mapTrackedLinkRow(created);
}

export async function updateTrackedLink(scope: AdPulseTenantScope, linkId: string, input: {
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
  destinationUrl?: string | null;
  isActive?: boolean;
}): Promise<TelegramTrackedLinkItemResponse> {
  const { userId, workspaceId } = scope;
  const existing = await prisma.telegramTrackedLink.findFirst({
    where: { id: linkId, userId, workspaceId },
    include: {
      telegramIntegration: true,
      chatConnection: true,
    },
  });

  if (!existing) {
    throw new NotFoundError('Tracked Telegram link not found');
  }

  const externalDestinationUrl = existing.destinationType === 'EXTERNAL' && input.destinationUrl !== undefined
    ? normalizeExternalRedirectUrl(input.destinationUrl)
    : undefined;

  const updated = await prisma.telegramTrackedLink.update({
    where: { id: existing.id },
    data: {
      source: input.source !== undefined ? sanitizeOptionalText(input.source) : undefined,
      medium: input.medium !== undefined ? sanitizeOptionalText(input.medium) : undefined,
      campaign: input.campaign !== undefined ? sanitizeOptionalText(input.campaign) : undefined,
      content: input.content !== undefined ? sanitizeOptionalText(input.content) : undefined,
      term: input.term !== undefined ? sanitizeOptionalText(input.term) : undefined,
      adPlatform: input.adPlatform !== undefined ? normalizeAdPlatformValue(sanitizeOptionalText(input.adPlatform)) : undefined,
      adAccountId: input.adAccountId !== undefined ? sanitizeOptionalText(input.adAccountId) : undefined,
      campaignId: input.campaignId !== undefined ? sanitizeOptionalText(input.campaignId) : undefined,
      adSetId: input.adSetId !== undefined ? sanitizeOptionalText(input.adSetId) : undefined,
      adId: input.adId !== undefined ? sanitizeOptionalText(input.adId) : undefined,
      destinationUrl: externalDestinationUrl,
      isActive: input.isActive !== undefined ? input.isActive : undefined,
    },
    include: {
      telegramIntegration: true,
      chatConnection: true,
    },
  });

  logger.info('telegram_tracked_link_updated', {
    userId,
    trackedLinkId: updated.id,
    isActive: updated.isActive,
  });

  return mapTrackedLinkRow(updated);
}
