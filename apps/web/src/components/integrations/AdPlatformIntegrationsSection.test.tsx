import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { IntegrationItem } from '../../lib/types';
import { AdPlatformIntegrationsSection } from './AdPlatformIntegrationsSection';

type AdPlatformIntegrationsSectionProps = Parameters<typeof AdPlatformIntegrationsSection>[0];

function createIntegration(overrides: Partial<IntegrationItem> = {}): IntegrationItem {
  const accounts = overrides.accounts ?? [];

  return {
    platform: 'google',
    status: 'DISCONNECTED',
    accountCount: accounts.length,
    selectedAccountIds: [],
    accounts,
    ...overrides,
  };
}

function renderAdPlatforms(overrides: Partial<AdPlatformIntegrationsSectionProps> = {}) {
  const props: AdPlatformIntegrationsSectionProps = {
    activePlatformSync: null,
    integrations: [],
    onConnect: vi.fn(),
    onDisconnectRequest: vi.fn(),
    onSelect: vi.fn(),
    onSync: vi.fn(),
    showIntegrationSkeletons: false,
    ...overrides,
  };

  render(<AdPlatformIntegrationsSection {...props} />);

  return props;
}

function getCardArticle(name: string) {
  const article = screen.getByRole('heading', { name }).closest('article');

  if (!article) {
    throw new Error(`Expected ${name} integration card to be rendered`);
  }

  return article as HTMLElement;
}

