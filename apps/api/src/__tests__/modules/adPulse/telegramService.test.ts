import { BadRequestError, NotFoundError } from '../../../middleware/errorHandler';
import { sanitizeTelegramText, splitTelegramMessage, TELEGRAM_MESSAGE_LIMIT, TelegramService } from '../../../modules/adPulse/delivery/telegramService';

jest.mock('axios', () => ({
  get: jest.fn(),
  post: jest.fn(),
}));

jest.mock('../../../lib/database', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  notificationChannel: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  telegramTrackedLink: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
  },
  telegramInboundEvent: {
    findMany: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
  workspace: {
    findFirst: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordCommunityEvent: jest.fn(),
  },
}));

import axios from 'axios';
import prisma from '../../../lib/database';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockRecordCommunityEvent = adPulseEventStoreService.recordCommunityEvent as jest.MockedFunction<typeof adPulseEventStoreService.recordCommunityEvent>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('TelegramService', () => {
  const originalBotToken = process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN;
  const originalBotUsername = process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME;

  beforeEach(() => {
    process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN = 'bot-token';
    process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME = 'adpulse_test_bot';
    jest.clearAllMocks();
    mockedAxios.get.mockResolvedValue({ data: { ok: true, result: [] } } as any);
    mockedAxios.post.mockResolvedValue({ data: { ok: true } } as any);
    mockedPrisma.$transaction.mockImplementation(((callback: (tx: typeof prisma) => unknown) => callback(prisma)) as typeof prisma.$transaction);
    mockedPrisma.notificationChannel.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue(null as any);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([] as any);
    mockedPrisma.notificationChannel.findFirst.mockResolvedValue(null as any);
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue(null as any);
    mockedPrisma.telegramTrackedLink.findUnique.mockResolvedValue(null as any);
    mockedPrisma.telegramInboundEvent.findMany.mockResolvedValue([] as any);
    mockedPrisma.user.findUnique.mockResolvedValue({ name: 'Ky' } as any);
    mockedPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user-1' } as any);
    mockRecordCommunityEvent.mockResolvedValue({ id: 'event-1' } as any);
  });

  afterEach(() => {
    if (originalBotToken === undefined) {
      delete process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN;
    } else {
      process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN = originalBotToken;
    }

    if (originalBotUsername === undefined) {
      delete process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME;
    } else {
      process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME = originalBotUsername;
    }
  });

  it.each(['AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME', 'AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN'])('creates no link or token while %s is missing', async (name) => {
    delete process.env[name];

    await expect(new TelegramService().createConnectLink(scope)).rejects.toThrow('Telegram delivery is not set up on this server');
    expect(mockedPrisma.notificationChannel.upsert).not.toHaveBeenCalled();
  });

  it('creates a deep link for connecting Telegram', async () => {
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({ address: null } as any);
    const service = new TelegramService();

    const result = await service.createConnectLink(scope);

    expect(result.deepLink).toContain('https://t.me/adpulse_test_bot?start=');
    expect(result.status).toBe('pending');
  });

  it('returns Telegram status', async () => {
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ address: '12345', status: 'CONNECTED', isEnabled: true } as any);
    const service = new TelegramService();

    await expect(service.getStatus(scope)).resolves.toEqual({
      connected: true,
      enabled: true,
      chatId: '12345',
    });
  });

  it('syncs pending Telegram connections only for the selected workspace', async () => {
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([
      { id: 'channel-1', userId: 'user-1', workspaceId: 'workspace-1', verificationToken: 'token-1' },
    ] as any);
    mockedPrisma.notificationChannel.findFirst.mockResolvedValueOnce({ id: 'channel-1' } as any);
    mockedAxios.get.mockResolvedValue({
      data: {
        ok: true,
        result: [{ update_id: 1, message: { text: '/start token-1', chat: { id: 999 } } }],
      },
    } as any);
    const service = new TelegramService();

    const result = await service.syncPendingConnection(scope);

    expect(mockedPrisma.notificationChannel.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        type: 'TELEGRAM',
        status: 'PENDING',
      }),
    }));
    expect(mockedPrisma.notificationChannel.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'channel-1', verificationToken: 'token-1' }),
    }));
    expect(result).toEqual({ handled: true, userId: 'user-1', workspaceId: 'workspace-1' });
  });

  it('handles a valid webhook start message', async () => {
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({
      id: 'channel-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      verificationExpiresAt: new Date(Date.now() + 60000),
    } as any);
    mockedPrisma.notificationChannel.findFirst.mockResolvedValueOnce({ id: 'channel-1' } as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      message: {
        text: '/start token-123',
        chat: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: true, userId: 'user-1', workspaceId: 'workspace-1' });
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/sendMessage',
      expect.objectContaining({
        chat_id: '999',
        text: expect.stringContaining('Hi Ky. This message is from the AdPulse backend confirming that Telegram is now connected for your workspace.'),
        reply_markup: {
          inline_keyboard: [[
            { text: 'Send report (1d)', callback_data: 'report:workspace-1:yesterday' },
            { text: 'Send report (1w)', callback_data: 'report:workspace-1:last7Days' },
          ]],
        },
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('does not connect a reporter chat already connected to another workspace', async () => {
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({
      id: 'channel-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      verificationExpiresAt: new Date(Date.now() + 60000),
    } as any);
    mockedPrisma.notificationChannel.findFirst
      .mockResolvedValueOnce({ id: 'channel-1' } as any)
      .mockResolvedValue({ id: 'channel-other' } as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      message: {
        text: '/start token-123',
        chat: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: true });
    expect(mockedPrisma.notificationChannel.findFirst).toHaveBeenCalledWith({
      where: {
        type: 'TELEGRAM',
        status: 'CONNECTED',
        address: '999',
        workspaceId: { not: 'workspace-1' },
      },
      select: { id: true },
    });
    expect(mockedPrisma.notificationChannel.updateMany).not.toHaveBeenCalled();
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/sendMessage',
      expect.objectContaining({
        chat_id: '999',
        text: 'This Telegram chat is already connected to another AdPulse workspace. Disconnect it there before connecting it here.',
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('shows the report buttons for connected chats on start', async () => {
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([{ userId: 'user-1', workspaceId: 'workspace-1' }] as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      message: {
        text: '/start',
        chat: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: true, userId: 'user-1', workspaceId: 'workspace-1' });
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/sendMessage',
      expect.objectContaining({
        chat_id: '999',
        text: 'AdPulse is connected. Use the buttons below to request a report anytime.',
        reply_markup: {
          inline_keyboard: [[
            { text: 'Send report (1d)', callback_data: 'report:workspace-1:yesterday' },
            { text: 'Send report (1w)', callback_data: 'report:workspace-1:last7Days' },
          ]],
        },
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('does not guess workspace for ambiguous connected chats on start', async () => {
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { userId: 'user-1', workspaceId: 'workspace-2' },
    ] as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      message: {
        text: '/start',
        chat: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: true });
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/sendMessage',
      expect.objectContaining({
        chat_id: '999',
        text: 'This Telegram chat is connected to multiple workspaces. Use the latest report buttons from the workspace you want.',
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('prompts tracked Telegram starts for email capture', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'tracked-link-1',
      source: 'instagram',
      campaign: 'spring-launch',
    } as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      message: {
        text: '/start tracked-link-1',
        chat: { id: 999 },
        from: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: true });
    expect(mockedPrisma.telegramTrackedLink.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'tracked-link-1',
        isActive: true,
      },
      select: {
        id: true,
        source: true,
        campaign: true,
      },
    });
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/sendMessage',
      expect.objectContaining({
        chat_id: '999',
        text: expect.stringContaining('Reply with your email to help AdPulse connect future purchases back to this Telegram journey.'),
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('captures email replies for tracked Telegram users', async () => {
    mockedPrisma.telegramInboundEvent.findMany.mockResolvedValue([{ userId: 'workspace-user-1', workspaceId: 'workspace-1' }] as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      update_id: 42,
      message: {
        date: 1_712_345_678,
        text: 'alex@example.com',
        chat: { id: 999 },
        from: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: true });
    expect(mockedPrisma.telegramInboundEvent.findMany).toHaveBeenCalledWith({
      where: {
        telegramUserId: '999',
        telegramChatId: '999',
      },
      select: { userId: true, workspaceId: true },
      orderBy: { occurredAt: 'desc' },
      take: 5,
    });
    expect(mockRecordCommunityEvent).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'workspace-user-1',
      workspaceId: 'workspace-1',
      telegramUserId: '999',
      email: 'alex@example.com',
      eventType: 'identity_captured',
      sourcePlatform: 'telegram',
      dedupeKey: 'telegram:42:identity_capture',
    }));
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/sendMessage',
      expect.objectContaining({
        chat_id: '999',
        text: 'Email saved. Future purchases with that email can now be connected back to this Telegram journey when AdPulse sees them.',
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('ignores email replies from Telegram users without a prior tracked event', async () => {
    mockedPrisma.telegramInboundEvent.findMany.mockResolvedValue([] as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      update_id: 43,
      message: {
        text: 'alex@example.com',
        chat: { id: 999 },
        from: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: false });
    expect(mockRecordCommunityEvent).not.toHaveBeenCalled();
  });

  it('ignores email replies when prior Telegram events resolve to multiple workspaces', async () => {
    mockedPrisma.telegramInboundEvent.findMany.mockResolvedValue([
      { userId: 'workspace-user-1', workspaceId: 'workspace-1' },
      { userId: 'workspace-user-2', workspaceId: 'workspace-2' },
    ] as any);
    const service = new TelegramService();

    const result = await service.handleWebhook({
      update_id: 44,
      message: {
        text: 'alex@example.com',
        chat: { id: 999 },
        from: { id: 999 },
      },
    });

    expect(result).toEqual({ handled: false });
    expect(mockRecordCommunityEvent).not.toHaveBeenCalled();
  });

  it('handles manual report button callbacks', async () => {
    mockedPrisma.notificationChannel.findFirst.mockResolvedValue({ userId: 'user-1', workspaceId: 'workspace-1' } as any);
    const onManualReportRequest = jest.fn().mockResolvedValue(undefined);
    const service = new TelegramService();

    const result = await service.handleWebhook(
      {
        callback_query: {
          id: 'callback-1',
          data: 'report:workspace-1:last7Days',
          message: {
            chat: { id: 999 },
          },
        },
      },
      { onManualReportRequest },
    );

    expect(result).toEqual({ handled: true, userId: 'user-1', workspaceId: 'workspace-1' });
    expect(onManualReportRequest).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1', reportPeriod: 'last7Days' });
    expect(mockedPrisma.notificationChannel.findFirst).toHaveBeenCalledWith({
      where: {
        type: 'TELEGRAM',
        status: 'CONNECTED',
        address: '999',
        workspaceId: 'workspace-1',
      },
      select: { userId: true, workspaceId: true },
    });
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/answerCallbackQuery',
      expect.objectContaining({
        callback_query_id: 'callback-1',
        text: 'Generating your 1w report...',
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('rejects ambiguous legacy manual report callbacks', async () => {
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([
      { userId: 'user-1', workspaceId: 'workspace-1' },
      { userId: 'user-1', workspaceId: 'workspace-2' },
    ] as any);
    const onManualReportRequest = jest.fn().mockResolvedValue(undefined);
    const service = new TelegramService();

    const result = await service.handleWebhook(
      {
        callback_query: {
          id: 'callback-1',
          data: 'report:last7Days',
          message: {
            chat: { id: 999 },
          },
        },
      },
      { onManualReportRequest },
    );

    expect(result).toEqual({ handled: true });
    expect(onManualReportRequest).not.toHaveBeenCalled();
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.telegram.org/botbot-token/answerCallbackQuery',
      expect.objectContaining({
        callback_query_id: 'callback-1',
        text: 'Use the latest workspace-specific report buttons from AdPulse.',
      }), expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('rejects enable/test operations when Telegram is not connected', async () => {
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue(null as any);
    const service = new TelegramService();

    await expect(service.setEnabled(scope, true)).rejects.toThrow(NotFoundError);
    await expect(service.sendTestMessage(scope)).rejects.toThrow(BadRequestError);
  });

  it('returns false when a report cannot be delivered', async () => {
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({
      address: '999',
      isEnabled: false,
      status: 'CONNECTED',
    } as any);
    const service = new TelegramService();

    await expect(service.sendReport(scope, 'hello')).resolves.toEqual({ delivered: false });
  });

  it('does not report a delivery when the server has no bot token', async () => {
    delete process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN;
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({
      address: '999',
      isEnabled: true,
      status: 'CONNECTED',
    } as any);
    const service = new TelegramService();

    await expect(service.sendReport(scope, 'hello')).resolves.toEqual({ delivered: false });
    await expect(service.sendTestMessage(scope)).rejects.toThrow('Telegram delivery is not configured on this server');
  });

  it('sanitizes and splits long telegram messages safely', () => {
    const text = `Line one\u0000\n\n\n${'x'.repeat(TELEGRAM_MESSAGE_LIMIT + 20)}`;
    const sanitized = sanitizeTelegramText(text);
    const chunks = splitTelegramMessage(text);

    expect(sanitized).not.toContain('\u0000');
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= TELEGRAM_MESSAGE_LIMIT)).toBe(true);
  });
});
