const tx = {
  person: {
    findFirst: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    findUniqueOrThrow: jest.fn(),
  },
  personIdentity: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
  },
  audienceMembership: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
  },
  personEvent: { updateMany: jest.fn() },
  adPulseAttributionTouch: { updateMany: jest.fn() },
  adPulseEvent: { updateMany: jest.fn() },
  adPulsePurchase: { updateMany: jest.fn() },
  paymentRecord: { updateMany: jest.fn() },
  paymentRefund: { updateMany: jest.fn() },
  audienceAuditLog: { create: jest.fn() },
};

const mockPrisma = {
  $queryRaw: jest.fn().mockResolvedValue([]),
  user: { findUnique: jest.fn().mockResolvedValue({ preferredCurrency: 'EUR' }) },
  person: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  personIdentity: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  audienceMembership: {
    findMany: jest.fn(),
  },
  personEvent: {
    findMany: jest.fn(),
  },
  adPulsePurchase: {
    findFirst: jest.fn(),
  },
  audienceSource: {
    findMany: jest.fn(),
  },
  audienceAuditLog: {
    create: jest.fn(),
  },
  $transaction: jest.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)),
};

const recalculatePersonRevenue = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/events/identityResolutionService', () => ({
  identityResolutionService: {
    recalculatePersonRevenue,
  },
  normalizeEmail: (value: string | null | undefined) => value?.trim().toLowerCase() || null,
  normalizePhone: (value: string | null | undefined) => value?.replace(/\s+/g, '') || null,
  normalizeProvider: (value: string | null | undefined) => value?.trim().toLowerCase() || 'other',
}));

import { audienceQueryService } from '../../../modules/adPulse/audience/audienceQueryService';

const testScope = { userId: 'project-1', workspaceId: 'workspace-1' };

