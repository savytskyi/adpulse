const mockPrisma = {
  audienceMembership: {
    findMany: jest.fn(),
  },
  paymentRecord: {
    findMany: jest.fn(),
  },
  paymentRefund: {
    findMany: jest.fn(),
  },
  personIdentity: {
    findMany: jest.fn(),
  },
  person: {
    findMany: jest.fn(),
  },
  adPulsePurchase: {
    findMany: jest.fn(),
  },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import {
  CrossFunnelAttributionService,
  isMockLikeCrossFunnelData,
  labelAttributionConfidence,
  resolveCrossFunnelConfidence,
} from '../../../modules/adPulse/funnel/crossFunnelAttributionService';
import { buildFxRateLookupKey, type FxRateLookup } from '../../../modules/adPulse/money/fxRateService';

const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

function createFxRateService() {
  return {
    getRates: jest.fn(async (lookups: FxRateLookup[]) => new Map(
      lookups.map((lookup) => [
        buildFxRateLookupKey({
          date: lookup.date,
          baseCurrency: lookup.baseCurrency,
          quoteCurrency: lookup.quoteCurrency,
        }),
        1,
      ]),
    )),
  };
}

describe('CrossFunnelAttributionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.audienceMembership.findMany.mockResolvedValue([]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([]);
    mockPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockPrisma.personIdentity.findMany.mockResolvedValue([]);
    mockPrisma.person.findMany.mockResolvedValue([]);
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([]);
  });

  it('labels direct audience-to-payment matches and excludes local mock rows', async () => {
    mockPrisma.audienceMembership.findMany.mockResolvedValue([
      { personId: 'person-1', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
      { personId: 'person-mock', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: { source: 'local_mock_data' }, audienceSource: null },
    ]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      { id: 'payment-1', personId: 'person-1', provider: 'stripe', amount: 100, currency: 'USD', occurredAt: new Date('2026-04-03T00:00:00.000Z'), metadata: {}, rawPayload: {} },
      { id: 'payment-mock', personId: 'person-mock', provider: 'stripe', amount: 999, currency: 'USD', occurredAt: new Date('2026-04-03T00:00:00.000Z'), metadata: { source: 'local_mock_data' }, rawPayload: {} },
    ]);
    mockPrisma.paymentRefund.findMany.mockResolvedValue([
      { id: 'refund-1', paymentRecordId: 'payment-1', personId: 'person-1', provider: 'stripe', amount: 20, currency: 'USD', occurredAt: new Date('2026-04-04T00:00:00.000Z'), metadata: {}, rawPayload: {} },
    ]);
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([
      { amount: 50, currency: 'USD', occurredAt: new Date('2026-04-03T00:00:00.000Z'), attributionMethod: 'community_touch', attributionConfidence: 0.82, metadata: {}, rawPayload: {} },
      { amount: 1000, currency: 'USD', occurredAt: new Date('2026-04-03T00:00:00.000Z'), attributionMethod: 'community_touch', attributionConfidence: 0.92, metadata: { source: 'local_mock_data' }, rawPayload: {} },
    ]);

    const service = new CrossFunnelAttributionService(createFxRateService());
    const result = await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
    });

    expect(mockPrisma.paymentRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1' }),
    }));
    expect(mockPrisma.audienceMembership.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ projectId: 'user-1', workspaceId: 'workspace-1' }),
    }));
    expect(mockPrisma.paymentRefund.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1' }),
    }));
    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'workspace-1' }),
    }));

    expect(result).toEqual({
      confidence: 'direct',
      attributionConfidence: 'direct',
      audienceMemberCount: 1,
      payingAudienceMemberCount: 1,
      audiencePaymentRate: 1,
      paymentIdentityMatchCount: 1,
      directPaymentCount: 1,
      directGrossRevenue: 100,
      directRefunds: 20,
      directNetRevenue: 80,
      directRevenuePerAudienceMember: 80,
      averageDaysFromJoinToPayment: 2,
      probableAttributedPaymentCount: 1,
      probableAttributedRevenue: 50,
      blendedPaymentCount: 1,
      blendedNetRevenue: 80,
      excludedMockRowCount: 3,
    });
  });

  it('keeps WayForPay directional unless a real identity matched a person', async () => {
    mockPrisma.audienceMembership.findMany.mockResolvedValue([
      { personId: 'person-1', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
    ]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      { id: 'wayforpay-1', personId: null, provider: 'wayforpay', amount: 70, currency: 'USD', occurredAt: new Date('2026-04-05T00:00:00.000Z'), metadata: {}, rawPayload: {} },
    ]);

    const service = new CrossFunnelAttributionService(createFxRateService());
    const result = await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
    });

    expect(result).toEqual(expect.objectContaining({
      confidence: 'directional',
      attributionConfidence: 'directional',
      paymentIdentityMatchCount: 0,
      directPaymentCount: 0,
      directNetRevenue: 0,
      blendedPaymentCount: 1,
      blendedNetRevenue: 70,
    }));
  });

  it('links payments to audience members through deterministic identity fields', async () => {
    mockPrisma.audienceMembership.findMany.mockResolvedValue([
      { personId: 'person-email', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
      { personId: 'person-phone', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
      { personId: 'person-customer', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
      { personId: 'person-order', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
    ]);
    mockPrisma.personIdentity.findMany.mockResolvedValue([
      { personId: 'person-email', provider: 'instagram', providerUserId: null, externalId: null, normalizedEmail: 'buyer@example.com', normalizedPhone: null },
      { personId: 'person-phone', provider: 'telegram', providerUserId: null, externalId: null, normalizedEmail: null, normalizedPhone: '+380501112233' },
      { personId: 'person-customer', provider: 'stripe', providerUserId: 'cus_123', externalId: null, normalizedEmail: null, normalizedPhone: null },
      { personId: 'person-order', provider: 'wayforpay', providerUserId: null, externalId: 'merchant:order-2', normalizedEmail: null, normalizedPhone: null },
    ]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      { id: 'payment-email', personId: null, provider: 'stripe', externalPaymentId: 'pi_1', externalCustomerId: null, customerEmail: 'BUYER@example.com', amount: 40, currency: 'USD', occurredAt: new Date('2026-04-03T00:00:00.000Z'), metadata: {}, rawPayload: {} },
      { id: 'payment-phone', personId: null, provider: 'wayforpay', externalPaymentId: 'merchant:order-1', externalCustomerId: null, customerEmail: null, amount: 60, currency: 'USD', occurredAt: new Date('2026-04-04T00:00:00.000Z'), metadata: { phone: '+38 (050) 111-22-33' }, rawPayload: {} },
      { id: 'payment-customer', personId: null, provider: 'stripe', externalPaymentId: 'pi_2', externalCustomerId: 'cus_123', customerEmail: null, amount: 50, currency: 'USD', occurredAt: new Date('2026-04-05T00:00:00.000Z'), metadata: {}, rawPayload: {} },
      { id: 'payment-order', personId: null, provider: 'wayforpay', externalPaymentId: 'merchant:order-2', externalCustomerId: null, customerEmail: null, amount: 70, currency: 'USD', occurredAt: new Date('2026-04-06T00:00:00.000Z'), metadata: { orderReference: 'order-2' }, rawPayload: {} },
    ]);

    const service = new CrossFunnelAttributionService(createFxRateService());
    const result = await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
    });

    expect(result).toEqual(expect.objectContaining({
      confidence: 'direct',
      attributionConfidence: 'direct',
      paymentIdentityMatchCount: 4,
      directPaymentCount: 4,
      directNetRevenue: 220,
      probableAttributedPaymentCount: 0,
      probableAttributedRevenue: 0,
      blendedPaymentCount: 4,
      blendedNetRevenue: 220,
    }));
    expect(mockPrisma.personIdentity.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        OR: expect.arrayContaining([
          expect.objectContaining({ projectId: 'user-1', workspaceId: 'workspace-1' }),
        ]),
      },
    }));
    expect(mockPrisma.person.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ projectId: 'user-1', workspaceId: 'workspace-1' }),
    }));
  });

  it('keeps WayForPay without UTM or click metadata as identity-only attribution', async () => {
    mockPrisma.audienceMembership.findMany.mockResolvedValue([
      {
        personId: 'person-wayforpay',
        joinedAt: new Date('2026-04-01T00:00:00.000Z'),
        leftAt: null,
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
        clickId: null,
        sessionId: null,
        rawPayload: {},
        audienceSource: null,
      },
    ]);
    mockPrisma.personIdentity.findMany.mockResolvedValue([
      {
        personId: 'person-wayforpay',
        provider: 'telegram',
        providerUserId: null,
        externalId: null,
        normalizedEmail: 'buyer@example.com',
        normalizedPhone: '+380501112233',
      },
    ]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'wayforpay-identity-1',
        personId: null,
        provider: 'wayforpay',
        externalPaymentId: 'merchant:order-7',
        externalCustomerId: null,
        customerEmail: null,
        amount: 120,
        currency: 'USD',
        occurredAt: new Date('2026-04-08T00:00:00.000Z'),
        metadata: { email: 'Buyer@Example.com', phone: '+38 (050) 111-22-33' },
        rawPayload: {},
      },
    ]);

    const service = new CrossFunnelAttributionService(createFxRateService());
    const result = await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
    });

    expect(result).toEqual(expect.objectContaining({
      confidence: 'direct',
      attributionConfidence: 'direct',
      paymentIdentityMatchCount: 1,
      directPaymentCount: 1,
      directGrossRevenue: 120,
      directNetRevenue: 120,
      probableAttributedPaymentCount: 0,
      probableAttributedRevenue: 0,
      blendedPaymentCount: 1,
      blendedNetRevenue: 120,
    }));
  });

  it('treats exact click or session matches as probable without moving revenue into direct identity totals', async () => {
    mockPrisma.audienceMembership.findMany.mockResolvedValue([
      { personId: 'person-1', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, clickId: 'click-1', sessionId: null, rawPayload: {}, audienceSource: null },
    ]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      { id: 'payment-1', personId: null, provider: 'stripe', externalPaymentId: 'pay-1', externalCustomerId: null, customerEmail: null, amount: 70, currency: 'USD', occurredAt: new Date('2026-04-05T00:00:00.000Z'), metadata: { clickId: 'click-1' }, rawPayload: {} },
    ]);

    const service = new CrossFunnelAttributionService(createFxRateService());
    const result = await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
    });

    expect(result).toEqual(expect.objectContaining({
      confidence: 'probable',
      attributionConfidence: 'probable',
      paymentIdentityMatchCount: 1,
      directPaymentCount: 0,
      directNetRevenue: 0,
      blendedPaymentCount: 1,
      blendedNetRevenue: 70,
    }));
  });

  it('does not direct-match when a deterministic identity maps to multiple audience members', async () => {
    mockPrisma.audienceMembership.findMany.mockResolvedValue([
      { personId: 'person-1', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
      { personId: 'person-2', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, rawPayload: {}, audienceSource: null },
    ]);
    mockPrisma.personIdentity.findMany.mockResolvedValue([
      { personId: 'person-1', provider: 'instagram', providerUserId: null, externalId: null, normalizedEmail: 'buyer@example.com', normalizedPhone: null },
      { personId: 'person-2', provider: 'telegram', providerUserId: null, externalId: null, normalizedEmail: 'buyer@example.com', normalizedPhone: null },
    ]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      { id: 'payment-email', personId: null, provider: 'stripe', externalPaymentId: 'pi_1', externalCustomerId: null, customerEmail: 'buyer@example.com', amount: 80, currency: 'USD', occurredAt: new Date('2026-04-03T00:00:00.000Z'), metadata: {}, rawPayload: {} },
    ]);

    const service = new CrossFunnelAttributionService(createFxRateService());
    const result = await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
    });

    expect(result).toEqual(expect.objectContaining({
      confidence: 'directional',
      attributionConfidence: 'directional',
      paymentIdentityMatchCount: 0,
      directPaymentCount: 0,
      directNetRevenue: 0,
      blendedPaymentCount: 1,
      blendedNetRevenue: 80,
    }));
  });

  it('does not invent a match from broad UTM metadata alone', async () => {
    mockPrisma.audienceMembership.findMany.mockResolvedValue([
      { personId: 'person-1', joinedAt: new Date('2026-04-01T00:00:00.000Z'), leftAt: null, utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'brand', rawPayload: {}, audienceSource: null },
    ]);
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      { id: 'payment-1', personId: null, provider: 'wayforpay', externalPaymentId: 'merchant:order-1', externalCustomerId: null, customerEmail: null, amount: 70, currency: 'USD', occurredAt: new Date('2026-04-05T00:00:00.000Z'), metadata: { utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'brand' }, rawPayload: {} },
    ]);

    const service = new CrossFunnelAttributionService(createFxRateService());
    const result = await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
    });

    expect(result).toEqual(expect.objectContaining({
      confidence: 'directional',
      attributionConfidence: 'directional',
      paymentIdentityMatchCount: 0,
      directPaymentCount: 0,
      directNetRevenue: 0,
      blendedPaymentCount: 1,
      blendedNetRevenue: 70,
    }));
  });

  it('applies payment provider filters to probable purchase attribution rows', async () => {
    const service = new CrossFunnelAttributionService(createFxRateService());

    await service.getSummary(scope, {
      range: { start: '2026-04-01', end: '2026-04-30' },
      targetCurrency: 'USD',
      paymentProviders: ['stripe', 'wayforpay'],
    });

    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        provider: { in: ['STRIPE', 'WAYFORPAY'] },
      }),
    }));
  });
});

