import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
const mockTx = {
  $executeRaw: jest.fn(),
  $queryRaw: jest.fn(),
  user: {
    findUnique: jest.fn(),
  },
  adPulseIdentityProfile: {
    create: jest.fn(),
    deleteMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  adPulseExternalIdentity: {
    create: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  adPulseAttributionTouch: {
    create: jest.fn(),
    createMany: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  adPulseEvent: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
    updateMany: jest.fn(),
  },
  adPulsePurchase: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
    updateMany: jest.fn(),
  },
  adPulsePurchaseAttributionCredit: {
    createMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  adPulsePurchaseJourneyStep: {
    createMany: jest.fn(),
    deleteMany: jest.fn(),
    updateMany: jest.fn(),
  },
};

const mockPrisma = {
  ...mockTx,
  $transaction: jest.fn(async (callback: (tx: typeof mockTx) => Promise<unknown>) => callback(mockTx)),
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
  },
}));

import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';

describe('adPulseEventStoreService', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockPrisma.$transaction.mockImplementation(async (callback: (tx: typeof mockTx) => Promise<unknown>) => callback(mockTx));
    mockTx.user.findUnique.mockResolvedValue({ email: 'alex@example.com' });
    mockTx.$executeRaw.mockResolvedValue(0);
    mockTx.$queryRaw.mockResolvedValue([]);
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseIdentityProfile.create.mockResolvedValue({ id: 'profile-1', workspaceId: 'workspace-1', userId: 'user-1' });
    mockTx.adPulseExternalIdentity.findMany.mockResolvedValue([]);
    mockTx.adPulseExternalIdentity.create.mockResolvedValue({ id: 'identity-1' });
    let attributionTouchFindFirstCount = 0;
    mockTx.adPulseAttributionTouch.findFirst.mockImplementation(async () => {
      attributionTouchFindFirstCount += 1;
      return attributionTouchFindFirstCount % 2 === 1 ? null : { id: 'touch-1' };
    });
    mockTx.adPulseAttributionTouch.create.mockResolvedValue({ id: 'touch-1' });
    mockTx.adPulseAttributionTouch.createMany.mockResolvedValue({ count: 1 });
    mockTx.adPulseAttributionTouch.update.mockResolvedValue({ id: 'touch-1', personId: 'person-1' });
    mockTx.adPulseAttributionTouch.findMany.mockResolvedValue([]);
    mockTx.adPulseEvent.create.mockResolvedValue({ id: 'event-1' });
    mockTx.adPulseEvent.findMany.mockResolvedValue([]);
    mockTx.adPulseEvent.upsert.mockResolvedValue({ id: 'event-1' });
    mockTx.adPulsePurchase.findFirst.mockResolvedValue({ attributedTouchId: 'touch-1' });
    mockTx.adPulsePurchase.findUnique.mockResolvedValue({ attributedTouchId: 'touch-1' });
    mockTx.adPulsePurchase.upsert.mockResolvedValue({ id: 'purchase-1' });
    mockTx.adPulsePurchaseAttributionCredit.createMany.mockResolvedValue({ count: 0 });
    mockTx.adPulsePurchaseAttributionCredit.deleteMany.mockResolvedValue({ count: 0 });
    mockTx.adPulsePurchaseJourneyStep.createMany.mockResolvedValue({ count: 0 });
    mockTx.adPulsePurchaseJourneyStep.deleteMany.mockResolvedValue({ count: 0 });
    mockTx.adPulsePurchaseJourneyStep.updateMany.mockResolvedValue({ count: 0 });
  });

  it('records a user attribution touch with linked identity keys', async () => {
    await adPulseEventStoreService.recordUserAttributionTouch({
      workspaceId: 'workspace-1',
      userId: 'user-1',
      attribution: {
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        content: null,
        term: null,
        referrer: 'https://google.com',
        landingPath: '/register',
        landingUrl: '/register?gclid=gclid-123',
        gclid: 'gclid-123',
        fbclid: null,
        ttclid: null,
        msclkid: null,
        adId: 'ad-1',
        adSetId: 'set-1',
        externalCampaignId: 'cmp-1',
        rawParams: {
          analytics_anonymous_id: 'anon-1',
        },
        firstSeenAt: new Date('2026-04-11T08:00:00.000Z'),
      },
    });

    expect(mockTx.adPulseExternalIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        profileId: 'profile-1',
        workspaceId: 'workspace-1',
        type: 'email',
        value: 'alex@example.com',
      }),
    }));
    expect(mockTx.adPulseExternalIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        profileId: 'profile-1',
        workspaceId: 'workspace-1',
        type: 'analytics_anonymous_id',
        value: 'anon-1',
      }),
    }));
    expect(mockTx.adPulseIdentityProfile.findUnique).toHaveBeenCalledWith({
      where: {
        workspaceId_userId: {
          workspaceId: 'workspace-1',
          userId: 'user-1',
        },
      },
    });
    expect(mockTx.adPulseAttributionTouch.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({
        profileId: 'profile-1',
        userId: 'user-1',
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        gclid: 'gclid-123',
      })],
    }));
    expect(mockTx.adPulseEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        profileId: 'profile-1',
        userId: 'user-1',
        type: 'attribution_touch',
        domain: 'acquisition',
      }),
    }));
  });

  it('persists resolved person ids on purchase touches, purchases, and payment events', async () => {
    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      personId: 'person-1',
      email: 'buyer@example.com',
      provider: 'STRIPE',
      purchaseKind: 'one_time',
      externalId: 'order-1',
      amount: 50,
      currency: 'usd',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'audience_crm',
      sourcePlatform: 'telegram',
      attributionTouch: {
        sourceType: 'checkout_context',
        source: 'instagram',
        campaign: 'spring',
      },
    });

    expect(mockTx.adPulseAttributionTouch.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({
        personId: 'person-1',
      })],
    }));
    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        personId: 'person-1',
      }),
      update: expect.objectContaining({
        personId: 'person-1',
      }),
    }));
    expect(mockTx.adPulseEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        personId: 'person-1',
        type: 'purchase_completed',
      }),
    }));
  });

  it('links existing purchase events when payment ingestion resolves a person later', async () => {
    await adPulseEventStoreService.linkPurchaseToPerson('workspace-1', 'purchase-1', 'person-1');

    expect(mockTx.adPulsePurchase.findFirst).toHaveBeenCalledWith({
      where: { id: 'purchase-1', workspaceId: 'workspace-1' },
      select: { attributedTouchId: true },
    });
    expect(mockTx.adPulsePurchase.updateMany).toHaveBeenCalledWith({
      where: { id: 'purchase-1', workspaceId: 'workspace-1' },
      data: { personId: 'person-1' },
    });
    expect(mockTx.adPulseEvent.updateMany).toHaveBeenCalledWith({
      where: { purchaseId: 'purchase-1', workspaceId: 'workspace-1' },
      data: { personId: 'person-1' },
    });
    expect(mockTx.adPulseAttributionTouch.updateMany).toHaveBeenCalledWith({
      where: { id: 'touch-1', workspaceId: 'workspace-1', personId: null },
      data: { personId: 'person-1' },
    });
  });

  it('backfills acquisition event person ids when an existing touch is later tied to a person', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue({ id: 'profile-1', userId: 'user-1' });
    mockTx.adPulseAttributionTouch.findFirst.mockResolvedValue({ id: 'touch-existing', personId: null });
    mockTx.adPulseAttributionTouch.update.mockResolvedValue({ id: 'touch-existing', personId: 'person-1' });

    await adPulseEventStoreService.recordAttributionTouch({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      personId: 'person-1',
      userId: 'user-1',
      sourceApp: 'express',
      sourceType: 'user_attribution',
      sourcePlatform: 'web',
      occurredAt: new Date('2026-04-01T00:00:00.000Z'),
      dedupeKey: 'touch-1',
      source: 'google',
    });

    expect(mockTx.adPulseAttributionTouch.update).toHaveBeenCalledWith({
      where: { id: 'touch-existing' },
      data: { personId: 'person-1' },
    });
    expect(mockTx.adPulseEvent.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', attributionTouchId: 'touch-existing', personId: null },
      data: { personId: 'person-1' },
    });
  });

  it('deduplicates overlapping identity inputs before creating external identities', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseIdentityProfile.create.mockResolvedValue({ id: 'profile-tg-1', userId: null });

    await adPulseEventStoreService.recordAttributionTouch({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      telegramUserId: 'tg-user-1',
      externalIdentities: [{ type: 'telegram_user_id', value: 'tg-user-1' }],
      sourceApp: 'express',
      sourceType: 'telegram_tracked_link',
      sourcePlatform: 'telegram',
      externalSourceId: 'tracked-link-1',
      occurredAt: new Date('2026-04-01T00:00:00.000Z'),
      dedupeKey: 'conversation-touch-1',
    });

    const telegramIdentityCreates = mockTx.adPulseExternalIdentity.create.mock.calls
      .filter(([call]) => call.data.type === 'telegram_user_id');
    expect(telegramIdentityCreates).toHaveLength(1);
  });

  it('recovers attribution-touch writes when a concurrent request creates the same fingerprint first', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue({ id: 'profile-1', userId: 'user-1' });
    mockTx.adPulseAttributionTouch.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'touch-existing', personId: null });
    mockTx.adPulseAttributionTouch.createMany.mockResolvedValueOnce({ count: 0 });
    mockTx.adPulseAttributionTouch.update.mockResolvedValueOnce({ id: 'touch-existing', personId: 'person-1' });

    await expect(adPulseEventStoreService.recordAttributionTouch({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      personId: 'person-1',
      userId: 'user-1',
      sourceApp: 'express',
      sourceType: 'conversation_utm',
      sourcePlatform: 'telegram',
      occurredAt: new Date('2026-04-01T00:00:00.000Z'),
      dedupeKey: 'conversation-touch-1',
      campaign: 'spring',
    })).resolves.toEqual({ id: 'touch-existing', personId: 'person-1' });

    expect(mockTx.adPulseAttributionTouch.createMany).toHaveBeenCalledWith(expect.objectContaining({
      skipDuplicates: true,
    }));
    expect(mockTx.adPulseAttributionTouch.findFirst).toHaveBeenLastCalledWith({
      where: {
        profileId: 'profile-1',
        workspaceId: 'workspace-1',
        fingerprint: 'touch:t_a33e35d302125bbd:conversation-touch-1',
      },
    });
    expect(mockTx.adPulseAttributionTouch.update).toHaveBeenCalledWith({
      where: { id: 'touch-existing' },
      data: { personId: 'person-1' },
    });
    expect(mockTx.adPulseEvent.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', attributionTouchId: 'touch-existing', personId: null },
      data: { personId: 'person-1' },
    });
  });

  it('attributes purchases to the latest community-linked touch when available', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue({ id: 'profile-1', userId: 'user-1' });
    mockTx.adPulseAttributionTouch.findMany.mockResolvedValue([
      {
        id: 'touch-community',
        occurredAt: new Date('2026-04-08T08:00:00.000Z'),
        source: 'telegram',
        medium: 'community',
        campaign: 'spring',
        gclid: null,
        fbclid: null,
        ttclid: null,
        msclkid: null,
        adId: null,
        adSetId: null,
        externalCampaignId: null,
      },
      {
        id: 'touch-direct',
        occurredAt: new Date('2026-04-07T08:00:00.000Z'),
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        gclid: 'gclid-123',
        fbclid: null,
        ttclid: null,
        msclkid: null,
        adId: null,
        adSetId: null,
        externalCampaignId: null,
      },
    ] as any);
    mockTx.adPulseEvent.findMany.mockResolvedValue([
      {
        id: 'event-community',
        profileId: 'profile-1',
        occurredAt: new Date('2026-04-10T09:00:00.000Z'),
        attributionTouchId: 'touch-community',
      },
    ] as any);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      userId: 'user-1',
      email: 'alex@example.com',
      provider: 'STRIPE',
      purchaseKind: 'subscription',
      externalId: 'cs_123',
      amount: 99,
      currency: 'usd',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'astro',
      sourcePlatform: 'web',
      metadata: { planKey: 'yearly' },
    });

    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'STRIPE',
        purchaseKind: 'subscription',
        externalId: 'cs_123',
        currency: 'USD',
        attributedTouchId: 'touch-community',
        attributionMethod: 'community_touch',
        attributionConfidence: 0.7,
      }),
      update: expect.objectContaining({
        attributedTouchId: 'touch-community',
        attributionMethod: 'community_touch',
      }),
    }));
    expect(mockTx.adPulsePurchaseAttributionCredit.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', purchaseId: 'purchase-1' },
    });
    expect(mockTx.adPulsePurchaseAttributionCredit.createMany).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: expect.arrayContaining([
        expect.objectContaining({ purchaseId: 'purchase-1', model: 'community_aware', touchId: 'touch-community', communityEventId: 'event-community', credit: 1, revenueCredit: new MoneyDecimal(99) }),
        expect.objectContaining({ purchaseId: 'purchase-1', model: 'first_touch', touchId: 'touch-direct', credit: 1, revenueCredit: new MoneyDecimal(99) }),
        expect.objectContaining({ purchaseId: 'purchase-1', model: 'last_touch', touchId: 'touch-community', credit: 1, revenueCredit: new MoneyDecimal(99) }),
        expect.objectContaining({ purchaseId: 'purchase-1', model: 'linear', touchId: 'touch-direct', credit: 0.5, revenueCredit: new MoneyDecimal(49.5) }),
        expect.objectContaining({ purchaseId: 'purchase-1', model: 'linear', touchId: 'touch-community', credit: 0.5, revenueCredit: new MoneyDecimal(49.5) }),
      ]),
    });
    expect(mockTx.adPulsePurchaseJourneyStep.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ purchaseId: 'purchase-1', stepType: 'attribution_touch', touchId: 'touch-community', sequence: 1, matchType: 'exact' }),
        expect.objectContaining({ purchaseId: 'purchase-1', stepType: 'community_event', eventId: 'event-community', sequence: 2, matchType: 'exact' }),
        expect.objectContaining({ purchaseId: 'purchase-1', stepType: 'purchase', eventId: 'event-1', sequence: 3, matchType: 'exact' }),
      ],
    });
  });

  it('uses tenant-scoped weak attribution when no exact profile touch exists', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseIdentityProfile.create.mockResolvedValueOnce({ id: 'purchase-profile', userId: null });
    mockTx.adPulseAttributionTouch.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'touch-weak',
          profileId: 'community-profile',
          occurredAt: new Date('2026-04-08T08:00:00.000Z'),
          source: 'instagram',
          medium: 'story',
          campaign: 'spring',
          gclid: null,
          fbclid: null,
          ttclid: null,
          msclkid: null,
          adId: null,
          adSetId: null,
          externalCampaignId: null,
        },
      ] as any);
    mockTx.adPulseEvent.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'event-community-weak',
          profileId: 'community-profile',
          occurredAt: new Date('2026-04-09T09:00:00.000Z'),
          attributionTouchId: 'touch-weak',
        },
      ] as any);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      email: 'buyer@example.com',
      provider: 'STRIPE',
      purchaseKind: 'one_time',
      externalId: 'order-weak-1',
      amount: 75,
      currency: 'usd',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'audience_crm',
      sourcePlatform: 'telegram',
      metadata: {
        utmSource: 'instagram',
        utmMedium: 'story',
        utmCampaign: 'spring',
      },
    });

    expect(mockTx.adPulseAttributionTouch.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        tenantId: 'project-1',
        profileId: { not: 'purchase-profile' },
        OR: expect.arrayContaining([
          expect.objectContaining({
            source: { equals: 'instagram', mode: 'insensitive' },
            campaign: { equals: 'spring', mode: 'insensitive' },
          }),
          expect.objectContaining({
            medium: { equals: 'story', mode: 'insensitive' },
            campaign: { equals: 'spring', mode: 'insensitive' },
          }),
        ]),
      }),
      take: 20,
    }));
    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        profileId: 'purchase-profile',
        tenantId: 'project-1',
        attributedTouchId: 'touch-weak',
        attributionMethod: 'weak_community_touch',
        attributionConfidence: 0.5,
      }),
    }));
    expect(mockTx.adPulsePurchaseAttributionCredit.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          model: 'community_aware',
          touchId: 'touch-weak',
          communityEventId: 'event-community-weak',
          confidence: 0.5,
        }),
      ]),
    }));
    expect(mockTx.adPulsePurchaseJourneyStep.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ purchaseId: 'purchase-1', stepType: 'attribution_touch', touchId: 'touch-weak', profileId: 'community-profile', matchType: 'weak' }),
        expect.objectContaining({ purchaseId: 'purchase-1', stepType: 'community_event', eventId: 'event-community-weak', profileId: 'community-profile', matchType: 'weak' }),
        expect.objectContaining({ purchaseId: 'purchase-1', stepType: 'purchase', profileId: 'purchase-profile', matchType: 'weak' }),
      ],
    });
  });

  it('uses raw click ids for tenant-scoped weak attribution', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseIdentityProfile.create.mockResolvedValueOnce({ id: 'purchase-profile', userId: null });
    mockTx.adPulseAttributionTouch.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'touch-click',
          profileId: 'community-profile',
          occurredAt: new Date('2026-04-08T08:00:00.000Z'),
          source: null,
          medium: null,
          campaign: null,
          gclid: null,
          fbclid: null,
          ttclid: null,
          msclkid: null,
          adId: null,
          adSetId: null,
          externalCampaignId: null,
          rawParams: { clickId: 'click-1' },
        },
      ] as any);
    mockTx.adPulseEvent.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'event-community-click',
          profileId: 'community-profile',
          occurredAt: new Date('2026-04-09T09:00:00.000Z'),
          attributionTouchId: 'touch-click',
        },
      ] as any);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      email: 'buyer@example.com',
      provider: 'STRIPE',
      purchaseKind: 'one_time',
      externalId: 'order-click-1',
      amount: 75,
      currency: 'usd',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'audience_crm',
      sourcePlatform: 'telegram',
      metadata: {
        clickId: 'click-1',
      },
    });

    expect(mockTx.adPulseAttributionTouch.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        tenantId: 'project-1',
        profileId: { not: 'purchase-profile' },
        OR: expect.arrayContaining([
          expect.objectContaining({ rawParams: { path: ['clickId'], equals: 'click-1' } }),
        ]),
      }),
    }));
    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        attributedTouchId: 'touch-click',
        attributionMethod: 'weak_community_touch',
        attributionConfidence: 0.8,
      }),
    }));
  });

  it('uses weak UTM matching before falling back to a checkout-context purchase touch', async () => {
    const occurredAt = new Date('2026-04-11T12:00:00.000Z');
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseIdentityProfile.create.mockResolvedValueOnce({ id: 'purchase-profile', userId: null });
    mockTx.adPulseExternalIdentity.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'identity-email',
          type: 'email',
          value: 't_scoped:buyer@example.com',
          profileId: 'purchase-profile',
          profile: { id: 'purchase-profile', userId: null, createdAt: new Date('2026-04-01T00:00:00.000Z') },
        },
      ] as any);
    mockTx.adPulseAttributionTouch.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'touch-payment',
        profileId: 'purchase-profile',
        occurredAt,
        source: 'instagram',
        medium: 'story',
        campaign: 'spring',
      });
    mockTx.adPulseAttributionTouch.findMany
      .mockResolvedValueOnce([
        {
          id: 'touch-payment',
          profileId: 'purchase-profile',
          occurredAt,
          source: 'instagram',
          medium: 'story',
          campaign: 'spring',
          gclid: null,
          fbclid: null,
          ttclid: null,
          msclkid: null,
          adId: null,
          adSetId: null,
          externalCampaignId: null,
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          id: 'touch-weak',
          profileId: 'community-profile',
          occurredAt: new Date('2026-04-09T08:00:00.000Z'),
          source: 'instagram',
          medium: 'story',
          campaign: 'spring',
          gclid: null,
          fbclid: null,
          ttclid: null,
          msclkid: null,
          adId: null,
          adSetId: null,
          externalCampaignId: null,
        },
      ] as any);
    mockTx.adPulseEvent.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      email: 'buyer@example.com',
      provider: 'STRIPE',
      purchaseKind: 'one_time',
      externalId: 'order-utm-1',
      amount: 75,
      currency: 'usd',
      occurredAt,
      sourceApp: 'audience_crm',
      sourcePlatform: 'web',
      attributionTouch: {
        sourceType: 'checkout_context',
        source: 'instagram',
        medium: 'story',
        campaign: 'spring',
      },
    });

    expect(mockTx.adPulseAttributionTouch.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        tenantId: 'project-1',
        profileId: { not: 'purchase-profile' },
        OR: expect.arrayContaining([
          expect.objectContaining({
            source: { equals: 'instagram', mode: 'insensitive' },
            campaign: { equals: 'spring', mode: 'insensitive' },
          }),
          expect.objectContaining({
            medium: { equals: 'story', mode: 'insensitive' },
            campaign: { equals: 'spring', mode: 'insensitive' },
          }),
        ]),
      }),
    }));
    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        attributedTouchId: 'touch-weak',
        attributionMethod: 'weak_direct_touch',
        attributionConfidence: 0.42,
      }),
    }));
  });

  it('still stores purchases when no user or external identity is available yet', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseExternalIdentity.findMany.mockResolvedValue([]);
    mockTx.adPulseIdentityProfile.create.mockResolvedValueOnce({ id: 'anonymous-profile-1', userId: null });
    mockTx.adPulseAttributionTouch.findMany.mockResolvedValue([]);
    mockTx.adPulseEvent.findMany.mockResolvedValue([]);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      provider: 'STRIPE',
      purchaseKind: 'one_time',
      externalId: 'cs_unidentified',
      amount: 49,
      currency: 'usd',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'astro',
      sourcePlatform: 'web',
    });

    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        profileId: 'anonymous-profile-1',
        userId: null,
        externalId: 'cs_unidentified',
      }),
      update: expect.objectContaining({
        profileId: 'anonymous-profile-1',
      }),
    }));
    expect(mockTx.adPulsePurchaseAttributionCredit.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', purchaseId: 'purchase-1' },
    });
    expect(mockTx.adPulsePurchaseAttributionCredit.createMany).not.toHaveBeenCalled();
  });

  it('records purchase attribution touches using purchase external identities', async () => {
    const occurredAt = new Date('2026-04-11T12:00:00.000Z');
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseIdentityProfile.create.mockResolvedValueOnce({ id: 'purchase-profile', userId: null });
    mockTx.adPulseExternalIdentity.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'identity-1',
          type: 'stripe_customer_id',
          value: 't_scoped:cus_1',
          profileId: 'purchase-profile',
          profile: { id: 'purchase-profile', userId: null, createdAt: new Date('2026-04-01T00:00:00.000Z') },
        },
      ] as any);
    mockTx.adPulseAttributionTouch.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'touch-payment', profileId: 'purchase-profile', occurredAt });
    mockTx.adPulseAttributionTouch.findMany.mockResolvedValueOnce([
      {
        id: 'touch-payment',
        profileId: 'purchase-profile',
        occurredAt,
        source: 'google',
        medium: 'cpc',
        campaign: 'launch',
        gclid: 'gclid-1',
      },
    ] as any);
    mockTx.adPulseEvent.findMany.mockResolvedValueOnce([]);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      tenantId: 'project-1',
      externalIdentities: [{ type: 'stripe_customer_id', value: 'cus_1' }],
      provider: 'STRIPE',
      purchaseKind: 'one_time',
      externalId: 'ch_attr',
      amount: 49,
      currency: 'usd',
      occurredAt,
      sourceApp: 'express',
      sourcePlatform: 'web',
      attributionTouch: {
        sourceType: 'checkout_context',
        source: 'google',
        medium: 'cpc',
        campaign: 'launch',
        landingUrl: '/checkout?utm_source=google',
        gclid: 'gclid-1',
      },
    });

    expect(mockTx.adPulseAttributionTouch.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({
        profileId: 'purchase-profile',
        sourceType: 'checkout_context',
        source: 'google',
        medium: 'cpc',
        campaign: 'launch',
        landingUrl: '/checkout',
        gclid: 'gclid-1',
      })],
    }));
    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        profileId: 'purchase-profile',
        attributedTouchId: 'touch-payment',
        attributionMethod: 'direct_touch',
        attributionConfidence: 0.9,
      }),
    }));
  });

  it('uses an idempotent upsert for purchase completion events with dedupe keys', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue({ id: 'profile-1', userId: 'user-1' });
    mockTx.adPulseAttributionTouch.findMany.mockResolvedValue([]);
    mockTx.adPulseEvent.findMany.mockResolvedValue([]);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      provider: 'WAYFORPAY',
      purchaseKind: 'one_time',
      externalId: 'merchant_test_1:order-1',
      amount: 149.99,
      currency: 'uah',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'express',
      sourcePlatform: 'web',
      email: 'buyer@example.com',
    });

    expect(mockTx.adPulseEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId_dedupeKey: { workspaceId: 'workspace-1', dedupeKey: 'purchase:WAYFORPAY:one_time:merchant_test_1:order-1' } },
      create: expect.objectContaining({
        profileId: 'profile-1',
        userId: 'user-1',
        type: 'purchase_completed',
        domain: 'payment',
        purchaseId: 'purchase-1',
      }),
      update: {},
    }));
    expect(mockTx.adPulseEvent.findUnique).not.toHaveBeenCalled();
  });

  it('uses a longer interactive transaction timeout for bulk event writes', async () => {
    await adPulseEventStoreService.recordEvents([
      {
        workspaceId: 'workspace-1',
        type: 'ad_spend',
        domain: 'acquisition',
        sourceApp: 'express',
        occurredAt: new Date('2026-04-11T12:00:00.000Z'),
        dedupeKey: 'event-1',
      },
      {
        workspaceId: 'workspace-1',
        type: 'ad_spend',
        domain: 'acquisition',
        sourceApp: 'express',
        occurredAt: new Date('2026-04-12T12:00:00.000Z'),
        dedupeKey: 'event-2',
      },
    ]);

    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 30000,
    });
    expect(mockTx.adPulseEvent.upsert).toHaveBeenCalledTimes(2);
  });

  it('links purchases using provider-specific external identities when app account keys are available', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseExternalIdentity.findMany.mockResolvedValue([]);
    mockTx.adPulseIdentityProfile.create.mockResolvedValueOnce({ id: 'iap-profile-1', userId: null });
    mockTx.adPulseAttributionTouch.findMany.mockResolvedValue([]);
    mockTx.adPulseEvent.findMany.mockResolvedValue([]);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      provider: 'APPLE_IAP',
      purchaseKind: 'subscription',
      externalId: 'txn_123',
      amount: 14.99,
      currency: 'usd',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'express',
      sourcePlatform: 'ios',
      productId: 'pro_monthly',
      externalIdentities: [
        { type: 'apple_app_account_token', value: 'app-account-1' },
        { type: 'apple_original_transaction_id', value: 'orig-txn-1' },
      ],
    });

    expect(mockTx.adPulseExternalIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        profileId: 'iap-profile-1',
        type: 'apple_app_account_token',
        value: 'app-account-1',
      }),
    }));
    expect(mockTx.adPulseExternalIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        profileId: 'iap-profile-1',
        type: 'apple_original_transaction_id',
        value: 'orig-txn-1',
      }),
    }));
    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        profileId: 'iap-profile-1',
        externalId: 'txn_123',
        provider: 'APPLE_IAP',
      }),
    }));
  });

  it('scopes external identities and purchase ids when a tenant id is provided', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseExternalIdentity.findMany.mockResolvedValue([]);
    mockTx.adPulseIdentityProfile.create.mockResolvedValueOnce({ id: 'tenant-profile-1', userId: null });
    mockTx.adPulseAttributionTouch.findMany.mockResolvedValue([]);
    mockTx.adPulseEvent.findMany.mockResolvedValue([]);

    await adPulseEventStoreService.recordPurchase({
      workspaceId: 'workspace-1',
      tenantId: 'merchant-user-1',
      email: 'shared@example.com',
      provider: 'STRIPE',
      purchaseKind: 'subscription',
      externalId: 'same-external-id',
      amount: 99,
      currency: 'usd',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      sourceApp: 'express',
      sourcePlatform: 'web',
    });

    const scopedEmail = expect.stringMatching(/^t_[a-f0-9]{16}:shared@example\.com$/);
    const scopedExternalId = expect.stringMatching(/^t_[a-f0-9]{16}:same-external-id$/);

    expect(mockTx.adPulseExternalIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        profileId: 'tenant-profile-1',
        type: 'email',
        value: scopedEmail,
      }),
    }));
    expect(mockTx.adPulsePurchase.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId_provider_purchaseKind_externalId: {
          workspaceId: 'workspace-1',
          provider: 'STRIPE',
          purchaseKind: 'subscription',
          externalId: scopedExternalId,
        },
      },
      create: expect.objectContaining({
        profileId: 'tenant-profile-1',
        externalId: scopedExternalId,
      }),
    }));
    expect(mockTx.adPulseEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId_dedupeKey: {
          workspaceId: 'workspace-1',
          dedupeKey: expect.stringMatching(/^purchase:STRIPE:subscription:t_[a-f0-9]{16}:same-external-id$/),
        },
      },
      create: expect.objectContaining({
        metadata: expect.objectContaining({
          rawExternalId: 'same-external-id',
          tenantId: 'merchant-user-1',
        }),
      }),
    }));
  });

  it('records community events against Telegram identities instead of workspace users', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseIdentityProfile.create.mockResolvedValue({ id: 'profile-tg-1', userId: null });

    await adPulseEventStoreService.recordCommunityEvent({
      workspaceId: 'workspace-1',
      telegramUserId: 'tg-user-1',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      eventType: 'community_join',
      sourceApp: 'express',
      sourcePlatform: 'telegram',
      externalSourceId: 'chat-1',
      dedupeKey: 'telegram-update-1',
      metadata: { workspaceUserId: 'workspace-user-1' },
      attributionTouch: {
        sourceType: 'telegram_tracked_link',
        sourcePlatform: 'meta',
        externalSourceId: 'tracked-link-1',
        source: 'instagram',
        medium: 'story',
        campaign: 'spring',
      },
    });

    expect(mockTx.adPulseExternalIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        profileId: 'profile-tg-1',
        type: 'telegram_user_id',
        value: 'tg-user-1',
      }),
    }));
    expect(mockTx.adPulseAttributionTouch.createMany).toHaveBeenCalledWith(expect.objectContaining({
        data: [expect.objectContaining({
          profileId: 'profile-tg-1',
          userId: null,
          sourcePlatform: 'meta',
          externalSourceId: 'tracked-link-1',
          source: 'instagram',
          medium: 'story',
          campaign: 'spring',
      })],
    }));
    expect(mockTx.adPulseEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId_dedupeKey: { workspaceId: 'workspace-1', dedupeKey: 'telegram-update-1' } },
      create: expect.objectContaining({
        profileId: 'profile-tg-1',
        userId: null,
        type: 'community_join',
        domain: 'community',
      }),
      update: {},
    }));
  });

  it('requires an explicit workspace id for event writes', async () => {
    await expect(adPulseEventStoreService.recordCommunityEvent({
      telegramUserId: 'tg-user-1',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      eventType: 'community_join',
      sourceApp: 'express',
      sourcePlatform: 'telegram',
      externalSourceId: 'chat-1',
      dedupeKey: 'telegram-update-1',
    })).rejects.toThrow('Active workspace selection is required');

    expect(mockTx.adPulseEvent.create).not.toHaveBeenCalled();
    expect(mockTx.adPulseEvent.upsert).not.toHaveBeenCalled();
  });

  it('upserts generalized events with deterministic dedupe keys', async () => {
    await adPulseEventStoreService.recordEvent({
      workspaceId: 'workspace-1',
      userId: 'user-1',
      type: 'ad_metrics_daily',
      domain: 'acquisition',
      sourceApp: 'express',
      sourcePlatform: 'meta',
      externalSourceId: 'campaign-1',
      occurredAt: new Date('2026-04-11T00:00:00.000Z'),
      dedupeKey: 'event-1',
      metadata: {
        metrics: {
          spend: 10,
        },
      },
      rawPayload: {
        campaign_id: 'campaign-1',
      },
    });

    expect(mockTx.adPulseEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId_dedupeKey: { workspaceId: 'workspace-1', dedupeKey: 'event-1' } },
      create: expect.objectContaining({
        profileId: 'profile-1',
        userId: 'user-1',
        type: 'ad_metrics_daily',
        domain: 'acquisition',
        sourcePlatform: 'meta',
        externalSourceId: 'campaign-1',
      }),
      update: expect.objectContaining({
        type: 'ad_metrics_daily',
        domain: 'acquisition',
      }),
    }));
    expect(mockTx.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { email: true },
    });
    expect(mockTx.adPulseIdentityProfile.create).toHaveBeenCalledWith({
      data: { workspaceId: 'workspace-1', userId: 'user-1' },
    });
  });

  it('prefers the existing user-bound profile when Telegram email capture matches a known customer', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseExternalIdentity.findMany.mockResolvedValue([
      {
        id: 'identity-tg',
        type: 'telegram_user_id',
        value: 'tg-user-1',
        profileId: 'profile-tg',
        profile: {
          id: 'profile-tg',
          userId: null,
          createdAt: new Date('2026-04-01T08:00:00.000Z'),
        },
      },
      {
        id: 'identity-email',
        type: 'email',
        value: 'alex@example.com',
        profileId: 'profile-user-1',
        profile: {
          id: 'profile-user-1',
          userId: 'user-1',
          createdAt: new Date('2026-04-02T08:00:00.000Z'),
        },
      },
    ] as any);

    await adPulseEventStoreService.recordCommunityEvent({
      workspaceId: 'workspace-1',
      telegramUserId: 'tg-user-1',
      email: 'alex@example.com',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      eventType: 'identity_captured',
      sourceApp: 'express',
      sourcePlatform: 'telegram',
      externalSourceId: '999',
      dedupeKey: 'telegram-email-capture-1',
      metadata: { captureMethod: 'telegram_message_email' },
    });

    expect(mockTx.adPulseExternalIdentity.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', profileId: { in: ['profile-tg'] } },
      data: { profileId: 'profile-user-1' },
    });
    expect(mockTx.adPulseEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId_dedupeKey: { workspaceId: 'workspace-1', dedupeKey: 'telegram-email-capture-1' } },
      create: expect.objectContaining({
        profileId: 'profile-user-1',
        userId: 'user-1',
        type: 'identity_captured',
      }),
      update: {},
    }));
  });

  it('remaps duplicate attribution touches before merging identity profiles', async () => {
    mockTx.adPulseIdentityProfile.findUnique.mockResolvedValue(null);
    mockTx.adPulseExternalIdentity.findMany.mockResolvedValue([
      {
        id: 'identity-tg',
        type: 'telegram_user_id',
        value: 'tg-user-1',
        profileId: 'profile-tg',
        profile: {
          id: 'profile-tg',
          userId: null,
          createdAt: new Date('2026-04-01T08:00:00.000Z'),
        },
      },
      {
        id: 'identity-email',
        type: 'email',
        value: 'alex@example.com',
        profileId: 'profile-user-1',
        profile: {
          id: 'profile-user-1',
          userId: 'user-1',
          createdAt: new Date('2026-04-02T08:00:00.000Z'),
        },
      },
    ] as any);
    mockTx.$queryRaw.mockResolvedValueOnce([{ duplicateId: 'touch-duplicate', keepId: 'touch-keep', workspaceId: 'workspace-1' }]);

    await adPulseEventStoreService.recordCommunityEvent({
      workspaceId: 'workspace-1',
      telegramUserId: 'tg-user-1',
      email: 'alex@example.com',
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      eventType: 'identity_captured',
      sourceApp: 'express',
      sourcePlatform: 'telegram',
      externalSourceId: '999',
      dedupeKey: 'telegram-email-capture-duplicate-touch',
      metadata: { captureMethod: 'telegram_message_email' },
    });

    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
    const duplicateTouchSql = (mockTx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?').replace(/\s+/g, ' ');
    expect(duplicateTouchSql).toContain('PARTITION BY "workspaceId", "fingerprint"');
    expect(mockTx.$executeRaw).toHaveBeenCalledTimes(11);
    const remapSql = mockTx.$executeRaw.mock.calls.map((call) => (call[0] as TemplateStringsArray).join('?').replace(/\s+/g, ' ')).join('\n');
    expect(remapSql).toContain('UPDATE "attributed_conversion_credits"');
    expect(remapSql).toContain('AND "workspaceId" = ?');
    expect(remapSql).toContain('AND "workspace_id" = ?');
    expect(mockTx.adPulseAttributionTouch.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', profileId: { in: ['profile-tg'] } },
      data: { profileId: 'profile-user-1' },
    });
  });
});
