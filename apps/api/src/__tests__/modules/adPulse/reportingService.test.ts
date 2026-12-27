import { refreshIfNeeded } from '../../../modules/adPulse/adAccounts/platformCredentialRefresh';
jest.mock('../../../lib/database', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn(),
  user: {
    findUnique: jest.fn(),
  },
  workspace: {
    findFirst: jest.fn(),
  },
  notificationChannel: {
    upsert: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  changeMarker: {
    findMany: jest.fn(),
  },
  reportConfig: {
    updateMany: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
  },
  scheduledReportDelivery: {
    createMany: jest.fn(),
    updateManyAndReturn: jest.fn(),
    updateMany: jest.fn(),
  },
  reportRun: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  fxRate: {
    findMany: jest.fn(),
    upsert: jest.fn(),
  },
  fxNonPublicationDate: {
    findMany: jest.fn(),
    createMany: jest.fn(),
  },
  paymentIntegration: {
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn(),
  },
  paymentRecord: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  paymentRefund: {
    findMany: jest.fn(),
  },
  adPulsePurchase: {
    findMany: jest.fn(),
  },
  platformConnection: {
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
  adPulseDailyAdMetric: { groupBy: jest.fn().mockResolvedValue([]) },
  reportCampaignRow: { groupBy: jest.fn().mockResolvedValue([]) },
  attributedConversion: {
    findMany: jest.fn(),
  },
  socialAudienceDailyMetric: {
    findMany: jest.fn(),
  },
  telegramDailyAggregate: {
    findMany: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/reportData/metricRowBackfillService', () => ({
  ReportMetricBackfillService: jest.fn().mockImplementation(() => ({
    backfillMissingMetricRows: jest.fn().mockResolvedValue({
      processedRuns: 0,
      backfilledRuns: 0,
      skippedRuns: 0,
      lowerLevelAccounts: 0,
      fallbackAccounts: 0,
    }),
  })),
}));

jest.mock('../../../modules/adPulse/providers', () => ({
  getAdsProvider: jest.fn(),
  isProviderReconnectError: jest.fn(() => false),
}));

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordEvents: jest.fn().mockResolvedValue([]),
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
  assertActiveWorkspaceSubscription: jest.fn().mockResolvedValue(undefined),
}));

