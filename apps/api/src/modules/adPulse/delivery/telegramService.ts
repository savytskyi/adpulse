import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { ReportDeliveryAmbiguousError, ReportDeliveryRejectedError } from './scheduledReportDelivery';
import { providerAxios as axios } from '../../../lib/providerRequests';
import { randomUUID } from 'crypto';
import prisma from '../../../lib/database';
import { BadRequestError, NotFoundError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import { syncTelegramDeliveryPreference } from './deliveryChannels';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { type AdPulseTenantScope, resolveTenantWorkspaceScope, tenantCreate } from '../workspace/workspaceTenant';
import {
  getConfiguredTelegramReporterBotToken,
  getConfiguredTelegramReporterBotUsername,
  isTelegramDeliveryConfigured,
} from '../providers/telegramBots';
import { type ReportPeriodSlug } from '../types';

interface TelegramWebhookPayload {
  update_id?: number;
  message?: {
    date?: number;
    chat?: { id?: number };
    from?: { id?: number };
    text?: string;
  };
  callback_query?: {
    id?: string;
    data?: string;
    message?: {
      chat?: { id?: number };
    };
  };
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    chat?: { id?: number };
    from?: { id?: number };
    text?: string;
  };
}

type TrackedLinkStartContext = {
  id: string;
  source: string | null;
  campaign: string | null;
};

interface TelegramReplyMarkup {
  inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
}

interface TelegramWebhookOptions {
  onManualReportRequest?: (input: { userId: string; workspaceId: string; reportPeriod: ReportPeriodSlug }) => Promise<void>;
}

function extractStartToken(messageText: string): string {
  const match = messageText.match(/^\/start(?:@\w+)?\s+(.+)$/);
  return match?.[1]?.trim() || '';
}

function isStartCommand(messageText: string): boolean {
  return /^\/start(?:@\w+)?$/.test(messageText.trim());
}

function extractEmailAddress(text: string): string | null {
  const match = text.match(/([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63})/i);
  return match?.[1]?.trim() || null;
}

const TELEGRAM_MESSAGE_LIMIT = 4000;

function buildTelegramReportButtons(workspaceId: string): TelegramReplyMarkup {
  return {
    inline_keyboard: [[
      { text: 'Send report (1d)', callback_data: `report:${workspaceId}:yesterday` },
      { text: 'Send report (1w)', callback_data: `report:${workspaceId}:last7Days` },
    ]],
  };
}

function parseManualReportRequest(data?: string): { workspaceId: string | null; reportPeriod: ReportPeriodSlug } | null {
  if (data === 'report:yesterday') {
    return { workspaceId: null, reportPeriod: 'yesterday' };
  }

  if (data === 'report:last7Days') {
    return { workspaceId: null, reportPeriod: 'last7Days' };
  }

  const match = data?.match(/^report:([^:]+):(yesterday|last7Days)$/);
  if (match) {
    return { workspaceId: match[1], reportPeriod: match[2] as ReportPeriodSlug };
  }

  return null;
}

function formatManualReportLabel(reportPeriod: ReportPeriodSlug): string {
  return reportPeriod === 'yesterday' ? '1d' : reportPeriod === 'last7Days' ? '1w' : reportPeriod;
}

function sanitizeTelegramText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitTelegramMessage(text: string): string[] {
  const sanitized = sanitizeTelegramText(text);
  if (sanitized.length <= TELEGRAM_MESSAGE_LIMIT) {
    return [sanitized];
  }

  const chunks: string[] = [];
  let remaining = sanitized;

  while (remaining.length > TELEGRAM_MESSAGE_LIMIT) {
    const slice = remaining.slice(0, TELEGRAM_MESSAGE_LIMIT);
    const splitIndex = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf(' '));
    const boundary = splitIndex > TELEGRAM_MESSAGE_LIMIT * 0.6 ? splitIndex : TELEGRAM_MESSAGE_LIMIT;
    chunks.push(remaining.slice(0, boundary).trim());
    remaining = remaining.slice(boundary).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }

  return chunks;
}

export class TelegramService {
  private get botToken(): string {
    return getConfiguredTelegramReporterBotToken();
  }

  private get botUsername(): string {
    return getConfiguredTelegramReporterBotUsername();
  }

