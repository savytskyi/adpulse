import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import settingsRoutes from '../../routes/settings';
import { workspaceService } from '../../services/workspaceService';
import * as settingsController from '../../controllers/settingsController';

jest.mock('../../middleware/auth', () => ({
  authenticate: jest.fn((req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: 'user-1' } as any;
    next();
  }),
}));

jest.mock('../../services/workspaceService', () => ({
  workspaceService: {
    resolveAccess: jest.fn(),
  },
}));

jest.mock('../../controllers/settingsController', () => ({
  getSettingsProfile: jest.fn((req: Request, res: Response) => {
    res.json({ ok: true, workspaceId: req.workspace?.id || null });
  }),
  updateUserProfile: jest.fn((req: Request, res: Response) => {
    res.json({ ok: true, workspaceId: req.workspace?.id || null });
  }),
  requestEmailUpdate: jest.fn(),
  verifyEmailUpdate: jest.fn(),
  verifyEmailUpdateFromLink: jest.fn(),
  previewReportEmailDeliveryDisableFromLink: jest.fn(),
  disableReportEmailDeliveryFromLink: jest.fn(),
  connectSocialAccount: jest.fn(),
  disconnectSocialAccount: jest.fn(),
  deleteAccount: jest.fn(),
  getPrivacyPolicy: jest.fn(),
  getTermsOfService: jest.fn(),
  submitSupportRequest: jest.fn(),
  getFAQs: jest.fn(),
}));

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/settings', settingsRoutes);
  app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error.statusCode || 500).json({ error: error.message });
  });
  return app;
}

describe('settings profile routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(workspaceService.resolveAccess).mockResolvedValue({
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
      canWrite: true,
    });
  });

  it('requires an active workspace header when reading the settings profile', async () => {
    const response = await request(buildApp())
      .get('/api/settings/profile')
      .set('Authorization', 'Bearer token-1');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Active workspace selection is required' });
    expect(workspaceService.resolveAccess).not.toHaveBeenCalled();
    expect(settingsController.getSettingsProfile).not.toHaveBeenCalled();
  });

  it('resolves the selected workspace before reading the settings profile', async () => {
    const response = await request(buildApp())
      .get('/api/settings/profile')
      .set('Authorization', 'Bearer token-1')
      .set('X-Ad-Pulse-Workspace-Id', 'workspace-1');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, workspaceId: 'workspace-1' });
    expect(workspaceService.resolveAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), 'workspace-1');
    expect(settingsController.getSettingsProfile).toHaveBeenCalledTimes(1);
  });

  it('requires an active workspace header when updating the settings profile', async () => {
    const response = await request(buildApp())
      .put('/api/settings/profile')
      .set('Authorization', 'Bearer token-1')
      .send({ name: 'Alex' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Active workspace selection is required' });
    expect(workspaceService.resolveAccess).not.toHaveBeenCalled();
    expect(settingsController.updateUserProfile).not.toHaveBeenCalled();
  });

  it('resolves the selected workspace before updating the settings profile', async () => {
    const response = await request(buildApp())
      .put('/api/settings/profile')
      .set('Authorization', 'Bearer token-1')
      .set('X-Ad-Pulse-Workspace-Id', 'workspace-1')
      .send({ name: 'Alex' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, workspaceId: 'workspace-1' });
    expect(workspaceService.resolveAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), 'workspace-1');
    expect(settingsController.updateUserProfile).toHaveBeenCalledTimes(1);
  });
});
