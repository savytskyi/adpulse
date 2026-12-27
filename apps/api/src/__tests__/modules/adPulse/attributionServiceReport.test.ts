const mockPrisma = {
  user: {
    findUnique: jest.fn(),
  },
  attributionApp: {
    findMany: jest.fn(),
  },
  attributionEvent: {
    findMany: jest.fn(),
  },
  attributionCohort: {
    findMany: jest.fn(),
  },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import { AttributionService } from '../../../modules/adPulse/mobileAttribution/attributionService';

describe('AttributionService mobile attribution reports', () => {
  const scope = { userId: 'user-1', workspaceId: 'workspace-1' };
  const fxRateService = {
    getRates: jest.fn(),
  };
  const matchingService = {
    buildMatchedReport: jest.fn(),
  };
  const insightsService = {
    buildInsights: jest.fn(),
  };

  const createService = () => new AttributionService(
    fxRateService as any,
    matchingService as any,
    insightsService as any,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.user.findUnique.mockResolvedValue({ preferredCurrency: 'eur' });
    fxRateService.getRates.mockResolvedValue(new Map([
      ['2026-04-10:USD:EUR', 0.9],
    ]));
    matchingService.buildMatchedReport.mockResolvedValue({
      currency: 'EUR',
      directMatchedInstalls: 1,
      weakMatchedInstalls: 1,
      unmatchedInstalls: 0,
      timeline: [
        { date: '2026-04-10', spend: 45, installs: 2, revenue: 90 },
      ],
      campaigns: [
        {
          provider: 'appsflyer',
          mediaSource: 'meta',
          campaignId: 'camp-1',
          campaignName: 'Launch',
          installs: 2,
          sessions: 0,
          purchases: 1,
          subscriptions: 0,
          revenue: 90,
          matchedSpend: 45,
          cpi: 22.5,
          roas: 2,
          installToPurchaseRate: 0.5,
          matchStrength: 'direct',
        },
      ],
      mediaSources: [
        {
          mediaSource: 'meta',
          installs: 2,
          purchases: 1,
          revenue: 90,
          matchedSpend: 45,
          cpi: 22.5,
          roas: 2,
        },
      ],
    });
    insightsService.buildInsights.mockReturnValue([
      {
        type: 'scale_candidate',
        tone: 'positive',
        title: 'Efficient growth',
        description: 'Campaign is converting efficiently.',
        evidence: { campaignId: 'camp-1' },
      },
    ]);
  });

  it('rejects legacy bare-user scopes before querying attribution data', async () => {
    await expect(createService().getMobileAttributionCohorts('user-1' as any, {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
    })).rejects.toThrow('Active workspace selection is required');

    expect(mockPrisma.attributionApp.findMany).not.toHaveBeenCalled();
  });

  it('rejects partial tenant scopes before querying attribution data', async () => {
    await expect(createService().getOverview({ userId: 'user-1' } as any)).rejects.toThrow('Active workspace selection is required');
  });

  it('aggregates converted app revenue, install purchase rate, and weighted cohorts for selected apps', async () => {
    mockPrisma.attributionApp.findMany.mockResolvedValue([
      {
        id: 'app-selected',
        provider: 'APPSFLYER',
        isSelected: true,
      },
      {
        id: 'app-unselected',
        provider: 'APPSFLYER',
        isSelected: false,
      },
    ]);
    mockPrisma.attributionEvent.findMany.mockResolvedValue([
      {
        provider: 'APPSFLYER',
        eventType: 'INSTALL',
        occurredAt: new Date('2026-04-10T08:00:00.000Z'),
        mediaSource: 'meta',
        campaignId: 'camp-1',
        campaignName: 'Launch',
        revenue: null,
        currency: null,
        customerUserId: 'buyer-1',
        userProviderId: 'provider-user-1',
        app: { currency: 'USD' },
      },
      {
        provider: 'APPSFLYER',
        eventType: 'INSTALL',
        occurredAt: new Date('2026-04-10T09:00:00.000Z'),
        mediaSource: 'meta',
        campaignId: 'camp-1',
        campaignName: 'Launch',
        revenue: null,
        currency: null,
        customerUserId: 'buyer-2',
        userProviderId: null,
        app: { currency: 'USD' },
      },
      {
        provider: 'APPSFLYER',
        eventType: 'PURCHASE',
        occurredAt: new Date('2026-04-10T10:00:00.000Z'),
        mediaSource: 'meta',
        campaignId: 'camp-1',
        campaignName: 'Launch',
        revenue: 100,
        currency: 'usd',
        customerUserId: 'buyer-1',
        userProviderId: 'provider-user-1',
        app: { currency: 'USD' },
      },
    ]);
    mockPrisma.attributionCohort.findMany.mockResolvedValue([
      {
        cohortDate: new Date('2026-04-10T00:00:00.000Z'),
        retentionDay: 1,
        mediaSource: 'meta',
        campaignId: 'camp-1',
        campaignName: 'Launch',
        installs: 10,
        purchasers: 2,
        revenue: 50,
        currency: 'USD',
        retentionRate: 0.2,
        ltv: 5,
        app: { currency: 'USD' },
      },
      {
        cohortDate: new Date('2026-04-10T00:00:00.000Z'),
        retentionDay: 1,
        mediaSource: 'meta',
        campaignId: 'camp-1',
        campaignName: 'Launch',
        installs: 30,
        purchasers: 6,
        revenue: 150,
        currency: 'USD',
        retentionRate: 0.4,
        ltv: 7,
        app: { currency: 'USD' },
      },
    ]);

    const report = await createService().getMobileAttributionReport(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
    });

    expect(mockPrisma.attributionEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        attributionAppId: { in: ['app-selected'] },
      }),
    }));
    expect(fxRateService.getRates).toHaveBeenNthCalledWith(1, [
      { date: '2026-04-10', baseCurrency: 'USD', quoteCurrency: 'EUR' },
    ], expect.objectContaining({ allowMissing: true }));
    expect(matchingService.buildMatchedReport).toHaveBeenCalledWith(expect.objectContaining({
      scope,
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      events: [
        expect.objectContaining({ eventType: 'install', revenue: 0, identityKey: 'buyer-1' }),
        expect.objectContaining({ eventType: 'install', revenue: 0, identityKey: 'buyer-2' }),
        expect.objectContaining({ eventType: 'purchase', revenue: 90, identityKey: 'buyer-1' }),
      ],
    }));
    expect(insightsService.buildInsights).toHaveBeenCalledWith(expect.objectContaining({
      currency: 'EUR',
      events: expect.arrayContaining([
        expect.objectContaining({ eventType: 'purchase', revenue: 90 }),
      ]),
    }));
    expect(report).toEqual(expect.objectContaining({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      currency: 'EUR',
      summary: {
        installs: 2,
        cpi: 22.5,
        appRevenue: 90,
        installToPurchaseRate: 0.5,
        roas: 2,
        directMatchedInstalls: 1,
        weakMatchedInstalls: 1,
        unmatchedInstalls: 0,
      },
      cohorts: [
        {
          cohortDate: '2026-04-10',
          retentionDay: 1,
          mediaSource: 'meta',
          campaignId: 'camp-1',
          campaignName: 'Launch',
          installs: 40,
          purchasers: 8,
          revenue: 180,
          retentionRate: 0.35,
          ltv: 5.85,
        },
      ],
    }));
  });

  it('returns an empty cohort report without loading cohort rows when no apps are in scope', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ preferredCurrency: 'usd' });
    mockPrisma.attributionApp.findMany.mockResolvedValue([]);

    const report = await createService().getMobileAttributionCohorts(scope, {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
    });

    expect(report).toEqual({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      currency: 'USD',
      rows: [],
    });
    expect(mockPrisma.attributionCohort.findMany).not.toHaveBeenCalled();
    expect(fxRateService.getRates).not.toHaveBeenCalled();
  });

  it.each([
    [
      { startDate: '2026/04/10', endDate: '2026-04-12' },
      'startDate must be a valid YYYY-MM-DD value',
    ],
    [
      { startDate: '2026-04-10' },
      'startDate and endDate must be provided together',
    ],
    [
      { startDate: '2026-04-12', endDate: '2026-04-10' },
      'endDate must be on or after startDate',
    ],
  ])('rejects invalid report date filters before querying attribution data', async (filters, message) => {
    await expect(createService().getMobileAttributionReport(scope, filters))
      .rejects.toThrow(message);

    expect(mockPrisma.attributionApp.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.attributionEvent.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.attributionCohort.findMany).not.toHaveBeenCalled();
  });
});
