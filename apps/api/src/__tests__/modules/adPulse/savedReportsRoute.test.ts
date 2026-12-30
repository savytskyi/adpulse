import express from 'express';
import request from 'supertest';
import { ForbiddenError, errorHandler } from '../../../middleware/errorHandler';

const listRuns = jest.fn();
const getLatestRun = jest.fn();
const getRun = jest.fn();
const exportRunCsv = jest.fn();
const getTelegramTrackingReport = jest.fn();
const generateReport = jest.fn();
const resendLatestRun = jest.fn();
const getReportTrend = jest.fn();
const getReportHourly = jest.fn();
const getReportSummary = jest.fn();
const getReportDistribution = jest.fn();
const getReportConversionBreakdown = jest.fn();
const getReportBreakdown = jest.fn();
let mockWorkspaceCanWrite = true;

const reportDataRouteCases = [
  { path: '/api/ad-pulse/reports/trend', serviceMock: getReportTrend, result: { points: [] } },
  { path: '/api/ad-pulse/reports/hourly', serviceMock: getReportHourly, result: { availability: { status: 'ready', failedPlatforms: [] }, cells: [], unsupportedPlatforms: [], warnings: [] } },
  { path: '/api/ad-pulse/reports/summary', serviceMock: getReportSummary, result: { summary: {} } },
  { path: '/api/ad-pulse/reports/distribution', serviceMock: getReportDistribution, result: { buckets: [] } },
  { path: '/api/ad-pulse/reports/conversion-breakdown', serviceMock: getReportConversionBreakdown, result: { rows: [] } },
  { path: '/api/ad-pulse/reports/breakdown', serviceMock: getReportBreakdown, result: { rows: [] } },
];

