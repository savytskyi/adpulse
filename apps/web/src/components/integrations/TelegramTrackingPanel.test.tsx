import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelegramTrackedLink, TelegramTrackingSettings } from '../../lib/types';
import { TelegramTrackingPanel } from './TelegramTrackingPanel';

const settings: TelegramTrackingSettings = {
  provider: 'telegram',
  customerBotUsername: 'workspace_growth_bot',
  customerBotForwardingStatus: 'configured',
  customerBotConfiguredAt: '2026-04-12T08:00:00.000Z',
  customerBotForwardingUrl: 'https://api.example.com/api/integrations/telegram/customer-bot/webhook/workspace-key',
  customerBotForwardingSecret: 'secret-123',
  channelTrackerBotUsername: 'adpulse_tracker_bot',
  channels: [
    {
      id: 'channel-1',
      telegramChatId: '-1001',
      telegramChatUsername: 'growthdaily',
      telegramChatTitle: 'Growth Channel',
      chatType: 'channel',
      isActive: true,
      connectionMethod: 'username',
      createdAt: '2026-04-12T08:00:00.000Z',
      updatedAt: '2026-04-12T08:00:00.000Z',
    },
    {
      id: 'bot-1',
      telegramChatId: '999',
      telegramChatUsername: 'workspace_growth_bot',
      telegramChatTitle: '@workspace_growth_bot',
      chatType: 'bot',
      isActive: true,
      connectionMethod: 'bot_start',
      createdAt: '2026-04-12T08:00:00.000Z',
      updatedAt: '2026-04-12T08:00:00.000Z',
    },
  ],
};

const existingLink: TelegramTrackedLink = {
  id: 'link-1',
  telegramChatConnectionId: 'channel-1',
  telegramChatId: '-1001',
  telegramChatTitle: 'Growth Channel',
  telegramChatUsername: 'growthdaily',
  chatType: 'channel',
  inviteLinkUrl: null,
  redirectUrl: 'https://go.example.com/r/tg/link-1',
  source: 'instagram',
  medium: 'social',
  campaign: 'spring-launch',
  content: 'story',
  term: null,
  adPlatform: 'meta',
  adAccountId: 'acct-1',
  campaignId: 'campaign-1',
  adSetId: null,
  adId: null,
  destinationType: 'external',
  destinationUrl: 'https://example.com/old',
  isActive: true,
  createdAt: '2026-04-12T08:00:00.000Z',
  updatedAt: '2026-04-12T08:00:00.000Z',
};

function renderPanel(overrides: Partial<Parameters<typeof TelegramTrackingPanel>[0]> = {}) {
  const props = {
    links: [],
    onConnectChannel: vi.fn().mockResolvedValue(undefined),
    onCreateLink: vi.fn().mockResolvedValue(undefined),
    onUpdateSettings: vi.fn().mockResolvedValue(undefined),
    onUpdateLink: vi.fn().mockResolvedValue(undefined),
    settings,
    ...overrides,
  };

  render(<TelegramTrackingPanel {...props} />);

  return props;
}

async function expandPanel(user: ReturnType<typeof userEvent.setup>, title: string) {
  const button = screen.getByRole('button', { name: `Expand ${title}` });
  await user.click(button);
}

describe('TelegramTrackingPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('trims customer bot forwarding settings and keeps webhook credentials visible for setup', async () => {
    const user = userEvent.setup();
    const { onUpdateSettings } = renderPanel();

    await expandPanel(user, 'Telegram channel and bot tracking');
    await expandPanel(user, 'Existing Customer Bot Tracking');

    expect(screen.getByText('https://api.example.com/api/integrations/telegram/customer-bot/webhook/workspace-key')).toBeInTheDocument();
    expect(screen.getByText('secret-123')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Customer bot username'));
    await user.type(screen.getByLabelText('Customer bot username'), '  @new_growth_bot  ');
    await user.click(screen.getByRole('button', { name: 'Save forwarding setup' }));

    expect(onUpdateSettings).toHaveBeenCalledWith({ botUsername: '@new_growth_bot' });
  });

  it('creates channel tracked links with attribution fields and no external redirect URL', async () => {
    const user = userEvent.setup();
    const { onCreateLink } = renderPanel();

    await expandPanel(user, 'Telegram channel and bot tracking');
    await expandPanel(user, 'Tracked Telegram links');
    await user.click(screen.getByRole('button', { name: 'Create tracked link' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Destination type')).toHaveValue('channel');
    expect(within(dialog).getByLabelText('Destination')).toHaveValue('channel-1');

    await user.type(within(dialog).getByLabelText('Source'), 'instagram');
    await user.type(within(dialog).getByLabelText('Medium'), 'paid-social');
    await user.type(within(dialog).getByLabelText('Campaign'), 'spring-launch');
    await user.type(within(dialog).getByLabelText('Content'), 'story-cta');
    await user.type(within(dialog).getByLabelText('Term'), 'telegram growth');
    await user.type(within(dialog).getByLabelText('Ad platform'), 'meta');
    await user.type(within(dialog).getByLabelText('Ad account ID'), 'acct-1');
    await user.type(within(dialog).getByLabelText('Campaign ID'), 'campaign-1');
    await user.type(within(dialog).getByLabelText('Ad set ID'), 'adset-1');
    await user.type(within(dialog).getByLabelText('Ad ID'), 'ad-1');
    await user.click(within(dialog).getByRole('button', { name: 'Create link' }));

    await waitFor(() => expect(onCreateLink).toHaveBeenCalledWith({
      telegramChatConnectionId: 'channel-1',
      destinationType: 'channel',
      destinationUrl: null,
      source: 'instagram',
      medium: 'paid-social',
      campaign: 'spring-launch',
      content: 'story-cta',
      term: 'telegram growth',
      adPlatform: 'meta',
      adAccountId: 'acct-1',
      campaignId: 'campaign-1',
      adSetId: 'adset-1',
      adId: 'ad-1',
    }));
  });

  it('edits mutable tracked-link fields without allowing the destination identity to change', async () => {
    const user = userEvent.setup();
    const { onUpdateLink } = renderPanel({ links: [existingLink] });

    await expandPanel(user, 'Telegram channel and bot tracking');
    await expandPanel(user, 'Tracked Telegram links');
    await user.click(screen.getByRole('button', { name: 'Edit' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Destination type')).toBeDisabled();
    expect(within(dialog).getByLabelText('Destination')).toBeDisabled();

    await user.clear(within(dialog).getByLabelText('External destination URL'));
    await user.type(within(dialog).getByLabelText('External destination URL'), 'https://example.com/new');
    await user.clear(within(dialog).getByLabelText('Campaign'));
    await user.type(within(dialog).getByLabelText('Campaign'), 'retargeting');
    await user.click(within(dialog).getByLabelText('Keep this tracked link active'));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(onUpdateLink).toHaveBeenCalledWith('link-1', expect.objectContaining({
      destinationUrl: 'https://example.com/new',
      campaign: 'retargeting',
      source: 'instagram',
      medium: 'social',
      adPlatform: 'meta',
      adAccountId: 'acct-1',
      campaignId: 'campaign-1',
      isActive: false,
    })));
  });
});
