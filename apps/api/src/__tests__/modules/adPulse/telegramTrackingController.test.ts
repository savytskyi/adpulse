const handleCustomerBotWebhook = jest.fn();
const handleChannelTrackerWebhook = jest.fn();
const getSettings = jest.fn();

jest.mock('../../../modules/adPulse/telegram/telegramTrackingService', () => ({
  telegramTrackingService: {
    getSettings,
    handleCustomerBotWebhook,
    handleChannelTrackerWebhook,
  },
}));

jest.mock('../../../modules/adPulse/telegram/telegramWebhookAuth', () => ({
  assertTelegramWebhookAuthorized: jest.fn(),
}));

jest.mock('../../../modules/adPulse/workspace/workspaceScope', () => ({
  getWorkspaceTenantScope: jest.fn((req: any) => ({ userId: req.workspace.ownerUserId, workspaceId: req.workspace.id })),
}));

import {
  getTelegramTrackingSettings,
  telegramChannelTrackerWebhook,
  telegramCustomerBotWebhook,
} from '../../../modules/adPulse/telegram/telegramTrackingController';
import { assertTelegramWebhookAuthorized } from '../../../modules/adPulse/telegram/telegramWebhookAuth';

const mockedAssertTelegramWebhookAuthorized = assertTelegramWebhookAuthorized as jest.Mock;

describe('telegramTrackingController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAssertTelegramWebhookAuthorized.mockImplementation(() => undefined);
    getSettings.mockResolvedValue({ provider: 'telegram', channels: [] });
  });

  it('keeps Telegram settings reads non-mutating for read-only workspaces', async () => {
    const req = {
      user: { id: 'guest-1' },
      workspace: { id: 'workspace-1', ownerUserId: 'owner-1', canWrite: false },
    } as any;
    const res = { json: jest.fn() } as any;

    await getTelegramTrackingSettings(req, res);

    expect(getSettings).toHaveBeenCalledWith({ userId: 'owner-1', workspaceId: 'workspace-1' }, {
    });
    expect(res.json).toHaveBeenCalledWith({ provider: 'telegram', channels: [] });
  });

  it('routes customer bot webhooks to the customer tracking handler', async () => {
    handleCustomerBotWebhook.mockResolvedValue({ handled: true, storedEventCount: 1 });

    const req = {
      params: { workspaceOrBotKey: 'workspace-key' },
      body: { update_id: 1 },
      rawBody: '{"update_id":1}',
      get: jest.fn((name: string) => (name.toLowerCase() === 'x-adpulse-signature' ? 'sig' : undefined)),
    } as any;
    const res = {
      json: jest.fn(),
    } as any;

    await telegramCustomerBotWebhook(req, res);

    expect(handleCustomerBotWebhook).toHaveBeenCalledWith('workspace-key', req);
    expect(handleChannelTrackerWebhook).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ handled: true, storedEventCount: 1 });
  });

  it('routes dedicated channel tracker webhooks to the channel tracking handler', async () => {
    handleChannelTrackerWebhook.mockResolvedValue({ handled: true, storedEventCount: 2 });

    const req = {
      body: { update_id: 2 },
      get: jest.fn(),
      params: {},
    } as any;
    const res = {
      json: jest.fn(),
    } as any;

    await telegramChannelTrackerWebhook(req, res);

    expect(mockedAssertTelegramWebhookAuthorized).toHaveBeenCalledWith(req);
    expect(handleChannelTrackerWebhook).toHaveBeenCalledWith({ update_id: 2 });
    expect(handleCustomerBotWebhook).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ handled: true, storedEventCount: 2 });
  });

  it('does not process channel tracker webhooks when Telegram auth fails', async () => {
    mockedAssertTelegramWebhookAuthorized.mockImplementation(() => {
      throw new Error('Invalid Telegram webhook secret');
    });

    const req = {
      body: { update_id: 2 },
      get: jest.fn(),
      params: {},
    } as any;
    const res = {
      json: jest.fn(),
    } as any;

    await expect(telegramChannelTrackerWebhook(req, res)).rejects.toThrow('Invalid Telegram webhook secret');
    expect(handleChannelTrackerWebhook).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });
});
