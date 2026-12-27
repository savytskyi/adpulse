const mockPrisma = {
  personIdentity: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  person: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  audiencePossibleDuplicate: {
    create: jest.fn(),
  },
  adPulsePurchase: {
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  paymentRecord: {
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  paymentRefund: {
    findMany: jest.fn(),
  },
  personEvent: {
    findMany: jest.fn(),
  },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import { identityResolutionService, normalizeEmail, normalizePhone } from '../../../modules/adPulse/events/identityResolutionService';
import { Prisma } from '../../../generated/prisma/client';

function buildPerson(overrides: Record<string, unknown> = {}) {
  return {
    id: 'person-1',
    projectId: 'project-1',
    workspaceId: 'workspace-1',
    displayName: null,
    firstName: null,
    lastName: null,
    email: null,
    normalizedEmail: null,
    phone: null,
    normalizedPhone: null,
    avatarUrl: null,
    firstSeenAt: new Date('2026-04-01T10:00:00.000Z'),
    lastSeenAt: new Date('2026-04-01T10:00:00.000Z'),
    createdAt: new Date('2026-04-01T10:00:00.000Z'),
    ...overrides,
  };
}

describe('IdentityResolutionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.personIdentity.findMany.mockResolvedValue([]);
    mockPrisma.personIdentity.findFirst.mockResolvedValue(null);
    mockPrisma.personIdentity.create.mockResolvedValue({ id: 'identity-1', personId: 'person-1' });
    mockPrisma.personIdentity.update.mockResolvedValue({ id: 'identity-1', personId: 'person-1' });
    mockPrisma.person.findMany.mockResolvedValue([]);
    mockPrisma.person.findFirst.mockResolvedValue(null);
    mockPrisma.person.create.mockResolvedValue(buildPerson());
    mockPrisma.person.delete.mockResolvedValue(buildPerson());
    mockPrisma.person.update.mockImplementation(async ({ data }: any) => ({ ...buildPerson(), ...data }));
    mockPrisma.person.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.audiencePossibleDuplicate.create.mockResolvedValue({ id: 'dup-1' });
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([]);
    mockPrisma.adPulsePurchase.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.paymentRecord.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockPrisma.personEvent.findMany.mockResolvedValue([]);
  });

  it('normalizes email and phone values before matching', () => {
    expect(normalizeEmail('  John@Example.COM  ')).toBe('john@example.com');
    expect(normalizePhone(' +386 40 111 222 ')).toBe('+38640111222');
  });

  it('matches an existing person by email and creates a provider identity', async () => {
    mockPrisma.person.findMany.mockResolvedValue([buildPerson({
      id: 'person-email',
      email: 'john@example.com',
      normalizedEmail: 'john@example.com',
    })]);
    mockPrisma.person.update.mockResolvedValue(buildPerson({ id: 'person-email', email: 'john@example.com', normalizedEmail: 'john@example.com' }));

    const result = await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'custom',
      email: ' John@Example.com ',
      externalId: 'user-1',
      occurredAt: new Date('2026-04-20T10:00:00.000Z'),
    });

    expect(result.person.id).toBe('person-email');
    expect(mockPrisma.personIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        personId: 'person-email',
        normalizedEmail: 'john@example.com',
      }),
    }));
  });

  it('matches an existing person by normalized phone', async () => {
    mockPrisma.person.findMany.mockResolvedValue([buildPerson({
      id: 'person-phone',
      phone: '+38640111222',
      normalizedPhone: '+38640111222',
    })]);
    mockPrisma.person.update.mockResolvedValue(buildPerson({ id: 'person-phone', phone: '+38640111222', normalizedPhone: '+38640111222' }));

    const result = await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'custom',
      phone: '+386 40 111 222',
    });

    expect(result.person.id).toBe('person-phone');
    expect(mockPrisma.personIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ normalizedPhone: '+38640111222' }),
    }));
  });

  it('retries matching when concurrent person creation hits a unique email or phone constraint', async () => {
    const createdByConcurrentRequest = buildPerson({
      id: 'person-concurrent',
      email: 'race@example.com',
      normalizedEmail: 'race@example.com',
    });
    const uniqueConflict = new Prisma.PrismaClientKnownRequestError('unique conflict', {
      code: 'P2002',
      clientVersion: 'test',
    });
    mockPrisma.person.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([createdByConcurrentRequest]);
    mockPrisma.person.create.mockRejectedValueOnce(uniqueConflict);
    mockPrisma.person.update.mockResolvedValue(createdByConcurrentRequest);

    const result = await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'custom',
      email: 'race@example.com',
    });

    expect(result.person.id).toBe('person-concurrent');
    expect(mockPrisma.person.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.personIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ personId: 'person-concurrent' }),
    }));
  });

  it('matches provider user ids before creating a new person', async () => {
    const person = buildPerson({ id: 'person-provider' });
    mockPrisma.personIdentity.findMany.mockResolvedValue([{ id: 'identity-provider', provider: 'telegram', providerUserId: 'tg-1', personId: person.id, person }]);
    mockPrisma.personIdentity.findFirst.mockResolvedValue({ id: 'identity-provider', provider: 'telegram', providerUserId: 'tg-1', personId: person.id, identityConfidence: 'strong' });
    mockPrisma.person.update.mockResolvedValue(person);

    const result = await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: 'tg-1',
      username: 'john_tg',
    });

    expect(result.person.id).toBe('person-provider');
    expect(mockPrisma.person.create).not.toHaveBeenCalled();
    expect(mockPrisma.personIdentity.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'identity-provider' } }));
  });

  it('recovers provider-only identity races without leaving the new orphan person attached', async () => {
    const orphanPerson = buildPerson({ id: 'person-orphan' });
    const existingPerson = buildPerson({ id: 'person-existing-provider' });
    const uniqueConflict = new Prisma.PrismaClientKnownRequestError('unique conflict', {
      code: 'P2002',
      clientVersion: 'test',
    });
    mockPrisma.person.create.mockResolvedValueOnce(orphanPerson);
    mockPrisma.person.update.mockResolvedValueOnce(orphanPerson);
    mockPrisma.personIdentity.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'identity-existing-provider',
        provider: 'telegram',
        providerUserId: 'tg-race',
        personId: existingPerson.id,
        identityConfidence: 'strong',
      });
    mockPrisma.personIdentity.create.mockRejectedValueOnce(uniqueConflict);
    mockPrisma.person.findFirst.mockResolvedValueOnce(existingPerson);

    const result = await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: 'tg-race',
    });

    expect(result.person.id).toBe('person-existing-provider');
    expect(mockPrisma.person.delete).toHaveBeenCalledWith({ where: { id: 'person-orphan' } });
    expect(mockPrisma.audiencePossibleDuplicate.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reason: 'identity_created_concurrently_for_another_person' }),
    }));
  });

  it('prevents duplicate identities for the same provider identity', async () => {
    const person = buildPerson({ id: 'person-provider' });
    mockPrisma.personIdentity.findMany.mockResolvedValue([{ id: 'identity-provider', provider: 'slack', providerUserId: 'slack-1', personId: person.id, person }]);
    mockPrisma.personIdentity.findFirst.mockResolvedValue({ id: 'identity-provider', provider: 'slack', providerUserId: 'slack-1', personId: person.id, identityConfidence: 'strong' });
    mockPrisma.person.update.mockResolvedValue(person);

    await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'slack',
      providerUserId: 'slack-1',
      email: 'person@example.com',
    });

    expect(mockPrisma.personIdentity.create).not.toHaveBeenCalled();
    expect(mockPrisma.personIdentity.update).toHaveBeenCalledTimes(1);
  });

  it('logs possible duplicates when exact matches point to multiple people', async () => {
    const firstPerson = buildPerson({ id: 'person-email', normalizedEmail: 'john@example.com', createdAt: new Date('2026-04-01T10:00:00.000Z') });
    const secondPerson = buildPerson({ id: 'person-phone', normalizedPhone: '+38640111222', createdAt: new Date('2026-04-02T10:00:00.000Z') });
    mockPrisma.person.findMany.mockResolvedValue([firstPerson, secondPerson]);
    mockPrisma.person.update.mockResolvedValue(firstPerson);

    const result = await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'custom',
      email: 'john@example.com',
      phone: '+38640111222',
    });

    expect(result.person.id).toBe('person-email');
    expect(mockPrisma.audiencePossibleDuplicate.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        reason: expect.stringContaining('email'),
      }),
    }));
  });

  it('does not copy email or phone fields from a conflicting exact match onto the chosen person', async () => {
    const providerPerson = buildPerson({ id: 'person-provider', createdAt: new Date('2026-04-01T10:00:00.000Z') });
    const emailPerson = buildPerson({ id: 'person-email', normalizedEmail: 'john@example.com', createdAt: new Date('2026-04-02T10:00:00.000Z') });
    mockPrisma.personIdentity.findMany.mockResolvedValue([
      { id: 'identity-provider', provider: 'telegram', providerUserId: 'tg-1', personId: providerPerson.id, person: providerPerson },
      { id: 'identity-email', provider: 'custom', normalizedEmail: 'john@example.com', personId: emailPerson.id, person: emailPerson },
    ]);
    mockPrisma.personIdentity.findFirst.mockResolvedValue({ id: 'identity-provider', provider: 'telegram', providerUserId: 'tg-1', personId: providerPerson.id, identityConfidence: 'strong' });
    mockPrisma.person.update.mockResolvedValue(providerPerson);

    await identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      provider: 'telegram',
      providerUserId: 'tg-1',
      email: 'john@example.com',
    });

    expect(mockPrisma.person.update).toHaveBeenCalledWith({
      where: { id: 'person-provider' },
      data: {
        firstSeenAt: providerPerson.firstSeenAt,
        lastSeenAt: expect.any(Date),
      },
    });
    expect(mockPrisma.audiencePossibleDuplicate.create).toHaveBeenCalled();
  });

  it('recalculates purchase count and LTV from linked purchases and refunds', async () => {
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([
      { amount: 100, currency: 'EUR', occurredAt: new Date('2026-04-10T10:00:00.000Z') },
      { amount: 50, currency: 'EUR', occurredAt: new Date('2026-04-12T10:00:00.000Z') },
    ]);
    mockPrisma.personEvent.findMany.mockResolvedValue([{ amount: 20, currency: 'EUR' }]);
    mockPrisma.paymentRefund.findMany.mockResolvedValue([{ amount: 5, currency: 'EUR' }]);
    mockPrisma.person.findFirst.mockResolvedValue(buildPerson({ id: 'person-1', ltvAmount: 125 }));

    await identityResolutionService.recalculatePersonRevenue('project-1', 'workspace-1', 'person-1');

    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', personId: 'person-1' },
      select: { amount: true, currency: true, occurredAt: true },
    });
    expect(mockPrisma.personEvent.findMany).toHaveBeenCalledWith({
      where: {
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        personId: 'person-1',
        eventType: 'refunded',
      },
      select: { amount: true, currency: true },
    });

    expect(mockPrisma.person.updateMany).toHaveBeenCalledWith({
      where: { id: 'person-1', projectId: 'project-1', workspaceId: 'workspace-1' },
      data: {
        ltvAmount: 125,
        ltvCurrency: 'EUR',
        purchaseCount: 2,
        lastPurchaseAt: new Date('2026-04-12T10:00:00.000Z'),
      },
    });
    expect(mockPrisma.paymentRefund.findMany).toHaveBeenCalledWith({
      where: { userId: 'project-1', workspaceId: 'workspace-1', personId: 'person-1', state: 'SETTLED' },
      select: { amount: true, currency: true },
    });
  });

  it('does not update person revenue outside the selected workspace', async () => {
    mockPrisma.person.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(identityResolutionService.recalculatePersonRevenue('project-1', 'workspace-1', 'person-other-workspace'))
      .rejects.toThrow('Person was not found in the selected workspace');

    expect(mockPrisma.person.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'person-other-workspace', projectId: 'project-1', workspaceId: 'workspace-1' },
    }));
    expect(mockPrisma.person.update).not.toHaveBeenCalled();
  });

  it('links purchases to people within the selected workspace', async () => {
    mockPrisma.person.findFirst.mockResolvedValue(buildPerson());

    await identityResolutionService.linkPurchaseToPerson('project-1', 'purchase-1', {
      workspaceId: 'workspace-1',
      provider: 'stripe',
      email: 'buyer@example.com',
    });

    expect(mockPrisma.adPulsePurchase.updateMany).toHaveBeenCalledWith({
      where: { id: 'purchase-1', workspaceId: 'workspace-1' },
      data: { personId: 'person-1' },
    });
  });

  it('rejects purchase links outside the selected workspace', async () => {
    mockPrisma.adPulsePurchase.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(identityResolutionService.linkPurchaseToPerson('project-1', 'purchase-other', {
      workspaceId: 'workspace-1',
      provider: 'stripe',
      email: 'buyer@example.com',
    })).rejects.toThrow('Purchase was not found in the selected workspace');

    expect(mockPrisma.adPulsePurchase.updateMany).toHaveBeenCalledWith({
      where: { id: 'purchase-other', workspaceId: 'workspace-1' },
      data: { personId: 'person-1' },
    });
  });

  it('links payment records to people within the selected workspace', async () => {
    mockPrisma.person.findFirst.mockResolvedValue(buildPerson());

    await identityResolutionService.linkPaymentRecordToPerson('project-1', 'payment-1', {
      workspaceId: 'workspace-1',
      provider: 'stripe',
      email: 'buyer@example.com',
    });

    expect(mockPrisma.paymentRecord.updateMany).toHaveBeenCalledWith({
      where: { id: 'payment-1', userId: 'project-1', workspaceId: 'workspace-1' },
      data: { personId: 'person-1' },
    });
  });

  it('rejects payment record links outside the selected workspace', async () => {
    mockPrisma.paymentRecord.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(identityResolutionService.linkPaymentRecordToPerson('project-1', 'payment-other', {
      workspaceId: 'workspace-1',
      provider: 'stripe',
      email: 'buyer@example.com',
    })).rejects.toThrow('Payment record was not found in the selected workspace');

    expect(mockPrisma.paymentRecord.updateMany).toHaveBeenCalledWith({
      where: { id: 'payment-other', userId: 'project-1', workspaceId: 'workspace-1' },
      data: { personId: 'person-1' },
    });
  });

  it('rejects person resolution without an active workspace', async () => {
    await expect(identityResolutionService.resolvePerson({
      projectId: 'project-1',
      workspaceId: '',
      provider: 'custom',
      email: 'person@example.com',
    })).rejects.toThrow('Active workspace selection is required');

    expect(mockPrisma.person.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.person.create).not.toHaveBeenCalled();
  });
});
