jest.mock('../../../lib/database', () => {
  const databaseMock = {
    $queryRaw: jest.fn(),
    $transaction: jest.fn(async (callback: (tx: unknown) => unknown) => callback(databaseMock)),
    conversation: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    adPulseAttributionTouch: {
      updateMany: jest.fn(),
    },
    adPulseEvent: {
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    person: {
      findUnique: jest.fn(),
    },
    personEvent: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findFirstOrThrow: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  return databaseMock;
});

const resolvePersonMock = jest.fn();
const recordAttributionTouchMock = jest.fn();
const recordEventMock = jest.fn();

jest.mock('../../../modules/adPulse/events/identityResolutionService', () => ({
  identityResolutionService: {
    resolvePerson: resolvePersonMock,
  },
  normalizeEmail: (value: string | null | undefined) => value?.trim().toLowerCase() || null,
  normalizePhone: (value: string | null | undefined) => value?.replace(/\D/g, '') || null,
  normalizeProvider: (value: string | null | undefined) => value?.trim().toLowerCase() || 'other',
}));

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordAttributionTouch: recordAttributionTouchMock,
    recordEvent: recordEventMock,
  },
}));

jest.mock('../../../modules/adPulse/workspace/workspaceRequestContext', () => ({
  getWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
}));

import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import {
  conversationEventService,
  redactConversationRawPayload,
} from '../../../modules/adPulse/conversations/conversationEventService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

