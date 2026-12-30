import express from 'express';
import request from 'supertest';
import { errorHandler } from '../../../middleware/errorHandler';

const handleWebhookMock = jest.fn();
const sendTelegramOnDemandReportMock = jest.fn();

jest.mock('../../../middleware/auth', () => ({
  authenticate: jest.fn((req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', isStaff: false };
    next();
  }),
  requireStaffAccess: jest.fn((_req: any, _res: any, next: any) => next()),
}));

jest.mock('../../../middleware/validation', () => ({
  validate: jest.fn(() => (_req: any, _res: any, next: any) => next()),
  adPulseSchemas: {
    startIntegration: {},
    completeIntegration: {},
    selectAccounts: {},
    updateTelegram: {},
    updateReportConfig: {},
    generateReport: {},
    createChangeMarker: {},
    updateChangeMarker: {},
  },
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
  ReportingService: jest.fn().mockImplementation(() => ({
    sendTelegramOnDemandReport: sendTelegramOnDemandReportMock,
  })),
}));

jest.mock('../../../modules/adPulse/delivery/telegramService', () => ({
  TelegramService: jest.fn().mockImplementation(() => ({
    handleWebhook: handleWebhookMock,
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

jest.mock('../../../modules/adPulse/scheduling/schedulerService', () => ({
  adPulseSchedulerService: { runForUser: jest.fn() },
}));

import adPulseRoutes from '../../../modules/adPulse/routes';
import { TELEGRAM_WEBHOOK_SECRET_HEADER } from '../../../modules/adPulse/telegram/telegramWebhookAuth';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/ad-pulse', adPulseRoutes);
  app.use(errorHandler);
  return app;
}

describe('POST /api/ad-pulse/telegram/webhook', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalWebhookSecret = process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN;
  const originalAllowUnauthenticated = process.env.AD_PULSE_TELEGRAM_ALLOW_UNAUTHENTICATED_WEBHOOKS;

  beforeEach(() => {
    jest.clearAllMocks();
    handleWebhookMock.mockResolvedValue({ handled: true });
    delete process.env.AD_PULSE_TELEGRAM_ALLOW_UNAUTHENTICATED_WEBHOOKS;
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;

    if (originalWebhookSecret === undefined) {
      delete process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN;
    } else {
      process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN = originalWebhookSecret;
    }

    if (originalAllowUnauthenticated === undefined) {
      delete process.env.AD_PULSE_TELEGRAM_ALLOW_UNAUTHENTICATED_WEBHOOKS;
    } else {
      process.env.AD_PULSE_TELEGRAM_ALLOW_UNAUTHENTICATED_WEBHOOKS = originalAllowUnauthenticated;
    }
  });

  it('accepts webhook calls with a matching Telegram secret header', async () => {
    process.env.NODE_ENV = 'test';
    process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN = 'secret-token';
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/telegram/webhook')
      .set(TELEGRAM_WEBHOOK_SECRET_HEADER, 'secret-token')
      .send({ message: { text: '/start token-123', chat: { id: 999 } } });

    expect(response.status).toBe(200);
    expect(handleWebhookMock).toHaveBeenCalledWith(
      { message: { text: '/start token-123', chat: { id: 999 } } },
      expect.objectContaining({ onManualReportRequest: expect.any(Function) }),
    );
  });

  it('rejects webhook calls when the configured Telegram secret header is missing', async () => {
    process.env.NODE_ENV = 'test';
    process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN = 'secret-token';
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/telegram/webhook')
      .send({ message: { text: '/start token-123', chat: { id: 999 } } });

    expect(response.status).toBe(403);
    expect(response.body).toEqual(expect.objectContaining({ error: 'Invalid Telegram webhook secret' }));
    expect(handleWebhookMock).not.toHaveBeenCalled();
  });

  it('rejects webhook calls in production when no Telegram secret is configured', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN;
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/telegram/webhook')
      .send({ message: { text: '/start token-123', chat: { id: 999 } } });

    expect(response.status).toBe(403);
    expect(response.body).toEqual(expect.objectContaining({ error: 'Telegram webhook secret is not configured' }));
    expect(handleWebhookMock).not.toHaveBeenCalled();
  });

  it('rejects webhook calls outside production when no Telegram secret is configured by default', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN;
    delete process.env.AD_PULSE_TELEGRAM_ALLOW_UNAUTHENTICATED_WEBHOOKS;
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/telegram/webhook')
      .send({ message: { text: '/start token-123', chat: { id: 999 } } });

    expect(response.status).toBe(403);
    expect(response.body).toEqual(expect.objectContaining({ error: 'Telegram webhook secret is not configured' }));
    expect(handleWebhookMock).not.toHaveBeenCalled();
  });

  it('allows explicit unauthenticated local webhook mode outside production', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN;
    process.env.AD_PULSE_TELEGRAM_ALLOW_UNAUTHENTICATED_WEBHOOKS = 'true';
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/telegram/webhook')
      .send({ message: { text: '/start token-123', chat: { id: 999 } } });

    expect(response.status).toBe(200);
    expect(handleWebhookMock).toHaveBeenCalled();
  });
});
