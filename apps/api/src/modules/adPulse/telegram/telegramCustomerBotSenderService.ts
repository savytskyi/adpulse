import prisma from '../../../lib/database';
import { ForbiddenError } from '../../../middleware/errorHandler';
import { telegramChatTypeDbToSlug, type TelegramChatTypeSlug } from './telegramTrackingTypes';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

export const TELEGRAM_CUSTOMER_BOT_SENDER_DISABLED_MESSAGE = 'Customer-owned Telegram bot sending is disabled for security reasons.';

function mapSettings(
  sender: {
    botUsername: string;
    targetChatId: string;
    targetChatUsername: string | null;
    targetChatTitle: string;
    targetChatType: 'CHANNEL' | 'SUPERGROUP' | 'BOT';
    connectedAt: Date;
    lastSentAt: Date | null;
  } | null,
) {
  return {
    provider: 'telegram' as const,
    botUsername: sender?.botUsername || null,
    targetChatId: sender?.targetChatId || null,
    targetChatUsername: sender?.targetChatUsername || null,
    targetChatTitle: sender?.targetChatTitle || null,
    targetChatType: sender ? telegramChatTypeDbToSlug[sender.targetChatType] as TelegramChatTypeSlug : null,
    connectedAt: sender?.connectedAt.toISOString() || null,
    lastSentAt: sender?.lastSentAt?.toISOString() || null,
  };
}

export class TelegramCustomerBotSenderService {
  async getSettings(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    const sender = await prisma.telegramCustomerBotSender.findFirst({
      where: { userId, workspaceId },
    });

    return mapSettings(sender);
  }

  async updateSettings(_scope: AdPulseTenantScope, _input: { botToken?: string | null; chatUsername?: string | null }) {
    throw new ForbiddenError(TELEGRAM_CUSTOMER_BOT_SENDER_DISABLED_MESSAGE);
  }

  async sendTestMessage(_scope: AdPulseTenantScope) {
    throw new ForbiddenError(TELEGRAM_CUSTOMER_BOT_SENDER_DISABLED_MESSAGE);
  }

  async disconnect(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    const sender = await prisma.telegramCustomerBotSender.findFirst({
      where: { userId, workspaceId },
      select: { id: true },
    });

    if (sender) {
      await prisma.telegramCustomerBotSender.delete({
        where: { id: sender.id },
      });
    }

    return this.getSettings(scope);
  }
}

export const telegramCustomerBotSenderService = new TelegramCustomerBotSenderService();
