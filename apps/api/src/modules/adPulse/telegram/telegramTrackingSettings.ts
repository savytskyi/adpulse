import { randomBytes } from 'node:crypto';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { mapTelegramApiError } from './telegramApiClient';
import {
  telegramChatTypeDbToSlug,
  telegramConnectionMethodDbToSlug,
  type TelegramSettingsResponse,
} from './telegramTrackingTypes';
import {
  buildTelegramCustomerBotForwardingUrl,
  sanitizeOptionalText,
  toNullableJson,
} from './telegramTrackingUtils';
import {
  getConfiguredTelegramChannelTrackerBotUsername,
  isValidTelegramUsername,
  normalizeTelegramUsername,
} from '../providers/telegramBots';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { requireStoredWorkspaceId } from './telegramTrackingScope';
import {
  mergeTelegramIntegrationMetadata,
  getOrCreateIntegration,
  getCustomerBotForwardingSecret,
  hasCustomerBotConfigured,
} from './telegramTrackingIntegration';
import { resolveChannelTrackerBotContext, ensureChannelTrackerWebhookConfigured } from './telegramChannelTracker';

type TelegramSettingsUpdateInput = {
  botUsername?: string | null;
};

function generateTelegramForwardingSecret() {
  return randomBytes(24).toString('hex');
}

function buildCustomerBotSyntheticChatId(botUsername: string) {
  return `bot:${botUsername.toLowerCase()}`;
}

function getTelegramConfigErrorMessage(error: unknown, botUsername: string) {
  const mappedError = mapTelegramApiError(error);

  if (mappedError === 'invalid_channel_username') {
    return 'Invalid channel username. Enter the public @channelusername and try again.';
  }

  if (mappedError === 'private_channel_not_accessible') {
    return `Private channel not accessible yet. Add @${botUsername} as channel admin first, then retry.`;
  }

  if (mappedError === 'bot_not_admin') {
    return `Bot not admin. Add @${botUsername} as an admin with invite-link permission, then retry.`;
  }

  return 'Telegram request failed';
}

export class TelegramTrackingSettings {
  async getSettings(scope: AdPulseTenantScope, options: { revealCustomerBotForwardingSecret?: boolean } = {}): Promise<TelegramSettingsResponse> {
    const { userId, workspaceId } = scope;
    const integration = await prisma.telegramIntegration.findUnique({ where: { workspaceId } });
    const hasCustomerBot = integration ? hasCustomerBotConfigured(integration) : false;

    const connections = await prisma.telegramChatConnection.findMany({
      where: { userId, workspaceId, isActive: true },
      orderBy: [
        { chatType: 'asc' },
        { telegramChatTitle: 'asc' },
      ],
    });

    const visibleConnections = hasCustomerBot
      ? connections
      : connections.filter((connection) => connection.chatType !== 'BOT');

    return {
      provider: 'telegram',
      customerBotUsername: integration && hasCustomerBot ? sanitizeOptionalText(integration.botUsername) : null,
      customerBotForwardingStatus: hasCustomerBot ? 'configured' : 'not_configured',
      customerBotConfiguredAt: integration && hasCustomerBot ? integration.connectedAt?.toISOString() || null : null,
      customerBotForwardingUrl: integration ? buildTelegramCustomerBotForwardingUrl(integration.webhookKey) : '',
      customerBotForwardingSecret: integration && hasCustomerBot && options.revealCustomerBotForwardingSecret ? getCustomerBotForwardingSecret(integration) : null,
      channelTrackerBotUsername: getConfiguredTelegramChannelTrackerBotUsername() || null,
      channels: visibleConnections.map((connection) => ({
        id: connection.id,
        telegramChatId: connection.telegramChatId,
        telegramChatUsername: connection.telegramChatUsername || null,
        telegramChatTitle: connection.telegramChatTitle,
        chatType: telegramChatTypeDbToSlug[connection.chatType],
        isActive: connection.isActive,
        connectionMethod: telegramConnectionMethodDbToSlug[connection.connectionMethod],
        createdAt: connection.createdAt.toISOString(),
        updatedAt: connection.updatedAt.toISOString(),
      })),
    };
  }

  async updateSettings(scope: AdPulseTenantScope, input: TelegramSettingsUpdateInput): Promise<TelegramSettingsResponse> {
    const { userId } = scope;
    const integration = await getOrCreateIntegration(scope);
    const connectedAt = integration.connectedAt || new Date();

    const normalizedUsername = normalizeTelegramUsername(input.botUsername || '');
    if (!isValidTelegramUsername(normalizedUsername)) {
      throw new BadRequestError('Enter a valid public @botusername');
    }

    const botUsername = normalizedUsername.slice(1);
    const nextForwardingSecret = getCustomerBotForwardingSecret(integration) || generateTelegramForwardingSecret();

    const persistedIntegration = await prisma.telegramIntegration.update({
      where: { id: integration.id },
      data: {
        mode: 'SHARED_BOT',
        encryptedBotToken: null,
        botUsername,
        connectedAt,
        webhookStatus: 'CONFIGURED',
        metadata: mergeTelegramIntegrationMetadata(integration.metadata, {
          encryptedForwardingSecret: tokenEncryptionService.encrypt(nextForwardingSecret),
        }),
      },
    });

    await this.ensureCustomerBotConnection(persistedIntegration);

    logger.info('telegram_tracking_settings_updated', {
      userId,
      botUsername,
    });

    return this.getSettings(scope, { revealCustomerBotForwardingSecret: true });
  }

