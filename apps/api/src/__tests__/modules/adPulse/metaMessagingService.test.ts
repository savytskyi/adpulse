jest.mock('../../../lib/database', () => ({
  $queryRaw: jest.fn(),
  messagingConnection: {
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
}));

const assertActiveSubscriptionMock = jest.fn();
const encryptMock = jest.fn((value: string) => `encrypted:${value}`);
const ingestConversationEventMock = jest.fn();
const findTrackingTokenMock = jest.fn();
const markTrackingTokenConsumedMock = jest.fn();
const mockLogger = {
  info: jest.fn(),
  warn: jest.fn(),
};

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: assertActiveSubscriptionMock,
  assertActiveWorkspaceSubscription: assertActiveSubscriptionMock,
  hasActiveWorkspaceSubscription: jest.fn().mockResolvedValue(true),
}));

jest.mock('../../../lib/logger', () => ({
  logger: mockLogger,
}));

jest.mock('../../../lib/tokenEncryption', () => ({
  tokenEncryptionService: {
    encrypt: encryptMock,
  },
}));

jest.mock('../../../modules/adPulse/conversations/conversationEventService', () => {
  const actual = jest.requireActual('../../../modules/adPulse/conversations/conversationEventService');
  return {
    ...actual,
    conversationEventService: {
      ingestConversationEvent: ingestConversationEventMock,
    },
  };
});

jest.mock('../../../modules/adPulse/smartLinks/smartLinkPagesService', () => ({
  smartLinkPagesService: {
    findTrackingToken: findTrackingTokenMock,
    markTrackingTokenConsumed: markTrackingTokenConsumedMock,
  },
}));

jest.mock('axios');

import axios from 'axios';
import prisma from '../../../lib/database';
import { createHash } from 'node:crypto';
import { metaMessagingService } from '../../../modules/adPulse/conversations/metaMessagingService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedAxios = axios as jest.Mocked<typeof axios>;
const originalMetaMessagingApiVersion = process.env.AD_PULSE_META_MESSAGING_API_VERSION;
const originalMetaAudienceApiVersion = process.env.AD_PULSE_META_AUDIENCE_API_VERSION;
const originalMetaApiVersion = process.env.AD_PULSE_META_API_VERSION;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function buildPayload(object: 'page' | 'instagram', accountId: string) {
  return {
    object,
    entry: [{
      id: accountId,
      messaging: [{
        sender: { id: 'external-user-1' },
        recipient: { id: accountId },
        timestamp: 1713770400000,
        message: {
          mid: 'mid.1',
          text: 'private message body',
          referral: { ref: 'aps_token_1' },
        },
      }],
    }],
  };
}

function buildSmartLinkToken(provider: 'facebook_messenger' | 'instagram_messaging') {
  return {
    token: 'aps_token_1',
    userId: 'user-1',
    pageId: 'page-1',
    page: { workspaceId: 'workspace-1' },
    variantId: 'variant-1',
    ctaId: 'cta-1',
    visitId: 'visit-1',
    visitorId: 'visitor-1',
    sessionId: 'session-1',
    utmSource: provider === 'instagram_messaging' ? 'instagram' : 'facebook',
    utmMedium: 'dm',
    utmCampaign: 'launch',
    utmContent: null,
    utmTerm: null,
    metadata: { destinationProvider: provider },
    cta: {
      destinationUrl: provider === 'instagram_messaging'
        ? 'https://instagram.com/adpulse'
        : 'https://m.me/adpulse',
    },
    visit: { referrer: provider === 'instagram_messaging' ? 'https://instagram.com/' : 'https://facebook.com/', url: 'https://example.test/smart' },
  };
}