describe('cross-funnel confidence helpers', () => {
  it('maps confidence labels without overstating weak attribution', () => {
    expect(labelAttributionConfidence({ confidence: 0.9, method: 'community_touch' })).toBe('probable');
    expect(labelAttributionConfidence({ confidence: 0.9, method: 'weak_last_touch' })).toBe('directional');
    expect(labelAttributionConfidence({ confidence: null, method: null })).toBe('unknown');
    expect(resolveCrossFunnelConfidence({ directPaymentCount: 1, probableAttributedPaymentCount: 0, audienceMemberCount: 1, blendedPaymentCount: 1 })).toBe('direct');
    expect(resolveCrossFunnelConfidence({ directPaymentCount: 0, probableAttributedPaymentCount: 1, audienceMemberCount: 1, blendedPaymentCount: 1 })).toBe('directional');
    expect(resolveCrossFunnelConfidence({ directPaymentCount: 0, probableAttributedPaymentCount: 0, probablePaymentIdentityMatchCount: 1, audienceMemberCount: 1, blendedPaymentCount: 1 })).toBe('probable');
    expect(resolveCrossFunnelConfidence({ directPaymentCount: 0, probableAttributedPaymentCount: 0, audienceMemberCount: 1, blendedPaymentCount: 1 })).toBe('directional');
  });

  it('detects seeded mock metadata sources', () => {
    expect(isMockLikeCrossFunnelData({ source: 'mock_seed' })).toBe(true);
    expect(isMockLikeCrossFunnelData({ seedSource: 'local_mock_data' })).toBe(true);
    expect(isMockLikeCrossFunnelData({ source: 'stripe' })).toBe(false);
  });
});