  async connectChannel(scope: AdPulseTenantScope, input: { channelUsername: string }) {
    const { userId, workspaceId } = scope;
    const integration = await getOrCreateIntegration(scope);
    const botContext = await resolveChannelTrackerBotContext();

    await ensureChannelTrackerWebhookConfigured(botContext);

    const normalizedUsername = normalizeTelegramUsername(input.channelUsername);
    if (!isValidTelegramUsername(normalizedUsername)) {
      throw new BadRequestError('Enter a valid public @channelusername');
    }

    try {
      const [chat, me] = await Promise.all([
        botContext.client.getChat(normalizedUsername),
        botContext.client.getMe(),
      ]);

      if (chat.type !== 'channel' && chat.type !== 'supergroup') {
        throw new BadRequestError('Only Telegram channels and supergroups are supported right now');
      }

      const membership = await botContext.client.getChatMember(chat.id, me.id);
      if (membership.status !== 'administrator' && membership.status !== 'creator') {
        throw new BadRequestError(`Bot not admin. Add @${botContext.botUsername} as an admin with invite-link permission, then retry.`);
      }

      if (membership.status === 'administrator' && membership.can_invite_users === false) {
        throw new BadRequestError('Missing invite-link permission. Allow the bot to create invite links and try again.');
      }

      const existingWorkspaceConnections = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "TelegramChatConnection"
        WHERE "telegramChatId" = ${String(chat.id)}
          AND "workspaceId" <> ${workspaceId}
          AND "isActive" = true
        LIMIT 1
      `;
      const existingWorkspaceConnection = existingWorkspaceConnections[0] || null;

      if (existingWorkspaceConnection) {
        throw new BadRequestError('This Telegram channel is already connected to another workspace');
      }

      await prisma.telegramChatConnection.upsert({
        where: {
          workspaceId_telegramChatId: {
            workspaceId: requireStoredWorkspaceId(integration.workspaceId),
            telegramChatId: String(chat.id),
          },
        },
        update: {
          telegramChatUsername: chat.username || null,
          telegramChatTitle: chat.title || normalizedUsername,
          chatType: chat.type === 'channel' ? 'CHANNEL' : 'SUPERGROUP',
          isActive: true,
          connectionMethod: 'USERNAME',
          metadata: toNullableJson({
            botStatus: membership.status,
            canInviteUsers: membership.can_invite_users ?? true,
          }),
        },
        create: {
          userId,
          workspaceId: requireStoredWorkspaceId(integration.workspaceId),
          telegramIntegrationId: integration.id,
          telegramChatId: String(chat.id),
          telegramChatUsername: chat.username || null,
          telegramChatTitle: chat.title || normalizedUsername,
          chatType: chat.type === 'channel' ? 'CHANNEL' : 'SUPERGROUP',
          isActive: true,
          connectionMethod: 'USERNAME',
          metadata: toNullableJson({
            botStatus: membership.status,
            canInviteUsers: membership.can_invite_users ?? true,
          }),
        },
      });

      logger.info('telegram_channel_connected', {
        userId,
        telegramChatId: String(chat.id),
        chatType: chat.type,
      });
    } catch (error) {
      if (error instanceof BadRequestError) {
        throw error;
      }

      throw new BadRequestError(getTelegramConfigErrorMessage(error, botContext.botUsername));
    }

    return this.getSettings(scope);
  }

  private async ensureCustomerBotConnection(integration: { id: string; userId: string; workspaceId: string | null; webhookKey: string; botUsername: string }) {
    try {
      const botUsername = sanitizeOptionalText(integration.botUsername);
      if (!botUsername) {
        return;
      }

      const botChatId = buildCustomerBotSyntheticChatId(botUsername);

      const botConnection = await prisma.telegramChatConnection.upsert({
        where: {
          workspaceId_telegramChatId: {
            workspaceId: requireStoredWorkspaceId(integration.workspaceId),
            telegramChatId: botChatId,
          },
        },
        update: {
          telegramChatUsername: botUsername || null,
          telegramChatTitle: `@${botUsername}`,
          chatType: 'BOT',
          isActive: true,
          connectionMethod: 'BOT_START',
        },
        create: {
          userId: integration.userId,
          workspaceId: requireStoredWorkspaceId(integration.workspaceId),
          telegramIntegrationId: integration.id,
          telegramChatId: botChatId,
          telegramChatUsername: botUsername || null,
          telegramChatTitle: `@${botUsername}`,
          chatType: 'BOT',
          isActive: true,
          connectionMethod: 'BOT_START',
        },
      });

      await prisma.telegramChatConnection.updateMany({
        where: {
          userId: integration.userId,
          workspaceId: requireStoredWorkspaceId(integration.workspaceId),
          telegramIntegrationId: integration.id,
          chatType: 'BOT',
          telegramChatId: { not: botChatId },
          isActive: true,
        },
        data: {
          isActive: false,
        },
      });

      await prisma.telegramTrackedLink.updateMany({
        where: {
          workspaceId: requireStoredWorkspaceId(integration.workspaceId),
          telegramIntegrationId: integration.id,
          destinationType: 'BOT',
          telegramChatConnectionId: { not: botConnection.id },
        },
        data: {
          telegramChatConnectionId: botConnection.id,
          telegramChatId: botChatId,
        },
      });
    } catch (error) {
      logger.warn('telegram_bot_connection_sync_failed', {
        userId: integration.userId,
        message: error instanceof Error ? error.message : 'Unknown Telegram bot sync error',
      });
    }
  }
}
