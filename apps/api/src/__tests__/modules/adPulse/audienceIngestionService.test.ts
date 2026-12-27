const mockPrisma: Record<string, any> = {
  $transaction: jest.fn((write: (tx: unknown) => unknown) => write(mockPrisma)),
  audienceSource: {
    upsert: jest.fn(),
  },
  audienceMembership: {
    upsert: jest.fn(),
    update: jest.fn(),
  },
  personEvent: {
    findFirst: jest.fn(),
    create: jest.fn(),
    findFirstOrThrow: jest.fn(),
    update: jest.fn(),
  },
  adPulsePurchase: {
    update: jest.fn(),
  },
};
const resolvePerson = jest.fn();
const recalculatePersonRevenue = jest.fn();
const recordPurchase = jest.fn();
const recordCommunityEvent = jest.fn();
const linkPurchaseToPerson = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/events/identityResolutionService', () => ({
  identityResolutionService: {
    resolvePerson,
    recalculatePersonRevenue,
  },
  normalizeEmail: (value: string | null | undefined) => value?.trim().toLowerCase() || null,
  normalizePhone: (value: string | null | undefined) => value?.replace(/\s+/g, '') || null,
  normalizeProvider: (value: string | null | undefined) => value?.trim().toLowerCase() || 'other',
}));

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordPurchase,
    recordCommunityEvent,
    linkPurchaseToPerson,
  },
}));

import { audienceIngestionService } from '../../../modules/adPulse/audience/audienceIngestionService';