describe('AdPlatformIntegrationsSection', () => {
  it('routes connected ad-account refresh, disconnect, and selection changes', async () => {
    const user = userEvent.setup();
    const onDisconnectRequest = vi.fn();
    const onSelect = vi.fn();
    const onSync = vi.fn();

    renderAdPlatforms({
      integrations: [
        createIntegration({
          status: 'CONNECTED',
          accountCount: 2,
          selectedAccountIds: ['account-selected'],
          accounts: [
            {
              id: 'account-unselected',
              name: 'Alpha Prospecting',
              externalAccountId: 'external-1',
              isSelected: false,
              currency: 'USD',
              timezone: 'UTC',
            },
            {
              id: 'account-selected',
              name: 'Selected Growth',
              externalAccountId: 'external-2',
              isSelected: true,
              currency: 'USD',
              timezone: 'UTC',
            },
          ],
        }),
      ],
      onDisconnectRequest,
      onSelect,
      onSync,
    });

    await user.click(screen.getByRole('button', { name: 'Expand Ad platforms' }));
    const googleCard = getCardArticle('Google');
    expect(within(googleCard).getByText('2 ad accounts available to review.')).toBeInTheDocument();

    await user.click(within(googleCard).getByRole('button', { name: 'Expand Google' }));

    await user.click(within(googleCard).getByRole('button', { name: 'Refresh accounts' }));
    await user.click(within(googleCard).getByRole('button', { name: 'Disconnect' }));

    expect(onSync).toHaveBeenCalledWith('google');
    expect(onDisconnectRequest).toHaveBeenCalledWith('google');

    const rows = within(googleCard).getAllByRole('row');
    expect(rows[0]).toHaveTextContent('Selected Growth');
    expect(rows[1]).toHaveTextContent('Alpha Prospecting');

    await user.click(rows[1]);

    expect(onSelect).toHaveBeenCalledWith('google', ['account-selected', 'account-unselected']);
  });

  it('shows verified ad history and a day that needs a retry', async () => {
    const user = userEvent.setup();
    renderAdPlatforms({
      integrations: [createIntegration({
        status: 'CONNECTED',
        selectedAccountIds: ['account-1'],
        accounts: [{
          id: 'account-1',
          name: 'Growth',
          externalAccountId: 'external-1',
          isSelected: true,
          currency: 'USD',
          timezone: 'UTC',
          historyCoverage: {
            verifiedFrom: '2026-01-01',
            verifiedThrough: '2026-01-08',
            firstIncompleteDay: { date: '2026-01-09', campaign: 'COMPLETE', performance: 'EMPTY', conversion: 'FAILED' },
          },
        }],
      })],
    });

    await user.click(screen.getByRole('button', { name: 'Expand Ad platforms' }));
    await user.click(within(getCardArticle('Google')).getByRole('button', { name: 'Expand Google' }));
    expect(screen.getByText('Ad history verified through 2026-01-08.')).toBeInTheDocument();
    expect(screen.getByText('Ad history needs a retry for 2026-01-09.')).toBeInTheDocument();
  });

  it('keeps reconnect-required integrations actionable while explaining missing accounts', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn();

    renderAdPlatforms({
      integrations: [
        createIntegration({
          platform: 'meta',
          status: 'RECONNECT_REQUIRED',
          accountCount: 0,
          selectedAccountIds: [],
          accounts: [],
        }),
      ],
      onConnect,
    });

    await user.click(screen.getByRole('button', { name: 'Expand Ad platforms' }));
    const metaCard = getCardArticle('Meta');
    expect(within(metaCard).getByText('Reconnect Meta to restore account access.')).toBeInTheDocument();

    await user.click(within(metaCard).getByRole('button', { name: 'Expand Meta' }));

    expect(within(metaCard).getByText('Reconnect this provider to restore access to its ad accounts.')).toBeInTheDocument();
    await user.click(within(metaCard).getByRole('button', { name: 'Reconnect Meta' }));

    expect(onConnect).toHaveBeenCalledWith('meta');
  });

  it('disables platform controls and hides stale account rows during an active account sync', async () => {
    const user = userEvent.setup();
    const onDisconnectRequest = vi.fn();
    const onSelect = vi.fn();
    const onSync = vi.fn();

    renderAdPlatforms({
      activePlatformSync: { platform: 'tiktok', message: 'Refreshing TikTok accounts...' },
      integrations: [
        createIntegration({
          platform: 'tiktok',
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: ['account-1'],
          accounts: [
            {
              id: 'account-1',
              name: 'TikTok Growth',
              externalAccountId: 'tt-1',
              isSelected: true,
              currency: 'USD',
              timezone: 'UTC',
            },
          ],
        }),
      ],
      onDisconnectRequest,
      onSelect,
      onSync,
    });

    await user.click(screen.getByRole('button', { name: 'Expand Ad platforms' }));
    const tiktokCard = getCardArticle('TikTok');
    await user.click(within(tiktokCard).getByRole('button', { name: 'Expand TikTok' }));

    expect(within(tiktokCard).getByRole('button', { name: 'Refresh accounts' })).toBeDisabled();
    expect(within(tiktokCard).getByRole('button', { name: 'Disconnect' })).toBeDisabled();
    expect(within(tiktokCard).queryByText('TikTok Growth')).not.toBeInTheDocument();

    await user.click(within(tiktokCard).getByRole('button', { name: 'Refresh accounts' }));
    await user.click(within(tiktokCard).getByRole('button', { name: 'Disconnect' }));

    expect(onSync).not.toHaveBeenCalled();
    expect(onDisconnectRequest).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows a per-account saving spinner for pending selection changes', async () => {
    const user = userEvent.setup();

    renderAdPlatforms({
      integrations: [
        createIntegration({
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: ['account-1'],
          accounts: [
            {
              id: 'account-1',
              name: 'Pending Growth',
              externalAccountId: 'external-1',
              isSelected: true,
              currency: 'USD',
              timezone: 'UTC',
            },
          ],
        }),
      ],
      pendingSelectionIdsByPlatform: { google: ['account-1'] },
    });

    await user.click(screen.getByRole('button', { name: 'Expand Ad platforms' }));
    const googleCard = getCardArticle('Google');
    await user.click(within(googleCard).getByRole('button', { name: 'Expand Google' }));

    const row = within(googleCard).getByText('Pending Growth').closest('tr');
    expect(row).toHaveAttribute('aria-busy', 'true');
    expect(within(googleCard).getByRole('status', { name: 'Saving Pending Growth selection' })).toBeInTheDocument();
  });

  it('keeps guest read-only ad platform controls disabled', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn();
    const onDisconnectRequest = vi.fn();
    const onSelect = vi.fn();
    const onSync = vi.fn();

    renderAdPlatforms({
      integrations: [
        createIntegration({
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: [],
          accounts: [
            {
              id: 'account-1',
              name: 'Read Only Account',
              externalAccountId: 'external-1',
              isSelected: false,
              currency: 'USD',
              timezone: 'UTC',
            },
          ],
        }),
      ],
      onConnect,
      onDisconnectRequest,
      onSelect,
      onSync,
      readOnly: true,
      readOnlyMessage: 'Only the workspace owner can change integrations.',
    });

    await user.click(screen.getByRole('button', { name: 'Expand Ad platforms' }));
    const googleCard = getCardArticle('Google');
    await user.click(within(googleCard).getByRole('button', { name: 'Expand Google' }));

    expect(within(googleCard).getByRole('button', { name: 'Refresh accounts' })).toBeDisabled();
    expect(within(googleCard).getByRole('button', { name: 'Disconnect' })).toBeDisabled();
    expect(within(googleCard).getByRole('checkbox')).toBeDisabled();

    await user.click(within(googleCard).getByText('Read Only Account'));

    expect(onConnect).not.toHaveBeenCalled();
    expect(onDisconnectRequest).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSync).not.toHaveBeenCalled();
  });
});
