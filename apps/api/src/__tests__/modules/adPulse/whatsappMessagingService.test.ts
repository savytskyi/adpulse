jest.mock('../../../lib/database', () => ({
  messagingConnection: {
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
}));

const assertActiveSubscriptionMock = jest.fn();
const ingestConversationEventMock = jest.fn();
const findTrackingTokenMock = jest.fn();
const markTrackingTokenConsumedMock = jest.fn();

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: assertActiveSubscriptionMock,
  assertActiveWorkspaceSubscription: assertActiveSubscriptionMock,
  hasActiveWorkspaceSubscription: jest.fn().mockResolvedValue(true),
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

import prisma from '../../../lib/database';
import { createHash } from 'node:crypto';
import {
  extractWhatsAppSourceToken,
  whatsappMessagingService,
} from '../../../modules/adPulse/conversations/whatsappMessagingService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

function buildPayload(messageOverrides: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'waba-1',
      changes: [{
        field: 'messages',
        value: {
          metadata: {
            phone_number_id: 'phone-number-1',
          },
          contacts: [{
            wa_id: '15551234567',
            profile: { name: 'Pat Buyer' },
          }],
          messages: [{
            from: '15551234567',
            id: 'wamid.1',
            timestamp: '1713770400',
            type: 'text',
            text: { body: 'Hello Ref: ap=aps_token_1' },
            ...messageOverrides,
          }],
        },
      }],
    }],
  };
}