import prisma from '../../../lib/database';
import { resolveAccountInterpretation } from '../../../modules/adPulse/adMetrics/accountInterpretation';
import {
  buildStoredDeliveryDecisionPayload,
  renderStoredDeliveryDecisionTelegram,
} from '../../../modules/adPulse/reportMessages/deliveryFormatting';
import { buildInsightsBrief } from '../../../modules/adPulse/insights/formatters';
import { buildGlobalRecommendation } from '../../../modules/adPulse/insights/globalRecommendation';
import { getAdsProvider, isProviderReconnectError } from '../../../modules/adPulse/providers';
import { adPulseEventStoreService } from '../../../modules/adPulse/events/eventStoreService';
import {
  buildEmailHtml,
  buildReportDetailsUrl,
  buildTelegramMessage,
  identifyIssues,
  ReportingService,
  resolveReportRanges,
  summarizeRows,
} from '../../../modules/adPulse/reporting/reportingService';
import * as reportDeliveryContent from '../../../modules/adPulse/reportMessages/reportDeliveryContent';
import { buildSpendCampaignSelectionId } from '../../../modules/adPulse/socialAudienceTypes';
import type { CampaignReportRow, ConversionBreakdownSummary, ReportDataWarning } from '../../../modules/adPulse/types';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedGetAdsProvider = getAdsProvider as jest.Mock;
const mockedIsProviderReconnectError = isProviderReconnectError as jest.Mock;
const mockedAdPulseEventStoreService = adPulseEventStoreService as jest.Mocked<typeof adPulseEventStoreService>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('ReportingService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalMockSetting = process.env.AD_PULSE_ALLOW_MOCK_DATA;

  function buildConnectedAccount(overrides: Partial<{
    id: string;
    externalAccountId: string;
    name: string;
    currency: string | null;
    timezone: string | null;
    platform: 'GOOGLE' | 'META' | 'TIKTOK' | 'LINKEDIN' | 'REDDIT';
    connectionId: string;
    tokenExpiresAt: Date | null;
  }> = {}) {
    return {
      id: overrides.id || 'account-1',
      userId: 'user-1',
      externalAccountId: overrides.externalAccountId || '1234567890',
      name: overrides.name || 'Google Ads 1234567890',
      currency: Object.prototype.hasOwnProperty.call(overrides, 'currency') ? overrides.currency : 'EUR',
      timezone: overrides.timezone || 'UTC',
      metadata: null,
      isSelected: true,
      status: 'ACTIVE',
      platformConnection: {
        credentialRevision: 0,
        id: overrides.connectionId || 'conn-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        platform: overrides.platform || 'GOOGLE',
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: Object.prototype.hasOwnProperty.call(overrides, 'tokenExpiresAt') ? overrides.tokenExpiresAt : new Date('2099-04-20T00:00:00.000Z'),
        metadata: null,
        status: 'CONNECTED',
      },
    } as any;
  }

  function buildGeneratedReportRow(overrides: Partial<CampaignReportRow> = {}): CampaignReportRow {
    return {
      platform: 'google',
      accountId: '1234567890',
      accountName: 'Google Ads 1234567890',
      campaignId: 'camp-1',
      campaignName: 'Investors',
      status: 'ENABLED',
      spend: 12,
      impressions: 100,
      clicks: 8,
      ctr: 8,
      cpc: 1.5,
      cpm: 120,
      conversions: 1,
      cpa: 12,
      instagramFollows: null,
      costPerInstagramFollow: null,
      instagramProfileVisits: null,
      costPerInstagramProfileVisit: null,
      revenue: 20,
      roas: 1.67,
      deltas: {},
      ...overrides,
    };
  }

  function buildEmptyConversionBreakdownSummary(overrides: Partial<ConversionBreakdownSummary> = {}): ConversionBreakdownSummary {
    return {
      totalConversions: 0,
      totalConversionValue: null,
      audienceGrowthMetric: null,
      breakdownAvailability: 'unavailable',
      breakdownNotes: [],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      rows: [],
      ...overrides,
    };
  }

  function mockLiveReportingConfig(overrides: Partial<Record<string, unknown>> = {}) {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    const config = {
      id: 'cfg-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      comparisonMode: 'PREVIOUS_PERIOD',
      ...overrides,
    } as any;
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(config);
    mockedPrisma.reportConfig.upsert.mockResolvedValue(config);
  }

  function buildFxRateService(rates: Record<string, number>) {
    return {
      getRates: jest.fn().mockImplementation(async (lookups: Array<{ date: string; baseCurrency: string; quoteCurrency: string }>) => new Map(
        lookups.map((lookup) => [`${lookup.date}:${lookup.baseCurrency}:${lookup.quoteCurrency}`, rates[`${lookup.date}:${lookup.baseCurrency}:${lookup.quoteCurrency}`] || 1]),
      )),
    };
  }

  function createStoredDecisionInsight(overrides: Record<string, unknown> = {}): any {
    return {
      id: 'insight-brand-search',
      type: 'stable_performance',
      severity: 'low',
      score: 62,
      confidence: 0.72,
      priorityGroup: 'watch',
      decisionReadiness: 'directional',
      evidenceStrength: 'moderate',
      entityLevel: 'campaign',
      entityId: 'campaign-brand-search',
      entityName: 'Brand Search',
      entityLabel: 'campaign',
      accountId: 'account-1',
      action: 'Keep Brand Search steady and review again tomorrow.',
      whatHappened: 'Performance stayed close to baseline.',
      why: 'No major move stood out.',
      currency: 'EUR',
      metrics: {
        spend: { current: 80, baseline: 75, deltaPercentage: 6.7, comparison: 'previous_window' },
        clicks: { current: 90, baseline: 84, deltaPercentage: 7.1, comparison: 'previous_window' },
        conversions: { current: 5, baseline: 4, deltaPercentage: 25, comparison: 'previous_window' },
        cpa: { current: 16, baseline: 18.75, deltaPercentage: -14.7, comparison: 'previous_window' },
        roas: { current: 2.1, baseline: 1.8, deltaPercentage: 16.7, comparison: 'previous_window' },
      },
      ...overrides,
    };
  }

  function createStoredDecisionDeliveryWithInsights(insights: Array<Record<string, unknown>>, overrides: Record<string, unknown> = {}): any {
    return {
      summary: 'Delivery summary.',
      currency: 'EUR',
      reportSummary: {
        spend: 160,
        impressions: 12000,
        clicks: 180,
        ctr: 1.5,
        cpc: 0.89,
        conversions: 7,
        cpa: 22.86,
        revenue: 280,
        roas: 1.75,
      },
      comparisonSummary: {
        spend: 150,
        impressions: 11000,
        clicks: 170,
        ctr: 1.55,
        cpc: 0.88,
        conversions: 8,
        cpa: 18.75,
        revenue: 300,
        roas: 2,
      },
      insights,
      ...overrides,
    };
  }

  function createStoredDecisionDeliveryFromCore(insights: Array<Record<string, unknown>>, overrides: Record<string, unknown> = {}): any {
    const accountInsights = insights.filter((insight) => insight.entityLevel === 'account' || insight.entityLabel === 'account');
    const campaignInsights = insights.filter((insight) => insight.entityLevel !== 'account' && insight.entityLabel !== 'account');
    const interpretationInput = overrides.interpretation as Record<string, unknown> | undefined;
    const interpretation = interpretationInput ? resolveAccountInterpretation(interpretationInput) : undefined;

    return createStoredDecisionDeliveryWithInsights(insights, {
      summary: buildInsightsBrief(campaignInsights.length > 0 ? campaignInsights as any[] : insights as any[], { start: '2026-04-10', end: '2026-04-10' }, interpretation),
      globalRecommendation: buildGlobalRecommendation({
        hasFreshData: true,
        campaignInsights: campaignInsights as any[],
        accountInsights: accountInsights as any[],
      }),
      ...overrides,
    });
  }

  function buildStoredRun(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id: 'run-stored',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      reportConfigId: 'cfg-1',
      createdAt: new Date('2026-04-11T08:00:00.000Z'),
      isMock: false,
      summary: {
        spend: 160,
        revenue: 280,
        roas: 1.75,
        conversions: 7,
        impressions: 12000,
        clicks: 180,
        ctr: 1.5,
        cpc: 0.89,
        cpa: 22.86,
        currency: 'EUR',
      },
      message: 'Stored report drifted from later history.',
      deliveryChannels: ['TELEGRAM'],
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      comparisonStart: null,
      comparisonEnd: null,
      campaignRows: [
        {
          platform: 'META',
          accountId: 'acc-1',
          accountName: 'Growth',
          campaignId: 'camp-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
      ],
      metricRows: [],
      ...overrides,
    } as any;
  }

  function readRenderedDeliverySection(message: string, heading: string) {
    const section = message
      .split('\n\n')
      .find((block) => block.startsWith(`${heading}\n`));

    if (!section) {
      throw new Error(`Expected delivery section "${heading}" in message:\n${message}`);
    }

    return section;
  }

  function expectRenderedSectionMatchesDecision(
    message: string,
    decision: ReturnType<typeof buildStoredDeliveryDecisionPayload>,
    heading: string,
  ) {
    const expectedSection = decision.sections.find((section) => section.heading === heading);

    if (!expectedSection) {
      throw new Error(`Expected saved decision section "${heading}" to exist`);
    }

    const renderedSection = readRenderedDeliverySection(message, heading);

    expectedSection.lines.forEach((line) => {
      expect(renderedSection).toContain(line);
    });

    expectedSection.listItems?.forEach((item, index) => {
      expect(renderedSection).toContain(`${index + 1}. ${item}`);
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.$transaction.mockImplementation(((callback: (tx: typeof prisma) => unknown) => callback(prisma)) as typeof prisma.$transaction);
    mockedPrisma.$queryRaw.mockImplementation(async (query) =>
      Array.isArray(query) && query[0]?.includes('AS "baseCurrency"') ? [] : [{ acquired: 1 }]);
    mockedPrisma.$executeRaw.mockResolvedValue(1);
    mockedPrisma.platformConnection.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.platformConnection.findUnique.mockImplementation((async ({ where }: { where: { id: string } }) => {
      const accounts = await mockedPrisma.adAccount.findMany.mock.results.at(-1)?.value;
      return accounts?.find((item: any) => item.platformConnection.id === where.id)?.platformConnection ?? null;
    }) as typeof prisma.platformConnection.findUnique);
    process.env.NODE_ENV = originalNodeEnv;
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user-1' } as any);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([
      { type: 'TELEGRAM', status: 'CONNECTED', address: '999' },
    ] as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ id: 'cfg-1', userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC' } as any);
    mockedPrisma.reportConfig.findFirst.mockResolvedValue({ id: 'cfg-1', userId: 'user-1', workspaceId: 'workspace-1', timezone: 'UTC', reportPeriod: 'YESTERDAY' } as any);
    mockedPrisma.changeMarker.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.update.mockResolvedValue({} as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([] as any);
    mockedPrisma.fxRate.findMany.mockResolvedValue([] as any);
    mockedPrisma.fxRate.upsert.mockResolvedValue({} as any);
    (mockedPrisma as any).fxNonPublicationDate.findMany.mockResolvedValue([]);
    (mockedPrisma as any).fxNonPublicationDate.createMany.mockResolvedValue({ count: 0 });
    (mockedPrisma as any).paymentIntegration.findFirst.mockResolvedValue({ id: 'payments-1' });
    (mockedPrisma as any).paymentRecord.findFirst.mockResolvedValue(null);
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([] as any);
    (mockedPrisma as any).adPulsePurchase.findMany.mockResolvedValue([] as any);
    (mockedPrisma as any).attributedConversion.findMany.mockResolvedValue([] as any);
    (mockedPrisma as any).socialAudienceDailyMetric.findMany.mockResolvedValue([] as any);
    (mockedPrisma as any).telegramDailyAggregate.findMany.mockResolvedValue([] as any);

    if (originalMockSetting === undefined) {
      delete process.env.AD_PULSE_ALLOW_MOCK_DATA;
    } else {
      process.env.AD_PULSE_ALLOW_MOCK_DATA = originalMockSetting;
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;

    if (originalMockSetting === undefined) {
      delete process.env.AD_PULSE_ALLOW_MOCK_DATA;
      return;
    }

    process.env.AD_PULSE_ALLOW_MOCK_DATA = originalMockSetting;
  });

  it('refreshes Meta tokens before the expiry window that would force a reconnect', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-01T00:00:00.000Z'));

    try {
      const refreshedExpiresAt = new Date('2026-06-30T00:00:00.000Z');
      const refreshToken = jest.fn().mockResolvedValue({
        accessToken: 'meta-new-access',
        refreshToken: null,
        expiresAt: refreshedExpiresAt,
        metadata: { source: 'live' },
      });
      mockedGetAdsProvider.mockReturnValue({ refreshToken });
      const connection = {
        id: 'conn-meta',
        workspaceId: 'workspace-1',
        credentialRevision: 0,
        userId: 'user-1',
        platform: 'META' as const,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date('2026-05-07T00:00:00.000Z'),
        metadata: { source: 'live' },
        status: 'CONNECTED' as const,
      };


      mockedPrisma.platformConnection.findUnique.mockResolvedValue(connection as any);
      mockedPrisma.platformConnection.updateMany.mockImplementationOnce((async ({ data }) => {
        mockedPrisma.platformConnection.findUnique.mockResolvedValue({ ...connection, ...data, credentialRevision: 1 } as any);
        return { count: 1 };
      }) as typeof prisma.platformConnection.updateMany);
      const result = await refreshIfNeeded(connection);

      expect(refreshToken).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-1',
        platform: 'meta',
        connectionId: 'conn-meta',
        expiresAt: new Date('2026-05-07T00:00:00.000Z'),
      }));
      expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'conn-meta', credentialRevision: 0, status: 'CONNECTED' },
        data: expect.objectContaining({
          encryptedAccessToken: expect.any(String),
          encryptedRefreshToken: null,
          tokenExpiresAt: refreshedExpiresAt,
          status: 'CONNECTED',
          reconnectRequiredAt: null,
        }),
      }));
      expect(result).toEqual(expect.objectContaining({
        accessToken: 'meta-new-access',
        expiresAt: refreshedExpiresAt,
        metadata: { source: 'live' },
      }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not eagerly refresh non-Meta tokens outside the short refresh window', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-01T00:00:00.000Z'));

    try {
      const refreshToken = jest.fn();
      mockedGetAdsProvider.mockReturnValue({ refreshToken });

      const result = await refreshIfNeeded({
        id: 'conn-google',
        userId: 'user-1',
        platform: 'GOOGLE',
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date('2026-05-01T01:00:00.000Z'),
        metadata: { source: 'live' },
        status: 'CONNECTED',
      });

      expect(mockedGetAdsProvider).not.toHaveBeenCalled();
      expect(refreshToken).not.toHaveBeenCalled();
      expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({
        platform: 'google',
        connectionId: 'conn-google',
        expiresAt: new Date('2026-05-01T01:00:00.000Z'),
      }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not refresh tokens when refresh maintenance is disabled', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-01T00:00:00.000Z'));

    try {
      const refreshToken = jest.fn();
      mockedGetAdsProvider.mockReturnValue({ refreshToken });

      const result = await refreshIfNeeded({
        id: 'conn-meta',
        userId: 'user-1',
        platform: 'META',
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date('2026-05-02T00:00:00.000Z'),
        metadata: { source: 'live' },
        status: 'CONNECTED',
      }, { allowRefresh: false });

      expect(mockedGetAdsProvider).not.toHaveBeenCalled();
      expect(refreshToken).not.toHaveBeenCalled();
      expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({
        platform: 'meta',
        connectionId: 'conn-meta',
        expiresAt: new Date('2026-05-02T00:00:00.000Z'),
      }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('scopes audience growth campaign filters by selected ad account when campaign ids collide', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });

    const googleAccount = buildConnectedAccount({
      id: '11111111-1111-4111-8111-111111111111',
      externalAccountId: 'google-account-1',
      name: 'Google Search',
      platform: 'GOOGLE',
      connectionId: 'conn-google',
    });
    const metaAccount = buildConnectedAccount({
      id: '22222222-2222-4222-8222-222222222222',
      externalAccountId: 'meta-account-1',
      name: 'Meta Growth',
      platform: 'META',
      connectionId: 'conn-meta',
    });
    const fxRateService = buildFxRateService({});
    const service = new ReportingService({} as any, {} as any, fxRateService as any);

    jest.spyOn((service as any).reader, 'getRealReportingAccounts').mockResolvedValue([googleAccount, metaAccount]);
    jest.spyOn((service as any).reader, 'loadCampaignTimelineRowsForRange').mockResolvedValue({
      rows: [
        {
          date: '2026-04-01',
          sourceCurrency: 'EUR',
          row: {
            platform: 'google',
            accountId: 'google-account-1',
            accountName: 'Google Search',
            campaignId: 'shared-campaign',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 10,
            impressions: 100,
            clicks: 5,
            ctr: 5,
            cpc: 2,
            cpm: 100,
            conversions: 1,
            cpa: 10,
            instagramFollows: null,
            costPerInstagramFollow: null,
            instagramProfileVisits: null,
            costPerInstagramProfileVisit: null,
            revenue: 20,
            roas: 2,
            deltas: {},
          },
        },
        {
          date: '2026-04-01',
          sourceCurrency: 'EUR',
          row: {
            platform: 'meta',
            accountId: 'meta-account-1',
            accountName: 'Meta Growth',
            campaignId: 'shared-campaign',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 30,
            impressions: 300,
            clicks: 15,
            ctr: 5,
            cpc: 2,
            cpm: 100,
            conversions: 3,
            cpa: 10,
            instagramFollows: null,
            costPerInstagramFollow: null,
            instagramProfileVisits: null,
            costPerInstagramProfileVisit: null,
            revenue: 60,
            roas: 2,
            deltas: {},
          },
        },
      ],
      warnings: [],
    });

    const result = await service.getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      campaignIds: [buildSpendCampaignSelectionId(googleAccount.id, 'shared-campaign')],
    });

    expect(result.rows).toEqual([
      expect.objectContaining({
        provider: 'google_ads',
        sourceId: 'google-account-1',
        campaignId: 'shared-campaign',
        amount: 10,
      }),
    ]);
    expect(result.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({
        selectionId: '11111111-1111-4111-8111-111111111111',
        campaigns: [
          expect.objectContaining({
            campaignSelectionId: '11111111-1111-4111-8111-111111111111:shared-campaign',
            campaignId: 'shared-campaign',
          }),
        ],
      }),
      expect.objectContaining({
        selectionId: '22222222-2222-4222-8222-222222222222',
        campaigns: [
          expect.objectContaining({
            campaignSelectionId: '22222222-2222-4222-8222-222222222222:shared-campaign',
            campaignId: 'shared-campaign',
          }),
        ],
      }),
    ]));
  });

  it('keeps raw campaign id filtering for backwards compatibility in audience growth spend rows', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });

    const googleAccount = buildConnectedAccount({
      id: '11111111-1111-4111-8111-111111111111',
      externalAccountId: 'google-account-1',
      name: 'Google Search',
      platform: 'GOOGLE',
      connectionId: 'conn-google',
    });
    const metaAccount = buildConnectedAccount({
      id: '22222222-2222-4222-8222-222222222222',
      externalAccountId: 'meta-account-1',
      name: 'Meta Growth',
      platform: 'META',
      connectionId: 'conn-meta',
    });
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);

    jest.spyOn((service as any).reader, 'getRealReportingAccounts').mockResolvedValue([googleAccount, metaAccount]);
    jest.spyOn((service as any).reader, 'loadCampaignTimelineRowsForRange').mockResolvedValue({
      rows: [
        {
          date: '2026-04-01',
          sourceCurrency: 'EUR',
          row: {
            platform: 'google',
            accountId: 'google-account-1',
            accountName: 'Google Search',
            campaignId: 'shared-campaign',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 10,
            impressions: 100,
            clicks: 5,
            ctr: 5,
            cpc: 2,
            cpm: 100,
            conversions: 1,
            cpa: 10,
            instagramFollows: null,
            costPerInstagramFollow: null,
            instagramProfileVisits: null,
            costPerInstagramProfileVisit: null,
            revenue: 20,
            roas: 2,
            deltas: {},
          },
        },
        {
          date: '2026-04-01',
          sourceCurrency: 'EUR',
          row: {
            platform: 'meta',
            accountId: 'meta-account-1',
            accountName: 'Meta Growth',
            campaignId: 'shared-campaign',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 30,
            impressions: 300,
            clicks: 15,
            ctr: 5,
            cpc: 2,
            cpm: 100,
            conversions: 3,
            cpa: 10,
            instagramFollows: null,
            costPerInstagramFollow: null,
            instagramProfileVisits: null,
            costPerInstagramProfileVisit: null,
            revenue: 60,
            roas: 2,
            deltas: {},
          },
        },
      ],
      warnings: [],
    });

    const result = await service.getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      campaignIds: ['shared-campaign'],
    });

    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((row) => row.provider).sort()).toEqual(['google_ads', 'meta_ads']);
  });

  it('uses selected live spend accounts when saved account ids are stale after reconnect', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['META'], includedAccountIds: ['old-meta-account'] });
    const metaAccount = buildConnectedAccount({
      id: 'new-meta-account',
      externalAccountId: 'new-meta-ext',
      name: 'New Meta Account',
      platform: 'META',
      connectionId: 'conn-meta',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([metaAccount] as any);
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);
    const loadRowsSpy = jest.spyOn((service as any).reader, 'loadCampaignTimelineRowsForRange').mockResolvedValue({
      rows: [],
      warnings: [],
    });

    const result = await service.getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });

    expect(loadRowsSpy).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'new-meta-account', externalAccountId: 'new-meta-ext' })],
      { start: '2026-04-01', end: '2026-04-01' },
      'Reconnect your ad platform accounts before using audience growth vs spend',
      {},
      { allowReadMaintenance: undefined, reportingTimezone: 'UTC' },
    );
    expect(result.sources).toEqual([
      expect.objectContaining({ selectionId: 'new-meta-account', sourceId: 'new-meta-ext' }),
    ]);
  });

  it('uses every selected live spend account for all-account business impact even when saved report config is account-scoped', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'], includedAccountIds: ['meta-low-account'] });
    const metaAccount = buildConnectedAccount({
      id: 'meta-low-account',
      externalAccountId: 'meta-low-ext',
      name: 'Meta Low Spend',
      platform: 'META',
      connectionId: 'conn-meta-low',
    });
    const googleAccount = buildConnectedAccount({
      id: 'google-high-account',
      externalAccountId: 'google-high-ext',
      name: 'Google High Spend',
      platform: 'GOOGLE',
      connectionId: 'conn-google-high',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([metaAccount, googleAccount] as any);
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);
    const loadRowsSpy = jest.spyOn((service as any).reader, 'loadCampaignTimelineRowsForRange').mockResolvedValue({
      rows: [],
      warnings: [],
    });

    await service.getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });

    expect(loadRowsSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'meta-low-account', externalAccountId: 'meta-low-ext' }),
        expect.objectContaining({ id: 'google-high-account', externalAccountId: 'google-high-ext' }),
      ]),
      { start: '2026-04-01', end: '2026-04-01' },
      'Reconnect your ad platform accounts before using audience growth vs spend',
      {},
      { allowReadMaintenance: undefined, reportingTimezone: 'UTC' },
    );
    expect(loadRowsSpy.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('uses selected live spend accounts outside a saved platform scope for all-account business impact', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['META'], includedAccountIds: ['meta-low-account'] });
    const metaAccount = buildConnectedAccount({
      id: 'meta-low-account',
      externalAccountId: 'meta-low-ext',
      name: 'Meta Low Spend',
      platform: 'META',
      connectionId: 'conn-meta-low',
    });
    const googleAccount = buildConnectedAccount({
      id: 'google-high-account',
      externalAccountId: 'google-high-ext',
      name: 'Google High Spend',
      platform: 'GOOGLE',
      connectionId: 'conn-google-high',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([metaAccount, googleAccount] as any);
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);
    const loadRowsSpy = jest.spyOn((service as any).reader, 'loadCampaignTimelineRowsForRange').mockResolvedValue({
      rows: [],
      warnings: [],
    });

    await service.getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });

    expect(loadRowsSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'meta-low-account', externalAccountId: 'meta-low-ext' }),
        expect.objectContaining({ id: 'google-high-account', externalAccountId: 'google-high-ext' }),
      ]),
      { start: '2026-04-01', end: '2026-04-01' },
      'Reconnect your ad platform accounts before using audience growth vs spend',
      {},
      { allowReadMaintenance: undefined, reportingTimezone: 'UTC' },
    );
    expect(loadRowsSpy.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('uses every selected live ad account for all-account trend views even when saved report config is account-scoped', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'], includedAccountIds: ['meta-low-account'] });
    const metaAccount = buildConnectedAccount({
      id: 'meta-low-account',
      externalAccountId: 'meta-low-ext',
      name: 'Meta Low Spend',
      platform: 'META',
      connectionId: 'conn-meta-low',
    });
    const googleAccount = buildConnectedAccount({
      id: 'google-high-account',
      externalAccountId: 'google-high-ext',
      name: 'Google High Spend',
      platform: 'GOOGLE',
      connectionId: 'conn-google-high',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([metaAccount, googleAccount] as any);
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);
    const loadTrendSpy = jest.spyOn((service as any).reader, 'loadTrendPointsForRange').mockResolvedValue({
      attribution: { status: 'available' },
      points: [
        {
          date: '2026-04-01',
          rows: [],
          summary: summarizeRows([]),
        },
      ],
      unconvertedActivity: [],
      warnings: [],
    });

    await service.getReportTrend(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });

    expect(loadTrendSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'meta-low-account', externalAccountId: 'meta-low-ext' }),
        expect.objectContaining({ id: 'google-high-account', externalAccountId: 'google-high-ext' }),
      ]),
      { start: '2026-04-01', end: '2026-04-01' },
      'Reconnect your ad platform accounts before using the trend view',
      'EUR',
      expect.objectContaining({}),
      { allowRateOutage: true, allowReadMaintenance: undefined, narrowedAccounts: false, reportingTimezone: 'UTC' },
    );
    expect(loadTrendSpy.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('uses selected live ad accounts outside a saved platform scope for all-account trend views', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['META'], includedAccountIds: ['meta-low-account'] });
    const metaAccount = buildConnectedAccount({
      id: 'meta-low-account',
      externalAccountId: 'meta-low-ext',
      name: 'Meta Low Spend',
      platform: 'META',
      connectionId: 'conn-meta-low',
    });
    const googleAccount = buildConnectedAccount({
      id: 'google-high-account',
      externalAccountId: 'google-high-ext',
      name: 'Google High Spend',
      platform: 'GOOGLE',
      connectionId: 'conn-google-high',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([metaAccount, googleAccount] as any);
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);
    const loadTrendSpy = jest.spyOn((service as any).reader, 'loadTrendPointsForRange').mockResolvedValue({
      attribution: { status: 'available' },
      points: [
        {
          date: '2026-04-01',
          rows: [],
          summary: summarizeRows([]),
        },
      ],
      unconvertedActivity: [],
      warnings: [],
    });

    await service.getReportTrend(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });

    expect(loadTrendSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'meta-low-account', externalAccountId: 'meta-low-ext' }),
        expect.objectContaining({ id: 'google-high-account', externalAccountId: 'google-high-ext' }),
      ]),
      { start: '2026-04-01', end: '2026-04-01' },
      'Reconnect your ad platform accounts before using the trend view',
      'EUR',
      expect.objectContaining({}),
      { allowRateOutage: true, allowReadMaintenance: undefined, narrowedAccounts: false, reportingTimezone: 'UTC' },
    );
    expect(loadTrendSpy.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('uses selected live spend accounts when saved platform scope is stale', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], includedAccountIds: [] });
    const metaAccount = buildConnectedAccount({
      id: 'meta-account',
      externalAccountId: 'meta-ext',
      name: 'Meta Account',
      platform: 'META',
      connectionId: 'conn-meta',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([metaAccount] as any);
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);
    const loadRowsSpy = jest.spyOn((service as any).reader, 'loadCampaignTimelineRowsForRange').mockResolvedValue({
      rows: [],
      warnings: [],
    });

    const result = await service.getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });

    expect(loadRowsSpy).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'meta-account', externalAccountId: 'meta-ext' })],
      { start: '2026-04-01', end: '2026-04-01' },
      'Reconnect your ad platform accounts before using audience growth vs spend',
      {},
      { allowReadMaintenance: undefined, reportingTimezone: 'UTC' },
    );
    expect(result.sources).toEqual([
      expect.objectContaining({ selectionId: 'meta-account', sourceId: 'meta-ext' }),
    ]);
  });

  it('returns audience growth spend warnings when FX rates are missing', async () => {
    mockLiveReportingConfig();

    const account = buildConnectedAccount({
      id: '11111111-1111-4111-8111-111111111111',
      externalAccountId: 'google-account-1',
      name: 'Google Search',
      platform: 'GOOGLE',
      connectionId: 'conn-google',
      currency: 'USD',
    });
    const service = new ReportingService({} as any, {} as any, {
      getRates: jest.fn().mockResolvedValue(new Map()),
    } as any);

    jest.spyOn((service as any).reader, 'getRealReportingAccounts').mockResolvedValue([account]);
    jest.spyOn((service as any).reader, 'loadCampaignTimelineRowsForRange').mockResolvedValue({
      rows: [
        {
          date: '2026-04-01',
          sourceCurrency: 'USD',
          row: {
            platform: 'google',
            accountId: 'google-account-1',
            accountName: 'Google Search',
            campaignId: 'shared-campaign',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 10,
            impressions: 100,
            clicks: 5,
            ctr: 5,
            cpc: 2,
            cpm: 100,
            conversions: 1,
            cpa: 10,
            instagramFollows: null,
            costPerInstagramFollow: null,
            instagramProfileVisits: null,
            costPerInstagramProfileVisit: null,
            revenue: 20,
            roas: 2,
            deltas: {},
          },
        },
      ],
      warnings: [],
    });

    const result = await service.getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });

    expect(result.rows).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'missing_fx_rate',
      }),
    ]);
  });

  it('persists daily campaign timeline rows into the AdPulse acquisition event stream', async () => {
    const account = buildConnectedAccount({
      externalAccountId: 'act_123',
      name: 'Meta Main',
      platform: 'META',
      connectionId: 'conn-meta',
    });
    const provider = {
      fetchCampaignInsightsTimeline: jest.fn().mockResolvedValue([
        {
          date: '2026-04-11',
          rows: [
            {
              platform: 'meta',
              accountId: '123',
              accountName: 'Meta Main',
              campaignId: 'camp-1',
              campaignName: 'Retargeting',
              status: 'ACTIVE',
              spend: 25,
              impressions: 1000,
              clicks: 40,
              ctr: 4,
              cpc: 0.63,
              cpm: 25,
              conversions: 2,
              cpa: 12.5,
              instagramFollows: null,
              costPerInstagramFollow: null,
              instagramProfileVisits: null,
              costPerInstagramProfileVisit: null,
              revenue: 80,
              roas: 3.2,
              rawPayload: {
                campaign_id: 'camp-1',
                spend: '25',
              },
              deltas: {},
            },
          ],
        },
      ]),
    };
    mockedGetAdsProvider.mockReturnValue(provider);
    const service = new ReportingService({} as any, {} as any, buildFxRateService({}) as any);

    const result = await (service as any).reader.loadCampaignTimelineRowsForRange(
      [account],
      { start: '2026-04-11', end: '2026-04-11' },
      'Reconnect your ad platform accounts before generating reports',
    );

    expect(result.rows).toEqual([
      expect.objectContaining({
        date: '2026-04-11',
        sourceCurrency: 'EUR',
        row: expect.objectContaining({
          campaignId: 'camp-1',
          rawPayload: { campaign_id: 'camp-1', spend: '25' },
        }),
      }),
    ]);
    expect(mockedAdPulseEventStoreService.recordEvents).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: 'user-1',
        type: 'ad_metrics_daily',
        domain: 'acquisition',
        sourcePlatform: 'meta',
        externalSourceId: 'camp-1',
        workspaceId: 'workspace-1',
        dedupeKey: 'ad-metrics-daily:user-1:workspace-1:meta:123:camp-1:2026-04-11',
        rawPayload: { campaign_id: 'camp-1', spend: '25' },
      }),
    ]);
  });

  it('resolves report ranges and summarizes issue-rich rows', () => {
    const ranges = resolveReportRanges('UTC', 'LAST_3_DAYS', 'PREVIOUS_PERIOD', new Date('2026-04-11T12:00:00.000Z'));
    const rows = [
      {
        platform: 'meta' as const,
        accountId: '1',
        accountName: 'Meta',
        campaignId: 'retarget',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        spend: 120,
        impressions: 10000,
        clicks: 250,
        ctr: 2.5,
        cpc: 0.48,
        cpm: 12,
        conversions: 12,
        cpa: 10,
        instagramFollows: 0,
        costPerInstagramFollow: null,
        revenue: 600,
        roas: 5,
        deltas: {},
      },
      {
        platform: 'google' as const,
        accountId: '2',
        accountName: 'Google',
        campaignId: 'prospecting',
        campaignName: 'Prospecting',
        status: 'ACTIVE',
        spend: 130,
        impressions: 12000,
        clicks: 120,
        ctr: 1,
        cpc: 0.75,
        cpm: 7.5,
        conversions: 0,
        cpa: null,
        instagramFollows: 0,
        costPerInstagramFollow: null,
        revenue: null,
        roas: 0,
        deltas: {},
      },
    ];

    expect(ranges).toEqual({
      currentRange: { start: '2026-04-08', end: '2026-04-10' },
      comparisonRange: { start: '2026-04-05', end: '2026-04-07' },
      periodLabel: 'Last 3 days',
    });
    expect(summarizeRows(rows)).toEqual({
      spend: 250,
      impressions: 22000,
      clicks: 370,
      conversionRate: expect.closeTo((12 / 370) * 100),
      ctr: expect.closeTo((370 / 22000) * 100),
      cpc: expect.closeTo(250 / 370),
      cpm: expect.closeTo((250 / 22000) * 1000),
      conversions: 12,
      cpa: expect.closeTo(250 / 12),
      instagramFollows: 0,
      costPerInstagramFollow: null,
      instagramProfileVisits: null,
      costPerInstagramProfileVisit: null,
      revenue: null,
      roas: null,
      partialMetrics: ['revenue'],
    });
    expect(identifyIssues(rows)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'bestRoas', campaignId: 'retarget' }),
        expect.objectContaining({ type: 'highSpendZeroConversions', campaignId: 'prospecting' }),
      ]),
    );
    expect(buildTelegramMessage('Yesterday', {
      summary: '1 item deserves attention.',
      insights: [{
        type: 'wasted_spend',
        severity: 'high',
        confidence: 0.85,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Prospecting',
        entityLabel: 'campaign',
        action: 'Pause Prospecting.',
        whatHappened: 'You spent EUR 130 and got 0 conversions.',
        why: 'People clicked, but none turned into results.',
      }],
    })).toContain('Overall situation');
    const message = buildTelegramMessage('Yesterday', {
      summary: '1 item deserves attention.',
      insights: [{
        type: 'wasted_spend',
        severity: 'high',
        confidence: 0.85,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Prospecting',
        entityLabel: 'campaign',
        action: 'Pause Prospecting.',
        whatHappened: 'You spent EUR 130 and got 0 conversions.',
        why: 'People clicked, but none turned into results.',
      }],
    });

    expect(message).toContain('Top issue');
    expect(message).toContain('Prospecting campaign is spending without converting.');
    expect(message).toContain('Evidence: You spent EUR 130 and got 0 conversions.');
    expect(message).toContain('Do next: Pause Prospecting.');
  });

  it('escapes platform-controlled names before building report email html', () => {
    const html = buildEmailHtml('Yesterday <b>raw</b>', {
      summary: '1 item deserves attention.',
      insights: [{
        type: 'wasted_spend',
        severity: 'high',
        confidence: 0.88,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Growth <script>alert(1)</script>',
        entityLabel: 'campaign',
        action: 'Pause Growth <img src=x onerror=alert(1)>.',
        whatHappened: 'Retargeting <script>alert(1)</script> spent EUR 120 and got 0 conversions.',
        why: 'Clicks rose <b>fast</b>, but results did not.',
      }],
    });

    expect(html).toContain('Growth &lt;script&gt;alert(1)&lt;/script&gt; campaign is spending without converting.');
    expect(html).toContain('Retargeting &lt;script&gt;alert(1)&lt;/script&gt; spent EUR 120 and got 0 conversions.');
    expect(html).toContain('Do next: Pause Growth &lt;img src=x onerror=alert(1)&gt;.');
    expect(html).toContain('Yesterday &lt;b&gt;raw&lt;/b&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
  });

  it('creates an auto-enabled default config when email delivery is available', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
    mockedPrisma.reportConfig.create.mockResolvedValue({
      id: 'cfg-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'PREVIOUS_PERIOD',
      includedPlatforms: ['META', 'GOOGLE', 'LINKEDIN', 'TIKTOK', 'REDDIT'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);

    const service = new ReportingService({} as any, {} as any);
    await service.getConfig(testScope);

    expect(mockedPrisma.reportConfig.create).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        includedPlatforms: ['META', 'GOOGLE', 'LINKEDIN', 'TIKTOK', 'REDDIT'],
        deliveryChannels: ['EMAIL'],
        funnelType: 'directResponse',
        primaryKpi: 'auto',
        isEnabled: true,
      },
    }));
  });

  it('keeps the default config disabled when no email delivery is available', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: null } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
    mockedPrisma.reportConfig.create.mockResolvedValue({
      id: 'cfg-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'PREVIOUS_PERIOD',
      includedPlatforms: ['META', 'GOOGLE', 'LINKEDIN', 'TIKTOK', 'REDDIT'],
      includedAccountIds: [],
      deliveryChannels: [],
      isEnabled: false,
    } as any);

    const service = new ReportingService({} as any, {} as any);
    await service.getConfig(testScope);

    expect(mockedPrisma.reportConfig.create).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        includedPlatforms: ['META', 'GOOGLE', 'LINKEDIN', 'TIKTOK', 'REDDIT'],
        deliveryChannels: [],
        funnelType: 'directResponse',
        primaryKpi: 'auto',
        isEnabled: false,
      },
    }));
  });

  it('does not send report email when the resolved owner has no email', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'owner-1', email: null } as any);
    mockedPrisma.workspace.findFirst.mockResolvedValue({ owner: { email: 'owner@example.com' } } as any);
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const service = new ReportingService({} as any, emailService as any);

    await expect((service as any).delivery.deliverReport({ userId: 'owner-1', workspaceId: 'workspace-owner' }, {
      deliveryChannels: ['email'],
      periodLabel: 'Yesterday',
      rows: [],
    }, {
      message: 'Report body',
      html: '<p>Report body</p>',
    })).resolves.toEqual([]);

    expect(mockedPrisma.workspace.findFirst).not.toHaveBeenCalled();
    expect(emailService.sendAdPulseReportEmail).not.toHaveBeenCalled();
  });

  it('uses the delivered insights range in report email subjects when available', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const service = new ReportingService({} as any, emailService as any);

    await (service as any).delivery.deliverReport(testScope, {
      deliveryChannels: ['email'],
      periodLabel: 'Yesterday',
      rows: [],
    }, {
      message: 'Report body',
      html: '<p>Report body</p>',
      range: { start: '2026-05-18', end: '2026-05-31' },
    });

    expect(emailService.sendAdPulseReportEmail).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      subject: 'AdPulse brief - 18 May 2026 to 31 May 2026',
    }));
  });

  it('loads normalized report config values', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'PREVIOUS_PERIOD',
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
      includedPlatforms: ['META', 'GOOGLE', 'TIKTOK'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getConfig(testScope);

    expect(result).toEqual({
      id: 'cfg-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'daily',
      deliveryWeekday: 1,
      reportPeriod: 'yesterday',
      comparisonMode: 'previousPeriod',
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
      primaryKpiMode: 'manual',
      includedPlatforms: ['meta', 'google', 'tiktok'],
      includedAccountIds: [],
      deliveryChannels: ['email'],
      reportContentMode: 'standard',
      customReportTemplate: expect.stringContaining('AdPulse custom report'),
      isEnabled: true,
      dailyBriefEnabled: true,
      urgentAlertsEnabled: true,
      quietHoursStart: null,
      quietHoursEnd: null,
      minimumSeverity: 'high',
      weakSignalAlertsEnabled: false,
      scopeStatus: expect.objectContaining({ explicit: false }),
    });
    expect(mockedPrisma.reportConfig.create).not.toHaveBeenCalled();
    expect(mockedPrisma.notificationChannel.upsert).not.toHaveBeenCalled();
  });

  it('rejects enabling scheduled reports without a delivery channel', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);

    const service = new ReportingService({} as any, {} as any);

    await expect(service.updateConfig(testScope, {
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'weekly',
      deliveryWeekday: 1,
      reportPeriod: 'yesterday',
      comparisonMode: 'previousPeriod',
      includedPlatforms: ['meta'],
      includedAccountIds: [],
      deliveryChannels: [],
      isEnabled: true,
    })).rejects.toThrow('Select at least one delivery channel before enabling scheduled reports');
  });

  it('supports custom ad-hoc date ranges for generated reports', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'PREVIOUS_PERIOD',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        isSelected: true,
        status: 'ACTIVE',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-custom', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);

    const fetchCampaignInsights = jest.fn().mockResolvedValue([
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        campaignId: 'camp-1',
        campaignName: 'Northwind Trade: Investors',
        status: 'ENABLED',
        spend: 11.99,
        impressions: 107,
        clicks: 8,
        ctr: 7.48,
        cpc: 1.5,
        cpm: 112.09,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
    ]);
    const fetchPerformanceRows = jest.fn().mockResolvedValue([
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        entityLevel: 'subcampaign',
        entityId: 'ad-group-1',
        entityName: 'Investors ad group',
        entityType: 'google_ad_group',
        campaignId: 'camp-1',
        campaignName: 'Northwind Trade: Investors',
        status: 'ENABLED',
        spend: 11.99,
        impressions: 107,
        clicks: 8,
        ctr: 7.48,
        cpc: 1.5,
        cpm: 112.09,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
    ]);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights,
      fetchPerformanceRows,
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-12' });

    expect(fetchCampaignInsights).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'google' }),
      expect.objectContaining({ accountId: '1234567890' }),
      { start: '2026-04-10', end: '2026-04-10' },
    );
    expect(fetchCampaignInsights).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'google' }),
      expect.objectContaining({ accountId: '1234567890' }),
      { start: '2026-04-07', end: '2026-04-07' },
    );
    expect(result.currentRange).toEqual({ start: '2026-04-10', end: '2026-04-12' });
    expect(result.comparisonRange).toEqual({ start: '2026-04-07', end: '2026-04-09' });
    expect(result.periodLabel).toBe('10 Apr 2026 to 12 Apr 2026');

    const createCall = mockedPrisma.reportRun.create.mock.calls[0]?.[0] as any;
    expect(createCall.data.periodStart.toISOString()).toBe('2026-04-10T00:00:00.000Z');
    expect(createCall.data.periodEnd.toISOString()).toBe('2026-04-12T23:59:59.999Z');
    expect(createCall.data.metricRows.create).toEqual([
      expect.objectContaining({
        entityLevel: 'SUBCAMPAIGN',
        entityId: 'ad-group-1',
        entityName: 'Investors ad group',
        campaignId: 'camp-1',
      }),
    ]);
  });

  it.each([
    ['account', { includedPlatforms: ['META'], includedAccountIds: ['old-meta-account'] }],
    ['platform', { includedPlatforms: ['GOOGLE'], includedAccountIds: [] }],
  ])('does not report on another account when the saved %s scope is unavailable', async (_name, scope) => {
    mockLiveReportingConfig(scope);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'new-meta-account', externalAccountId: 'new-meta-ext', platform: 'META', connectionId: 'conn-meta' }),
    ] as any);

    const service = new ReportingService({} as any, {} as any);
    await expect(service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' }))
      .rejects.toThrow('change the');

    expect(mockedGetAdsProvider).not.toHaveBeenCalled();
    expect(mockedPrisma.reportRun.create).not.toHaveBeenCalled();
  });

  it('stores conversion breakdown data in generated report summaries when providers support it', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-breakdown', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);

    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Northwind Trade: Investors',
          status: 'ENABLED',
          spend: 12,
          impressions: 100,
          clicks: 10,
          ctr: 10,
          cpc: 1.2,
          cpm: 120,
          conversions: 4,
          cpa: 3,
          revenue: 80,
          roas: 6.67,
          deltas: {},
        },
      ]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([]),
      fetchConversionBreakdown: jest.fn().mockResolvedValue({
        availability: 'available',
        rows: [
          {
            platform: 'google',
            accountId: '1234567890',
            accountName: 'Google Ads 1234567890',
            campaignId: 'camp-1',
            campaignName: 'Northwind Trade: Investors',
            status: 'ENABLED',
            conversionKey: 'signup_success',
            conversionLabel: 'signup_success',
            sourceLabel: null,
            count: 3,
            value: null,
            availability: 'full',
          },
          {
            platform: 'google',
            accountId: '1234567890',
            accountName: 'Google Ads 1234567890',
            campaignId: 'camp-1',
            campaignName: 'Northwind Trade: Investors',
            status: 'ENABLED',
            conversionKey: 'purchase_completed',
            conversionLabel: 'purchase_completed',
            sourceLabel: 'Purchase',
            count: 1,
            value: 80,
            availability: 'full',
          },
        ],
      }),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;

    expect(result.conversionBreakdown).toEqual(expect.objectContaining({
      breakdownAvailability: 'available',
      totalConversions: 4,
      rows: expect.arrayContaining([
        expect.objectContaining({ conversionLabel: 'signup_success', count: 3 }),
        expect.objectContaining({ conversionLabel: 'purchase_completed', value: 80 }),
      ]),
    }));
    expect(createCall.data.summary).toEqual(expect.objectContaining({
      conversionBreakdown: expect.objectContaining({
        totalConversions: 4,
        rows: expect.arrayContaining([
          expect.objectContaining({ conversionKey: 'signup_success' }),
        ]),
      }),
    }));
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'run-breakdown' },
      data: expect.objectContaining({
        summary: expect.objectContaining({
          deliveryDecision: expect.objectContaining({
            version: 1,
            header: 'AdPulse operator brief / 10 Apr 2026',
          }),
        }),
      }),
    }));
  });

  it('uses canonical attributed conversions for generated campaign revenue', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([{ provider: 'stripe', externalPaymentId: 'payment-1', amount: 75, currency: 'EUR', occurredAt: new Date('2026-04-10T12:00:00.000Z') }] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-attributed-revenue', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    (mockedPrisma as any).attributedConversion.findMany.mockResolvedValue([
      {
        revenueAmount: 75,
        conversionTime: new Date('2026-04-10T12:00:00.000Z'),
        currency: 'EUR',
        source: 'google',
        campaignId: 'camp-1',
        adId: null,
        credits: [],
        conversionEvent: { purchase: { provider: 'STRIPE', externalId: 'payment-1' } },
      },
    ] as any);

    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        buildGeneratedReportRow({
          spend: 10,
          revenue: 999,
          roas: 99.9,
        }),
      ]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([]),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.generateReport(testScope, false, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      disableComparison: true,
    });
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;

    expect((mockedPrisma as any).attributedConversion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        projectId: 'user-1',
        attributionModel: 'last_click',
        attributionModelVersion: 'v2',
      }),
    }));
    expect(result.rows).toEqual([
      expect.objectContaining({ campaignId: 'camp-1', revenue: 75, roas: 7.5 }),
    ]);
    expect(result.summary).toEqual(expect.objectContaining({ revenue: 75, roas: 7.5 }));
    expect(createCall.data.campaignRows.create).toEqual([
      expect.objectContaining({ campaignId: 'camp-1', revenue: 75, roas: 7.5 }),
    ]);
  });

  it.each([['complete', 4.0008], ['partial', null]] as const)('uses Instagram follows as the primary result with %s audience-growth coverage', async (completeness, costPerResult) => {
    mockLiveReportingConfig({
      includedPlatforms: ['META'],
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ platform: 'META', externalAccountId: 'meta-1', name: 'Meta Main' }),
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-follows', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);

    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Creator Growth',
          status: 'ACTIVE',
          spend: 20.004,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 0.2,
          cpm: 20,
          conversions: 0,
          cpa: null,
          instagramFollows: 5,
          costPerInstagramFollow: 4.0008,
          revenue: null,
          roas: null,
          deltas: {},
        },
      ]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          entityLevel: 'subcampaign',
          entityId: 'adset-1',
          entityName: 'Warm Audience',
          entityType: 'meta_ad_set',
          campaignId: 'camp-1',
          campaignName: 'Creator Growth',
          status: 'ACTIVE',
          spend: 10,
          impressions: 600,
          clicks: 60,
          ctr: 10,
          cpc: 0.17,
          cpm: 16.67,
          conversions: 0,
          cpa: null,
          instagramFollows: 5,
          costPerInstagramFollow: 2,
          revenue: null,
          roas: null,
        },
      ]),
      fetchConversionBreakdown: jest.fn().mockResolvedValue({
        availability: 'partial',
        completeness,
        notes: ['Instagram follows are Meta-reported platform outcomes, not pixel/CAPI conversions.'],
        rows: [
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'camp-1',
            campaignName: 'Creator Growth',
            entityLevel: 'adset',
            entityId: 'adset-1',
            entityName: 'Warm Audience',
            status: 'ACTIVE',
            conversionKey: 'instagram_follows',
            conversionLabel: 'Instagram Follows',
            sourceLabel: 'Meta platform metric',
            count: 5,
            value: null,
            availability: 'partial',
            metadata: { excludeFromAggregateTotal: true, outcomeCategory: 'engagement_outcome' },
          },
        ],
      }),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.generateReport(testScope, false, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      disableComparison: true,
    });
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;

    expect(result.summary).toEqual(expect.objectContaining({ instagramFollows: 5, costPerInstagramFollow: 4.0008, conversions: 0, cpa: null, revenue: 0, roas: 0 }));
    expect(result.conversionBreakdown?.audienceGrowthMetric).toEqual(expect.objectContaining({
      resultPlural: 'followers',
      costPerResult,
      count: 5,
    }));
    expect(createCall.data.metricRows.create).toEqual([
      expect.objectContaining({
        entityId: 'adset-1',
        instagramFollows: 5,
        costPerInstagramFollow: 2,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      }),
    ]);
  });

  it('rejects generated reports when the selected custom range exceeds 31 days', async () => {
    mockLiveReportingConfig();

    const service = new ReportingService({} as any, {} as any);

    await expect(service.generateReport(testScope, false, {
      startDate: '2026-03-01',
      endDate: '2026-04-10',
    })).rejects.toThrow('Select a date range of 31 days or fewer before generating a report');
  });

  it('falls back to campaign metric rows if lower-level fetch fails', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'NONE',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        isSelected: true,
        status: 'ACTIVE',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-fallback', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);

    const fetchCampaignInsights = jest.fn().mockResolvedValue([
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        campaignId: 'camp-1',
        campaignName: 'Northwind Trade: Investors',
        status: 'ENABLED',
        spend: 11.99,
        impressions: 107,
        clicks: 8,
        ctr: 7.48,
        cpc: 1.5,
        cpm: 112.09,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
        deltas: {},
      },
    ]);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights,
      fetchPerformanceRows: jest.fn().mockRejectedValue(new Error('lower-level unavailable')),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.runId).toBe('run-fallback');
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;
    expect(createCall.data.metricRows.create).toEqual([
      expect.objectContaining({
        entityLevel: 'CAMPAIGN',
        entityType: 'campaign_fallback',
        entityId: 'camp-1',
        campaignId: 'camp-1',
      }),
    ]);
  });

  it('falls back to campaign metric rows if lower-level fetch returns no rows', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'NONE',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        isSelected: true,
        status: 'ACTIVE',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-empty-fallback', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);

    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Northwind Trade: Investors',
          status: 'ENABLED',
          spend: 11.99,
          impressions: 107,
          clicks: 8,
          ctr: 7.48,
          cpc: 1.5,
          cpm: 112.09,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: 0,
          deltas: {},
        },
      ]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([]),
    });

    const service = new ReportingService({} as any, {} as any);
    await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });

    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;
    expect(createCall.data.metricRows.create).toEqual([
      expect.objectContaining({
        entityLevel: 'CAMPAIGN',
        entityType: 'campaign_fallback',
        entityId: 'camp-1',
      }),
    ]);
  });

  it('marks reconnect required when lower-level metric fetch needs a reconnect', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'NONE',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        isSelected: true,
        status: 'ACTIVE',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-reconnect-fallback', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedIsProviderReconnectError.mockReturnValue(true);

    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Northwind Trade: Investors',
          status: 'ENABLED',
          spend: 11.99,
          impressions: 107,
          clicks: 8,
          ctr: 7.48,
          cpc: 1.5,
          cpm: 112.09,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: 0,
          deltas: {},
        },
      ]),
      fetchPerformanceRows: jest.fn().mockRejectedValue(new Error('metric reconnect required')),
    });

    const service = new ReportingService({} as any, {} as any);
    await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-1', credentialRevision: 0, status: 'CONNECTED' },
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;
    expect(createCall.data.metricRows.create).toEqual([
      expect.objectContaining({
        entityLevel: 'CAMPAIGN',
        entityType: 'campaign_fallback',
        entityId: 'camp-1',
      }),
    ]);
  });

  it('keeps a one-day report warning when the scheduled brief is clean', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    const config = {
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'NONE',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
      dailyBriefEnabled: true,
    } as any;
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(config);
    mockedPrisma.reportConfig.upsert.mockResolvedValue(config);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        userId: 'user-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        isSelected: true,
        status: 'ACTIVE',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        userId: 'user-1',
        externalAccountId: '9999999999',
        name: 'Google Ads 9999999999',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        isSelected: true,
        status: 'ACTIVE',
        createdAt: new Date('2026-04-02T00:00:00.000Z'),
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-2',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);

    mockedIsProviderReconnectError.mockImplementation((error) => error instanceof Error && error.message === 'reconnect required');

    const fetchCampaignInsights = jest.fn().mockImplementation(
      async (_context: unknown, account: { accountId: string }) => {
        if (account.accountId === '9999999999') {
          throw new Error('reconnect required');
        }

        return [
          {
            platform: 'google',
            accountId: '1234567890',
            accountName: 'Google Ads 1234567890',
            campaignId: 'camp-1',
            campaignName: 'Investors',
            status: 'ENABLED',
            spend: 12,
            impressions: 100,
            clicks: 8,
            ctr: 8,
            cpc: 1.5,
            cpm: 120,
            conversions: 1,
            cpa: 12,
            revenue: 20,
            roas: 1.67,
            deltas: {},
          },
        ];
      },
    );
    mockedGetAdsProvider.mockReturnValue({ fetchCampaignInsights });
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-partial', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);

    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const service = new ReportingService({} as any, emailService as any);
    const brief = {
      reportRunId: 'run-partial',
      provenance: {
        workspaceId: 'workspace-1',
        range: { start: '2026-03-28', end: '2026-04-10' },
        accountScopeKeys: ['meta:1234567890'],
        generatedAt: '2026-04-15T06:34:01.000Z',
        currency: 'EUR',
        timezone: 'UTC',
        completeness: 'complete',
        warnings: [],
      },
      warnings: [],
    };
    const buildBrief = jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      brief,
      range: brief.provenance.range,
      warnings: [],
      decision: null,
      message: 'Partial data report.',
      html: '<p>Partial data report.</p>',
    });

    mockedPrisma.scheduledReportDelivery.updateManyAndReturn.mockResolvedValue([{ attempts: 1 }] as any);
    mockedPrisma.reportConfig.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10', scheduledAt: new Date('2026-04-15T06:34:00.000Z') });

    expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-2', credentialRevision: 0, status: 'CONNECTED' },
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(buildBrief).toHaveBeenCalledWith(testScope, expect.objectContaining({ useLatestInsightsView: true }), expect.any(Function));
    expect(result.runId).toBe('run-partial');
    expect(result.brief).toEqual(brief);
    expect(result.provenance).toMatchObject({
      workspaceId: 'workspace-1',
      range: { start: '2026-04-10', end: '2026-04-10' },
      completeness: 'partial',
    });
    expect(result.rows).toHaveLength(1);
    expect(result.warnings).toEqual([
      {
        code: 'partial_live_data',
        message: 'Live analytics excluded Google Ads 9999999999 (Google Ads) because it needs to be reconnected.',
        affectedAccounts: [
          {
            accountId: '9999999999',
            accountName: 'Google Ads 9999999999',
            platform: 'google',
            reason: 'reconnect_required',
          },
        ],
      },
    ]);
    expect(mockedPrisma.reportRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'RUNNING',
        summary: expect.objectContaining({
          warnings: result.warnings,
        }),
      }),
    }));
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'run-partial' },
      data: expect.objectContaining({
        summary: expect.objectContaining({
          warnings: result.warnings,
          brief,
        }),
      }),
    }));
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-partial' },
      data: {
        status: 'SUCCESS',
        completedAt: expect.any(Date),
      },
    });
    const storedSummary = mockedPrisma.reportRun.update.mock.calls
      .map(([call]) => call.data.summary)
      .find((summary) => summary && typeof summary === 'object' && 'brief' in summary);
    mockedPrisma.reportRun.findFirst.mockResolvedValue({
      id: result.runId,
      status: 'SUCCESS',
      createdAt: new Date(result.createdAt),
      periodStart: new Date('2026-04-10T00:00:00Z'),
      periodEnd: new Date('2026-04-10T23:59:59Z'),
      comparisonStart: null,
      comparisonEnd: null,
      summary: storedSummary,
      message: result.message,
      campaignRows: [],
    } as any);
    expect(await service.getRun(testScope, result.runId)).toMatchObject({
      provenance: result.provenance,
      warnings: result.warnings,
      brief,
    });
    const csv = await service.exportRunCsv(testScope, result.runId);
    expect(csv).toContain(result.warnings?.[0].message);
    expect(csv).toContain('2026-04-10,2026-04-10,UTC');
    expect(csv).not.toContain('2026-03-28');

      expect(emailService.sendAdPulseReportEmail).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-1',
        to: 'ops@example.com',
        text: 'Partial data report.',
        subject: expect.stringContaining('28 Mar 2026 to 10 Apr 2026'),
      }));
    });

  it('runs urgent alerts from the scheduled report snapshot after daily brief delivery', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-alerts', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });
    const urgentAlertSnapshot = { insights: [], anomalies: [], paymentsReport: null, reportSummary: null, comparisonSummary: null };
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const operatorAlertService = { runForGeneratedSnapshot: jest.fn().mockResolvedValue({ alerts: [], deliveredChannels: [] }) };
    const service = new ReportingService({} as any, emailService as any, undefined, undefined, operatorAlertService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Scheduled report.',
      html: '<p>Scheduled report.</p>',
      urgentAlertSnapshot,
    });

    const result = await service.generateReport(testScope, true);

    expect(result.runId).toBe('run-alerts');
    expect(emailService.sendAdPulseReportEmail).toHaveBeenCalled();
    expect(operatorAlertService.runForGeneratedSnapshot).toHaveBeenCalledWith({
      scope: { userId: 'user-1', workspaceId: 'workspace-1' },
      range: result.currentRange,
      reportRunId: 'run-alerts',
      snapshot: urgentAlertSnapshot,
    });
  });

  it('does not let urgent alert delivery failures break the daily brief', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-alert-failure', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const operatorAlertService = { runForGeneratedSnapshot: jest.fn().mockRejectedValue(new Error('alert failed')) };
    const service = new ReportingService({} as any, emailService as any, undefined, undefined, operatorAlertService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Scheduled report.',
      html: '<p>Scheduled report.</p>',
      urgentAlertSnapshot: { insights: [], anomalies: [], paymentsReport: null, reportSummary: null, comparisonSummary: null },
    });

    await expect(service.generateReport(testScope, true)).resolves.toEqual(expect.objectContaining({ runId: 'run-alert-failure' }));

    expect(emailService.sendAdPulseReportEmail).toHaveBeenCalled();
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-alert-failure' },
      data: {
        status: 'SUCCESS',
        completedAt: expect.any(Date),
      },
    });
  });

  it('does not send urgent alerts for on-demand report sends', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-on-demand', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const operatorAlertService = { runForGeneratedSnapshot: jest.fn() };
    const service = new ReportingService({} as any, emailService as any, undefined, undefined, operatorAlertService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'On-demand report.',
      html: '<p>On-demand report.</p>',
      urgentAlertSnapshot: { insights: [], anomalies: [], paymentsReport: null, reportSummary: null, comparisonSummary: null },
    });

    await service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(operatorAlertService.runForGeneratedSnapshot).not.toHaveBeenCalled();
  });

  it('does not deliver a scheduled report when its abort signal fires before delivery', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-aborted', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });
    const abortController = new AbortController();
    const abortError = new Error('scheduler lease lost');
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const service = new ReportingService({} as any, emailService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockImplementation(async () => {
      abortController.abort(abortError);
      return {
        decision: null,
        message: 'Aborted report.',
        html: '<p>Aborted report.</p>',
      };
    });

    await expect(service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' }, abortController.signal))
      .rejects
      .toBe(abortError);

    expect(emailService.sendAdPulseReportEmail).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalled();
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-aborted' },
      data: {
        status: 'FAILED',
        completedAt: expect.any(Date),
      },
    });
  });

  it('records successful delivery before surfacing an abort that happens during delivery', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-delivered-before-abort', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });
    const abortController = new AbortController();
    const abortError = new Error('scheduler lease lost');
    const emailService = {
      sendAdPulseReportEmail: jest.fn().mockImplementation(async () => {
        abortController.abort(abortError);
        return true;
      }),
    };
    const service = new ReportingService({} as any, emailService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Delivered report.',
      html: '<p>Delivered report.</p>',
    });

    await expect(service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' }, abortController.signal))
      .rejects
      .toBe(abortError);

    expect(emailService.sendAdPulseReportEmail).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalledWith({
      where: { id: 'cfg-1' },
      data: { lastDeliveredAt: expect.any(Date) },
    });
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-delivered-before-abort' },
      data: {
        status: 'SUCCESS',
        completedAt: expect.any(Date),
      },
    });
  });

  it('marks a delivered report run failed when delivery throws', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-delivery-failed', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });

    const deliveryError = new Error('mailgun unavailable');
    const emailService = { sendAdPulseReportEmail: jest.fn().mockRejectedValue(deliveryError) };
    const service = new ReportingService({} as any, emailService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Delivery failed report.',
      html: '<p>Delivery failed report.</p>',
    });

    await expect(service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' }))
      .rejects
      .toBe(deliveryError);

    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;
    expect(createCall.data.status).toBe('RUNNING');
    expect(createCall.data.completedAt).toBeUndefined();
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-delivery-failed' },
      data: {
        status: 'FAILED',
        completedAt: expect.any(Date),
      },
    });
    expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalled();
  });

  it('marks a delivered report run partial when one channel delivers before another channel throws', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['TELEGRAM', 'EMAIL'] });
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-delivery-partial-error', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });

    const deliveryError = new Error('mailgun unavailable');
    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
    const emailService = { sendAdPulseReportEmail: jest.fn().mockRejectedValue(deliveryError) };
    const service = new ReportingService(telegramService as any, emailService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Partially delivered report.',
      html: '<p>Partially delivered report.</p>',
    });

    await expect(service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' }))
      .rejects
      .toBe(deliveryError);

    expect(telegramService.sendReport).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      'Partially delivered report.',
    );
    expect(emailService.sendAdPulseReportEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'ops@example.com',
      text: 'Partially delivered report.',
    }));
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-delivery-partial-error' },
      data: {
        status: 'PARTIAL',
        completedAt: expect.any(Date),
      },
    });
    expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalledWith({
      where: { id: 'cfg-1' },
      data: { lastDeliveredAt: expect.any(Date) },
    });
  });

  it('marks a delivered report run partial when only some channels deliver', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['TELEGRAM', 'EMAIL'] });
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-delivery-partial', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });

    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(false) };
    const service = new ReportingService(telegramService as any, emailService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Partial delivery report.',
      html: '<p>Partial delivery report.</p>',
    });

    const result = await service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.runId).toBe('run-delivery-partial');
    expect(telegramService.sendReport).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      'Partial delivery report.',
    );
    expect(emailService.sendAdPulseReportEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'ops@example.com',
      text: 'Partial delivery report.',
    }));
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-delivery-partial' },
      data: {
        status: 'PARTIAL',
        completedAt: expect.any(Date),
      },
    });
    expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalledWith({
      where: { id: 'cfg-1' },
      data: { lastDeliveredAt: expect.any(Date) },
    });
  });

  it('delivers scheduled reports to Slack when configured', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['SLACK'] });
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([
      { type: 'SLACK', status: 'CONNECTED', address: 'C123' },
    ] as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-slack', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([buildGeneratedReportRow()]),
    });

    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const slackNotificationService = { sendMessage: jest.fn().mockResolvedValue({ delivered: true }) };
    const service = new ReportingService(
      {} as any,
      emailService as any,
      buildFxRateService({}) as any,
      slackNotificationService as any,
    );
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Slack delivery report.',
      html: '<p>Slack delivery report.</p>',
    });

    const result = await service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.runId).toBe('run-slack');
    expect(slackNotificationService.sendMessage).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      'Slack delivery report.',
    );
    expect(emailService.sendAdPulseReportEmail).not.toHaveBeenCalled();
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-slack' },
      data: {
        status: 'SUCCESS',
        completedAt: expect.any(Date),
      },
    });
  });

  it('keeps generated reports successful when comparison, metric, and conversion loaders return warnings', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], comparisonMode: 'PREVIOUS_PERIOD' });
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-warning-merge', createdAt: new Date('2026-04-15T06:34:00.000Z') } as any);

    const comparisonWarning: ReportDataWarning = {
      code: 'missing_fx_rate',
      message: 'Comparison rows were excluded because exchange rates were unavailable.',
      affectedAccounts: [],
    };
    const metricWarning: ReportDataWarning = {
      code: 'missing_fx_rate',
      message: 'Metric rows were excluded because exchange rates were unavailable.',
      affectedAccounts: [],
    };
    const conversionWarning: ReportDataWarning = {
      code: 'missing_fx_rate',
      message: 'Conversion rows were excluded because exchange rates were unavailable.',
      affectedAccounts: [],
    };

    const service = new ReportingService({} as any, {} as any);
    jest.spyOn((service as any).reader, 'loadCampaignRowsForRange')
      .mockResolvedValueOnce({ attribution: { status: 'available' },
        rows: [buildGeneratedReportRow()],
        warnings: [],
      })
      .mockResolvedValueOnce({ attribution: { status: 'available' },
        rows: [buildGeneratedReportRow({ spend: 8, impressions: 80, clicks: 4, conversions: 1, revenue: 16, roas: 2 })],
        warnings: [comparisonWarning],
      });
    jest.spyOn((service as any).reader, 'loadMetricRowsForRange').mockResolvedValue({
      rows: [],
      warnings: [metricWarning],
    });
    jest.spyOn((service as any).reader, 'loadConversionBreakdownRowsForRange').mockResolvedValue({
      summary: buildEmptyConversionBreakdownSummary(),
      warnings: [conversionWarning],
    });
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Warning merge report.',
      html: '<p>Warning merge report.</p>',
    });

    const result = await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.runId).toBe('run-warning-merge');
    const incomparable = expect.objectContaining({ code: 'comparison_unavailable' });
    expect(result.warnings).toEqual([
      incomparable,
      comparisonWarning,
      metricWarning,
      conversionWarning,
    ]);
    expect(mockedPrisma.reportRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'RUNNING',
        campaignRows: expect.objectContaining({
          create: [expect.objectContaining({ campaignId: 'camp-1' })],
        }),
        summary: expect.objectContaining({
          warnings: [incomparable, comparisonWarning, metricWarning, conversionWarning],
        }),
      }),
    }));
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-warning-merge' },
      data: {
        status: 'SUCCESS',
        completedAt: expect.any(Date),
      },
    });
  });

  it('returns real current and previous trend points when comparison is requested', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      comparisonMode: 'PREVIOUS_PERIOD',
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);

    const fetchCampaignInsightsTimeline = jest.fn()
      .mockResolvedValueOnce([
        {
          date: '2026-04-10',
          rows: [
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Google Ads 1234567890',
              campaignId: 'camp-1',
              campaignName: 'Investors',
              status: 'ENABLED',
              spend: 12,
              impressions: 100,
              clicks: 8,
              ctr: 8,
              cpc: 1.5,
              cpm: 120,
              conversions: 1,
              cpa: 12,
              revenue: 20,
              roas: 1.67,
              deltas: {},
            },
          ],
        },
      ])
      .mockResolvedValueOnce([
        {
          date: '2026-04-09',
          rows: [
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Google Ads 1234567890',
              campaignId: 'camp-1',
              campaignName: 'Investors',
              status: 'ENABLED',
              spend: 10,
              impressions: 80,
              clicks: 6,
              ctr: 7.5,
              cpc: 1.67,
              cpm: 125,
              conversions: 1,
              cpa: 10,
              revenue: 18,
              roas: 1.8,
              deltas: {},
            },
          ],
        },
      ]);
    mockedGetAdsProvider.mockReturnValue({ fetchCampaignInsightsTimeline });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10', includeComparison: true });

    expect(fetchCampaignInsightsTimeline).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ platform: 'google' }),
      expect.objectContaining({ accountId: '1234567890' }),
      { start: '2026-04-10', end: '2026-04-10' },
    );
    expect(fetchCampaignInsightsTimeline).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ platform: 'google' }),
      expect.objectContaining({ accountId: '1234567890' }),
      { start: '2026-04-09', end: '2026-04-09' },
    );
    expect(result.comparison).toMatchObject({
      provenance: { range: { start: '2026-04-09', end: '2026-04-09' }, workspaceId: 'workspace-1' },
      startDate: '2026-04-09',
      endDate: '2026-04-09',
      points: [
        expect.objectContaining({ date: '2026-04-09', summary: expect.objectContaining({ spend: 10 }) }),
      ],
    });
  });

  it('keeps workspace cash out of attributed revenue and reports it nowhere in the ad trend', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ externalAccountId: 'google-1', platform: 'GOOGLE' }),
    ] as any);
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        provider: 'stripe',
        externalPaymentId: 'pay-1',
        amount: 150,
        currency: 'EUR',
        occurredAt: new Date('2026-04-10T12:00:00.000Z'),
        sourceType: null,
        sourceLabel: null,
      },
    ] as any);
    mockedPrisma.paymentRefund.findMany.mockResolvedValue([] as any);
    (mockedPrisma as any).adPulsePurchase.findMany.mockResolvedValue([] as any);
    (mockedPrisma as any).attributedConversion.findMany.mockResolvedValue([] as any);

    const fetchCampaignInsightsTimeline = jest.fn().mockResolvedValue([
      {
        date: '2026-04-10',
        rows: [buildGeneratedReportRow({
          accountId: 'google-1',
          spend: 20,
          revenue: 0,
          roas: 0,
        })],
      },
    ]);
    mockedGetAdsProvider.mockReturnValue({ fetchCampaignInsightsTimeline });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.points[0].summary).toEqual(expect.objectContaining({
      spend: 20,
      revenue: 0,
      roas: 0,
    }));
    expect(result.points[0].rows[0]).toEqual(expect.objectContaining({
      revenue: 0,
      roas: 0,
    }));
  });

  it('does not persist read maintenance for read-only trend queries', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-01T00:00:00.000Z'));

    try {
      mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
      mockedPrisma.adAccount.findMany.mockResolvedValue([
        buildConnectedAccount({
          externalAccountId: 'meta-1',
          platform: 'META',
          connectionId: 'conn-meta',
          tokenExpiresAt: new Date('2026-05-02T00:00:00.000Z'),
        }),
      ] as any);
      const refreshToken = jest.fn().mockResolvedValue({
        accessToken: 'meta-new-access',
        refreshToken: null,
        expiresAt: new Date('2026-06-30T00:00:00.000Z'),
        metadata: { source: 'live' },
      });
      const fetchCampaignInsightsTimeline = jest.fn().mockResolvedValue([
        {
          date: '2026-04-10',
          rows: [buildGeneratedReportRow({
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
          })],
        },
      ]);
      mockedGetAdsProvider.mockReturnValue({ refreshToken, fetchCampaignInsightsTimeline });

      const service = new ReportingService({} as any, {} as any);
      const result = await service.getReportTrend(testScope, {
        startDate: '2026-04-10',
        endDate: '2026-04-10',
        allowReadMaintenance: false,
        createConfigIfMissing: false,
      });

      expect(result.points).toEqual([
        expect.objectContaining({ date: '2026-04-10', summary: expect.objectContaining({ spend: 12 }) }),
      ]);
      expect(refreshToken).not.toHaveBeenCalled();
      expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
      expect(mockedPrisma.reportConfig.create).not.toHaveBeenCalled();
      expect(mockedAdPulseEventStoreService.recordEvents).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('converts mixed-currency report generation into the preferred currency', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'PREVIOUS_PERIOD',
      includedPlatforms: ['GOOGLE', 'META'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: 'USD', platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform,
          accountId: `${platform}-1`,
          accountName: `${platform} main`,
          campaignId: `${platform}-campaign`,
          campaignName: `${platform} campaign`,
          status: 'ENABLED',
          spend: 10,
          impressions: 100,
          clicks: 10,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
          deltas: {},
        },
      ]),
    }));
    const fxRateService = buildFxRateService({
      '2026-04-10:USD:EUR': 0.9,
      '2026-04-09:USD:EUR': 0.9,
    });

    const service = new ReportingService({} as any, {} as any, fxRateService as any);

    const result = await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.currency).toBe('EUR');
    expect(result.summary).toEqual(expect.objectContaining({ spend: 19, revenue: 0 }));
    expect(result.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ platform: 'meta', spend: 9, revenue: 0 }),
      expect.objectContaining({ platform: 'google', spend: 10, revenue: 0 }),
    ]));
  });

  it('converts mixed-currency trend requests into the preferred currency', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: 'USD', platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform,
          accountId: `${platform}-1`,
          accountName: `${platform} main`,
          campaignId: `${platform}-campaign`,
          campaignName: `${platform} campaign`,
          status: 'ENABLED',
          spend: 10,
          impressions: 100,
          clicks: 10,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
          deltas: {},
        },
      ]),
    }));
    const fxRateService = buildFxRateService({ '2026-04-10:USD:EUR': 0.9 });

    const service = new ReportingService({} as any, {} as any, fxRateService as any);

    const result = await service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.currency).toBe('EUR');
    expect(result.points[0]).toEqual(expect.objectContaining({ summary: expect.objectContaining({ spend: 19, revenue: 0 }) }));
  });

  it('rejects report analytics requests when the selected custom range exceeds 31 days', async () => {
    mockLiveReportingConfig();

    const service = new ReportingService({} as any, {} as any);

    await expect(service.getReportTrend(testScope, {
      startDate: '2026-03-01',
      endDate: '2026-04-10',
    })).rejects.toThrow('Select a date range of 31 days or fewer for the trend view');
    await expect(service.getReportHourly(testScope, {
      startDate: '2026-03-01',
      endDate: '2026-04-10',
    })).rejects.toThrow('Select a date range of 31 days or fewer for the hourly view');
    await expect(service.getReportSummary(testScope, {
      startDate: '2026-03-01',
      endDate: '2026-04-10',
    })).rejects.toThrow('Select a date range of 31 days or fewer for the summary view');
    await expect(service.getReportDistribution(testScope, {
      startDate: '2026-03-01',
      endDate: '2026-04-10',
    })).rejects.toThrow('Select a date range of 31 days or fewer for the distribution view');
  });

  it('rejects hourly requests when one selected account is missing currency metadata', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: null, platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);

    const service = new ReportingService({} as any, {} as any);

    await expect(service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' })).rejects.toThrow(
      'Reporting requires a known currency for each selected account. Resync account metadata before continuing.',
    );
  });

  it('converts mixed-currency summary requests into the preferred currency', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: 'USD', platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform,
          accountId: `${platform}-1`,
          accountName: `${platform} main`,
          campaignId: `${platform}-campaign`,
          campaignName: `${platform} campaign`,
          status: 'ENABLED',
          spend: 10,
          impressions: 100,
          clicks: 10,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
          deltas: {},
        },
      ]),
    }));
    const fxRateService = buildFxRateService({ '2026-04-10:USD:EUR': 0.9 });

    const service = new ReportingService({} as any, {} as any, fxRateService as any);

    const result = await service.getReportSummary(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.currency).toBe('EUR');
    expect(result.summary).toEqual(expect.objectContaining({ spend: 19, revenue: 0 }));
  });

  it('converts mixed-currency distribution requests into the preferred currency', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: 'USD', platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform,
          accountId: `${platform}-1`,
          accountName: `${platform} main`,
          campaignId: `${platform}-campaign`,
          campaignName: `${platform} campaign`,
          status: 'ENABLED',
          spend: 10,
          impressions: 100,
          clicks: 10,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
          deltas: {},
        },
      ]),
    }));
    const fxRateService = buildFxRateService({ '2026-04-10:USD:EUR': 0.9 });

    const service = new ReportingService({} as any, {} as any, fxRateService as any);

    const result = await service.getReportDistribution(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.currency).toBe('EUR');
    expect(result.spendByPlatform).toEqual([
      { platform: 'google', value: 10 },
      { platform: 'meta', value: 9 },
    ]);
  });

  it('converts mixed-currency hourly requests into the preferred currency', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: 'USD', platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      supportsHourlyBreakdown: jest.fn(() => true),
      fetchCampaignInsightsHourly: jest.fn().mockResolvedValue([
        {
          date: '2026-04-10',
          dayOfWeek: 4,
          hour: 14,
          rows: [{
            platform,
            accountId: `${platform}-1`,
            accountName: `${platform} main`,
            campaignId: `${platform}-campaign`,
            campaignName: `${platform} campaign`,
            status: 'ENABLED',
            spend: 10,
            impressions: 100,
            clicks: 10,
            ctr: 10,
            cpc: 1,
            cpm: 100,
            conversions: 2,
            cpa: 5,
            revenue: 20,
            roas: 2,
            deltas: {},
          }],
        },
      ]),
    }));
    const fxRateService = buildFxRateService({ '2026-04-10:USD:EUR': 0.9 });

    const service = new ReportingService({} as any, {} as any, fxRateService as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.currency).toBe('EUR');
    expect(result.cells).toEqual([
      expect.objectContaining({
        dayOfWeek: 4,
        hour: 14,
        summary: expect.objectContaining({ spend: 19, revenue: 0 }),
        rows: expect.arrayContaining([
          expect.objectContaining({ platform: 'google', spend: 10, revenue: 0 }),
          expect.objectContaining({ platform: 'meta', spend: 9, revenue: 0 }),
        ]),
      }),
    ]);
  });

  it('converts mixed-currency breakdown requests into the preferred currency', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'META'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: 'USD', platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform,
          accountId: `${platform}-1`,
          accountName: `${platform} main`,
          entityLevel: 'subcampaign',
          entityId: `${platform}-adset`,
          entityName: `${platform} ad set`,
          entityType: `${platform}_entity`,
          campaignId: `${platform}-campaign`,
          campaignName: `${platform} campaign`,
          status: 'ENABLED',
          spend: 10,
          impressions: 100,
          clicks: 10,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 2,
          cpa: 5,
          revenue: 20,
          roas: 2,
        },
      ]),
      fetchCampaignInsights: jest.fn().mockResolvedValue([]),
    }));
    const fxRateService = buildFxRateService({ '2026-04-10:USD:EUR': 0.9 });

    const service = new ReportingService({} as any, {} as any, fxRateService as any);
    const result = await service.getReportBreakdown(testScope, { startDate: '2026-04-10', endDate: '2026-04-10', entityLevel: 'adset' });

    expect(result.currency).toBe('EUR');
    expect(result.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ platform: 'google', spend: 10, revenue: 0, cpa: 5 }),
      expect.objectContaining({ platform: 'meta', spend: 9, revenue: 0, cpa: 4.5 }),
    ]));
  });

  it('uses the requested previous-day comparison mode for trend analytics', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      comparisonMode: 'PREVIOUS_PERIOD',
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);

    const fetchCampaignInsightsTimeline = jest.fn()
      .mockResolvedValueOnce([
        {
          date: '2026-04-10',
          rows: [],
        },
      ])
      .mockResolvedValueOnce([
        {
          date: '2026-04-08',
          rows: [],
        },
      ]);
    mockedGetAdsProvider.mockReturnValue({ fetchCampaignInsightsTimeline });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      includeComparison: true,
      comparisonMode: 'previousDay',
    });

    expect(fetchCampaignInsightsTimeline).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ platform: 'google' }),
      expect.objectContaining({ accountId: '1234567890' }),
      { start: '2026-04-07', end: '2026-04-09' },
    );
    expect(result.comparison).toMatchObject({
      provenance: { range: { start: '2026-04-07', end: '2026-04-09' }, workspaceId: 'workspace-1' },
      startDate: '2026-04-07',
      endDate: '2026-04-09',
      points: ['2026-04-07', '2026-04-08', '2026-04-09'].map((date) => expect.objectContaining({ date })),
    });
  });

  it('applies platform, account, and status filters to trend points', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      comparisonMode: 'PREVIOUS_PERIOD',
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsightsTimeline: jest.fn().mockResolvedValue([
        {
          date: '2026-04-10',
          rows: [
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Google Ads 1234567890',
              campaignId: 'camp-1',
              campaignName: 'Investors',
              status: 'ENABLED',
              spend: 12,
              impressions: 100,
              clicks: 8,
              ctr: 8,
              cpc: 1.5,
              cpm: 120,
              conversions: 2,
              cpa: 6,
              revenue: 24,
              roas: 2,
              deltas: {},
            },
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Google Ads 1234567890',
              campaignId: 'camp-2',
              campaignName: 'Landing',
              status: 'PAUSED',
              spend: 5,
              impressions: 40,
              clicks: 2,
              ctr: 5,
              cpc: 2.5,
              cpm: 125,
              conversions: 0,
              cpa: null,
              revenue: 0,
              roas: 0,
              deltas: {},
            },
          ],
        },
      ]),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'google',
      accountId: '1234567890',
      status: 'paused',
    });

    expect(result.points).toEqual([
      expect.objectContaining({
        date: '2026-04-10',
        rows: [expect.objectContaining({ campaignName: 'Landing', spend: 5 })],
        summary: expect.objectContaining({ spend: 5, revenue: 0, conversions: 0 }),
      }),
    ]);
  });

  it('returns pre-aggregated summary data with comparison deltas', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    const fetchCampaignInsights = jest.fn()
      .mockResolvedValueOnce([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ENABLED',
          spend: 12,
          impressions: 100,
          clicks: 8,
          ctr: 8,
          cpc: 1.5,
          cpm: 120,
          conversions: 2,
          cpa: 6,
          revenue: 24,
          roas: 2,
          deltas: {},
        },
      ])
      .mockResolvedValueOnce([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ENABLED',
          spend: 10,
          impressions: 80,
          clicks: 5,
          ctr: 6.25,
          cpc: 2,
          cpm: 125,
          conversions: 1,
          cpa: 10,
          revenue: 18,
          roas: 1.8,
          deltas: {},
        },
      ]);
    mockedGetAdsProvider.mockReturnValue({ fetchCampaignInsights });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportSummary(testScope, { startDate: '2026-04-10', endDate: '2026-04-10', includeComparison: true });

    expect(result.summary).toEqual(expect.objectContaining({ spend: 12, revenue: 0, conversions: 2, roas: 0, cpm: 120 }));
    expect(result.comparison).toEqual(expect.objectContaining({
      startDate: '2026-04-09',
      endDate: '2026-04-09',
      summary: expect.objectContaining({ spend: 10, revenue: 0 }),
      deltas: expect.objectContaining({ spend: 20, revenue: 0, cpm: -4 }),
    }));
    expect(result.comparison?.deltas.conversions).toBeUndefined();
  });

  it('uses the requested previous-day comparison mode for summary analytics', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      comparisonMode: 'PREVIOUS_PERIOD',
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    const fetchCampaignInsights = jest.fn().mockImplementation(async (_context: unknown, _account: unknown, range: { start: string; end: string }) => {
      if (range.start < '2026-04-10') {
        return [{
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ENABLED',
          spend: 9,
          impressions: 70,
          clicks: 4,
          ctr: 5.71,
          cpc: 2.25,
          cpm: 128.57,
          conversions: 1,
          cpa: 9,
          revenue: 18,
          roas: 2,
          deltas: {},
        }];
      }

      return [{
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        campaignId: 'camp-1',
        campaignName: 'Investors',
        status: 'ENABLED',
        spend: 12,
        impressions: 100,
        clicks: 8,
        ctr: 8,
        cpc: 1.5,
        cpm: 120,
        conversions: 2,
        cpa: 6,
        revenue: 24,
        roas: 2,
        deltas: {},
      }];
    });
    mockedGetAdsProvider.mockReturnValue({ fetchCampaignInsights });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportSummary(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      includeComparison: true,
      comparisonMode: 'previousDay',
    });

    expect(fetchCampaignInsights).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ platform: 'google' }),
      expect.objectContaining({ accountId: '1234567890' }),
      { start: '2026-04-07', end: '2026-04-07' },
    );
    expect(result.comparison).toEqual(expect.objectContaining({
      startDate: '2026-04-07',
      endDate: '2026-04-09',
      summary: expect.objectContaining({ spend: 27, revenue: 0 }),
    }));
  });

  it('returns pre-aggregated distribution data for campaigns and platforms', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE', 'META'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        externalAccountId: '111',
        name: 'Meta Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-2',
          userId: 'user-1',
          platform: 'META',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchCampaignInsights: jest.fn().mockResolvedValue(platform === 'google'
        ? [{
            platform: 'google',
            accountId: '1234567890',
            accountName: 'Google Ads 1234567890',
            campaignId: 'camp-1',
            campaignName: 'Investors',
            status: 'ENABLED',
            spend: 12,
            impressions: 100,
            clicks: 8,
            ctr: 8,
            cpc: 1.5,
            cpm: 120,
            conversions: 2,
            cpa: 6,
            revenue: 24,
            roas: 2,
            deltas: {},
          }]
        : [{
            platform: 'meta',
            accountId: '111',
            accountName: 'Meta Main',
            campaignId: 'camp-2',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 20,
            impressions: 200,
            clicks: 10,
            ctr: 5,
            cpc: 2,
            cpm: 100,
            conversions: 3,
            cpa: 6.67,
            revenue: 60,
            roas: 3,
            deltas: {},
          }]),
    }));

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportDistribution(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.spendByPlatform).toEqual([
      { platform: 'meta', value: 20 },
      { platform: 'google', value: 12 },
    ]);
    expect(result.spendByCampaign[0]).toEqual(expect.objectContaining({ campaignName: 'Retargeting', value: 20 }));
    expect(result.revenueByCampaign).toEqual([]);
    expect(result.conversionsByCampaign[0]).toEqual(expect.objectContaining({ campaignName: 'Retargeting', value: 3 }));
  });

  it('returns conversion breakdown rows with full availability when TikTok exposes event metrics', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE', 'TIKTOK'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount(),
      {
        id: 'account-2',
        externalAccountId: 'tt-1',
        name: 'TikTok Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-2',
          userId: 'user-1',
          platform: 'TIKTOK',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'tiktok') => platform === 'google'
      ? {
          fetchCampaignInsights: jest.fn().mockResolvedValue([
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Google Ads 1234567890',
              campaignId: 'camp-1',
              campaignName: 'Investors',
              status: 'ENABLED',
              spend: 12,
              impressions: 100,
              clicks: 10,
              ctr: 10,
              cpc: 1.2,
              cpm: 120,
              conversions: 5,
              cpa: 2.4,
              revenue: 0,
              roas: 0,
              deltas: {},
            },
          ]),
          fetchConversionBreakdown: jest.fn().mockResolvedValue({
            availability: 'available',
            rows: [
              {
                platform: 'google',
                accountId: '1234567890',
                accountName: 'Google Ads 1234567890',
                campaignId: 'camp-1',
                campaignName: 'Investors',
                status: 'ENABLED',
                conversionKey: 'signup_success',
                conversionLabel: 'signup_success',
                sourceLabel: null,
                count: 5,
                value: null,
                availability: 'full',
              },
            ],
          }),
        }
      : {
          fetchCampaignInsights: jest.fn().mockResolvedValue([
            {
              platform: 'tiktok',
              accountId: 'tt-1',
              accountName: 'TikTok Main',
              campaignId: 'tt-camp-1',
              campaignName: 'TikTok Investors',
              status: 'ENABLE',
              spend: 15,
              impressions: 120,
              clicks: 12,
              ctr: 10,
              cpc: 1.25,
              cpm: 125,
              conversions: 3,
              cpa: 5,
              revenue: 0,
              roas: 0,
              deltas: {},
            },
          ]),
          fetchConversionBreakdown: jest.fn().mockResolvedValue({
            availability: 'available',
            notes: ['TikTok conversion breakdown uses TikTok Ads event-specific reporting metrics.'],
            rows: [
              {
                platform: 'tiktok',
                accountId: 'tt-1',
                accountName: 'TikTok Main',
                campaignId: 'tt-camp-1',
                campaignName: 'TikTok Investors',
                status: 'ENABLE',
                conversionKey: 'total_purchase',
                conversionLabel: 'Purchase',
                sourceLabel: null,
                count: 3,
                value: null,
                availability: 'full',
              },
            ],
          }),
        });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportConversionBreakdown(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.breakdownAvailability).toBe('available');
    expect(result.totalConversions).toBe(8);
    expect(result.unsupportedPlatforms).toEqual([]);
    expect(result.partialPlatforms).toEqual([]);
    expect(result.breakdownNotes).toContain('TikTok conversion breakdown uses TikTok Ads event-specific reporting metrics.');
    expect(result.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ conversionLabel: 'signup_success', count: 5 }),
      expect.objectContaining({ conversionLabel: 'Purchase', count: 3 }),
    ]));
  });

  it('converts attributed CPA-only conversion rows using FX rates when no conversion value is present', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ currency: 'USD' }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ENABLED',
          spend: 12,
          impressions: 100,
          clicks: 10,
          ctr: 10,
          cpc: 1.2,
          cpm: 120,
          conversions: 5,
          cpa: 2.4,
          revenue: 0,
          roas: 0,
          deltas: {},
        },
      ]),
      fetchConversionBreakdown: jest.fn().mockResolvedValue({
        availability: 'available',
        rows: [
          {
            platform: 'google',
            accountId: '1234567890',
            accountName: 'Google Ads 1234567890',
            campaignId: 'camp-1',
            campaignName: 'Investors',
            status: 'ENABLED',
            conversionKey: 'signup_success',
            conversionLabel: 'signup_success',
            sourceLabel: null,
            count: 5,
            value: null,
            attributedCostPerConversion: 12.5,
            availability: 'full',
          },
        ],
      }),
    });

    const fxRateService = {
      getRates: jest.fn().mockResolvedValue(new Map([
        ['2026-04-10:USD:EUR', 0.8],
      ])),
    };
    const service = new ReportingService({} as any, {} as any, fxRateService as any);
    const result = await service.getReportConversionBreakdown(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(fxRateService.getRates).toHaveBeenCalled();
    expect(result.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        attributedCostPerConversion: 10,
        value: null,
      }),
    ]));
  });

  it('returns an available zero-conversion breakdown when supported providers expose no event rows', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ENABLED',
          spend: 5,
          impressions: 50,
          clicks: 5,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: 0,
          deltas: {},
        },
      ]),
      fetchConversionBreakdown: jest.fn().mockResolvedValue({
        availability: 'available',
        rows: [],
      }),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportConversionBreakdown(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.breakdownAvailability).toBe('available');
    expect(result.totalConversions).toBe(0);
    expect(result.rows).toEqual([]);
  });

  it('applies platform, account, and status filters to summary and distribution endpoints', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ENABLED',
          spend: 12,
          impressions: 100,
          clicks: 8,
          ctr: 8,
          cpc: 1.5,
          cpm: 120,
          conversions: 2,
          cpa: 6,
          revenue: 24,
          roas: 2,
          deltas: {},
        },
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-2',
          campaignName: 'Landing',
          status: 'PAUSED',
          spend: 5,
          impressions: 40,
          clicks: 2,
          ctr: 5,
          cpc: 2.5,
          cpm: 125,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: 0,
          deltas: {},
        },
      ]),
    });

    const service = new ReportingService({} as any, {} as any);
    const summaryResult = await service.getReportSummary(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'google',
      accountId: '1234567890',
      status: 'paused',
    });
    const distributionResult = await service.getReportDistribution(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'google',
      accountId: '1234567890',
      status: 'paused',
    });

    expect(summaryResult.summary).toEqual(expect.objectContaining({ spend: 5, revenue: 0, conversions: 0 }));
    expect(distributionResult.spendByCampaign).toEqual([
      expect.objectContaining({ campaignName: 'Landing', value: 5 }),
    ]);
  });

  it('stores only in-range activity campaigns in generated reports by default', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-activity', createdAt: new Date('2026-04-10T08:00:00.000Z') } as any);

    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-paused',
          campaignName: 'Paused but delivered',
          status: 'PAUSED',
          spend: 5,
          impressions: 40,
          clicks: 2,
          ctr: 5,
          cpc: 2.5,
          cpm: 125,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: 0,
          deltas: {},
        },
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-active-zero',
          campaignName: 'Active but stale',
          status: 'ENABLED',
          spend: 0,
          impressions: 0,
          clicks: 0,
          ctr: 0,
          cpc: 0,
          cpm: 0,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: null,
          deltas: {},
        },
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-old-paused',
          campaignName: 'Old paused',
          status: 'PAUSED',
          spend: 0,
          impressions: 0,
          clicks: 0,
          ctr: 0,
          cpc: 0,
          cpm: 0,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: null,
          deltas: {},
        },
      ]),
      fetchConversionBreakdown: jest.fn().mockResolvedValue({
        availability: 'available',
        rows: [],
      }),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.generateReport(testScope, false, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      disableComparison: true,
    });
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;

    expect(result.rows).toEqual([
      expect.objectContaining({ campaignId: 'camp-paused', campaignName: 'Paused but delivered', status: 'PAUSED', spend: 5 }),
    ]);
    expect(result.topCampaigns).toEqual([
      expect.objectContaining({ campaignId: 'camp-paused' }),
    ]);
    expect(createCall.data.campaignRows.create).toEqual([
      expect.objectContaining({ campaignId: 'camp-paused' }),
    ]);
    expect(createCall.data.metricRows.create).toEqual([
      expect.objectContaining({ entityId: 'camp-paused', campaignId: 'camp-paused' }),
    ]);
  });

  it('keeps follow-only ended campaigns in audience-growth summary and follow rankings', async () => {
    mockLiveReportingConfig({
      includedPlatforms: ['META'],
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ platform: 'META', externalAccountId: 'meta-1', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          campaignId: 'camp-ended-follows',
          campaignName: 'Ended but followed',
          status: 'PAUSED',
          spend: 0,
          impressions: 0,
          clicks: 0,
          ctr: 0,
          cpc: 0,
          cpm: 0,
          conversions: 0,
          cpa: null,
          instagramFollows: 4,
          costPerInstagramFollow: null,
          revenue: null,
          roas: null,
          deltas: {},
        },
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          campaignId: 'camp-active-zero',
          campaignName: 'Active but stale',
          status: 'ACTIVE',
          spend: 0,
          impressions: 0,
          clicks: 0,
          ctr: 0,
          cpc: 0,
          cpm: 0,
          conversions: 0,
          cpa: null,
          instagramFollows: 0,
          costPerInstagramFollow: null,
          revenue: null,
          roas: null,
          deltas: {},
        },
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          campaignId: 'camp-old-paused',
          campaignName: 'Old paused',
          status: 'PAUSED',
          spend: 0,
          impressions: 0,
          clicks: 0,
          ctr: 0,
          cpc: 0,
          cpm: 0,
          conversions: 0,
          cpa: null,
          instagramFollows: 0,
          costPerInstagramFollow: null,
          revenue: null,
          roas: null,
          deltas: {},
        },
      ]),
      fetchConversionBreakdown: jest.fn().mockResolvedValue({
        availability: 'partial',
        rows: [
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'camp-ended-follows',
            campaignName: 'Ended but followed',
            status: 'PAUSED',
            conversionKey: 'instagram_follows',
            conversionLabel: 'Instagram follows',
            sourceLabel: 'Meta platform metric',
            count: 4,
            value: null,
            availability: 'partial',
          },
        ],
      }),
    });

    const service = new ReportingService({} as any, {} as any);
    const summaryResult = await service.getReportSummary(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });
    const distributionResult = await service.getReportDistribution(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(summaryResult.summary).toEqual(expect.objectContaining({ spend: 0, impressions: 0, clicks: 0, instagramFollows: 4 }));
    expect(distributionResult.instagramFollowsByCampaign).toEqual([
      expect.objectContaining({ campaignId: 'camp-ended-follows', campaignName: 'Ended but followed', value: 4 }),
    ]);
  });

  it('returns lower-level breakdown rows for the focused campaign when live detail data exists', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);

    const fetchCampaignInsights = jest.fn().mockResolvedValue([
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        campaignId: 'camp-1',
        campaignName: 'Investors',
        status: 'ENABLED',
        spend: 12,
        impressions: 100,
        clicks: 8,
        ctr: 8,
        cpc: 1.5,
        cpm: 120,
        conversions: 2,
        cpa: 6,
        revenue: 24,
        roas: 2,
        deltas: {},
      },
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        campaignId: 'camp-2',
        campaignName: 'Brand',
        status: 'ENABLED',
        spend: 6,
        impressions: 60,
        clicks: 3,
        ctr: 5,
        cpc: 2,
        cpm: 100,
        conversions: 1,
        cpa: 6,
        revenue: 8,
        roas: 1.33,
        deltas: {},
      },
    ]);
    const fetchPerformanceRows = jest.fn().mockResolvedValue([
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        entityLevel: 'subcampaign',
        entityId: 'adset-1',
        entityName: 'Warm Audience',
        campaignId: 'camp-1',
        campaignName: 'Investors',
        status: 'ENABLED',
        spend: 8,
        impressions: 80,
        clicks: 6,
        ctr: 7.5,
        cpc: 1.33,
        cpm: 100,
        conversions: 2,
        cpa: 4,
        revenue: 18,
        roas: 2.25,
      },
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        entityLevel: 'subcampaign',
        entityId: 'adset-2',
        entityName: 'Lookalike',
        campaignId: 'camp-1',
        campaignName: 'Investors',
        status: 'ENABLED',
        spend: 4,
        impressions: 20,
        clicks: 2,
        ctr: 10,
        cpc: 2,
        cpm: 200,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
      {
        platform: 'google',
        accountId: '1234567890',
        accountName: 'Google Ads 1234567890',
        entityLevel: 'subcampaign',
        entityId: 'adset-3',
        entityName: 'Old paused group',
        campaignId: 'camp-2',
        campaignName: 'Brand',
        status: 'PAUSED',
        spend: 6,
        impressions: 60,
        clicks: 3,
        ctr: 5,
        cpc: 2,
        cpm: 100,
        conversions: 1,
        cpa: 6,
        revenue: 8,
        roas: 1.33,
      },
    ]);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights,
      fetchPerformanceRows,
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'google',
      accountId: '1234567890',
      status: 'enabled',
      campaignId: 'camp-1',
      entityLevel: 'adset',
    });

    expect(result.rows).toEqual([
      expect.objectContaining({ entityId: 'adset-1', entityLabel: 'ad group', entityLevel: 'adset', campaignId: 'camp-1' }),
      expect.objectContaining({ entityId: 'adset-2', entityLabel: 'ad group', entityLevel: 'adset', campaignId: 'camp-1' }),
    ]);
    expect(result.rows).toHaveLength(2);
  });

  it('labels Reddit subcampaign breakdown rows as ad groups', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['REDDIT'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ platform: 'REDDIT', externalAccountId: 'reddit-1', name: 'Reddit Main' }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'reddit',
          accountId: 'reddit-1',
          accountName: 'Reddit Main',
          entityLevel: 'subcampaign',
          entityId: 'adg-1',
          entityName: 'Warm Visitors',
          entityType: 'reddit_ad_group',
          adSetId: 'adg-1',
          adSetName: 'Warm Visitors',
          campaignId: 'camp-1',
          campaignName: 'Community Push',
          status: 'ACTIVE',
          spend: 6,
          impressions: 120,
          clicks: 8,
          ctr: 6.67,
          cpc: 0.75,
          cpm: 50,
          conversions: 1,
          cpa: 6,
          revenue: 20,
          roas: 3.33,
        },
      ]),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'reddit',
      accountId: 'reddit-1',
      campaignId: 'camp-1',
      entityLevel: 'adset',
    });

    expect(result.rows).toEqual([
      expect.objectContaining({ entityId: 'adg-1', entityLabel: 'ad group', entityLevel: 'adset', campaignId: 'camp-1' }),
    ]);
  });

  it('labels TikTok subcampaign breakdown rows as ad groups', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['TIKTOK'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ platform: 'TIKTOK', externalAccountId: 'tt-1', name: 'TikTok Main' }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'tiktok',
          accountId: 'tt-1',
          accountName: 'TikTok Main',
          entityLevel: 'subcampaign',
          entityId: 'adg-1',
          entityName: 'Warm Visitors',
          entityType: 'tiktok_ad_group',
          adSetId: 'adg-1',
          adSetName: 'Warm Visitors',
          campaignId: 'camp-1',
          campaignName: 'Community Push',
          status: 'ACTIVE',
          spend: 9,
          impressions: 180,
          clicks: 12,
          ctr: 6.67,
          cpc: 0.75,
          cpm: 50,
          conversions: 2,
          cpa: 4.5,
          revenue: 30,
          roas: 3.33,
        },
      ]),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'tiktok',
      accountId: 'tt-1',
      campaignId: 'camp-1',
      entityLevel: 'adset',
    });

    expect(result.rows).toEqual([
      expect.objectContaining({ entityId: 'adg-1', entityLabel: 'ad group', entityLevel: 'adset', campaignId: 'camp-1' }),
    ]);
  });

  it('filters zero-activity Meta ad set and ad breakdown rows by default', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['META'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ platform: 'META', externalAccountId: 'meta-1', name: 'Meta Main' }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          entityLevel: 'subcampaign',
          entityId: 'ad-1',
          entityName: 'Paused ad with spend',
          entityType: 'meta_ad',
          adSetId: 'adset-1',
          adSetName: 'Paused ad set with spend',
          campaignId: 'camp-1',
          campaignName: 'Creator Growth',
          status: 'PAUSED',
          spend: 6,
          impressions: 120,
          clicks: 8,
          ctr: 6.67,
          cpc: 0.75,
          cpm: 50,
          conversions: 1,
          cpa: 6,
          revenue: 0,
          roas: 0,
        },
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          entityLevel: 'subcampaign',
          entityId: 'ad-2',
          entityName: 'Active but stale ad',
          entityType: 'meta_ad',
          adSetId: 'adset-2',
          adSetName: 'Active but stale ad set',
          campaignId: 'camp-1',
          campaignName: 'Creator Growth',
          status: 'ACTIVE',
          spend: 0,
          impressions: 0,
          clicks: 0,
          ctr: 0,
          cpc: 0,
          cpm: 0,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: null,
        },
        {
          platform: 'meta',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          entityLevel: 'subcampaign',
          entityId: 'ad-3',
          entityName: 'Old paused ad',
          entityType: 'meta_ad',
          adSetId: 'adset-3',
          adSetName: 'Old paused ad set',
          campaignId: 'camp-1',
          campaignName: 'Creator Growth',
          status: 'PAUSED',
          spend: 0,
          impressions: 0,
          clicks: 0,
          ctr: 0,
          cpc: 0,
          cpm: 0,
          conversions: 0,
          cpa: null,
          revenue: 0,
          roas: null,
        },
      ]),
    });

    const service = new ReportingService({} as any, {} as any);
    const adSetResult = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'meta',
      accountId: 'meta-1',
      campaignId: 'camp-1',
      entityLevel: 'adset',
    });
    const adResult = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'meta',
      accountId: 'meta-1',
      campaignId: 'camp-1',
      entityLevel: 'ad',
    });

    expect(adSetResult.rows).toEqual([
      expect.objectContaining({ entityId: 'adset-1', entityName: 'Paused ad set with spend', status: 'PAUSED', spend: 6 }),
    ]);
    expect(adResult.rows).toEqual([
      expect.objectContaining({ entityId: 'ad-1', entityName: 'Paused ad with spend', status: 'PAUSED', spend: 6 }),
    ]);
  });

  it('does not fake lower-level breakdown rows when only campaign fallback data exists', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount()] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform: 'google',
          accountId: '1234567890',
          accountName: 'Google Ads 1234567890',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ENABLED',
          spend: 12,
          impressions: 100,
          clicks: 8,
          ctr: 8,
          cpc: 1.5,
          cpm: 120,
          conversions: 2,
          cpa: 6,
          revenue: 24,
          roas: 2,
          deltas: {},
        },
      ]),
      fetchPerformanceRows: jest.fn().mockResolvedValue([]),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'google',
      accountId: '1234567890',
      campaignId: 'camp-1',
      entityLevel: 'adset',
    });

    expect(result.rows).toEqual([]);
  });

  it('does not mark reconnect required for read-only metric fallback queries', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([buildConnectedAccount({
      id: 'account-1',
      externalAccountId: 'google-1',
      name: 'Google Main',
      platform: 'GOOGLE',
      connectionId: 'conn-1',
    })] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    mockedGetAdsProvider.mockReturnValue({
      fetchPerformanceRows: jest.fn().mockRejectedValue(reconnectError),
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        buildGeneratedReportRow({
          accountId: 'google-1',
          accountName: 'Google Main',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          spend: 12,
        }),
      ]),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      entityLevel: 'campaign',
      allowReadMaintenance: false,
      createConfigIfMissing: false,
    });

    expect(result.rows).toEqual([
      expect.objectContaining({ entityId: 'camp-1', entityName: 'Investors', spend: 12 }),
    ]);
    expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.create).not.toHaveBeenCalled();
  });

  it('returns focused breakdown rows with partial-data warnings when one account needs reconnect', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE', 'META'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'good-account', name: 'Google Main', platform: 'GOOGLE', connectionId: 'conn-1' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'bad-account', name: 'Meta Main', platform: 'META', connectionId: 'conn-2' }),
    ] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => {
      if (platform === 'google') {
        return {
          fetchCampaignInsights: jest.fn().mockResolvedValue([
            {
              platform: 'google',
              accountId: 'good-account',
              accountName: 'Google Main',
              campaignId: 'camp-1',
              campaignName: 'Investors',
              status: 'ENABLED',
              spend: 12,
              impressions: 100,
              clicks: 8,
              ctr: 8,
              cpc: 1.5,
              cpm: 120,
              conversions: 2,
              cpa: 6,
              revenue: 24,
              roas: 2,
              deltas: {},
            },
          ]),
          fetchPerformanceRows: jest.fn().mockResolvedValue([
            {
              platform: 'google',
              accountId: 'good-account',
              accountName: 'Google Main',
              entityLevel: 'campaign',
              entityId: 'camp-1',
              entityName: 'Investors',
              campaignId: 'camp-1',
              campaignName: 'Investors',
              status: 'ENABLED',
              spend: 12,
              impressions: 100,
              clicks: 8,
              ctr: 8,
              cpc: 1.5,
              cpm: 120,
              conversions: 2,
              cpa: 6,
              revenue: 24,
              roas: 2,
            },
          ]),
        };
      }

      return {
        fetchCampaignInsights: jest.fn().mockRejectedValue(reconnectError),
        fetchPerformanceRows: jest.fn(),
      };
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportBreakdown(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      entityLevel: 'campaign',
    });

    expect(result.rows).toEqual([
      expect.objectContaining({ platform: 'google', entityId: 'camp-1', campaignId: 'camp-1' }),
    ]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: expect.stringContaining('Meta Main'),
      }),
    ]);
  });

  it('skips reconnect-failing accounts while still returning trend data from healthy accounts', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE', 'META'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: 'good-account',
        name: 'Google Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        externalAccountId: 'bad-account',
        name: 'Meta Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-2',
          userId: 'user-1',
          platform: 'META',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchCampaignInsightsTimeline: jest.fn().mockImplementation(async (_context: unknown, account: { accountId: string }) => {
        if (platform === 'meta' && account.accountId === 'bad-account') {
          throw reconnectError;
        }

        return [{
          date: '2026-04-10',
          rows: [{
            platform: 'google',
            accountId: 'good-account',
            accountName: 'Google Main',
            campaignId: 'camp-1',
            campaignName: 'Investors',
            status: 'ENABLED',
            spend: 12,
            impressions: 100,
            clicks: 8,
            ctr: 8,
            cpc: 1.5,
            cpm: 120,
            conversions: 2,
            cpa: 6,
            revenue: 24,
            roas: 2,
            deltas: {},
          }],
        }];
      }),
    }));

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.points).toEqual([
      expect.objectContaining({
        date: '2026-04-10',
        rows: [expect.objectContaining({ accountId: 'good-account', spend: 12 })],
        summary: expect.objectContaining({ spend: 12 }),
      }),
    ]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: expect.stringContaining('Meta Main'),
      }),
    ]);
    expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-2', credentialRevision: 0, status: 'CONNECTED' },
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('skips provider-side report fetch failures while still returning trend data from healthy accounts', async () => {
    const providerError = {
      response: {
        status: 400,
        data: { message: 'Invalid query parameters passed to request' },
      },
      message: 'Request failed with status code 400',
    };

    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'good-account',
        name: 'Google Main',
        platform: 'GOOGLE',
        connectionId: 'conn-1',
      }),
      buildConnectedAccount({
        id: 'account-2',
        externalAccountId: 'linkedin-account',
        name: 'LinkedIn Main',
        platform: 'LINKEDIN',
        connectionId: 'conn-2',
      }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'linkedin') => ({
      fetchCampaignInsightsTimeline: jest.fn().mockImplementation(async () => {
        if (platform === 'linkedin') {
          throw providerError;
        }

        return [{
          date: '2026-04-10',
          rows: [buildGeneratedReportRow({
            accountId: 'good-account',
            accountName: 'Google Main',
            spend: 12,
          })],
        }];
      }),
    }));

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.points).toEqual([
      expect.objectContaining({
        date: '2026-04-10',
        rows: [expect.objectContaining({ accountId: 'good-account', spend: 12 })],
      }),
    ]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: 'Live analytics excluded LinkedIn Main (LinkedIn Ads) because provider reporting could not be fetched.',
        affectedAccounts: [
          expect.objectContaining({
            accountId: 'linkedin-account',
            accountName: 'LinkedIn Main',
            platform: 'linkedin',
            reason: 'provider_unavailable',
          }),
        ],
      }),
    ]);
    expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
  });

  it('returns an unavailable trend, not zeros, when every selected account has a recoverable provider failure', async () => {
    const providerError = {
      response: {
        status: 400,
        data: { message: 'Invalid query parameters passed to request' },
      },
      message: 'Request failed with status code 400',
    };

    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'linkedin-account',
        name: 'LinkedIn Main',
        platform: 'LINKEDIN',
        connectionId: 'conn-1',
      }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsightsTimeline: jest.fn().mockRejectedValue(providerError),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.points).toEqual([]);
    expect(result.provenance).toEqual(expect.objectContaining({ completeness: 'unavailable', unavailableAccountScopeKeys: ['linkedin:linkedin-account'] }));
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        affectedAccounts: [
          expect.objectContaining({
            accountId: 'linkedin-account',
            platform: 'linkedin',
            reason: 'provider_unavailable',
          }),
        ],
      }),
    ]);
    expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
  });

  it('does not mark reconnect required for read-only trend queries', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'good-account',
        name: 'Google Main',
        platform: 'GOOGLE',
        connectionId: 'conn-1',
      }),
      buildConnectedAccount({
        id: 'account-2',
        externalAccountId: 'bad-account',
        name: 'Meta Main',
        platform: 'META',
        connectionId: 'conn-2',
      }),
    ] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => ({
      fetchCampaignInsightsTimeline: jest.fn().mockImplementation(async (_context: unknown, account: { accountId: string }) => {
        if (platform === 'meta' && account.accountId === 'bad-account') {
          throw reconnectError;
        }

        return [{
          date: '2026-04-10',
          rows: [buildGeneratedReportRow({
            accountId: 'good-account',
            accountName: 'Google Main',
            spend: 12,
          })],
        }];
      }),
    }));

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportTrend(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      allowReadMaintenance: false,
      createConfigIfMissing: false,
    });

    expect(result.points).toEqual([
      expect.objectContaining({
        date: '2026-04-10',
        rows: [expect.objectContaining({ accountId: 'good-account', spend: 12 })],
      }),
    ]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: expect.stringContaining('Meta Main'),
      }),
    ]);
    expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.create).not.toHaveBeenCalled();
  });

  it('skips reconnect-failing accounts for summary and distribution analytics', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE', 'META'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: 'good-account',
        name: 'Google Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        externalAccountId: 'bad-account',
        name: 'Meta Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-2',
          userId: 'user-1',
          platform: 'META',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-3',
        externalAccountId: 'ignored-account',
        name: 'Reconnect Required',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-3',
          userId: 'user-1',
          platform: 'META',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'RECONNECT_REQUIRED',
        },
      },
    ] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    const fetchCampaignInsights = jest.fn().mockImplementation(async (_context: unknown, account: { accountId: string }) => {
      if (account.accountId === 'bad-account') {
        throw reconnectError;
      }

      return [{
        platform: 'google',
        accountId: 'good-account',
        accountName: 'Google Main',
        campaignId: 'camp-1',
        campaignName: 'Investors',
        status: 'ENABLED',
        spend: 12,
        impressions: 100,
        clicks: 8,
        ctr: 8,
        cpc: 1.5,
        cpm: 120,
        conversions: 2,
        cpa: 6,
        revenue: 24,
        roas: 2,
        deltas: {},
      }];
    });
    mockedGetAdsProvider.mockReturnValue({ fetchCampaignInsights });

    const service = new ReportingService({} as any, {} as any);
    const summaryResult = await service.getReportSummary(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });
    const distributionResult = await service.getReportDistribution(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(summaryResult.summary).toEqual(expect.objectContaining({ spend: 12, revenue: 0, conversions: 2 }));
    expect(distributionResult.spendByPlatform).toEqual([{ platform: 'google', value: 12 }]);
    expect(summaryResult.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: expect.stringContaining('Meta Main'),
      }),
    ]);
    expect(distributionResult.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: expect.stringContaining('Meta Main'),
      }),
    ]);
    expect(fetchCampaignInsights).toHaveBeenCalledTimes(4);
    expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-2', credentialRevision: 0, status: 'CONNECTED' },
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('skips reconnect-failing accounts while still returning hourly cells from healthy accounts', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE', 'META'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: 'good-account',
        name: 'Google Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        externalAccountId: 'bad-account',
        name: 'Meta Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-2',
          userId: 'user-1',
          platform: 'META',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => {
      if (platform === 'google') {
        return {
          supportsHourlyBreakdown: jest.fn(() => true),
          fetchCampaignInsightsHourly: jest.fn().mockResolvedValue([
            {
              dayOfWeek: 4,
              hour: 14,
              rows: [{
                platform: 'google',
                accountId: 'good-account',
                accountName: 'Google Main',
                campaignId: 'camp-1',
                campaignName: 'Investors',
                status: 'ENABLED',
                spend: 12,
                impressions: 100,
                clicks: 8,
                ctr: 8,
                cpc: 1.5,
                cpm: 120,
                conversions: 2,
                cpa: 6,
                revenue: 24,
                roas: 2,
                deltas: {},
              }],
            },
          ]),
        };
      }

      return {
        supportsHourlyBreakdown: jest.fn(() => true),
        fetchCampaignInsightsHourly: jest.fn().mockRejectedValue(reconnectError),
      };
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.cells).toEqual([
      expect.objectContaining({ dayOfWeek: 4, hour: 14, summary: expect.objectContaining({ spend: 12 }) }),
    ]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: expect.stringContaining('Meta Main'),
      }),
    ]);
    expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-2', credentialRevision: 0, status: 'CONNECTED' },
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('does not mark reconnect required for read-only hourly queries', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'good-account',
        name: 'Google Main',
        platform: 'GOOGLE',
        connectionId: 'conn-1',
      }),
      buildConnectedAccount({
        id: 'account-2',
        externalAccountId: 'bad-account',
        name: 'Meta Main',
        platform: 'META',
        connectionId: 'conn-2',
      }),
    ] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'meta') => {
      if (platform === 'google') {
        return {
          supportsHourlyBreakdown: jest.fn(() => true),
          fetchCampaignInsightsHourly: jest.fn().mockResolvedValue([
            {
              dayOfWeek: 4,
              hour: 14,
              rows: [buildGeneratedReportRow({
                accountId: 'good-account',
                accountName: 'Google Main',
                spend: 12,
              })],
            },
          ]),
        };
      }

      return {
        supportsHourlyBreakdown: jest.fn(() => true),
        fetchCampaignInsightsHourly: jest.fn().mockRejectedValue(reconnectError),
      };
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      allowReadMaintenance: false,
      createConfigIfMissing: false,
    });

    expect(result.cells).toEqual([
      expect.objectContaining({ dayOfWeek: 4, hour: 14, summary: expect.objectContaining({ spend: 12 }) }),
    ]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'partial_live_data',
        message: expect.stringContaining('Meta Main'),
      }),
    ]);
    expect(mockedPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.create).not.toHaveBeenCalled();
  });

  it('returns a temporary failure state instead of throwing when hourly provider fetches fail recoverably', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['TIKTOK'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'tt-1',
        name: 'TikTok Main',
        platform: 'TIKTOK',
        connectionId: 'conn-tt',
      }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      supportsHourlyBreakdown: jest.fn(() => true),
      fetchCampaignInsightsHourly: jest.fn().mockRejectedValue(Object.assign(new Error('TikTok hourly service temporarily unavailable'), {
        response: { status: 503 },
      })),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.cells).toEqual([]);
    expect(result.availability).toEqual({
      status: 'temporary_failure',
      failedPlatforms: ['tiktok'],
    });
    expect(result.unsupportedPlatforms).toEqual([]);
  });

  it('keeps hourly cells available when one provider fails temporarily', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE', 'TIKTOK'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'google-1',
        name: 'Google Main',
        platform: 'GOOGLE',
        connectionId: 'conn-go',
      }),
      buildConnectedAccount({
        id: 'account-2',
        externalAccountId: 'tt-1',
        name: 'TikTok Main',
        platform: 'TIKTOK',
        connectionId: 'conn-tt',
      }),
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'tiktok') => {
      if (platform === 'google') {
        return {
          supportsHourlyBreakdown: jest.fn(() => true),
          fetchCampaignInsightsHourly: jest.fn().mockResolvedValue([
            {
              dayOfWeek: 4,
              hour: 14,
              rows: [{
                platform: 'google',
                accountId: 'google-1',
                accountName: 'Google Main',
                campaignId: 'camp-1',
                campaignName: 'Investors',
                status: 'ENABLED',
                spend: 12,
                impressions: 100,
                clicks: 8,
                ctr: 8,
                cpc: 1.5,
                cpm: 120,
                conversions: 2,
                cpa: 6,
                revenue: 24,
                roas: 2,
                deltas: {},
              }],
            },
          ]),
        };
      }

      return {
        supportsHourlyBreakdown: jest.fn(() => true),
        fetchCampaignInsightsHourly: jest.fn().mockRejectedValue(Object.assign(new Error('TikTok hourly service temporarily unavailable'), {
          response: { status: 503 },
        })),
      };
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.cells).toEqual([
      expect.objectContaining({ dayOfWeek: 4, hour: 14, summary: expect.objectContaining({ spend: 12 }) }),
    ]);
    expect(result.availability).toEqual({
      status: 'available',
      failedPlatforms: ['tiktok'],
    });
    expect(result.unsupportedPlatforms).toEqual([]);
  });

  it('treats explicit provider unsupported messages as an hourly unsupported state', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['TIKTOK'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'tt-1',
        name: 'TikTok Main',
        platform: 'TIKTOK',
        connectionId: 'conn-tt',
      }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      supportsHourlyBreakdown: jest.fn(() => true),
      fetchCampaignInsightsHourly: jest.fn().mockRejectedValue(new Error('Hourly reporting is not supported for this report type')),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.cells).toEqual([]);
    expect(result.availability).toEqual({
      status: 'unsupported',
      failedPlatforms: [],
    });
    expect(result.unsupportedPlatforms).toEqual(['tiktok']);
  });

  it('treats provider payload unsupported messages as an hourly unsupported state even when the top-level error is generic', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['TIKTOK'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'tt-1',
        name: 'TikTok Main',
        platform: 'TIKTOK',
        connectionId: 'conn-tt',
      }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      supportsHourlyBreakdown: jest.fn(() => true),
      fetchCampaignInsightsHourly: jest.fn().mockRejectedValue(Object.assign(new Error('Request failed with status code 400'), {
        response: {
          status: 400,
          data: {
            message: 'stat_time_hour is not supported for this report type',
          },
        },
      })),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.cells).toEqual([]);
    expect(result.availability).toEqual({
      status: 'unsupported',
      failedPlatforms: [],
    });
    expect(result.unsupportedPlatforms).toEqual(['tiktok']);
  });

  it('treats nested provider detail messages as an hourly unsupported state when the top-level 400 is generic', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({
        id: 'account-1',
        externalAccountId: 'google-1',
        name: 'Google Main',
        platform: 'GOOGLE',
        connectionId: 'conn-go',
      }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      supportsHourlyBreakdown: jest.fn(() => true),
      fetchCampaignInsightsHourly: jest.fn().mockRejectedValue(Object.assign(new Error('Request failed with status code 400'), {
        response: {
          status: 400,
          data: {
            error: {
              message: 'Request contains an invalid argument.',
              details: [{
                errors: [{
                  message: 'segments.hour is not supported for this request',
                }],
              }],
            },
          },
        },
      })),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.cells).toEqual([]);
    expect(result.availability).toEqual({
      status: 'unsupported',
      failedPlatforms: [],
    });
    expect(result.unsupportedPlatforms).toEqual(['google']);
  });

  it('surfaces a reconnect error when every trend account fails to refresh', async () => {
    const reconnectError = new Error('Reconnect required');

    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: 'bad-account',
        name: 'Google Main',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedIsProviderReconnectError.mockImplementation((error) => error === reconnectError);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsightsTimeline: jest.fn().mockRejectedValue(reconnectError),
    });

    const service = new ReportingService({} as any, {} as any);

    await expect(service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' })).rejects.toThrow(
      'Reconnect your ad platform accounts before using the trend view',
    );
    expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-1', credentialRevision: 0, status: 'CONNECTED' },
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('rejects trend requests when only mock or no live accounts are available', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-mock',
        externalAccountId: 'google-demo',
        name: 'Google Ads Demo',
        currency: 'USD',
        timezone: 'UTC',
        metadata: { source: 'mock' },
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-mock',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          metadata: { source: 'mock' },
          status: 'CONNECTED',
        },
      },
    ] as any);

    const service = new ReportingService({} as any, {} as any);

    await expect(service.getReportTrend(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' })).rejects.toThrow(
      'Select at least one connected live ad account before using the trend view',
    );
  });

  it('returns hourly heatmap cells with unsupported platforms listed separately', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE', 'TIKTOK'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
      {
        id: 'account-2',
        externalAccountId: 'tt-1',
        name: 'TikTok Ads 1',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-2',
          userId: 'user-1',
          platform: 'TIKTOK',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedGetAdsProvider.mockImplementation((platform: 'google' | 'tiktok') => {
      if (platform === 'google') {
        return {
          supportsHourlyBreakdown: jest.fn(() => true),
          fetchCampaignInsightsHourly: jest.fn().mockResolvedValue([
            {
              dayOfWeek: 4,
              hour: 14,
              rows: [
                {
                  platform: 'google',
                  accountId: '1234567890',
                  accountName: 'Google Ads 1234567890',
                  campaignId: 'camp-1',
                  campaignName: 'Investors',
                  status: 'ENABLED',
                  spend: 12,
                  impressions: 100,
                  clicks: 8,
                  ctr: 8,
                  cpc: 1.5,
                  cpm: 120,
                  conversions: 1,
                  cpa: 12,
                  revenue: 20,
                  roas: 1.67,
                  deltas: {},
                },
              ],
            },
          ]),
        };
      }

      return { supportsHourlyBreakdown: jest.fn(() => false) };
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.cells).toEqual([
      expect.objectContaining({ dayOfWeek: 4, dayLabel: 'Thu', hour: 14, summary: expect.objectContaining({ spend: 12 }) }),
    ]);
    expect(result.unsupportedPlatforms).toEqual(['tiktok']);
  });

  it('applies account and status filters to hourly heatmap cells', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      reportPeriod: 'YESTERDAY',
      includedPlatforms: ['GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        externalAccountId: '1234567890',
        name: 'Google Ads 1234567890',
        currency: 'EUR',
        timezone: 'UTC',
        metadata: null,
        platformConnection: {
        credentialRevision: 0,
          id: 'conn-1',
          userId: 'user-1',
          platform: 'GOOGLE',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: new Date('2099-04-20T00:00:00.000Z'),
          metadata: null,
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      supportsHourlyBreakdown: jest.fn(() => true),
      fetchCampaignInsightsHourly: jest.fn().mockResolvedValue([
        {
          dayOfWeek: 4,
          hour: 14,
          rows: [
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Google Ads 1234567890',
              campaignId: 'camp-1',
              campaignName: 'Investors',
              status: 'ENABLED',
              spend: 12,
              impressions: 100,
              clicks: 8,
              ctr: 8,
              cpc: 1.5,
              cpm: 120,
              conversions: 1,
              cpa: 12,
              revenue: 20,
              roas: 1.67,
              deltas: {},
            },
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Google Ads 1234567890',
              campaignId: 'camp-2',
              campaignName: 'Landing',
              status: 'PAUSED',
              spend: 5,
              impressions: 40,
              clicks: 2,
              ctr: 5,
              cpc: 2.5,
              cpm: 125,
              conversions: 0,
              cpa: null,
              revenue: 0,
              roas: 0,
              deltas: {},
            },
          ],
        },
      ]),
    });

    const service = new ReportingService({} as any, {} as any);
    const result = await service.getReportHourly(testScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      accountId: '1234567890',
      status: 'paused',
    });

    expect(result.cells).toEqual([
      expect.objectContaining({
        dayOfWeek: 4,
        dayLabel: 'Thu',
        hour: 14,
        rows: [expect.objectContaining({ campaignName: 'Landing', spend: 5 })],
        summary: expect.objectContaining({ spend: 5, revenue: 0, conversions: 0 }),
      }),
    ]);
  });

  it('generates and delivers an empty standard report when no live ad accounts are selected', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'USD' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'PREVIOUS_PERIOD',
      includedPlatforms: ['META', 'GOOGLE'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL', 'TELEGRAM'],
      isEnabled: true,
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-empty-no-accounts', createdAt: new Date('2026-04-11T08:00:00.000Z') } as any);
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };
    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };

    const service = new ReportingService(telegramService as any, emailService as any, buildFxRateService({}) as any);
    const result = await service.generateReport(testScope, true, { startDate: '2026-04-10', endDate: '2026-04-10' });
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;

    expect(result.rows).toEqual([]);
    expect(result.topCampaigns).toEqual([]);
    expect(result.issues).toEqual([]);
    expect(result.summary).toEqual(expect.objectContaining({
      spend: 0,
      impressions: 0,
      clicks: 0,
      conversions: null,
      revenue: null,
      roas: null,
    }));
    expect(createCall.data.campaignRows.create).toEqual([]);
    expect(createCall.data.metricRows.create).toEqual([]);
    expect(createCall.data.summary).toEqual(expect.objectContaining({ spend: 0, currency: 'USD' }));
    expect(mockedGetAdsProvider).not.toHaveBeenCalled();
    expect(telegramService.sendReport).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      result.message,
    );
    expect(emailService.sendAdPulseReportEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'ops@example.com',
      text: result.message,
    }));
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-empty-no-accounts' },
      data: {
        status: 'SUCCESS',
        completedAt: expect.any(Date),
      },
    });
  });

  it('generates an empty report instead of falling back to mock rows when connected live accounts return no data', async () => {
    mockLiveReportingConfig();
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: '1234567890', currency: 'EUR', platform: 'GOOGLE' }),
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-empty-live-data', createdAt: new Date('2026-04-11T08:00:00.000Z') } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildStoredRun({
        campaignRows: [
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            accountName: 'Google Ads 1234567890',
            campaignId: 'stale-campaign',
            campaignName: 'Stale Search',
            status: 'ENABLED',
            spend: 1000,
            impressions: 10000,
            clicks: 1000,
            ctr: 10,
            cpc: 1,
            cpm: 100,
            conversions: 0,
            cpa: null,
            instagramFollows: null,
            costPerInstagramFollow: null,
            instagramProfileVisits: null,
            costPerInstagramProfileVisit: null,
            revenue: 0,
            roas: 0,
            deltas: {},
          },
        ],
      }),
    ] as any);
    mockedGetAdsProvider.mockReturnValue({
      fetchCampaignInsights: jest.fn().mockResolvedValue([]),
    });

    const service = new ReportingService({} as any, {} as any);

    const result = await service.generateReport(testScope, false, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      disableComparison: true,
    });
    const createCall = mockedPrisma.reportRun.create.mock.calls.at(-1)?.[0] as any;

    expect(result.rows).toEqual([]);
    expect(result.summary).toEqual(expect.objectContaining({
      spend: 0,
      clicks: 0,
      conversions: null,
      revenue: 0,
      roas: null,
    }));
    expect(result.message).toContain('No fresh campaign or ad-set rows are available for this brief yet.');
    expect(result.message).not.toContain('Stale Search');
    expect(createCall.data.campaignRows.create).toEqual([]);
    expect(createCall.data.metricRows.create).toEqual([]);
  });

  it('does not mark a report delivered when email sending is skipped', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['META'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'meta-1', currency: 'EUR', platform: 'META' }),
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-2', createdAt: new Date('2026-04-11T08:00:00.000Z') } as any);
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(false) };

    mockedGetAdsProvider.mockImplementation((platform: 'meta' | 'google') => ({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform,
          accountId: `${platform}-account-1`,
          accountName: `${platform} account`,
          campaignId: `${platform}-campaign`,
          campaignName: `${platform} campaign`,
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
      ]),
    }));

    const service = new ReportingService({ sendReport: jest.fn().mockResolvedValue({ delivered: false }) } as any, emailService as any);
    await service.generateReport(testScope, true);

    expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalledWith({
      where: { id: 'cfg-1' },
      data: { lastDeliveredAt: expect.any(Date) },
    });
    expect(mockedPrisma.reportRun.update).toHaveBeenCalledWith({
      where: { id: 'run-2' },
      data: {
        status: 'FAILED',
        completedAt: expect.any(Date),
      },
    });
  });

  it('sends on-demand Telegram reports with an override period', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['META'], deliveryChannels: ['EMAIL'] });
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: false } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'meta-1', currency: 'EUR', platform: 'META' }),
    ] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-11', createdAt: new Date('2026-04-11T08:00:00.000Z') } as any);
    mockedGetAdsProvider.mockImplementation((platform: 'meta') => ({
      fetchCampaignInsights: jest.fn().mockResolvedValue([
        {
          platform,
          accountId: `${platform}-account-1`,
          accountName: `${platform} account`,
          campaignId: `${platform}-campaign`,
          campaignName: `${platform} campaign`,
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
      ]),
    }));
    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };

    const service = new ReportingService(telegramService as any, emailService as any);
    const result = await service.sendTelegramOnDemandReport(testScope, 'last7Days');

    expect(result.periodLabel).toBe('Last 7 days');
    expect(result.deliveryChannels).toEqual(['telegram']);
    expect(telegramService.sendReport).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      result.message,
      { force: true },
    );
    expect(result.message).toContain('AdPulse operator brief / Last 7 days');
    expect(emailService.sendAdPulseReportEmail).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.update).not.toHaveBeenCalled();
  });

  it('builds scheduled delivery from the latest full-scope Insights output, payments report, and matching Insights link', async () => {
    const originalFrontendUrl = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.example.com';
    const { InsightsService } = await import('../../../modules/adPulse/insights/service');
    const getDailyInsightsSpy = jest.spyOn(InsightsService.prototype, 'getDailyInsights').mockResolvedValue({
      range: { start: '2026-03-28', end: '2026-04-10' },
      summary: 'Insights page story should drive delivery.',
      brief: 'Insights page story should drive delivery.',
      accountDecisionSummary: {
        accountNarrative: 'Insights page story should drive delivery.',
        primaryRecommendation: 'Hold budget flat until the challenger gets another full day.',
        primaryAction: 'monitor',
        currentLeaderCampaignId: null,
        noClearLeaderReason: 'No clear leader is visible yet.',
        nextDecisionCondition: 'Recheck after one complete day.',
        recheckInDays: 1,
        sharedCaveats: ['Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'],
        supportingSignals: [],
        consolidationReadiness: 'too_early',
        campaignRoles: [],
        groupDecisions: [],
      },
      sharedCaveats: ['Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.'],
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      overview: { evaluatedCampaigns: 0, fixNow: 0, opportunities: 0, watch: 0, learning: 0, stable: 0 },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 14,
        latestDataDate: '2026-04-10',
      },
    } as any);
    mockedPrisma.paymentRecord.findMany.mockResolvedValueOnce([{
      provider: 'stripe',
      externalPaymentId: 'pay-1',
      externalCustomerId: 'cus-1',
      customerEmail: null,
      amount: 99,
      currency: 'EUR',
      occurredAt: new Date('2026-04-10T12:00:00.000Z'),
      metadata: null,
      sourceType: 'product',
      sourceLabel: 'Course',
      productName: null,
      priceName: null,
    }] as any);

    try {
      const delivery = await (reportDeliveryContent.buildInsightDeliveryContent as any)(testScope, {
        range: { start: '2026-04-10', end: '2026-04-10' },
        periodLabel: '10 Apr 2026',
        runId: 'run-1',
        reportSummary: {
          clicks: 10,
          conversions: 1,
          conversionRate: 10,
          costPerInstagramFollow: null,
          cpa: 20,
          cpc: 2,
          cpm: 20,
          ctr: 1,
          impressions: 1000,
          instagramFollows: null,
          revenue: 50,
          roas: 2.5,
          spend: 20,
        },
        comparisonSummary: {
          clicks: 20,
          conversions: 2,
          conversionRate: 10,
          costPerInstagramFollow: null,
          cpa: 20,
          cpc: 2,
          cpm: 20,
          ctr: 1,
          impressions: 2000,
          instagramFollows: null,
          revenue: 100,
          roas: 2.5,
          spend: 40,
        },
        conversionBreakdown: null,
        currency: 'EUR',
        useLatestInsightsView: true,
        warnings: [],
      }, jest.fn());
      const [, insightsRequest] = getDailyInsightsSpy.mock.calls[0];

      expect(insightsRequest).toEqual(expect.objectContaining({
        startDate: '2026-03-28',
        endDate: '2026-04-10',
        forceFresh: true,
        persistSnapshot: false,
      }));
      expect(insightsRequest).not.toHaveProperty('limit');
      expect(delivery.message).toContain('AdPulse operator brief / 28 Mar 2026 to 10 Apr 2026');
      expect(delivery.message).not.toContain('Every campaign and ad set');
      expect(delivery.message).toContain('No fresh campaign or ad-set rows are available for this brief yet.');
      expect(delivery.message).toContain('Audience\nNo audience follower rows are available for this range yet.');
      expect(delivery.message).not.toContain('Notes\n');
      expect(delivery.message).toContain('Source | Net received | Payments | Gross | Refunds');
      expect(delivery.message).toContain('Stripe | €99 | 1 | €99 | €0');
      expect(delivery.message).toContain('Open Insights: https://app.example.com/app/insights?startDate=2026-03-28&endDate=2026-04-10&scope=full&workspaceId=workspace-1');
      expect(delivery.html).toContain('Open Insights');
      expect(delivery.html).toContain('href="https://app.example.com/app/insights?startDate=2026-03-28&amp;endDate=2026-04-10&amp;scope=full&amp;workspaceId=workspace-1"');
      expect(delivery.range).toEqual({ start: '2026-03-28', end: '2026-04-10' });
      expect(delivery.urgentAlertSnapshot).toEqual(expect.objectContaining({
        insights: [],
        anomalies: [],
        paymentsReport: expect.objectContaining({
          currency: 'EUR',
          summary: expect.objectContaining({ netReceived: 99, paymentCount: 1 }),
        }),
        reportSummary: null,
        comparisonSummary: null,
      }));
    } finally {
      getDailyInsightsSpy.mockRestore();
      if (originalFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = originalFrontendUrl;
      }
    }
  });

  it('keeps scheduled delivery available when payment reporting fails', async () => {
    const { InsightsService } = await import('../../../modules/adPulse/insights/service');
    const getDailyInsightsSpy = jest.spyOn(InsightsService.prototype, 'getDailyInsights').mockResolvedValue({
      range: { start: '2026-04-10', end: '2026-04-10' },
      summary: 'No urgent issue stands out.',
      brief: 'No urgent issue stands out.',
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      overview: { evaluatedCampaigns: 0, fixNow: 0, opportunities: 0, watch: 0, learning: 0, stable: 0 },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 1,
        latestDataDate: '2026-04-10',
      },
    } as any);
    mockedPrisma.paymentRecord.findMany.mockRejectedValueOnce(new Error('payments offline'));

    try {
      const delivery = await (reportDeliveryContent.buildInsightDeliveryContent as any)(testScope, {
        range: { start: '2026-04-10', end: '2026-04-10' },
        periodLabel: '10 Apr 2026',
        warnings: [],
      }, jest.fn());

      expect(delivery.message).toContain('Payments unavailable: Payment data could not be loaded for this brief.');
    } finally {
      getDailyInsightsSpy.mockRestore();
    }
  });

  it('generates production reports without connected ad accounts', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AD_PULSE_ALLOW_MOCK_DATA = 'false';

    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com' } as any);
    mockedPrisma.notificationChannel.upsert.mockResolvedValue({} as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({
      id: 'cfg-1',
      userId: 'user-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'DAILY',
      deliveryWeekday: 1,
      reportPeriod: 'YESTERDAY',
      comparisonMode: 'PREVIOUS_PERIOD',
      includedPlatforms: ['META'],
      includedAccountIds: [],
      deliveryChannels: ['EMAIL'],
      isEnabled: true,
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-empty-production', createdAt: new Date('2026-04-11T08:00:00.000Z') } as any);

    const service = new ReportingService({} as any, {} as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Production empty report.',
      html: '<p>Production empty report.</p>',
    });

    const result = await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.rows).toEqual([]);
    expect(result.message).toBe('Production empty report.');
    expect(mockedPrisma.reportRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'RUNNING',
        campaignRows: { create: [] },
        metricRows: { create: [] },
      }),
    }));
    expect(mockedGetAdsProvider).not.toHaveBeenCalled();
  });

  it('does not build daily reports from mock-source ad accounts', async () => {
    mockLiveReportingConfig({ includedPlatforms: ['GOOGLE'], deliveryChannels: ['EMAIL'] });
    const mockAccount = buildConnectedAccount();
    mockAccount.platformConnection.metadata = { source: 'mock_seed' };
    mockedPrisma.adAccount.findMany.mockResolvedValue([mockAccount] as any);
    mockedPrisma.reportRun.create.mockResolvedValue({ id: 'run-no-mock-data', createdAt: new Date('2026-04-11T08:00:00.000Z') } as any);

    const service = new ReportingService({} as any, {} as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'No mock data report.',
      html: '<p>No mock data report.</p>',
    });

    const result = await service.generateReport(testScope, false, { startDate: '2026-04-10', endDate: '2026-04-10' });

    expect(result.rows).toEqual([]);
    expect(mockedGetAdsProvider).not.toHaveBeenCalled();
    expect(mockedPrisma.reportRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        campaignRows: { create: [] },
        metricRows: { create: [] },
      }),
    }));
  });

  it('maps the latest run and exports csv output', async () => {
    const savedWarning: ReportDataWarning = {
      code: 'partial_live_data',
      message: 'Live analytics excluded Meta Secondary (Meta Ads) because it needs to be reconnected.',
      affectedAccounts: [
        {
          accountId: 'acc-2',
          accountName: 'Meta Secondary',
          platform: 'meta',
          reason: 'reconnect_required',
        },
      ],
    };
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', preferredCurrency: 'EUR' } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'acc-1', currency: 'GBP', platform: 'META', name: '=Meta Main' }),
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([{
      id: 'run-1',
      createdAt: new Date('2026-04-11T08:00:00.000Z'),
      isMock: false,
      summary: {
        currency: 'GBP',
        spend: 200,
        conversionBreakdown: {
          totalConversions: 4,
          totalConversionValue: 120,
          breakdownAvailability: 'available',
          breakdownNotes: [],
          unsupportedPlatforms: [],
          partialPlatforms: [],
          rows: [
            {
              platform: 'meta',
              accountId: 'acc-1',
              accountName: '=Meta Main',
              campaignId: 'camp-1',
              campaignName: 'Retargeting, "Core"',
              status: 'ACTIVE',
              conversionKey: 'purchase',
              conversionLabel: 'Purchase',
              sourceLabel: 'purchase',
              count: 4,
              value: 120,
              availability: 'partial',
            },
          ],
        },
        warnings: [savedWarning],
      },
      message: 'Daily report',
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      comparisonStart: new Date('2026-04-09T00:00:00.000Z'),
      comparisonEnd: new Date('2026-04-09T23:59:59.999Z'),
      campaignRows: [
        {
            platform: 'META',
            accountId: 'acc-1',
            accountName: '=Meta Main',
            campaignId: 'camp-1',
            campaignName: 'Retargeting, "Core"',
            status: 'ACTIVE',
            spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
      ],
    } as any]);
    mockedPrisma.reportRun.findFirst.mockResolvedValueOnce({
      id: 'run-1',
      createdAt: new Date('2026-04-11T08:00:00.000Z'),
      isMock: false,
      summary: {
        currency: 'GBP',
        spend: 200,
        conversionBreakdown: {
          totalConversions: 4,
          totalConversionValue: 120,
          breakdownAvailability: 'available',
          breakdownNotes: [],
          unsupportedPlatforms: [],
          partialPlatforms: [],
          rows: [
            {
              platform: 'meta',
              accountId: 'acc-1',
              accountName: '=Meta Main',
              campaignId: 'camp-1',
              campaignName: 'Retargeting, "Core"',
              status: 'ACTIVE',
              conversionKey: 'purchase',
              conversionLabel: 'Purchase',
              sourceLabel: 'purchase',
              count: 4,
              value: 120,
              availability: 'partial',
            },
          ],
        },
        warnings: [savedWarning],
      },
      message: 'Daily report',
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      comparisonStart: new Date('2026-04-09T00:00:00.000Z'),
      comparisonEnd: new Date('2026-04-09T23:59:59.999Z'),
      campaignRows: [
        {
          platform: 'META',
          accountId: 'acc-1',
          accountName: '=Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Retargeting, "Core"',
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
      ],
    } as any);

    const service = new ReportingService({} as any, {} as any);
    const latest = await service.getLatestRun(testScope);
    mockedPrisma.reportRun.findFirst.mockResolvedValue({
      id: 'run-1',
      createdAt: new Date('2026-04-11T08:00:00.000Z'),
      isMock: false,
      summary: {
        currency: 'GBP',
        spend: 200,
        conversionBreakdown: {
          totalConversions: 4,
          totalConversionValue: 120,
          breakdownAvailability: 'available',
          breakdownNotes: [],
          unsupportedPlatforms: [],
          partialPlatforms: [],
          rows: [
            {
              platform: 'meta',
              accountId: 'acc-1',
              accountName: '=Meta Main',
              campaignId: 'camp-1',
              campaignName: 'Retargeting, "Core"',
              status: 'ACTIVE',
              conversionKey: 'purchase',
              conversionLabel: 'Purchase',
              sourceLabel: 'purchase',
              count: 4,
              value: 120,
              availability: 'partial',
            },
          ],
        },
      },
      message: 'Daily report',
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      comparisonStart: new Date('2026-04-09T00:00:00.000Z'),
      comparisonEnd: new Date('2026-04-09T23:59:59.999Z'),
      campaignRows: [
        {
          platform: 'META',
          accountId: 'acc-1',
          accountName: '=Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Retargeting, "Core"',
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
        },
      ],
    } as any);
    const detail = await service.getRun(testScope, 'run-1');
    const csv = await service.exportRunCsv(testScope, 'run-1');

    expect(latest).toEqual(expect.objectContaining({
      id: 'run-1',
      currency: 'GBP',
      message: 'Daily report',
      issues: expect.any(Array),
      conversionBreakdown: expect.objectContaining({ totalConversions: 4 }),
      warnings: [savedWarning],
    }));
    expect(detail).toEqual(expect.objectContaining({
      id: 'run-1',
      currency: 'GBP',
      topCampaigns: expect.any(Array),
      periodStart: '2026-04-10T00:00:00.000Z',
      conversionBreakdown: expect.objectContaining({
        rows: expect.arrayContaining([expect.objectContaining({ conversionLabel: 'Purchase', count: 4 })]),
      }),
      warnings: [savedWarning],
    }));
    expect(csv).toContain('platform,accountId,accountName');
    expect(csv).toContain('meta,acc-1,\'=Meta Main,camp-1,"Retargeting, ""Core"""');
  });

  it('keeps saved-run delivery preview anchored to the saved decision summary even if newer insight history exists', async () => {
    const originalFrontendUrl = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.example.com';
    const { InsightsService } = await import('../../../modules/adPulse/insights/service');

    const newerHistoryIssue = createStoredDecisionInsight({
      id: 'fresh-problem',
      type: 'wasted_spend',
      severity: 'high',
      score: 95,
      confidence: 0.92,
      priorityGroup: 'fix_now',
      decisionReadiness: 'actionable',
      evidenceStrength: 'strong',
      entityId: 'campaign-fresh-problem',
      entityName: 'Fresh Problem',
      action: 'Pause Fresh Problem.',
      whatHappened: 'Fresh Problem is spending without converting.',
      why: 'Newer history says this is the biggest issue now.',
      metrics: {
        spend: { current: 180, baseline: 130, deltaPercentage: 38.5, comparison: 'previous_window' },
        clicks: { current: 160, baseline: 100, deltaPercentage: 60, comparison: 'previous_window' },
        conversions: { current: 0, baseline: 3, deltaPercentage: -100, comparison: 'previous_window' },
        cpa: { current: null, baseline: 43.33, deltaPercentage: null, comparison: 'previous_window' },
        roas: { current: 0, baseline: 0.8, deltaPercentage: -100, comparison: 'previous_window' },
      },
    });
    const newerHistoryOpportunity = createStoredDecisionInsight({
      id: 'fresh-winner',
      type: 'scaling_opportunity',
      severity: 'medium',
      score: 82,
      confidence: 0.8,
      priorityGroup: 'opportunity',
      decisionReadiness: 'actionable',
      evidenceStrength: 'strong',
      entityId: 'campaign-fresh-winner',
      entityName: 'Fresh Winner',
      action: 'Scale Fresh Winner.',
      whatHappened: 'Fresh Winner looks like the newest scale candidate.',
      why: 'Newer history points to this as the latest opportunity.',
      metrics: {
        spend: { current: 95, baseline: 70, deltaPercentage: 35.7, comparison: 'previous_window' },
        clicks: { current: 145, baseline: 110, deltaPercentage: 31.8, comparison: 'previous_window' },
        conversions: { current: 11, baseline: 7, deltaPercentage: 57.1, comparison: 'previous_window' },
        cpa: { current: 8.64, baseline: 10, deltaPercentage: -13.6, comparison: 'previous_window' },
        roas: { current: 5.2, baseline: 4.1, deltaPercentage: 26.8, comparison: 'previous_window' },
      },
    });
    const getDailyInsightsSpy = jest.spyOn(InsightsService.prototype, 'getDailyInsights').mockResolvedValue({
      range: { start: '2026-04-10', end: '2026-04-10' },
      summary: 'Newer history says a different issue and opportunity lead now.',
      brief: 'Newer history says a different issue and opportunity lead now.',
      interpretation: resolveAccountInterpretation({ funnelType: 'directResponse', primaryKpi: 'purchase' }),
      globalRecommendation: {
        summary: 'Pause Fresh Problem, then scale Fresh Winner.',
        steps: ['Pause Fresh Problem.', 'Scale Fresh Winner.'],
      },
      insights: [newerHistoryIssue, newerHistoryOpportunity],
      groupedBySeverity: {
        critical: [],
        high: [newerHistoryIssue],
        medium: [newerHistoryOpportunity],
        low: [],
      },
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 1,
        opportunities: 1,
        watch: 0,
        learning: 0,
        stable: 0,
      },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 2,
        evaluatedEntities: 2,
        availableDataDays: 1,
        latestDataDate: '2026-04-10',
      },
    } as any);

    try {
      const savedDelivery = createStoredDecisionDeliveryFromCore([
        createStoredDecisionInsight({
          id: 'saved-prospecting-wasted',
          type: 'wasted_spend',
          severity: 'high',
          score: 91,
          confidence: 0.84,
          priorityGroup: 'fix_now',
          decisionReadiness: 'actionable',
          evidenceStrength: 'strong',
          entityId: 'campaign-saved-prospecting',
          entityName: 'Saved Prospecting',
          action: 'Pause Saved Prospecting.',
          whatHappened: 'Saved Prospecting is burning spend without purchases.',
          why: 'Clicks are landing, but conversions stopped in the saved run.',
          metrics: {
            spend: { current: 130, baseline: 120, deltaPercentage: 8.3, comparison: 'previous_window' },
            clicks: { current: 120, baseline: 90, deltaPercentage: 33.3, comparison: 'previous_window' },
            conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' },
            cpa: { current: null, baseline: 30, deltaPercentage: null, comparison: 'previous_window' },
            roas: { current: 0, baseline: 1.2, deltaPercentage: -100, comparison: 'previous_window' },
          },
        }),
        createStoredDecisionInsight({
          id: 'saved-retargeting-opportunity',
          type: 'scaling_opportunity',
          severity: 'medium',
          score: 79,
          confidence: 0.76,
          priorityGroup: 'opportunity',
          decisionReadiness: 'actionable',
          evidenceStrength: 'strong',
          entityId: 'campaign-saved-retargeting',
          entityName: 'Saved Retargeting',
          action: 'Increase Saved Retargeting budget by 20%.',
          whatHappened: 'Saved Retargeting improved while CPA stayed in range.',
          why: 'The saved run marked this as the clearest next budget test.',
          metrics: {
            spend: { current: 110, baseline: 90, deltaPercentage: 22.2, comparison: 'previous_window' },
            clicks: { current: 160, baseline: 130, deltaPercentage: 23.1, comparison: 'previous_window' },
            conversions: { current: 10, baseline: 7, deltaPercentage: 42.9, comparison: 'previous_window' },
            cpa: { current: 11, baseline: 12.86, deltaPercentage: -14.5, comparison: 'previous_window' },
            roas: { current: 4.2, baseline: 3.1, deltaPercentage: 35.5, comparison: 'previous_window' },
          },
        }),
      ], {
        reportSummary: {
          spend: 240,
          impressions: 18000,
          clicks: 280,
          ctr: 1.56,
          cpc: 0.86,
          conversions: 10,
          cpa: 24,
          revenue: 462,
          roas: 1.93,
        },
        comparisonSummary: {
          spend: 210,
          impressions: 17000,
          clicks: 240,
          ctr: 1.41,
          cpc: 0.88,
          conversions: 11,
          cpa: 19.09,
          revenue: 430,
          roas: 2.05,
        },
      });
      const deliveryDecision = buildStoredDeliveryDecisionPayload('10 Apr 2026', savedDelivery);

      mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', preferredCurrency: 'EUR' } as any);
      mockedPrisma.reportRun.findFirst.mockResolvedValue(buildStoredRun({
        id: 'run-preview',
        summary: {
          spend: 240,
          revenue: 462,
          roas: 1.93,
          conversions: 10,
          impressions: 18000,
          clicks: 280,
          ctr: 1.56,
          cpc: 0.86,
          cpa: 24,
          currency: 'EUR',
          deliveryDecision,
        },
        message: 'Later history recompute replaced the saved preview.',
      }));

      const service = new ReportingService({} as any, {} as any);
      const detail = await service.getRun(testScope, 'run-preview');

      expect(detail.message).toContain('AdPulse / 10 Apr 2026');
      expectRenderedSectionMatchesDecision(detail.message || '', deliveryDecision, 'Overall situation');
      expectRenderedSectionMatchesDecision(detail.message || '', deliveryDecision, 'Top issue');
      expectRenderedSectionMatchesDecision(detail.message || '', deliveryDecision, 'Top opportunity');
      expectRenderedSectionMatchesDecision(detail.message || '', deliveryDecision, 'What to do next');
      expect(detail.message).not.toContain('Later history recompute replaced the saved preview.');
      expect(detail.message).not.toContain('Fresh Problem');
      expect(detail.message).not.toContain('Fresh Winner');
      expect(getDailyInsightsSpy).not.toHaveBeenCalled();
    } finally {
      getDailyInsightsSpy.mockRestore();

      if (originalFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = originalFrontendUrl;
      }
    }
  });

  it('lists recent runs with their saved reporting window', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([{
      id: 'run-running',
      status: 'RUNNING',
      createdAt: new Date('2026-04-11T09:00:00.000Z'),
      summary: { spend: 999, revenue: 0, roas: 0 },
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      campaignRows: [],
    } as any, {
      id: 'run-pending',
      status: 'PENDING',
      createdAt: new Date('2026-04-11T08:30:00.000Z'),
      summary: { spend: 999, revenue: 0, roas: 0 },
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      campaignRows: [],
    } as any, {
      id: 'run-1',
      status: 'SUCCESS',
      createdAt: new Date('2026-04-11T08:00:00.000Z'),
      summary: { spend: 200, revenue: 500, roas: 2.5, currency: 'EUR', deliveryDecision: { largePayload: true },
        conversionBreakdown: { rows: [{ campaignId: 'camp-1' }], audienceGrowthMetric: { family: 'followers', kind: 'exact', costMetricLabel: 'Cost per follow' } } },
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      campaignRows: [
        {
          accountId: 'acc-1',
          campaignId: 'camp-1',
        },
      ],
    } as any]);

    const service = new ReportingService({} as any, {} as any);
    const runs = await service.listRuns(testScope);

    expect(runs).toEqual([
      expect.objectContaining({
        id: 'run-1',
        status: 'SUCCESS',
        createdAt: '2026-04-11T08:00:00.000Z',
        periodStart: '2026-04-10T00:00:00.000Z',
        periodEnd: '2026-04-10T23:59:59.999Z',
        currency: 'EUR',
        summary: { spend: 200, roas: 2.5, cpa: undefined, costPerInstagramFollow: undefined },
        conversionBreakdown: { audienceGrowthMetric: { family: 'followers', kind: 'exact', costMetricLabel: 'Cost per follow' } },
      }),
    ]);
  });

  it('uses the latest completed saved run instead of pending or running runs', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', preferredCurrency: 'EUR' } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildStoredRun({ id: 'run-running', status: 'RUNNING', createdAt: new Date('2026-04-11T09:00:00.000Z') }),
      buildStoredRun({ id: 'run-pending', status: 'PENDING', createdAt: new Date('2026-04-11T08:30:00.000Z') }),
      buildStoredRun({ id: 'run-complete', status: 'PARTIAL', createdAt: new Date('2026-04-11T08:00:00.000Z') }),
    ] as any);

    const service = new ReportingService({} as any, {} as any);
    const latest = await service.getLatestRun(testScope);

    expect(latest).toEqual(expect.objectContaining({
      id: 'run-complete',
      createdAt: '2026-04-11T08:00:00.000Z',
    }));
  });

  it('returns null when no stored run exists', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([] as any);

    const service = new ReportingService({} as any, {} as any);
    const latest = await service.getLatestRun(testScope);

    expect(latest).toBeNull();
    expect(mockedPrisma.reportRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', workspaceId: 'workspace-1', status: { not: 'INTERRUPTED' } },
    }));
  });

  it('sends a fresh latest-Insights operator brief as an admin report email test', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildStoredRun({ id: 'run-running', status: 'RUNNING', createdAt: new Date('2026-04-11T09:00:00.000Z') }),
      buildStoredRun({ id: 'run-test', status: 'SUCCESS', createdAt: new Date('2026-04-11T08:00:00.000Z') }),
    ] as any);
    const emailService = {
      ensureConfigured: jest.fn(),
      sendAdPulseReportTestEmail: jest.fn().mockResolvedValue(true),
    };

    const service = new ReportingService({} as any, emailService as any);
    const buildDeliverySpy = jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'AdPulse operator brief / 28 Mar 2026 to 10 Apr 2026\n\nEvery campaign and ad set\nCampaign/ad set | Status | Spend | Impr. | Clicks | CTR | CPC | CPM\nFresh Problem | Needs action | €180 (+20%) | 1,000 (+10%) | 80 (-5%) | 8% (-13%) | €2.25 (+26%) | €180 (+9%)',
      html: '<h1>AdPulse operator brief / 28 Mar 2026 to 10 Apr 2026</h1><h2>Every campaign and ad set</h2><table><tr><td>Fresh Problem</td></tr></table>',
      range: { start: '2026-03-28', end: '2026-04-10' },
    });
    const result = await service.sendLatestReportEmailTest({ userId: 'user-1<&"', workspaceId: 'workspace-1' }, 'preview<&"@example.com');

    expect(emailService.ensureConfigured).toHaveBeenCalledTimes(1);
    expect(buildDeliverySpy).toHaveBeenCalledWith({ userId: 'user-1<&"', workspaceId: 'workspace-1' }, expect.objectContaining({
      range: { start: '2026-04-10', end: '2026-04-10' },
      periodLabel: '10 Apr 2026',
      runId: 'run-test',
      useLatestInsightsView: true,
      allowReadMaintenance: false,
    }), expect.any(Function));
    expect(emailService.sendAdPulseReportTestEmail).toHaveBeenCalledWith({
      to: 'preview<&"@example.com',
      subject: '[Test] AdPulse brief - 28 Mar 2026 to 10 Apr 2026',
      html: expect.stringContaining('preview&lt;&amp;&quot;@example.com'),
      text: expect.stringContaining('ADMIN TEST EMAIL'),
    });
    expect(emailService.sendAdPulseReportTestEmail).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining('user-1&lt;&amp;&quot;'),
    }));
    expect(emailService.sendAdPulseReportTestEmail).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining('Every campaign and ad set'),
    }));
    expect(emailService.sendAdPulseReportTestEmail).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('Every campaign and ad set'),
    }));
    expect(emailService.sendAdPulseReportTestEmail).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('Campaign/ad set | Status | Spend'),
    }));
    expect(emailService.sendAdPulseReportTestEmail).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.not.stringContaining('Stored report drifted from later history.'),
    }));
    expect(result).toEqual({
      sent: true,
      runId: 'run-test',
      to: 'preview<&"@example.com',
      subject: '[Test] AdPulse brief - 28 Mar 2026 to 10 Apr 2026',
      periodStart: '2026-03-28T00:00:00.000Z',
      periodEnd: '2026-04-10T23:59:59.999Z',
    });
    expect(mockedPrisma.reportRun.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1<&"', workspaceId: 'workspace-1', status: { not: 'INTERRUPTED' }, OR: [{ kind: null }, { kind: { not: 'DAILY_SNAPSHOT' } }] },
      include: { campaignRows: true },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    expect(mockedPrisma.reportRun.update).not.toHaveBeenCalled();
  });

  it('rejects report email tests when no readable stored run is available', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildStoredRun({ id: 'run-pending', status: 'PENDING' }),
      buildStoredRun({
        id: 'run-legacy',
        status: 'SUCCESS',
        campaignRows: [{ accountId: 'meta-demo', campaignId: 'meta-retargeting' }],
      }),
    ] as any);
    const emailService = {
      ensureConfigured: jest.fn(),
      sendAdPulseReportTestEmail: jest.fn().mockResolvedValue(true),
    };

    const service = new ReportingService({} as any, emailService as any);

    await expect(service.sendLatestReportEmailTest(testScope, 'preview@example.com')).rejects.toThrow(
      'No completed report run is available for this user',
    );
    expect(emailService.ensureConfigured).toHaveBeenCalledTimes(1);
    expect(emailService.sendAdPulseReportTestEmail).not.toHaveBeenCalled();
  });

  it('surfaces failed report email test sends', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([buildStoredRun({ id: 'run-test' })] as any);
    const emailService = {
      ensureConfigured: jest.fn(),
      sendAdPulseReportTestEmail: jest.fn().mockResolvedValue(false),
    };

    const service = new ReportingService({} as any, emailService as any);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({
      decision: null,
      message: 'Fresh report body.',
      html: '<p>Fresh report body.</p>',
      range: { start: '2026-03-28', end: '2026-04-10' },
    });

    await expect(service.sendLatestReportEmailTest(testScope, 'preview@example.com')).rejects.toThrow(
      'Report email test could not be sent',
    );
  });

  it('leaves the currency unknown for a legacy run without a stored unit', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', preferredCurrency: 'EUR' } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      buildConnectedAccount({ id: 'account-1', externalAccountId: 'google-1', currency: 'EUR', platform: 'GOOGLE' }),
      buildConnectedAccount({ id: 'account-2', externalAccountId: 'meta-1', currency: 'USD', platform: 'META', connectionId: 'conn-2', name: 'Meta Main' }),
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([{
      id: 'run-mixed',
      createdAt: new Date('2026-04-11T08:00:00.000Z'),
      isMock: false,
      summary: { spend: 200 },
      message: 'Daily report',
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      comparisonStart: null,
      comparisonEnd: null,
      campaignRows: [
        {
          platform: 'GOOGLE',
          accountId: 'google-1',
          accountName: 'Search',
          campaignId: 'camp-1',
          campaignName: 'Investors',
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
        {
          platform: 'META',
          accountId: 'meta-1',
          accountName: 'Meta Main',
          campaignId: 'camp-2',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
      ],
    } as any]);

    const service = new ReportingService({} as any, {} as any);

    await expect(service.getLatestRun(testScope)).resolves.toMatchObject({ currency: null, summary: { spend: 200 } });
  });

  it('rejects direct saved-run reads for pending or running runs', async () => {
    const service = new ReportingService({} as any, {} as any);
    mockedPrisma.reportRun.findFirst.mockResolvedValue(buildStoredRun({
      id: 'run-running',
      status: 'RUNNING',
    }));

    await expect(service.getRun(testScope, 'run-running')).rejects.toThrow('Report run not found');

    mockedPrisma.reportRun.findFirst.mockResolvedValue(buildStoredRun({
      id: 'run-pending',
      status: 'PENDING',
    }));

    await expect(service.exportRunCsv(testScope, 'run-pending')).rejects.toThrow('Report run not found');
  });

  it('resends the latest stored run through its configured channels using the saved delivery decision payload', async () => {
    const originalFrontendUrl = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.example.com';

    try {
      const delivery = createStoredDecisionDeliveryFromCore([
        createStoredDecisionInsight({
          id: 'cold-prospecting-wasted',
          type: 'wasted_spend',
          severity: 'high',
          score: 90,
          confidence: 0.85,
          priorityGroup: 'fix_now',
          decisionReadiness: 'actionable',
          evidenceStrength: 'strong',
          entityId: 'campaign-cold-prospecting',
          entityName: 'Cold Prospecting',
          action: 'Pause Cold Prospecting.',
          whatHappened: 'Cold Prospecting is spending without converting.',
          why: 'Spend climbed, but purchases did not follow.',
          metrics: {
            spend: { current: 140, baseline: 120, deltaPercentage: 16.7, comparison: 'previous_window' },
            clicks: { current: 110, baseline: 90, deltaPercentage: 22.2, comparison: 'previous_window' },
            conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' },
            cpa: { current: null, baseline: 30, deltaPercentage: null, comparison: 'previous_window' },
            roas: { current: 0, baseline: 1.4, deltaPercentage: -100, comparison: 'previous_window' },
          },
        }),
        createStoredDecisionInsight({
          id: 'retargeting-scale',
          type: 'scaling_opportunity',
          severity: 'medium',
          score: 78,
          confidence: 0.76,
          priorityGroup: 'opportunity',
          decisionReadiness: 'actionable',
          evidenceStrength: 'strong',
          entityId: 'campaign-retargeting',
          entityName: 'Retargeting',
          action: 'Increase Retargeting budget by 20%.',
          whatHappened: 'Retargeting improved while CPA stayed efficient.',
          why: 'This is the clearest next budget test.',
          metrics: {
            spend: { current: 90, baseline: 80, deltaPercentage: 12.5, comparison: 'previous_window' },
            clicks: { current: 120, baseline: 105, deltaPercentage: 14.3, comparison: 'previous_window' },
            conversions: { current: 9, baseline: 6, deltaPercentage: 50, comparison: 'previous_window' },
            cpa: { current: 10, baseline: 13.33, deltaPercentage: -25, comparison: 'previous_window' },
            roas: { current: 4.5, baseline: 3.4, deltaPercentage: 32.4, comparison: 'previous_window' },
          },
        }),
      ], {
        reportSummary: {
          spend: 230,
          impressions: 15000,
          clicks: 230,
          ctr: 1.53,
          cpc: 1,
          conversions: 9,
          cpa: 25.56,
          revenue: 405,
          roas: 1.76,
        },
        comparisonSummary: {
          spend: 200,
          impressions: 14500,
          clicks: 195,
          ctr: 1.34,
          cpc: 1.03,
          conversions: 10,
          cpa: 20,
          revenue: 340,
          roas: 1.7,
        },
      });
      const deliveryDecision = buildStoredDeliveryDecisionPayload('10 Apr 2026', delivery);
      const expectedMessage = renderStoredDeliveryDecisionTelegram(deliveryDecision, {
        detailsUrl: buildReportDetailsUrl('https://app.example.com', { start: '2026-04-10', end: '2026-04-10' }, 'run-9'),
      });

      mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'GBP' } as any);
      mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);
      mockedPrisma.reportRun.findMany.mockResolvedValue([
        buildStoredRun({
          id: 'run-running',
          status: 'RUNNING',
          createdAt: new Date('2026-04-11T09:00:00.000Z'),
        }),
        buildStoredRun({
          id: 'run-9',
          status: 'SUCCESS',
          reportConfigId: 'cfg-9',
          summary: {
            spend: 230,
            revenue: 405,
            roas: 1.76,
            conversions: 9,
            impressions: 15000,
            clicks: 230,
            ctr: 1.53,
            cpc: 1,
            cpa: 25.56,
            currency: 'GBP',
            deliveryDecision,
          },
          message: 'Current insight history rewrote this run.',
          deliveryChannels: ['EMAIL', 'TELEGRAM'],
        }),
      ]);
      const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
      const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };

      const service = new ReportingService(telegramService as any, emailService as any);
      const result = await service.resendLatestRun(testScope);

      expect(result).toEqual(expect.objectContaining({
        runId: 'run-9',
        deliveredChannels: ['telegram', 'email'],
        message: expectedMessage,
      }));
      expect(telegramService.sendReport).toHaveBeenCalledWith(
        { userId: 'user-1', workspaceId: 'workspace-1' },
        expectedMessage,
      );
      expect(emailService.sendAdPulseReportEmail).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-1',
      }));
      expect(mockedPrisma.reportRun.findMany).toHaveBeenCalledTimes(1);
      expect(mockedPrisma.reportRun.update).not.toHaveBeenCalled();
    } finally {
      if (originalFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = originalFrontendUrl;
      }
    }
  });

  it('reuses stored summary context when rebuilding a resent delivery message', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'GBP' } as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([{
      id: 'run-9b',
      userId: 'user-1',
      reportConfigId: 'cfg-9',
      createdAt: new Date('2026-04-11T08:00:00.000Z'),
      isMock: false,
      summary: {
        spend: 240,
        revenue: 720,
        roas: 3,
        conversions: 12,
        impressions: 2400,
        clicks: 160,
        ctr: 6.67,
        cpc: 1.5,
        cpa: 20,
        currency: 'GBP',
        conversionBreakdown: {
          totalConversions: 12,
          totalConversionValue: 720,
          breakdownAvailability: 'available',
          breakdownNotes: [],
          unsupportedPlatforms: [],
          partialPlatforms: [],
          rows: [
            {
              platform: 'meta',
              accountId: 'acc-1',
              accountName: 'Growth',
              campaignId: 'camp-1',
              campaignName: 'Retargeting',
              status: 'ACTIVE',
              conversionKey: 'purchase',
              conversionLabel: 'Purchase',
              sourceLabel: 'Purchase',
              count: 12,
              value: 720,
              availability: 'full',
            },
          ],
        },
      },
      message: null,
      deliveryChannels: ['TELEGRAM'],
      periodStart: new Date('2026-04-10T00:00:00.000Z'),
      periodEnd: new Date('2026-04-10T23:59:59.999Z'),
      comparisonStart: null,
      comparisonEnd: null,
      campaignRows: [
        {
          platform: 'META',
          accountId: 'acc-1',
          accountName: 'Growth',
          campaignId: 'camp-1',
          campaignName: 'Retargeting',
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 300,
          roas: 3,
          deltas: {},
        },
      ],
      metricRows: [],
    } as any]);
    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };

    const service = new ReportingService(telegramService as any, {} as any);
    const result = await service.resendLatestRun(testScope);

    expect(result.message).toContain('Current range: Spend £240, 160 clicks, 12 conversions, £20 CPA, 3 ROAS.');
    expect(result.message).toContain('Primary tracked outcome is Purchase (hard conversion).');
  });

  it('respects current delivery preferences when resending a stored run', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'GBP' } as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ userId: 'user-1', workspaceId: 'workspace-1', deliveryChannels: ['TELEGRAM'] } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([buildStoredRun({
      id: 'run-9c',
      reportConfigId: 'cfg-9',
      summary: {
        spend: 230,
        revenue: 405,
        roas: 1.76,
        conversions: 9,
        impressions: 15000,
        clicks: 230,
        ctr: 1.53,
        cpc: 1,
        cpa: 25.56,
        currency: 'GBP',
      },
      message: 'Stored report',
      deliveryChannels: ['EMAIL', 'TELEGRAM'],
    })]);
    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
    const emailService = { sendAdPulseReportEmail: jest.fn().mockResolvedValue(true) };

    const service = new ReportingService(telegramService as any, emailService as any);
    const result = await service.resendLatestRun(testScope);

    expect(result.deliveredChannels).toEqual(['telegram']);
    expect(telegramService.sendReport).toHaveBeenCalledTimes(1);
    expect(emailService.sendAdPulseReportEmail).not.toHaveBeenCalled();
  });

  it('formats resent stored periods in UTC when rebuilding the fallback message', async () => {
    const originalTimeZone = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';

    try {
      mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'GBP' } as any);
      mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);
      mockedPrisma.reportRun.findMany.mockResolvedValue([{
        id: 'run-10',
        userId: 'user-1',
        reportConfigId: 'cfg-10',
        createdAt: new Date('2026-04-11T08:00:00.000Z'),
        isMock: false,
        summary: { spend: 200, revenue: 500, roas: 2.5, conversions: 10, impressions: 1000, clicks: 100, ctr: 10, cpc: 2, cpa: 20 },
        message: null,
        deliveryChannels: ['TELEGRAM'],
        periodStart: new Date('2026-04-10T00:00:00.000Z'),
        periodEnd: new Date('2026-04-10T23:59:59.999Z'),
        comparisonStart: null,
        comparisonEnd: null,
        campaignRows: [
          {
            platform: 'META',
            accountId: 'acc-1',
            accountName: 'Growth',
            campaignId: 'camp-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 100,
            impressions: 1000,
            clicks: 100,
            ctr: 10,
            cpc: 1,
            cpm: 100,
            conversions: 10,
            cpa: 10,
            revenue: 300,
            roas: 3,
            deltas: {},
          },
        ],
        metricRows: [],
      } as any]);
      const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };

      const service = new ReportingService(telegramService as any, {} as any);
      await service.resendLatestRun(testScope);

      expect(telegramService.sendReport).toHaveBeenCalledWith(
        { userId: 'user-1', workspaceId: 'workspace-1' },
        expect.stringContaining('AdPulse / 10 Apr 2026'),
      );
    } finally {
      if (originalTimeZone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = originalTimeZone;
      }
    }
  });

  it('keeps engagement-heavy outcome caveats stable when resending a saved decision payload', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);

    const deliveryDecision = buildStoredDeliveryDecisionPayload('10 Apr 2026', createStoredDecisionDeliveryWithInsights([
      createStoredDecisionInsight({
        id: 'engagement-winner',
        type: 'scaling_opportunity',
        severity: 'medium',
        score: 74,
        confidence: 0.71,
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityId: 'campaign-retargeting',
        entityName: 'Retargeting',
        action: 'Scale Retargeting carefully.',
        whatHappened: 'Retargeting produced more tracked outcomes at a similar cost.',
        why: 'The current outcome mix is still mostly engagement-led.',
        metrics: {
          spend: { current: 84, baseline: 70, deltaPercentage: 20, comparison: 'previous_window' },
          clicks: { current: 160, baseline: 140, deltaPercentage: 14.3, comparison: 'previous_window' },
          conversions: { current: 12, baseline: 9, deltaPercentage: 33.3, comparison: 'previous_window' },
          cpa: { current: 7, baseline: 7.78, deltaPercentage: -10, comparison: 'previous_window' },
          roas: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
    ], {
      conversionBreakdown: {
        totalConversions: 12,
        totalConversionValue: null,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          {
            platform: 'meta',
            accountId: 'acc-1',
            accountName: 'Growth',
            campaignId: 'camp-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            conversionKey: 'post_save',
            conversionLabel: 'Post Save',
            sourceLabel: 'Meta Pixel',
            count: 8,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'post_save' },
          },
          {
            platform: 'meta',
            accountId: 'acc-1',
            accountName: 'Growth',
            campaignId: 'camp-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            conversionKey: 'post_reaction',
            conversionLabel: 'Post Reaction',
            sourceLabel: 'Meta Pixel',
            count: 4,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'post_reaction' },
          },
        ],
      },
      reportSummary: {
        spend: 84,
        impressions: 9000,
        clicks: 160,
        ctr: 1.78,
        cpc: 0.53,
        conversions: 12,
        cpa: 7,
        revenue: null,
        roas: null,
      },
      comparisonSummary: {
        spend: 70,
        impressions: 8200,
        clicks: 140,
        ctr: 1.71,
        cpc: 0.5,
        conversions: 9,
        cpa: 7.78,
        revenue: null,
        roas: null,
      },
    }));

    mockedPrisma.reportRun.findMany.mockResolvedValue([buildStoredRun({
      id: 'run-engagement',
      summary: {
        spend: 84,
        revenue: null,
        roas: null,
        conversions: 12,
        impressions: 9000,
        clicks: 160,
        ctr: 1.78,
        cpc: 0.53,
        cpa: 7,
        currency: 'EUR',
        deliveryDecision,
      },
      message: 'A later recompute rewrote the engagement caveat.',
    })]);

    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
    const service = new ReportingService(telegramService as any, {} as any);
    const result = await service.resendLatestRun(testScope);

    expect(result.message).toContain('Results are driven mainly by diagnostic engagement events.');
    expect(result.message).toContain('Do not make profit-style scaling decisions from diagnostic engagement events.');
    expect(result.message).toContain('Do next: Validate the tracked outcome quality before changing budget.');
    expect(result.message).not.toContain('A later recompute rewrote the engagement caveat.');
  });

  it('keeps a direct-response top issue stable when resending a saved decision payload', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);

    const deliveryDecision = buildStoredDeliveryDecisionPayload('10 Apr 2026', createStoredDecisionDeliveryFromCore([
      createStoredDecisionInsight({
        id: 'cold-prospecting-wasted',
        type: 'wasted_spend',
        severity: 'high',
        score: 90,
        confidence: 0.87,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityId: 'campaign-cold-prospecting',
        entityName: 'Cold Prospecting',
        action: 'Pause Cold Prospecting.',
        whatHappened: 'Cold Prospecting is spending without converting.',
        why: 'Traffic is landing but purchases are not.',
        metrics: {
          spend: { current: 145, baseline: 120, deltaPercentage: 20.8, comparison: 'previous_window' },
          clicks: { current: 110, baseline: 88, deltaPercentage: 25, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' },
          cpa: { current: null, baseline: 30, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 1.3, deltaPercentage: -100, comparison: 'previous_window' },
        },
      }),
    ], {
      reportSummary: {
        spend: 145,
        impressions: 10000,
        clicks: 110,
        ctr: 1.1,
        cpc: 1.32,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
      comparisonSummary: {
        spend: 120,
        impressions: 9800,
        clicks: 88,
        ctr: 0.9,
        cpc: 1.36,
        conversions: 4,
        cpa: 30,
        revenue: 156,
        roas: 1.3,
      },
    }));

    mockedPrisma.reportRun.findMany.mockResolvedValue([buildStoredRun({
      id: 'run-direct-response',
      summary: {
        spend: 145,
        revenue: 0,
        roas: 0,
        conversions: 0,
        impressions: 10000,
        clicks: 110,
        ctr: 1.1,
        cpc: 1.32,
        cpa: null,
        currency: 'EUR',
        deliveryDecision,
      },
      message: 'A later recompute muted the saved top issue.',
    })]);

    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
    const service = new ReportingService(telegramService as any, {} as any);
    const result = await service.resendLatestRun(testScope);

    expect(result.message).toContain('Top issue\nCold Prospecting campaign is spending without converting.');
    expect(result.message).toContain('Do next: Pause Cold Prospecting.');
    expect(result.message).not.toContain('A later recompute muted the saved top issue.');
  });

  it('keeps low-signal caution wording stable when resending a saved decision payload', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'ops@example.com', preferredCurrency: 'EUR' } as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ id: 'channel-1', address: '999', status: 'CONNECTED', isEnabled: true } as any);

    const deliveryDecision = buildStoredDeliveryDecisionPayload('10 Apr 2026', createStoredDecisionDeliveryFromCore([
      createStoredDecisionInsight({
        id: 'launch-test-1-learning',
        type: 'early_learning',
        score: 43,
        severity: 'low',
        confidence: 0.41,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-launch-test-1',
        entityName: 'Launch Test 1',
        action: 'Let Launch Test 1 run a bit longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Launch Test 1 is still low volume.',
        metrics: {
          spend: { current: 10, baseline: 9, deltaPercentage: 11.1, comparison: 'previous_window' },
          clicks: { current: 8, baseline: 7, deltaPercentage: 14.3, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
          cpa: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
      createStoredDecisionInsight({
        id: 'launch-test-2-learning',
        type: 'early_learning',
        score: 41,
        severity: 'low',
        confidence: 0.39,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-launch-test-2',
        entityName: 'Launch Test 2',
        action: 'Let Launch Test 2 run a bit longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Launch Test 2 is still low volume.',
        metrics: {
          spend: { current: 11, baseline: 10, deltaPercentage: 10, comparison: 'previous_window' },
          clicks: { current: 9, baseline: 8, deltaPercentage: 12.5, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
          cpa: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
    ]));

    mockedPrisma.reportRun.findMany.mockResolvedValue([buildStoredRun({
      id: 'run-low-signal',
      summary: {
        spend: 21,
        revenue: 0,
        roas: 0,
        conversions: 0,
        impressions: 4000,
        clicks: 17,
        ctr: 0.43,
        cpc: 1.24,
        cpa: null,
        currency: 'EUR',
        deliveryDecision,
      },
      message: 'A later recompute removed the saved caution wording.',
    })]);

    const telegramService = { sendReport: jest.fn().mockResolvedValue({ delivered: true }) };
    const service = new ReportingService(telegramService as any, {} as any);
    const result = await service.resendLatestRun(testScope);

    expect(result.message).toContain('Overall situation\n2 campaigns are low volume right now, so wait for more activity before judging them.');
    expect(result.message).toContain('What to do next\nKeep testing, but avoid scaling until a stronger pattern forms.');
    expect(result.message).toContain('Recheck Launch Test 1 and Launch Test 2 in 2 days.');
    expect(result.message).not.toContain('A later recompute removed the saved caution wording.');
  });
});
