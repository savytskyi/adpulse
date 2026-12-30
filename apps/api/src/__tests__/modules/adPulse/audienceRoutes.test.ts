import express from 'express';
import request from 'supertest';
import { errorHandler } from '../../../middleware/errorHandler';

const socialAudienceMethods = {
  buildCallbackRedirectUrl: jest.fn(),
  startConnection: jest.fn(),
  completeConnection: jest.fn(),
  getOverview: jest.fn(),
  getProviderStatus: jest.fn(),
  listProviderSources: jest.fn(),
  selectSources: jest.fn(),
  syncSelectedSources: jest.fn(),
  disconnectProvider: jest.fn(),
};

const getComparison = jest.fn();
const organicSocialAuthMethods = {
  buildCallbackRedirectUrl: jest.fn(),
  startConnection: jest.fn(),
  completeConnection: jest.fn(),
  getOverview: jest.fn(),
  disconnectProvider: jest.fn(),
};
const organicSocialSyncProvider = jest.fn();
const getOrganicSocialReport = jest.fn();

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
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
  hasActiveSubscription: jest.fn().mockResolvedValue(true),
}));

jest.mock('../../../modules/adPulse/adAccounts/adAccountsService', () => ({
  AdAccountsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/reporting/reportingService', () => ({
  ReportingService: jest.fn().mockImplementation(() => ({})),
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

jest.mock('../../../modules/adPulse/socialAudience/socialAudienceService', () => ({
  SocialAudienceService: jest.fn().mockImplementation(() => socialAudienceMethods),
}));

jest.mock('../../../modules/adPulse/organicSocial/authService', () => ({
  organicSocialAuthService: organicSocialAuthMethods,
}));

jest.mock('../../../modules/adPulse/organicSocial/syncService', () => ({
  organicSocialSyncService: {
    syncProvider: organicSocialSyncProvider,
  },
}));

jest.mock('../../../modules/adPulse/organicSocial/metricsService', () => ({
  organicSocialMetricsService: {
    getReport: getOrganicSocialReport,
  },
}));

jest.mock('../../../modules/adPulse/funnel/audienceGrowthVsSpendService', () => ({
  AudienceGrowthVsSpendService: jest.fn().mockImplementation(() => ({
    getComparison,
  })),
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

import adPulseRoutes from '../../../modules/adPulse/routes';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ad-pulse', adPulseRoutes);
  app.use(errorHandler);
  return app;
}

describe('Audience routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    socialAudienceMethods.buildCallbackRedirectUrl.mockImplementation((provider: string) => `https://app.example.com/app/integrations?platform=${provider === 'instagram' ? 'instagram' : 'facebook-pages'}&code=code-1&state=state-1`);
    socialAudienceMethods.startConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://facebook.com/oauth', state: 'state-1' });
    socialAudienceMethods.completeConnection.mockResolvedValue({ statuses: [], sources: [] });
    socialAudienceMethods.getOverview.mockResolvedValue({ statuses: [], sources: [] });
    socialAudienceMethods.getProviderStatus.mockResolvedValue({
      provider: 'facebook_page',
      label: 'Facebook Pages',
      status: 'CONNECTED',
      isConfigured: true,
      availableCount: 1,
      selectedCount: 1,
      lastSyncedAt: '2026-04-22T10:00:00.000Z',
    });
    socialAudienceMethods.listProviderSources.mockResolvedValue([]);
    socialAudienceMethods.selectSources.mockResolvedValue({ statuses: [], sources: [] });
    socialAudienceMethods.syncSelectedSources.mockResolvedValue({
      provider: 'facebook_page',
      label: 'Facebook Pages',
      status: 'CONNECTED',
      isConfigured: true,
      availableCount: 1,
      selectedCount: 1,
      lastSyncedAt: '2026-04-22T10:00:00.000Z',
      dateFrom: '2026-04-01',
      dateTo: '2026-04-21',
      syncedSourceCount: 1,
      syncedDays: 21,
    });
    socialAudienceMethods.disconnectProvider.mockResolvedValue({ statuses: [], sources: [] });
    organicSocialAuthMethods.buildCallbackRedirectUrl.mockReturnValue('https://app.example.com/app/integrations?organicSocialProvider=x&code=code-1&state=state-1');
    organicSocialAuthMethods.startConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://x.com/oauth', state: 'state-x' });
    organicSocialAuthMethods.completeConnection.mockResolvedValue({ statuses: [], connections: [] });
    organicSocialAuthMethods.getOverview.mockResolvedValue({ statuses: [], connections: [] });
    organicSocialAuthMethods.disconnectProvider.mockResolvedValue({ statuses: [], connections: [] });
    organicSocialSyncProvider.mockResolvedValue({
      provider: 'x',
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 0,
    });
    getOrganicSocialReport.mockResolvedValue({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      providers: ['x', 'reddit'],
      rows: [],
      totals: {
        postsPublished: 0,
        repliesSent: 0,
        repliesReceived: 0,
        followerDelta: 0,
        followerCountEndOfPeriod: null,
        impressions: 0,
        views: 0,
        profileViews: 0,
        reach: 0,
        engagements: 0,
      },
    });
    getComparison.mockResolvedValue({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      audienceMetric: 'growth',
      currency: 'EUR',
      series: [],
      sources: { spend: [], audience: [], selectedAudience: [], payments: [] },
    });
  });

  it('redirects the Facebook Pages callback back to the frontend', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/integrations/facebook-pages/callback?code=code-1&state=state-1');

    expect(response.status).toBe(302);
    expect(socialAudienceMethods.buildCallbackRedirectUrl).toHaveBeenCalledWith('facebook_page', {
      code: 'code-1',
      state: 'state-1',
      error: null,
      error_reason: null,
    });
  });

  it('starts and completes Facebook Pages auth for the authenticated workspace', async () => {
    const app = buildApp();

    const startResponse = await request(app)
      .post('/api/ad-pulse/integrations/facebook-pages/start')
      .set('Authorization', 'Bearer test-token')
      .send({});
    const completeResponse = await request(app)
      .post('/api/ad-pulse/integrations/facebook-pages/token')
      .set('Authorization', 'Bearer test-token')
      .send({ code: 'code-1', state: 'state-1' });

    expect(startResponse.status).toBe(200);
    expect(socialAudienceMethods.startConnection).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'facebook_page');
    expect(completeResponse.status).toBe(200);
    expect(socialAudienceMethods.completeConnection).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'facebook_page', 'code-1', 'state-1');
  });

  it('lists, selects, syncs, and disconnects Facebook Pages', async () => {
    const app = buildApp();

    await request(app)
      .get('/api/ad-pulse/integrations/facebook-pages/status')
      .set('Authorization', 'Bearer test-token');
    await request(app)
      .get('/api/ad-pulse/integrations/facebook-pages/available')
      .set('Authorization', 'Bearer test-token');
    await request(app)
      .post('/api/ad-pulse/integrations/facebook-pages/select')
      .set('Authorization', 'Bearer test-token')
      .send({ connectionIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] });
    await request(app)
      .post('/api/ad-pulse/integrations/facebook-pages/sync')
      .set('Authorization', 'Bearer test-token')
      .send({ days: 90 });
    await request(app)
      .post('/api/ad-pulse/integrations/facebook-pages/disconnect')
      .set('Authorization', 'Bearer test-token')
      .send({});

    expect(socialAudienceMethods.getProviderStatus).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'facebook_page');
    expect(socialAudienceMethods.listProviderSources).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'facebook_page');
    expect(socialAudienceMethods.selectSources).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'facebook_page', ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']);
    expect(socialAudienceMethods.syncSelectedSources).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'facebook_page', 90);
    expect(socialAudienceMethods.disconnectProvider).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'facebook_page');
  });

  it('routes Instagram auth and source actions through the generic audience service', async () => {
    const app = buildApp();

    const callbackResponse = await request(app)
      .get('/api/ad-pulse/integrations/instagram/callback?code=code-1&state=state-1');
    const startResponse = await request(app)
      .post('/api/ad-pulse/integrations/instagram/start')
      .set('Authorization', 'Bearer test-token')
      .send({});
    await request(app)
      .post('/api/ad-pulse/integrations/instagram/token')
      .set('Authorization', 'Bearer test-token')
      .send({ code: 'code-1', state: 'state-1' });
    await request(app)
      .get('/api/ad-pulse/integrations/instagram/status')
      .set('Authorization', 'Bearer test-token');
    await request(app)
      .get('/api/ad-pulse/integrations/instagram/available')
      .set('Authorization', 'Bearer test-token');
    await request(app)
      .post('/api/ad-pulse/integrations/instagram/select')
      .set('Authorization', 'Bearer test-token')
      .send({ connectionIds: ['33333333-3333-4333-8333-333333333333'] });
    await request(app)
      .post('/api/ad-pulse/integrations/instagram/sync')
      .set('Authorization', 'Bearer test-token')
      .send({ days: 30 });
    await request(app)
      .post('/api/ad-pulse/integrations/instagram/disconnect')
      .set('Authorization', 'Bearer test-token')
      .send({});

    expect(callbackResponse.status).toBe(302);
    expect(socialAudienceMethods.buildCallbackRedirectUrl).toHaveBeenCalledWith('instagram', {
      code: 'code-1',
      state: 'state-1',
      error: null,
      error_reason: null,
    });
    expect(startResponse.status).toBe(200);
    expect(socialAudienceMethods.startConnection).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'instagram');
    expect(socialAudienceMethods.completeConnection).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'instagram', 'code-1', 'state-1');
    expect(socialAudienceMethods.getProviderStatus).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'instagram');
    expect(socialAudienceMethods.listProviderSources).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'instagram');
    expect(socialAudienceMethods.selectSources).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'instagram', ['33333333-3333-4333-8333-333333333333']);
    expect(socialAudienceMethods.syncSelectedSources).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'instagram', 30);
    expect(socialAudienceMethods.disconnectProvider).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'instagram');
  });

  it('routes organic social OAuth, sync, disconnect, overview, and report requests', async () => {
    const app = buildApp();

    const callbackResponse = await request(app)
      .get('/api/ad-pulse/integrations/organic-social/x/callback?code=code-1&state=state-1');
    await request(app)
      .get('/api/ad-pulse/integrations/organic-social/overview')
      .set('Authorization', 'Bearer test-token');
    await request(app)
      .post('/api/ad-pulse/integrations/organic-social/x/start')
      .set('Authorization', 'Bearer test-token')
      .send({});
    await request(app)
      .post('/api/ad-pulse/integrations/organic-social/x/token')
      .set('Authorization', 'Bearer test-token')
      .send({ code: 'code-1', state: 'state-1' });
    await request(app)
      .post('/api/ad-pulse/integrations/organic-social/x/sync')
      .set('Authorization', 'Bearer test-token')
      .send({ days: 90 });
    await request(app)
      .post('/api/ad-pulse/integrations/organic-social/x/disconnect')
      .set('Authorization', 'Bearer test-token')
      .send({});
    await request(app)
      .get('/api/ad-pulse/reporting/organic-social?dateFrom=2026-04-01&dateTo=2026-04-03&providers=x&providers=reddit&sourceIds=x-user-1&sourceKeys=x:x-user-1')
      .set('Authorization', 'Bearer test-token');

    expect(callbackResponse.status).toBe(302);
    expect(organicSocialAuthMethods.buildCallbackRedirectUrl).toHaveBeenCalledWith('x', {
      code: 'code-1',
      state: 'state-1',
      error: null,
      error_description: null,
    });
    expect(organicSocialAuthMethods.getOverview).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' });
    expect(organicSocialAuthMethods.startConnection).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'x');
    expect(organicSocialAuthMethods.completeConnection).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'x', 'code-1', 'state-1');
    expect(organicSocialSyncProvider).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'x', 90);
    expect(organicSocialAuthMethods.disconnectProvider).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'x');
    expect(getOrganicSocialReport).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      providers: ['x', 'reddit'],
      sourceIds: ['x-user-1'],
      sourceKeys: ['x:x-user-1'],
    });
  });

  it('parses audience growth vs spend filters from query params', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-01&dateTo=2026-04-03&spendProviders=meta_ads&spendProviders=google_ads&adAccountIds=account-1&campaignIds=cmp-1&audienceProviders=instagram&audienceProviders=telegram&audienceSourceIds=source-1&audienceScopeMode=custom&paymentProviders=stripe&audienceMetric=total&aggregateSpend=false&aggregateAudience=true')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(getComparison).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      spendProviders: ['meta_ads', 'google_ads'],
      adAccountIds: ['account-1'],
      campaignIds: ['cmp-1'],
      audienceProviders: ['instagram', 'telegram'],
      audienceSourceIds: ['source-1'],
      audienceScopeMode: 'custom',
      paymentProviders: ['stripe'],
      audienceMetric: 'total',
      groupBy: 'day',
      aggregateSpend: false,
      aggregateAudience: true,
      createConfigIfMissing: true,
      allowReadMaintenance: true,
    });
  });

  it('defaults dateTo for single-day audience growth vs spend queries', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-01')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(getComparison).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      spendProviders: [],
      adAccountIds: undefined,
      campaignIds: undefined,
      audienceProviders: [],
      audienceSourceIds: undefined,
      audienceScopeMode: 'auto',
      paymentProviders: [],
      audienceMetric: 'growth',
      groupBy: 'day',
      aggregateSpend: true,
      aggregateAudience: true,
      createConfigIfMissing: true,
      allowReadMaintenance: true,
    });
  });

  it('rejects invalid audience growth vs spend filters before querying comparisons', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-01&spendProviders=snapchat_ads')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('spendProviders');
    expect(getComparison).not.toHaveBeenCalled();
  });

  it('rejects invalid audience growth booleans instead of coercing them', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-01&aggregateSpend=sometimes')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('aggregateSpend');
    expect(getComparison).not.toHaveBeenCalled();
  });

  it('rejects impossible audience growth dates before querying comparisons', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-31')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('dateFrom');
    expect(getComparison).not.toHaveBeenCalled();
  });

  it('keeps scoped campaign selection ids intact for audience growth vs spend filters', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/reporting/audience-growth-vs-spend?dateFrom=2026-04-01&dateTo=2026-04-03&campaignIds=11111111-1111-4111-8111-111111111111%3Ashared-campaign')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(getComparison).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      spendProviders: [],
      adAccountIds: undefined,
      campaignIds: ['11111111-1111-4111-8111-111111111111:shared-campaign'],
      audienceProviders: [],
      audienceSourceIds: undefined,
      audienceScopeMode: 'auto',
      paymentProviders: [],
      audienceMetric: 'growth',
      groupBy: 'day',
      aggregateSpend: true,
      aggregateAudience: true,
      createConfigIfMissing: true,
      allowReadMaintenance: true,
    });
  });
});
