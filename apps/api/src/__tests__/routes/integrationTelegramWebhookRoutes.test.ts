import express from 'express';
import request from 'supertest';

const telegramCustomerBotWebhook = jest.fn((req: any, res: any) => res.json({ route: 'customer', key: req.params.workspaceOrBotKey }));
const telegramChannelTrackerWebhook = jest.fn((_req: any, res: any) => res.json({ route: 'channel' }));

jest.mock('../../modules/adPulse/telegram/telegramTrackingController', () => ({
  telegramCustomerBotWebhook,
  telegramChannelTrackerWebhook,
}));

import integrationRoutes from '../../routes/integrations';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/integrations', integrationRoutes);
  return app;
}

describe('integration telegram webhook routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('mounts the dedicated customer bot webhook route', async () => {
    const response = await request(createApp())
      .post('/api/integrations/telegram/customer-bot/webhook/workspace-1')
      .send({ update_id: 1 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ route: 'customer', key: 'workspace-1' });
    expect(telegramCustomerBotWebhook).toHaveBeenCalledTimes(1);
    expect(telegramChannelTrackerWebhook).not.toHaveBeenCalled();
  });

  it('mounts the dedicated channel tracker webhook route', async () => {
    const response = await request(createApp())
      .post('/api/integrations/telegram/channel-tracker/webhook')
      .send({ update_id: 2 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ route: 'channel' });
    expect(telegramChannelTrackerWebhook).toHaveBeenCalledTimes(1);
    expect(telegramCustomerBotWebhook).not.toHaveBeenCalled();
  });
});
