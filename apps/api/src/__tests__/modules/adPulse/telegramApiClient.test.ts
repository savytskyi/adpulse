const postMock = jest.fn();
const getMock = jest.fn();
const createMock = jest.fn(() => ({
  post: postMock,
  get: getMock,
}));
const isAxiosErrorMock = jest.fn((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
const mockAxiosErrorClass = class MockAxiosError extends Error {};

jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: createMock,
    isAxiosError: isAxiosErrorMock,
  },
  create: createMock,
  isAxiosError: isAxiosErrorMock,
  AxiosError: mockAxiosErrorClass,
}));

import {
  isRetryableTelegramError,
  isTelegramAccessError,
  isTelegramNotFoundError,
  mapTelegramApiError,
  TelegramApiClient,
  TelegramApiError,
} from '../../../modules/adPulse/telegram/telegramApiClient';

describe('TelegramApiClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    postMock.mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        result: true,
      },
    });
    getMock.mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        result: {
          url: 'https://example.com/webhook',
          pending_update_count: 0,
        },
      },
    });
  });

  it('subscribes callback queries when configuring Telegram webhooks', async () => {
    const client = new TelegramApiClient('bot-token');

    await client.setWebhook({
      url: 'https://example.com/api/integrations/telegram/customer-bot/webhook/workspace-1',
      secretToken: 'secret-token',
    });

    expect(postMock).toHaveBeenCalledWith('/setWebhook', {
      url: 'https://example.com/api/integrations/telegram/customer-bot/webhook/workspace-1',
      secret_token: 'secret-token',
      allowed_updates: ['chat_member', 'chat_join_request', 'message', 'callback_query', 'my_chat_member'],
    }, { signal: expect.any(AbortSignal) });
    expect(createMock).toHaveBeenCalledWith({
      baseURL: 'https://api.telegram.org/botbot-token',
      timeout: 15000,
    });
  });

  it('uses GET for read-only Telegram endpoints and returns the API result', async () => {
    const client = new TelegramApiClient('bot-token');

    await expect(client.getWebhookInfo()).resolves.toEqual({
      url: 'https://example.com/webhook',
      pending_update_count: 0,
    });

    expect(getMock).toHaveBeenCalledWith('/getWebhookInfo', { signal: expect.any(AbortSignal) });
    expect(postMock).not.toHaveBeenCalled();
  });

  it('omits optional payload fields when they are not provided', async () => {
    const client = new TelegramApiClient('bot-token');

    await client.createChatInviteLink('@channel');

    expect(postMock).toHaveBeenCalledWith('/createChatInviteLink', {
      chat_id: '@channel',
    }, { signal: expect.any(AbortSignal) });
  });

  it('raises TelegramApiError with provider status and retry metadata from unsuccessful Telegram responses', async () => {
    postMock.mockResolvedValueOnce({
      status: 429,
      data: {
        ok: false,
        description: 'Too Many Requests: retry after 30',
        error_code: 429,
        parameters: { retry_after: 30 },
      },
    });
    const client = new TelegramApiClient('bot-token');

    await expect(client.sendMessage('@channel', 'Hello')).rejects.toMatchObject({
      name: 'TelegramApiError',
      message: 'Too Many Requests: retry after 30',
      statusCode: 429,
      telegramCode: 429,
      retryAfterSeconds: 30,
    });
  });

  it('treats missing result payloads as failed Telegram responses', async () => {
    getMock.mockResolvedValueOnce({
      status: 200,
      data: {
        ok: true,
      },
    });
    const client = new TelegramApiClient('bot-token');

    await expect(client.getMe()).rejects.toMatchObject({
      name: 'TelegramApiError',
      message: 'Telegram getMe failed',
      statusCode: 200,
      telegramCode: null,
      retryAfterSeconds: null,
    });
  });

  it('normalizes Axios failures into TelegramApiError instances', async () => {
    const providerError = Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: {
        status: 403,
        data: {
          ok: false,
          description: 'Forbidden: bot is not a member of the channel chat',
          error_code: 403,
        },
      },
    });
    getMock.mockRejectedValueOnce(providerError);
    const client = new TelegramApiClient('bot-token');

    await expect(client.getMe()).rejects.toMatchObject({
      name: 'TelegramApiError',
      message: 'Forbidden: bot is not a member of the channel chat',
      statusCode: 403,
      telegramCode: 403,
      retryAfterSeconds: null,
    });
    expect(isAxiosErrorMock).toHaveBeenCalledWith(providerError);
  });

  it('maps common Telegram failures to stable product error categories', () => {
    expect(mapTelegramApiError(new TelegramApiError('Bad Request: chat not found'))).toBe('invalid_channel_username');
    expect(mapTelegramApiError(new TelegramApiError('Forbidden: bot is not a member of the channel chat'))).toBe('bot_not_admin');
    expect(mapTelegramApiError(new TelegramApiError('Forbidden: chat not accessible'))).toBe('private_channel_not_accessible');
    expect(mapTelegramApiError(new Error('socket hang up'))).toBe('telegram_api_error');
    expect(isTelegramNotFoundError(new TelegramApiError('username not found'))).toBe(true);
    expect(isTelegramAccessError(new TelegramApiError('not enough rights to send text messages'))).toBe(true);
  });

  it('classifies retryable Telegram failures without retrying permanent user errors', () => {
    expect(isRetryableTelegramError(new TelegramApiError('Server error', { statusCode: 502 }))).toBe(true);
    expect(isRetryableTelegramError(new TelegramApiError('Rate limited', { statusCode: 429, retryAfterSeconds: 15 }))).toBe(true);
    expect(isRetryableTelegramError(new TelegramApiError('Bad request', { statusCode: 400 }))).toBe(false);
    expect(isRetryableTelegramError(new mockAxiosErrorClass('Network failure'))).toBe(true);
  });
});
