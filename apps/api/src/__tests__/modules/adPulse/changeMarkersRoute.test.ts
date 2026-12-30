import express from 'express';
import request from 'supertest';
import { errorHandler } from '../../../middleware/errorHandler';

const listMarkers = jest.fn();
const createMarker = jest.fn();
const updateMarker = jest.fn();
const removeMarker = jest.fn();
let mockWorkspaceCanWrite = true;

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
    WORKSPACE_HEADER: actual.WORKSPACE_HEADER,
    requireWorkspaceHeader: actual.requireWorkspaceHeader,
    resolveWorkspace: jest.fn((req: any, _res: any, next: any) => {
      req.workspace = {
        id: 'workspace-1',
        name: 'Workspace',
        ownerUserId: 'user-1',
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
  requireAccessTo: jest.fn(() => (_req: any, _res: any, next: any) => next()),
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../modules/adPulse/adAccounts/adAccountsService', () => ({
  AdAccountsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../modules/adPulse/reporting/reportingService', () => ({
  ReportingService: jest.fn().mockImplementation(() => ({})),
  resolveReportRanges: jest.fn(() => ({ currentRange: { start: '2026-04-08', end: '2026-04-08' } })),
}));

jest.mock('../../../modules/adPulse/insights/changeMarkers/changeMarkerService', () => ({
  ChangeMarkerService: jest.fn().mockImplementation(() => ({
    list: listMarkers,
    create: createMarker,
    update: updateMarker,
    remove: removeMarker,
  })),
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
  getTelegramTrackingReport: jest.fn(),
  getTelegramTrackingSettings: jest.fn(),
  listTelegramTrackedLinks: jest.fn(),
  telegramTrackingWebhook: jest.fn(),
  redirectTelegramTrackedLink: jest.fn(),
  updateTelegramTrackedLink: jest.fn(),
}));

jest.mock('../../../modules/adPulse/scheduling/schedulerService', () => ({
  adPulseSchedulerService: { runForUser: jest.fn() },
}));

import adPulseRoutes from '../../../modules/adPulse/routes';
import { WORKSPACE_HEADER } from '../../../middleware/workspace';

const workspaceHeaders = { [WORKSPACE_HEADER]: 'workspace-1' };

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ad-pulse', adPulseRoutes);
  app.use(errorHandler);
  return app;
}

describe('Change marker routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWorkspaceCanWrite = true;
  });

  it('lists markers by scope and range', async () => {
    listMarkers.mockResolvedValue([{ id: 'marker-1' }]);

    const response = await request(buildApp())
      .get('/api/ad-pulse/changes?startDate=2026-04-08&endDate=2026-04-10&platform=google&accountId=1&campaignId=campaign-1&includeEvaluation=true')
      .set('Authorization', 'Bearer test-token')
      .set(workspaceHeaders);

    expect(response.status).toBe(200);
    expect(listMarkers).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-08',
      endDate: '2026-04-10',
      accountId: '1',
      platform: 'google',
      campaignId: 'campaign-1',
      includeEvaluation: true,
      allowReadMaintenance: true,
    });
    expect(response.body).toEqual([{ id: 'marker-1' }]);
  });

  it('creates markers through the API', async () => {
    createMarker.mockResolvedValue({ id: 'marker-1', type: 'changed_landing_page' });

    const response = await request(buildApp())
      .post('/api/ad-pulse/changes')
      .set('Authorization', 'Bearer test-token')
      .set(workspaceHeaders)
      .send({
        accountId: '1',
        platform: 'google',
        date: '2026-04-10',
        type: 'changed_landing_page',
        category: 'marketing',
        note: 'Hero swap',
      });

    expect(response.status).toBe(201);
    expect(createMarker).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      accountId: '1',
      platform: 'google',
      date: '2026-04-10',
      type: 'changed_landing_page',
      category: 'marketing',
      note: 'Hero swap',
    }, { includeEvaluation: true, allowReadMaintenance: true });
    expect(response.body).toEqual({ id: 'marker-1', type: 'changed_landing_page' });
  });

  it('updates markers through the API', async () => {
    updateMarker.mockResolvedValue({ id: 'marker-1', type: 'updated_creative' });

    const response = await request(buildApp())
      .patch('/api/ad-pulse/changes/marker-1')
      .set('Authorization', 'Bearer test-token')
      .set(workspaceHeaders)
      .send({ type: 'updated_creative', category: 'experiment', note: '' });

    expect(response.status).toBe(200);
    expect(updateMarker).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'marker-1', {
      type: 'updated_creative',
      category: 'experiment',
      note: '',
    }, { includeEvaluation: true, allowReadMaintenance: true });
    expect(response.body).toEqual({ id: 'marker-1', type: 'updated_creative' });
  });

  it('deletes markers through the API', async () => {
    removeMarker.mockResolvedValue(undefined);

    const response = await request(buildApp())
      .delete('/api/ad-pulse/changes/marker-1')
      .set('Authorization', 'Bearer test-token')
      .set(workspaceHeaders);

    expect(response.status).toBe(204);
    expect(removeMarker).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 'marker-1');
  });

  it('rejects guest create, update, and delete attempts before reaching the service', async () => {
    mockWorkspaceCanWrite = false;
    const app = buildApp();

    const createResponse = await request(app)
      .post('/api/ad-pulse/changes')
      .set('Authorization', 'Bearer test-token')
      .set(workspaceHeaders)
      .send({
        date: '2026-04-10',
        type: 'changed_landing_page',
      });
    const updateResponse = await request(app)
      .patch('/api/ad-pulse/changes/marker-1')
      .set('Authorization', 'Bearer test-token')
      .set(workspaceHeaders)
      .send({ type: 'updated_creative', category: 'experiment', note: '' });
    const deleteResponse = await request(app)
      .delete('/api/ad-pulse/changes/marker-1')
      .set('Authorization', 'Bearer test-token')
      .set(workspaceHeaders);

    expect(createResponse.status).toBe(403);
    expect(updateResponse.status).toBe(403);
    expect(deleteResponse.status).toBe(403);
    expect(createResponse.body.error).toBe('Workspace owner access is required');
    expect(createMarker).not.toHaveBeenCalled();
    expect(updateMarker).not.toHaveBeenCalled();
    expect(removeMarker).not.toHaveBeenCalled();
  });

  it('rejects scoped requests without an active workspace selection', async () => {
    const response = await request(buildApp())
      .get('/api/ad-pulse/changes')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Active workspace selection is required');
    expect(listMarkers).not.toHaveBeenCalled();
  });
});
