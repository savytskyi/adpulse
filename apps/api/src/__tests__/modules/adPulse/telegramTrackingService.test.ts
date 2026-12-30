jest.mock('../../../lib/database', () => ({
  $queryRaw: jest.fn(),
  telegramTrackedLink: {
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  reportConfig: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
  },
  workspace: {
    findFirst: jest.fn(),
  },
  telegramRedirectClick: {
    create: jest.fn(),
  },
  telegramChatConnection: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
    updateMany: jest.fn(),
  },
  telegramInboundEvent: {
    create: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
  },
  telegramIntegration: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn(),
  },
  telegramDailyAggregate: {
    findMany: jest.fn(),
    deleteMany: jest.fn(),
    createMany: jest.fn(),
  },
  smartLinkTrackingToken: {
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  hasActiveWorkspaceSubscription: jest.fn().mockResolvedValue(true),
}));

jest.mock('../../../modules/adPulse/workspace/workspaceRequestContext', () => ({
  getWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
  requireWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
}));

const recordCommunityEventMock = jest.fn();
const ingestConversationEventMock = jest.fn();

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordCommunityEvent: recordCommunityEventMock,
  },
}));

jest.mock('../../../modules/adPulse/conversations/conversationEventService', () => {
  const redactConversationRawPayload = (value: unknown): unknown => {
    if (!value || typeof value !== 'object') {
      return value;
    }

    if (Array.isArray(value)) {
      return value.map((item) => redactConversationRawPayload(item));
    }

    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entryValue]) => {
      const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (['text', 'caption', 'body', 'message_text', 'document', 'photo', 'video', 'voice'].includes(normalizedKey)) {
        return [key, '[redacted]'];
      }

      return [key, redactConversationRawPayload(entryValue)];
    }));
  };

  return {
    conversationEventService: {
      ingestConversationEvent: ingestConversationEventMock,
    },
    redactConversationRawPayload,
  };
});

import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { TelegramApiClient } from '../../../modules/adPulse/telegram/telegramApiClient';
import {
  createTelegramForwardingSignature,
  TELEGRAM_FORWARDING_NONCE_HEADER,
  TELEGRAM_FORWARDING_SIGNATURE_HEADER,
  TELEGRAM_FORWARDING_TIMESTAMP_HEADER,
} from '../../../modules/adPulse/telegram/telegramForwardingAuth';
import * as telegramChannelTracker from '../../../modules/adPulse/telegram/telegramChannelTracker';
import * as telegramDailyAggregates from '../../../modules/adPulse/telegram/telegramDailyAggregates';
import * as telegramTrackingIntegration from '../../../modules/adPulse/telegram/telegramTrackingIntegration';
import * as telegramTrackingScope from '../../../modules/adPulse/telegram/telegramTrackingScope';
import { TelegramTrackingService } from '../../../modules/adPulse/telegram/telegramTrackingService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedLogger = logger as jest.Mocked<typeof logger>;
const reportScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function mockChannelTracker(client = new TelegramApiClient('tracker-token')) {
  jest.spyOn(telegramChannelTracker, 'resolveChannelTrackerBotContext').mockResolvedValue({
    botKey: 'channel_tracker',
    botToken: 'tracker-token',
    botUsername: 'adpulse_tracker_bot',
    userId: null,
    workspaceId: null,
    integrationId: null,
    client,
  });
}

function buildSignedTelegramForwardingRequest(payload: Record<string, unknown>, secret = 'forward-secret') {
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const nonce = `nonce-${Math.random().toString(16).slice(2)}`;
  const signature = createTelegramForwardingSignature(secret, timestamp, nonce, rawBody);
  const headers = {
    [TELEGRAM_FORWARDING_TIMESTAMP_HEADER]: timestamp,
    [TELEGRAM_FORWARDING_NONCE_HEADER]: nonce,
    [TELEGRAM_FORWARDING_SIGNATURE_HEADER]: signature,
  };

  return {
    body: payload,
    rawBody,
    get: jest.fn((name: string) => headers[name as keyof typeof headers]),
  };
}