describe('AudienceIngestionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.personEvent.findFirst.mockResolvedValue(null);
    mockPrisma.personEvent.create.mockResolvedValue({ id: 'event-1' });
    mockPrisma.personEvent.update.mockResolvedValue({ id: 'event-1' });
    mockPrisma.audienceSource.upsert.mockResolvedValue({ id: 'source-1', provider: 'unknown', externalSourceId: 'unknown_source', name: 'Unknown source' });
    mockPrisma.audienceMembership.upsert.mockResolvedValue({ id: 'membership-1' });
    mockPrisma.audienceMembership.update.mockResolvedValue({ id: 'membership-1' });
    mockPrisma.adPulsePurchase.update.mockResolvedValue({ id: 'purchase-1' });
    resolvePerson.mockResolvedValue({ person: { id: 'person-1' } });
    recalculatePersonRevenue.mockResolvedValue({ id: 'person-1' });
    recordPurchase.mockResolvedValue({ id: 'purchase-1' });
    recordCommunityEvent.mockResolvedValue({ id: 'adpulse-event-1' });
    linkPurchaseToPerson.mockResolvedValue(undefined);
  });

  it('returns the existing event for idempotent external event ids', async () => {
    mockPrisma.personEvent.findFirst.mockResolvedValue({ id: 'event-existing', personId: 'person-existing' });

    const result = await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'signup',
      externalEventId: 'signup-1',
      email: 'john@example.com',
      rawPayload: { event: 'signup', externalEventId: 'signup-1' },
    });

    expect(result).toEqual({ duplicate: true, personId: 'person-existing', eventId: 'event-existing' });
    expect(resolvePerson).not.toHaveBeenCalled();
    expect(mockPrisma.personEvent.create).not.toHaveBeenCalled();
  });

  it('converts a purchase payload into a person event and linked purchase', async () => {
    const result = await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'purchase',
      externalId: 'customer-1',
      externalEventId: 'order-1',
      email: 'buyer@example.com',
      amount: 99,
      currency: 'eur',
      utmSource: 'meta',
      utmMedium: 'paid_social',
      utmCampaign: 'spring',
      clickId: 'click-1',
      sessionId: 'session-1',
      occurredAt: '2026-04-25T10:00:00.000Z',
      rawPayload: { event: 'purchase', externalEventId: 'order-1' },
    });

    expect(result).toEqual({ duplicate: false, personId: 'person-1', eventId: 'event-1' });
    expect(mockPrisma.personEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        personId: 'person-1',
        eventType: 'purchased',
        amount: 99,
        currency: 'EUR',
      }),
    }));
    expect(recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'project-1',
      personId: 'person-1',
      email: 'buyer@example.com',
      provider: 'UNKNOWN',
      externalId: 'order-1',
      amount: 99,
      currency: 'EUR',
      analyticsSessionId: 'session-1',
      externalIdentities: expect.arrayContaining([
        { type: 'custom_external_id', value: 'customer-1' },
        { type: 'audience_person_id', value: 'person-1' },
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'checkout_context',
        sourcePlatform: 'unknown',
        externalSourceId: 'unknown_source',
        source: 'meta',
        medium: 'paid_social',
        campaign: 'spring',
        rawParams: expect.objectContaining({
          clickId: 'click-1',
          sessionId: 'session-1',
        }),
      }),
    }), mockPrisma);
    expect(recordPurchase.mock.invocationCallOrder[0]).toBeLessThan(mockPrisma.personEvent.create.mock.invocationCallOrder[0]);
    expect(mockPrisma.audienceSource.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId_provider_externalSourceId: {
          workspaceId: 'workspace-1',
          provider: 'unknown',
          externalSourceId: 'unknown_source',
        },
      },
      create: expect.objectContaining({
        provider: 'unknown',
        sourceType: 'unknown',
        externalSourceId: 'unknown_source',
        status: 'unknown',
        metadata: expect.objectContaining({
          dataQualityFlags: ['missing_provider', 'missing_source', 'missing_source_type'],
        }),
      }),
    }));
    expect(linkPurchaseToPerson).toHaveBeenCalledWith('workspace-1', 'purchase-1', 'person-1', mockPrisma);
    expect(mockPrisma.personEvent.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: { adPulsePurchaseId: 'purchase-1' },
    });
    expect(recalculatePersonRevenue).toHaveBeenCalledWith('project-1', 'workspace-1', 'person-1', mockPrisma);
  });

  it('creates purchase attribution touches for idempotent UTM-only purchases', async () => {
    await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'purchase',
      externalEventId: 'order-utm-only-1',
      amount: 35,
      currency: 'usd',
      utmSource: 'google',
      utmCampaign: 'brand',
      rawPayload: { event: 'purchase', externalEventId: 'order-utm-only-1' },
    });

    expect(recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      externalId: 'order-utm-only-1',
      personId: 'person-1',
      externalIdentities: expect.arrayContaining([
        { type: 'audience_person_id', value: 'person-1' },
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'checkout_context',
        source: 'google',
        campaign: 'brand',
      }),
    }), mockPrisma);
    expect(recordPurchase.mock.invocationCallOrder[0]).toBeLessThan(mockPrisma.personEvent.create.mock.invocationCallOrder[0]);
  });

  it('creates purchase attribution touches after person events when purchases lack external ids', async () => {
    await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'purchase',
      amount: 49,
      currency: 'usd',
      utmCampaign: 'launch',
      rawPayload: { event: 'purchase' },
    });

    expect(recordPurchase).toHaveBeenCalledTimes(1);
    expect(recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      externalId: 'event-1',
      personId: 'person-1',
      externalIdentities: expect.arrayContaining([
        { type: 'audience_person_id', value: 'person-1' },
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'checkout_context',
        campaign: 'launch',
        metadata: { personEventId: 'event-1' },
      }),
    }), mockPrisma);
    expect(mockPrisma.personEvent.create.mock.invocationCallOrder[0]).toBeLessThan(recordPurchase.mock.invocationCallOrder[0]);
  });

  it('does not create blank purchase attribution touches for missing or whitespace hints', async () => {
    await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'purchase',
      externalEventId: 'order-blank-1',
      amount: 20,
      currency: 'usd',
      utmSource: '   ',
      clickId: '   ',
      sessionId: '   ',
      rawPayload: { event: 'purchase', externalEventId: 'order-blank-1' },
    });

    expect(recordPurchase).toHaveBeenCalledTimes(1);
    expect(recordPurchase.mock.calls[0][0].attributionTouch).toBeUndefined();
  });

  it('updates memberships for join events without requiring email or phone', async () => {
    await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'join',
      provider: 'telegram',
      providerUserId: 'tg-1',
      sourceId: 'chat-1',
      sourceName: 'Launch channel',
      rawPayload: { event: 'join' },
    });

    expect(resolvePerson).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'telegram',
      providerUserId: 'tg-1',
    }), mockPrisma);
    expect(mockPrisma.audienceMembership.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        personId: 'person-1',
        provider: 'telegram',
        status: 'active',
      }),
    }));
  });

  it('does not overwrite acquisition metadata from leave events', async () => {
    await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'leave',
      provider: 'telegram',
      providerUserId: 'tg-1',
      sourceId: 'chat-1',
      utmSource: 'unsubscribe-flow',
      utmCampaign: 'leave-campaign',
      leftAt: '2026-04-20T10:00:00.000Z',
      rawPayload: { event: 'leave' },
    });

    expect(mockPrisma.audienceMembership.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.not.objectContaining({
        acquisitionSource: 'unsubscribe-flow',
        campaignId: 'leave-campaign',
      }),
      update: expect.not.objectContaining({
        acquisitionSource: 'unsubscribe-flow',
        campaignId: 'leave-campaign',
      }),
    }));
  });

  it('bridges community person events and memberships to AdPulse events', async () => {
    mockPrisma.audienceSource.upsert.mockResolvedValueOnce({ id: 'source-1', provider: 'telegram', externalSourceId: 'chat-1', name: 'Launch channel' });

    await audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'join',
      provider: 'telegram',
      providerUserId: 'tg-1',
      sourceId: 'chat-1',
      sourceName: 'Launch channel',
      externalEventId: 'join-1',
      utmSource: 'instagram',
      utmMedium: 'story',
      utmCampaign: 'spring',
      clickId: 'click-1',
      rawPayload: { event: 'join', externalEventId: 'join-1' },
    });

    expect(recordCommunityEvent).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'project-1',
      personId: 'person-1',
      telegramUserId: 'tg-1',
      eventType: 'joined_community',
      sourceApp: 'audience_crm',
      sourcePlatform: 'telegram',
      externalSourceId: 'chat-1',
      dedupeKey: 'audience:telegram:join-1',
      attributionTouch: expect.objectContaining({
        source: 'instagram',
        medium: 'story',
        campaign: 'spring',
      }),
    }), mockPrisma);
    expect(mockPrisma.audienceMembership.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        acquisitionSource: 'instagram',
        campaignId: 'spring',
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'spring',
        clickId: 'click-1',
      }),
      update: expect.objectContaining({
        acquisitionSource: 'instagram',
        campaignId: 'spring',
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'spring',
        clickId: 'click-1',
      }),
    }));
    expect(mockPrisma.personEvent.update).toHaveBeenCalledWith({
      where: { id: 'event-1' },
      data: { adPulseEventId: 'adpulse-event-1' },
    });
    expect(mockPrisma.audienceMembership.update).toHaveBeenCalledWith({
      where: { id: 'membership-1' },
      data: { adPulseEventId: 'adpulse-event-1' },
    });
  });

  it('does not create an event first for idempotent purchases when purchase storage fails', async () => {
    recordPurchase.mockRejectedValueOnce(new Error('purchase store unavailable'));

    await expect(audienceIngestionService.ingestPublicEvent({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      event: 'purchase',
      externalEventId: 'order-fail-1',
      email: 'buyer@example.com',
      amount: 99,
      currency: 'eur',
      rawPayload: { event: 'purchase', externalEventId: 'order-fail-1' },
    })).rejects.toThrow('purchase store unavailable');

    expect(mockPrisma.personEvent.create).not.toHaveBeenCalled();
  });
});
