import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as webExtensionModule from '../webExtension';
import { WorkspaceFeatureAccess } from '../context/WorkspaceFeatureAccess';
import { IntegrationsPage } from './IntegrationsPage';
import { readIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import type { IntegrationItem } from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock, trackEventMock, workspaceContextMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getIntegrations: vi.fn(),
    getAudienceConnectionsOverview: vi.fn(),
    getAttributionConnectionsOverview: vi.fn(),
    getMessagingIntegrationsOverview: vi.fn(),
    getOrganicSocialConnections: vi.fn(),
    startOrganicSocialConnection: vi.fn(),
    syncOrganicSocialConnection: vi.fn(),
    disconnectOrganicSocialConnection: vi.fn(),
    startMetaMessagingConnection: vi.fn(),
    completeMetaMessagingConnection: vi.fn(),
    listMetaMessagingAccounts: vi.fn(),
    selectMetaMessagingAccounts: vi.fn(),
    startWhatsAppMessagingConnection: vi.fn(),
    completeWhatsAppMessagingConnection: vi.fn(),
    listWhatsAppMessagingAccounts: vi.fn(),
    selectWhatsAppMessagingAccounts: vi.fn(),
    connectMetaMessaging: vi.fn(),
    connectWhatsAppMessaging: vi.fn(),
    disconnectMessagingProvider: vi.fn(),
    getPaymentConnectionsOverview: vi.fn(),
    startInstagramConnection: vi.fn(),
    completeInstagramConnection: vi.fn(),
    selectInstagramSources: vi.fn(),
    syncInstagram: vi.fn(),
    disconnectInstagram: vi.fn(),
    startFacebookPagesConnection: vi.fn(),
    completeFacebookPagesConnection: vi.fn(),
    selectFacebookPages: vi.fn(),
    syncFacebookPages: vi.fn(),
    disconnectFacebookPages: vi.fn(),
    startSlackConnection: vi.fn(),
    completeSlackConnection: vi.fn(),
    selectSlackChannels: vi.fn(),
    syncSlack: vi.fn(),
    disconnectSlack: vi.fn(),
    createSlackTrackedLink: vi.fn(),
    startDiscordConnection: vi.fn(),
    completeDiscordConnection: vi.fn(),
    selectDiscordServers: vi.fn(),
    syncDiscord: vi.fn(),
    disconnectDiscord: vi.fn(),
    createDiscordTrackedLink: vi.fn(),
    startYouTubeConnection: vi.fn(),
    completeYouTubeConnection: vi.fn(),
    selectYouTubeChannels: vi.fn(),
    syncYouTube: vi.fn(),
    disconnectYouTube: vi.fn(),
    completeIntegration: vi.fn(),
    startIntegration: vi.fn(),
    disconnectIntegration: vi.fn(),
    selectIntegrationAccounts: vi.fn(),
    syncIntegrationAccounts: vi.fn(),
    connectStripePayments: vi.fn(),
    connectAppleIapPayments: vi.fn(),
    connectGooglePlayPayments: vi.fn(),
    connectWayForPayPayments: vi.fn(),
    connectPaddlePayments: vi.fn(),
    startShopifyPayments: vi.fn(),
    completeShopifyPayments: vi.fn(),
    connectAttributionProvider: vi.fn(),
    syncStripePayments: vi.fn(),
    syncWayForPayPayments: vi.fn(),
    syncPaddlePayments: vi.fn(),
    syncShopifyPayments: vi.fn(),
    syncAttributionProvider: vi.fn(),
    disconnectStripePayments: vi.fn(),
    disconnectAppleIapPayments: vi.fn(),
    disconnectGooglePlayPayments: vi.fn(),
    disconnectWayForPayPayments: vi.fn(),
    disconnectPaddlePayments: vi.fn(),
    disconnectShopifyPayments: vi.fn(),
    disconnectAttributionProvider: vi.fn(),
    connectTelegram: vi.fn(),
    getTelegramTrackingSettings: vi.fn(),
    getTelegramCustomerBotSenderSettings: vi.fn(),
    updateTelegramTrackingSettings: vi.fn(),
    updateTelegramCustomerBotSenderSettings: vi.fn(),
    getTelegramTrackedLinks: vi.fn(),
    connectTelegramChannel: vi.fn(),
    createTelegramTrackedLink: vi.fn(),
    updateTelegramTrackedLink: vi.fn(),
    testTelegramCustomerBotSender: vi.fn(),
    disconnectTelegramCustomerBotSender: vi.fn(),
    testTelegram: vi.fn(),
    updateTelegram: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
  trackEventMock: vi.fn(),
  workspaceContextMock: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ token: 'token-1' }),
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspace: () => workspaceContextMock(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  trackEvent: trackEventMock,
  captureFrontendException: captureFrontendExceptionMock,
}));

async function expandPanel(user: ReturnType<typeof userEvent.setup>, title: string) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const expandedToggle = screen.queryByRole('button', { name: `Collapse ${title}` });

    if (expandedToggle) {
      return expandedToggle;
    }

    const collapsedToggle = await screen.findByRole('button', { name: `Expand ${title}` });
    await user.click(collapsedToggle);
    const nextExpandedToggle = await screen.findByRole('button', { name: `Collapse ${title}` }, { timeout: 250 }).catch(() => null);

    if (nextExpandedToggle) {
      return nextExpandedToggle;
    }
  }

  return screen.findByRole('button', { name: `Collapse ${title}` });
}