  async getStatus(scope: AdPulseTenantScope) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    await this.syncPendingConnection(resolvedScope);

    const channel = await prisma.notificationChannel.findUnique({
      where: {
        workspaceId_type: {
          workspaceId: resolvedScope.workspaceId,
          type: 'TELEGRAM',
        },
      },
    });

    return {
      connected: Boolean(channel?.address && channel?.status === 'CONNECTED'),
      enabled: Boolean(channel?.isEnabled),
      chatId: channel?.address || null,
    };
  }

  async createConnectLink(scope: AdPulseTenantScope) {
    // The link carries a sign-in token, so it may only lead to the bot of this installation.
    if (!isTelegramDeliveryConfigured()) {
      throw new BadRequestError('Telegram delivery is not set up on this server. Ask your operator to configure the report bot.');
    }

    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const verificationToken = randomUUID();
    const verificationExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const channel = await prisma.notificationChannel.upsert({
      where: {
        workspaceId_type: {
          workspaceId: resolvedScope.workspaceId,
          type: 'TELEGRAM',
        },
      },
      update: {
        verificationToken,
        verificationExpiresAt,
        status: 'PENDING',
      },
      create: {
        ...tenantCreate(resolvedScope),
        type: 'TELEGRAM',
        status: 'PENDING',
        verificationToken,
        verificationExpiresAt,
      },
    });

    return {
      deepLink: `https://t.me/${this.botUsername}?start=${verificationToken}`,
      status: channel.address ? 'connected' : 'pending',
    } as const;
  }

  async setEnabled(scope: AdPulseTenantScope, isEnabled: boolean) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    await this.syncPendingConnection(resolvedScope);

    const updated = await syncTelegramDeliveryPreference(resolvedScope, isEnabled);
    if (!updated) throw new NotFoundError('Telegram is not connected');
    return updated;
  }

  async handleWebhook(payload: TelegramWebhookPayload, options: TelegramWebhookOptions = {}) {
    const callbackHandled = await this.handleCallbackQuery(payload, options);
    if (callbackHandled) {
      return callbackHandled;
    }

    const messageText = payload.message?.text?.trim() || '';
    const chatId = payload.message?.chat?.id;
    const telegramUserId = payload.message?.from?.id ? String(payload.message.from.id) : null;
    const token = extractStartToken(messageText);

    if (token && chatId) {
      const channel = await prisma.notificationChannel.findUnique({
        where: { verificationToken: token },
      });

      if (!channel || !channel.verificationExpiresAt || channel.verificationExpiresAt < new Date()) {
        const trackedLink = await prisma.telegramTrackedLink.findFirst({
          where: {
            id: token,
            isActive: true,
          },
          select: {
            id: true,
            source: true,
            campaign: true,
          },
        });

        if (trackedLink) {
          return this.handleTrackedLinkStart(String(chatId), trackedLink);
        }

        await this.sendMessage(
          String(chatId),
          'That Telegram link is no longer active. Open a fresh AdPulse link and try again.',
        );
        return { handled: true };
      }

      return this.completeConnection(channel.id, channel.userId, channel.workspaceId, String(chatId), token);
    }

    if (chatId && isStartCommand(messageText)) {
      return this.handleStartCommand(String(chatId));
    }

    const email = extractEmailAddress(messageText);
    if (chatId && telegramUserId && email) {
      return this.handleCommunityIdentityCapture({
        chatId: String(chatId),
        telegramUserId,
        email,
        occurredAt: payload.message?.date ? new Date(payload.message.date * 1000) : new Date(),
        dedupeKey: payload.update_id
          ? `telegram:${payload.update_id}:identity_capture`
          : `telegram:${telegramUserId}:${Date.now()}:identity_capture`,
      });
    }

    return { handled: false };
  }

  async sendTestMessage(scope: AdPulseTenantScope) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    await this.syncPendingConnection(resolvedScope);

    const channel = await prisma.notificationChannel.findUnique({
      where: {
        workspaceId_type: {
          workspaceId: resolvedScope.workspaceId,
          type: 'TELEGRAM',
        },
      },
    });

    if (!channel?.address) {
      throw new BadRequestError('Connect Telegram before sending a test message');
    }

    const result = await this.sendMessage(channel.address, 'AdPulse test message: Telegram delivery is active.', {
      replyMarkup: buildTelegramReportButtons(resolvedScope.workspaceId),
    });
    // Without a bot token nothing leaves the server, so the test must not look like a success.
    if (result.simulated) {
      throw new BadRequestError('Telegram delivery is not configured on this server');
    }
    return { delivered: true };
  }

  async sendReport(scope: AdPulseTenantScope, message: string, options: { force?: boolean } = {}) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    await this.syncPendingConnection(resolvedScope);

    const channel = await prisma.notificationChannel.findUnique({
      where: {
        workspaceId_type: {
          workspaceId: resolvedScope.workspaceId,
          type: 'TELEGRAM',
        },
      },
    });

    if (!channel?.address || channel.status !== 'CONNECTED' || (!options.force && !channel.isEnabled)) {
      return { delivered: false };
    }

    const result = await this.sendMessage(channel.address, message, {
      replyMarkup: buildTelegramReportButtons(resolvedScope.workspaceId),
    });
    return { delivered: !result.simulated };
  }

  async sendNotification(scope: AdPulseTenantScope, message: string, options: { force?: boolean } = {}) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    await this.syncPendingConnection(resolvedScope);

    const channel = await prisma.notificationChannel.findUnique({
      where: {
        workspaceId_type: {
          workspaceId: resolvedScope.workspaceId,
          type: 'TELEGRAM',
        },
      },
    });

    if (!channel?.address || channel.status !== 'CONNECTED' || (!options.force && !channel.isEnabled)) {
      return { delivered: false };
    }

    const result = await this.sendMessage(channel.address, message);
    return { delivered: !result.simulated };
  }

  private async sendMessage(chatId: string, text: string, options: { replyMarkup?: TelegramReplyMarkup } = {}) {
    const chunks = splitTelegramMessage(text);

    if (!this.botToken) {
      logger.warn('telegram_send_simulated', { chatId, chunkCount: chunks.length });
      return { simulated: true };
    }

    for (const [index, chunk] of chunks.entries()) {
      try {
        const response = await axios.post<{ ok?: boolean }>(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
          chat_id: chatId,
          text: chunk,
          disable_web_page_preview: true,
          ...(options.replyMarkup && index === chunks.length - 1 ? { reply_markup: options.replyMarkup } : {}),
        });
        if (response.data?.ok === false) throw new ReportDeliveryRejectedError('Telegram rejected the message');
      } catch (error) {
        if (index > 0) throw new ReportDeliveryAmbiguousError('Telegram report delivery stopped after sending some chunks', { cause: error });
        throw error;
      }
    }

    logger.info('telegram_message_sent', { chatId, chunkCount: chunks.length, messageLength: text.length });

    return { simulated: false };
  }

  async syncPendingConnection(scope: AdPulseTenantScope) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = resolvedScope.userId;
    const workspaceId = resolvedScope.workspaceId;
    if (!this.botToken) {
      return { handled: false };
    }

    const pendingChannels = await prisma.notificationChannel.findMany({
      where: {
        userId,
        workspaceId,
        type: 'TELEGRAM',
        status: 'PENDING',
        verificationToken: { not: null },
        verificationExpiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        userId: true,
        workspaceId: true,
        verificationToken: true,
      },
    });

    if (pendingChannels.length === 0) {
      return { handled: false };
    }

    let updates: TelegramUpdate[] = [];

    try {
      const response = await axios.get<{ ok: boolean; result?: TelegramUpdate[] }>(
        `https://api.telegram.org/bot${this.botToken}/getUpdates`,
      );
      updates = Array.isArray(response.data.result) ? response.data.result : [];
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 409) {
        return { handled: false };
      }

      logger.warn('telegram_sync_pending_failed', { userId, workspaceId, error });
      return { handled: false };
    }

    const pendingByToken = new Map(
      pendingChannels.flatMap((channel) => (channel.verificationToken ? [[channel.verificationToken, channel] as const] : [])),
    );

    for (const update of updates) {
      const token = extractStartToken(update.message?.text || '');
      const chatId = update.message?.chat?.id;
      const channel = pendingByToken.get(token);

      if (!channel || !chatId) {
        continue;
      }

      logger.info('telegram_pending_connection_synced', { userId, workspaceId, updateId: update.update_id });
      return this.completeConnection(channel.id, channel.userId, channel.workspaceId, String(chatId), token);
    }

    return { handled: false };
  }

  private async completeConnection(channelId: string, userId: string, workspaceId: string, chatId: string, token: string) {
    const outcome = await workspaceTransaction(workspaceId, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`telegram-reporter-chat:${chatId}`}, 0))`;
      const pending = await tx.notificationChannel.findFirst({
        where: { id: channelId, verificationToken: token, verificationExpiresAt: { gt: new Date() } },
      });
      if (!pending) return 'stale';

      const other = await tx.notificationChannel.findFirst({
        where: { type: 'TELEGRAM', status: 'CONNECTED', address: chatId, workspaceId: { not: workspaceId } },
        select: { id: true },
      });
      if (other) return 'conflict';

      const updated = await tx.notificationChannel.updateMany({
        where: { id: channelId, verificationToken: token, verificationExpiresAt: { gt: new Date() } },
        data: {
          address: chatId,
          isEnabled: true,
          status: 'CONNECTED',
          verificationToken: null,
          verificationExpiresAt: null,
        },
      });
      return updated.count ? 'connected' : 'stale';
    });

    if (outcome === 'conflict') {
      logger.warn('telegram_reporter_chat_workspace_conflict', { workspaceId });
      await this.sendMessage(chatId, 'This Telegram chat is already connected to another AdPulse workspace. Disconnect it there before connecting it here.');
    }
    if (outcome !== 'connected') return { handled: true };

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const greetingName = user?.name?.trim() || 'there';
    await this.sendMessage(
      chatId,
      `Hi ${greetingName}. This message is from the AdPulse backend confirming that Telegram is now connected for your workspace. Daily reports and test messages will be sent here. You can also request an on-demand report with the buttons below.`,
      {
        replyMarkup: buildTelegramReportButtons(workspaceId),
      },
    );
    return { handled: true, userId, workspaceId };
  }

  private async resolveConnectedTelegramChannel(chatId: string, workspaceId?: string | null) {
    if (workspaceId) {
      const channel = await prisma.notificationChannel.findFirst({
        where: {
          type: 'TELEGRAM',
          status: 'CONNECTED',
          address: chatId,
          workspaceId,
        },
        select: { userId: true, workspaceId: true },
      });

      return { channel, ambiguous: false };
    }

    const channels = await prisma.notificationChannel.findMany({
      where: {
        type: 'TELEGRAM',
        status: 'CONNECTED',
        address: chatId,
      },
      select: { userId: true, workspaceId: true },
      take: 2,
    });

    return {
      channel: channels.length === 1 ? channels[0] : null,
      ambiguous: channels.length > 1,
    };
  }

  private async handleStartCommand(chatId: string) {
    const { channel, ambiguous } = await this.resolveConnectedTelegramChannel(chatId);

    if (ambiguous) {
      await this.sendMessage(chatId, 'This Telegram chat is connected to multiple workspaces. Use the latest report buttons from the workspace you want.');
      return { handled: true };
    }

    if (!channel) {
      await this.sendMessage(chatId, 'Connect Telegram from AdPulse settings first.');
      return { handled: true };
    }

    await this.sendMessage(chatId, 'AdPulse is connected. Use the buttons below to request a report anytime.', {
      replyMarkup: buildTelegramReportButtons(channel.workspaceId),
    });
    return { handled: true, userId: channel.userId, workspaceId: channel.workspaceId };
  }

  private async handleTrackedLinkStart(chatId: string, trackedLink: TrackedLinkStartContext) {
    const contextLabel = [trackedLink.source, trackedLink.campaign].filter(Boolean).join(' / ');
    const intro = contextLabel
      ? `You joined this AdPulse flow from ${contextLabel}.`
      : 'You joined this AdPulse flow.';

    await this.sendMessage(
      chatId,
      `${intro}\n\nReply with your email to help AdPulse connect future purchases back to this Telegram journey. This is optional.`,
    );

    return { handled: true };
  }

  private async handleCommunityIdentityCapture(input: {
    chatId: string;
    telegramUserId: string;
    email: string;
    occurredAt: Date;
    dedupeKey: string;
  }) {
    const inboundEvents = await prisma.telegramInboundEvent.findMany({
      where: {
        telegramUserId: input.telegramUserId,
        telegramChatId: input.chatId,
      },
      select: { userId: true, workspaceId: true },
      orderBy: { occurredAt: 'desc' },
      take: 5,
    });
    const workspaceKeys = new Set(inboundEvents.map((event) => `${event.userId}:${event.workspaceId}`));

    if (inboundEvents.length === 0) {
      return { handled: false };
    }

    if (workspaceKeys.size !== 1) {
      logger.warn('telegram_identity_capture_workspace_resolution_ambiguous', {
        chatId: input.chatId,
        telegramUserId: input.telegramUserId,
        workspaceCount: workspaceKeys.size,
      });
      return { handled: false };
    }

    const inboundEvent = inboundEvents[0];

    try {
      await adPulseEventStoreService.recordCommunityEvent({
        tenantId: inboundEvent.userId,
        workspaceId: inboundEvent.workspaceId,
        userId: inboundEvent.userId,
        email: input.email,
        telegramUserId: input.telegramUserId,
        occurredAt: input.occurredAt,
        eventType: 'identity_captured',
        sourceApp: 'express',
        sourcePlatform: 'telegram',
        externalSourceId: input.chatId,
        dedupeKey: input.dedupeKey,
        metadata: {
          captureMethod: 'telegram_message_email',
        },
      });
      await this.sendMessage(
        input.chatId,
        'Email saved. Future purchases with that email can now be connected back to this Telegram journey when AdPulse sees them.',
      );
    } catch (error) {
      logger.warn('telegram_identity_capture_failed', {
        telegramUserId: input.telegramUserId,
        error,
      });
      await this.sendMessage(
        input.chatId,
        'AdPulse could not save that email right now. Please try again in a moment.',
      );
    }

    return { handled: true };
  }

  private async handleCallbackQuery(payload: TelegramWebhookPayload, options: TelegramWebhookOptions) {
    const callbackId = payload.callback_query?.id;
    const chatId = payload.callback_query?.message?.chat?.id;
    const manualReportRequest = parseManualReportRequest(payload.callback_query?.data);

    if (!callbackId || !chatId || !manualReportRequest) {
      return null;
    }

    if (!manualReportRequest.workspaceId) {
      await this.answerCallbackQuery(callbackId, 'Use the latest workspace-specific report buttons from AdPulse.');
      return { handled: true };
    }

    const { channel, ambiguous } = await this.resolveConnectedTelegramChannel(
      String(chatId),
      manualReportRequest.workspaceId,
    );

    if (ambiguous) {
      await this.answerCallbackQuery(callbackId, 'This chat is connected to multiple workspaces. Use the latest workspace-specific report buttons.');
      return { handled: true };
    }

    if (!channel) {
      await this.answerCallbackQuery(callbackId, 'Connect Telegram from AdPulse first.');
      return { handled: true };
    }

    const { reportPeriod } = manualReportRequest;
    await this.answerCallbackQuery(callbackId, `Generating your ${formatManualReportLabel(reportPeriod)} report...`);

    if (!options.onManualReportRequest) {
      return { handled: true, userId: channel.userId, workspaceId: channel.workspaceId };
    }

    try {
      await options.onManualReportRequest({
        userId: channel.userId,
        workspaceId: channel.workspaceId,
        reportPeriod,
      });
      return { handled: true, userId: channel.userId, workspaceId: channel.workspaceId };
    } catch (error) {
      logger.warn('telegram_manual_report_failed', {
        userId: channel.userId,
        reportPeriod,
        error,
      });
      const message = error instanceof Error && error.message
        ? error.message
        : 'Could not generate the report right now. Please try again in a moment.';
      await this.sendMessage(
        String(chatId),
        `AdPulse could not generate that report.\n\n${sanitizeTelegramText(message)}`,
        { replyMarkup: buildTelegramReportButtons(channel.workspaceId) },
      );
      return { handled: true, userId: channel.userId, workspaceId: channel.workspaceId };
    }
  }

  private async answerCallbackQuery(callbackQueryId: string, text: string) {
    if (!this.botToken) {
      return;
    }

    await axios.post(`https://api.telegram.org/bot${this.botToken}/answerCallbackQuery`, {
      callback_query_id: callbackQueryId,
      text,
    });
  }
}

export { extractStartToken, sanitizeTelegramText, splitTelegramMessage, TELEGRAM_MESSAGE_LIMIT };
