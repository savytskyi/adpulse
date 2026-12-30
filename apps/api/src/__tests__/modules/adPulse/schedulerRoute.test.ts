import express from 'express';
import request from 'supertest';
import { errorHandler } from '../../../middleware/errorHandler';

jest.mock('../../../middleware/auth', () => ({
  authenticate: jest.fn((req: any, _res: any, next: any) => {
    req.user = { id: 'staff-1', isStaff: true };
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
      ownerUserId: 'owner-1',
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

jest.mock('../../../modules/adPulse/insights/changeMarkers/changeMarkerService', () => ({
  ChangeMarkerService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/insights/service', () => ({
  InsightsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/reporting/reportingService', () => ({
  ReportingService: jest.fn().mockImplementation(() => ({})),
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

jest.mock('../../../modules/adPulse/scheduling/schedulerService', () => ({
  adPulseSchedulerService: { runForWorkspace: jest.fn().mockResolvedValue(['workspace-1']) },
}));

import { authenticate, requireStaffAccess } from '../../../middleware/auth';
import { adPulseSchedulerService } from '../../../modules/adPulse/scheduling/schedulerService';
import adPulseRoutes from '../../../modules/adPulse/routes';

const mockedAuthenticate = authenticate as jest.MockedFunction<typeof authenticate>;
const mockedRequireStaffAccess = requireStaffAccess as jest.MockedFunction<typeof requireStaffAccess>;
const mockedSchedulerService = adPulseSchedulerService as jest.Mocked<typeof adPulseSchedulerService>;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ad-pulse', adPulseRoutes);
  app.use(errorHandler);
  return app;
}

describe('POST /api/ad-pulse/scheduler/run', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAuthenticate.mockImplementation((req: any, _res: any, next: any) => {
      req.user = { id: 'staff-1', isStaff: true };
      next();
    });
    mockedRequireStaffAccess.mockImplementation((_req: any, _res: any, next: any) => next());
    mockedSchedulerService.runForWorkspace.mockResolvedValue(['workspace-1'] as any);
  });

  it('runs the scheduler for the selected workspace and ignores raw user ids', async () => {
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/scheduler/run')
      .set('Authorization', 'Bearer test-token')
      .send({ userId: 'user-1' });

    expect(response.status).toBe(200);
    expect(mockedRequireStaffAccess).toHaveBeenCalled();
    expect(mockedSchedulerService.runForWorkspace).toHaveBeenCalledWith(expect.objectContaining({
      id: 'workspace-1',
      ownerUserId: 'owner-1',
    }));
  });

  it('blocks non-staff requests before running the scheduler', async () => {
    mockedRequireStaffAccess.mockImplementationOnce((_req: any, res: any) => {
      res.status(403).json({ error: 'Staff access is required' });
    });

    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/scheduler/run')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Staff access is required' });
    expect(mockedSchedulerService.runForWorkspace).not.toHaveBeenCalled();
  });
});