describe('whatsappMessagingService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    assertActiveSubscriptionMock.mockResolvedValue(undefined);
    ingestConversationEventMock.mockResolvedValue({ attributionTouchId: 'touch-1' });
    mockedPrisma.messagingConnection.findFirst.mockResolvedValue({
      id: 'connection-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      providerAccountId: 'phone-number-1',
    } as any);
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([{
      id: 'connection-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      providerAccountId: 'phone-number-1',
    }] as any);
    mockedPrisma.messagingConnection.update.mockResolvedValue({} as any);
    mockedPrisma.messagingConnection.create.mockResolvedValue({ id: 'connection-1' } as any);
    findTrackingTokenMock.mockResolvedValue({
      token: 'aps_token_1',
      userId: 'user-1',
      page: { workspaceId: 'workspace-1' },
      cta: { type: 'WHATSAPP' },
      pageId: 'page-1',
      variantId: 'variant-1',
      ctaId: 'cta-1',
      visitId: 'visit-1',
      visitorId: 'visitor-1',
      sessionId: 'session-1',
      utmSource: 'instagram',
      utmMedium: 'dm',
      utmCampaign: 'launch',
      utmContent: null,
      utmTerm: null,
      visit: { referrer: 'https://instagram.com/', url: 'https://example.test/smart' },
    });
    markTrackingTokenConsumedMock.mockResolvedValue({ token: 'aps_token_1' });
  });

  it('extracts source tokens from WhatsApp text and referral URLs', () => {
    expect(extractWhatsAppSourceToken({ text: { body: 'Ref: ap=aps_123456' } })).toBe('aps_123456');
    expect(extractWhatsAppSourceToken({ referral: { source_url: 'https://example.test/?adpulse_click_id=aps_referral' } })).toBe('aps_referral');
  });

  it('normalizes inbound messages into conversation start and first inbound events without message bodies', async () => {
    const phoneHash = createHash('sha256').update('+15551234567').digest('hex');
    const hashedWaId = `wa_hash:${phoneHash}`;
    const result = await whatsappMessagingService.handleWebhook(buildPayload());

    expect(result).toEqual(expect.objectContaining({ received: true, processed: 2, skipped: 0 }));
    expect(ingestConversationEventMock).toHaveBeenCalledTimes(2);
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      provider: 'whatsapp_business',
      providerAccountId: 'phone-number-1',
      providerUserId: hashedWaId,
      phone: '+15551234567',
      displayName: 'Pat Buyer',
      externalConversationId: `phone-number-1:${hashedWaId}`,
      externalEventId: `whatsapp-conversation-start:phone-number-1:${hashedWaId}`,
      eventType: 'conversation_started',
      sourceToken: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      campaign: 'launch',
      metadata: expect.objectContaining({ providerEventType: 'whatsapp_conversation_started' }),
    }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      externalEventId: 'whatsapp-message:wamid.1',
      eventType: 'first_inbound_message',
      metadata: expect.objectContaining({
        providerEventType: 'whatsapp_inbound_message',
        phoneHash,
      }),
    }));
    const firstCall = ingestConversationEventMock.mock.calls[0][0];
    expect(firstCall.rawPayload.value.messages[0].from).toBe(hashedWaId);
    expect(firstCall.rawPayload.value.messages[0].text).toBe('[redacted]');
    expect(JSON.stringify(ingestConversationEventMock.mock.calls)).not.toContain('aps_token_1');
    expect(markTrackingTokenConsumedMock).toHaveBeenCalledWith('aps_token_1', expect.objectContaining({
      attributionTouchId: 'touch-1',
      metadata: expect.objectContaining({ waIdHash: phoneHash }),
    }));
  });

  it('uses stable event ids so repeated WhatsApp webhooks dedupe downstream', async () => {
    const hashedWaId = `wa_hash:${createHash('sha256').update('+15551234567').digest('hex')}`;
    await whatsappMessagingService.handleWebhook(buildPayload());
    await whatsappMessagingService.handleWebhook(buildPayload());

    const externalEventIds = ingestConversationEventMock.mock.calls.map((call) => call[0].externalEventId);
    expect(externalEventIds).toEqual([
      `whatsapp-conversation-start:phone-number-1:${hashedWaId}`,
      'whatsapp-message:wamid.1',
      `whatsapp-conversation-start:phone-number-1:${hashedWaId}`,
      'whatsapp-message:wamid.1',
    ]);
  });

  it('prefers the exact phone-number connection when a WABA has multiple phone numbers', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([{
      id: 'connection-phone-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      providerAccountId: 'phone-number-1',
    }] as any);

    const result = await whatsappMessagingService.handleWebhook(buildPayload());

    expect(result).toEqual(expect.objectContaining({ received: true, processed: 2, skipped: 0 }));
    expect(mockedPrisma.messagingConnection.findMany).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.messagingConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        provider: 'whatsapp_business',
        providerAccountId: 'phone-number-1',
      }),
    }));
    expect(ingestConversationEventMock).toHaveBeenCalled();
  });

  it('normalizes sent WhatsApp status webhooks as outbound milestones', async () => {
    const payload = {
      entry: [{
        id: 'waba-1',
        changes: [{
          value: {
            metadata: { phone_number_id: 'phone-number-1' },
            statuses: [{
              id: 'wamid.outbound',
              recipient_id: '15551234567',
              status: 'sent',
              timestamp: '1713770500',
              conversation: { id: 'conversation-1', origin: { type: 'marketing' } },
            }],
          },
        }],
      }],
    };

    await whatsappMessagingService.handleWebhook(payload);

    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      externalConversationId: 'conversation-1',
      externalEventId: 'whatsapp-conversation-start:conversation-1',
      eventType: 'conversation_started',
      direction: 'outbound',
      phone: '+15551234567',
      metadata: expect.objectContaining({ providerEventType: 'whatsapp_conversation_started' }),
    }));
    expect(ingestConversationEventMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      externalConversationId: 'conversation-1',
      externalEventId: 'whatsapp-status:wamid.outbound:sent',
      eventType: 'first_outbound_message',
      direction: 'outbound',
      metadata: expect.objectContaining({ providerEventType: 'whatsapp_template_sent' }),
    }));
  });

  it('skips payloads without a matching WhatsApp connection', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([] as any);

    const result = await whatsappMessagingService.handleWebhook(buildPayload());

    expect(result).toEqual({ received: true, processed: 0, skipped: 1, errors: [] });
    expect(ingestConversationEventMock).not.toHaveBeenCalled();
  });

  it('can resolve webhooks by stored WABA metadata when phone number id is missing', async () => {
    const payload = buildPayload() as any;
    delete payload.entry[0].changes[0].value.metadata;

    await whatsappMessagingService.handleWebhook(payload);

    expect(mockedPrisma.messagingConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          { providerAccountId: 'waba-1' },
          { metadata: { path: ['wabaId'], equals: 'waba-1' } },
        ]),
      }),
    }));
    expect(ingestConversationEventMock).toHaveBeenCalled();
  });

  it('skips ambiguous duplicate WhatsApp connections instead of choosing the wrong workspace', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      { id: 'connection-1', userId: 'user-1', workspaceId: 'workspace-1', providerAccountId: 'phone-number-1' },
      { id: 'connection-2', userId: 'user-2', workspaceId: 'workspace-2', providerAccountId: 'phone-number-1' },
    ] as any);

    const result = await whatsappMessagingService.handleWebhook(buildPayload());

    expect(result).toEqual({ received: true, processed: 0, skipped: 1, errors: [] });
    expect(ingestConversationEventMock).not.toHaveBeenCalled();
  });

  it('throws after ingestion errors so WhatsApp can retry transient failures', async () => {
    ingestConversationEventMock.mockRejectedValueOnce(new Error('database unavailable'));

    await expect(whatsappMessagingService.handleWebhook(buildPayload())).rejects.toThrow('WhatsApp messaging webhook processing failed');
    expect(mockedPrisma.messagingConnection.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'connection-1' },
      data: { lastError: 'WhatsApp webhook processing failed' },
    }));
  });
});
