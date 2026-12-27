import { awaitProviderRequest, getProviderSignal } from '../../../lib/providerRequests';
import axios, { AxiosError } from 'axios';

type TelegramApiResponse<T> = {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
  };
};

export interface TelegramMeResult {
  id: number;
  is_bot: boolean;
  username?: string;
  first_name?: string;
}

export interface TelegramChatResult {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
}

export interface TelegramChatMemberResult {
  status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
  can_invite_users?: boolean;
  can_post_messages?: boolean;
  can_send_messages?: boolean;
}

export interface TelegramWebhookInfoResult {
  url: string;
  pending_update_count: number;
  last_error_date?: number;
  last_error_message?: string;
}

export interface TelegramInviteLinkResult {
  invite_link: string;
  creator?: { id: number };
  creates_join_request?: boolean;
  is_primary?: boolean;
  is_revoked?: boolean;
  name?: string;
}

export class TelegramApiError extends Error {
  readonly statusCode: number;

  readonly telegramCode: number | null;

  readonly retryAfterSeconds: number | null;

  constructor(message: string, options: { statusCode?: number; telegramCode?: number | null; retryAfterSeconds?: number | null } = {}) {
    super(message);
    this.name = 'TelegramApiError';
    this.statusCode = options.statusCode || 502;
    this.telegramCode = options.telegramCode ?? null;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

function buildTelegramApiError(error: unknown) {
  if (error instanceof TelegramApiError) {
    return error;
  }

  if (axios.isAxiosError(error)) {
    const responseData = error.response?.data as TelegramApiResponse<unknown> | undefined;
    return new TelegramApiError(
      responseData?.description || error.message || 'Telegram API request failed',
      {
        statusCode: error.response?.status || 502,
        telegramCode: responseData?.error_code ?? null,
        retryAfterSeconds: responseData?.parameters?.retry_after ?? null,
      },
    );
  }

  return new TelegramApiError(error instanceof Error ? error.message : 'Telegram API request failed');
}

export class TelegramApiClient {
  private readonly http = axios.create({
    baseURL: `https://api.telegram.org/bot${this.botToken}`,
    timeout: 15000,
  });

  constructor(private readonly botToken: string) {}

  async setWebhook(input: { url: string; secretToken?: string | null }) {
    return this.request<boolean>('setWebhook', {
      url: input.url,
      ...(input.secretToken ? { secret_token: input.secretToken } : {}),
      allowed_updates: ['chat_member', 'chat_join_request', 'message', 'callback_query', 'my_chat_member'],
    });
  }

  async getWebhookInfo() {
    return this.request<TelegramWebhookInfoResult>('getWebhookInfo');
  }

  async getMe() {
    return this.request<TelegramMeResult>('getMe');
  }

  async getChat(chatId: string | number) {
    return this.request<TelegramChatResult>('getChat', { chat_id: chatId });
  }

  async getChatMember(chatId: string | number, userId: string | number) {
    return this.request<TelegramChatMemberResult>('getChatMember', { chat_id: chatId, user_id: userId });
  }

  async getChatMemberCount(chatId: string | number) {
    return this.request<number>('getChatMemberCount', { chat_id: chatId });
  }

  async createChatInviteLink(chatId: string | number, input: { name?: string } = {}) {
    return this.request<TelegramInviteLinkResult>('createChatInviteLink', {
      chat_id: chatId,
      ...(input.name ? { name: input.name } : {}),
    });
  }

  async revokeChatInviteLink(chatId: string | number, inviteLink: string) {
    return this.request<TelegramInviteLinkResult>('revokeChatInviteLink', {
      chat_id: chatId,
      invite_link: inviteLink,
    });
  }

  async sendMessage(chatId: string | number, text: string, options: { replyMarkup?: unknown } = {}) {
    return this.request('sendMessage', {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
    });
  }

  async answerCallbackQuery(callbackQueryId: string, text: string) {
    return this.request('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text,
    });
  }

  private async request<T>(method: string, payload?: Record<string, unknown>) {
    try {
      const parent = getProviderSignal();
      const timeout = AbortSignal.timeout(15_000);
      const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
      const response = await awaitProviderRequest(signal, () => payload
        ? this.http.post<TelegramApiResponse<T>>(`/${method}`, payload, { signal })
        : this.http.get<TelegramApiResponse<T>>(`/${method}`, { signal }));
      const body = response.data;

      if (!body.ok || body.result === undefined) {
        throw new TelegramApiError(body.description || `Telegram ${method} failed`, {
          statusCode: response.status,
          telegramCode: body.error_code ?? null,
          retryAfterSeconds: body.parameters?.retry_after ?? null,
        });
      }

      return body.result;
    } catch (error) {
      getProviderSignal()?.throwIfAborted();
      throw buildTelegramApiError(error);
    }
  }
}

export function mapTelegramApiError(error: unknown) {
  const mapped = buildTelegramApiError(error);
  const lowerMessage = mapped.message.toLowerCase();

  if (lowerMessage.includes('chat not found') || lowerMessage.includes('username not found')) {
    return 'invalid_channel_username';
  }

  if (lowerMessage.includes('bot is not a member') || lowerMessage.includes('not enough rights') || lowerMessage.includes('have no rights')) {
    return 'bot_not_admin';
  }

  if (lowerMessage.includes('forbidden') || lowerMessage.includes('chat not accessible')) {
    return 'private_channel_not_accessible';
  }

  return 'telegram_api_error';
}

export function isTelegramNotFoundError(error: unknown) {
  return mapTelegramApiError(error) === 'invalid_channel_username';
}

export function isTelegramAccessError(error: unknown) {
  const mapped = mapTelegramApiError(error);
  return mapped === 'bot_not_admin' || mapped === 'private_channel_not_accessible';
}

export function isRetryableTelegramError(error: unknown) {
  if (!(error instanceof TelegramApiError)) {
    return error instanceof AxiosError;
  }

  return error.statusCode >= 500 || Boolean(error.retryAfterSeconds);
}
