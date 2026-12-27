import { BadRequestError } from '../../../middleware/errorHandler';
import { TelegramApiClient } from './telegramApiClient';
import { buildTelegramChannelTrackerWebhookUrl } from './telegramTrackingUtils';
import {
  getConfiguredTelegramChannelTrackerBotToken,
  getConfiguredTelegramChannelTrackerBotUsername,
} from '../providers/telegramBots';

export type ResolvedBotContext = {
  botKey: string;
  botToken: string;
  botUsername: string;
  userId: string | null;
  workspaceId: string | null;
  integrationId: string | null;
  client: TelegramApiClient;
};

export async function resolveChannelTrackerBotContext(): Promise<ResolvedBotContext> {
  const botToken = getConfiguredTelegramChannelTrackerBotToken();
  if (!botToken) {
    throw new BadRequestError('Telegram channel tracker bot is not configured on the backend yet');
  }

  return {
    botKey: 'channel_tracker',
    botToken,
    botUsername: getConfiguredTelegramChannelTrackerBotUsername(),
    userId: null,
    workspaceId: null,
    integrationId: null,
    client: new TelegramApiClient(botToken),
  } satisfies ResolvedBotContext;
}

export async function ensureChannelTrackerWebhookConfigured(botContext: ResolvedBotContext) {
  const webhookSecret = process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN?.trim()
    || process.env.TELEGRAM_WEBHOOK_SECRET_TOKEN?.trim()
    || null;
  const expectedUrl = buildTelegramChannelTrackerWebhookUrl();

  try {
    const info = await botContext.client.getWebhookInfo();
    if (info.url !== expectedUrl) {
      await botContext.client.setWebhook({
        url: expectedUrl,
        secretToken: webhookSecret,
      });
    }
  } catch (error) {
    throw new BadRequestError('Telegram channel tracker webhook could not be configured right now');
  }
}