jest.mock('../../../middleware/auth', () => ({
  authenticate: jest.fn((req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', isStaff: false };
    next();
  }),
  requireStaffAccess: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../../middleware/workspace', () => {
  const actual = jest.requireActual('../../../middleware/workspace');

  return {
    requireWorkspaceHeader: jest.fn((_req: any, _res: any, next: any) => next()),
    resolveWorkspace: jest.fn((req: any, _res: any, next: any) => {
      req.workspace = {
        id: 'workspace-1',
        name: 'Workspace',
        ownerUserId: mockWorkspaceCanWrite ? 'user-1' : 'owner-1',
        role: mockWorkspaceCanWrite ? 'OWNER' : 'GUEST',
        canWrite: mockWorkspaceCanWrite,
      };
      next();
    }),
    requireWorkspaceOwner: jest.fn((_req: any, _res: any, next: any) => next()),
    requireWorkspaceWrite: actual.requireWorkspaceWrite,
  };
});

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  requireActiveSubscription: jest.fn((_req: any, _res: any, next: any) => next()),
  // The check of a purpose stands on the same mock here. subscriptionGates.test.ts tells the purposes apart.
  requireAccessTo: () => (req: any, res: any, next: any) => (
    jest.requireMock('../../../modules/adPulse/workspace/subscriptionAccess').requireActiveSubscription(req, res, next)),
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../modules/adPulse/adAccounts/adAccountsService', () => ({
  AdAccountsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/reporting/reportingService', () => ({
  ReportingService: jest.fn().mockImplementation(() => ({
    listRuns,
    getLatestRun,
    getRun,
    exportRunCsv,
    generateReport,
    resendLatestRun,
    getReportTrend,
    getReportHourly,
    getReportSummary,
    getReportDistribution,
    getReportConversionBreakdown,
    getReportBreakdown,
  })),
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

jest.mock('../../../modules/adPulse/telegram/telegramTrackingController', () => ({
  connectTelegramChannel: jest.fn(),
  createTelegramTrackedLink: jest.fn(),
  getTelegramTrackingReport,
  getTelegramTrackingSettings: jest.fn(),
  listTelegramTrackedLinks: jest.fn(),
  telegramTrackingWebhook: jest.fn(),
  redirectTelegramTrackedLink: jest.fn(),
  updateTelegramTrackedLink: jest.fn(),
}));

jest.mock('../../../modules/adPulse/scheduling/schedulerService', () => ({
  adPulseSchedulerService: { runForUser: jest.fn() },
}));

import { requireActiveSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';
import adPulseRoutes from '../../../modules/adPulse/routes';

const mockedRequireActiveSubscription = requireActiveSubscription as jest.MockedFunction<typeof requireActiveSubscription>;

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ad-pulse', adPulseRoutes);
  app.use(errorHandler);
  return app;
}

describe('Saved report routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWorkspaceCanWrite = true;
    mockedRequireActiveSubscription.mockImplementation((_req: any, _res: any, next: any) => next());
  });

  it('requires an active subscription before listing saved runs', async () => {
    listRuns.mockResolvedValue([{ id: 'run-1' }]);

    const response = await request(buildApp())
      .get('/api/ad-pulse/reports/runs')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ id: 'run-1' }]);
    expect(mockedRequireActiveSubscription).toHaveBeenCalledTimes(1);
    expect(listRuns).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' });
  });

  it('requires an active subscription before loading the latest saved run', async () => {
    getLatestRun.mockResolvedValue({ id: 'run-latest' });

    const response = await request(buildApp())
      .get('/api/ad-pulse/reports/latest')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: 'run-latest' });
    expect(mockedRequireActiveSubscription).toHaveBeenCalledTimes(1);
    expect(getLatestRun).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' });
  });

  it('requires an active subscription before loading a saved run detail', async () => {
    getRun.mockResolvedValue({ id: 'run-1' });

    const response = await request(buildApp())
      .get('/api/ad-pulse/reports/run-1')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: 'run-1' });
    expect(mockedRequireActiveSubscription).toHaveBeenCalledTimes(1);
    expect(getRun).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'run-1');
  });

  it('routes the telegram report endpoint to the telegram controller instead of the saved run controller', async () => {
    getTelegramTrackingReport.mockImplementation(async (_req: any, res: any) => {
      res.json({ ok: true });
    });

    const response = await request(buildApp())
      .get('/api/ad-pulse/reports/telegram')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(mockedRequireActiveSubscription).toHaveBeenCalledTimes(1);
    expect(getTelegramTrackingReport).toHaveBeenCalledTimes(1);
    expect(getRun).not.toHaveBeenCalled();
  });

  it('requires an active subscription before exporting a saved run', async () => {
    exportRunCsv.mockResolvedValue('campaign,spend\nBrand,120\n');

    const response = await request(buildApp())
      .get('/api/ad-pulse/reports/run-1/export.csv')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
    expect(response.text).toBe('campaign,spend\nBrand,120\n');
    expect(response.headers['content-type']).toContain('text/csv');
    expect(mockedRequireActiveSubscription).toHaveBeenCalledTimes(1);
    expect(exportRunCsv).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'run-1');
  });

  it('lets workspace owners run ad-hoc report data queries', async () => {
    getReportTrend.mockResolvedValue({ points: [] });

    const response = await request(buildApp())
      .post('/api/ad-pulse/reports/trend')
      .set('Authorization', 'Bearer test-token')
      .send({ startDate: '2026-04-01', endDate: '2026-04-07' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ points: [] });
    expect(getReportTrend).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, expect.objectContaining({
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      allowReadMaintenance: true,
      createConfigIfMissing: true,
      persistSnapshot: true,
    }));
  });

  it.each(reportDataRouteCases)('lets read-only guests run report data query $path without read maintenance', async ({ path, serviceMock, result }) => {
    mockWorkspaceCanWrite = false;
    serviceMock.mockResolvedValue(result);

    const response = await request(buildApp())
      .post(path)
      .set('Authorization', 'Bearer test-token')
      .send({ startDate: '2026-04-01', endDate: '2026-04-07' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual(result);
    expect(serviceMock).toHaveBeenCalledWith({ userId: 'owner-1', workspaceId: 'workspace-1' }, expect.objectContaining({
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      allowReadMaintenance: false,
      createConfigIfMissing: false,
      persistSnapshot: false,
    }));
  });

  it('validates read-only report queries before calling the service', async () => {
    mockWorkspaceCanWrite = false;

    const response = await request(buildApp())
      .post('/api/ad-pulse/reports/trend')
      .set('Authorization', 'Bearer test-token')
      .send({ startDate: 'not-a-date' });

    expect(response.status).toBe(400);
    expect(getReportTrend).not.toHaveBeenCalled();
  });

  it.each([
    { path: '/api/ad-pulse/reports/preview', serviceMock: generateReport },
    { path: '/api/ad-pulse/reports/send-now', serviceMock: generateReport },
    { path: '/api/ad-pulse/reports/resend-last', serviceMock: resendLatestRun },
  ])('blocks read-only guests from mutating report route $path', async ({ path, serviceMock }) => {
    mockWorkspaceCanWrite = false;

    const response = await request(buildApp())
      .post(path)
      .set('Authorization', 'Bearer test-token')
      .send({ startDate: '2026-04-01', endDate: '2026-04-07' });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe('Workspace owner access is required');
    expect(serviceMock).not.toHaveBeenCalled();
  });

  it.each([
    {
      path: '/api/ad-pulse/reports/runs',
      serviceMock: listRuns,
    },
    {
      path: '/api/ad-pulse/reports/latest',
      serviceMock: getLatestRun,
    },
    {
      path: '/api/ad-pulse/reports/run-1',
      serviceMock: getRun,
    },
    {
      path: '/api/ad-pulse/reports/run-1/export.csv',
      serviceMock: exportRunCsv,
    },
  ])('blocks $path when subscription access fails', async ({ path, serviceMock }) => {
    mockedRequireActiveSubscription.mockImplementation((_req: any, _res: any, next: any) => {
      next(new ForbiddenError('An active subscription is required for AdPulse'));
    });

    const response = await request(buildApp())
      .get(path)
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
    expect(response.body).toEqual(expect.objectContaining({
      error: 'An active subscription is required for AdPulse',
    }));
    expect(serviceMock).not.toHaveBeenCalled();
  });

  it.each(reportDataRouteCases)('blocks report data query $path when subscription access fails', async ({ path, serviceMock }) => {
    mockedRequireActiveSubscription.mockImplementation((_req: any, _res: any, next: any) => {
      next(new ForbiddenError('An active subscription is required for AdPulse'));
    });

    const response = await request(buildApp())
      .post(path)
      .set('Authorization', 'Bearer test-token')
      .send({ startDate: '2026-04-01', endDate: '2026-04-07' });

    expect(response.status).toBe(403);
    expect(response.body).toEqual(expect.objectContaining({
      error: 'An active subscription is required for AdPulse',
    }));
    expect(serviceMock).not.toHaveBeenCalled();
  });
});
