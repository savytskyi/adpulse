/**
 * Records what callers of ReportingService see: answers, error text, log order and saved rows.
 * It uses public methods only, so it does not depend on how the reporting code is arranged.
 */
const delegate = () => ({
  findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), createMany: jest.fn(),
  update: jest.fn(), updateMany: jest.fn(), upsert: jest.fn(), groupBy: jest.fn(),
});
const mockPrisma: Record<string, any> = {
  $transaction: jest.fn(), $queryRaw: jest.fn(), $executeRaw: jest.fn(),
  user: delegate(), workspace: delegate(), notificationChannel: delegate(), reportConfig: delegate(), adAccount: delegate(),
  reportRun: delegate(), platformConnection: delegate(), paymentRecord: delegate(), adPulsePurchase: delegate(),
  attributedConversion: delegate(),
};
const mockProvider = jest.fn();
const mockLog = jest.fn();
const mockInsights = jest.fn();
const mockPayments = jest.fn();
const mockCredits = jest.fn();

jest.mock('../../../lib/database', () => ({ __esModule: true, default: mockPrisma }));
jest.mock('../../../lib/logger', () => ({
  logger: Object.fromEntries(['debug', 'info', 'warn', 'error'].map((level) => [level, (event: string) => mockLog(`${level}:${event}`)])),
}));
jest.mock('../../../modules/adPulse/providers', () => ({
  getAdsProvider: mockProvider,
  isProviderReconnectError: (error: { reconnect?: boolean }) => Boolean(error?.reconnect),
}));
jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({ adPulseEventStoreService: { recordEvents: jest.fn().mockResolvedValue([]) } }));
jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({ assertActiveWorkspaceSubscription: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../../modules/adPulse/insights/service', () => ({ InsightsService: jest.fn(() => ({ getDailyInsights: mockInsights })) }));
jest.mock('../../../modules/adPulse/payments/paymentReportingService', () => ({ paymentReportingService: { getPaymentsReport: mockPayments } }));
jest.mock('../../../modules/adPulse/reportMessages/audienceChannelDelivery', () => ({ loadAudienceChannelDeliveryRows: jest.fn().mockResolvedValue([]) }));
jest.mock('../../../modules/adPulse/reportData/attributedRevenue', () => ({
  ...jest.requireActual('../../../modules/adPulse/reportData/attributedRevenue'),
  loadAttributedRevenueCredits: mockCredits,
}));

import { assertActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';
import { ReportingService } from '../../../modules/adPulse/reporting/reportingService';

const scope = { userId: 'user-1', workspaceId: 'workspace-1' };
const day = '2026-04-10';
const range = { startDate: '2026-04-09', endDate: day };

function account(id: string, platform: 'GOOGLE' | 'META', currency: string | null, status = 'CONNECTED') {
  return {
    id: `row-${id}`, userId: scope.userId, workspaceId: scope.workspaceId, externalAccountId: id, name: `Account ${id}`, currency, timezone: 'UTC',
    metadata: null, isSelected: true, status: 'ACTIVE',
    platformConnection: {
      id: `connection-${id}`, workspaceId: scope.workspaceId, userId: scope.userId, platform, status, metadata: { source: 'live' },
      credentialRevision: 0, encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: new Date('2099-01-01T00:00:00Z'),
    },
  };
}

function campaign(platform: string, accountId: string, spend: number, extra = {}) {
  return {
    platform, accountId, accountName: `Account ${accountId}`, campaignId: `campaign-${accountId}`, campaignName: `Campaign ${accountId}`,
    status: 'ENABLED', spend, impressions: 1000, clicks: 40, ctr: 4, cpc: spend / 40, cpm: spend, conversions: 4, cpa: spend / 4,
    instagramFollows: null, costPerInstagramFollow: null, instagramProfileVisits: null, costPerInstagramProfileVisit: null,
    revenue: 999, roas: 9, deltas: {}, ...extra,
  };
}

function provider(platform: 'google' | 'meta') {
  const accountId = platform === 'google' ? 'g1' : 'm1';
  const spendOn = (date: string) => (platform === 'google' ? 20 : 50) + Number(date.slice(-2));
  const days = ({ start, end }: { start: string; end: string }) => {
    const result: string[] = [];
    for (let at = Date.parse(start); at <= Date.parse(end); at += 86_400_000) result.push(new Date(at).toISOString().slice(0, 10));
    return result;
  };
  return {
    fetchCampaignInsightsTimeline: jest.fn(async (_context, _account, dates) => days(dates).map((date) => ({
      date, rows: [campaign(platform, accountId, spendOn(date))],
    }))),
    fetchPerformanceRowsTimeline: jest.fn(async (_context, _account, dates) => days(dates).map((date) => ({
      date, rows: ['campaign', 'ad'].map((entityLevel) => ({
        ...campaign(platform, accountId, spendOn(date)), entityLevel, entityId: `${entityLevel}-${accountId}`, entityName: `${entityLevel} ${accountId}`,
        adsetId: null, adsetName: null, adId: entityLevel === 'ad' ? `ad-${accountId}` : null, adName: null, reach: null, frequency: null,
      })),
    }))),
    fetchConversionBreakdown: jest.fn(async () => ({
      availability: 'full', completeness: 'complete', notes: [], rows: [{
        platform, accountId, accountName: `Account ${accountId}`, campaignId: `campaign-${accountId}`, campaignName: `Campaign ${accountId}`, status: 'ENABLED',
        conversionKey: 'purchase', conversionLabel: 'Purchase', sourceLabel: null, count: 4, value: 30, availability: 'full',
      }],
    })),
    supportsHourlyBreakdown: () => platform === 'google',
    fetchCampaignInsightsHourly: jest.fn(async () => [{ date: day, dayOfWeek: 5, hour: 9, rows: [campaign(platform, accountId, 12)] }]),
  };
}

const config = {
  id: 'config-1', ...scope, timezone: 'UTC', reportPeriod: 'YESTERDAY', comparisonMode: 'PREVIOUS_PERIOD', deliveryCadence: 'DAILY',
  includedPlatforms: [], includedAccountIds: [], deliveryChannels: ['EMAIL'], funnelType: 'audience', primaryKpi: 'new_followers',
};

const views = {
  trend: 'getReportTrend',
  summary: 'getReportSummary',
  distribution: 'getReportDistribution',
  breakdown: 'getReportBreakdown',
  conversionBreakdown: 'getReportConversionBreakdown',
  hourly: 'getReportHourly',
} as const;
const viewNames = Object.keys(views) as Array<keyof typeof views>;

describe('ReportingService facade', () => {
  let providers: Record<string, ReturnType<typeof provider>>;
  let email: { sendAdPulseReportEmail: jest.Mock; sendAdPulseReportTestEmail: jest.Mock; ensureConfigured: jest.Mock };
  let alerts: { runForGeneratedSnapshot: jest.Mock };
  let fx: { getRates: jest.Mock };
  let service: ReportingService;
  const read = (view: keyof typeof views, input: Record<string, unknown> = {}) => service[views[view]](scope, { ...range, ...input } as never);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'] });
    providers = { google: provider('google'), meta: provider('meta') };
    mockProvider.mockImplementation((platform: string) => providers[platform]);
    mockPrisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) => run(mockPrisma));
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockPrisma.workspace.findFirst.mockResolvedValue({ id: scope.workspaceId, ownerUserId: scope.userId });
    mockPrisma.user.findUnique.mockResolvedValue({ id: scope.userId, email: 'owner@example.com', preferredCurrency: 'EUR' });
    mockPrisma.notificationChannel.findMany.mockResolvedValue([{ type: 'EMAIL', status: 'CONNECTED', address: 'owner@example.com' }]);
    mockPrisma.notificationChannel.findUnique.mockResolvedValue({ type: 'EMAIL', status: 'CONNECTED', address: 'owner@example.com' });
    for (const method of ['findFirst', 'findUnique', 'upsert']) mockPrisma.reportConfig[method].mockResolvedValue(config);
    mockPrisma.reportConfig.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.adAccount.findMany.mockResolvedValue([account('g1', 'GOOGLE', 'EUR'), account('m1', 'META', 'USD')]);
    mockPrisma.platformConnection.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.reportRun.findMany.mockResolvedValue([]);
    mockPrisma.reportRun.create.mockResolvedValue({ id: 'run-1', createdAt: new Date('2026-04-11T12:00:00Z') });
    mockPrisma.reportRun.update.mockResolvedValue({});
    mockCredits.mockResolvedValue({
      available: true, warnings: [], credits: [
        { date: day, platform: 'google', accountId: 'g1', campaignId: 'campaign-g1', adId: null, hour: 9, revenue: 80 },
        { date: day, platform: null, accountId: null, campaignId: null, adId: null, hour: 9, revenue: 15 },
      ],
    });
    mockInsights.mockResolvedValue({ insights: [], anomalies: [], summary: 'Steady.', provenance: { currency: 'EUR', timezone: 'UTC', completeness: 'complete', warnings: [], accountScopeKeys: [] } });
    mockPayments.mockImplementation(async (_scope, input) => ({
      startDate: input.startDate, endDate: input.endDate, timezone: 'UTC', currency: 'EUR', insights: [], providerBreakdown: [], sourceBreakdown: [],
      availability: { state: 'complete', data: 'available', configuredCount: 1, connectedCount: 1, measuredMovements: 2, excludedMovements: 0, uncoveredProviders: [] },
      comparison: null, comparisonAvailability: null,
      summary: { grossReceived: 100, netReceived: 80, paymentCount: 1, refundCount: 1, refunds: 20, exact: { grossReceived: '100', refunds: '20', netReceived: '80' } },
    }));
    email = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true), sendAdPulseReportTestEmail: jest.fn().mockResolvedValue(true), ensureConfigured: jest.fn() };
    alerts = { runForGeneratedSnapshot: jest.fn().mockResolvedValue(undefined) };
    fx = {
      getRates: jest.fn(async (lookups: Array<{ date: string; baseCurrency: string; quoteCurrency: string }>) => new Map(
        lookups.map(({ date, baseCurrency, quoteCurrency }) => [`${date}:${baseCurrency}:${quoteCurrency}`, baseCurrency === quoteCurrency ? 1 : 0.5]),
      )),
    };
    service = new ReportingService({} as never, email as never, fx as never, {} as never, alerts as never);
  });

  it.each(viewNames)('answers the %s view', async (view) => {
    const response = await read(view, { includeComparison: true });

    expect(response).toMatchSnapshot('response');
    expect(mockLog.mock.calls.flat()).toMatchSnapshot('log');
    expect({
      campaign: providers.meta.fetchCampaignInsightsTimeline.mock.calls.map((call) => call.slice(1)),
      performance: providers.meta.fetchPerformanceRowsTimeline.mock.calls.length,
      conversions: providers.meta.fetchConversionBreakdown.mock.calls.length,
      hourly: providers.google.fetchCampaignInsightsHourly.mock.calls.length,
      credits: mockCredits.mock.calls.map(([{ fxRateService, ...input }]) => ({ ...input, sharedRates: fxRateService === fx })),
      accounts: mockPrisma.adAccount.findMany.mock.calls,
    }).toMatchSnapshot('reads');
  });

  it.each(viewNames)('narrows the %s view to one account', async (view) => {
    expect(await read(view, { platform: 'google', accountId: 'g1', status: 'enabled', attributionModel: 'linear' })).toMatchSnapshot();
    expect(providers.meta.fetchCampaignInsightsTimeline).not.toHaveBeenCalled();
  });

  it.each(viewNames)('reports accounts that the %s view cannot read', async (view) => {
    mockPrisma.adAccount.findMany.mockResolvedValue([account('g1', 'GOOGLE', 'EUR'), account('m1', 'META', 'USD', 'RECONNECT_REQUIRED')]);
    const response = await read(view) as { warnings?: unknown; provenance: { completeness: string } };
    expect([response.warnings, response.provenance.completeness]).toMatchSnapshot();
  });

  it.each(viewNames)('keeps the error text and the order of checks for the %s view', async (view) => {
    const message = (input?: Record<string, unknown>) => read(view, input).then(() => 'answered', (error: Error) => error.message);
    const results: Record<string, string> = {};
    results.badRange = await message({ startDate: day, endDate: '2026-04-01' });
    results.unknownAccount = await message({ platform: 'google', accountId: 'missing' });
    mockPrisma.adAccount.findMany.mockResolvedValue([account('g1', 'GOOGLE', null)]);
    results.unknownCurrency = await message();
    mockPrisma.adAccount.findMany.mockResolvedValue([account('g1', 'GOOGLE', 'EUR', 'RECONNECT_REQUIRED')]);
    results.reconnect = await message();
    mockPrisma.adAccount.findMany.mockResolvedValue([]);
    results.noAccounts = await message();
    mockPrisma.adAccount.findMany.mockClear();
    results.badRangeWithoutAccounts = await message({ startDate: day, endDate: '2026-04-01' });
    expect(mockPrisma.adAccount.findMany).not.toHaveBeenCalled();
    jest.mocked(assertActiveWorkspaceSubscription).mockRejectedValueOnce(new Error('Subscription required'));
    mockPrisma.reportConfig.findUnique.mockClear();
    results.subscription = await message({ startDate: day, endDate: '2026-04-01' });
    expect(mockPrisma.reportConfig.findUnique).not.toHaveBeenCalled();
    expect(results).toMatchSnapshot();
  });

  it.each(viewNames)('leaves stored state alone when the %s view may not maintain it', async (view) => {
    const reconnect = Object.assign(new Error('expired'), { reconnect: true });
    providers.meta.supportsHourlyBreakdown = () => true;
    for (const name of ['fetchCampaignInsightsTimeline', 'fetchPerformanceRowsTimeline', 'fetchConversionBreakdown', 'fetchCampaignInsightsHourly'] as const) {
      (providers.meta[name] as jest.Mock).mockRejectedValue(reconnect);
    }
    const response = await read(view, { allowReadMaintenance: false, createConfigIfMissing: false }) as { warnings?: unknown };
    expect(response.warnings).toMatchSnapshot();
    expect(mockPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
    await read(view);
    expect(mockPrisma.platformConnection.updateMany).toHaveBeenCalled();
  });

  it('shares daily spend with audience reporting', async () => {
    expect(await service.getDailySpendRows(scope, range)).toMatchSnapshot();
  });

  it.each([
    ['previews', false, range],
    ['delivers', true, range],
    ['sends the default report', true, undefined],
  ])('%s and saves a report', async (_label, deliver, input) => {
    const report = await service.generateReport(scope, deliver, input);

    expect(report).toMatchSnapshot('report');
    expect(mockPrisma.reportRun.create.mock.calls).toMatchSnapshot('created run');
    expect(mockPrisma.reportRun.update.mock.calls).toMatchSnapshot('updates');
    expect(email.sendAdPulseReportEmail.mock.calls.map(([message]) => ({ ...message, html: message.html.length }))).toMatchSnapshot('email');
    expect(alerts.runForGeneratedSnapshot.mock.calls).toMatchSnapshot('alerts');
    expect(mockLog.mock.calls.flat()).toMatchSnapshot('log');
  });

  it('marks the run as failed when its only channel fails', async () => {
    email.sendAdPulseReportEmail.mockRejectedValue(new Error('SMTP down'));
    await expect(service.generateReport(scope, true, range)).rejects.toMatchObject({ message: 'SMTP down', deliveredChannels: [] });
    expect(mockPrisma.reportRun.update.mock.calls.at(-1)[0].data).toMatchObject({ status: 'FAILED' });
    expect(alerts.runForGeneratedSnapshot).not.toHaveBeenCalled();
  });

  it('marks the run as failed when the brief cannot be built', async () => {
    mockInsights.mockRejectedValue(new Error('No insights'));
    await expect(service.generateReport(scope, true, range)).rejects.toThrow('No insights');
    expect(mockPrisma.reportRun.update.mock.calls).toHaveLength(1);
    expect(mockPrisma.reportRun.update.mock.calls[0][0].data).toMatchObject({ status: 'FAILED' });
    expect(email.sendAdPulseReportEmail).not.toHaveBeenCalled();
  });

  it('does not save a report when no account answers', async () => {
    for (const { fetchCampaignInsightsTimeline } of Object.values(providers)) {
      fetchCampaignInsightsTimeline.mockRejectedValue(Object.assign(new Error('down'), { response: { status: 503 } }));
    }
    await expect(service.generateReport(scope, false, range)).rejects.toThrow('No ad account returned data for this report.');
    expect(mockPrisma.reportRun.create).not.toHaveBeenCalled();
  });
});