describe('metaMessagingService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.AD_PULSE_META_MESSAGING_API_VERSION;
    delete process.env.AD_PULSE_META_AUDIENCE_API_VERSION;
    delete process.env.AD_PULSE_META_API_VERSION;
    assertActiveSubscriptionMock.mockResolvedValue(undefined);
    ingestConversationEventMock.mockResolvedValue({ attributionTouchId: 'touch-1' });
    mockedPrisma.messagingConnection.findFirst.mockResolvedValue(null as any);
    mockedPrisma.$queryRaw.mockResolvedValue([] as any);
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([{
      id: 'connection-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'facebook_messenger',
      providerAccountId: 'page-1',
    }] as any);
    mockedPrisma.messagingConnection.update.mockResolvedValue({} as any);
    mockedPrisma.messagingConnection.create.mockResolvedValue({ id: 'connection-1' } as any);
    mockedAxios.post.mockResolvedValue({ data: { success: true } } as any);
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
    findTrackingTokenMock.mockResolvedValue(buildSmartLinkToken('facebook_messenger'));
    markTrackingTokenConsumedMock.mockResolvedValue({ token: 'aps_token_1' });
  });

  afterAll(() => {
    restoreEnv('AD_PULSE_META_MESSAGING_API_VERSION', originalMetaMessagingApiVersion);
    restoreEnv('AD_PULSE_META_AUDIENCE_API_VERSION', originalMetaAudienceApiVersion);
    restoreEnv('AD_PULSE_META_API_VERSION', originalMetaApiVersion);
  });

  it.each([
    { object: 'page' as const, provider: 'facebook_messenger' },
    { object: 'instagram' as const, provider: 'instagram_messaging' },
  ])('normalizes $provider inbound messages without storing message bodies', async ({ object, provider }) => {
    findTrackingTokenMock.mockResolvedValueOnce(buildSmartLinkToken(provider));
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([{
      id: 'connection-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider,
      providerAccountId: 'page-1',
    }] as any);

    const result = await metaMessagingService.handleWebhook(buildPayload(object, 'page-1'));

    expect(result).toEqual(expect.objectContaining({ received: true, processed: 2, skipped: 0 }));
    expect(mockLogger.info).toHaveBeenCalledWith('meta_messaging_webhook_received', expect.objectContaining({
      object,
      entryCount: 1,
      eventCount: 1,
    }));
    expect(mockLogger.info).toHaveBeenCalledWith('meta_messaging_webhook_completed', expect.objectContaining({
      eventCount: 1,
      processed: 2,
      skipped: 0,
      errorCount: 0,
    }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      provider,
      providerAccountId: 'page-1',
      providerUserId: 'external-user-1',
      externalConversationId: 'page-1:external-user-1',
      externalEventId: `${provider}-conversation-start:page-1:external-user-1`,
      eventType: 'conversation_started',
      sourceToken: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      campaign: 'launch',
    }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      externalEventId: `${provider}-message:mid.1`,
      eventType: 'first_inbound_message',
      metadata: expect.objectContaining({ providerAccountId: 'page-1', messageId: 'mid.1' }),
    }));
    expect(ingestConversationEventMock.mock.calls[0][0].rawPayload.entry[0].messaging[0].message.text).toBe('[redacted]');
    expect(JSON.stringify(ingestConversationEventMock.mock.calls)).not.toContain('aps_token_1');
    expect(markTrackingTokenConsumedMock).toHaveBeenCalledWith('aps_token_1', expect.objectContaining({
      attributionTouchId: 'touch-1',
    }));
  });

  it('does not consume a Smart Link token for a different messaging provider', async () => {
    findTrackingTokenMock.mockResolvedValueOnce(buildSmartLinkToken('facebook_messenger'));
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([{
      id: 'connection-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram_messaging',
      providerAccountId: 'page-1',
    }] as any);

    await metaMessagingService.handleWebhook(buildPayload('instagram', 'page-1'));

    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      provider: 'instagram_messaging',
      sourceToken: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      sourceType: 'tracked_link',
      campaign: null,
    }));
    expect(markTrackingTokenConsumedMock).not.toHaveBeenCalled();
  });

  it('skips payloads without a matching messaging connection', async () => {
    mockedPrisma.messagingConnection.findMany
      .mockResolvedValueOnce([] as any)
      .mockResolvedValueOnce([] as any);

    const result = await metaMessagingService.handleWebhook(buildPayload('page', 'page-1'));

    expect(result).toEqual({ received: true, processed: 0, skipped: 1, errors: [] });
    expect(mockLogger.warn).toHaveBeenCalledWith('meta_messaging_webhook_event_skipped', expect.objectContaining({
      provider: 'facebook_messenger',
      accountId: 'page-1',
      reason: 'connection_not_found',
      matchCount: 0,
      senderId: 'external-user-1',
      recipientId: 'page-1',
      eventKind: 'message',
      providerEventId: 'mid.1',
    }));
    expect(ingestConversationEventMock).not.toHaveBeenCalled();
  });

  it('processes Page-object webhooks through a linked Instagram messaging connection', async () => {
    findTrackingTokenMock.mockResolvedValueOnce(buildSmartLinkToken('instagram_messaging'));
    mockedPrisma.messagingConnection.findMany
      .mockResolvedValueOnce([] as any)
      .mockResolvedValueOnce([{
        id: 'connection-ig-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        metadata: { webhookSubscriptionTargetId: 'page-1', linkedPageId: 'page-1' },
      }] as any);

    const result = await metaMessagingService.handleWebhook(buildPayload('page', 'page-1'));

    expect(result).toEqual(expect.objectContaining({ received: true, processed: 2, skipped: 0 }));
    expect(mockedPrisma.messagingConnection.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        provider: 'instagram_messaging',
        OR: [
          { metadata: { path: ['webhookSubscriptionTargetId'], equals: 'page-1' } },
          { metadata: { path: ['linkedPageId'], equals: 'page-1' } },
        ],
      }),
    }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      externalConversationId: 'ig-1:external-user-1',
      externalEventId: 'instagram_messaging-conversation-start:ig-1:external-user-1',
    }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      externalEventId: 'instagram_messaging-message:mid.1',
      metadata: expect.objectContaining({
        providerEventType: 'instagram_inbound_message',
        metaRecipientId: 'page-1',
      }),
    }));
    expect(ingestConversationEventMock.mock.calls[0][0].rawPayload.object).toBe('instagram');
    expect(ingestConversationEventMock.mock.calls[0][0].rawPayload.entry[0].id).toBe('ig-1');
    expect(mockLogger.info).toHaveBeenCalledWith('meta_messaging_webhook_event_processed', expect.objectContaining({
      provider: 'instagram_messaging',
      webhookObjectProvider: 'facebook_messenger',
      accountId: 'page-1',
      resolvedAccountId: 'ig-1',
    }));
  });

  it('logs and skips ambiguous Meta messaging connection matches', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      { id: 'connection-1', userId: 'user-1', providerAccountId: 'ig-1' },
      { id: 'connection-2', userId: 'user-2', providerAccountId: 'ig-1' },
    ] as any);

    const result = await metaMessagingService.handleWebhook(buildPayload('instagram', 'ig-1'));

    expect(result).toEqual({ received: true, processed: 0, skipped: 1, errors: [] });
    expect(mockLogger.warn).toHaveBeenCalledWith('meta_messaging_webhook_event_skipped', expect.objectContaining({
      provider: 'instagram_messaging',
      accountId: 'ig-1',
      reason: 'ambiguous_connection',
      matchCount: 2,
    }));
    expect(ingestConversationEventMock).not.toHaveBeenCalled();
  });

  it('normalizes echo messages as outbound milestones for the recipient person', async () => {
    findTrackingTokenMock.mockResolvedValueOnce(null);
    const result = await metaMessagingService.handleWebhook({
      object: 'page',
      entry: [{
        id: 'page-1',
        messaging: [{
          sender: { id: 'page-1' },
          recipient: { id: 'external-user-1' },
          timestamp: 1713770400000,
          message: {
            mid: 'mid.outbound',
            is_echo: true,
            text: 'private outbound body',
          },
        }],
      }],
    });

    expect(result).toEqual(expect.objectContaining({ received: true, processed: 2, skipped: 0 }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      provider: 'facebook_messenger',
      providerAccountId: 'page-1',
      providerUserId: 'external-user-1',
      externalConversationId: 'page-1:external-user-1',
      externalEventId: 'facebook_messenger-message:mid.outbound',
      eventType: 'first_outbound_message',
      direction: 'outbound',
      metadata: expect.objectContaining({ providerEventType: 'facebook_messenger_outbound_message' }),
    }));
    expect(ingestConversationEventMock.mock.calls[1][0].rawPayload.entry[0].messaging[0].message.text).toBe('[redacted]');
  });

  it('uses the non-business participant as the lead when Meta sender is the connected account', async () => {
    findTrackingTokenMock.mockResolvedValueOnce(null);

    await metaMessagingService.handleWebhook({
      object: 'page',
      entry: [{
        id: 'page-1',
        messaging: [{
          sender: { id: 'page-1', name: 'Our Brand' },
          recipient: { id: 'lead-user-1', name: 'Actual Lead' },
          timestamp: 1713770400000,
          message: {
            mid: 'mid.swapped',
            text: 'private inbound body',
          },
        }],
      }],
    });

    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      provider: 'facebook_messenger',
      providerAccountId: 'page-1',
      providerUserId: 'lead-user-1',
      displayName: 'Actual Lead',
      externalConversationId: 'page-1:lead-user-1',
    }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      providerUserId: 'lead-user-1',
      displayName: 'Actual Lead',
      eventType: 'first_inbound_message',
    }));
    expect(ingestConversationEventMock.mock.calls[0][0].displayName).not.toBe('Our Brand');
  });

  it('stores manual Meta messaging connections separately from ads and audience integrations', async () => {
    await metaMessagingService.manualConnect(testScope, {
      provider: 'instagram_messaging',
      providerAccountId: 'ig-account-1',
      displayName: 'IG sales DMs',
      accessToken: 'meta-token-1',
      webhookVerifyToken: 'verify-token-1',
      metadata: { setupSource: 'test', linkedPageId: 'page-1' },
    });

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/page-1/subscribed_apps',
      expect.any(URLSearchParams),
      expect.objectContaining({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    );
    expect(assertActiveSubscriptionMock).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'instagram_messaging',
        providerAccountId: 'ig-account-1',
        displayName: 'IG sales DMs',
        encryptedAccessToken: 'encrypted:meta-token-1',
        webhookVerifyTokenHash: createHash('sha256').update('verify-token-1').digest('hex'),
        status: 'connected',
        permissions: ['instagram_manage_messages', 'pages_manage_metadata', 'pages_read_engagement'],
        metadata: expect.objectContaining({
          setupMode: 'manual',
          setupSource: 'test',
          linkedPageId: 'page-1',
          webhookSubscriptionTargetId: 'page-1',
        }),
      }),
    });
  });
});
