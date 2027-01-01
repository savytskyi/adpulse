import express from 'express';
import request from 'supertest';
import { ForbiddenError, errorHandler } from '../../../middleware/errorHandler';

jest.mock('../../../lib/database', () => ({
  user: { findUnique: jest.fn() },
  reportConfig: {
    findUnique: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
  },
  changeMarker: {
    findMany: jest.fn(),
  },
  reportRun: {
    findMany: jest.fn(),
  },
}));

jest.mock('../../../middleware/auth', () => ({
  authenticate: jest.fn((req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', isStaff: false };
    next();
  }),
  requireStaffAccess: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../../middleware/workspace', () => ({
  requireWorkspaceHeader: jest.fn((_req: any, _res: any, next: any) => next()),
  resolveWorkspace: jest.fn((req: any, _res: any, next: any) => {
    req.workspace = {
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
      canWrite: true,
    };
    next();
  }),
  requireWorkspaceOwner: jest.fn((_req: any, _res: any, next: any) => next()),
  requireWorkspaceWrite: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  requireActiveSubscription: jest.fn((_req: any, _res: any, next: any) => next()),
  requireAccessTo: jest.fn(() => (_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../../modules/adPulse/adAccounts/adAccountsService', () => ({
  AdAccountsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/reporting/reportingService', () => ({
  ReportingService: jest.fn().mockImplementation(() => ({ bootstrapReportHistoryIfNeeded: jest.fn().mockResolvedValue(false) })),
  resolveReportRanges: jest.fn(() => ({ currentRange: { start: '2026-04-08', end: '2026-04-08' } })),
}));

jest.mock('../../../modules/adPulse/delivery/telegramService', () => ({
  TelegramService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/telegram/telegramTrackingController', () => ({
  connectTelegramChannel: jest.fn(),
  createTelegramTrackedLink: jest.fn(),
  getTelegramTrackingReport: jest.fn(),
  getTelegramTrackingSettings: jest.fn(),
  listTelegramTrackedLinks: jest.fn(),
  telegramTrackingWebhook: jest.fn(),
  redirectTelegramTrackedLink: jest.fn(),
  updateTelegramTrackedLink: jest.fn(),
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

jest.mock('../../../modules/adPulse/scheduling/schedulerService', () => ({
  adPulseSchedulerService: { runForUser: jest.fn() },
}));

import prisma from '../../../lib/database';
import { authenticate } from '../../../middleware/auth';
import { InsightsService } from '../../../modules/adPulse/insights/service';
import { requireActiveSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';
import adPulseRoutes from '../../../modules/adPulse/routes';
import * as serverExtension from '../../../serverExtension';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedAuthenticate = authenticate as jest.MockedFunction<typeof authenticate>;
const mockedRequireActiveSubscription = requireActiveSubscription as jest.MockedFunction<typeof requireActiveSubscription>;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ad-pulse', adPulseRoutes);
  app.use(errorHandler);
  return app;
}

function makeRouteReportRun(date: string, conversions: number | null) {
  return {
    id: `run-${date}`,
    userId: 'user-1',
    status: 'SUCCESS',
    periodStart: new Date(`${date}T00:00:00.000Z`),
    periodEnd: new Date(`${date}T00:00:00.000Z`),
    isMock: false,
    createdAt: new Date(`${date}T10:00:00.000Z`),
    metricRows: [],
    campaignRows: [
      {
        platform: 'META',
        accountId: 'ext-meta',
        accountName: 'Meta Account',
        campaignId: 'campaign-1',
        campaignName: 'Retargeting',
        spend: 80,
        impressions: 8000,
        clicks: 50,
        conversions,
        revenue: conversions ? 180 : 0,
      },
    ],
  } as any;
}

describe('GET /api/ad-pulse/insights', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAuthenticate.mockImplementation((req: any, _res: any, next: any) => {
      req.user = { id: 'user-1', isStaff: false };
      next();
    });
    mockedRequireActiveSubscription.mockImplementation((_req: any, _res: any, next: any) => next());
    mockedPrisma.user.findUnique.mockResolvedValue({ preferredCurrency: 'EUR' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC' } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-meta',
        name: 'Meta Account',
        externalAccountId: 'ext-meta',
        currency: 'EUR',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'META', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.changeMarker.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      makeRouteReportRun('2026-04-01', 4),
      makeRouteReportRun('2026-04-02', 4),
      makeRouteReportRun('2026-04-03', 4),
      makeRouteReportRun('2026-04-04', 4),
      makeRouteReportRun('2026-04-05', 4),
      makeRouteReportRun('2026-04-06', 4),
      makeRouteReportRun('2026-04-07', 4),
      makeRouteReportRun('2026-04-08', 0),
    ] as any);
  });

  it('returns the insights response shape from the API route', async () => {
    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&limit=1')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body).toEqual(expect.objectContaining({
      range: { start: '2026-04-08', end: '2026-04-08' },
      summary: expect.any(String),
      brief: expect.any(String),
      globalRecommendation: expect.objectContaining({
        summary: expect.any(String),
        steps: expect.any(Array),
      }),
      insights: expect.any(Array),
      groupedBySeverity: expect.objectContaining({
        critical: expect.any(Array),
        high: expect.any(Array),
        medium: expect.any(Array),
        low: expect.any(Array),
      }),
      meta: expect.objectContaining({
        returnedInsights: 1,
        latestDataDate: '2026-04-08',
      }),
    }));
    expect(response.body.insights[0]).toEqual(expect.objectContaining({
      type: expect.any(String),
      severity: expect.any(String),
      entityLevel: expect.any(String),
      entityLabel: expect.any(String),
      entityName: expect.any(String),
      whatHappened: expect.any(String),
      why: expect.any(String),
      action: expect.any(String),
      confidence: expect.any(Number),
      priority: expect.objectContaining({
        score: expect.any(Number),
        tier: expect.any(String),
        summary: expect.any(String),
        explanation: expect.any(String),
      }),
    }));
    expect(response.body.insights[0]).toEqual(expect.objectContaining({
      entityLevel: 'campaign',
      entityLabel: 'campaign',
      entityName: 'Retargeting',
      currency: 'EUR',
      statusLabel: 'Spending without results',
      priorityGroup: 'fix_now',
      externalAccountId: 'ext-meta',
    }));
    expect(mockedRequireActiveSubscription).toHaveBeenCalledTimes(1);
  });

  it('blocks insights when subscription access fails', async () => {
    mockedRequireActiveSubscription.mockImplementation((_req: any, _res: any, next: any) => {
      next(new ForbiddenError('An active subscription is required for AdPulse'));
    });

    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
    expect(response.body).toEqual(expect.objectContaining({
      error: 'An active subscription is required for AdPulse',
    }));
    expect(mockedPrisma.reportRun.findMany).not.toHaveBeenCalled();
  });

  it('ignores debug query params for non-staff requests', async () => {
    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&debug=true')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body.insights[0]?.debug).toBeUndefined();
  });

  it('returns debug metadata for staff requests when explicitly asked', async () => {
    mockedAuthenticate.mockImplementation((req: any, _res: any, next: any) => {
      req.user = { id: 'user-1', isStaff: true };
      next();
    });

    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&debug=true')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body.insights[0]?.debug).toEqual(expect.objectContaining({
      ruleTriggered: expect.any(String),
      baselineWindow: expect.objectContaining({
        key: expect.any(String),
      }),
    }));
  });

  it('returns platform-correct lower-level labels from the API route', async () => {
    mockedPrisma.user.findUnique.mockResolvedValue({ preferredCurrency: 'USD' } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-google',
        name: 'Google Account',
        externalAccountId: 'ext-google',
        currency: 'USD',
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: { platform: 'GOOGLE', status: 'CONNECTED' },
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => ({
        id: `run-2026-04-0${index + 1}`,
        userId: 'user-1',
        status: 'SUCCESS',
        periodStart: new Date(`2026-04-0${index + 1}T00:00:00.000Z`),
        periodEnd: new Date(`2026-04-0${index + 1}T00:00:00.000Z`),
        isMock: false,
        createdAt: new Date(`2026-04-0${index + 1}T10:00:00.000Z`),
        campaignRows: [],
        metricRows: [
          {
            platform: 'GOOGLE',
            accountId: 'ext-google',
            accountName: 'Google Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'group-1',
            entityName: 'Brand Group',
            entityType: 'google_ad_group',
            campaignId: 'campaign-1',
            campaignName: 'Search Campaign',
            status: 'ACTIVE',
            spend: 40,
            impressions: 6000,
            clicks: 40,
            ctr: 0.67,
            cpc: 1,
            cpm: 6.67,
            conversions: 4,
            cpa: 10,
            revenue: 160,
            roas: 4,
          },
          {
            platform: 'GOOGLE',
            accountId: 'ext-google',
            accountName: 'Google Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'group-2',
            entityName: 'Generic Group',
            entityType: 'google_ad_group',
            campaignId: 'campaign-1',
            campaignName: 'Search Campaign',
            status: 'ACTIVE',
            spend: 35,
            impressions: 5500,
            clicks: 38,
            ctr: 0.69,
            cpc: 0.92,
            cpm: 6.36,
            conversions: 4,
            cpa: 8.75,
            revenue: 150,
            roas: 4.29,
          },
        ],
      })),
      {
        id: 'run-2026-04-08',
        userId: 'user-1',
        status: 'SUCCESS',
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T00:00:00.000Z'),
        isMock: false,
        createdAt: new Date('2026-04-08T10:00:00.000Z'),
        campaignRows: [],
        metricRows: [
          {
            platform: 'GOOGLE',
            accountId: 'ext-google',
            accountName: 'Google Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'group-1',
            entityName: 'Brand Group',
            entityType: 'google_ad_group',
            campaignId: 'campaign-1',
            campaignName: 'Search Campaign',
            status: 'ACTIVE',
            spend: 45,
            impressions: 5800,
            clicks: 38,
            ctr: 0.66,
            cpc: 1.18,
            cpm: 7.76,
            conversions: 0,
            cpa: null,
            revenue: 0,
            roas: 0,
          },
          {
            platform: 'GOOGLE',
            accountId: 'ext-google',
            accountName: 'Google Account',
            entityLevel: 'SUBCAMPAIGN',
            entityId: 'group-2',
            entityName: 'Generic Group',
            entityType: 'google_ad_group',
            campaignId: 'campaign-1',
            campaignName: 'Search Campaign',
            status: 'ACTIVE',
            spend: 35,
            impressions: 5600,
            clicks: 38,
            ctr: 0.68,
            cpc: 0.92,
            cpm: 6.25,
            conversions: 4,
            cpa: 8.75,
            revenue: 150,
            roas: 4.29,
          },
        ],
      },
    ] as any);

    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&platform=google')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body.insights[0]).toEqual(expect.objectContaining({
      type: 'traffic_without_results',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityName: 'Brand Group',
      evidenceStrength: 'moderate',
      decisionReadiness: 'directional',
      actionability: 'review',
      isProvisional: false,
      currency: 'USD',
    }));
  });

  it('accepts repeated accountIds query params from the frontend', async () => {
    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&accountIds=account-meta&accountIds=missing-account')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Ad account not found' });
  });

  it('forwards forceFresh requests from the API route', async () => {
    const getDailyInsightsSpy = jest.spyOn(InsightsService.prototype, 'getDailyInsights').mockResolvedValue({
      range: { start: '2026-04-08', end: '2026-04-08' },
      summary: 'Fresh insights loaded.',
      brief: 'Fresh insights loaded.',
      insights: [],
      groupedBySeverity: {
        critical: [],
        high: [],
        medium: [],
        low: [],
      },
      overview: {
        fixNow: 0,
        opportunities: 0,
        watch: 0,
        learning: 0,
      },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 0,
        latestDataDate: null,
      },
    });

    try {
      const app = createApp();

      const response = await request(app)
        .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&forceFresh=true')
        .set('Authorization', 'Bearer test-token');

      expect(response.status).toBe(200);
      expect(getDailyInsightsSpy).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, expect.objectContaining({
        startDate: '2026-04-08',
        endDate: '2026-04-08',
        forceFresh: true,
      }));
    } finally {
      getDailyInsightsSpy.mockRestore();
    }
  });

  it('stores the calculation of an owner, and never that of a visitor of a demo', async () => {
    const getDailyInsightsSpy = jest.spyOn(InsightsService.prototype, 'getDailyInsights').mockResolvedValue({ insights: [] } as any);
    const isDemo = jest.spyOn(serverExtension, 'isSyntheticDemoServer');
    const keeps = async () => {
      getDailyInsightsSpy.mockClear();
      const response = await request(createApp()).get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08').set('Authorization', 'Bearer test-token');
      expect(response.status).toBe(200);
      const { persistSnapshot, allowReadMaintenance } = getDailyInsightsSpy.mock.calls[0][1]!;
      return { persistSnapshot, allowReadMaintenance };
    };

    try {
      isDemo.mockReturnValue(false);
      expect(await keeps()).toEqual({ persistSnapshot: true, allowReadMaintenance: true });
      // All visitors of a demo read one database. What one of them looks at must not become a stored answer for the
      // others, and must not fill in a missing day.
      isDemo.mockReturnValue(true);
      expect(await keeps()).toEqual({ persistSnapshot: false, allowReadMaintenance: false });
    } finally {
      getDailyInsightsSpy.mockRestore();
      isDemo.mockRestore();
    }
  });

  it('rejects invalid limits from the API route', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/ad-pulse', adPulseRoutes);
    app.use(errorHandler);

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&limit=-1')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Limit must be a positive integer' });
    expect(mockedPrisma.reportRun.findMany).not.toHaveBeenCalled();
  });

  it('rejects malformed insights query params before querying insights', async () => {
    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-04-08&endDate=2026-04-08&limit=abc')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Limit must be a positive integer' });
    expect(mockedPrisma.reportRun.findMany).not.toHaveBeenCalled();
  });

  it('rejects impossible insights dates before querying insights', async () => {
    const app = createApp();

    const response = await request(app)
      .get('/api/ad-pulse/insights?startDate=2026-02-31')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('startDate');
    expect(mockedPrisma.reportRun.findMany).not.toHaveBeenCalled();
  });
});
