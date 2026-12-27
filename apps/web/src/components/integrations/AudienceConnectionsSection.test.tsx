import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AudienceConnectionStatus, AudienceSourceItem } from '../../lib/types';
import { AudienceConnectionsSection } from './AudienceConnectionsSection';

type AudienceConnectionsSectionProps = Parameters<typeof AudienceConnectionsSection>[0];

function createStatus(overrides: Partial<AudienceConnectionStatus> = {}): AudienceConnectionStatus {
  return {
    provider: 'instagram',
    label: 'Instagram',
    status: 'DISCONNECTED',
    isConfigured: true,
    availableCount: 0,
    selectedCount: 0,
    lastSyncedAt: null,
    ...overrides,
  };
}

function createSource(overrides: Partial<AudienceSourceItem> = {}): AudienceSourceItem {
  return {
    id: 'source-1',
    provider: 'slack',
    providerLabel: 'Slack',
    sourceId: 'external-source-1',
    sourceName: '#growth',
    isSelected: false,
    status: 'CONNECTED',
    lastSyncedAt: null,
    metadata: null,
    ...overrides,
  };
}

function renderAudienceConnections(overrides: Partial<AudienceConnectionsSectionProps> = {}) {
  const props: AudienceConnectionsSectionProps = {
    activePlatformSync: null,
    audienceOverviewError: null,
    facebookPageSources: [],
    facebookPagesStatus: createStatus({ provider: 'facebook_page', label: 'Facebook Pages' }),
    discordSources: [],
    discordStatus: createStatus({ provider: 'discord', label: 'Discord' }),
    instagramAccountSources: [],
    instagramAccountsStatus: createStatus({ provider: 'instagram', label: 'Instagram' }),
    isDiscordSyncing: false,
    isFacebookPagesSyncing: false,
    isInstagramSyncing: false,
    isSlackSyncing: false,
    isYouTubeSyncing: false,
    onConnect: vi.fn(),
    onConnectOrganic: vi.fn(),
    onCreateDiscordTrackedLink: vi.fn().mockResolvedValue({ redirectUrl: 'https://trk.example/discord' }),
    onCreateSlackTrackedLink: vi.fn().mockResolvedValue({ redirectUrl: 'https://trk.example/slack' }),
    onDisconnectRequest: vi.fn(),
    onDisconnectOrganic: vi.fn(),
    onSelect: vi.fn(),
    onSync: vi.fn(),
    onSyncOrganic: vi.fn(),
    organicSocialOverview: { statuses: [], connections: [] },
    organicSocialOverviewError: null,
    slackSources: [],
    slackStatus: createStatus({ provider: 'slack', label: 'Slack' }),
    youtubeSources: [],
    youtubeStatus: createStatus({ provider: 'youtube', label: 'YouTube' }),
    ...overrides,
  };

  render(<AudienceConnectionsSection {...props} />);

  return props;
}

function getCardSection(name: string) {
  const section = screen.getByRole('heading', { name }).closest('section');

  if (!section) {
    throw new Error(`Expected ${name} card section to be rendered`);
  }

  return section as HTMLElement;
}

