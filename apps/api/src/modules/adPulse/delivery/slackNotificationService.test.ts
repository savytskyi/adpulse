jest.mock('axios', () => ({
  __esModule: true,
  default: { post: jest.fn() },
}));

jest.mock('../../../lib/database', () => ({
  notificationChannel: { findUnique: jest.fn() },
  workspace: { findFirst: jest.fn() },
}));

jest.mock('../../../lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import axios from 'axios';
import prisma from '../../../lib/database';
import { SlackNotificationService } from './slackNotificationService';

const mockedAxios = axios as any;
const mockedPrisma = prisma as any;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('SlackNotificationService', () => {
  const originalAdPulseSlackBotToken = process.env.AD_PULSE_SLACK_BOT_TOKEN;
  const originalSlackBotToken = process.env.SLACK_BOT_TOKEN;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.AD_PULSE_SLACK_BOT_TOKEN;
    delete process.env.SLACK_BOT_TOKEN;
    mockedPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user-1' });
  });

  afterAll(() => {
    if (originalAdPulseSlackBotToken === undefined) {
      delete process.env.AD_PULSE_SLACK_BOT_TOKEN;
    } else {
      process.env.AD_PULSE_SLACK_BOT_TOKEN = originalAdPulseSlackBotToken;
    }

    if (originalSlackBotToken === undefined) {
      delete process.env.SLACK_BOT_TOKEN;
    } else {
      process.env.SLACK_BOT_TOKEN = originalSlackBotToken;
    }
  });

  it('does not send when Slack is not connected and enabled', async () => {
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({
      address: 'C123',
      status: 'CONNECTED',
      isEnabled: false,
    });

    await expect(new SlackNotificationService().sendMessage(scope, 'Alert')).resolves.toEqual({ delivered: false });

    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('sends via Slack webhook addresses', async () => {
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({
      address: 'https://hooks.slack.com/services/T000/B000/XXX',
      status: 'CONNECTED',
      isEnabled: true,
    });
    mockedAxios.post.mockResolvedValue({ data: {} });

    await expect(new SlackNotificationService().sendMessage(scope, 'Alert')).resolves.toEqual({ delivered: true });

    expect(mockedAxios.post).toHaveBeenCalledWith('https://hooks.slack.com/services/T000/B000/XXX', { text: 'Alert' }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('sends via Slack bot token when the stored address is a channel id', async () => {
    process.env.AD_PULSE_SLACK_BOT_TOKEN = 'xoxb-token';
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({
      address: 'C123',
      status: 'CONNECTED',
      isEnabled: true,
    });
    mockedAxios.post.mockResolvedValue({ data: { ok: true } });

    await expect(new SlackNotificationService().sendMessage(scope, 'Alert')).resolves.toEqual({ delivered: true });

    expect(mockedAxios.post).toHaveBeenCalledWith('https://slack.com/api/chat.postMessage', {
      channel: 'C123',
      text: 'Alert',
      unfurl_links: false,
    }, expect.objectContaining({
      headers: { Authorization: 'Bearer xoxb-token' },
    }));
  });
});