describe('AudienceQueryService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const target = {
      id: 'person-target',
      projectId: 'project-1',
      displayName: null,
      firstName: null,
      lastName: null,
      email: null,
      normalizedEmail: null,
      phone: null,
      normalizedPhone: null,
      avatarUrl: null,
      firstSeenAt: new Date('2026-04-10T10:00:00.000Z'),
      lastSeenAt: new Date('2026-04-10T10:00:00.000Z'),
    };
    const duplicate = {
      ...target,
      id: 'person-duplicate',
      email: 'buyer@example.com',
      normalizedEmail: 'buyer@example.com',
      firstSeenAt: new Date('2026-04-01T10:00:00.000Z'),
      lastSeenAt: new Date('2026-04-12T10:00:00.000Z'),
    };
    tx.person.findFirst
      .mockResolvedValueOnce(target)
      .mockResolvedValueOnce(duplicate);
    tx.personIdentity.findMany.mockResolvedValue([]);
    tx.audienceMembership.findMany.mockResolvedValue([]);
    tx.personEvent.updateMany.mockResolvedValue({ count: 0 });
    tx.adPulseAttributionTouch.updateMany.mockResolvedValue({ count: 0 });
    tx.adPulseEvent.updateMany.mockResolvedValue({ count: 0 });
    tx.adPulsePurchase.updateMany.mockResolvedValue({ count: 0 });
    tx.paymentRecord.updateMany.mockResolvedValue({ count: 0 });
    tx.paymentRefund.updateMany.mockResolvedValue({ count: 0 });
    tx.person.delete.mockResolvedValue(duplicate);
    tx.person.update.mockResolvedValue({ ...target, email: duplicate.email, normalizedEmail: duplicate.normalizedEmail });
    tx.audienceAuditLog.create.mockResolvedValue({ id: 'audit-1' });
    tx.person.findUniqueOrThrow.mockResolvedValue({ ...target, email: duplicate.email, normalizedEmail: duplicate.normalizedEmail });
    mockPrisma.person.findFirst.mockReset();
    mockPrisma.person.findMany.mockReset();
    mockPrisma.person.update.mockReset();
    mockPrisma.personIdentity.findFirst.mockReset();
    mockPrisma.personIdentity.create.mockReset();
    mockPrisma.personIdentity.update.mockReset();
    mockPrisma.personIdentity.delete.mockReset();
    mockPrisma.audienceAuditLog.create.mockReset();
    recalculatePersonRevenue.mockResolvedValue({ id: 'person-target' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('deletes the duplicate person before copying unique email or phone fields to the merge target', async () => {
    await audienceQueryService.mergePeople(testScope, 'person-target', 'person-duplicate', 'actor-1');

    expect(tx.person.delete).toHaveBeenCalledWith({ where: { id: 'person-duplicate' } });
    expect(tx.person.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'person-target' },
      data: expect.objectContaining({ normalizedEmail: 'buyer@example.com' }),
    }));
    expect(tx.person.delete.mock.invocationCallOrder[0]).toBeLessThan(tx.person.update.mock.invocationCallOrder[0]);
  });

  it('deduplicates conflicting identities and memberships while merging people', async () => {
    tx.personIdentity.findMany.mockResolvedValue([
      {
        id: 'identity-conflict',
        provider: 'telegram',
        providerUserId: 'tg-user-1',
        externalId: null,
        normalizedEmail: null,
        normalizedPhone: null,
      },
      {
        id: 'identity-unique',
        provider: 'discord',
        providerUserId: null,
        externalId: 'discord-external-1',
        normalizedEmail: null,
        normalizedPhone: null,
      },
    ] as any);
    tx.personIdentity.findFirst
      .mockResolvedValueOnce({ id: 'target-telegram-identity' })
      .mockResolvedValueOnce(null);
    tx.audienceMembership.findMany.mockResolvedValue([
      { id: 'membership-conflict', audienceSourceId: 'source-existing' },
      { id: 'membership-unique', audienceSourceId: 'source-new' },
    ] as any);
    tx.audienceMembership.findFirst
      .mockResolvedValueOnce({ id: 'target-existing-membership' })
      .mockResolvedValueOnce(null);

    await audienceQueryService.mergePeople(testScope, 'person-target', 'person-duplicate', 'actor-1');

    expect(tx.personIdentity.delete).toHaveBeenCalledWith({ where: { id: 'identity-conflict' } });
    expect(tx.personIdentity.update).toHaveBeenCalledWith({
      where: { id: 'identity-unique' },
      data: { personId: 'person-target' },
    });
    expect(tx.audienceMembership.delete).toHaveBeenCalledWith({ where: { id: 'membership-conflict' } });
    expect(tx.audienceMembership.update).toHaveBeenCalledWith({
      where: { id: 'membership-unique' },
      data: { personId: 'person-target' },
    });
    expect(tx.personEvent.updateMany).toHaveBeenCalledWith({
      where: { personId: 'person-duplicate', projectId: 'project-1', workspaceId: 'workspace-1' },
      data: { personId: 'person-target' },
    });
    expect(recalculatePersonRevenue).toHaveBeenCalledWith('project-1', 'workspace-1', 'person-target', tx);
  });

  it('normalizes people list filters and returns status-oriented audience rows', async () => {
    const firstSeenAt = new Date('2026-04-01T08:00:00.000Z');
    const lastSeenAt = new Date('2026-04-05T10:00:00.000Z');
    mockPrisma.person.findMany.mockResolvedValue([
      {
        id: 'customer-person',
        displayName: 'Alex Buyer',
        email: 'alex@example.com',
        phone: null,
        identities: [{ provider: 'telegram', username: 'alex', displayName: 'Alex', email: null, phone: null }],
        memberships: [
          {
            id: 'membership-1',
            audienceSourceId: 'source-1',
            audienceSource: { name: 'Launch Telegram' },
            provider: 'telegram',
            status: 'active',
            joinedAt: new Date('2026-04-02T09:00:00.000Z'),
          },
          {
            id: 'membership-2',
            audienceSourceId: 'source-2',
            audienceSource: { name: 'Old Discord' },
            provider: 'discord',
            status: 'left',
            joinedAt: null,
          },
        ],
        firstSeenAt,
        lastSeenAt,
        purchaseCount: 2,
        ltvAmount: 150,
        ltvCurrency: 'USD',
      },
      {
        id: 'identified-person',
        displayName: null,
        email: 'lead@example.com',
        phone: null,
        identities: [],
        memberships: [],
        firstSeenAt,
        lastSeenAt,
        purchaseCount: 0,
        ltvAmount: 0,
        ltvCurrency: 'USD',
      },
      {
        id: 'social-only-person',
        displayName: null,
        email: null,
        phone: null,
        identities: [{ provider: 'instagram', username: 'socialonly', displayName: null, email: null, phone: null }],
        memberships: [],
        firstSeenAt,
        lastSeenAt,
        purchaseCount: 0,
        ltvAmount: 0,
        ltvCurrency: 'USD',
      },
      {
        id: 'anonymous-person',
        displayName: null,
        email: null,
        phone: null,
        identities: [],
        memberships: [],
        firstSeenAt,
        lastSeenAt,
        purchaseCount: 0,
        ltvAmount: 0,
        ltvCurrency: 'USD',
      },
    ] as any);

    const result = await audienceQueryService.listPeople(testScope, {
      search: ' Lead@Example.com ',
      provider: ' Telegram ',
      source: 'source-1',
      hasPurchase: false,
      joinedAfter: new Date('2026-04-01T00:00:00.000Z'),
      firstSeenBefore: new Date('2026-04-30T23:59:59.000Z'),
      limit: 250,
    });

    expect(mockPrisma.person.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        deletedAt: null,
        firstSeenAt: { lte: new Date('2026-04-30T23:59:59.000Z') },
        AND: expect.arrayContaining([
          expect.objectContaining({
            OR: expect.arrayContaining([
              { email: { contains: 'Lead@Example.com', mode: 'insensitive' } },
              { normalizedEmail: 'lead@example.com' },
            ]),
          }),
          { identities: { some: { provider: 'telegram', workspaceId: 'workspace-1' } } },
          { memberships: { some: { audienceSourceId: 'source-1', workspaceId: 'workspace-1' } } },
          { purchaseCount: 0 },
          { memberships: { some: { joinedAt: { gte: new Date('2026-04-01T00:00:00.000Z') }, workspaceId: 'workspace-1' } } },
        ]),
      }),
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
      take: 101,
    }));
    expect(result.people).toEqual([
      expect.objectContaining({
        id: 'customer-person',
        name: 'Alex Buyer',
        username: 'alex',
        providers: ['telegram'],
        communitiesJoined: 1,
        status: 'customer',
        memberships: [
          expect.objectContaining({ sourceName: 'Launch Telegram', joinedAt: '2026-04-02T09:00:00.000Z' }),
          expect.objectContaining({ sourceName: 'Old Discord', joinedAt: null }),
        ],
      }),
      expect.objectContaining({
        id: 'identified-person',
        name: 'lead@example.com',
        username: null,
        status: 'identified',
      }),
      expect.objectContaining({
        id: 'social-only-person',
        name: 'socialonly',
        username: 'socialonly',
        status: 'anonymous_social_only',
      }),
      expect.objectContaining({
        id: 'anonymous-person',
        name: 'Anonymous person',
        username: null,
        status: 'anonymous',
      }),
    ]);
  });

  it('returns purchase attribution model credits for person detail', async () => {
    mockPrisma.person.findFirst.mockResolvedValue({
      id: 'person-1',
      projectId: 'project-1',
      displayName: 'Alex Buyer',
      firstName: 'Alex',
      lastName: 'Buyer',
      email: 'alex@example.com',
      phone: null,
      avatarUrl: null,
      firstSeenAt: new Date('2026-04-01T08:00:00.000Z'),
      lastSeenAt: new Date('2026-04-11T12:00:00.000Z'),
      ltvAmount: 99,
      ltvCurrency: 'USD',
      purchaseCount: 1,
      lastPurchaseAt: new Date('2026-04-11T12:00:00.000Z'),
      metadata: null,
      identities: [],
      memberships: [],
      events: [{
        id: 'event-1',
        eventType: 'page_view',
        provider: 'web',
        audienceSource: null,
        occurredAt: new Date('2026-04-01T08:00:00.000Z'),
        externalEventId: null,
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'brand',
        amount: null,
        currency: null,
        properties: { checkoutToken: 'secret-token' },
        rawPayload: { email: 'alex@example.com', providerPayload: 'secret-provider-data' },
      }],
      adPulsePurchases: [{
        id: 'purchase-1',
        provider: 'STRIPE',
        purchaseKind: 'subscription',
        externalId: 'pi_1',
        amount: 99,
        currency: 'USD',
        occurredAt: new Date('2026-04-11T12:00:00.000Z'),
        productId: null,
        planId: 'plan-1',
        attributionMethod: 'community_touch',
        attributionConfidence: 0.9,
        attributionCredits: [
          {
            model: 'community_aware',
            touchId: 'touch-community',
            credit: 1,
            revenueCredit: 99,
            confidence: 0.9,
            touch: { source: 'telegram', medium: 'community', campaign: 'spring' },
          },
          {
            model: 'linear',
            touchId: 'touch-google',
            credit: 0.5,
            revenueCredit: 49.5,
            confidence: 0.8,
            touch: { source: 'google', medium: 'cpc', campaign: 'brand' },
          },
          {
            model: 'linear',
            touchId: 'touch-community',
            credit: 0.5,
            revenueCredit: 49.5,
            confidence: 0.9,
            touch: { source: 'telegram', medium: 'community', campaign: 'spring' },
          },
        ],
      }],
      paymentRecords: [],
    } as any);

    const result = await audienceQueryService.getPerson(testScope, 'person-1');

    expect(mockPrisma.person.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'person-1', projectId: 'project-1', workspaceId: 'workspace-1', deletedAt: null },
      include: expect.objectContaining({
        events: expect.objectContaining({
          select: expect.not.objectContaining({
            rawPayload: true,
            properties: true,
          }),
        }),
        adPulsePurchases: expect.objectContaining({
          include: expect.objectContaining({ attributionCredits: expect.any(Object) }),
        }),
      }),
    }));
    expect(result.timeline[0].properties).toBeNull();
    expect(result.rawEvents).toEqual([
      { id: 'event-1', eventType: 'page_view', rawPayload: null, properties: null },
    ]);
    expect(result.purchases[0].attributionModels).toEqual([
      expect.objectContaining({ model: 'community_aware', touchId: 'touch-community', revenueCredit: 99, source: 'telegram' }),
      expect.objectContaining({ model: 'linear', touchId: 'touch-community', revenueCredit: 49.5, source: 'telegram' }),
      expect.objectContaining({ model: 'linear', touchId: 'touch-google', revenueCredit: 49.5, source: 'google' }),
    ]);
    expect(result.attributionSummary.modelCredits).toEqual([
      { model: 'community_aware', currency: 'USD', revenueCredit: 99, touchCount: 1 },
      { model: 'linear', currency: 'USD', revenueCredit: 99, touchCount: 2 },
    ]);
  });

  it('creates a manual identity, enriches an anonymous person, and records the admin audit trail', async () => {
    const firstSeenAt = new Date('2026-04-01T00:00:00.000Z');
    mockPrisma.person.findFirst.mockResolvedValue({
      id: 'person-1',
      displayName: null,
      email: null,
      normalizedEmail: null,
      phone: null,
      normalizedPhone: null,
      firstSeenAt,
    });
    mockPrisma.personIdentity.findFirst.mockResolvedValue(null);
    mockPrisma.personIdentity.create.mockResolvedValue({ id: 'identity-1', personId: 'person-1' });
    mockPrisma.person.update.mockResolvedValue({ id: 'person-1' });
    mockPrisma.audienceAuditLog.create.mockResolvedValue({ id: 'audit-1' });

    const result = await audienceQueryService.addIdentity(testScope, 'person-1', {
      provider: ' Telegram ',
      providerAccountId: ' account-1 ',
      providerUserId: ' user-1 ',
      username: ' creator ',
      email: ' Creator@Example.com ',
      phone: '+1 555 123 4567',
      displayName: ' Creator Name ',
    }, 'actor-1');

    expect(mockPrisma.personIdentity.findFirst).toHaveBeenCalledWith({
      where: {
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        provider: 'telegram',
        OR: [
          { providerUserId: 'user-1' },
          { normalizedEmail: 'creator@example.com' },
          { normalizedPhone: '+15551234567' },
        ],
      },
    });
    expect(mockPrisma.personIdentity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        personId: 'person-1',
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        provider: 'telegram',
        providerAccountId: 'account-1',
        providerUserId: 'user-1',
        username: 'creator',
        email: 'Creator@Example.com',
        normalizedEmail: 'creator@example.com',
        phone: '+1 555 123 4567',
        normalizedPhone: '+15551234567',
        displayName: 'Creator Name',
        identityConfidence: 'manual',
        rawPayload: { source: 'manual_admin' },
      }),
    });
    expect(mockPrisma.person.update).toHaveBeenCalledWith({
      where: { id: 'person-1' },
      data: expect.objectContaining({
        displayName: 'Creator Name',
        email: 'Creator@Example.com',
        normalizedEmail: 'creator@example.com',
        phone: '+1 555 123 4567',
        normalizedPhone: '+15551234567',
      }),
    });
    expect(mockPrisma.audienceAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        actorUserId: 'actor-1',
        action: 'audience_identity_linked',
        subjectPersonId: 'person-1',
      }),
    });
    expect(result).toEqual({ id: 'identity-1', personId: 'person-1' });
  });

  it('updates an existing identity on the same person without overwriting stronger profile fields', async () => {
    mockPrisma.person.findFirst.mockResolvedValue({
      id: 'person-1',
      displayName: 'Existing Name',
      email: 'existing@example.com',
      normalizedEmail: 'existing@example.com',
      phone: '+15550000000',
      normalizedPhone: '+15550000000',
    });
    mockPrisma.personIdentity.findFirst.mockResolvedValue({
      id: 'identity-1',
      personId: 'person-1',
      providerAccountId: null,
      providerUserId: 'old-user',
      externalId: null,
      username: 'old_username',
      email: null,
      normalizedEmail: null,
      phone: null,
      normalizedPhone: null,
      displayName: null,
    });
    mockPrisma.personIdentity.update.mockResolvedValue({ id: 'identity-1', personId: 'person-1' });
    mockPrisma.audienceAuditLog.create.mockResolvedValue({ id: 'audit-1' });

    const result = await audienceQueryService.addIdentity(testScope, 'person-1', {
      provider: 'Telegram',
      providerUserId: 'new-user',
      username: 'new_username',
      email: 'New@Example.com',
      phone: '+1 555 123 4567',
      displayName: 'New Name',
    }, 'actor-1');

    expect(mockPrisma.personIdentity.create).not.toHaveBeenCalled();
    expect(mockPrisma.personIdentity.update).toHaveBeenCalledWith({
      where: { id: 'identity-1' },
      data: expect.objectContaining({
        providerUserId: 'new-user',
        username: 'new_username',
        email: 'New@Example.com',
        normalizedEmail: 'new@example.com',
        phone: '+1 555 123 4567',
        normalizedPhone: '+15551234567',
        displayName: 'New Name',
        identityConfidence: 'manual',
      }),
    });
    expect(mockPrisma.person.update).toHaveBeenCalledWith({
      where: { id: 'person-1' },
      data: expect.objectContaining({
        displayName: 'Existing Name',
        email: 'existing@example.com',
        normalizedEmail: 'existing@example.com',
        phone: '+15550000000',
        normalizedPhone: '+15550000000',
      }),
    });
    expect(result).toEqual({ id: 'identity-1', personId: 'person-1' });
  });

  it('rejects manual identity linking when the identifier belongs to another person', async () => {
    mockPrisma.person.findFirst.mockResolvedValue({ id: 'person-1' });
    mockPrisma.personIdentity.findFirst.mockResolvedValue({ id: 'identity-existing', personId: 'person-2' });

    await expect(audienceQueryService.addIdentity(testScope, 'person-1', {
      provider: 'telegram',
      providerUserId: 'user-1',
    })).rejects.toThrow('This identity is already linked to another person');

    expect(mockPrisma.personIdentity.create).not.toHaveBeenCalled();
    expect(mockPrisma.person.update).not.toHaveBeenCalled();
    expect(mockPrisma.audienceAuditLog.create).not.toHaveBeenCalled();
  });

  it('deletes a manually linked identity and keeps an audit record of the removed provider', async () => {
    mockPrisma.personIdentity.findFirst.mockResolvedValue({ id: 'identity-1', provider: 'telegram' });
    mockPrisma.personIdentity.delete.mockResolvedValue({ id: 'identity-1' });
    mockPrisma.audienceAuditLog.create.mockResolvedValue({ id: 'audit-1' });

    await audienceQueryService.deleteIdentity(testScope, 'person-1', 'identity-1', 'actor-1');

    expect(mockPrisma.personIdentity.findFirst).toHaveBeenCalledWith({
      where: { id: 'identity-1', personId: 'person-1', projectId: 'project-1', workspaceId: 'workspace-1' },
    });
    expect(mockPrisma.personIdentity.delete).toHaveBeenCalledWith({ where: { id: 'identity-1' } });
    expect(mockPrisma.audienceAuditLog.create).toHaveBeenCalledWith({
      data: {
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        actorUserId: 'actor-1',
        action: 'audience_identity_deleted',
        subjectPersonId: 'person-1',
        metadata: { identityId: 'identity-1', provider: 'telegram' },
      },
    });
  });

  it('rejects identity deletion when the identity is not attached to the requested person', async () => {
    mockPrisma.personIdentity.findFirst.mockResolvedValue(null);

    await expect(audienceQueryService.deleteIdentity(testScope, 'person-1', 'identity-1')).rejects.toThrow('Identity not found');

    expect(mockPrisma.personIdentity.delete).not.toHaveBeenCalled();
    expect(mockPrisma.audienceAuditLog.create).not.toHaveBeenCalled();
  });

  it('anonymizes payment history before deleting a person and stores privacy-safe audit metadata', async () => {
    mockPrisma.person.findFirst.mockResolvedValue({
      id: 'person-1',
      projectId: 'project-1',
      email: 'person@example.com',
      phone: null,
    });
    tx.adPulsePurchase.updateMany.mockResolvedValue({ count: 1 });
    tx.paymentRecord.updateMany.mockResolvedValue({ count: 1 });
    tx.paymentRefund.updateMany.mockResolvedValue({ count: 1 });
    tx.person.delete.mockResolvedValue({ id: 'person-1' });
    tx.audienceAuditLog.create.mockResolvedValue({ id: 'audit-1' });

    await audienceQueryService.deletePerson(testScope, 'person-1', 'actor-1');

    expect(tx.adPulsePurchase.updateMany).toHaveBeenCalledWith({
      where: { personId: 'person-1', workspaceId: 'workspace-1' },
      data: expect.objectContaining({ personId: null, email: null }),
    });
    expect(tx.paymentRecord.updateMany).toHaveBeenCalledWith({
      where: { personId: 'person-1', userId: 'project-1', workspaceId: 'workspace-1' },
      data: expect.objectContaining({ personId: null, customerEmail: null, customerName: null }),
    });
    expect(tx.paymentRefund.updateMany).toHaveBeenCalledWith({
      where: { personId: 'person-1', userId: 'project-1', workspaceId: 'workspace-1' },
      data: expect.objectContaining({ personId: null }),
    });
    expect(tx.person.delete).toHaveBeenCalledWith({ where: { id: 'person-1' } });
    expect(tx.audienceAuditLog.create).toHaveBeenCalledWith({
      data: {
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        actorUserId: 'actor-1',
        action: 'audience_person_deleted',
        subjectPersonId: 'person-1',
        metadata: { deletedEmail: true, deletedPhone: false },
      },
    });
  });
});