describe('TelegramTrackingService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    recordCommunityEventMock.mockResolvedValue({ id: 'event-1' });
    ingestConversationEventMock.mockResolvedValue({ conversationId: 'conversation-1', eventId: 'person-event-1' });
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.reportConfig.findFirst.mockResolvedValue({ timezone: 'UTC' } as any);
    mockedPrisma.workspace.findFirst.mockImplementation(async (input: any) => ({
      id: 'workspace-1',
      ownerUserId: input?.where?.ownerUserId ?? 'user-1',
    }) as any);
    mockedPrisma.telegramIntegration.create.mockResolvedValue({
      id: 'integration-1',
      userId: 'user-1',
      mode: 'SHARED_BOT',
      encryptedBotToken: null,
      botUsername: 'adpulse_bot',
      webhookKey: 'shared',
      connectedAt: null,
      webhookStatus: 'NOT_CONFIGURED',
    } as any);
    mockedPrisma.telegramIntegration.update.mockResolvedValue({
      id: 'integration-1',
      userId: 'user-1',
      mode: 'SHARED_BOT',
      encryptedBotToken: null,
      botUsername: 'adpulse_bot',
      webhookKey: 'shared',
      connectedAt: new Date('2026-04-12T08:00:00.000Z'),
      webhookStatus: 'CONFIGURED',
    } as any);
    mockedPrisma.$queryRaw.mockResolvedValue([] as any);
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.telegramChatConnection.updateMany.mockResolvedValue({ count: 0 } as any);
    mockedPrisma.telegramTrackedLink.create.mockResolvedValue({} as any);
    mockedPrisma.telegramTrackedLink.findMany.mockResolvedValue([] as any);
    mockedPrisma.telegramTrackedLink.updateMany.mockResolvedValue({ count: 0 } as any);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValue(null as any);
    mockedPrisma.smartLinkTrackingToken.update.mockResolvedValue({} as any);
    mockedPrisma.smartLinkTrackingToken.updateMany.mockResolvedValue({ count: 1 } as any);
  });

  it('does not create Telegram integration rows when an owner opens settings', async () => {
    const service = new TelegramTrackingService({} as any);

    const settings = await service.getSettings(reportScope, { revealCustomerBotForwardingSecret: true });

    expect(settings).toEqual(expect.objectContaining({
      customerBotForwardingStatus: 'not_configured',
      customerBotForwardingUrl: '',
      customerBotUsername: null,
      channels: [],
    }));
    expect(mockedPrisma.telegramIntegration.findUnique).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1' },
    });
    expect(mockedPrisma.telegramIntegration.create).not.toHaveBeenCalled();
    expect(mockedPrisma.telegramChatConnection.upsert).not.toHaveBeenCalled();
    expect(mockedPrisma.telegramTrackedLink.updateMany).not.toHaveBeenCalled();
  });

  it('does not create Telegram integration rows when listing tracked links', async () => {
    const service = new TelegramTrackingService({} as any);

    await expect(service.listTrackedLinks(reportScope)).resolves.toEqual([]);

    expect(mockedPrisma.telegramIntegration.findUnique).not.toHaveBeenCalled();
    expect(mockedPrisma.telegramIntegration.create).not.toHaveBeenCalled();
    expect(mockedPrisma.telegramTrackedLink.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', workspaceId: 'workspace-1' },
    }));
  });

  it('logs redirect clicks and resolves channel invite destinations', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'link-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      telegramIntegrationId: 'integration-1',
      destinationType: 'CHANNEL',
      inviteLinkUrl: 'https://t.me/+invitehash',
      destinationUrl: null,
      telegramIntegration: { botUsername: 'adpulse_bot' },
      chatConnection: { telegramChatTitle: 'Growth Channel' },
    } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);

    const service = new TelegramTrackingService({} as any);
    const redirectUrl = await service.resolveRedirect('link-1', {
      headers: {
        referer: 'https://instagram.com',
        'user-agent': 'Mozilla/5.0',
      },
      query: { utm_source: 'instagram' },
    });

    expect(redirectUrl).toBe('https://t.me/+invitehash');
    expect(mockedPrisma.telegramRedirectClick.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        telegramTrackedLinkId: 'link-1',
        referrer: 'https://instagram.com',
      }),
    }));
  });

  it('still redirects when click logging fails', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'link-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      telegramIntegrationId: 'integration-1',
      destinationType: 'CHANNEL',
      inviteLinkUrl: 'https://t.me/+invitehash',
      destinationUrl: null,
      telegramIntegration: { botUsername: 'adpulse_bot' },
      chatConnection: { telegramChatTitle: 'Growth Channel' },
    } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);
    mockedPrisma.telegramRedirectClick.create.mockRejectedValueOnce(new Error('db unavailable'));

    const service = new TelegramTrackingService({} as any);

    await expect(service.resolveRedirect('link-1', {
      headers: {
        referer: 'https://instagram.com',
        'user-agent': 'Mozilla/5.0',
      },
      query: { utm_source: 'instagram' },
    })).resolves.toBe('https://t.me/+invitehash');
  });

  it('rejects clearing the destination URL for external tracked links', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'link-2',
      userId: 'user-1',
      destinationType: 'EXTERNAL',
      destinationUrl: 'https://example.com',
      telegramIntegration: { botUsername: 'adpulse_bot' },
      chatConnection: { telegramChatTitle: 'Growth Channel' },
    } as any);

    const service = new TelegramTrackingService({} as any);

    await expect(service.updateTrackedLink(reportScope, 'link-2', { destinationUrl: '' })).rejects.toThrow('External destination URL is required');
    expect(mockedPrisma.telegramTrackedLink.update).not.toHaveBeenCalled();
  });

  it('stores only safe HTTP external tracked-link destinations', async () => {
    mockedPrisma.telegramChatConnection.findFirst.mockResolvedValue({
      id: 'channel-1',
      userId: 'user-1',
      telegramIntegrationId: 'integration-1',
      telegramChatId: '-1001',
      chatType: 'CHANNEL',
      isActive: true,
    } as any);
    mockedPrisma.telegramTrackedLink.create.mockResolvedValue({
      id: 'tracked-link-1',
      userId: 'user-1',
      telegramIntegrationId: 'integration-1',
      telegramChatConnectionId: 'channel-1',
      telegramChatId: '-1001',
      inviteLinkHash: null,
      inviteLinkUrl: null,
      destinationUrl: 'https://example.com/path?utm_source=telegram',
      source: null,
      medium: null,
      campaign: null,
      content: null,
      term: null,
      adPlatform: null,
      adAccountId: null,
      campaignId: null,
      adSetId: null,
      adId: null,
      destinationType: 'EXTERNAL',
      isActive: true,
      createdAt: new Date('2026-04-12T08:00:00.000Z'),
      updatedAt: new Date('2026-04-12T08:00:00.000Z'),
      telegramIntegration: { botUsername: 'workspace_growth_bot' },
      chatConnection: {
        telegramChatTitle: 'Growth Channel',
        telegramChatUsername: 'growthdaily',
        chatType: 'CHANNEL',
      },
    } as any);

    const service = new TelegramTrackingService({} as any);
    await service.createTrackedLink(reportScope, {
      telegramChatConnectionId: 'channel-1',
      destinationType: 'external',
      destinationUrl: ' https://example.com/path?utm_source=telegram ',
    });

    expect(mockedPrisma.telegramTrackedLink.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        destinationUrl: 'https://example.com/path?utm_source=telegram',
        destinationType: 'EXTERNAL',
      }),
    }));

    await expect(service.createTrackedLink(reportScope, {
      telegramChatConnectionId: 'channel-1',
      destinationType: 'external',
      destinationUrl: 'javascript:alert(1)',
    })).rejects.toThrow('Destination URL must use http or https');
  });

  it('rejects external tracked-link destinations with credentials', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'link-2',
      userId: 'user-1',
      destinationType: 'EXTERNAL',
      destinationUrl: 'https://example.com',
      telegramIntegration: { botUsername: 'adpulse_bot' },
      chatConnection: { telegramChatTitle: 'Growth Channel' },
    } as any);

    const service = new TelegramTrackingService({} as any);

    await expect(service.updateTrackedLink(reportScope, 'link-2', {
      destinationUrl: 'https://user:pass@example.com/path',
    })).rejects.toThrow('Redirect destination URL must not include credentials');
    expect(mockedPrisma.telegramTrackedLink.update).not.toHaveBeenCalled();
  });

  it('validates stored external redirect destinations before redirecting', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'link-3',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      telegramIntegrationId: 'integration-1',
      destinationType: 'EXTERNAL',
      inviteLinkUrl: null,
      destinationUrl: 'data:text/html,phishing',
      telegramIntegration: { botUsername: 'adpulse_bot' },
      chatConnection: { telegramChatTitle: 'Growth Channel' },
    } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);

    const service = new TelegramTrackingService({} as any);

    await expect(service.resolveRedirect('link-3', {
      headers: {
        referer: 'https://instagram.com',
        'user-agent': 'Mozilla/5.0',
      },
      query: {},
    })).rejects.toThrow('Destination URL must use http or https');
  });

  it('blocks connecting a Telegram channel already linked to another workspace', async () => {
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({
      id: 'integration-1',
      userId: 'user-1',
      mode: 'SHARED_BOT',
      encryptedBotToken: null,
      botUsername: 'adpulse_bot',
      webhookKey: 'shared',
    } as any);
    mockedPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'other-workspace-connection' }] as any);

    const service = new TelegramTrackingService({} as any);
    const client = new TelegramApiClient('tracker-token');
    jest.spyOn(client, 'getChat').mockResolvedValue({ id: -100123, type: 'channel', title: 'Growth Channel', username: 'growthdaily' });
    jest.spyOn(client, 'getMe').mockResolvedValue({ id: 99, is_bot: true, username: 'adpulse_tracker_bot' });
    jest.spyOn(client, 'getChatMember').mockResolvedValue({ status: 'administrator', can_invite_users: true });
    mockChannelTracker(client);
    jest.spyOn(telegramChannelTracker, 'ensureChannelTrackerWebhookConfigured').mockResolvedValue(undefined);

    await expect(service.connectChannel(reportScope, { channelUsername: '@growthdaily' })).rejects.toThrow(
      'This Telegram channel is already connected to another workspace',
    );
    expect(mockedPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.telegramChatConnection.upsert).not.toHaveBeenCalled();
  });

  it('returns separate customer bot and channel tracker settings without revealing the forwarding secret by default', async () => {
    const originalTrackerUsername = process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME;
    process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME = 'adpulse_tracker_bot';

    try {
      mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({
        id: 'integration-1',
        userId: 'user-1',
        mode: 'USER_BOT_TOKEN',
        encryptedBotToken: null,
        botUsername: 'workspace_growth_bot',
        webhookKey: 'workspace-key',
        connectedAt: new Date('2026-04-12T08:00:00.000Z'),
        webhookStatus: 'CONFIGURED',
        metadata: {
          encryptedForwardingSecret: 'encrypted-secret',
        },
      } as any);

      const service = new TelegramTrackingService({} as any);
      jest.spyOn(telegramTrackingIntegration, 'hasCustomerBotConfigured').mockReturnValue(true);
      service['settings']['ensureCustomerBotConnection'] = jest.fn().mockResolvedValue(undefined);
      jest.spyOn(telegramTrackingIntegration, 'getCustomerBotForwardingSecret').mockReturnValue('secret-123');

      const result = await service.getSettings(reportScope);

      expect(result).toEqual(expect.objectContaining({
        customerBotUsername: 'workspace_growth_bot',
        customerBotForwardingStatus: 'configured',
        customerBotConfiguredAt: '2026-04-12T08:00:00.000Z',
        customerBotForwardingUrl: expect.stringContaining('/api/integrations/telegram/customer-bot/webhook/workspace-key'),
        customerBotForwardingSecret: null,
        channelTrackerBotUsername: 'adpulse_tracker_bot',
      }));
      expect(mockedPrisma.telegramIntegration.update).not.toHaveBeenCalled();
    } finally {
      if (originalTrackerUsername === undefined) {
        delete process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME;
      } else {
        process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME = originalTrackerUsername;
      }
    }
  });

  it('requires a valid public customer bot username', async () => {
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({
      id: 'integration-1',
      userId: 'user-1',
      mode: 'SHARED_BOT',
      encryptedBotToken: null,
      botUsername: '',
      webhookKey: 'workspace-key',
      connectedAt: null,
      webhookStatus: 'NOT_CONFIGURED',
    } as any);

    const service = new TelegramTrackingService({} as any);

    await expect(service.updateSettings(reportScope, { botUsername: '' })).rejects.toThrow(
      'Enter a valid public @botusername',
    );
    expect(mockedPrisma.telegramIntegration.update).not.toHaveBeenCalled();
  });

  it('stores a forwarded customer bot username, clears the saved token, and returns forwarding credentials', async () => {
    const getMeSpy = jest.spyOn(TelegramApiClient.prototype, 'getMe');
    const setWebhookSpy = jest.spyOn(TelegramApiClient.prototype, 'setWebhook');
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({
      id: 'integration-1',
      userId: 'user-1',
      mode: 'SHARED_BOT',
      encryptedBotToken: 'old-encrypted-token',
      botUsername: '',
      webhookKey: 'workspace-key',
      connectedAt: null,
      webhookStatus: 'NOT_CONFIGURED',
      metadata: null,
    } as any);
    mockedPrisma.telegramIntegration.update.mockResolvedValue({
      id: 'integration-1',
      userId: 'user-1',
      mode: 'SHARED_BOT',
      encryptedBotToken: null,
      botUsername: 'workspace_growth_bot',
      webhookKey: 'workspace-key',
      connectedAt: new Date('2026-04-12T08:00:00.000Z'),
      webhookStatus: 'CONFIGURED',
      metadata: {
        encryptedForwardingSecret: 'encrypted-secret',
      },
    } as any);

    const service = new TelegramTrackingService({} as any);
    service['settings']['ensureCustomerBotConnection'] = jest.fn().mockResolvedValue(undefined);
    jest.spyOn(telegramTrackingIntegration, 'getCustomerBotForwardingSecret').mockReturnValue('secret-123');
    const getSettingsSpy = jest.spyOn(service['settings'], 'getSettings').mockResolvedValue({
      provider: 'telegram',
      customerBotUsername: 'workspace_growth_bot',
      customerBotForwardingStatus: 'configured',
      customerBotConfiguredAt: '2026-04-12T08:00:00.000Z',
      customerBotForwardingUrl: 'https://api.example.com/api/integrations/telegram/customer-bot/webhook/workspace-key',
      customerBotForwardingSecret: 'secret-123',
      channelTrackerBotUsername: 'adpulse_tracker_bot',
      channels: [],
    });

    const result = await service.updateSettings(reportScope, {
      botUsername: '@workspace_growth_bot',
    });

    expect(mockedPrisma.telegramIntegration.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'integration-1' },
      data: expect.objectContaining({
        mode: 'SHARED_BOT',
        encryptedBotToken: null,
        botUsername: 'workspace_growth_bot',
        webhookStatus: 'CONFIGURED',
      }),
    }));
    expect(mockedPrisma.telegramIntegration.update.mock.calls[0]?.[0]?.data?.metadata).toEqual(expect.any(Object));
    expect(service['settings']['ensureCustomerBotConnection']).toHaveBeenCalledWith(expect.objectContaining({
      id: 'integration-1',
      botUsername: 'workspace_growth_bot',
    }));
    expect(getMeSpy).not.toHaveBeenCalled();
    expect(setWebhookSpy).not.toHaveBeenCalled();
    expect(getSettingsSpy).toHaveBeenCalledWith(reportScope, { revealCustomerBotForwardingSecret: true });
    expect(result).toEqual(expect.objectContaining({
      customerBotUsername: 'workspace_growth_bot',
      customerBotForwardingSecret: 'secret-123',
    }));

    getSettingsSpy.mockRestore();
    getMeSpy.mockRestore();
    setWebhookSpy.mockRestore();
  });

  it('keeps one active Telegram bot destination and repoints bot links to it', async () => {
    mockedPrisma.telegramChatConnection.upsert.mockResolvedValue({ id: 'bot-connection-1' } as any);

    const service = new TelegramTrackingService({} as any);

    await service['settings']['ensureCustomerBotConnection']({
      id: 'integration-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      webhookKey: 'workspace-key',
      botUsername: 'workspace_growth_bot',
    });

    expect(mockedPrisma.telegramChatConnection.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        telegramIntegrationId: 'integration-1',
        chatType: 'BOT',
        telegramChatId: { not: 'bot:workspace_growth_bot' },
        isActive: true,
      },
      data: {
        isActive: false,
      },
    });
    expect(mockedPrisma.telegramTrackedLink.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        telegramIntegrationId: 'integration-1',
        destinationType: 'BOT',
        telegramChatConnectionId: { not: 'bot-connection-1' },
      },
      data: {
        telegramChatConnectionId: 'bot-connection-1',
        telegramChatId: 'bot:workspace_growth_bot',
      },
    });
  });

  it('creates bot tracked links without taking over a customer bot webhook', async () => {
    const getWebhookInfoSpy = jest.spyOn(TelegramApiClient.prototype, 'getWebhookInfo');
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({
      id: 'integration-1',
      userId: 'user-1',
      mode: 'SHARED_BOT',
      encryptedBotToken: null,
      botUsername: 'workspace_growth_bot',
      webhookKey: 'workspace-key',
      connectedAt: new Date('2026-04-12T08:00:00.000Z'),
      webhookStatus: 'CONFIGURED',
      metadata: { encryptedForwardingSecret: 'encrypted-secret' },
    } as any);
    mockedPrisma.telegramChatConnection.findFirst.mockResolvedValue({
      id: 'bot-connection-1',
      userId: 'user-1',
      telegramIntegrationId: 'integration-1',
      telegramChatId: 'bot:workspace_growth_bot',
      telegramChatTitle: '@workspace_growth_bot',
      telegramChatUsername: 'workspace_growth_bot',
      chatType: 'BOT',
      isActive: true,
    } as any);
    mockedPrisma.telegramTrackedLink.create.mockResolvedValue({
      id: 'tracked-link-1',
      userId: 'user-1',
      telegramIntegrationId: 'integration-1',
      telegramChatConnectionId: 'bot-connection-1',
      telegramChatId: 'bot:workspace_growth_bot',
      inviteLinkHash: null,
      inviteLinkUrl: null,
      destinationUrl: null,
      source: null,
      medium: null,
      campaign: null,
      content: null,
      term: null,
      adPlatform: null,
      adAccountId: null,
      campaignId: null,
      adSetId: null,
      adId: null,
      destinationType: 'BOT',
      isActive: true,
      createdAt: new Date('2026-04-12T08:00:00.000Z'),
      updatedAt: new Date('2026-04-12T08:00:00.000Z'),
      telegramIntegration: { botUsername: 'workspace_growth_bot' },
      chatConnection: {
        telegramChatTitle: '@workspace_growth_bot',
        telegramChatUsername: 'workspace_growth_bot',
        chatType: 'BOT',
      },
    } as any);

    const service = new TelegramTrackingService({} as any);
    const result = await service.createTrackedLink(reportScope, {
      telegramChatConnectionId: 'bot-connection-1',
      destinationType: 'bot',
    });

    expect(result).toEqual(expect.objectContaining({
      id: 'tracked-link-1',
      destinationType: 'bot',
      redirectUrl: expect.stringContaining('/r/tg/tracked-link-1'),
    }));
    expect(getWebhookInfoSpy).not.toHaveBeenCalled();
    getWebhookInfoSpy.mockRestore();
  });

  it('builds Telegram report points and chart series from spend and inbound events', async () => {
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      { id: 'chat-1', telegramChatTitle: 'Growth Channel', chatType: 'CHANNEL', isActive: true },
      { id: 'bot-1', telegramChatTitle: '@adpulse_bot', chatType: 'BOT', isActive: true },
    ] as any);
    mockedPrisma.telegramInboundEvent.findMany
      .mockResolvedValueOnce([
        {
          eventType: 'BOT_START',
          telegramUserId: 'user-a',
          dedupeKey: 'dedupe-0',
          eventDate: new Date('2026-03-31T00:00:00.000Z'),
          occurredAt: new Date('2026-03-31T08:00:00.000Z'),
          telegramChatConnectionId: 'bot-1',
          trackedLink: { source: 'instagram', adPlatform: 'meta' },
        },
        {
          eventType: 'BOT_START',
          telegramUserId: 'user-a',
          dedupeKey: 'dedupe-1',
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T08:00:00.000Z'),
          telegramChatConnectionId: 'bot-1',
          trackedLink: { source: 'instagram', adPlatform: 'meta' },
        },
        {
          eventType: 'CHANNEL_JOIN',
          telegramUserId: 'user-a',
          dedupeKey: 'dedupe-2',
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T09:00:00.000Z'),
          telegramChatConnectionId: 'chat-1',
          trackedLink: { source: 'instagram', adPlatform: 'meta' },
        },
        {
          telegramUserId: 'user-b',
          eventType: 'CHANNEL_JOIN',
          dedupeKey: 'dedupe-3',
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T10:00:00.000Z'),
          telegramChatConnectionId: 'chat-1',
          trackedLink: { source: 'instagram', adPlatform: 'meta' },
        },
        {
          eventType: 'BOT_START',
          telegramUserId: 'user-c',
          dedupeKey: 'dedupe-4',
          eventDate: new Date('2026-04-02T00:00:00.000Z'),
          occurredAt: new Date('2026-04-02T08:00:00.000Z'),
          telegramChatConnectionId: 'bot-1',
          trackedLink: { source: 'instagram', adPlatform: 'meta' },
        },
        {
          eventType: 'CHANNEL_JOIN',
          telegramUserId: 'user-c',
          dedupeKey: 'dedupe-5',
          eventDate: new Date('2026-04-02T00:00:00.000Z'),
          occurredAt: new Date('2026-04-02T10:00:00.000Z'),
          telegramChatConnectionId: 'chat-1',
          trackedLink: { source: 'instagram', adPlatform: 'meta' },
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          eventType: 'MEMBER_COUNT_SNAPSHOT',
          telegramChatConnectionId: 'chat-1',
          memberCount: 10,
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T08:00:00.000Z'),
        },
        {
          eventType: 'MEMBER_COUNT_SNAPSHOT',
          telegramChatConnectionId: 'chat-1',
          memberCount: 12,
          eventDate: new Date('2026-04-02T00:00:00.000Z'),
          occurredAt: new Date('2026-04-02T08:00:00.000Z'),
        },
      ] as any);
    mockedPrisma.telegramTrackedLink.findMany.mockResolvedValue([
      { source: 'instagram', adPlatform: 'meta' },
    ] as any);

    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [
          { date: '2026-04-01', amount: 45 },
          { date: '2026-04-02', amount: 55 },
        ],
      }),
    };
    const service = new TelegramTrackingService(reportingService as any);

    const result = await service.getReport(reportScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-02',
      aggregateChats: true,
    });

    expect(result.summary).toEqual({
      newUsers: 2,
      newChannelSubscribers: 3,
      newBotUsers: 1,
      memberCountDelta: 2,
    });
    expect(result.points).toEqual([
      expect.objectContaining({ date: '2026-04-01', spend: 45, newUsers: 1, newChannelSubscribers: 2, newBotUsers: 0 }),
      expect.objectContaining({ date: '2026-04-02', spend: 55, newUsers: 1, newChannelSubscribers: 1, newBotUsers: 1, memberCountDelta: 2 }),
    ]);
    expect(result.series).toEqual([
      expect.objectContaining({ key: 'telegram_spend', type: 'spend' }),
      expect.objectContaining({ key: 'telegram_new_users', type: 'audience_growth' }),
    ]);
    expect(result.filters).toEqual({
      chats: [
        { id: 'chat-1', label: 'Growth Channel', chatType: 'channel' },
        { id: 'bot-1', label: '@adpulse_bot', chatType: 'bot' },
      ],
      sources: ['instagram'],
      adPlatforms: ['meta'],
    });
    expect(reportingService.getDailySpendRows).toHaveBeenCalledWith(reportScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-02',
      spendProviders: [],
    });
    expect(mockedPrisma.telegramChatConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1', isActive: true }),
    }));
    expect(mockedPrisma.telegramInboundEvent.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1' }),
    }));
    expect(mockedPrisma.telegramInboundEvent.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1' }),
    }));
    expect(mockedPrisma.telegramTrackedLink.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', workspaceId: 'workspace-1' },
    }));
  });

  it('returns zero spend when the selected Telegram ad platform has no supported spend provider mapping', async () => {
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      { id: 'chat-1', telegramChatTitle: 'Growth Channel', chatType: 'CHANNEL', isActive: true },
    ] as any);
    mockedPrisma.telegramInboundEvent.findMany
      .mockResolvedValueOnce([
        {
          eventType: 'CHANNEL_JOIN',
          telegramUserId: 'user-a',
          dedupeKey: 'dedupe-1',
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          telegramChatConnectionId: 'chat-1',
          trackedLink: { source: 'instagram', adPlatform: 'snapchat' },
        },
      ] as any)
      .mockResolvedValueOnce([] as any);
    mockedPrisma.telegramTrackedLink.findMany.mockResolvedValue([
      { source: 'instagram', adPlatform: 'snapchat' },
    ] as any);

    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [
          { date: '2026-04-01', amount: 45 },
        ],
      }),
    };
    const service = new TelegramTrackingService(reportingService as any);

    const result = await service.getReport(reportScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      adPlatforms: ['snapchat'],
      aggregateChats: true,
    });

    expect(result.points).toEqual([
      expect.objectContaining({ date: '2026-04-01', spend: 0, newUsers: 1, newChannelSubscribers: 1, newBotUsers: 0 }),
    ]);
    expect(result.series).toEqual([
      expect.objectContaining({ key: 'telegram_spend', data: [{ date: '2026-04-01', value: 0 }] }),
      expect.objectContaining({ key: 'telegram_new_users', data: [{ date: '2026-04-01', value: 1 }] }),
    ]);
  });

  it('does not count a later filtered bot start when the first bot use happened earlier', async () => {
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      { id: 'bot-1', telegramChatTitle: '@adpulse_bot', chatType: 'BOT', isActive: true },
    ] as any);
    mockedPrisma.telegramInboundEvent.findMany
      .mockResolvedValueOnce([
        {
          eventType: 'BOT_START',
          telegramUserId: 'user-a',
          dedupeKey: 'dedupe-1',
          eventDate: new Date('2026-03-31T00:00:00.000Z'),
          occurredAt: new Date('2026-03-31T08:00:00.000Z'),
          telegramChatConnectionId: 'bot-1',
          trackedLink: null,
        },
        {
          eventType: 'BOT_START',
          telegramUserId: 'user-a',
          dedupeKey: 'dedupe-2',
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T08:00:00.000Z'),
          telegramChatConnectionId: 'bot-1',
          trackedLink: { source: 'instagram', adPlatform: 'meta' },
        },
      ] as any)
      .mockResolvedValueOnce([] as any);
    mockedPrisma.telegramTrackedLink.findMany.mockResolvedValue([
      { source: 'instagram', adPlatform: 'meta' },
    ] as any);

    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'USD',
        rows: [{ date: '2026-04-01', amount: 25 }],
      }),
    };
    const service = new TelegramTrackingService(reportingService as any);

    const result = await service.getReport(reportScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      sources: ['instagram'],
      aggregateChats: true,
    });

    expect(result.summary).toEqual({
      newUsers: 0,
      newChannelSubscribers: 0,
      newBotUsers: 0,
      memberCountDelta: 0,
    });
    expect(result.points).toEqual([
      expect.objectContaining({ date: '2026-04-01', spend: 25, newUsers: 0, newChannelSubscribers: 0, newBotUsers: 0 }),
    ]);
  });

  it('lists active Telegram community sources for the unified audience graph', async () => {
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      {
        id: 'chat-1',
        telegramChatId: '-1001',
        telegramChatTitle: 'Growth Channel',
        chatType: 'CHANNEL',
        isActive: true,
      },
      {
        id: 'chat-2',
        telegramChatId: '-1002',
        telegramChatTitle: 'VIP Group',
        chatType: 'SUPERGROUP',
        isActive: true,
      },
    ] as any);

    const service = new TelegramTrackingService({} as any);
    const result = await service.getAudienceSourceMetadata(reportScope);

    expect(mockedPrisma.telegramChatConnection.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        isActive: true,
        chatType: { in: ['CHANNEL', 'SUPERGROUP'] },
      },
      orderBy: [
        { chatType: 'asc' },
        { telegramChatTitle: 'asc' },
      ],
    });
    expect(result).toEqual([
      {
        selectionId: 'chat-1',
        provider: 'telegram',
        providerLabel: 'Telegram',
        sourceId: '-1001',
        sourceName: 'Growth Channel',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
      },
      {
        selectionId: 'chat-2',
        provider: 'telegram',
        providerLabel: 'Telegram',
        sourceId: '-1002',
        sourceName: 'VIP Group',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
      },
    ]);
  });

  it('maps Telegram member count totals and deltas into unified audience rows', async () => {
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      {
        id: 'chat-1',
        telegramChatId: '-1001',
        telegramChatTitle: 'Growth Channel',
      },
    ] as any);
    mockedPrisma.telegramDailyAggregate.findMany.mockResolvedValue([
      {
        telegramChatConnectionId: 'chat-1',
        date: new Date('2026-04-01T00:00:00.000Z'),
        metricKey: 'ACQUIRED_USERS',
        metricValue: 2,
      },
      {
        telegramChatConnectionId: 'chat-1',
        date: new Date('2026-04-01T00:00:00.000Z'),
        metricKey: 'MEMBER_COUNT_TOTAL',
        metricValue: 120,
      },
      {
        telegramChatConnectionId: 'chat-1',
        date: new Date('2026-04-01T00:00:00.000Z'),
        metricKey: 'MEMBER_COUNT_DELTA',
        metricValue: 5,
      },
      {
        telegramChatConnectionId: 'chat-1',
        date: new Date('2026-04-02T00:00:00.000Z'),
        metricKey: 'MEMBER_COUNT_TOTAL',
        metricValue: 126,
      },
    ] as any);

    mockedPrisma.telegramInboundEvent.findMany.mockResolvedValueOnce([
      { telegramChatConnectionId: 'chat-1', eventDate: new Date('2026-04-03T00:00:00Z'), memberCount: 0 },
    ] as any);
    const service = new TelegramTrackingService({} as any);
    const result = await service.getDailyAudienceRows(reportScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
    });

    expect(mockedPrisma.telegramDailyAggregate.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        telegramChatConnectionId: { in: ['chat-1'] },
        date: {
          gte: new Date('2026-04-01T00:00:00.000Z'),
          lte: new Date('2026-04-03T00:00:00.000Z'),
        },
        metricKey: { in: ['OBSERVED_JOINS', 'MEMBER_COUNT_TOTAL', 'MEMBER_COUNT_DELTA'] },
      },
      select: {
        date: true,
        metricKey: true,
        metricValue: true,
        telegramChatConnectionId: true,
      },
    });
    expect(result).toEqual([
      {
        date: '2026-04-01',
        provider: 'telegram',
        sourceId: '-1001',
        sourceName: 'Growth Channel',
        audienceCountEndOfDay: 120,
        newAudience: null,
        netNewAudience: 5,
      },
      {
        date: '2026-04-02',
        provider: 'telegram',
        sourceId: '-1001',
        sourceName: 'Growth Channel',
        audienceCountEndOfDay: 126,
        newAudience: null,
        netNewAudience: null,
      },
      {
        date: '2026-04-03',
        provider: 'telegram',
        sourceId: '-1001',
        sourceName: 'Growth Channel',
        audienceCountEndOfDay: 0,
        netNewAudience: null,
        newAudience: null,
      },
    ]);
  });

  it('records tracked Telegram touches against the originating ad platform', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'tracked-link-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      telegramIntegrationId: 'integration-1',
      telegramChatConnectionId: 'bot-1',
      source: 'instagram',
      medium: 'story',
      campaign: 'spring',
      content: 'creative-a',
      term: null,
      adPlatform: 'meta',
      adAccountId: 'act-1',
      campaignId: 'camp-1',
      adSetId: 'adset-1',
      adId: 'ad-1',
    } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);
    mockedPrisma.telegramInboundEvent.create.mockResolvedValue({ id: 'inbound-1' } as any);

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        integrationId: 'integration-1',
        client: {},
      },
    });
    jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    const request = buildSignedTelegramForwardingRequest({
      update_id: 77,
      message: {
        date: 1_712_345_678,
        text: '/start tracked-link-1',
        chat: { id: 999, type: 'private' },
        from: { id: 55 },
      },
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual(expect.objectContaining({ handled: true }));
    expect(mockedPrisma.telegramTrackedLink.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'tracked-link-1',
        isActive: true,
      },
      select: expect.any(Object),
    });
    expect(mockedPrisma.telegramInboundEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        rawPayload: expect.objectContaining({
          message: expect.objectContaining({
            text: '[redacted]',
          }),
        }),
      }),
    });
    expect(recordCommunityEventMock).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      telegramUserId: '55',
      eventType: 'telegram_bot_start',
      attributionTouch: expect.objectContaining({
        sourcePlatform: 'meta',
        externalSourceId: 'tracked-link-1',
        campaign: 'spring',
        adId: 'ad-1',
      }),
    }));
    expect(ingestConversationEventMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace-key:77:bot_start',
      eventType: 'conversation_started',
      sourceType: 'tracked_link',
      sourceToken: 'tracked-link-1',
      trackedLinkId: 'tracked-link-1',
      campaign: 'spring',
      adPlatform: 'meta',
      adAccountId: 'act-1',
      campaignId: 'camp-1',
      adSetId: 'adset-1',
      adId: 'ad-1',
    }));
    expect(ingestConversationEventMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation-click:workspace-key:77:bot_start',
      eventType: 'tracked_cta_clicked',
      sourceType: 'tracked_link',
      sourceToken: 'tracked-link-1',
      trackedLinkId: 'tracked-link-1',
    }));
  });

  it('does not accept tracked-link start parameters from another workspace customer bot', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue({
      id: 'tracked-link-1',
      userId: 'user-2',
      workspaceId: 'workspace-2',
      telegramIntegrationId: 'integration-2',
      telegramChatConnectionId: 'bot-2',
      source: 'instagram',
      medium: 'story',
      campaign: 'spring',
      content: null,
      term: null,
      adPlatform: 'meta',
      adAccountId: 'act-2',
      campaignId: 'camp-2',
      adSetId: null,
      adId: null,
    } as any);

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        integrationId: 'integration-1',
        client: {},
      },
    });

    const request = buildSignedTelegramForwardingRequest({
      update_id: 178,
      message: {
        date: 1_712_345_678,
        text: '/start tracked-link-1',
        chat: { id: 999, type: 'private' },
        from: { id: 55 },
      },
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual({ handled: true, storedEventCount: 0 });
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
    expect(ingestConversationEventMock).not.toHaveBeenCalled();
  });

  it('records private customer bot messages as conversation events without audience ingestion', async () => {
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({ userId: 'user-1', workspaceId: 'workspace-1' } as any);
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValueOnce([] as any);
    mockedPrisma.telegramChatConnection.findFirst.mockResolvedValueOnce({ id: 'bot-chat-1', workspaceId: 'workspace-1', telegramIntegrationId: 'integration-1' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        integrationId: 'integration-1',
        client: {},
      },
    });
    jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    const request = buildSignedTelegramForwardingRequest({
      update_id: 177,
      message: {
        message_id: 91,
        date: 1_712_345_678,
        text: 'What does the course include?',
        chat: { id: 999, type: 'private', username: 'person_1' },
        from: { id: 55, first_name: 'Pat', last_name: 'Buyer', username: 'person_1' },
      },
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual({ handled: true, storedEventCount: 0 });
    expect(mockedPrisma.telegramInboundEvent.create).not.toHaveBeenCalled();
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
    expect(mockedPrisma.telegramChatConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        telegramChatId: '999',
        workspaceId: 'workspace-1',
        telegramIntegrationId: 'integration-1',
        userId: 'user-1',
      },
      take: 2,
    }));
    expect(ingestConversationEventMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      provider: 'telegram',
      providerAccountId: 'integration-1',
      providerUserId: '55',
      externalConversationId: '999',
      username: 'person_1',
      displayName: 'Pat Buyer',
      eventType: 'first_inbound_message',
      sourceType: 'unknown',
      metadata: expect.objectContaining({
        messageId: '91',
        telegramUserId: '55',
      }),
    }));
  });

  it('records forwarded outbound customer bot messages as first outbound conversation events', async () => {
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({ userId: 'user-1', workspaceId: 'workspace-1' } as any);
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValueOnce([] as any);
    mockedPrisma.telegramChatConnection.findFirst.mockResolvedValueOnce({ id: 'bot-chat-1', workspaceId: 'workspace-1', telegramIntegrationId: 'integration-1' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        integrationId: 'integration-1',
        client: {},
      },
    });

    const request = buildSignedTelegramForwardingRequest({
      eventId: 'evt-outbound-1',
      eventType: 'first_outbound_message',
      occurredAt: '2024-04-22T10:00:00.000Z',
      telegramUserId: '55',
      telegramChatId: '999',
      telegramUsername: 'person_1',
      telegramDisplayName: 'Pat Buyer',
      rawPayload: { message: 'Thanks for reaching out' },
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual({ handled: true, storedEventCount: 0 });
    expect(mockedPrisma.telegramInboundEvent.create).not.toHaveBeenCalled();
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
    expect(ingestConversationEventMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      provider: 'telegram',
      providerAccountId: 'integration-1',
      providerUserId: '55',
      externalConversationId: '999',
      username: 'person_1',
      displayName: 'Pat Buyer',
      externalEventId: 'telegram-conversation:workspace-key:evt-outbound-1:outbound_message',
      eventType: 'first_outbound_message',
      direction: 'outbound',
      sourceType: 'unknown',
    }));
  });

  it('uses Telegram private chat id as the conversation identity for forwarded outbound messages without a user id', async () => {
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({ userId: 'user-1', workspaceId: 'workspace-1' } as any);
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValueOnce([] as any);
    mockedPrisma.telegramChatConnection.findFirst.mockResolvedValueOnce({ id: 'bot-chat-1', workspaceId: 'workspace-1', telegramIntegrationId: 'integration-1' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        integrationId: 'integration-1',
        client: {},
      },
    });

    const request = buildSignedTelegramForwardingRequest({
      eventId: 'evt-outbound-chat-only',
      eventType: 'outbound_message',
      occurredAt: '2024-04-22T10:00:00.000Z',
      telegramChatId: '999',
      telegramUsername: 'person_1',
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual({ handled: true, storedEventCount: 0 });
    expect(ingestConversationEventMock).toHaveBeenCalledWith(expect.objectContaining({
      providerUserId: '999',
      externalId: '999',
      externalConversationId: '999',
      eventType: 'first_outbound_message',
      direction: 'outbound',
      metadata: expect.objectContaining({
        telegramUserId: null,
      }),
    }));
  });

  it('does not auto-consume a same-owner Smart Link token for a bot connected to another workspace', async () => {
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValue({
      token: 'aps_other_workspace',
      userId: 'user-1',
      pageId: 'page-1',
      variantId: 'variant-1',
      ctaId: 'cta-1',
      status: 'ACTIVE',
      expiresAt: new Date(Date.now() + 60_000),
      cta: {
        id: 'cta-1',
        type: 'TELEGRAM_BOT',
        destinationUrl: 'https://t.me/workspace_growth_bot',
      },
      page: { id: 'page-1', workspaceId: 'workspace-2' },
      variant: { id: 'variant-1' },
      visit: null,
    } as any);
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue(null as any);
    mockedPrisma.telegramChatConnection.findFirst.mockResolvedValue(null as any);
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({ userId: 'user-1', workspaceId: 'workspace-1' } as any);
    mockedPrisma.telegramInboundEvent.create.mockResolvedValue({ id: 'inbound-1' } as any);

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        integrationId: 'integration-1',
        client: {},
      },
    });
    jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    const request = buildSignedTelegramForwardingRequest({
      update_id: 78,
      message: {
        date: 1_712_345_678,
        text: '/start aps_other_workspace',
        chat: { id: 999, type: 'private' },
        from: { id: 55 },
      },
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual({ handled: true, storedEventCount: 1 });
    expect(recordCommunityEventMock).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      metadata: expect.objectContaining({
        smartLinkPageId: null,
      }),
      attributionTouch: undefined,
    }));
    expect(mockedPrisma.smartLinkTrackingToken.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.smartLinkTrackingToken.update).not.toHaveBeenCalled();
  });

  it('claims Smart Link tokens after recording Telegram conversation and community events', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    mockedPrisma.smartLinkTrackingToken.findUnique
      .mockResolvedValueOnce({
        token: 'aps_workspace_token',
        userId: 'user-1',
        pageId: 'page-1',
        variantId: 'variant-1',
        ctaId: 'cta-1',
        visitId: 'visit-1',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'launch',
        utmTerm: null,
        utmContent: null,
        status: 'ACTIVE',
        expiresAt,
        cta: {
          id: 'cta-1',
          type: 'TELEGRAM_BOT',
          destinationUrl: 'https://t.me/workspace_growth_bot',
        },
        page: { id: 'page-1', workspaceId: 'workspace-1' },
        variant: { id: 'variant-1' },
        visit: { referrer: 'https://instagram.com', url: '/p/waitlist' },
      } as any)
      .mockResolvedValueOnce({ metadata: {}, status: 'ACTIVE', expiresAt } as any)
      .mockResolvedValueOnce({ token: 'aps_workspace_token', status: 'CONSUMED' } as any)
      .mockResolvedValueOnce({ metadata: { autoConsumedBy: 'telegram_customer_bot_webhook' } } as any);
    mockedPrisma.telegramInboundEvent.create.mockResolvedValue({ id: 'inbound-1' } as any);
    recordCommunityEventMock.mockResolvedValueOnce({ id: 'event-1', attributionTouchId: 'touch-1' });

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        integrationId: 'integration-1',
        client: {},
      },
    });
    jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    const request = buildSignedTelegramForwardingRequest({
      update_id: 79,
      message: {
        date: 1_712_345_678,
        text: '/start aps_workspace_token',
        chat: { id: 999, type: 'private' },
        from: { id: 55 },
      },
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual({ handled: true, storedEventCount: 1 });
    expect(mockedPrisma.smartLinkTrackingToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ token: 'aps_workspace_token', status: 'ACTIVE' }),
      data: expect.objectContaining({ status: 'CONSUMED', attributionTouchId: 'touch-1' }),
    }));
    expect(ingestConversationEventMock.mock.invocationCallOrder[0]).toBeLessThan(
      mockedPrisma.smartLinkTrackingToken.updateMany.mock.invocationCallOrder[0],
    );
    expect(recordCommunityEventMock.mock.invocationCallOrder[0]).toBeLessThan(
      mockedPrisma.smartLinkTrackingToken.updateMany.mock.invocationCallOrder[0],
    );
    expect(mockedPrisma.smartLinkTrackingToken.update).not.toHaveBeenCalled();
  });

  it('keeps durable Telegram writes when Smart Link token claiming loses a replay race', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    mockedPrisma.smartLinkTrackingToken.findUnique.mockResolvedValue({ metadata: {}, status: 'ACTIVE', expiresAt } as any);
    mockedPrisma.smartLinkTrackingToken.updateMany.mockResolvedValueOnce({ count: 0 } as any);
    mockedPrisma.telegramInboundEvent.create.mockResolvedValue({ id: 'inbound-1' } as any);

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        userId: 'user-1',
        integrationId: 'integration-1',
        client: {},
      },
    });
    service['ingress']['resolveEventWorkspace'] = jest.fn().mockResolvedValue({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      integrationId: 'integration-1',
      trackedLinkId: null,
      chatConnectionId: null,
      trackedLink: null,
      smartLinkToken: {
        token: 'aps_race_token',
        pageId: 'page-1',
        variantId: 'variant-1',
        ctaId: 'cta-1',
        visitId: 'visit-1',
        visitorId: 'visitor-1',
        sessionId: 'session-1',
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'launch',
        utmTerm: null,
        utmContent: null,
        visit: null,
      },
      timeZone: 'UTC',
    });
    jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    const request = buildSignedTelegramForwardingRequest({
      update_id: 80,
      message: {
        date: 1_712_345_678,
        text: '/start aps_race_token',
        chat: { id: 999, type: 'private' },
        from: { id: 55 },
      },
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual(expect.objectContaining({ handled: true }));
    expect(recordCommunityEventMock).toHaveBeenCalled();
    expect(ingestConversationEventMock).toHaveBeenCalled();
    expect(mockedPrisma.smartLinkTrackingToken.update).not.toHaveBeenCalled();
  });

  it('ignores bot start updates on the channel tracker webhook', async () => {
    const service = new TelegramTrackingService({} as any);
    mockChannelTracker();

    const result = await service.handleChannelTrackerWebhook({
      update_id: 88,
      message: {
        date: 1_712_345_678,
        text: '/start tracked-link-1',
        chat: { id: 999, type: 'private' },
        from: { id: 55 },
      },
    } as any);

    expect(result).toEqual({ handled: false, storedEventCount: 0 });
    expect(mockedPrisma.telegramInboundEvent.create).not.toHaveBeenCalled();
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
    expect(ingestConversationEventMock).not.toHaveBeenCalled();
  });

  it('skips ambiguous public channel tracker chat matches instead of picking a workspace', async () => {
    mockedPrisma.telegramTrackedLink.findFirst.mockResolvedValue(null as any);
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValueOnce([
      { id: 'chat-1', userId: 'user-1', workspaceId: 'workspace-1', telegramIntegrationId: 'integration-1' },
      { id: 'chat-2', userId: 'user-1', workspaceId: 'workspace-2', telegramIntegrationId: 'integration-2' },
    ] as any);

    const service = new TelegramTrackingService({} as any);
    mockChannelTracker();

    const result = await service.handleChannelTrackerWebhook({
      update_id: 89,
      chat_member: {
        date: 1_712_345_678,
        chat: { id: -100123, type: 'channel', title: 'Growth Channel' },
        old_chat_member: { status: 'left', user: { id: 55 } },
        new_chat_member: { status: 'member', user: { id: 55 } },
      },
    } as any);

    expect(result).toEqual({ handled: true, storedEventCount: 0 });
    expect(mockedPrisma.telegramInboundEvent.create).not.toHaveBeenCalled();
    expect(recordCommunityEventMock).not.toHaveBeenCalled();
    expect(mockedLogger.warn).toHaveBeenCalledWith('telegram_webhook_ambiguous_chat_connection', expect.objectContaining({
      telegramChatId: '-100123',
      workspaceId: null,
    }));
  });

  it('stops member count snapshots before the next channel when aborted', async () => {
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      {
        id: 'chat-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        telegramIntegrationId: 'integration-1',
        telegramChatId: '-1001',
        chatType: 'CHANNEL',
        telegramIntegration: { id: 'integration-1' },
      },
      {
        id: 'chat-2',
        userId: 'user-2',
        workspaceId: 'workspace-2',
        telegramIntegrationId: 'integration-2',
        telegramChatId: '-1002',
        chatType: 'CHANNEL',
        telegramIntegration: { id: 'integration-2' },
      },
    ] as any);
    const abortController = new AbortController();
    const abortError = new Error('scheduler lease lost');
    const client = new TelegramApiClient('tracker-token');
    const getChatMemberCount = jest.spyOn(client, 'getChatMemberCount').mockResolvedValue(42);
    mockedPrisma.telegramInboundEvent.upsert.mockImplementationOnce(async () => {
      abortController.abort(abortError);
      return {} as any;
    });
    const service = new TelegramTrackingService({} as any);
    mockChannelTracker(client);
    jest.spyOn(telegramTrackingScope, 'getUserTimeZone').mockResolvedValue('UTC');
    jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    await expect(service.recordDailyMemberCountSnapshots(abortController.signal)).rejects.toBe(abortError);

    expect(getChatMemberCount).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.telegramInboundEvent.upsert).toHaveBeenCalledTimes(1);
    expect(telegramDailyAggregates.rebuildDailyAggregates).not.toHaveBeenCalled();
  });

  it('keeps snapshot failures isolated to the affected channel', async () => {
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      {
        id: 'chat-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        telegramIntegrationId: 'integration-1',
        telegramChatId: '-1001',
      },
      {
        id: 'chat-2',
        userId: 'user-2',
        workspaceId: 'workspace-2',
        telegramIntegrationId: 'integration-2',
        telegramChatId: '-1002',
      },
    ] as any);
    const client = new TelegramApiClient('tracker-token');
    const providerError = new Error('member count unavailable');
    jest.spyOn(client, 'getChatMemberCount').mockRejectedValueOnce(providerError).mockResolvedValueOnce(42);
    mockChannelTracker(client);
    jest.spyOn(telegramTrackingScope, 'getUserTimeZone').mockResolvedValue('UTC');
    const rebuild = jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    const dates = await new TelegramTrackingService().recordDailyMemberCountSnapshots();

    expect(dates.has('user-1:workspace-1')).toBe(false);
    expect(dates.get('user-2:workspace-2')?.size).toBe(1);
    expect(mockedPrisma.telegramInboundEvent.upsert).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.telegramInboundEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId_dedupeKey: {
          workspaceId: 'workspace-2',
          dedupeKey: expect.stringMatching(/^snapshot:chat-2:/),
        },
      }),
      create: expect.objectContaining({ memberCount: 42, telegramChatConnectionId: 'chat-2' }),
    }));
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith('user-2', 'workspace-2', expect.any(String));
    expect(mockedLogger.warn).toHaveBeenCalledWith('telegram_member_count_snapshot_failed', expect.objectContaining({
      telegramChatId: '-1001',
      message: providerError.message,
    }));
  });

  it('rebuilds daily aggregates for acquired users and member count deltas', async () => {
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue({ id: 'integration-1' } as any);
    mockedPrisma.telegramInboundEvent.findMany
      .mockResolvedValueOnce([
        {
          eventType: 'CHANNEL_JOIN',
          telegramUserId: 'user-a',
          dedupeKey: 'dedupe-1',
          telegramChatConnectionId: 'chat-1',
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T08:00:00.000Z'),
        },
        {
          eventType: 'BOT_START',
          telegramUserId: 'user-b',
          dedupeKey: 'dedupe-2',
          telegramChatConnectionId: 'bot-1',
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T09:00:00.000Z'),
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          telegramChatConnectionId: 'chat-1',
          memberCount: 10,
          eventDate: new Date('2026-03-31T00:00:00.000Z'),
          occurredAt: new Date('2026-03-31T08:00:00.000Z'),
        },
        {
          telegramChatConnectionId: 'chat-1',
          memberCount: 13,
          eventDate: new Date('2026-04-01T00:00:00.000Z'),
          occurredAt: new Date('2026-04-01T08:00:00.000Z'),
        },
      ] as any);
    mockedPrisma.telegramChatConnection.findMany.mockResolvedValue([
      { id: 'chat-1', telegramChatId: '-1001', chatType: 'CHANNEL' },
      { id: 'bot-1', telegramChatId: '999', chatType: 'BOT' },
    ] as any);

    await telegramDailyAggregates.rebuildDailyAggregates('user-1', 'workspace-1', '2026-04-01');

    expect(mockedPrisma.telegramDailyAggregate.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', date: new Date('2026-04-01T00:00:00.000Z') },
    });
    expect(mockedPrisma.telegramDailyAggregate.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({ metricKey: 'ACQUIRED_USERS', metricValue: 2, dimensionKey: 'all' }),
        expect.objectContaining({ metricKey: 'MEMBER_COUNT_DELTA', metricValue: 3, dimensionKey: 'all' }),
        expect.objectContaining({ telegramChatConnectionId: 'chat-1', metricKey: 'OBSERVED_JOINS', metricValue: 1 }),
      ]),
    }));
  });

  it('stores normalized forwarded bot start events without a Telegram webhook payload', async () => {
    mockedPrisma.telegramInboundEvent.create.mockRejectedValueOnce({ code: 'P2002' });

    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        integrationId: 'integration-1',
        client: {},
      },
    });
    service['ingress']['resolveEventWorkspace'] = jest.fn().mockResolvedValue({
      userId: 'workspace-user-1',
      workspaceId: 'workspace-1',
      integrationId: 'integration-1',
      trackedLinkId: 'link-1',
      trackedLink: {
        id: 'link-1',
        source: 'instagram',
        medium: 'story',
        campaign: 'spring',
        content: null,
        term: null,
        adId: 'ad-1',
        adSetId: 'set-1',
        campaignId: 'cmp-1',
        adPlatform: 'meta',
        adAccountId: 'act_1',
      },
      chatConnectionId: 'chat-1',
      timeZone: 'UTC',
    });
    jest.spyOn(telegramDailyAggregates, 'rebuildDailyAggregates').mockResolvedValue(undefined);

    const request = buildSignedTelegramForwardingRequest({
      eventId: 'evt-777',
      eventType: 'bot_start',
      occurredAt: '2024-04-22T00:00:00.000Z',
      telegramUserId: '77',
      telegramChatId: '999',
      telegramChatUsername: 'person_1',
      startParameter: 'link_123',
    });

    const result = await service.handleCustomerBotWebhook('workspace-key', request as any);

    expect(result).toEqual({ handled: true, storedEventCount: 0 });
    expect(recordCommunityEventMock).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'workspace-user-1',
      telegramUserId: '77',
      dedupeKey: 'workspace-key:evt-777:bot_start',
      attributionTouch: expect.objectContaining({
        source: 'instagram',
        medium: 'story',
        externalCampaignId: 'cmp-1',
      }),
    }));
    expect(ingestConversationEventMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'workspace-user-1',
      providerUserId: '77',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace-key:evt-777:bot_start',
      eventType: 'conversation_started',
      sourceType: 'tracked_link',
    }));
    expect(ingestConversationEventMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'workspace-user-1',
      providerUserId: '77',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation-click:workspace-key:evt-777:bot_start',
      eventType: 'tracked_cta_clicked',
      sourceType: 'tracked_link',
    }));
  });

  it('rejects forwarded bot start events without an event id', async () => {
    const service = new TelegramTrackingService({} as any);
    service['ingress']['resolveCustomerBotWebhookContext'] = jest.fn().mockResolvedValue({
      forwardingSecret: 'forward-secret',
      botContext: {
        botKey: 'workspace-key',
        botToken: '',
        botUsername: 'workspace_growth_bot',
        integrationId: 'integration-1',
        client: {},
      },
    });

    const request = buildSignedTelegramForwardingRequest({
      eventType: 'bot_start',
      telegramUserId: '77',
    });

    await expect(service.handleCustomerBotWebhook('workspace-key', request as any)).rejects.toThrow(
      'Telegram forwarding eventId is required',
    );
  });
});