describe('IntegrationsPage', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.pushState({}, '', '/');
    workspaceContextMock.mockReturnValue({
      selectedWorkspace: {
        id: 'workspace-owner',
        name: 'Owner Workspace',
        ownerUserId: 'user-1',
        role: 'OWNER',
        canWrite: true,
      },
    });
    adPulseApiMock.getIntegrations.mockResolvedValue([
      {
        platform: 'meta',
        status: 'CONNECTED',
        accountCount: 1,
        selectedAccountIds: [],
        accounts: [
          {
            id: 'account-1',
            name: 'North America',
            externalAccountId: 'external-1',
            isSelected: false,
            currency: 'USD',
            timezone: 'UTC',
          },
        ],
      },
      { platform: 'google', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'linkedin', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'reddit', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValue({
      statuses: [
        {
          provider: 'facebook_page',
          label: 'Facebook Pages',
          status: 'CONNECTED',
          isConfigured: true,
          availableCount: 1,
          selectedCount: 1,
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
        },
        {
          provider: 'instagram',
          label: 'Instagram',
          status: 'CONNECTED',
          isConfigured: true,
          availableCount: 1,
          selectedCount: 1,
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
        },
      ],
      sources: [
        {
          id: 'page-1',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'fb-1',
          sourceName: 'Brand Page',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          metadata: null,
        },
        {
          id: 'ig-account-1',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@adpulse',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          metadata: null,
        },
      ],
    });
    adPulseApiMock.getAttributionConnectionsOverview.mockResolvedValue({
      statuses: [
        {
          provider: 'appsflyer',
          label: 'AppsFlyer',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appCount: 0,
          selectedAppCount: 0,
          webhookUrl: null,
        },
      ],
      apps: [],
    });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValue({
      statuses: [
        {
          provider: 'stripe',
          label: 'Stripe',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
        },
        {
          provider: 'apple_iap',
          label: 'Apple App Store',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Bundle ID',
          environment: null,
          webhookUrl: null,
          supportsSync: false,
        },
        {
          provider: 'google_play',
          label: 'Google Play',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Package name',
          environment: null,
          webhookUrl: null,
          supportsSync: false,
        },
        {
          provider: 'wayforpay',
          label: 'WayForPay',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Merchant account',
          supportsSync: true,
        },
        {
          provider: 'shopify',
          label: 'Shopify',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Store domain',
          webhookUrl: null,
          supportsSync: true,
        },
        {
          provider: 'paddle',
          label: 'Paddle',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Environment',
          environment: null,
          webhookUrl: null,
          supportsSync: true,
        },
      ],
    });
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValue({ statuses: [], connections: [] });
    adPulseApiMock.startOrganicSocialConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://x.com/oauth', state: 'state-x' });
    adPulseApiMock.syncOrganicSocialConnection.mockResolvedValue({ provider: 'x', dateFrom: '2026-04-01', dateTo: '2026-04-30', syncedAccountCount: 1, syncedDays: 1, failedAccountCount: 0 });
    adPulseApiMock.disconnectOrganicSocialConnection.mockResolvedValue({ statuses: [], connections: [] });
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValue({
      providers: [
        {
          provider: 'telegram_messaging',
          label: 'Telegram Messaging',
          status: 'DISCONNECTED',
          permissionStatus: 'Needs customer bot forwarding setup',
          tracks: 'Private customer bot starts and first inbound/outbound messages. Channel joins stay in audience tracking.',
          lastEventReceivedAt: null,
          setupPath: '/app/integrations',
          isActionable: true,
        },
      ],
    });
    adPulseApiMock.listMetaMessagingAccounts.mockImplementation(async (_token: string, provider: string) => ({
      provider,
      isConfigured: true,
      authStatus: 'DISCONNECTED',
      accounts: [],
      selectedAccountIds: [],
    }));
    adPulseApiMock.startMetaMessagingConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://facebook.com/meta-messaging-oauth', state: 'instagram_messaging:state-meta' });
    adPulseApiMock.completeMetaMessagingConnection.mockResolvedValue({
      provider: 'instagram_messaging',
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: [],
    });
    adPulseApiMock.selectMetaMessagingAccounts.mockImplementation(async (_token: string, provider: string, accountIds: string[]) => ({
      provider,
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: accountIds,
    }));
    adPulseApiMock.listWhatsAppMessagingAccounts.mockResolvedValue({
      isConfigured: true,
      authStatus: 'DISCONNECTED',
      accounts: [],
      selectedAccountIds: [],
    });
    adPulseApiMock.startWhatsAppMessagingConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://facebook.com/whatsapp-oauth', state: 'whatsapp_messaging:state-wa' });
    adPulseApiMock.completeWhatsAppMessagingConnection.mockResolvedValue({
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: [],
    });
    adPulseApiMock.selectWhatsAppMessagingAccounts.mockImplementation(async (_token: string, accountIds: string[]) => ({
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: accountIds,
    }));
    adPulseApiMock.disconnectMessagingProvider.mockResolvedValue({ providers: [] });
    adPulseApiMock.startInstagramConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://instagram.com/oauth', state: 'state-ig' });
    adPulseApiMock.completeInstagramConnection.mockResolvedValue({
      status: 'CONNECTED',
      instagramAccountId: 'ig-1',
      username: 'adpulse',
      tokenExpiresAt: '2026-05-01T00:00:00.000Z',
      reconnectRequiredAt: null,
      lastSyncedAt: '2026-04-12T08:00:00.000Z',
      isConfigured: true,
    });
    adPulseApiMock.selectInstagramSources.mockResolvedValue(undefined);
    adPulseApiMock.syncInstagram.mockResolvedValue(undefined);
    adPulseApiMock.disconnectInstagram.mockResolvedValue(undefined);
    adPulseApiMock.startFacebookPagesConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://facebook.com/oauth', state: 'state-fb' });
    adPulseApiMock.completeFacebookPagesConnection.mockResolvedValue(undefined);
    adPulseApiMock.selectFacebookPages.mockResolvedValue(undefined);
    adPulseApiMock.syncFacebookPages.mockResolvedValue(undefined);
    adPulseApiMock.disconnectFacebookPages.mockResolvedValue(undefined);
    adPulseApiMock.startSlackConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://slack.com/oauth', state: 'state-slack' });
    adPulseApiMock.completeSlackConnection.mockResolvedValue(undefined);
    adPulseApiMock.selectSlackChannels.mockResolvedValue(undefined);
    adPulseApiMock.syncSlack.mockResolvedValue(undefined);
    adPulseApiMock.disconnectSlack.mockResolvedValue(undefined);
    adPulseApiMock.createSlackTrackedLink.mockResolvedValue({ redirectUrl: 'https://api.example.test/r/slack/slack-channel-1?url=https%3A%2F%2Fexample.com%2Fcheckout&sig=signed' });
    adPulseApiMock.startDiscordConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://discord.com/oauth', state: 'state-discord' });
    adPulseApiMock.completeDiscordConnection.mockResolvedValue(undefined);
    adPulseApiMock.selectDiscordServers.mockResolvedValue(undefined);
    adPulseApiMock.syncDiscord.mockResolvedValue(undefined);
    adPulseApiMock.disconnectDiscord.mockResolvedValue(undefined);
    adPulseApiMock.createDiscordTrackedLink.mockResolvedValue({ redirectUrl: 'https://api.example.test/r/discord/discord-server-1?url=https%3A%2F%2Fexample.com%2Fcheckout&sig=signed' });
    adPulseApiMock.completeIntegration.mockResolvedValue(undefined);
    adPulseApiMock.startIntegration.mockResolvedValue({ mode: 'mock' });
    adPulseApiMock.disconnectIntegration.mockResolvedValue(undefined);
    adPulseApiMock.selectIntegrationAccounts.mockResolvedValue(undefined);
    adPulseApiMock.syncIntegrationAccounts.mockResolvedValue(undefined);
    adPulseApiMock.connectStripePayments.mockResolvedValue(undefined);
    adPulseApiMock.connectAppleIapPayments.mockResolvedValue(undefined);
    adPulseApiMock.connectGooglePlayPayments.mockResolvedValue(undefined);
    adPulseApiMock.connectWayForPayPayments.mockResolvedValue(undefined);
    adPulseApiMock.connectPaddlePayments.mockResolvedValue(undefined);
    adPulseApiMock.startShopifyPayments.mockResolvedValue({ mode: 'oauth', authUrl: 'https://mystore.myshopify.com/admin/oauth/authorize?state=state-shopify', state: 'state-shopify' });
    adPulseApiMock.completeShopifyPayments.mockResolvedValue(undefined);
    adPulseApiMock.connectAttributionProvider.mockResolvedValue(undefined);
    adPulseApiMock.syncStripePayments.mockResolvedValue({ dateFrom: '2026-04-01', dateTo: '2026-04-30', storedPaymentCount: 3, storedRefundCount: 1 });
    adPulseApiMock.syncWayForPayPayments.mockResolvedValue({ dateFrom: '2025-05-01', dateTo: '2026-04-30', storedPaymentCount: 5, storedRefundCount: 1 });
    adPulseApiMock.syncPaddlePayments.mockResolvedValue({ dateFrom: '2026-04-01', dateTo: '2026-04-30', storedPaymentCount: 6, storedRefundCount: 2 });
    adPulseApiMock.syncShopifyPayments.mockResolvedValue({ dateFrom: '2026-04-01', dateTo: '2026-04-30', storedPaymentCount: 4, storedRefundCount: 1 });
    adPulseApiMock.syncAttributionProvider.mockResolvedValue({
      provider: 'appsflyer',
      label: 'AppsFlyer',
      status: 'CONNECTED',
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      importedEvents: 20,
      importedCohorts: 5,
      importedLinks: 2,
      lastSyncedAt: '2026-04-12T08:00:00.000Z',
    });
    adPulseApiMock.disconnectStripePayments.mockResolvedValue(undefined);
    adPulseApiMock.disconnectAppleIapPayments.mockResolvedValue(undefined);
    adPulseApiMock.disconnectGooglePlayPayments.mockResolvedValue(undefined);
    adPulseApiMock.disconnectWayForPayPayments.mockResolvedValue(undefined);
    adPulseApiMock.disconnectPaddlePayments.mockResolvedValue(undefined);
    adPulseApiMock.disconnectShopifyPayments.mockResolvedValue(undefined);
    adPulseApiMock.disconnectAttributionProvider.mockResolvedValue(undefined);
    adPulseApiMock.connectTelegram.mockResolvedValue({
      deepLink: 'https://t.me/adpulse_bot?start=token-123',
      status: 'pending',
    });
    adPulseApiMock.getTelegramTrackingSettings.mockResolvedValue({
      provider: 'telegram',
      customerBotUsername: null,
      customerBotForwardingStatus: 'not_configured',
      customerBotConfiguredAt: null,
      customerBotForwardingUrl: 'https://api.example.com/api/integrations/telegram/customer-bot/webhook/workspace-key',
      customerBotForwardingSecret: null,
      channelTrackerBotUsername: 'adpulse_tracker_bot',
      channels: [],
    });
    adPulseApiMock.updateTelegramTrackingSettings.mockResolvedValue({
      provider: 'telegram',
      customerBotUsername: 'workspace_growth_bot',
      customerBotForwardingStatus: 'configured',
      customerBotConfiguredAt: '2026-04-12T08:00:00.000Z',
      customerBotForwardingUrl: 'https://api.example.com/api/integrations/telegram/customer-bot/webhook/workspace-key',
      customerBotForwardingSecret: 'secret-123',
      channelTrackerBotUsername: 'adpulse_tracker_bot',
      channels: [],
    });
    adPulseApiMock.getTelegramCustomerBotSenderSettings.mockResolvedValue({
      provider: 'telegram',
      botUsername: null,
      targetChatId: null,
      targetChatUsername: null,
      targetChatTitle: null,
      targetChatType: null,
      connectedAt: null,
      lastSentAt: null,
    });
    adPulseApiMock.updateTelegramCustomerBotSenderSettings.mockResolvedValue({
      provider: 'telegram',
      botUsername: 'sender_growth_bot',
      targetChatId: '-1001',
      targetChatUsername: 'growthdaily',
      targetChatTitle: 'Growth Channel',
      targetChatType: 'channel',
      connectedAt: '2026-04-12T08:00:00.000Z',
      lastSentAt: null,
    });
    adPulseApiMock.getTelegramTrackedLinks.mockResolvedValue([]);
    adPulseApiMock.connectTelegramChannel.mockResolvedValue(undefined);
    adPulseApiMock.createTelegramTrackedLink.mockResolvedValue(undefined);
    adPulseApiMock.updateTelegramTrackedLink.mockResolvedValue(undefined);
    adPulseApiMock.testTelegramCustomerBotSender.mockResolvedValue({ delivered: true });
    adPulseApiMock.disconnectTelegramCustomerBotSender.mockResolvedValue({
      provider: 'telegram',
      botUsername: null,
      targetChatId: null,
      targetChatUsername: null,
      targetChatTitle: null,
      targetChatType: null,
      connectedAt: null,
      lastSentAt: null,
    });
  });

  it('shows supported ad integrations plus Telegram channel or bot tracking sections', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('heading', { name: 'Ad platforms' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience connections' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mobile attribution' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Financial integrations' })).toBeInTheDocument();

    await expandPanel(user, 'Ad platforms');

    expect(screen.getByRole('heading', { name: 'Meta' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Google' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TikTok' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'LinkedIn' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reddit' })).toBeInTheDocument();
    expect(screen.queryByText('0 accounts available')).not.toBeInTheDocument();

    await expandPanel(user, 'Google');

    expect(screen.getByText('Connect Google to load the ad accounts available in your workspace.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Google' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect Meta' })).not.toBeInTheDocument();

    await expandPanel(user, 'Meta');
    await expandPanel(user, 'Audience connections');

    expect(screen.getByRole('heading', { name: 'Telegram channel and bot tracking' })).toBeInTheDocument();

    await expandPanel(user, 'Telegram channel and bot tracking');

    expect(screen.getByRole('heading', { name: 'Existing Customer Bot Tracking' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Customer Bot Sender' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Telegram channel tracking' })).toBeInTheDocument();
    await expandPanel(user, 'Tracked Telegram links');
    expect(screen.getByText('Channel tracking measures member count and join activity for channels or groups where the tracking bot is an admin.')).toBeInTheDocument();
    expect(screen.getByText('Bot tracking measures bot starts for the configured customer bot through forwarded events.')).toBeInTheDocument();
    expect(screen.getByText(/keep Telegram report delivery separate in Settings\./)).toBeInTheDocument();
    expect(screen.getByText('Telegram report delivery in Settings stays separate from tracking.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Facebook Pages' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Instagram' })).toBeInTheDocument();

    await expandPanel(user, 'Facebook Pages');
    await expandPanel(user, 'Instagram');

    const facebookPagesCard = screen.getByRole('heading', { name: 'Facebook Pages' }).closest('section') as HTMLElement;
    const instagramCard = screen.getByRole('heading', { name: 'Instagram' }).closest('section') as HTMLElement;
    expect(within(facebookPagesCard).getByText('1 page available to review.')).toBeInTheDocument();
    expect(within(facebookPagesCard).getByText('Brand Page')).toBeInTheDocument();
    expect(within(facebookPagesCard).getByText(/Meta will ask for these permissions because this connection loads audience-reporting sources/i)).toBeInTheDocument();
    expect(within(facebookPagesCard).getByText('business_management')).toBeInTheDocument();
    expect(within(facebookPagesCard).getByText(/Messaging tracking has its own Meta Messaging connection and account selection flow/i)).toBeInTheDocument();
    expect(within(instagramCard).getByText('1 account available to review.')).toBeInTheDocument();
    expect(within(instagramCard).getByText('@adpulse')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Report delivery' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Telegram report delivery' })).not.toBeInTheDocument();
    expect(screen.queryByText('Enable Telegram delivery')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Refresh accounts' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Disconnect' })).toHaveLength(3);

    await expandPanel(user, 'Mobile attribution');

    await expandPanel(user, 'AppsFlyer');

    expect(screen.getByRole('button', { name: 'Connect AppsFlyer' })).toBeInTheDocument();

    await expandPanel(user, 'Financial integrations');

    expect(screen.getByRole('heading', { name: 'Apple App Store' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Google Play' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'WayForPay' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Shopify' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Paddle' })).toBeInTheDocument();

    await expandPanel(user, 'Stripe');
    await expandPanel(user, 'Apple App Store');
    await expandPanel(user, 'Google Play');
    await expandPanel(user, 'WayForPay');
    await expandPanel(user, 'Shopify');
    await expandPanel(user, 'Paddle');

    expect(screen.getByRole('button', { name: 'Connect Stripe' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Apple App Store' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Google Play' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect WayForPay' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Shopify' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Paddle' })).toBeInTheDocument();
    expect(screen.getByText(/syncs the last 365 days of payment history automatically as soon as you connect/i)).toBeInTheDocument();
    expect(screen.getByText(/stores the offline access token encrypted/i)).toBeInTheDocument();
  });

  it('starts Meta messaging OAuth without using audience OAuth endpoints', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValueOnce({
      providers: [{
        provider: 'instagram_messaging',
        label: 'Instagram Messaging',
        status: 'DISCONNECTED',
        permissionStatus: 'Requires Instagram messaging permissions.',
        tracks: 'Instagram DM conversation starts.',
        lastEventReceivedAt: null,
        setupPath: null,
        isActionable: true,
        webhookStatus: 'not_configured',
        requiredPermissions: ['instagram_manage_messages'],
      }],
    });
    adPulseApiMock.listMetaMessagingAccounts.mockResolvedValue({
      provider: 'instagram_messaging',
      isConfigured: true,
      authStatus: 'DISCONNECTED',
      accounts: [],
      selectedAccountIds: [],
    });
    adPulseApiMock.startMetaMessagingConnection.mockResolvedValueOnce({ mode: 'oauth', authUrl: '#meta-messaging-oauth', state: 'instagram_messaging:state-meta' });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Messaging');
    await expandPanel(user, 'Instagram Messaging');
    await user.click(screen.getByRole('button', { name: 'Connect with Facebook' }));

    await waitFor(() => expect(adPulseApiMock.startMetaMessagingConnection).toHaveBeenCalledWith('token-1', 'instagram_messaging'));
    expect(adPulseApiMock.startInstagramConnection).not.toHaveBeenCalled();
    expect(adPulseApiMock.startFacebookPagesConnection).not.toHaveBeenCalled();
    expect(readIntegrationOAuthWorkspace('meta-messaging')).toBe('workspace-owner');
    expect(readIntegrationOAuthWorkspace('meta-messaging', 'instagram_messaging:state-meta')).toBe('workspace-owner');
    expect(window.location.hash).toBe('#meta-messaging-oauth');
  });

  it('starts WhatsApp messaging OAuth from the WhatsApp card', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValueOnce({
      providers: [{
        provider: 'whatsapp_business_messaging',
        label: 'WhatsApp Business Messaging',
        status: 'DISCONNECTED',
        permissionStatus: 'Requires Meta Business Login for WhatsApp.',
        tracks: 'WhatsApp conversation starts.',
        lastEventReceivedAt: null,
        setupPath: null,
        isActionable: true,
        webhookStatus: 'not_configured',
        webhookUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
        requiredPermissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
      }],
    });
    adPulseApiMock.startWhatsAppMessagingConnection.mockResolvedValueOnce({ mode: 'oauth', authUrl: '#whatsapp-oauth', state: 'whatsapp_messaging:state-wa' });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.getElementById('integration-messaging-whatsapp-business-messaging')).toBeInTheDocument());
    await expandPanel(user, 'Messaging');
    await expandPanel(user, 'WhatsApp Business Messaging');
    await user.click(screen.getByRole('button', { name: 'Connect WhatsApp' }));

    await waitFor(() => expect(adPulseApiMock.startWhatsAppMessagingConnection).toHaveBeenCalledWith('token-1'));
    expect(adPulseApiMock.startMetaMessagingConnection).not.toHaveBeenCalled();
    expect(adPulseApiMock.connectWhatsAppMessaging).not.toHaveBeenCalled();
    expect(readIntegrationOAuthWorkspace('whatsapp-messaging')).toBe('workspace-owner');
    expect(readIntegrationOAuthWorkspace('whatsapp-messaging', 'whatsapp_messaging:state-wa')).toBe('workspace-owner');
    expect(window.location.hash).toBe('#whatsapp-oauth');
  });

  it('disconnects WhatsApp messaging from the Messaging card and refreshes state', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValueOnce({
      providers: [{
        provider: 'whatsapp_business_messaging',
        label: 'WhatsApp Business Messaging',
        status: 'CONNECTED',
        permissionStatus: 'WhatsApp Business webhook connection configured.',
        tracks: 'WhatsApp conversation starts.',
        lastEventReceivedAt: null,
        setupPath: null,
        isActionable: true,
        webhookStatus: 'configured',
        webhookUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
        requiredPermissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
      }],
    });
    adPulseApiMock.disconnectMessagingProvider.mockResolvedValueOnce({ providers: [] });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.getElementById('integration-messaging-whatsapp-business-messaging')).toBeInTheDocument());
    await expandPanel(user, 'Messaging');
    await expandPanel(user, 'WhatsApp Business Messaging');
    const whatsappCard = document.getElementById('integration-messaging-whatsapp-business-messaging')!;

    await user.click(within(whatsappCard).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => {
      expect(adPulseApiMock.disconnectMessagingProvider).toHaveBeenCalledWith('token-1', 'whatsapp_business_messaging');
    });
    expect(await screen.findByText('Messaging disconnected')).toBeInTheDocument();
    expect(trackEventMock).toHaveBeenCalledWith('messaging_integration_disconnected', { provider: 'whatsapp_business_messaging' });
    await waitFor(() => expect(adPulseApiMock.getMessagingIntegrationsOverview.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(adPulseApiMock.listWhatsAppMessagingAccounts).toHaveBeenCalledWith('token-1');
  });

  it('opens and highlights the focused integration from the reconnect banner link', async () => {
    render(
      <MemoryRouter initialEntries={['/app/integrations?integrationType=payment&integration=stripe#integration-payment-stripe']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByRole('button', { name: 'Collapse Financial integrations' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse Stripe' })).toBeInTheDocument();
    expect(document.getElementById('integration-payment-stripe')).toHaveClass('integration-card--focused');
  });

  it('opens and highlights a focused messaging provider from a deep link', async () => {
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValueOnce({
      providers: [{
        provider: 'whatsapp_business_messaging',
        label: 'WhatsApp Business Messaging',
        status: 'DISCONNECTED',
        permissionStatus: 'Requires Meta Business Login for WhatsApp.',
        tracks: 'WhatsApp conversation starts.',
        lastEventReceivedAt: null,
        setupPath: null,
        isActionable: true,
        webhookStatus: 'not_configured',
        webhookUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
        requiredPermissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
      }],
    });

    render(
      <MemoryRouter initialEntries={['/app/integrations?integrationType=messaging&integration=whatsapp_business_messaging#integration-messaging-whatsapp-business-messaging']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getMessagingIntegrationsOverview).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByRole('button', { name: 'Collapse Messaging' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse WhatsApp Business Messaging' })).toBeInTheDocument();
    expect(document.getElementById('integration-messaging-whatsapp-business-messaging')).toHaveClass('integration-card--focused');
  });

  it('opens and highlights a focused organic social provider inside Audience connections from a deep link', async () => {
    render(
      <MemoryRouter initialEntries={['/app/integrations?integrationType=organic-social&integration=threads#integration-organic-social-threads']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getOrganicSocialConnections).toHaveBeenCalledTimes(1);
    });

    expect(screen.queryByRole('button', { name: 'Collapse Organic social' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse Audience connections' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse Threads' })).toBeInTheDocument();
    expect(document.getElementById('integration-audience-threads')).toHaveClass('integration-card--focused');
  });

  it('opens the focused Telegram tracking section from a deep link', async () => {
    render(
      <MemoryRouter initialEntries={['/app/integrations?integrationType=messaging&integration=telegram#integration-messaging-telegram']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByRole('button', { name: 'Collapse Telegram channel and bot tracking' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Existing Customer Bot Tracking' })).toBeInTheDocument();
  });

  it('routes Instagram source selection from the visible account table', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    await expandPanel(user, 'Instagram');
    const instagramCard = screen.getByRole('heading', { name: 'Instagram' }).closest('section') as HTMLElement;
    const accountRow = within(instagramCard).getByText('@adpulse').closest('tr');
    expect(accountRow).not.toBeNull();

    await user.click(accountRow!);

    await waitFor(() => {
      expect(adPulseApiMock.selectInstagramSources).toHaveBeenCalledWith('token-1', [], 'workspace-owner');
    });
  });

  it('keeps Meta organic source management in Audience connections without restarting OAuth', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValueOnce({
      statuses: [
        {
          provider: 'facebook_page',
          label: 'Facebook Pages',
          status: 'CONNECTED',
          isConfigured: true,
          connectedAccountCount: 1,
          lastSyncedAt: null,
          requiredScopes: ['pages_show_list', 'pages_read_engagement', 'read_insights', 'pages_read_user_content'],
        },
      ],
      connections: [
        {
          id: 'page-1',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          externalAccountId: 'fb-1',
          externalAccountName: 'Brand Page',
          status: 'CONNECTED',
          lastSyncedAt: null,
          metadata: { managedBy: 'meta_audience' },
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    const audienceSection = (await screen.findByRole('heading', { name: 'Audience connections' })).closest('section') as HTMLElement;
    await user.click(within(audienceSection).getByRole('button', { name: 'Expand Facebook Pages' }));
    const facebookAudienceCard = within(audienceSection).getByRole('heading', { name: 'Facebook Pages' }).closest('section') as HTMLElement;

    expect(screen.queryByRole('heading', { name: 'Organic social' })).not.toBeInTheDocument();
    await user.click(within(facebookAudienceCard).getByRole('checkbox', { name: 'Include Brand Page' }));

    expect(adPulseApiMock.startFacebookPagesConnection).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(adPulseApiMock.selectFacebookPages).toHaveBeenCalledWith('token-1', [], 'workspace-owner');
    });
  });

  it('renders Slack channel selection and creates signed outbound tracking links', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValue({
      statuses: [
        {
          provider: 'facebook_page',
          label: 'Facebook Pages',
          status: 'DISCONNECTED',
          isConfigured: true,
          availableCount: 0,
          selectedCount: 0,
          lastSyncedAt: null,
        },
        {
          provider: 'instagram',
          label: 'Instagram',
          status: 'DISCONNECTED',
          isConfigured: true,
          availableCount: 0,
          selectedCount: 0,
          lastSyncedAt: null,
        },
        {
          provider: 'slack',
          label: 'Slack',
          status: 'CONNECTED',
          isConfigured: true,
          availableCount: 1,
          selectedCount: 1,
          lastSyncedAt: '2026-04-25T10:00:00.000Z',
        },
      ],
      sources: [
        {
          id: 'slack-channel-1',
          provider: 'slack',
          providerLabel: 'Slack',
          sourceId: 'C123',
          sourceName: 'launch',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-25T10:00:00.000Z',
          metadata: { memberCount: 42 },
        },
      ],
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getAudienceConnectionsOverview).toHaveBeenCalled();
    });

    await expandPanel(user, 'Audience connections');
    await expandPanel(user, 'Slack');

    expect(screen.getByText('Slack joins and leaves are stored as audience events; current channel size is refreshed when Slack allows it.')).toBeInTheDocument();
    expect(screen.getAllByText('launch').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Refresh channels' }));
    await waitFor(() => {
      expect(adPulseApiMock.syncSlack).toHaveBeenCalledWith('token-1');
    });

    await expandPanel(user, 'Slack outbound link tracking');
    await user.type(screen.getByLabelText('Destination URL'), 'https://example.com/checkout');
    await user.type(screen.getByLabelText('Campaign label'), 'launch-offer');
    await user.click(screen.getByRole('button', { name: 'Create tracked link' }));

    await waitFor(() => {
      expect(adPulseApiMock.createSlackTrackedLink).toHaveBeenCalledWith('token-1', {
        connectionId: 'slack-channel-1',
        destinationUrl: 'https://example.com/checkout',
        campaign: 'launch-offer',
      });
    });
    expect(screen.getByDisplayValue(/\/r\/slack\/slack-channel-1/)).toBeInTheDocument();
  });

  it('connects Stripe payments with a restricted key', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'Stripe');
    await user.type(screen.getByLabelText('Restricted API key'), 'rk_test_12345678901234567890');
    await user.click(screen.getByRole('button', { name: 'Connect Stripe' }));

    await waitFor(() => {
      expect(adPulseApiMock.connectStripePayments).toHaveBeenCalledWith('token-1', 'rk_test_12345678901234567890');
    });
  });

  it('connects AppsFlyer with at least one app configuration', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Mobile attribution');
    await expandPanel(user, 'AppsFlyer');
    const appsFlyerSection = screen.getByRole('heading', { name: 'AppsFlyer' }).closest('section') as HTMLElement;
    await user.type(within(appsFlyerSection).getByLabelText('Workspace name'), 'Growth Workspace');
    await user.type(within(appsFlyerSection).getByLabelText('API token'), 'api-token-1234567890');
    await user.type(within(appsFlyerSection).getByLabelText('Webhook secret'), 'webhook-secret');
    await user.type(within(appsFlyerSection).getByLabelText('App name'), 'Pulse iOS');
    await user.type(within(appsFlyerSection).getByLabelText('External app ID'), 'pulse-ios');
    await user.click(within(appsFlyerSection).getByRole('button', { name: 'Connect AppsFlyer' }));

    await waitFor(() => {
      expect(adPulseApiMock.connectAttributionProvider).toHaveBeenCalledWith('token-1', 'appsflyer', expect.objectContaining({
        accountName: 'Growth Workspace',
        apiToken: 'api-token-1234567890',
        webhookSecret: 'webhook-secret',
        apps: [expect.objectContaining({
          name: 'Pulse iOS',
          externalAppId: 'pulse-ios',
          appPlatform: 'ios',
        })],
      }));
    });
  });

  it('allows a connected Stripe workspace to sync the full payment history', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValueOnce({
      statuses: [
        {
          provider: 'stripe',
          label: 'Stripe',
          status: 'CONNECTED',
          isConfigured: true,
          accountName: 'Owner Dashboard',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          connectedAt: '2026-04-12T08:00:00.000Z',
          supportsSync: true,
        },
        {
          provider: 'apple_iap',
          label: 'Apple App Store',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Bundle ID',
          environment: null,
          webhookUrl: null,
          supportsSync: false,
        },
        {
          provider: 'google_play',
          label: 'Google Play',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Package name',
          environment: null,
          webhookUrl: null,
          supportsSync: false,
        },
      ],
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'Stripe');
    await user.click(screen.getByRole('button', { name: 'Sync full history' }));

    await waitFor(() => {
      expect(adPulseApiMock.syncStripePayments).toHaveBeenCalledWith('token-1');
    });
  });

  it('connects Apple App Store payments with app credentials', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'Apple App Store');
    await user.type(screen.getByLabelText('Apple app name'), 'Pulse iOS');
    await user.type(screen.getByLabelText('Apple bundle ID'), 'com.adpulse.ios');
    await user.type(screen.getByLabelText('Apple app ID'), '123456789');
    await user.type(screen.getByLabelText('Apple issuer ID'), 'issuer-1');
    await user.type(screen.getByLabelText('Apple key ID'), 'key-1');
    await user.type(screen.getByLabelText('Apple private key (.p8 contents)'), '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----');
    await user.type(screen.getByLabelText('Apple webhook secret'), 'apple-webhook-secret');
    await user.click(screen.getByRole('button', { name: 'Connect Apple App Store' }));

    await waitFor(() => {
      expect(adPulseApiMock.connectAppleIapPayments).toHaveBeenCalledWith('token-1', {
        appName: 'Pulse iOS',
        bundleId: 'com.adpulse.ios',
        appAppleId: '123456789',
        issuerId: 'issuer-1',
        keyId: 'key-1',
        privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
        webhookSecret: 'apple-webhook-secret',
        environment: 'production',
      });
    });
  });

  it('connects WayForPay payments with merchant credentials', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'WayForPay');
    await user.type(screen.getByLabelText('WayForPay merchant account'), 'merchant_test_1');
    await user.type(screen.getByLabelText('WayForPay secret key'), 'secret-123456');
    await user.click(screen.getByRole('button', { name: 'Connect WayForPay' }));

    await waitFor(() => {
      expect(adPulseApiMock.connectWayForPayPayments).toHaveBeenCalledWith('token-1', {
        merchantAccount: 'merchant_test_1',
        secretKey: 'secret-123456',
      });
    });
  });

  it('connects Paddle payments with API and webhook credentials', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'Paddle');
    await user.selectOptions(screen.getByLabelText('Paddle environment'), 'sandbox');
    await user.type(screen.getByLabelText('Paddle API key'), 'pdl_sandbox_1234567890');
    await user.type(screen.getByLabelText('Paddle webhook secret'), 'paddle-webhook-secret');
    await user.click(screen.getByRole('button', { name: 'Connect Paddle' }));

    await waitFor(() => {
      expect(adPulseApiMock.connectPaddlePayments).toHaveBeenCalledWith('token-1', {
        apiKey: 'pdl_sandbox_1234567890',
        webhookSecret: 'paddle-webhook-secret',
        environment: 'sandbox',
      });
    });
  });

  it('shows the last WayForPay sync timestamp for connected workspaces', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValueOnce({
      statuses: [
        {
          provider: 'stripe',
          label: 'Stripe',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
        },
        {
          provider: 'apple_iap',
          label: 'Apple App Store',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Bundle ID',
          environment: null,
          webhookUrl: null,
          supportsSync: false,
        },
        {
          provider: 'google_play',
          label: 'Google Play',
          status: 'DISCONNECTED',
          isConfigured: true,
          accountName: null,
          lastSyncedAt: null,
          connectedAt: null,
          appName: null,
          appIdentifier: null,
          appIdentifierLabel: 'Package name',
          environment: null,
          webhookUrl: null,
          supportsSync: false,
        },
        {
          provider: 'wayforpay',
          label: 'WayForPay',
          status: 'CONNECTED',
          isConfigured: true,
          accountName: 'merchant_test_1',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          connectedAt: '2026-04-12T08:00:00.000Z',
          appName: null,
          appIdentifier: 'merchant_test_1',
          appIdentifierLabel: 'Merchant account',
          supportsSync: true,
        },
      ],
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'WayForPay');

    expect(screen.getByText('Connected account: merchant_test_1')).toBeInTheDocument();
    expect(screen.getByText(/Last sync:/)).toBeInTheDocument();
  });

  it('connects Google Play payments with service account credentials', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'Google Play');
    await user.type(screen.getByLabelText('Google Play app name'), 'Pulse Android');
    await user.type(screen.getByLabelText('Google Play package name'), 'com.adpulse.android');
    fireEvent.change(screen.getByLabelText('Google Play service account JSON'), {
      target: {
        value: '{"client_email":"service@example.com","private_key":"-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"}',
      },
    });
    await user.type(screen.getByLabelText('Google Play webhook secret'), 'google-webhook-secret');
    fireEvent.change(screen.getByLabelText('Google Play product price catalog JSON (optional)'), {
      target: {
        value: '{"coins_100":{"amount":4.99,"currency":"USD","label":"100 Coins"}}',
      },
    });
    await user.click(screen.getByRole('button', { name: 'Connect Google Play' }));

    await waitFor(() => {
      expect(adPulseApiMock.connectGooglePlayPayments).toHaveBeenCalledWith('token-1', {
        appName: 'Pulse Android',
        packageName: 'com.adpulse.android',
        serviceAccountJson: '{"client_email":"service@example.com","private_key":"-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"}',
        webhookSecret: 'google-webhook-secret',
        productCatalogJson: '{"coins_100":{"amount":4.99,"currency":"USD","label":"100 Coins"}}',
      });
    });
  });

  it('shows integration skeletons while integrations are loading', async () => {
    const user = userEvent.setup();
    let resolveIntegrations: ((value: IntegrationItem[]) => void) | null = null;

    adPulseApiMock.getIntegrations.mockReturnValueOnce(
      new Promise<IntegrationItem[]>((resolve) => {
        resolveIntegrations = resolve;
      }),
    );

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    expect(document.querySelectorAll('.integration-card-skeleton')).toHaveLength(5);

    if (typeof resolveIntegrations !== 'function') {
      throw new Error('Expected integrations loader resolver to be set');
    }

    const finishIntegrationsLoad = resolveIntegrations as (value: IntegrationItem[]) => void;

    finishIntegrationsLoad([
      {
        platform: 'meta',
        status: 'CONNECTED',
        accountCount: 1,
        selectedAccountIds: [],
        accounts: [
          {
            id: 'account-1',
            name: 'North America',
            externalAccountId: 'external-1',
            isSelected: false,
            currency: 'USD',
            timezone: 'UTC',
          },
        ],
      },
      { platform: 'google', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'linkedin', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'reddit', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);

    await waitFor(() => {
      expect(document.querySelectorAll('.integration-card-skeleton')).toHaveLength(0);
    });
    await expandPanel(user, 'Ad platforms');
    expect(screen.getByRole('heading', { name: 'Meta' })).toBeInTheDocument();
  });

  it('shows reconnect copy for Instagram when the token needs attention', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce({
      statuses: [
        {
          provider: 'facebook_page',
          label: 'Facebook Pages',
          status: 'CONNECTED',
          isConfigured: true,
          availableCount: 1,
          selectedCount: 1,
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
        },
        {
          provider: 'instagram',
          label: 'Instagram',
          status: 'RECONNECT_REQUIRED',
          isConfigured: true,
          availableCount: 1,
          selectedCount: 1,
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
        },
      ],
      sources: [
        {
          id: 'page-1',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'fb-1',
          sourceName: 'Brand Page',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          metadata: null,
        },
        {
          id: 'ig-account-1',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@adpulse',
          isSelected: true,
          status: 'RECONNECT_REQUIRED',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          metadata: null,
        },
      ],
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    await expandPanel(user, 'Instagram');
    expect(await screen.findByRole('button', { name: 'Reconnect Instagram' })).toBeInTheDocument();
    expect(screen.getByText('Reconnect Instagram to resume daily follower syncs.')).toBeInTheDocument();
  });

  it('shows only warning empty states when Meta audience accounts return no sources', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce({
      statuses: [
        {
          provider: 'facebook_page',
          label: 'Facebook Pages',
          status: 'CONNECTED',
          isConfigured: true,
          availableCount: 0,
          selectedCount: 0,
          lastSyncedAt: null,
        },
        {
          provider: 'instagram',
          label: 'Instagram',
          status: 'CONNECTED',
          isConfigured: true,
          availableCount: 0,
          selectedCount: 0,
          lastSyncedAt: null,
        },
      ],
      sources: [],
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    await expandPanel(user, 'Facebook Pages');
    await expandPanel(user, 'Instagram');

    const facebookPagesCard = screen.getByRole('heading', { name: 'Facebook Pages' }).closest('section') as HTMLElement;
    const instagramCard = screen.getByRole('heading', { name: 'Instagram' }).closest('section') as HTMLElement;

    expect(within(facebookPagesCard).getByRole('img', { name: 'Warning' })).toBeInTheDocument();
    expect(within(facebookPagesCard).getByText('Connected, but no managed Pages were returned yet.')).toBeInTheDocument();
    expect(within(facebookPagesCard).queryByText('Page growth is stored by day and compared with ad spend by day.')).not.toBeInTheDocument();
    expect(within(facebookPagesCard).queryByText('Campaign-level follower attribution is not available.')).not.toBeInTheDocument();
    expect(within(facebookPagesCard).queryByRole('button', { name: 'Sync last 30 days' })).not.toBeInTheDocument();
    expect(within(facebookPagesCard).queryByRole('button', { name: 'Sync last 90 days' })).not.toBeInTheDocument();

    expect(within(instagramCard).getByRole('img', { name: 'Warning' })).toBeInTheDocument();
    expect(within(instagramCard).getByText('Connected, but no professional Instagram accounts were returned yet.')).toBeInTheDocument();
    expect(within(instagramCard).queryByText('Follower growth is stored by day and compared with ad spend by day.')).not.toBeInTheDocument();
    expect(within(instagramCard).queryByText('Campaign-level follower attribution is not available.')).not.toBeInTheDocument();
    expect(within(instagramCard).queryByRole('button', { name: 'Sync last 30 days' })).not.toBeInTheDocument();
    expect(within(instagramCard).queryByRole('button', { name: 'Sync last 90 days' })).not.toBeInTheDocument();
  });

  it('surfaces audience overview failures instead of showing disconnected fallback copy', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getAudienceConnectionsOverview.mockRejectedValueOnce(new Error('Audience backend unavailable'));

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    expect(await screen.findByText('Audience connections unavailable')).toBeInTheDocument();
    expect(screen.getByText('Audience backend unavailable')).toBeInTheDocument();
    await expandPanel(user, 'Facebook Pages');
    await expandPanel(user, 'Instagram');
    expect(screen.getByText('Unable to load connected pages right now.')).toBeInTheDocument();
    expect(screen.getByText('Unable to load connected accounts right now.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect Facebook Pages' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect Instagram' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync last 30 days' })).not.toBeInTheDocument();
    expect(screen.queryByText('Meta audience OAuth is not configured on the backend yet. Add the Meta audience env vars and registered callback URL first.')).not.toBeInTheDocument();
    expect(screen.queryByText('Connect Facebook Pages to load daily Page audience growth for this workspace.')).not.toBeInTheDocument();
    expect(screen.queryByText('Connect Instagram professional accounts to load daily follower growth for this workspace.')).not.toBeInTheDocument();
  });

  it('sorts platform cards by connection status and then alphabetically', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getIntegrations.mockResolvedValueOnce([
      { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'google', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'meta', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'reddit', status: 'RECONNECT_REQUIRED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'linkedin', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    });
    await expandPanel(user, 'Ad platforms');
    expect(await screen.findByRole('heading', { name: 'Google' })).toBeInTheDocument();
    const headings = (await screen.findAllByRole('heading', { level: 3 })).map((heading) => heading.textContent);
    expect(headings.slice(0, 5)).toEqual(['Google', 'LinkedIn', 'Reddit', 'Meta', 'TikTok']);
  });

  it('updates Telegram tracking to use a forwarded customer bot username', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Telegram channel and bot tracking');
    await expandPanel(user, 'Existing Customer Bot Tracking');
    await user.clear(screen.getByLabelText('Customer bot username'));
    await user.type(screen.getByLabelText('Customer bot username'), '@workspace_growth_bot');
    await user.click(screen.getByRole('button', { name: 'Save forwarding setup' }));

    expect(adPulseApiMock.updateTelegramTrackingSettings).toHaveBeenCalledWith('token-1', {
      botUsername: '@workspace_growth_bot',
    }, 'workspace-owner');
  });

  it('shows the disabled customer bot sender notice without sender actions', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Telegram channel and bot tracking');
    await expandPanel(user, 'Customer Bot Sender');
    expect(screen.getByText('This flow is intentionally disabled for security reasons. The only Telegram messages AdPulse can send are through the AdPulse reporter bot configured in Settings.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send test message' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  });

  it('connects a Telegram channel from the tracking panel', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Telegram channel and bot tracking');
    await expandPanel(user, 'Telegram channel tracking');
    await user.click(await screen.findByRole('button', { name: 'Connect channel or group' }));
    await user.type(screen.getByLabelText('Channel username'), '@growthdaily');
    await user.click(screen.getByRole('button', { name: 'Verify and connect' }));

    expect(adPulseApiMock.connectTelegramChannel).toHaveBeenCalledWith('token-1', '@growthdaily', 'workspace-owner');
  });

  it('creates a tracked Telegram link from the tracking panel', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getTelegramTrackingSettings.mockResolvedValueOnce({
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
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Telegram channel and bot tracking');
    await expandPanel(user, 'Tracked Telegram links');
    await user.click(await screen.findByRole('button', { name: 'Create tracked link' }));
    await user.type(screen.getByLabelText('Source'), 'instagram');
    await user.click(screen.getByRole('button', { name: 'Create link' }));

    expect(adPulseApiMock.createTelegramTrackedLink).toHaveBeenCalledWith('token-1', expect.objectContaining({
      telegramChatConnectionId: 'channel-1',
      destinationType: 'channel',
      source: 'instagram',
    }), 'workspace-owner');
  });

  it('submits the oauth callback only once in strict mode', async () => {
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/app/integrations?platform=google&code=code-1&state=state-1']}>
          <IntegrationsPage />
        </MemoryRouter>
      </StrictMode>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.completeIntegration).toHaveBeenCalledTimes(1);
    });
    expect(adPulseApiMock.completeIntegration).toHaveBeenCalledWith(
      'token-1',
      'google',
      'code-1',
      'state-1',
      'http://localhost:3000/app/integrations?platform=google',
    );
  });

  it('surfaces a callback error and clears the syncing state', async () => {
    let rejectCompleteIntegration: ((error: Error) => void) | null = null;

    adPulseApiMock.completeIntegration.mockReturnValueOnce(
      new Promise<void>((_, reject) => {
        rejectCompleteIntegration = reject;
      }),
    );

    render(
      <MemoryRouter initialEntries={['/app/integrations?platform=google&code=code-1&state=state-1']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Google is syncing')).toBeInTheDocument();
    if (typeof rejectCompleteIntegration !== 'function') {
      throw new Error('Expected integration rejection handler to be set');
    }

    const rejectIntegration = rejectCompleteIntegration as (error: Error) => void;

    rejectIntegration(new Error('Connection failed'));
    expect(await screen.findByText('Connection failed')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Google is syncing')).not.toBeInTheDocument();
    });
  });

  it('shows a missing-state error instead of submitting the callback', async () => {
    render(
      <MemoryRouter initialEntries={['/app/integrations?platform=google&code=code-1']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Connection failed: missing provider state')).toBeInTheDocument();
    expect(adPulseApiMock.completeIntegration).not.toHaveBeenCalled();
  });

  it('shows callback progress and the synced accounts after oauth completion', async () => {
    const user = userEvent.setup();
    let resolveCompleteIntegration: (() => void) | null = null;

    adPulseApiMock.getIntegrations
      .mockResolvedValueOnce([
        {
          platform: 'meta',
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: [],
          accounts: [
            {
              id: 'account-1',
              name: 'North America',
              externalAccountId: 'external-1',
              isSelected: false,
              currency: 'USD',
              timezone: 'UTC',
            },
          ],
        },
        { platform: 'google', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'linkedin', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'reddit', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
      ])
      .mockResolvedValueOnce([
        {
          platform: 'meta',
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: [],
          accounts: [
            {
              id: 'account-1',
              name: 'North America',
              externalAccountId: 'external-1',
              isSelected: false,
              currency: 'USD',
              timezone: 'UTC',
            },
          ],
        },
        {
          platform: 'google',
          status: 'CONNECTED',
          accountCount: 2,
          selectedAccountIds: ['google-account-1'],
          accounts: [
            {
              id: 'google-account-1',
              name: 'Google Ads 111',
              externalAccountId: '111',
              isSelected: true,
              currency: 'EUR',
              timezone: 'UTC',
            },
            {
              id: 'google-account-2',
              name: 'Google Ads 222',
              externalAccountId: '222',
              isSelected: false,
              currency: 'EUR',
              timezone: 'UTC',
            },
          ],
        },
        { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'linkedin', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'reddit', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
      ]);
    adPulseApiMock.completeIntegration.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveCompleteIntegration = resolve;
      }),
    );

    render(
      <MemoryRouter initialEntries={['/app/integrations?platform=google&code=code-1&state=state-1']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Google is syncing')).toBeInTheDocument();
    expect(screen.getByText('Connecting Google and loading available ad accounts...')).toBeInTheDocument();

    if (typeof resolveCompleteIntegration !== 'function') {
      throw new Error('Expected integration completion resolver to be set');
    }

    const finishIntegration = resolveCompleteIntegration as () => void;

    finishIntegration();

    expect(await screen.findByText('Google connected')).toBeInTheDocument();
    expect(screen.getByText('2 ad accounts are now available to review, and recent ad metrics were synced.')).toBeInTheDocument();
    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Google');
    expect(screen.getByText('Google Ads 111')).toBeInTheDocument();
    expect(screen.getByText('Google Ads 222')).toBeInTheDocument();
  });

  it('toggles an account when the row is clicked', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Meta');
    const accountRow = (await screen.findByText('North America')).closest('tr');
    expect(accountRow).not.toBeNull();

    await user.click(accountRow!);

    await waitFor(() => {
      expect(adPulseApiMock.selectIntegrationAccounts).toHaveBeenCalledWith('token-1', 'meta', ['account-1']);
    });
  });

  it('lets users select multiple ad accounts before the save request settles', async () => {
    const user = userEvent.setup();
    let selectedAccountIds: string[] = [];
    adPulseApiMock.getIntegrations.mockImplementation(async () => [
      {
        platform: 'meta',
        status: 'CONNECTED',
        accountCount: 2,
        selectedAccountIds,
        accounts: [
          {
            id: 'account-1',
            name: 'North America',
            externalAccountId: 'external-1',
            isSelected: selectedAccountIds.includes('account-1'),
            currency: 'USD',
            timezone: 'UTC',
          },
          {
            id: 'account-2',
            name: 'Europe',
            externalAccountId: 'external-2',
            isSelected: selectedAccountIds.includes('account-2'),
            currency: 'EUR',
            timezone: 'UTC',
          },
        ],
      },
      { platform: 'google', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'linkedin', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'reddit', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);
    adPulseApiMock.selectIntegrationAccounts.mockImplementation(async (_token: string, _platform: string, accountIds: string[]) => {
      selectedAccountIds = accountIds;
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Meta');
    const metaCard = screen.getByRole('heading', { name: 'Meta' }).closest('article') as HTMLElement;
    const northAmericaRow = within(metaCard).getByText('North America').closest('tr') as HTMLElement;

    vi.useFakeTimers();
    fireEvent.click(northAmericaRow);
    expect(within(metaCard).getByRole('status', { name: 'Saving North America selection' })).toBeInTheDocument();
    expect(within(northAmericaRow).getByRole('checkbox')).toBeChecked();

    const europeRow = within(metaCard).getByText('Europe').closest('tr') as HTMLElement;
    fireEvent.click(europeRow);

    expect(within(metaCard).getByRole('status', { name: 'Saving Europe selection' })).toBeInTheDocument();
    expect(within(europeRow).getByRole('checkbox')).toBeChecked();
    expect(adPulseApiMock.selectIntegrationAccounts).not.toHaveBeenCalled();
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(adPulseApiMock.selectIntegrationAccounts).toHaveBeenCalledTimes(1);
    expect(adPulseApiMock.selectIntegrationAccounts).toHaveBeenCalledWith('token-1', 'meta', ['account-1', 'account-2']);
    expect(within(metaCard).queryByRole('status', { name: 'Saving North America selection' })).not.toBeInTheDocument();
    expect(within(metaCard).queryByRole('status', { name: 'Saving Europe selection' })).not.toBeInTheDocument();
  });

  it('keeps a saved ad account selection visible when the post-save refresh fails', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getIntegrations
      .mockResolvedValueOnce([
        {
          platform: 'meta',
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: [],
          accounts: [
            {
              id: 'account-1',
              name: 'North America',
              externalAccountId: 'external-1',
              isSelected: false,
              currency: 'USD',
              timezone: 'UTC',
            },
          ],
        },
        { platform: 'google', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'linkedin', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'reddit', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
        { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
      ])
      .mockRejectedValueOnce(new Error('Refresh failed'));
    adPulseApiMock.selectIntegrationAccounts.mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Meta');
    const metaCard = screen.getByRole('heading', { name: 'Meta' }).closest('article') as HTMLElement;
    const accountRow = within(metaCard).getByText('North America').closest('tr') as HTMLElement;

    await user.click(accountRow);

    await waitFor(() => {
      expect(adPulseApiMock.selectIntegrationAccounts).toHaveBeenCalledWith('token-1', 'meta', ['account-1']);
    });
    expect(await screen.findByText('Refresh failed')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(metaCard).queryByRole('status', { name: 'Saving North America selection' })).not.toBeInTheDocument();
    });
    expect(within(metaCard).getByRole('checkbox')).toBeChecked();
  });

  it('lets users select multiple Facebook Pages before the save request settles', async () => {
    const user = userEvent.setup();
    let selectedPageIds: string[] = [];
    adPulseApiMock.getAudienceConnectionsOverview.mockImplementation(async () => ({
      statuses: [
        {
          provider: 'facebook_page',
          label: 'Facebook Pages',
          status: 'CONNECTED',
          isConfigured: true,
          availableCount: 2,
          selectedCount: selectedPageIds.length,
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
        },
      ],
      sources: [
        {
          id: 'page-1',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'fb-1',
          sourceName: 'Brand Page',
          isSelected: selectedPageIds.includes('page-1'),
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          metadata: null,
        },
        {
          id: 'page-2',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'fb-2',
          sourceName: 'Backup Page',
          isSelected: selectedPageIds.includes('page-2'),
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-12T08:00:00.000Z',
          metadata: null,
        },
      ],
    }));
    adPulseApiMock.selectFacebookPages.mockImplementation(async (_token: string, connectionIds: string[]) => {
      selectedPageIds = connectionIds;
    });

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    await expandPanel(user, 'Facebook Pages');
    const facebookPagesCard = screen.getByRole('heading', { name: 'Facebook Pages' }).closest('section') as HTMLElement;
    const brandPageRow = within(facebookPagesCard).getByText('Brand Page').closest('tr') as HTMLElement;

    vi.useFakeTimers();
    fireEvent.click(brandPageRow);
    expect(within(facebookPagesCard).getByRole('status', { name: 'Saving Brand Page selection' })).toBeInTheDocument();
    expect(within(brandPageRow).getByRole('checkbox')).toBeChecked();

    const backupPageRow = within(facebookPagesCard).getByText('Backup Page').closest('tr') as HTMLElement;
    fireEvent.click(backupPageRow);

    expect(within(facebookPagesCard).getByRole('status', { name: 'Saving Backup Page selection' })).toBeInTheDocument();
    expect(within(backupPageRow).getByRole('checkbox')).toBeChecked();
    expect(adPulseApiMock.selectFacebookPages).not.toHaveBeenCalled();
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(adPulseApiMock.selectFacebookPages).toHaveBeenCalledTimes(1);
    expect(adPulseApiMock.selectFacebookPages).toHaveBeenCalledWith('token-1', ['page-1', 'page-2'], 'workspace-owner');
    expect(within(facebookPagesCard).queryByRole('status', { name: 'Saving Brand Page selection' })).not.toBeInTheDocument();
    expect(within(facebookPagesCard).queryByRole('status', { name: 'Saving Backup Page selection' })).not.toBeInTheDocument();
  });

  it('shows an error when ad account selection fails', async () => {
    const user = userEvent.setup();
    adPulseApiMock.selectIntegrationAccounts.mockRejectedValueOnce(new Error('Selection failed'));

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Meta');
    const accountRow = (await screen.findByText('North America')).closest('tr');
    expect(accountRow).not.toBeNull();

    await user.click(accountRow!);

    expect(await screen.findByText('Selection failed')).toBeInTheDocument();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'integration_select_accounts', platform: 'meta', selectedCount: 1 }),
    );
  });

  it('shows an error when audience source selection fails', async () => {
    const user = userEvent.setup();
    adPulseApiMock.selectFacebookPages.mockRejectedValueOnce(new Error('Audience selection failed'));

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    await expandPanel(user, 'Facebook Pages');
    const facebookPagesCard = screen.getByRole('heading', { name: 'Facebook Pages' }).closest('section') as HTMLElement;
    const pageRow = within(facebookPagesCard).getByText('Brand Page').closest('tr');
    expect(pageRow).not.toBeNull();

    await user.click(pageRow!);

    expect(await screen.findByText('Audience selection failed')).toBeInTheDocument();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'audience_select_sources', platform: 'facebook-pages', selectedCount: 0 }),
    );
  });

  it('shows an error when selecting ad accounts fails', async () => {
    const user = userEvent.setup();
    adPulseApiMock.selectIntegrationAccounts.mockRejectedValueOnce(new Error('Could not save account selection'));

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Meta');
    const accountRow = (await screen.findByText('North America')).closest('tr');
    expect(accountRow).not.toBeNull();

    await user.click(accountRow!);

    expect(await screen.findByText('Could not save account selection')).toBeInTheDocument();
    expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    expect(adPulseApiMock.getAudienceConnectionsOverview).toHaveBeenCalledTimes(1);
  });

  it('shows an error when selecting audience sources fails', async () => {
    const user = userEvent.setup();
    adPulseApiMock.selectFacebookPages.mockRejectedValueOnce(new Error('Could not save audience selection'));

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Audience connections');
    await expandPanel(user, 'Facebook Pages');
    const facebookPagesCard = screen.getByRole('heading', { name: 'Facebook Pages' }).closest('section') as HTMLElement;
    const pageRow = within(facebookPagesCard).getByText('Brand Page').closest('tr');
    expect(pageRow).not.toBeNull();

    await user.click(pageRow!);

    expect(await screen.findByText('Could not save audience selection')).toBeInTheDocument();
    expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    expect(adPulseApiMock.getAudienceConnectionsOverview).toHaveBeenCalledTimes(1);
  });

  it('asks for confirmation before disconnecting a provider', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Meta');
    const metaCard = (await screen.findByRole('heading', { name: 'Meta' })).closest('article') as HTMLElement;

    await user.click(within(metaCard).getByRole('button', { name: 'Disconnect' }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Disconnect Meta?' })).toBeInTheDocument();
    expect(adPulseApiMock.disconnectIntegration).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Keep connected' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(adPulseApiMock.disconnectIntegration).not.toHaveBeenCalled();

    await user.click(within(metaCard).getByRole('button', { name: 'Disconnect' }));
    await user.click(screen.getByRole('button', { name: 'Disconnect Meta' }));

    await waitFor(() => {
      expect(adPulseApiMock.disconnectIntegration).toHaveBeenCalledWith('token-1', 'meta');
    });
  });

  it('sorts accounts by selected state and then alphabetically', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getIntegrations.mockResolvedValueOnce([
      {
        platform: 'meta',
        status: 'CONNECTED',
        accountCount: 4,
        selectedAccountIds: ['account-2', 'account-4'],
        accounts: [
          { id: 'account-1', name: 'Zulu', externalAccountId: 'external-1', isSelected: false, currency: 'USD', timezone: 'UTC' },
          { id: 'account-2', name: 'Bravo', externalAccountId: 'external-2', isSelected: true, currency: 'USD', timezone: 'UTC' },
          { id: 'account-3', name: 'Alpha', externalAccountId: 'external-3', isSelected: false, currency: 'USD', timezone: 'UTC' },
          { id: 'account-4', name: 'Charlie', externalAccountId: 'external-4', isSelected: true, currency: 'USD', timezone: 'UTC' },
        ],
      },
      { platform: 'google', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'linkedin', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'reddit', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);

    render(
      <MemoryRouter>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Meta');
    const rows = await screen.findAllByRole('row');
    expect(rows.map((row) => row.textContent?.trim())).toEqual(['Bravo', 'Charlie', 'Alpha', 'Zulu']);
  });

  it('keeps ungated audience settings available without offering paid organic connections to an inactive owner', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <WorkspaceFeatureAccess.Provider value="inactive"><IntegrationsPage /></WorkspaceFeatureAccess.Provider>
      </MemoryRouter>,
    );
    await expandPanel(user, 'Audience connections');
    await expect.poll(() => adPulseApiMock.getAudienceConnectionsOverview.mock.calls.length).toBe(1);
    expect(adPulseApiMock.getOrganicSocialConnections).not.toHaveBeenCalled();
    expect(adPulseApiMock.listMetaMessagingAccounts).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Expand X$/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand Facebook Pages' })).toBeVisible();
  });

  it('lets an owner connect a provider before the workspace is active, and offers nothing else', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <WorkspaceFeatureAccess.Provider value="connect"><IntegrationsPage /></WorkspaceFeatureAccess.Provider>
      </MemoryRouter>,
    );
    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Google');
    expect(await screen.findByRole('button', { name: 'Connect Google' })).toBeEnabled();
    expect(screen.queryByText('Access required')).not.toBeInTheDocument();
    expect(adPulseApiMock.getOrganicSocialConnections).not.toHaveBeenCalled();
    expect(adPulseApiMock.listMetaMessagingAccounts).not.toHaveBeenCalled();
  });

  it('discovers each messaging account list once when the owner opens Integrations', async () => {
    render(<MemoryRouter initialEntries={['/app/integrations']}><IntegrationsPage /></MemoryRouter>);

    await waitFor(() => expect(adPulseApiMock.getMessagingIntegrationsOverview).toHaveBeenCalledTimes(1));
    expect(adPulseApiMock.listMetaMessagingAccounts.mock.calls).toEqual([
      ['token-1', 'instagram_messaging'],
      ['token-1', 'facebook_messenger'],
    ]);
    expect(adPulseApiMock.listWhatsAppMessagingAccounts).toHaveBeenCalledExactlyOnceWith('token-1');
  });

  it('blocks integration mutations for read-only workspace guests', async () => {
    const user = userEvent.setup();
    workspaceContextMock.mockReturnValue({
      selectedWorkspace: {
        id: 'workspace-guest',
        name: 'Client Workspace',
        ownerUserId: 'owner-1',
        role: 'GUEST',
        canWrite: false,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <Routes>
          <Route element={<IntegrationsPage />} path="/app/integrations" />
          <Route element={<p>Upgrade destination</p>} path="/app/upgrade" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Only the workspace owner can change integrations. Guests can view the current integration status.')).toBeInTheDocument();
    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Google');
    const connectGoogleButton = await screen.findByRole('button', { name: 'Connect Google' });

    expect(connectGoogleButton).toBeDisabled();
    await user.click(connectGoogleButton);
    expect(adPulseApiMock.startIntegration).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(adPulseApiMock.getMessagingIntegrationsOverview).toHaveBeenCalled();
    expect(adPulseApiMock.listMetaMessagingAccounts).not.toHaveBeenCalled();
    expect(adPulseApiMock.listWhatsAppMessagingAccounts).not.toHaveBeenCalled();
    expect(screen.queryByText('Access required')).not.toBeInTheDocument();

    await expandPanel(user, 'Meta');
    expect(screen.getByRole('button', { name: 'Refresh accounts' })).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Disconnect' }).every((button) => button.hasAttribute('disabled'))).toBe(true);
  });

  it('does not load scoped integrations while workspace access is unresolved', async () => {
    workspaceContextMock.mockReturnValue({ selectedWorkspace: null });

    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <IntegrationsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Only the workspace owner can change integrations. Guests can view the current integration status.')).toBeInTheDocument();
    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).not.toHaveBeenCalled();
    });
    expect(adPulseApiMock.listMetaMessagingAccounts).not.toHaveBeenCalled();
    expect(adPulseApiMock.listWhatsAppMessagingAccounts).not.toHaveBeenCalled();
  });

  it('shows the access prompt when connect is refused', async () => {
    const user = userEvent.setup();
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      accessPrompt: {
        ...webExtensionModule.communityExtension.accessPrompt,
        title: 'Plan required',
        connect: (platform) => `Choose a plan to connect ${platform}.`,
        action: { label: 'Go to plans', to: '/app/upgrade' },
      },
    });
    adPulseApiMock.startIntegration.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));

    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <Routes>
          <Route element={<IntegrationsPage />} path="/app/integrations" />
          <Route element={<p>Upgrade destination</p>} path="/app/upgrade" />
        </Routes>
      </MemoryRouter>,
    );

    await expandPanel(user, 'Ad platforms');
    await expandPanel(user, 'Google');
    await user.click(await screen.findByRole('button', { name: 'Connect Google' }));

    expect(await screen.findByText('Plan required')).toBeInTheDocument();
    expect(screen.getByText('Choose a plan to connect Google.')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Go to plans' }));

    expect(await screen.findByText('Upgrade destination')).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('shows the access prompt when AppsFlyer connect is refused', async () => {
    const user = userEvent.setup();
    adPulseApiMock.connectAttributionProvider.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));

    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <Routes>
          <Route element={<IntegrationsPage />} path="/app/integrations" />
          <Route element={<p>Upgrade destination</p>} path="/app/upgrade" />
        </Routes>
      </MemoryRouter>,
    );

    await expandPanel(user, 'Mobile attribution');
    await expandPanel(user, 'AppsFlyer');
    const appsFlyerSection = screen.getByRole('heading', { name: 'AppsFlyer' }).closest('section') as HTMLElement;
    await user.type(within(appsFlyerSection).getByLabelText('Workspace name'), 'Growth Workspace');
    await user.type(within(appsFlyerSection).getByLabelText('API token'), 'api-token-1234567890');
    await user.type(within(appsFlyerSection).getByLabelText('Webhook secret'), 'webhook-secret');
    await user.type(within(appsFlyerSection).getByLabelText('App name'), 'Pulse iOS');
    await user.type(within(appsFlyerSection).getByLabelText('External app ID'), 'pulse-ios');
    await user.click(within(appsFlyerSection).getByRole('button', { name: 'Connect AppsFlyer' }));

    expect(await screen.findByText('Access required')).toBeInTheDocument();
    expect(screen.getByText('This workspace does not have access to connect AppsFlyer.')).toBeInTheDocument();
    expect(screen.queryByText('Unable to connect AppsFlyer')).not.toBeInTheDocument();
  });

  it('shows the access prompt when messaging connect is refused', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValueOnce({
      providers: [{
        provider: 'whatsapp_business_messaging',
        label: 'WhatsApp Business Messaging',
        status: 'DISCONNECTED',
        permissionStatus: 'Requires Meta Business Login for WhatsApp.',
        tracks: 'WhatsApp conversation starts.',
        lastEventReceivedAt: null,
        setupPath: null,
        isActionable: true,
        webhookStatus: 'not_configured',
        webhookUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
        requiredPermissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
      }],
    });
    adPulseApiMock.startWhatsAppMessagingConnection.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));

    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <Routes>
          <Route element={<IntegrationsPage />} path="/app/integrations" />
          <Route element={<p>Upgrade destination</p>} path="/app/upgrade" />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.getElementById('integration-messaging-whatsapp-business-messaging')).toBeInTheDocument());
    await expandPanel(user, 'Messaging');
    await expandPanel(user, 'WhatsApp Business Messaging');
    await user.click(screen.getByRole('button', { name: 'Connect WhatsApp' }));

    expect(await screen.findByText('Access required')).toBeInTheDocument();
    expect(screen.getByText('This workspace does not have access to connect WhatsApp Business.')).toBeInTheDocument();
    expect(screen.queryByText('Unable to start WhatsApp messaging connection')).not.toBeInTheDocument();
  });

  it('shows the access prompt when payment connect is refused', async () => {
    const user = userEvent.setup();
    adPulseApiMock.connectStripePayments.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));

    render(
      <MemoryRouter initialEntries={['/app/integrations']}>
        <Routes>
          <Route element={<IntegrationsPage />} path="/app/integrations" />
          <Route element={<p>Upgrade destination</p>} path="/app/upgrade" />
        </Routes>
      </MemoryRouter>,
    );

    await expandPanel(user, 'Financial integrations');
    await expandPanel(user, 'Stripe');
    await user.type(screen.getByLabelText('Restricted API key'), 'rk_test_12345678901234567890');
    await user.click(screen.getByRole('button', { name: 'Connect Stripe' }));

    expect(await screen.findByText('Access required')).toBeInTheDocument();
    expect(screen.getByText('This workspace does not have access to connect Stripe.')).toBeInTheDocument();
    expect(screen.queryByText('Unable to connect Stripe payments')).not.toBeInTheDocument();
  });
});