describe('conversationEventService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resolvePersonMock.mockResolvedValue({ person: { id: 'person-1' } });
    recordAttributionTouchMock.mockResolvedValue({ id: 'touch-1' });
    recordEventMock.mockResolvedValue({ id: 'adpulse-event-1' });
    mockedPrisma.conversation.findFirst.mockResolvedValue(null as any);
    mockedPrisma.conversation.findUnique.mockResolvedValue(null as any);
    mockedPrisma.conversation.create.mockResolvedValue({ id: 'conversation-1', attributionTouchId: 'touch-1' } as any);
    mockedPrisma.conversation.update.mockResolvedValue({ id: 'conversation-1', attributionTouchId: 'touch-1' } as any);
    mockedPrisma.adPulseAttributionTouch.updateMany.mockResolvedValue({ count: 0 } as any);
    mockedPrisma.adPulseEvent.updateMany.mockResolvedValue({ count: 0 } as any);
    mockedPrisma.person.findUnique.mockResolvedValue(null as any);
    mockedPrisma.personEvent.findFirst.mockResolvedValue(null as any);
    mockedPrisma.personEvent.findUnique.mockResolvedValue(null as any);
    mockedPrisma.personEvent.create.mockResolvedValue({ id: 'person-event-1' } as any);
    mockedPrisma.personEvent.update.mockResolvedValue({} as any);
    mockedPrisma.personEvent.updateMany.mockResolvedValue({ count: 0 } as any);
  });

  it('redacts message bodies and attachments from raw payloads', () => {
    expect(redactConversationRawPayload({
      message: {
        text: 'secret message',
        caption: 'secret caption',
        photo: [{ file_id: 'photo-1' }],
        nested: { body: 'nested secret', safe: 'kept' },
      },
      safe: 'kept',
    })).toEqual({
      message: {
        text: '[redacted]',
        caption: '[redacted]',
        photo: '[redacted]',
        nested: { body: '[redacted]', safe: 'kept' },
      },
      safe: 'kept',
    });
  });

  it('redacts scalar message fields without dropping metadata objects', () => {
    expect(redactConversationRawPayload({
      message: 'plain text secret',
      nested: {
        message: {
          id: 'message-1',
          text: 'nested secret',
        },
      },
    })).toEqual({
      message: '[redacted]',
      nested: {
        message: {
          id: 'message-1',
          text: '[redacted]',
        },
      },
    });
  });

  it('redacts non-text message payload objects that can contain content or private details', () => {
    expect(redactConversationRawPayload({
      message: {
        contact: { phone_number: '+15551234567', first_name: 'Pat' },
        location: { latitude: 51.5, longitude: -0.1 },
        poll: { question: 'Which plan?', options: ['A', 'B'] },
        reply_markup: { inline_keyboard: [[{ text: 'Buy', url: 'https://example.test' }]] },
        message_id: 10,
      },
    })).toEqual({
      message: {
        contact: '[redacted]',
        location: '[redacted]',
        poll: '[redacted]',
        reply_markup: '[redacted]',
        message_id: 10,
      },
    });
  });

  it('redacts rich message containers used by messaging providers', () => {
    expect(redactConversationRawPayload({
      content: 'discord message body',
      blocks: [{ type: 'section', text: { text: 'slack block body' } }],
      interactive: { button_reply: { title: 'private selection' } },
      message: {
        plain_text: 'plain body',
        mrkdwn: '*markdown body*',
        safe_id: 'message-1',
      },
      template: { body: 'outbound template body' },
    })).toEqual({
      content: '[redacted]',
      blocks: '[redacted]',
      interactive: '[redacted]',
      message: {
        plain_text: '[redacted]',
        mrkdwn: '[redacted]',
        safe_id: 'message-1',
      },
      template: '[redacted]',
    });
  });

  it('requires an explicit workspace id for conversation writes', async () => {
    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:missing-workspace',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    })).rejects.toThrow('Active workspace selection is required');

    expect(resolvePersonMock).not.toHaveBeenCalled();
    expect(mockedPrisma.conversation.create).not.toHaveBeenCalled();
  });

  it('returns duplicate without creating a conversation when the external event already exists', async () => {
    mockedPrisma.personEvent.findFirst.mockResolvedValueOnce({ id: 'existing-event-1', personId: 'person-1', adPulseEventId: 'adpulse-event-1' } as any);

    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:1:bot_start',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    })).resolves.toEqual({
      duplicate: true,
      personId: 'person-1',
      eventId: 'existing-event-1',
      adPulseEventId: 'adpulse-event-1',
      attributionTouchId: null,
    });

    expect(resolvePersonMock).not.toHaveBeenCalled();
    expect(mockedPrisma.conversation.create).not.toHaveBeenCalled();
  });

  it('repairs a duplicate person event that was created before its AdPulse event', async () => {
    mockedPrisma.personEvent.findFirst.mockResolvedValueOnce({
      id: 'existing-event-1',
      personId: 'person-1',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      adPulseEventId: null,
    } as any);
    mockedPrisma.conversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-1',
      attributionTouchId: 'touch-1',
      sourceToken: 'tracked-link-1',
      sourceType: 'tracked_link',
      trackedLinkId: 'tracked-link-1',
    } as any);

    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:1:bot_start',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      trackedLinkId: 'tracked-link-1',
    })).resolves.toEqual(expect.objectContaining({
      duplicate: true,
      adPulseEventId: 'adpulse-event-1',
    }));

    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'conversation_started',
      domain: 'conversation',
      attributionTouchId: 'touch-1',
      metadata: expect.objectContaining({ repairedFromPersonEvent: true }),
    }));
    expect(mockedPrisma.personEvent.update).toHaveBeenCalledWith({
      where: { id: 'existing-event-1' },
      data: { adPulseEventId: 'adpulse-event-1' },
    });
    expect(resolvePersonMock).not.toHaveBeenCalled();
    expect(mockedPrisma.conversation.create).not.toHaveBeenCalled();
  });

  it('creates a redacted conversation event with tracked-link attribution context', async () => {
    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerAccountId: 'integration-1',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:2:bot_start',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'tracked_link',
      sourceToken: 'tracked-link-1',
      trackedLinkId: 'tracked-link-1',
      campaign: 'spring',
      adPlatform: 'meta',
      adAccountId: 'act_1',
      campaignId: 'cmp-1',
      adSetId: 'set-1',
      adId: 'ad-1',
      rawPayload: {
        message: {
          text: '/start tracked-link-1',
          document: { file_id: 'doc-1' },
        },
      },
    });

    expect(recordAttributionTouchMock).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      personId: 'person-1',
      telegramUserId: '55',
      sourceType: 'telegram_tracked_link',
      sourcePlatform: 'meta',
      externalSourceId: 'tracked-link-1',
      campaign: 'spring',
      externalCampaignId: 'cmp-1',
      adSetId: 'set-1',
      adId: 'ad-1',
      rawParams: expect.objectContaining({
        sourceToken: 'tracked-link-1',
        trackedLinkId: 'tracked-link-1',
        clickId: 'tracked-link-1',
        click_id: 'tracked-link-1',
        adpulse_click_id: 'tracked-link-1',
        adPlatform: 'meta',
        adAccountId: 'act_1',
        campaignId: 'cmp-1',
        adSetId: 'set-1',
        adId: 'ad-1',
      }),
      metadata: expect.objectContaining({
        adPlatform: 'meta',
        adAccountId: 'act_1',
        campaignId: 'cmp-1',
        adSetId: 'set-1',
        adId: 'ad-1',
      }),
      dedupeKey: 'conversation-touch:user-1:telegram:integration-1:999:tracked-link-1',
    }));
    expect(mockedPrisma.conversation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        personId: 'person-1',
        sourceType: 'tracked_link',
        attributionConfidence: 'weak_inferred',
        metadata: expect.objectContaining({
          campaign: 'spring',
          utmCampaign: 'spring',
          adPlatform: 'meta',
          campaignId: 'cmp-1',
        }),
        rawPayload: {
          message: {
            text: '[redacted]',
            document: '[redacted]',
          },
        },
      }),
    });
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'conversation_started',
      domain: 'conversation',
      rawPayload: {
        message: {
          text: '[redacted]',
          document: '[redacted]',
        },
      },
      metadata: expect.objectContaining({
        campaign: 'spring',
      }),
    }));
  });

  it('redacts message-like metadata before storing normalized conversation records', async () => {
    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:2:private_message',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      metadata: {
        text: 'private message',
        message: 'private scalar message',
        messageId: 'message-1',
        nested: { body: 'nested private body', safe: 'kept' },
      },
      rawPayload: {},
    });

    expect(mockedPrisma.conversation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metadata: expect.objectContaining({
          text: '[redacted]',
          message: '[redacted]',
          messageId: 'message-1',
          nested: { body: '[redacted]', safe: 'kept' },
        }),
      }),
    });
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        properties: expect.objectContaining({
          text: '[redacted]',
          message: '[redacted]',
          nested: { body: '[redacted]', safe: 'kept' },
        }),
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({
        text: '[redacted]',
        message: '[redacted]',
        nested: { body: '[redacted]', safe: 'kept' },
      }),
    }));
  });

  it('creates attribution touches when only ad-level hints are available', async () => {
    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram',
      providerAccountId: 'page-1',
      providerUserId: 'ig-user-1',
      externalConversationId: 'thread-1',
      externalEventId: 'mid-1',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      adPlatform: 'meta',
      campaignId: 'cmp-1',
      adSetId: 'set-1',
      adId: 'ad-1',
    });

    expect(recordAttributionTouchMock).toHaveBeenCalledWith(expect.objectContaining({
      sourceType: 'conversation_utm',
      sourcePlatform: 'meta',
      externalCampaignId: 'cmp-1',
      adSetId: 'set-1',
      adId: 'ad-1',
      rawParams: expect.objectContaining({
        campaignId: 'cmp-1',
        adSetId: 'set-1',
        adId: 'ad-1',
      }),
    }));
    expect(mockedPrisma.conversation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sourceType: 'utm',
        attributionConfidence: 'strong_inferred',
      }),
    });
  });

  it('reuses an existing conversation person instead of creating a weak duplicate', async () => {
    mockedPrisma.conversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-existing',
      personId: 'person-existing',
      startedAt: new Date('2024-04-20T00:00:00.000Z'),
      latestActivityAt: new Date('2024-04-20T00:00:00.000Z'),
      direction: 'unknown',
      sourceToken: null,
      sourceType: 'unknown',
      trackedLinkId: null,
      attributionTouchId: null,
      attributionConfidence: 'unknown',
    } as any);
    mockedPrisma.conversation.update.mockResolvedValueOnce({
      id: 'conversation-existing',
      personId: 'person-existing',
      attributionTouchId: null,
    } as any);

    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram',
      providerAccountId: 'page-1',
      username: 'handle_only',
      externalConversationId: 'thread-1',
      externalEventId: 'mid-1',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    });

    expect(resolvePersonMock).not.toHaveBeenCalled();
    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'conversation-existing' },
      data: expect.objectContaining({ personId: 'person-existing' }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      personId: 'person-existing',
    }));
  });

  it('compacts long conversation external event ids before idempotent storage', async () => {
    const longExternalEventId = `mid-${'x'.repeat(700)}`;

    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram',
      providerAccountId: 'page-1',
      providerUserId: 'ig-user-1',
      externalConversationId: 'thread-1',
      externalEventId: longExternalEventId,
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    });

    expect(mockedPrisma.personEvent.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        externalEventId: {
          in: [expect.stringMatching(/^instagram:page-1:hash:[a-f0-9]{64}$/), longExternalEventId],
        },
      }),
    }));
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalEventId: expect.stringMatching(/^instagram:page-1:hash:[a-f0-9]{64}$/),
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      dedupeKey: expect.stringMatching(/^conversation:instagram:page-1:hash:[a-f0-9]{64}$/),
    }));
    expect(recordEventMock.mock.calls[0][0].dedupeKey.length).toBeLessThanOrEqual(220);
  });

  it('scopes fallback external event ids by provider account', async () => {
    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram',
      providerAccountId: 'page-1',
      providerUserId: 'ig-user-1',
      externalConversationId: 'thread-1',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    });

    expect(mockedPrisma.personEvent.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        externalEventId: 'instagram:page-1:thread-1:conversation_started:2024-04-22T00:00:00.000Z',
      }),
    }));
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalEventId: 'instagram:page-1:thread-1:conversation_started:2024-04-22T00:00:00.000Z',
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      dedupeKey: 'conversation:instagram:page-1:thread-1:conversation_started:2024-04-22T00:00:00.000Z',
    }));
  });

  it('scopes supplied external event ids by provider account while preserving legacy duplicate lookup', async () => {
    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram',
      providerAccountId: 'page-1',
      providerUserId: 'ig-user-1',
      externalConversationId: 'thread-1',
      externalEventId: 'mid-1',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    });

    expect(mockedPrisma.personEvent.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        externalEventId: { in: ['instagram:page-1:mid-1', 'mid-1'] },
      }),
    }));
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        externalEventId: 'instagram:page-1:mid-1',
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      dedupeKey: 'conversation:instagram:page-1:mid-1',
    }));
  });

  it('does not turn account-scoped provider user ids into unscoped external identities', async () => {
    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram',
      providerAccountId: 'page-1',
      providerUserId: 'psid-1',
      externalConversationId: 'thread-1',
      externalEventId: 'mid-1',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    });

    expect(resolvePersonMock).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'instagram',
      providerAccountId: 'page-1',
      providerUserId: 'psid-1',
      externalId: null,
    }));
  });

  it('preserves the first known conversation source metadata on later events', async () => {
    mockedPrisma.conversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-1',
      personId: 'person-1',
      startedAt: new Date('2024-04-20T00:00:00.000Z'),
      latestActivityAt: new Date('2024-04-20T00:00:00.000Z'),
      direction: 'inbound',
      sourceToken: null,
      sourceType: 'utm',
      trackedLinkId: null,
      attributionTouchId: 'touch-first',
      attributionConfidence: 'strong_inferred',
      metadata: {
        campaign: 'spring-launch',
        utmCampaign: 'spring-launch',
        source: 'instagram',
        sourceType: 'utm',
      },
    } as any);
    mockedPrisma.conversation.update.mockResolvedValueOnce({
      id: 'conversation-1',
      personId: 'person-1',
      attributionTouchId: 'touch-first',
    } as any);

    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram',
      providerAccountId: 'page-1',
      providerUserId: 'ig-user-1',
      externalConversationId: 'thread-1',
      externalEventId: 'mid-2',
      eventType: 'message_replied',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      source: 'facebook',
      campaign: 'summer-followup',
    });

    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'conversation-1' },
      data: expect.objectContaining({
        metadata: expect.objectContaining({
          campaign: 'spring-launch',
          utmCampaign: 'spring-launch',
          source: 'instagram',
          sourceType: 'utm',
        }),
      }),
    }));
  });

  it('moves a weak conversation person to a later strongly identified person', async () => {
    resolvePersonMock.mockResolvedValueOnce({ person: { id: 'person-strong' } });
    mockedPrisma.conversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-weak',
      personId: 'person-weak',
      startedAt: new Date('2024-04-20T00:00:00.000Z'),
      latestActivityAt: new Date('2024-04-20T00:00:00.000Z'),
      direction: 'unknown',
      sourceToken: null,
      sourceType: 'unknown',
      trackedLinkId: null,
      attributionTouchId: 'touch-weak',
      attributionConfidence: 'unknown',
    } as any);
    mockedPrisma.person.findUnique.mockResolvedValueOnce({
      normalizedEmail: null,
      normalizedPhone: null,
      identities: [
        { providerUserId: null, externalId: null, normalizedEmail: null, normalizedPhone: null },
      ],
    } as any);
    mockedPrisma.conversation.update.mockResolvedValueOnce({
      id: 'conversation-weak',
      personId: 'person-strong',
      attributionTouchId: 'touch-weak',
    } as any);

    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:8:private_message',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    });

    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'conversation-weak' },
      data: expect.objectContaining({
        personId: 'person-strong',
      }),
    }));
    expect(mockedPrisma.personEvent.updateMany).toHaveBeenCalledWith({
      where: {
        projectId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'telegram',
        personId: 'person-weak',
        properties: { path: ['conversationId'], equals: 'conversation-weak' },
      },
      data: { personId: 'person-strong' },
    });
    expect(mockedPrisma.adPulseEvent.updateMany).toHaveBeenCalledWith({
      where: {
        domain: 'conversation',
        workspaceId: 'workspace-1',
        personId: 'person-weak',
        metadata: { path: ['conversationId'], equals: 'conversation-weak' },
        OR: [{ userId: 'user-1' }, { tenantId: 'user-1' }],
      },
      data: { personId: 'person-strong' },
    });
    expect(mockedPrisma.adPulseAttributionTouch.updateMany).toHaveBeenCalledWith({
      where: { id: 'touch-weak', workspaceId: 'workspace-1', personId: 'person-weak' },
      data: { personId: 'person-strong' },
    });
  });

  it('does not move conversations away from an already strongly identified person', async () => {
    resolvePersonMock.mockResolvedValueOnce({ person: { id: 'person-other' } });
    mockedPrisma.conversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-strong',
      personId: 'person-strong-existing',
      startedAt: new Date('2024-04-20T00:00:00.000Z'),
      latestActivityAt: new Date('2024-04-20T00:00:00.000Z'),
      direction: 'unknown',
      sourceToken: null,
      sourceType: 'unknown',
      trackedLinkId: null,
      attributionTouchId: null,
      attributionConfidence: 'unknown',
    } as any);
    mockedPrisma.person.findUnique.mockResolvedValueOnce({
      normalizedEmail: null,
      normalizedPhone: null,
      identities: [
        { providerUserId: 'existing-user-id', externalId: null, normalizedEmail: null, normalizedPhone: null },
      ],
    } as any);

    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:9:private_message',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      trackedLinkId: 'tracked-link-1',
    });

    expect(recordAttributionTouchMock).toHaveBeenCalledWith(expect.objectContaining({
      personId: 'person-strong-existing',
    }));
    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'conversation-strong' },
      data: expect.objectContaining({
        personId: 'person-strong-existing',
      }),
    }));
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        personId: 'person-strong-existing',
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      personId: 'person-strong-existing',
    }));
    expect(mockedPrisma.personEvent.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.adPulseEvent.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.adPulseAttributionTouch.updateMany).not.toHaveBeenCalled();
  });

  it('keeps a first outbound message as outbound when no prior outbound exists', async () => {
    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:5:outbound_message',
      eventType: 'first_outbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      direction: 'outbound',
    })).resolves.toEqual(expect.objectContaining({
      eventType: 'first_outbound_message',
      eventId: 'person-event-1',
    }));

    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'first_outbound_message',
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'first_outbound_message',
    }));
  });

  it('replaces CTA-only conversation start time when the first real message arrives', async () => {
    mockedPrisma.conversation.findFirst.mockResolvedValueOnce({
      id: 'conversation-click-only',
      personId: 'person-1',
      startedAt: new Date('2024-04-20T00:00:00.000Z'),
      latestActivityAt: new Date('2024-04-20T00:00:00.000Z'),
      direction: 'unknown',
      sourceToken: 'tracked-link-1',
      sourceType: 'tracked_link',
      trackedLinkId: 'tracked-link-1',
      attributionTouchId: null,
      attributionConfidence: 'unknown',
    } as any);
    mockedPrisma.conversation.update.mockResolvedValueOnce({ id: 'conversation-click-only', attributionTouchId: null } as any);

    await conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:6:private_message',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-21T00:00:00.000Z'),
      trackedLinkId: 'tracked-link-1',
    });

    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'conversation-click-only' },
      data: expect.objectContaining({
        startedAt: new Date('2024-04-21T00:00:00.000Z'),
        sourceToken: 'tracked-link-1',
      }),
    }));
  });

  it('recovers when another webhook creates the conversation first', async () => {
    const uniqueConflict = new Prisma.PrismaClientKnownRequestError('unique conflict', {
      code: 'P2002',
      clientVersion: 'test',
    });
    mockedPrisma.conversation.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({
        id: 'conversation-concurrent',
        personId: null,
        startedAt: new Date('2024-04-23T00:00:00.000Z'),
        latestActivityAt: new Date('2024-04-23T00:00:00.000Z'),
        direction: 'unknown',
        sourceToken: null,
        sourceType: 'unknown',
        trackedLinkId: null,
        attributionTouchId: null,
        attributionConfidence: 'unknown',
      } as any);
    mockedPrisma.conversation.create.mockRejectedValueOnce(uniqueConflict);
    mockedPrisma.conversation.update.mockResolvedValueOnce({ id: 'conversation-concurrent', attributionTouchId: null } as any);

    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:3:bot_start',
      eventType: 'conversation_started',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      trackedLinkId: 'tracked-link-1',
    })).resolves.toEqual(expect.objectContaining({
      duplicate: false,
      conversationId: 'conversation-concurrent',
      eventId: 'person-event-1',
    }));

    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'conversation-concurrent' },
      data: expect.objectContaining({
        personId: 'person-1',
        trackedLinkId: 'tracked-link-1',
      }),
    }));
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        clickId: 'tracked-link-1',
      }),
    }));
  });

  it('serializes first inbound creation and records later inbound messages as replies', async () => {
    mockedPrisma.personEvent.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'first-inbound-existing' } as any);
    mockedPrisma.personEvent.create.mockResolvedValueOnce({ id: 'person-event-reply' } as any);

    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:4:private_message',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
    })).resolves.toEqual(expect.objectContaining({
      eventType: 'message_replied',
      eventId: 'person-event-reply',
    }));

    expect(mockedPrisma.$transaction).toHaveBeenCalled();
    expect(mockedPrisma.$queryRaw).toHaveBeenCalled();
    const lockSql = (mockedPrisma.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join('?').replace(/\s+/g, ' ');
    expect(lockSql).toContain('SELECT 1::int AS "locked" FROM lock');
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'message_replied',
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'message_replied',
    }));
  });

  it('records later first outbound messages as replies for the same conversation', async () => {
    mockedPrisma.personEvent.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'first-outbound-existing' } as any);
    mockedPrisma.personEvent.create.mockResolvedValueOnce({ id: 'person-event-reply' } as any);

    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:5:outbound_message',
      eventType: 'first_outbound_message',
      occurredAt: new Date('2024-04-22T00:00:00.000Z'),
      direction: 'outbound',
    })).resolves.toEqual(expect.objectContaining({
      eventType: 'message_replied',
      eventId: 'person-event-reply',
    }));

    expect(mockedPrisma.$queryRaw).toHaveBeenCalled();
    expect(mockedPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'message_replied',
      }),
    }));
    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'message_replied',
    }));
  });

  it('keeps an older out-of-order first inbound event as first and demotes the later one', async () => {
    mockedPrisma.personEvent.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({
        id: 'later-first-inbound',
        occurredAt: new Date('2024-04-22T10:05:00.000Z'),
        adPulseEventId: 'later-adpulse-event',
      } as any)
      .mockResolvedValueOnce({ occurredAt: new Date('2024-04-22T10:00:00.000Z') } as any);

    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:6:private_message',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T10:00:00.000Z'),
    })).resolves.toEqual(expect.objectContaining({
      eventType: 'first_inbound_message',
      eventId: 'person-event-1',
    }));

    expect(mockedPrisma.personEvent.update).toHaveBeenCalledWith({
      where: { id: 'later-first-inbound' },
      data: { eventType: 'message_replied' },
    });
    expect(mockedPrisma.adPulseEvent.update).toHaveBeenCalledWith({
      where: { id: 'later-adpulse-event' },
      data: { type: 'message_replied' },
    });
    expect(mockedPrisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'conversation-1' },
      data: { startedAt: new Date('2024-04-22T10:00:00.000Z') },
    });
  });

  it('records the current person event type when a concurrent ingest demoted it before event storage', async () => {
    mockedPrisma.personEvent.findUnique
      .mockResolvedValueOnce({ eventType: 'message_replied' } as any)
      .mockResolvedValueOnce({ eventType: 'message_replied' } as any);

    await expect(conversationEventService.ingestConversationEvent({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: '55',
      externalConversationId: '999',
      externalEventId: 'telegram-conversation:workspace:7:private_message',
      eventType: 'first_inbound_message',
      occurredAt: new Date('2024-04-22T10:05:00.000Z'),
    })).resolves.toEqual(expect.objectContaining({
      eventType: 'message_replied',
    }));

    expect(recordEventMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'message_replied',
    }));
  });
});
