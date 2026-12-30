import express from 'express';
import request from 'supertest';
import { errorHandler } from '../../../middleware/errorHandler';

const attributionServiceMock = {
  getOverview: jest.fn(),
  connectProvider: jest.fn(),
  syncProvider: jest.fn(),
  disconnectProvider: jest.fn(),
  handleWebhook: jest.fn(),
  getMobileAttributionReport: jest.fn(),
  getMobileAttributionCohorts: jest.fn(),
};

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
  ReportingService: jest.fn().mockImplementation(() => ({
    getDailySpendRows: jest.fn(),
  })),
  resolveReportRanges: jest.fn(() => ({ currentRange: { start: '2026-04-10', end: '2026-04-16' } })),
}));

jest.mock('../../../modules/adPulse/insights/changeMarkers/changeMarkerService', () => ({
  ChangeMarkerService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/insights/service', () => ({
  InsightsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/delivery/telegramService', () => ({
  TelegramService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/scheduling/schedulerService', () => ({
  adPulseSchedulerService: { runForUser: jest.fn() },
}));

jest.mock('../../../modules/adPulse/telegram/telegramTrackingController', () => ({
  connectTelegramChannel: jest.fn(),
  createTelegramTrackedLink: jest.fn(),
  getTelegramTrackingReport: jest.fn(),
  getTelegramTrackingSettings: jest.fn(),
  listTelegramTrackedLinks: jest.fn(),
  updateTelegramTrackedLink: jest.fn(),
  updateTelegramTrackingSettings: jest.fn(),
}));

jest.mock('../../../modules/adPulse/mobileAttribution/attributionService', () => ({
  attributionService: attributionServiceMock,
}));

import adPulseRoutes from '../../../modules/adPulse/routes';
import { ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER } from '../../../modules/adPulse/mobileAttribution/types';


function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ad-pulse', adPulseRoutes);
  app.use(errorHandler);
  return app;
}

describe('Attribution routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    attributionServiceMock.getOverview.mockResolvedValue({ statuses: [], apps: [] });
    attributionServiceMock.connectProvider.mockResolvedValue({ statuses: [], apps: [] });
    attributionServiceMock.syncProvider.mockResolvedValue({
      provider: 'appsflyer',
      label: 'AppsFlyer',
      status: 'CONNECTED',
      startDate: '2026-04-10',
      endDate: '2026-04-16',
      importedEvents: 2,
      importedCohorts: 1,
      importedLinks: 1,
      lastSyncedAt: '2026-04-16T08:00:00.000Z',
    });
    attributionServiceMock.disconnectProvider.mockResolvedValue({ statuses: [], apps: [] });
    attributionServiceMock.handleWebhook.mockResolvedValue({ accepted: true, eventCount: 1, cohortCount: 0, linkCount: 0 });
    attributionServiceMock.getMobileAttributionReport.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-16',
      currency: 'EUR',
      summary: { installs: 10, cpi: 2, appRevenue: 100, installToPurchaseRate: 0.1, roas: 5, directMatchedInstalls: 7, weakMatchedInstalls: 2, unmatchedInstalls: 1 },
      timeline: [],
      campaigns: [],
      mediaSources: [],
      cohorts: [],
      insights: [],
    });
    attributionServiceMock.getMobileAttributionCohorts.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-16', currency: 'EUR', rows: [] });
  });

  it('routes attribution integration actions through the attribution service', async () => {
    const app = buildApp();

    await request(app)
      .get('/api/ad-pulse/integrations/attribution/overview')
      .set('Authorization', 'Bearer test-token');
    await request(app)
      .post('/api/ad-pulse/integrations/attribution/appsflyer/connect')
      .set('Authorization', 'Bearer test-token')
      .send({
        apiToken: 'api-token-12345',
        webhookSecret: 'webhook-secret',
        apps: [{ externalAppId: 'pulse-ios', name: 'Pulse iOS', appPlatform: 'ios' }],
      });
    await request(app)
      .post('/api/ad-pulse/integrations/attribution/appsflyer/sync')
      .set('Authorization', 'Bearer test-token')
      .send({ startDate: '2026-04-10', endDate: '2026-04-16', pullEvents: true, pullCohorts: true });
    await request(app)
      .post('/api/ad-pulse/integrations/attribution/appsflyer/disconnect')
      .set('Authorization', 'Bearer test-token')
      .send({});

    expect(attributionServiceMock.getOverview).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' });
    expect(attributionServiceMock.connectProvider).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'appsflyer', expect.any(Object));
    expect(attributionServiceMock.syncProvider).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'appsflyer', expect.objectContaining({ startDate: '2026-04-10' }));
    expect(attributionServiceMock.disconnectProvider).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'appsflyer');
  });

  it('parses reporting filters for the mobile attribution endpoints', async () => {
    const app = buildApp();

    const reportResponse = await request(app)
      .get('/api/ad-pulse/reporting/mobile-attribution?startDate=2026-04-10&endDate=2026-04-16&providers=appsflyer&appIds=app-1&mediaSources=Facebook%20Ads&campaignIds=cmp-1&maxRetentionDay=14')
      .set('Authorization', 'Bearer test-token');
    const cohortResponse = await request(app)
      .get('/api/ad-pulse/reporting/mobile-attribution/cohorts?startDate=2026-04-10&endDate=2026-04-16&providers=appsflyer&maxRetentionDay=14')
      .set('Authorization', 'Bearer test-token');

    expect(reportResponse.status).toBe(200);
    expect(cohortResponse.status).toBe(200);
    expect(attributionServiceMock.getMobileAttributionReport).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-16',
      providers: ['appsflyer'],
      appIds: ['app-1'],
      mediaSources: ['Facebook Ads'],
      campaignIds: ['cmp-1'],
      maxRetentionDay: 14,
    });
    expect(attributionServiceMock.getMobileAttributionCohorts).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-10',
      endDate: '2026-04-16',
      providers: ['appsflyer'],
      appIds: undefined,
      mediaSources: undefined,
      campaignIds: undefined,
      maxRetentionDay: 14,
    });
  });

  it('accepts public attribution webhooks', async () => {
    const response = await request(buildApp())
      .post('/api/ad-pulse/attribution/webhooks/appsflyer/account-1')
      .set(ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER, 'secret-1')
      .send({ event_type: 'install' });

    expect(response.status).toBe(200);
    expect(attributionServiceMock.handleWebhook).toHaveBeenCalledWith('appsflyer', 'account-1', 'secret-1', { event_type: 'install' });
  });

  it('does not accept attribution webhook tokens from query strings', async () => {
    const response = await request(buildApp())
      .post('/api/ad-pulse/attribution/webhooks/appsflyer/account-1?token=secret-1')
      .send({ event_type: 'install' });

    expect(response.status).toBe(400);
    expect(attributionServiceMock.handleWebhook).not.toHaveBeenCalled();
  });

  it('rejects invalid cohort query parameters before hitting the service', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/reporting/mobile-attribution/cohorts?startDate=2026-04-16&endDate=bad-date&maxRetentionDay=0')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(attributionServiceMock.getMobileAttributionCohorts).not.toHaveBeenCalled();
  });
});
