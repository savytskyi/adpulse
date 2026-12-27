const mockPrisma = {
  reportConfig: { findFirst: jest.fn().mockResolvedValue(null) },
  adPulsePurchase: { findMany: jest.fn() },
  attributedConversion: { findMany: jest.fn() },
  paymentRecord: { findMany: jest.fn() },
  paymentIntegration: { findMany: jest.fn().mockResolvedValue([]) },
  paymentRefund: { findMany: jest.fn() },
  telegramDailyAggregate: { findMany: jest.fn(), groupBy: jest.fn() },
  telegramInboundEvent: { findMany: jest.fn(), groupBy: jest.fn() },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import { SocialAudienceService } from '../../../modules/adPulse/socialAudience/socialAudienceService';
import { TelegramTrackingService } from '../../../modules/adPulse/telegram/telegramTrackingService';
import { CoreFunnelDashboardService, PaymentRevenueReader, PrismaCoreFunnelDataSource } from '../../../modules/adPulse/funnel/coreFunnelDashboardService';

const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

function createService(overrides: {
  currency?: string;
  hasAdIntegrations?: boolean;
  hasPaymentIntegrations?: boolean;
  metricRows?: Array<{ date: string; source: string; spend: number; linkClicks: number; intentSignals: number; instagramProfileVisits: number }>;
  intentRows?: Array<{ date: string; source: string; metric: string; value: number }>;
  audienceSnapshots?: Array<{ date: string; source: string; sourceKey?: string; cumulativeValue: number | null; deltaValue: number | null }>;
  revenueFlowRows?: Array<{ date: string; source: string; target: string; value: number }>;
  revenueRows?: Array<{ date: string; source: string; value: number }>;
} = {}) {
  const metricReader = {
    loadMetricAggregates: jest.fn(async (_scope: unknown, range: { start: string; end: string }) => ({
      status: 'complete' as const,
      warnings: [],
      rows: (overrides.metricRows || []).filter((row) => row.date >= range.start && row.date <= range.end),
    })),
  };
  const dataSource = {
    getProjectCurrency: jest.fn().mockResolvedValue(overrides.currency || 'USD'),
    hasAdIntegrations: jest.fn().mockResolvedValue(overrides.hasAdIntegrations ?? false),
    hasPaymentIntegrations: jest.fn().mockResolvedValue(overrides.hasPaymentIntegrations ?? false),
    loadIntentAggregates: jest.fn().mockResolvedValue(overrides.intentRows || []),
    loadAudienceSnapshots: jest.fn().mockResolvedValue(overrides.audienceSnapshots || []),
  };
  const revenueReader = {
    loadDailyRevenue: jest.fn().mockResolvedValue(overrides.revenueRows || []),
  };
  if (overrides.revenueFlowRows) {
    Object.assign(revenueReader, {
      loadDailyRevenueWithFlowLinks: jest.fn().mockResolvedValue({
        flowLinks: overrides.revenueFlowRows,
        revenueRows: overrides.revenueRows || [],
      }),
    });
  }
  const service = new CoreFunnelDashboardService({
    metricReader, dataSource, revenueReader, crossFunnelReader: null, now: () => new Date('2026-04-30T12:00:00.000Z'),
  } as any);

  return { dataSource, metricReader, revenueReader, service };
}

describe('CoreFunnelDashboardService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.paymentRecord.findMany.mockResolvedValue([]);
    mockPrisma.paymentRefund.findMany.mockResolvedValue([]);
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([]);
    mockPrisma.attributedConversion.findMany.mockResolvedValue([]);
    mockPrisma.telegramDailyAggregate.findMany.mockResolvedValue([]);
    mockPrisma.telegramInboundEvent.findMany.mockResolvedValue([]);
    mockPrisma.telegramInboundEvent.groupBy.mockResolvedValue([]);
  });

  it('returns the canonical funnel order: spend, intentSignals, audience, payments', async () => {
    const { service } = createService({
      metricRows: [
        { date: '2026-04-01', source: 'meta', spend: 100, linkClicks: 5, intentSignals: 2, instagramProfileVisits: 3 },
      ],
      audienceSnapshots: [
        { date: '2026-04-01', source: 'instagram', cumulativeValue: null, deltaValue: 4 },
      ],
      revenueRows: [
        { date: '2026-04-01', source: 'stripe', value: 200 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-02' });

    expect(result.stages.map((stage) => stage.key)).toEqual(['spend', 'intentSignals', 'audience', 'payments']);
  });

  it('reads selected social and Telegram audience data through the shared readers', async () => {
    const source = (provider: 'instagram' | 'telegram', selectionId: string, sourceId: string) => ({
      provider, selectionId, sourceId, sourceName: sourceId, providerLabel: provider,
      status: 'CONNECTED', isSelected: true, lastSyncedAt: null, metadata: null,
    });
    const instagram = source('instagram', 'audience-1', 'ig-1');
    const telegram = source('telegram', 'telegram-1', 'tg-1');
    const date = '2026-04-01';
    const socialSources = jest.spyOn(SocialAudienceService.prototype, 'getSelectedSourceMetadata').mockResolvedValue([instagram]);
    const socialRows = jest.spyOn(SocialAudienceService.prototype, 'getDailyAudienceRows').mockResolvedValue([
      { ...instagram, date, audienceCountEndOfDay: 101, netNewAudience: 1, newAudience: 10, audienceLoss: 9 },
    ]);
    const telegramSources = jest.spyOn(TelegramTrackingService.prototype, 'getAudienceSourceMetadata').mockResolvedValue([telegram]);
    const telegramRows = jest.spyOn(TelegramTrackingService.prototype, 'getDailyAudienceRows').mockResolvedValue([
      { ...telegram, date, audienceCountEndOfDay: 200, netNewAudience: 9 },
    ]);
    const dataSource = new PrismaCoreFunnelDataSource();
    try {
      const result = await dataSource.loadAudienceSnapshots(scope, { start: date, end: date }, {
        audienceProviders: ['instagram', 'telegram'],
        audienceSourceIds: ['audience-1', 'telegram-1'],
      });
      expect(result.filter((row) => row.date === date)).toEqual([
        expect.objectContaining({ sourceKey: 'instagram:ig-1', cumulativeValue: 101, deltaValue: 1, newAudience: 10, audienceLoss: 9 }),
        expect.objectContaining({ sourceKey: 'telegram:tg-1', cumulativeValue: 200, deltaValue: 9 }),
      ]);
      expect(socialRows).toHaveBeenCalledWith(scope, { dateFrom: date, dateTo: date, allowReadMaintenance: false, sourceConnectionIds: ['audience-1'] });
      expect(telegramRows).toHaveBeenCalledWith(scope, { dateFrom: date, dateTo: date, chatConnectionIds: ['telegram-1'] });
    } finally {
      [socialSources, socialRows, telegramSources, telegramRows].forEach((spy) => spy.mockRestore());
    }
  });

  it('counts workspace bot-start aggregates once', async () => {
    mockPrisma.telegramDailyAggregate.groupBy.mockResolvedValue([
      { date: new Date('2026-04-01T00:00:00.000Z'), dimensionKey: 'all', _sum: { metricValue: 7 } },
      { date: new Date('2026-04-01T00:00:00.000Z'), dimensionKey: 'chat:1', _sum: { metricValue: 4 } },
    ]);
    const dataSource = new PrismaCoreFunnelDataSource();
    await expect(dataSource.loadIntentAggregates(scope, { start: '2026-04-01', end: '2026-04-30' })).resolves.toEqual([
      { date: '2026-04-01', source: 'telegram_bot_started', metric: 'telegram_bot_started', value: 7 },
    ]);
    expect(mockPrisma.telegramDailyAggregate.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ ...scope, metricKey: 'BOT_STARTS' }),
    }));
  });

  it('hides the intentSignals stage when no lead or intent data exists', async () => {
    const { service } = createService({
      hasAdIntegrations: true,
      metricRows: [
        { date: '2026-04-01', source: 'google', spend: 100, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-02' });

    expect(result.stages.map((stage) => stage.key)).toEqual(['spend']);
  });

  it('uses audience growth deltas instead of cumulative audience totals', async () => {
    const { service } = createService({
      audienceSnapshots: [
        { date: '2026-03-31', source: 'instagram', cumulativeValue: 100, deltaValue: null },
        { date: '2026-04-01', source: 'instagram', cumulativeValue: 340, deltaValue: null },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });
    const audienceStage = result.stages.find((stage) => stage.key === 'audience');

    expect(audienceStage).toEqual(expect.objectContaining({ value: 240 }));
    expect(audienceStage?.value).not.toBe(340);
  });

  it('sums cumulative audience growth per source instance without mixing provider baselines', async () => {
    const { service } = createService({
      audienceSnapshots: [
        { date: '2026-03-31', source: 'instagram', sourceKey: 'instagram:ig-1', cumulativeValue: 100, deltaValue: null },
        { date: '2026-04-01', source: 'instagram', sourceKey: 'instagram:ig-1', cumulativeValue: 120, deltaValue: null },
        { date: '2026-03-31', source: 'instagram', sourceKey: 'instagram:ig-2', cumulativeValue: 50, deltaValue: null },
        { date: '2026-04-01', source: 'instagram', sourceKey: 'instagram:ig-2', cumulativeValue: 80, deltaValue: null },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });
    const audienceStage = result.stages.find((stage) => stage.key === 'audience');

    expect(audienceStage).toEqual(expect.objectContaining({
      value: 50,
      breakdown: [{ source: 'instagram', value: 50 }],
    }));
    expect(result.timeseries.find((point) => point.date === '2026-04-01')).toEqual(expect.objectContaining({ audience: 50 }));
  });

  it('loads payments through the canonical revenue reader', async () => {
    const { revenueReader, service } = createService({
      currency: 'EUR',
      hasPaymentIntegrations: true,
      revenueRows: [
        { date: '2026-04-01', source: 'stripe', value: 180 },
        { date: '2026-03-31', source: 'stripe', value: 90 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });

    expect(revenueReader.loadDailyRevenue).toHaveBeenCalledWith(scope, {
      range: { start: '2026-03-31', end: '2026-04-01' },
      targetCurrency: 'EUR',
      timezone: 'UTC',
    });
    expect(result.stages.find((stage) => stage.key === 'payments')).toEqual(expect.objectContaining({
      value: 180,
      previousValue: 90,
      breakdown: [{ source: 'stripe', value: 180 }],
    }));
  });

  it('filters attributed purchase revenue with both slug and database payment provider values', async () => {
    mockPrisma.paymentRecord.findMany.mockResolvedValue([
      { provider: 'stripe', externalPaymentId: 'purchase-1', amount: 120, currency: 'USD', occurredAt: new Date('2026-04-01T12:00:00.000Z') },
      { provider: 'stripe', externalPaymentId: 'purchase-2', amount: 80, currency: 'USD', occurredAt: new Date('2026-04-01T13:00:00.000Z') },
    ]);
    mockPrisma.adPulsePurchase.findMany.mockResolvedValue([
      {
        provider: 'STRIPE',
        externalId: 'purchase-1',
        amount: 120,
        currency: 'USD',
        occurredAt: new Date('2026-04-01T12:00:00.000Z'),
        attributedTouch: null,
        attributionCredits: [],
      },
    ]);
    mockPrisma.attributedConversion.findMany.mockResolvedValue([
      {
        source: 'meta',
        conversionTime: new Date('2026-04-01T13:00:00.000Z'),
        currency: 'USD',
        revenueAmount: 80,
        conversionEvent: {
          purchase: {
            provider: 'STRIPE',
            externalId: 'purchase-2',
          },
        },
      },
    ]);
    const reader = new PaymentRevenueReader({ getRates: jest.fn().mockResolvedValue(new Map()) });

    const result = await reader.loadDailyRevenueWithFlowLinks(scope, {
      paymentProviders: ['stripe'],
      range: { start: '2026-04-01', end: '2026-04-01' },
      targetCurrency: 'USD',
    });

    expect(mockPrisma.adPulsePurchase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        provider: { in: ['stripe', 'STRIPE'] },
        externalId: expect.any(Object),
      }),
    }));
    expect(mockPrisma.attributedConversion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace-1',
        conversionEvent: { purchase: expect.objectContaining({ provider: { in: ['stripe', 'STRIPE'] } }) },
      }),
    }));
    expect(result.revenueRows.map(({ exact: _exact, ...row }) => row)).toEqual([
      { date: '2026-04-01', source: 'stripe:not_attributed', value: 120 },
      { date: '2026-04-01', source: 'stripe', value: 80 },
    ]);
  });

  it('keeps attributed and not-attributed provider payment buckets separate', async () => {
    const { service } = createService({
      revenueRows: [
        { date: '2026-04-01', source: 'stripe', value: 120 },
        { date: '2026-04-01', source: 'stripe:not_attributed', value: 80 },
        { date: '2026-04-01', source: 'paddle', value: 40 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });

    expect(result.stages.find((stage) => stage.key === 'payments')).toEqual(expect.objectContaining({
      value: 240,
      breakdown: [
        { source: 'stripe', value: 120 },
        { source: 'stripe:not_attributed', value: 80 },
        { source: 'paddle', value: 40 },
      ],
    }));
  });

  it('returns sparse payment flow links when the revenue reader provides attribution sources', async () => {
    const { service } = createService({
      revenueRows: [
        { date: '2026-04-01', source: 'stripe', value: 120 },
        { date: '2026-04-01', source: 'stripe:not_attributed', value: 80 },
        { date: '2026-03-31', source: 'stripe', value: 40 },
      ],
      revenueFlowRows: [
        { date: '2026-04-01', source: 'meta', target: 'stripe', value: 120 },
        { date: '2026-04-01', source: 'not_attributed', target: 'stripe:not_attributed', value: 80 },
        { date: '2026-03-31', source: 'google', target: 'stripe', value: 40 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });

    expect(result.flowLinks).toEqual([
      { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe', value: 120 },
      { sourceStage: 'audience', targetStage: 'payments', source: 'not_attributed', target: 'stripe:not_attributed', value: 80 },
    ]);
  });

  it('includes a directional audience payback signal in the core funnel response', async () => {
    const metricRows = Array.from({ length: 16 }, (_, index) => ({
      date: `2026-04-${String(index + 1).padStart(2, '0')}`,
      source: 'meta',
      spend: 20,
      linkClicks: 0,
      intentSignals: 0,
      instagramProfileVisits: 0,
    }));
    const audienceSnapshots = Array.from({ length: 16 }, (_, index) => ({
      date: `2026-04-${String(index + 1).padStart(2, '0')}`,
      source: 'instagram',
      cumulativeValue: null,
      deltaValue: index < 4 ? 10 : 0,
    }));
    const revenueRows = Array.from({ length: 4 }, (_, index) => ({
      date: `2026-04-${String(index + 8).padStart(2, '0')}`,
      source: 'stripe',
      value: 90,
    }));
    const { service } = createService({ metricRows, audienceSnapshots, revenueRows });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-16' });

    expect(result.paybackSignal).toEqual(expect.objectContaining({
      paybackStatus: 'visible_after_growth',
      explanation: 'Audience growth was followed by stronger payment activity 7 days later.',
      confidence: 'weak',
      metrics: expect.objectContaining({
        costPerNewAudienceMember: 8,
        directionalRevenuePerAudienceMember: 9,
        delayedPaymentSignal: expect.objectContaining({ lagDays: 7 }),
      }),
      missingData: expect.arrayContaining(['Acquisitions and losses include estimates from net movement.']),
    }));

    const weeklyResult = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-16', groupBy: 'week' });

    expect(weeklyResult.paybackSignal).toEqual(expect.objectContaining({
      paybackStatus: 'visible_after_growth',
      explanation: 'Audience growth was followed by stronger payment activity 7 days later.',
      metrics: expect.objectContaining({
        delayedPaymentSignal: expect.objectContaining({ lagDays: 7 }),
      }),
    }));
  });

  it('does not use comparison-period audience data as current payback evidence', async () => {
    const { service } = createService({
      metricRows: [
        { date: '2026-04-01', source: 'meta', spend: 100, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
      ],
      audienceSnapshots: [
        { date: '2026-03-31', source: 'instagram', cumulativeValue: null, deltaValue: 10 },
      ],
      revenueRows: [
        { date: '2026-04-01', source: 'stripe', value: 120 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });

    expect(result.stages.find((stage) => stage.key === 'audience')).toEqual(expect.objectContaining({ previousValue: 10 }));
    expect(result.paybackSignal).toEqual(expect.objectContaining({
      paybackStatus: 'not_enough_data',
      missingData: expect.arrayContaining(['Audience movement data is missing for this range.']),
    }));
  });

  it('calculates previous-period comparison with the same duration', async () => {
    const { service } = createService({
      metricRows: [
        { date: '2026-04-01', source: 'meta', spend: 100, linkClicks: 1, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-03-31', source: 'meta', spend: 50, linkClicks: 1, intentSignals: 0, instagramProfileVisits: 0 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });

    expect(result.comparisonRange).toEqual({ start: '2026-03-31', end: '2026-03-31' });
    expect(result.stages.find((stage) => stage.key === 'spend')).toEqual(expect.objectContaining({
      previousValue: 50,
      changePercent: 100,
    }));
  });

  it('compares a longer previous-day report with the previous period of the same length', async () => {
    const { service } = createService({
      metricRows: [
        { date: '2026-04-10', source: 'meta', spend: 100, linkClicks: 1, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-04-11', source: 'meta', spend: 200, linkClicks: 2, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-04-09', source: 'meta', spend: 50, linkClicks: 1, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-04-08', source: 'meta', spend: 70, linkClicks: 1, intentSignals: 0, instagramProfileVisits: 0 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-10', endDate: '2026-04-11', comparisonMode: 'previousDay' });

    expect(result.comparisonRange).toEqual({ start: '2026-04-08', end: '2026-04-09' });
    expect(result.stages.find((stage) => stage.key === 'spend')).toEqual(expect.objectContaining({
      value: 300,
      previousValue: 120,
      changePercent: 150,
    }));
    expect(result.comparisonTimeseries).toEqual([
      { date: '2026-04-08', spend: 70, intentSignals: 1, audience: null, payments: 0, netCashPerIntentSignal: null },
      { date: '2026-04-09', spend: 50, intentSignals: 1, audience: null, payments: 0, netCashPerIntentSignal: null },
    ]);
  });

  it('compares one day with the day before', async () => {
    const { metricReader, service } = createService({
      metricRows: [
        { date: '2026-04-01', source: 'meta', spend: 100, linkClicks: 1, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-04-02', source: 'meta', spend: 200, linkClicks: 2, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-04-03', source: 'meta', spend: 300, linkClicks: 3, intentSignals: 0, instagramProfileVisits: 0 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-03', endDate: '2026-04-03', comparisonMode: 'previousDay' });

    expect(metricReader.loadMetricAggregates).toHaveBeenCalledWith(scope, { start: '2026-04-02', end: '2026-04-02' }, undefined, {
      allowReadMaintenance: undefined,
      createConfigIfMissing: undefined,
    });
    expect(result.stages.find((stage) => stage.key === 'spend')).toEqual(expect.objectContaining({
      value: 300,
      previousValue: 200,
    }));
  });

  it('reads each period separately so a 31-day range stays within the ad report limit', async () => {
    const { metricReader, revenueReader, service } = createService({
      metricRows: [
        { date: '2026-03-31', source: 'meta', spend: 40, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-04-01', source: 'meta', spend: 10, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-05-01', source: 'meta', spend: 30, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-05-01' });

    expect(metricReader.loadMetricAggregates.mock.calls.map(([, range]) => range)).toEqual([
      { start: '2026-04-01', end: '2026-05-01' },
      { start: '2026-03-01', end: '2026-03-31' },
    ]);
    expect(revenueReader.loadDailyRevenue).toHaveBeenCalledTimes(1);
    expect(result.stages[0]).toEqual(expect.objectContaining({ value: 40, previousValue: 40 }));
    expect(result.timeseries).toHaveLength(31);
    expect(result.comparisonTimeseries).toHaveLength(31);
  });

  it('returns no comparison figures when comparison is disabled', async () => {
    const { metricReader, revenueReader, service } = createService({
      hasPaymentIntegrations: true,
      metricRows: [
        { date: '2026-03-31', source: 'meta', spend: 50, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-04-01', source: 'meta', spend: 100, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
      ],
      revenueRows: [{ date: '2026-04-01', source: 'stripe', value: 80 }],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-05-01', comparisonMode: 'none' });

    expect(metricReader.loadMetricAggregates).toHaveBeenCalledTimes(1);
    expect(revenueReader.loadDailyRevenue).toHaveBeenCalledWith(scope, expect.objectContaining({
      range: { start: '2026-04-01', end: '2026-05-01' },
    }));
    expect(result.comparisonRange).toBeNull();
    expect(result.comparisonTimeseries).toEqual([]);
    expect(result.insights).toEqual([]);
    expect(result.stages.map(({ key, value, previousValue, changePercent }) => ({ key, value, previousValue, changePercent }))).toEqual([
      { key: 'spend', value: 100, previousValue: null, changePercent: null },
      { key: 'payments', value: 80, previousValue: null, changePercent: null },
    ]);
  });

  it('fills delivery gaps while leaving unobserved audience movement unavailable', async () => {
    const { service } = createService({
      metricRows: [
        { date: '2026-04-02', source: 'linkedin', spend: 70, linkClicks: 7, intentSignals: 0, instagramProfileVisits: 0 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-03', groupBy: 'day' });

    expect(result.timeseries).toEqual([
      { date: '2026-04-01', spend: 0, intentSignals: 0, audience: null, payments: 0, netCashPerIntentSignal: null },
      { date: '2026-04-02', spend: 70, intentSignals: 7, audience: null, payments: 0, netCashPerIntentSignal: null },
      { date: '2026-04-03', spend: 0, intentSignals: 0, audience: null, payments: 0, netCashPerIntentSignal: null },
    ]);
  });

  it('returns unavailable ratios with zero denominators', async () => {
    const { service } = createService({
      metricRows: [
        { date: '2026-04-01', source: 'reddit', spend: 100, linkClicks: 0, intentSignals: 0, instagramProfileVisits: 0 },
      ],
      revenueRows: [
        { date: '2026-04-01', source: 'stripe', value: 200 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });

    expect(result.ratios).toMatchObject({ cashToSpend: 2, costPerIntentSignal: null, netCashPerIntentSignal: null });
  });

  it('generates diagnostic insights for funnel direction changes', async () => {
    const { service } = createService({
      metricRows: [
        { date: '2026-04-01', source: 'meta', spend: 200, linkClicks: 5, intentSignals: 0, instagramProfileVisits: 0 },
        { date: '2026-03-31', source: 'meta', spend: 100, linkClicks: 10, intentSignals: 0, instagramProfileVisits: 0 },
      ],
      revenueRows: [
        { date: '2026-04-01', source: 'stripe', value: 300 },
        { date: '2026-03-31', source: 'stripe', value: 100 },
      ],
    });

    const result = await service.getDashboard(scope, { startDate: '2026-04-01', endDate: '2026-04-01' });

    expect(result.insights).toEqual(expect.arrayContaining([
      { type: 'warning', message: 'Spend increased but intent signals did not increase.' },
      { type: 'positive', message: 'Payments grew faster than spend.' },
      { type: 'positive', message: 'Net cash per unit of ad spend improved.' },
    ]));
  });
});
