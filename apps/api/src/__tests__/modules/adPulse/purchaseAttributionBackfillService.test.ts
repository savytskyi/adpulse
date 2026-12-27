import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
const tx = {
  $queryRaw: jest.fn(),
  adPulsePurchase: {
    update: jest.fn(),
    findFirst: jest.fn(),
  },
  adPulsePurchaseAttributionCredit: {
    createMany: jest.fn(),
    deleteMany: jest.fn(),
  },
};

const mockPrisma = {
  adPulsePurchase: {
    findMany: jest.fn(),
    count: jest.fn(),
  },
  adPulseAttributionTouch: {
    findMany: jest.fn(),
  },
  adPulseEvent: {
    findMany: jest.fn(),
  },
  $transaction: jest.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) => callback({ ...tx, adPulseAttributionTouch: mockPrisma.adPulseAttributionTouch, adPulseEvent: mockPrisma.adPulseEvent } as typeof tx)),
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import { PurchaseAttributionBackfillService } from '../../../modules/adPulse/attribution/purchaseAttributionBackfillService';

describe('PurchaseAttributionBackfillService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.adPulsePurchase.count.mockResolvedValue(0);
    tx.adPulsePurchase.findFirst.mockImplementation(async ({ where }) => {
      const rows = await mockPrisma.adPulsePurchase.findMany.mock.results[0]?.value;
      return rows?.find((row: { id: string }) => row.id === where.id) ?? null;
    });
    tx.adPulsePurchase.update.mockResolvedValue({ id: 'purchase-1' });
    tx.adPulsePurchaseAttributionCredit.deleteMany.mockResolvedValue({ count: 0 });
    tx.adPulsePurchaseAttributionCredit.createMany.mockResolvedValue({ count: 0 });
  });

  it('backfills purchase attribution credits and primary attribution', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([{ 
      id: 'purchase-1',
      profileId: 'profile-1',
      workspaceId: 'workspace-1',
      externalId: 'charge-1',
      amount: 100,
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
    }]);
    mockPrisma.adPulseAttributionTouch.findMany.mockResolvedValue([
      {
        id: 'touch-first',
        occurredAt: new Date('2026-04-01T12:00:00.000Z'),
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        gclid: 'gclid-1',
      },
      {
        id: 'touch-community',
        occurredAt: new Date('2026-04-09T12:00:00.000Z'),
        source: 'telegram',
        medium: 'community',
        campaign: 'spring',
      },
    ]);
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      {
        id: 'event-community',
        occurredAt: new Date('2026-04-10T12:00:00.000Z'),
        attributionTouchId: 'touch-community',
      },
    ]);
    tx.adPulsePurchaseAttributionCredit.createMany.mockResolvedValue({ count: 5 });
    const service = new PurchaseAttributionBackfillService();

    const result = await service.backfillPurchaseAttributionCredits({ limit: 10 });

    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { attributionCreditsBackfilledAt: null },
      take: 10,
    }));
    expect(mockPrisma.adPulseAttributionTouch.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        profileId: 'profile-1',
        occurredAt: {
          gte: new Date('2026-03-12T12:00:00.000Z'),
          lte: new Date('2026-04-11T12:00:00.000Z'),
        },
      }),
    }));
    expect(tx.adPulsePurchase.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'purchase-1' },
      data: expect.objectContaining({
        attributedTouchId: 'touch-community',
        attributionMethod: 'community_touch',
        attributionCreditsBackfilledAt: expect.any(Date),
      }),
    }));
    expect(tx.adPulsePurchaseAttributionCredit.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', purchaseId: 'purchase-1' },
    });
    expect(tx.adPulsePurchaseAttributionCredit.createMany).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: expect.arrayContaining([
        expect.objectContaining({ model: 'community_aware', touchId: 'touch-community', communityEventId: 'event-community', revenueCredit: new MoneyDecimal(100) }),
        expect.objectContaining({ model: 'first_touch', touchId: 'touch-first', revenueCredit: new MoneyDecimal(100) }),
        expect.objectContaining({ model: 'last_touch', touchId: 'touch-community', revenueCredit: new MoneyDecimal(100) }),
        expect.objectContaining({ model: 'linear', touchId: 'touch-first', revenueCredit: new MoneyDecimal(50) }),
        expect.objectContaining({ model: 'linear', touchId: 'touch-community', revenueCredit: new MoneyDecimal(50) }),
      ]),
    });
    expect(result).toEqual({
      processedPurchases: 1,
      backfilledPurchases: 1,
      skippedPurchases: 0,
      deletedCredits: 0,
      createdCredits: 5,
      remainingPurchases: 0,
    });
  });

  it('limits purchase selection to a requested workspace', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([]);
    const service = new PurchaseAttributionBackfillService();

    const result = await service.backfillPurchaseAttributionCredits({ workspaceId: 'workspace-1', limit: 25 });

    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId: 'workspace-1',
        attributionCreditsBackfilledAt: null,
      },
      take: 25,
    }));
    expect(mockPrisma.adPulseAttributionTouch.findMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      processedPurchases: 0,
      backfilledPurchases: 0,
      skippedPurchases: 0,
      deletedCredits: 0,
      createdCredits: 0,
      remainingPurchases: 0,
    });
  });

  it('backfills weak UTM attribution from raw payloads before falling back to a purchase checkout touch', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([{
      id: 'purchase-weak-utm',
      profileId: 'purchase-profile',
      tenantId: 'project-1',
      workspaceId: 'workspace-1',
      externalId: 'charge-weak-utm',
      amount: 75,
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      metadata: null,
      rawPayload: {
        landing_site: '/products/growth?utm_source=instagram&utm_medium=story',
        note_attributes: [
          { name: 'utm_campaign', value: 'spring' },
        ],
      },
    }]);
    mockPrisma.adPulseAttributionTouch.findMany
      .mockResolvedValueOnce([
        {
          id: 'touch-payment',
          profileId: 'purchase-profile',
          sourceType: 'checkout_context',
          externalSourceId: 'charge-weak-utm',
          occurredAt: new Date('2026-04-11T12:00:00.000Z'),
          source: 'instagram',
          medium: 'story',
          campaign: 'spring',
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
    mockPrisma.adPulseEvent.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'event-community-weak',
          profileId: 'community-profile',
          occurredAt: new Date('2026-04-10T09:00:00.000Z'),
          attributionTouchId: 'touch-weak',
        },
      ] as any);
    tx.adPulsePurchaseAttributionCredit.createMany.mockResolvedValue({ count: 4 });
    const service = new PurchaseAttributionBackfillService();

    const result = await service.backfillPurchaseAttributionCredits({ purchaseId: 'purchase-weak-utm', force: true });

    expect(mockPrisma.adPulseAttributionTouch.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        tenantId: 'project-1',
        profileId: { not: 'purchase-profile' },
        occurredAt: {
          gte: new Date('2026-03-12T12:00:00.000Z'),
          lte: new Date('2026-04-11T12:00:00.000Z'),
        },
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
    expect(tx.adPulsePurchase.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'purchase-weak-utm' },
      data: expect.objectContaining({
        attributedTouchId: 'touch-weak',
        attributionMethod: 'weak_community_touch',
        attributionConfidence: 0.5,
      }),
    }));
    expect(tx.adPulsePurchaseAttributionCredit.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          purchaseId: 'purchase-weak-utm',
          model: 'community_aware',
          touchId: 'touch-weak',
          communityEventId: 'event-community-weak',
          confidence: 0.5,
        }),
      ]),
    }));
    expect(result).toEqual(expect.objectContaining({
      processedPurchases: 1,
      backfilledPurchases: 1,
      createdCredits: 4,
    }));
  });

  it('uses campaign-level weak fallback for backfilled purchases with only campaign hints', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([{
      id: 'purchase-campaign-only',
      profileId: 'purchase-profile',
      tenantId: 'project-1',
      workspaceId: 'workspace-1',
      externalId: 'charge-campaign-only',
      amount: 50,
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
      metadata: { utmCampaign: 'spring' },
      rawPayload: null,
    }]);
    mockPrisma.adPulseAttributionTouch.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'touch-campaign',
          profileId: 'visitor-profile',
          occurredAt: new Date('2026-04-10T08:00:00.000Z'),
          source: 'facebook',
          medium: 'paid_social',
          campaign: 'Spring',
          gclid: null,
          fbclid: null,
          ttclid: null,
          msclkid: null,
          adId: null,
          adSetId: null,
          externalCampaignId: null,
        },
      ] as any);
    mockPrisma.adPulseEvent.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    tx.adPulsePurchaseAttributionCredit.createMany.mockResolvedValue({ count: 4 });
    const service = new PurchaseAttributionBackfillService();

    await service.backfillPurchaseAttributionCredits({ purchaseId: 'purchase-campaign-only', force: true });

    expect(mockPrisma.adPulseAttributionTouch.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        OR: expect.arrayContaining([
          expect.objectContaining({
            campaign: { equals: 'spring', mode: 'insensitive' },
          }),
        ]),
      }),
    }));
    expect(tx.adPulsePurchase.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'purchase-campaign-only' },
      data: expect.objectContaining({
        attributedTouchId: 'touch-campaign',
        attributionMethod: 'weak_direct_touch',
        attributionConfidence: 0.32,
      }),
    }));
  });

  it('clears stale credits when no eligible touches exist during a forced backfill', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([{ 
      id: 'purchase-1',
      profileId: 'profile-1',
      workspaceId: 'workspace-1',
      externalId: 'charge-1',
      amount: 100,
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
    }]);
    mockPrisma.adPulseAttributionTouch.findMany.mockResolvedValue([]);
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([]);
    tx.adPulsePurchaseAttributionCredit.deleteMany.mockResolvedValue({ count: 3 });
    const service = new PurchaseAttributionBackfillService();

    const result = await service.backfillPurchaseAttributionCredits({ purchaseId: 'purchase-1', force: true });

    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'purchase-1' },
    }));
    expect(tx.adPulsePurchase.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        attributedTouchId: null,
        attributionMethod: null,
        attributionConfidence: null,
        attributedAt: null,
        attributionCreditsBackfilledAt: expect.any(Date),
      }),
    }));
    expect(tx.adPulsePurchaseAttributionCredit.createMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      processedPurchases: 1,
      backfilledPurchases: 0,
      skippedPurchases: 1,
      deletedCredits: 3,
      createdCredits: 0,
      remainingPurchases: 0,
    });
  });

  it('marks no-touch purchases as processed so deploy startup does not revisit them', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([{
      id: 'purchase-1',
      profileId: 'profile-1',
      workspaceId: 'workspace-1',
      externalId: 'charge-1',
      amount: 100,
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
    }]);
    mockPrisma.adPulseAttributionTouch.findMany.mockResolvedValue([]);
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([]);
    const service = new PurchaseAttributionBackfillService();

    const result = await service.backfillPurchaseAttributionCredits();

    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { attributionCreditsBackfilledAt: null },
    }));
    expect(tx.adPulsePurchase.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        attributedTouchId: null,
        attributionMethod: null,
        attributionCreditsBackfilledAt: expect.any(Date),
      }),
    }));
    expect(tx.adPulsePurchaseAttributionCredit.createMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      processedPurchases: 1,
      backfilledPurchases: 0,
      skippedPurchases: 1,
      deletedCredits: 0,
      createdCredits: 0,
      remainingPurchases: 0,
    });
  });

  it('skips legacy purchases without workspace scope', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([{
      id: 'purchase-without-workspace',
      profileId: 'profile-1',
      workspaceId: null,
      externalId: 'charge-1',
      amount: 100,
      occurredAt: new Date('2026-04-11T12:00:00.000Z'),
    }]);
    const service = new PurchaseAttributionBackfillService();

    const result = await service.backfillPurchaseAttributionCredits({ limit: 10 });

    expect(mockPrisma.adPulseAttributionTouch.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.adPulseEvent.findMany).not.toHaveBeenCalled();
    expect(tx.adPulsePurchase.update).not.toHaveBeenCalled();
    expect(result).toEqual({
      processedPurchases: 1,
      backfilledPurchases: 0,
      skippedPurchases: 1,
      deletedCredits: 0,
      createdCredits: 0,
      remainingPurchases: 0,
    });
  });
});
