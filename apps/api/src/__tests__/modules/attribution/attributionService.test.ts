import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
const mockPrisma = {
  adPulseEvent: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  attributedConversion: {
    upsert: jest.fn(),
    deleteMany: jest.fn(),
    findMany: jest.fn(),
  },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import {
  CANONICAL_ATTRIBUTION_MODEL,
  CANONICAL_ATTRIBUTION_MODEL_VERSION,
  CanonicalAttributionService,
} from '../../../modules/adPulse/attribution/attributionService';

function buildConversion(overrides: Record<string, unknown> = {}) {
  const occurredAt = new Date('2026-04-20T12:00:00.000Z');
  return {
    id: 'conversion-event-1',
    profileId: 'profile-1',
    workspaceId: 'workspace-1',
    userId: null,
    tenantId: 'project-1',
    type: 'purchase_completed',
    domain: 'payment',
    sourceApp: 'stripe',
    sourcePlatform: 'stripe',
    occurredAt,
    purchaseId: 'purchase-1',
    metadata: null,
    rawPayload: null,
    attributionTouchId: null,
    attributionTouch: null,
    purchase: {
      id: 'purchase-1',
      workspaceId: 'workspace-1',
      profileId: 'profile-1',
      userId: null,
      tenantId: 'project-1',
      amount: 100,
      currency: 'USD',
      occurredAt,
    },
    ...overrides,
  };
}

function buildTouchEvent(input: {
  id: string;
  touchpointId: string;
  occurredAt: string;
  sourcePlatform: string;
  campaignId?: string | null;
  adId?: string | null;
  sourceType?: string;
  type?: string;
  domain?: string;
}) {
  const occurredAt = new Date(input.occurredAt);
  return {
    id: input.id,
    profileId: 'profile-1',
    workspaceId: 'workspace-1',
    userId: null,
    tenantId: 'project-1',
    type: input.type || 'attribution_touch',
    domain: input.domain || 'acquisition',
    sourceApp: 'express',
    sourcePlatform: input.sourcePlatform,
    externalSourceId: null,
    occurredAt,
    metadata: null,
    rawPayload: null,
    attributionTouchId: input.touchpointId,
    purchaseId: null,
    attributionTouch: {
      id: input.touchpointId,
      sourceType: input.sourceType || (input.type === 'community_join' ? 'community_join' : 'ad_click'),
      sourcePlatform: input.sourcePlatform,
      source: input.sourcePlatform,
      medium: null,
      campaign: null,
      content: null,
      term: null,
      externalCampaignId: input.campaignId || null,
      adId: input.adId || null,
      occurredAt,
      rawParams: null,
      metadata: null,
    },
  };
}

describe('CanonicalAttributionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.attributedConversion.upsert.mockResolvedValue({});
    mockPrisma.attributedConversion.findMany.mockResolvedValue([]);
    mockPrisma.attributedConversion.deleteMany.mockResolvedValue({ count: 0 });
    mockPrisma.adPulseEvent.findFirst.mockResolvedValue(null);
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([]);
  });

  it('attributes a simple ad to purchase journey to the last click', async () => {
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      buildTouchEvent({
        id: 'touch-event-1',
        touchpointId: 'touch-1',
        occurredAt: '2026-04-20T10:00:00.000Z',
        sourcePlatform: 'google',
        campaignId: 'campaign-1',
        adId: 'ad-1',
      }),
    ]);

    const result = await new CanonicalAttributionService().computeAttributionForConversion(buildConversion());

    expect(result).toEqual(expect.objectContaining({
      source: 'google',
      campaignId: 'campaign-1',
      adId: 'ad-1',
      touchpointId: 'touch-1',
      revenueAmount: new MoneyDecimal(100),
      currency: 'USD',
    }));
    expect(mockPrisma.attributedConversion.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ workspaceId: 'workspace-1' }),
      update: expect.objectContaining({ workspaceId: 'workspace-1' }),
      where: {
        conversionEventId_attributionModel_attributionModelVersion: {
          conversionEventId: 'conversion-event-1',
          attributionModel: CANONICAL_ATTRIBUTION_MODEL,
          attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION,
        },
      },
    }));
  });

  it('separates the last ad click from later non-click interactions', async () => {
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      buildTouchEvent({ id: 'ad-touch', touchpointId: 'touch-ad', occurredAt: '2026-04-20T08:00:00.000Z', sourcePlatform: 'meta', campaignId: 'campaign-1' }),
      buildTouchEvent({ id: 'instagram-follow', touchpointId: 'touch-instagram', occurredAt: '2026-04-20T09:00:00.000Z', sourcePlatform: 'instagram', type: 'community_join', domain: 'community' }),
      buildTouchEvent({ id: 'telegram-join', touchpointId: 'touch-telegram', occurredAt: '2026-04-20T11:00:00.000Z', sourcePlatform: 'telegram', type: 'community_join', domain: 'community' }),
    ]);

    const service = new CanonicalAttributionService();
    const lastClick = await service.computeAttributionForConversion(buildConversion());
    const lastTouch = await service.computeAttributionForConversion(buildConversion(), { attributionModel: 'last_touch' });

    expect(lastClick).toEqual(expect.objectContaining({ source: 'meta', campaignId: 'campaign-1', touchpointId: 'touch-ad' }));
    expect(lastTouch).toEqual(expect.objectContaining({ source: 'telegram', touchpointId: 'touch-telegram' }));
  });

  it('honors first-touch and community-aware attribution model selection', async () => {
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      buildTouchEvent({ id: 'first-ad-touch', touchpointId: 'touch-first-ad', occurredAt: '2026-04-20T08:00:00.000Z', sourcePlatform: 'google', campaignId: 'campaign-first' }),
      buildTouchEvent({ id: 'community-touch', touchpointId: 'touch-community', occurredAt: '2026-04-20T09:00:00.000Z', sourcePlatform: 'telegram', type: 'community_join', domain: 'community' }),
      buildTouchEvent({ id: 'last-ad-touch', touchpointId: 'touch-last-ad', occurredAt: '2026-04-20T11:00:00.000Z', sourcePlatform: 'meta', campaignId: 'campaign-last' }),
    ]);

    const service = new CanonicalAttributionService();
    const firstTouch = await service.computeAttributionForConversion(buildConversion(), { attributionModel: 'first_touch' });
    const communityAware = await service.computeAttributionForConversion(buildConversion(), { attributionModel: 'community_aware' });

    expect(firstTouch).toEqual(expect.objectContaining({
      source: 'google',
      campaignId: 'campaign-first',
      touchpointId: 'touch-first-ad',
      attributionModel: 'first_touch',
    }));
    expect(communityAware).toEqual(expect.objectContaining({
      source: 'telegram',
      touchpointId: 'touch-community',
      attributionModel: 'community_aware',
    }));
  });

  it('falls back to canonical attribution when an unsupported model is requested internally', async () => {
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      buildTouchEvent({ id: 'touch-event-1', touchpointId: 'touch-1', occurredAt: '2026-04-20T10:00:00.000Z', sourcePlatform: 'google' }),
    ]);

    const result = await new CanonicalAttributionService().computeAttributionForConversion(buildConversion(), { attributionModel: 'typo_model' });

    expect(result).toEqual(expect.objectContaining({
      attributionModel: CANONICAL_ATTRIBUTION_MODEL,
      source: 'google',
    }));
    expect(mockPrisma.attributedConversion.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ workspaceId: 'workspace-1' }),
      where: {
        conversionEventId_attributionModel_attributionModelVersion: {
          conversionEventId: 'conversion-event-1',
          attributionModel: CANONICAL_ATTRIBUTION_MODEL,
          attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION,
        },
      },
    }));
  });

  it('records linear multi-touch attribution without mislabeling one touch as the full winner', async () => {
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      buildTouchEvent({ id: 'first-ad-touch', touchpointId: 'touch-first-ad', occurredAt: '2026-04-20T08:00:00.000Z', sourcePlatform: 'google', campaignId: 'campaign-first' }),
      buildTouchEvent({ id: 'last-ad-touch', touchpointId: 'touch-last-ad', occurredAt: '2026-04-20T11:00:00.000Z', sourcePlatform: 'meta', campaignId: 'campaign-last' }),
    ]);

    const result = await new CanonicalAttributionService().computeAttributionForConversion(buildConversion(), { attributionModel: 'linear' });

    expect(result).toEqual(expect.objectContaining({
      source: 'multi_touch',
      campaignId: null,
      adId: null,
      touchpointId: null,
      attributedTouchTime: null,
      attributionModel: 'linear',
    }));
  });

  it('attributes delayed conversions inside the configured window', async () => {
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      buildTouchEvent({
        id: 'delayed-touch',
        touchpointId: 'touch-delayed',
        occurredAt: '2026-04-13T12:00:00.000Z',
        sourcePlatform: 'google',
        campaignId: 'delayed-campaign',
      }),
    ]);

    const result = await new CanonicalAttributionService().computeAttributionForConversion(buildConversion());

    expect(result).toEqual(expect.objectContaining({
      source: 'google',
      campaignId: 'delayed-campaign',
      touchpointId: 'touch-delayed',
      attributionWindowDays: 30,
    }));
  });

  it('marks conversions with no eligible touchpoints as direct without duplicating rows', async () => {
    const service = new CanonicalAttributionService();
    const conversion = buildConversion();

    const first = await service.computeAttributionForConversion(conversion);
    const second = await service.computeAttributionForConversion(conversion);

    expect(first).toEqual(expect.objectContaining({ source: 'direct', touchpointId: null, attributedTouchTime: null }));
    expect(second).toEqual(expect.objectContaining({ source: 'direct', touchpointId: null, attributedTouchTime: null }));
    expect(mockPrisma.attributedConversion.upsert).toHaveBeenCalledTimes(2);
    expect(mockPrisma.attributedConversion.upsert.mock.calls[0][0].where).toEqual(mockPrisma.attributedConversion.upsert.mock.calls[1][0].where);
  });

  it('uses the latest eligible touchpoint and revenue metadata while ignoring checkout, system, and future events', async () => {
    const latestEligible = buildTouchEvent({
      id: 'latest-eligible-touch',
      touchpointId: 'touch-meta',
      occurredAt: '2026-04-20T11:50:00.000Z',
      sourcePlatform: 'facebook',
    }) as any;
    latestEligible.attributionTouch.externalCampaignId = null;
    latestEligible.attributionTouch.adId = null;
    latestEligible.attributionTouch.rawParams = {
      campaign_id: 'campaign-from-raw-params',
      fb_ad_id: 'ad-from-raw-params',
    };

    mockPrisma.adPulseEvent.findMany.mockResolvedValue([
      buildTouchEvent({
        id: 'older-valid-touch',
        touchpointId: 'touch-google',
        occurredAt: '2026-04-20T09:00:00.000Z',
        sourcePlatform: 'googleads',
        campaignId: 'older-campaign',
      }),
      buildTouchEvent({
        id: 'checkout-context-touch',
        touchpointId: 'touch-checkout',
        occurredAt: '2026-04-20T11:55:00.000Z',
        sourcePlatform: 'meta',
        campaignId: 'checkout-campaign',
        sourceType: 'checkout_context',
      }),
      {
        ...buildTouchEvent({
          id: 'system-touch',
          touchpointId: 'touch-system',
          occurredAt: '2026-04-20T11:56:00.000Z',
          sourcePlatform: 'telegram',
        }),
        type: 'member_count_snapshot',
        domain: 'metrics',
      },
      latestEligible,
      buildTouchEvent({
        id: 'same-time-touch',
        touchpointId: 'touch-same-time',
        occurredAt: '2026-04-20T12:00:00.000Z',
        sourcePlatform: 'tiktok',
        campaignId: 'future-campaign',
      }),
    ]);

    const result = await new CanonicalAttributionService().computeAttributionForConversion(buildConversion({
      purchaseId: null,
      purchase: null,
      metadata: { amount: '42.50', currency: 'gbp' },
      rawPayload: { amount: '99.99', currency: 'usd' },
    }));

    expect(result).toEqual(expect.objectContaining({
      source: 'meta',
      campaignId: 'campaign-from-raw-params',
      adId: 'ad-from-raw-params',
      touchpointId: 'touch-meta',
      revenueAmount: new MoneyDecimal(42.5),
      currency: 'GBP',
    }));
    expect(mockPrisma.attributedConversion.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        source: 'meta',
        campaignId: 'campaign-from-raw-params',
        adId: 'ad-from-raw-params',
        revenueAmount: new MoneyDecimal(42.5),
        currency: 'GBP',
      }),
    }));
  });

  it('scopes touchpoint lookup to the identity profile instead of the project user id', async () => {
    const conversion = buildConversion() as any;
    conversion.userId = 'project-1';
    conversion.purchase.userId = 'project-1';
    mockPrisma.adPulseEvent.findMany.mockResolvedValue([]);

    await new CanonicalAttributionService().computeAttributionForConversion(conversion);

    expect(mockPrisma.adPulseEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        profileId: 'profile-1',
        OR: [{ tenantId: 'project-1' }, { userId: 'project-1' }],
      }),
    }));
    expect(mockPrisma.adPulseEvent.findMany.mock.calls[0][0].where.AND).toBeUndefined();
  });

  it('does not cross workspace boundaries for direct conversion event inputs', async () => {
    const service = new CanonicalAttributionService();

    await expect(service.computeAttributionForConversion(buildConversion({ workspaceId: 'workspace-2' }), { workspaceId: 'workspace-1' })).resolves.toBeNull();

    expect(mockPrisma.adPulseEvent.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.attributedConversion.upsert).not.toHaveBeenCalled();
  });

  it('does not persist attribution when a conversion id is missing or the loaded event is not a purchase', async () => {
    const service = new CanonicalAttributionService();
    mockPrisma.adPulseEvent.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(buildConversion({
        type: 'page_view',
        domain: 'web',
        purchaseId: null,
        purchase: null,
      }));

    await expect(service.computeAttributionForConversion('missing-conversion', { workspaceId: 'workspace-1' })).resolves.toBeNull();
    await expect(service.computeAttributionForConversion('non-purchase-event', { workspaceId: 'workspace-1' })).resolves.toBeNull();

    expect(mockPrisma.adPulseEvent.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'missing-conversion', workspaceId: 'workspace-1' },
    }));
    await expect(service.computeAttributionForConversion('missing-workspace')).rejects.toThrow('workspaceId is required');

    expect(mockPrisma.attributedConversion.upsert).not.toHaveBeenCalled();
  });

  it('requires workspace scope before running batch attribution jobs', async () => {
    const service = new CanonicalAttributionService();

    await expect(service.processPendingConversions({} as any)).rejects.toThrow('workspaceId is required to process pending conversions');
    await expect(service.recomputeAttribution('project-1', '2026-04-20T00:00:00.000Z', {} as any)).rejects.toThrow('workspaceId is required to recompute attribution');

    expect(mockPrisma.adPulseEvent.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.attributedConversion.deleteMany).not.toHaveBeenCalled();
  });

  it('processes pending conversions across cursor batches and counts attributed versus direct outcomes', async () => {
    const firstConversion = buildConversion({ id: 'conversion-1' });
    const secondConversion = buildConversion({
      id: 'conversion-2',
      purchaseId: 'purchase-2',
      purchase: {
        id: 'purchase-2',
        profileId: 'profile-1',
        userId: null,
        tenantId: 'project-1',
        amount: 25,
        currency: 'EUR',
        occurredAt: new Date('2026-04-21T12:00:00.000Z'),
      },
      occurredAt: new Date('2026-04-21T12:00:00.000Z'),
    });
    let conversionPage = 0;
    mockPrisma.adPulseEvent.findMany.mockImplementation(async (query: any) => {
      if (query.include?.purchase) {
        conversionPage += 1;
        return conversionPage === 1 ? [firstConversion, secondConversion] : [];
      }

      if (query.where?.id?.not === 'conversion-1') {
        return [buildTouchEvent({
          id: 'touch-for-first-conversion',
          touchpointId: 'touch-1',
          occurredAt: '2026-04-20T10:00:00.000Z',
          sourcePlatform: 'google',
          campaignId: 'campaign-1',
        })];
      }

      return [];
    });

    const result = await new CanonicalAttributionService().processPendingConversions({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      batchSize: 2,
      lateArrivalLookbackDays: 7,
    });

    const conversionQueries = mockPrisma.adPulseEvent.findMany.mock.calls
      .map(([query]) => query as any)
      .filter((query) => query.include?.purchase);

    expect(result).toEqual({ processed: 2, attributed: 1, direct: 1 });
    expect(conversionQueries[0]).toEqual(expect.objectContaining({
      take: 2,
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        AND: expect.arrayContaining([
          expect.objectContaining({
            OR: expect.arrayContaining([
              { type: { in: expect.arrayContaining(['purchase_completed', 'subscribe']) } },
              { domain: 'payment' },
              { purchaseId: { not: null } },
            ]),
          }),
          expect.objectContaining({
            OR: [{ tenantId: 'project-1' }, { userId: 'project-1' }],
          }),
        ]),
      }),
    }));
    expect(conversionQueries[1]).toEqual(expect.objectContaining({
      cursor: { id: 'conversion-2' },
      skip: 1,
    }));
    expect(mockPrisma.attributedConversion.upsert).toHaveBeenCalledTimes(2);
    expect(mockPrisma.attributedConversion.upsert.mock.calls.map(([input]) => input.create.source)).toEqual(['google', 'direct']);
  });

  it('applies every requested model to one read of the conversion and its interactions', async () => {
    const conversion = buildConversion({ id: 'conversion-multi-model' });
    mockPrisma.adPulseEvent.findMany.mockImplementation(async (query: any) => (query.include?.purchase ? [conversion] : [
      buildTouchEvent({ id: 'visit', touchpointId: 'touch-1', occurredAt: '2026-04-18T10:00:00.000Z', sourcePlatform: 'google', sourceType: 'organic' }),
      buildTouchEvent({ id: 'click', touchpointId: 'touch-2', occurredAt: '2026-04-19T10:00:00.000Z', sourcePlatform: 'facebook', campaignId: 'campaign-1' }),
    ]));

    const options = {
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      attributionModels: ['last_click', 'first_touch'],
      batchSize: 2,
      lateArrivalLookbackDays: 7,
    };
    const result = await new CanonicalAttributionService().processPendingConversions(options);

    expect(result).toEqual({
      processed: 2,
      attributed: 2,
      direct: 0,
      models: [
        { attributionModel: 'last_click', processed: 1, attributed: 1, direct: 0 },
        { attributionModel: 'first_touch', processed: 1, attributed: 1, direct: 0 },
      ],
    });
    const written = mockPrisma.attributedConversion.upsert.mock.calls.map(([input]) => input.create);
    expect(written.map((row) => [row.attributionModel, row.touchpointId])).toEqual([['last_click', 'touch-2'], ['first_touch', 'touch-1']]);
    // One page of conversions and one window of interactions, whatever the number of models.
    expect(mockPrisma.adPulseEvent.findMany).toHaveBeenCalledTimes(2);

    // The second run finds the same results stored and writes nothing.
    mockPrisma.attributedConversion.findMany.mockResolvedValue(written.map(({ credits, ...row }) => ({ ...row, credits: credits.create })));
    mockPrisma.attributedConversion.upsert.mockClear();
    await expect(new CanonicalAttributionService().processPendingConversions(options)).resolves.toEqual(result);
    expect(mockPrisma.attributedConversion.upsert).not.toHaveBeenCalled();

    // A changed credit is rewritten.
    mockPrisma.attributedConversion.findMany.mockResolvedValue(written.map(({ credits, ...row }, index) => ({
      ...row, credits: credits.create.map((credit: object) => ({ ...credit, campaignId: index ? 'stale' : (credit as any).campaignId })),
    })));
    await new CanonicalAttributionService().processPendingConversions(options);
    expect(mockPrisma.attributedConversion.upsert.mock.calls.map(([input]) => input.create.attributionModel)).toEqual(['first_touch']);
  });

  it('stops between conversions when its signal is aborted', async () => {
    const controller = new AbortController();
    const lost = new Error('lease lost');
    mockPrisma.adPulseEvent.findMany.mockImplementation(async (query: any) => (query.include?.purchase
      ? [buildConversion({ id: 'conversion-1' }), buildConversion({ id: 'conversion-2' })] : []));
    mockPrisma.attributedConversion.upsert.mockImplementation(async () => { controller.abort(lost); });

    await expect(new CanonicalAttributionService().processPendingConversions({
      projectId: 'project-1', workspaceId: 'workspace-1', signal: controller.signal,
    })).rejects.toBe(lost);
    expect(mockPrisma.attributedConversion.upsert).toHaveBeenCalledTimes(1);
  });
});