describe('AudienceConnectionsSection', () => {
  it('creates a Slack tracked link from a connected channel with trimmed URL and campaign metadata', async () => {
    const user = userEvent.setup();
    const onCreateSlackTrackedLink = vi.fn().mockResolvedValue({ redirectUrl: 'https://trk.example/slack-click' });

    renderAudienceConnections({
      onCreateSlackTrackedLink,
      slackStatus: createStatus({ provider: 'slack', label: 'Slack', status: 'CONNECTED', availableCount: 2 }),
      slackSources: [
        createSource({ id: 'slack-1', sourceName: '#growth', isSelected: true }),
        createSource({ id: 'slack-2', sourceId: 'external-source-2', sourceName: '#launch' }),
      ],
    });

    await user.click(screen.getByRole('button', { name: 'Expand Audience connections' }));
    await user.click(screen.getByRole('button', { name: 'Expand Slack outbound link tracking' }));

    const trackingCard = getCardSection('Slack outbound link tracking');
    const createButton = within(trackingCard).getByRole('button', { name: 'Create tracked link' });
    expect(createButton).toBeDisabled();

    await user.selectOptions(within(trackingCard).getByLabelText('Slack channel source'), 'slack-2');
    await user.type(within(trackingCard).getByLabelText('Destination URL'), '  https://example.com/checkout?plan=pro  ');
    await user.type(within(trackingCard).getByLabelText('Campaign label'), '  launch-offer  ');
    expect(createButton).toBeEnabled();

    await user.click(createButton);

    expect(onCreateSlackTrackedLink).toHaveBeenCalledWith({
      connectionId: 'slack-2',
      destinationUrl: 'https://example.com/checkout?plan=pro',
      campaign: 'launch-offer',
    });
    expect(await within(trackingCard).findByDisplayValue('https://trk.example/slack-click')).toBeInTheDocument();
  });

  it('routes connected Slack sync and disconnect actions to the Slack integration handlers', async () => {
    const user = userEvent.setup();
    const onDisconnectRequest = vi.fn();
    const onSync = vi.fn();

    renderAudienceConnections({
      onDisconnectRequest,
      onSync,
      slackStatus: createStatus({ provider: 'slack', label: 'Slack', status: 'CONNECTED', availableCount: 1, selectedCount: 1 }),
      slackSources: [createSource({ id: 'slack-1', sourceName: '#growth', isSelected: true })],
    });

    await user.click(screen.getByRole('button', { name: 'Expand Audience connections' }));
    await user.click(screen.getByRole('button', { name: 'Expand Slack' }));

    const slackCard = getCardSection('Slack');
    await user.click(within(slackCard).getByRole('button', { name: 'Refresh channels' }));
    await user.click(within(slackCard).getByRole('button', { name: 'Disconnect' }));

    expect(onSync).toHaveBeenCalledWith('slack', 30);
    expect(onDisconnectRequest).toHaveBeenCalledWith('slack');
  });

  it('shows connected YouTube channels directly in the card', async () => {
    const user = userEvent.setup();

    renderAudienceConnections({
      youtubeStatus: createStatus({ provider: 'youtube', label: 'YouTube', status: 'CONNECTED', availableCount: 1, selectedCount: 1 }),
      youtubeSources: [
        createSource({
          id: 'youtube-1',
          provider: 'youtube',
          providerLabel: 'YouTube',
          sourceName: 'Creator Studio',
          isSelected: true,
        }),
      ],
    });

    await user.click(screen.getByRole('button', { name: 'Expand Audience connections' }));
    await user.click(screen.getByRole('button', { name: 'Expand YouTube' }));

    const youtubeCard = getCardSection('YouTube');
    expect(within(youtubeCard).getByRole('table', { name: 'YouTube channels' })).toBeInTheDocument();
    expect(within(youtubeCard).getByText('Creator Studio')).toBeInTheDocument();
    expect(within(youtubeCard).queryByRole('button', { name: 'YouTube channels: All channels' })).not.toBeInTheDocument();
  });

  it('shows a per-source saving spinner for pending table selection changes', async () => {
    const user = userEvent.setup();

    renderAudienceConnections({
      facebookPagesStatus: createStatus({ provider: 'facebook_page', label: 'Facebook Pages', status: 'CONNECTED', availableCount: 1, selectedCount: 1 }),
      facebookPageSources: [
        createSource({
          id: 'page-1',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceName: 'Brand Page',
          isSelected: true,
        }),
      ],
      pendingSelectionIdsByPlatform: { 'facebook-pages': ['page-1'] },
    });

    await user.click(screen.getByRole('button', { name: 'Expand Audience connections' }));
    await user.click(screen.getByRole('button', { name: 'Expand Facebook Pages' }));

    const facebookPagesCard = getCardSection('Facebook Pages');
    const row = within(facebookPagesCard).getByText('Brand Page').closest('tr');
    expect(row).toHaveAttribute('aria-busy', 'true');
    expect(within(facebookPagesCard).getByRole('status', { name: 'Saving Brand Page selection' })).toBeInTheDocument();
  });

  it('shows direct organic social account names with username handles', async () => {
    const user = userEvent.setup();

    renderAudienceConnections({
      organicSocialOverview: {
        statuses: [{
          provider: 'threads',
          label: 'Threads',
          status: 'CONNECTED',
          isConfigured: true,
          connectedAccountCount: 1,
          lastSyncedAt: null,
          requiredScopes: ['threads_basic'],
        }],
        connections: [{
          id: 'threads-1',
          provider: 'threads',
          providerLabel: 'Threads',
          externalAccountId: 'threads-user-1',
          externalAccountName: 'Threads Brand',
          externalAccountUsername: 'threads_brand',
          status: 'CONNECTED',
          lastSyncedAt: null,
          metadata: null,
        }],
      },
    });

    await user.click(screen.getByRole('button', { name: 'Expand Audience connections' }));
    await user.click(screen.getByRole('button', { name: 'Expand Threads' }));

    const threadsCard = getCardSection('Threads');
    expect(within(threadsCard).getByText('Threads Brand')).toBeInTheDocument();
    expect(within(threadsCard).getByText('@threads_brand')).toBeInTheDocument();
  });
});
