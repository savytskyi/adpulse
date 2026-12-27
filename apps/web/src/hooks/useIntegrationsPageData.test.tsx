import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIntegrationsPageData } from './useIntegrationsPageData';
import { INTEGRATION_RECONNECT_WARNINGS_EVENT } from '../lib/integrationReconnectWarnings';
import type { IntegrationItem, TelegramTrackingSettings } from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getIntegrations: vi.fn(),
    getAudienceConnectionsOverview: vi.fn(),
    getAttributionConnectionsOverview: vi.fn(),
    getMessagingIntegrationsOverview: vi.fn(),
    getOrganicSocialConnections: vi.fn(),
    getPaymentConnectionsOverview: vi.fn(),
    getTelegramTrackingSettings: vi.fn(),
    getTelegramTrackedLinks: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

describe('useIntegrationsPageData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValue({ statuses: [], sources: [] });
    adPulseApiMock.getAttributionConnectionsOverview.mockResolvedValue({ statuses: [], apps: [] });
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValue({ providers: [] });
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValue({ statuses: [], connections: [] });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValue({ statuses: [] });
    adPulseApiMock.getTelegramTrackingSettings.mockResolvedValue(null);
    adPulseApiMock.getTelegramTrackedLinks.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads integrations and all optional integration support data together', async () => {
    const integrations: IntegrationItem[] = [
      { platform: 'google', status: 'CONNECTED', accountCount: 2, selectedAccountIds: ['account-1'], accounts: [] },
    ];
    const audienceOverview = { statuses: [{ provider: 'instagram', status: 'CONNECTED' }], sources: [{ id: 'source-1' }] };
    const attributionOverview = { statuses: [{ provider: 'appsflyer', status: 'CONNECTED' }], apps: [{ appId: 'ios-app' }] };
    const messagingOverview = { providers: [{ provider: 'telegram_messaging', status: 'CONNECTED' }] };
    const organicSocialOverview = { statuses: [{ provider: 'x', status: 'CONNECTED' }], connections: [{ id: 'organic-1' }] };
    const paymentOverview = { statuses: [{ provider: 'stripe', status: 'CONNECTED' }] };
    const telegramSettings = { aggregateChats: true, customerBotForwardingSecret: null, defaultSource: 'organic' };
    const telegramLinks = [{ id: 'link-1', url: 'https://t.me/example?start=aps_1' }];

    adPulseApiMock.getIntegrations.mockResolvedValueOnce(integrations);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce(audienceOverview);
    adPulseApiMock.getAttributionConnectionsOverview.mockResolvedValueOnce(attributionOverview);
    adPulseApiMock.getMessagingIntegrationsOverview.mockResolvedValueOnce(messagingOverview);
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValueOnce(organicSocialOverview);
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValueOnce(paymentOverview);
    adPulseApiMock.getTelegramTrackingSettings.mockResolvedValueOnce(telegramSettings);
    adPulseApiMock.getTelegramTrackedLinks.mockResolvedValueOnce(telegramLinks);
    const { result } = renderHook(() => useIntegrationsPageData('token-1'));
    let loadedIntegrations: unknown;

    await act(async () => {
      loadedIntegrations = await result.current.loadIntegrations();
    });

    await waitFor(() => expect(result.current.integrations).toEqual(integrations));
    expect(loadedIntegrations).toEqual(integrations);
    expect(result.current.audienceOverview).toEqual(audienceOverview);
    expect(result.current.attributionOverview).toEqual(attributionOverview);
    expect(result.current.messagingOverview).toEqual(messagingOverview);
    expect(result.current.organicSocialOverview).toEqual(organicSocialOverview);
    expect(result.current.paymentOverview).toEqual(paymentOverview);
    expect(result.current.telegramTrackingSettings).toEqual(telegramSettings);
    expect(result.current.telegramTrackedLinks).toEqual(telegramLinks);
    expect(result.current.audienceOverviewError).toBeNull();
    expect(result.current.attributionOverviewError).toBeNull();
    expect(result.current.messagingOverviewError).toBeNull();
    expect(result.current.organicSocialOverviewError).toBeNull();
    expect(result.current.paymentOverviewError).toBeNull();
    expect(result.current.integrationsLoading).toBe(false);
    expect(adPulseApiMock.getIntegrations).toHaveBeenCalledWith('token-1', undefined);
    expect(adPulseApiMock.getOrganicSocialConnections).toHaveBeenCalledWith('token-1', undefined);
    expect(adPulseApiMock.getTelegramTrackedLinks).toHaveBeenCalledWith('token-1', undefined);
  });

  it('includes the active workspace id when publishing reconnect warnings', async () => {
    const listener = vi.fn();
    window.addEventListener(INTEGRATION_RECONNECT_WARNINGS_EVENT, listener);
    adPulseApiMock.getIntegrations.mockResolvedValueOnce([
      { platform: 'meta', status: 'RECONNECT_REQUIRED', accountCount: 1, selectedAccountIds: [], accounts: [] },
    ]);
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValueOnce({
      statuses: [{
        provider: 'threads',
        label: 'Threads',
        status: 'RECONNECT_REQUIRED',
        isConfigured: true,
        connectedAccountCount: 1,
        lastSyncedAt: null,
        requiredScopes: [],
      }],
      connections: [],
    });
    const { result } = renderHook(() => useIntegrationsPageData('token-1', 'workspace-1'));

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(adPulseApiMock.getIntegrations).toHaveBeenCalledWith('token-1', 'workspace-1');
    expect(adPulseApiMock.getPaymentConnectionsOverview).toHaveBeenCalledWith('token-1', 'workspace-1');
    expect(adPulseApiMock.getOrganicSocialConnections).toHaveBeenCalledWith('token-1', 'workspace-1');
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({
      detail: expect.objectContaining({
        workspaceId: 'workspace-1',
        warnings: [
          expect.objectContaining({ provider: 'meta' }),
          expect.objectContaining({ category: 'audience', provider: 'threads' }),
        ],
      }),
    }));

    window.removeEventListener(INTEGRATION_RECONNECT_WARNINGS_EVENT, listener);
  });

  it('keeps the core integration list usable when optional support requests fail', async () => {
    const integrations: IntegrationItem[] = [
      { platform: 'meta', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
    ];
    const audienceError = new Error('Audience service unavailable');
    const paymentError = new Error('Payment service unavailable');
    const messagingError = new Error('Messaging service unavailable');
    const organicSocialError = new Error('Organic social unavailable');
    const telegramSettingsError = new Error('Telegram settings unavailable');

    adPulseApiMock.getIntegrations.mockResolvedValueOnce(integrations);
    adPulseApiMock.getAudienceConnectionsOverview.mockRejectedValueOnce(audienceError);
    adPulseApiMock.getAttributionConnectionsOverview.mockRejectedValueOnce('bad attribution response');
    adPulseApiMock.getMessagingIntegrationsOverview.mockRejectedValueOnce(messagingError);
    adPulseApiMock.getOrganicSocialConnections.mockRejectedValueOnce(organicSocialError);
    adPulseApiMock.getPaymentConnectionsOverview.mockRejectedValueOnce(paymentError);
    adPulseApiMock.getTelegramTrackingSettings.mockRejectedValueOnce(telegramSettingsError);
    adPulseApiMock.getTelegramTrackedLinks.mockRejectedValueOnce('bad telegram links response');
    const { result } = renderHook(() => useIntegrationsPageData('token-1'));
    let loadedIntegrations: unknown;

    await act(async () => {
      loadedIntegrations = await result.current.loadIntegrations();
    });

    await waitFor(() => expect(result.current.integrations).toEqual(integrations));
    expect(loadedIntegrations).toEqual(integrations);
    expect(result.current.audienceOverview).toBeNull();
    expect(result.current.attributionOverview).toBeNull();
    expect(result.current.messagingOverview).toBeNull();
    expect(result.current.organicSocialOverview).toBeNull();
    expect(result.current.paymentOverview).toBeNull();
    expect(result.current.telegramTrackingSettings).toBeNull();
    expect(result.current.telegramTrackedLinks).toEqual([]);
    expect(result.current.audienceOverviewError).toBe('Audience service unavailable');
    expect(result.current.attributionOverviewError).toBe('Unable to load attribution connections');
    expect(result.current.messagingOverviewError).toBe('Messaging service unavailable');
    expect(result.current.organicSocialOverviewError).toBe('Organic social unavailable');
    expect(result.current.paymentOverviewError).toBe('Payment service unavailable');
    expect(result.current.integrationsLoading).toBe(false);
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(audienceError, { area: 'audience_connections_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('bad attribution response', { area: 'attribution_connections_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(messagingError, { area: 'messaging_connections_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(organicSocialError, { area: 'organic_social_connections_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(paymentError, { area: 'payment_connections_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(telegramSettingsError, { area: 'telegram_tracking_settings_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('bad telegram links response', { area: 'telegram_tracked_links_load' });
  });

  it('clears stale messaging overview data when the messaging support request fails later', async () => {
    const integrations: IntegrationItem[] = [
      { platform: 'meta', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
    ];
    const messagingOverview = { providers: [{ provider: 'telegram_messaging', status: 'CONNECTED' }] };
    const messagingError = new Error('Messaging unavailable');
    adPulseApiMock.getIntegrations.mockResolvedValue(integrations);
    adPulseApiMock.getMessagingIntegrationsOverview
      .mockResolvedValueOnce(messagingOverview)
      .mockRejectedValueOnce(messagingError);
    const { result } = renderHook(() => useIntegrationsPageData('token-1'));

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(result.current.messagingOverview).toEqual(messagingOverview);

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(result.current.messagingOverview).toBeNull();
    expect(result.current.messagingOverviewError).toBe('Messaging unavailable');
  });

  it('preserves a just-revealed Telegram forwarding secret across the follow-up settings reload', async () => {
    const integrations: IntegrationItem[] = [
      { platform: 'meta', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
    ];
    const settingsWithSecret: TelegramTrackingSettings = {
      provider: 'telegram',
      customerBotUsername: 'workspace_growth_bot',
      customerBotForwardingStatus: 'configured',
      customerBotConfiguredAt: '2026-04-12T08:00:00.000Z',
      customerBotForwardingUrl: 'https://api.example.test/api/integrations/telegram/customer-bot/webhook/workspace-key',
      customerBotForwardingSecret: 'secret-123',
      channelTrackerBotUsername: 'adpulse_tracker_bot',
      channels: [],
    };
    const settingsWithoutSecret = {
      ...settingsWithSecret,
      customerBotForwardingSecret: null,
    };
    adPulseApiMock.getIntegrations.mockResolvedValue(integrations);
    adPulseApiMock.getTelegramTrackingSettings.mockResolvedValueOnce(settingsWithoutSecret);
    const { result } = renderHook(() => useIntegrationsPageData('token-1'));

    act(() => {
      result.current.applyTelegramTrackingSettings(settingsWithSecret);
    });

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(result.current.telegramTrackingSettings?.customerBotForwardingSecret).toBe('secret-123');
  });

  it('clears loaded integration support data immediately when loading a different workspace', async () => {
    const workspaceBLoad = deferred<IntegrationItem[]>();
    const workspaceAIntegrations: IntegrationItem[] = [
      { platform: 'meta', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['account-a'], accounts: [] },
    ];
    const workspaceBIntegrations: IntegrationItem[] = [
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['account-b'], accounts: [] },
    ];
    adPulseApiMock.getIntegrations
      .mockResolvedValueOnce(workspaceAIntegrations)
      .mockReturnValueOnce(workspaceBLoad.promise);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce({ statuses: [{ provider: 'instagram', status: 'CONNECTED' }], sources: [] });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValueOnce({ statuses: [{ provider: 'stripe', status: 'CONNECTED' }] });
    const { result } = renderHook(() => useIntegrationsPageData('token-1', 'workspace-a'));

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(result.current.integrations).toEqual(workspaceAIntegrations);
    expect(result.current.audienceOverview).not.toBeNull();
    expect(result.current.paymentOverview).not.toBeNull();

    let workspaceBRequest!: Promise<IntegrationItem[]>;
    act(() => {
      workspaceBRequest = result.current.loadIntegrations({ workspaceId: 'workspace-b' });
    });

    expect(result.current.integrations).toEqual([]);
    expect(result.current.audienceOverview).toBeNull();
    expect(result.current.organicSocialOverview).toBeNull();
    expect(result.current.paymentOverview).toBeNull();
    expect(result.current.telegramTrackedLinks).toEqual([]);

    await act(async () => {
      workspaceBLoad.resolve(workspaceBIntegrations);
      await workspaceBRequest;
    });

    expect(result.current.integrations).toEqual(workspaceBIntegrations);
  });

  it('clears stale optional support data when those support requests fail later', async () => {
    const integrations: IntegrationItem[] = [
      { platform: 'meta', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
    ];
    const audienceOverview = { statuses: [{ provider: 'instagram', status: 'CONNECTED' }], sources: [{ id: 'source-1' }] };
    const paymentOverview = { statuses: [{ provider: 'stripe', status: 'CONNECTED' }] };
    const telegramSettings: TelegramTrackingSettings = {
      provider: 'telegram',
      customerBotUsername: 'workspace_growth_bot',
      customerBotForwardingStatus: 'configured',
      customerBotConfiguredAt: '2026-04-12T08:00:00.000Z',
      customerBotForwardingUrl: 'https://api.example.test/api/integrations/telegram/customer-bot/webhook/workspace-key',
      customerBotForwardingSecret: null,
      channelTrackerBotUsername: 'adpulse_tracker_bot',
      channels: [],
    };
    adPulseApiMock.getIntegrations.mockResolvedValue(integrations);
    adPulseApiMock.getAudienceConnectionsOverview
      .mockResolvedValueOnce(audienceOverview)
      .mockRejectedValueOnce(new Error('Audience unavailable'));
    adPulseApiMock.getPaymentConnectionsOverview
      .mockResolvedValueOnce(paymentOverview)
      .mockRejectedValueOnce(new Error('Payments unavailable'));
    adPulseApiMock.getTelegramTrackingSettings
      .mockResolvedValueOnce(telegramSettings)
      .mockRejectedValueOnce(new Error('Telegram unavailable'));
    adPulseApiMock.getTelegramTrackedLinks
      .mockResolvedValueOnce([{ id: 'link-1' }])
      .mockRejectedValueOnce(new Error('Links unavailable'));
    const { result } = renderHook(() => useIntegrationsPageData('token-1'));

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(result.current.audienceOverview).toEqual(audienceOverview);
    expect(result.current.paymentOverview).toEqual(paymentOverview);
    expect(result.current.telegramTrackingSettings).toEqual(telegramSettings);
    expect(result.current.telegramTrackedLinks).toEqual([{ id: 'link-1' }]);

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(result.current.audienceOverview).toBeNull();
    expect(result.current.paymentOverview).toBeNull();
    expect(result.current.telegramTrackingSettings).toBeNull();
    expect(result.current.telegramTrackedLinks).toEqual([]);
  });

  it('does not commit optional data when the primary integrations request fails', async () => {
    const loadError = new Error('Integrations unavailable');
    const audienceOverview = { statuses: [{ provider: 'instagram', status: 'CONNECTED' }], sources: [{ id: 'source-1' }] };
    let rejectedError: unknown;

    adPulseApiMock.getIntegrations.mockRejectedValueOnce(loadError);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce(audienceOverview);
    const { result } = renderHook(() => useIntegrationsPageData('token-1'));

    await act(async () => {
      try {
        await result.current.loadIntegrations();
      } catch (error) {
        rejectedError = error;
      }
    });

    expect(rejectedError).toBe(loadError);
    expect(result.current.integrations).toEqual([]);
    expect(result.current.audienceOverview).toBeNull();
    expect(result.current.integrationsLoading).toBe(false);
    expect(captureFrontendExceptionMock).not.toHaveBeenCalled();
  });

  it('keeps stale load results from replacing newer integration data', async () => {
    const firstLoad = deferred<IntegrationItem[]>();
    const secondLoad = deferred<IntegrationItem[]>();
    const staleIntegrations: IntegrationItem[] = [
      { platform: 'google', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
    ];
    const freshIntegrations: IntegrationItem[] = [
      { platform: 'google', status: 'CONNECTED', accountCount: 2, selectedAccountIds: [], accounts: [] },
    ];

    adPulseApiMock.getIntegrations
      .mockReturnValueOnce(firstLoad.promise)
      .mockReturnValueOnce(secondLoad.promise);

    const { result } = renderHook(() => useIntegrationsPageData('token-1'));

    let firstRequest!: Promise<IntegrationItem[]>;
    let secondRequest!: Promise<IntegrationItem[]>;
    act(() => {
      firstRequest = result.current.loadIntegrations();
      secondRequest = result.current.loadIntegrations();
    });

    await act(async () => {
      secondLoad.resolve(freshIntegrations);
      await secondRequest;
    });

    await waitFor(() => {
      expect(result.current.integrations).toEqual(freshIntegrations);
      expect(result.current.integrationsLoading).toBe(false);
    });

    await act(async () => {
      firstLoad.resolve(staleIntegrations);
      await firstRequest;
    });

    expect(result.current.integrations).toEqual(freshIntegrations);
    expect(result.current.integrationsLoading).toBe(false);
  });

  it('does not commit an active workspace load after the active workspace changes', async () => {
    const workspaceALoad = deferred<IntegrationItem[]>();
    const workspaceAIntegrations: IntegrationItem[] = [
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['account-a'], accounts: [] },
    ];
    const workspaceBIntegrations: IntegrationItem[] = [
      { platform: 'meta', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['account-b'], accounts: [] },
    ];

    adPulseApiMock.getIntegrations
      .mockReturnValueOnce(workspaceALoad.promise)
      .mockResolvedValueOnce(workspaceBIntegrations);

    const { result, rerender } = renderHook(
      ({ workspaceId }: { workspaceId: string }) => useIntegrationsPageData('token-1', workspaceId),
      { initialProps: { workspaceId: 'workspace-a' } },
    );

    let workspaceARequest!: Promise<IntegrationItem[]>;
    act(() => {
      workspaceARequest = result.current.loadIntegrations();
    });

    rerender({ workspaceId: 'workspace-b' });

    await act(async () => {
      workspaceALoad.resolve(workspaceAIntegrations);
      await workspaceARequest;
    });

    expect(result.current.integrations).toEqual([]);
    expect(result.current.integrationsLoading).toBe(true);

    await act(async () => {
      await result.current.loadIntegrations();
    });

    expect(adPulseApiMock.getIntegrations).toHaveBeenNthCalledWith(1, 'token-1', 'workspace-a');
    expect(adPulseApiMock.getIntegrations).toHaveBeenNthCalledWith(2, 'token-1', 'workspace-b');
    expect(result.current.integrations).toEqual(workspaceBIntegrations);
    expect(result.current.integrationsLoading).toBe(false);
  });
});
