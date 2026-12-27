import { useRef, useState } from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIntegrationActions } from './useIntegrationActions';
import { readIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import type {
  AppleIapConnectionInput,
  AttributionConnectionInput,
  GooglePlayConnectionInput,
  PaymentProvider,
  WayForPayConnectionInput,
} from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock, trackEventMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    startIntegration: vi.fn(),
    startInstagramConnection: vi.fn(),
    startFacebookPagesConnection: vi.fn(),
    startSlackConnection: vi.fn(),
    startDiscordConnection: vi.fn(),
    startYouTubeConnection: vi.fn(),
    disconnectIntegration: vi.fn(),
    disconnectInstagram: vi.fn(),
    disconnectFacebookPages: vi.fn(),
    disconnectSlack: vi.fn(),
    disconnectDiscord: vi.fn(),
    disconnectYouTube: vi.fn(),
    syncIntegrationAccounts: vi.fn(),
    syncFacebookPages: vi.fn(),
    syncInstagram: vi.fn(),
    syncSlack: vi.fn(),
    syncDiscord: vi.fn(),
    syncYouTube: vi.fn(),
    selectIntegrationAccounts: vi.fn(),
    selectFacebookPages: vi.fn(),
    selectInstagramSources: vi.fn(),
    selectSlackChannels: vi.fn(),
    selectDiscordServers: vi.fn(),
    selectYouTubeChannels: vi.fn(),
    connectAttributionProvider: vi.fn(),
    syncAttributionProvider: vi.fn(),
    disconnectAttributionProvider: vi.fn(),
    connectStripePayments: vi.fn(),
    syncStripePayments: vi.fn(),
    disconnectStripePayments: vi.fn(),
    connectAppleIapPayments: vi.fn(),
    disconnectAppleIapPayments: vi.fn(),
    connectGooglePlayPayments: vi.fn(),
    disconnectGooglePlayPayments: vi.fn(),
    connectWayForPayPayments: vi.fn(),
    syncWayForPayPayments: vi.fn(),
    disconnectWayForPayPayments: vi.fn(),
    connectPaddlePayments: vi.fn(),
    syncPaddlePayments: vi.fn(),
    disconnectPaddlePayments: vi.fn(),
    startShopifyPayments: vi.fn(),
    syncShopifyPayments: vi.fn(),
    disconnectShopifyPayments: vi.fn(),
    startOrganicSocialConnection: vi.fn(),
    syncOrganicSocialConnection: vi.fn(),
    disconnectOrganicSocialConnection: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
  trackEventMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
  trackEvent: trackEventMock,
}));

function useTestIntegrationActions(token: string | null = 'token-1', workspaceId: string | null = null) {
  const [activeAttributionProvider, setActiveAttributionProvider] = useState<string | null>(null);
  const [activePaymentProvider, setActivePaymentProvider] = useState<PaymentProvider | null>(null);
  const [activePlatformSync, setActivePlatformSync] = useState<{ platform: string; message: string } | null>(null);
  const [connectionSummary, setConnectionSummary] = useState<{ platform: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accessPromptPlatform, setAccessPromptPlatform] = useState<string | null>(null);
  const loadIntegrationsRef = useRef(vi.fn().mockResolvedValue([]));
  const loadIntegrations = loadIntegrationsRef.current;
  const actions = useIntegrationActions({
    token,
    workspaceId,
    loadIntegrations,
    setActiveAttributionProvider,
    setActivePaymentProvider,
    setActivePlatformSync,
    setConnectionSummary,
    setError,
    setAccessPromptPlatform,
  });

  return {
    ...actions,
    activeAttributionProvider,
    activePaymentProvider,
    activePlatformSync,
    connectionSummary,
    error,
    loadIntegrations,
    accessPromptPlatform,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, reject, resolve };
}

describe('useIntegrationActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('starts a generic OAuth connection with the frontend callback and skips stale reloads before redirecting', async () => {
    adPulseApiMock.startIntegration.mockResolvedValueOnce({ mode: 'oauth', authUrl: '#google-oauth', state: 'state-google' });
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-original'));

    await act(async () => {
      await result.current.handleConnect('google');
    });

    expect(adPulseApiMock.startIntegration).toHaveBeenCalledWith(
      'token-1',
      'google',
      `${window.location.origin}/app/integrations?platform=google`,
    );
    expect(trackEventMock).toHaveBeenCalledWith('integration_connect_started', { platform: 'google', mode: 'oauth' });
    expect(readIntegrationOAuthWorkspace('google')).toBe('workspace-original');
    expect(window.location.hash).toBe('#google-oauth');
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(result.current.accessPromptPlatform).toBeNull();
  });

  it('does not redirect or store OAuth workspace hints when the workspace changes before start completes', async () => {
    const startRequest = createDeferred<{ mode: 'oauth'; authUrl: string; state: string }>();
    adPulseApiMock.startIntegration.mockReturnValueOnce(startRequest.promise);
    const { result, rerender } = renderHook(
      ({ workspaceId }: { workspaceId: string | null }) => useTestIntegrationActions('token-1', workspaceId),
      { initialProps: { workspaceId: 'workspace-original' } },
    );
    let connectAction: Promise<void> | undefined;

    await act(async () => {
      connectAction = result.current.handleConnect('google');
    });

    await act(async () => {
      rerender({ workspaceId: 'workspace-next' });
    });

    await act(async () => {
      startRequest.resolve({ mode: 'oauth', authUrl: '#google-oauth', state: 'state-google' });
      await connectAction;
    });

    expect(readIntegrationOAuthWorkspace('google')).toBeNull();
    expect(window.location.hash).toBe('');
    expect(trackEventMock).not.toHaveBeenCalledWith('integration_connect_started', expect.anything());
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
  });

  it('starts organic social OAuth with namespaced workspace state', async () => {
    adPulseApiMock.startOrganicSocialConnection.mockResolvedValueOnce({ mode: 'oauth', authUrl: '#x-organic-oauth', state: 'state-x' });
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-original'));

    await act(async () => {
      await result.current.handleOrganicSocialConnect('x');
    });

    expect(adPulseApiMock.startOrganicSocialConnection).toHaveBeenCalledWith('token-1', 'x', 'workspace-original');
    expect(trackEventMock).toHaveBeenCalledWith('organic_social_connect_started', { provider: 'x', mode: 'oauth' });
    expect(readIntegrationOAuthWorkspace('organic-social:x', 'state-x')).toBe('workspace-original');
    expect(window.location.hash).toBe('#x-organic-oauth');
  });

  it('skips manual X organic social sync because scheduled snapshots are used', async () => {
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-1'));

    await act(async () => {
      await result.current.handleOrganicSocialSync('x', 30);
    });

    expect(adPulseApiMock.syncOrganicSocialConnection).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('organic_social_manual_sync_skipped', { provider: 'x', reason: 'scheduled_x_sync_only' });
    expect(result.current.connectionSummary).toEqual({
      platform: 'x',
      message: 'X audience metrics sync automatically every 6 hours for Pro workspaces. Reports use the latest stored snapshots.',
    });
  });

  it('syncs and disconnects organic social providers with workspace-scoped reloads', async () => {
    adPulseApiMock.syncOrganicSocialConnection.mockResolvedValueOnce({
      provider: 'reddit',
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      syncedAccountCount: 1,
      syncedDays: 12,
      failedAccountCount: 0,
    });
    adPulseApiMock.disconnectOrganicSocialConnection.mockResolvedValueOnce({ statuses: [], connections: [] });
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-1'));

    await act(async () => {
      await result.current.handleOrganicSocialSync('reddit', 30);
      await result.current.handleOrganicSocialDisconnect('reddit');
    });

    expect(adPulseApiMock.syncOrganicSocialConnection).toHaveBeenCalledWith('token-1', 'reddit', 30, 'workspace-1');
    expect(adPulseApiMock.disconnectOrganicSocialConnection).toHaveBeenCalledWith('token-1', 'reddit', 'workspace-1');
    expect(trackEventMock).toHaveBeenCalledWith('organic_social_synced', { provider: 'reddit', days: 30, syncedAccountCount: 1, syncedDays: 12 });
    expect(trackEventMock).toHaveBeenCalledWith('organic_social_disconnected', { provider: 'reddit' });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(1, { showLoading: false, workspaceId: 'workspace-1' });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(2, { showLoading: false, workspaceId: 'workspace-1' });
  });

  it('surfaces partial organic social sync failures in the completion summary', async () => {
    adPulseApiMock.syncOrganicSocialConnection.mockResolvedValueOnce({
      provider: 'facebook_page',
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      syncedAccountCount: 2,
      syncedDays: 60,
      failedAccountCount: 1,
    });
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-1'));

    await act(async () => {
      await result.current.handleOrganicSocialSync('facebook_page', 30);
    });

    expect(result.current.connectionSummary).toEqual({
      platform: 'facebook-pages',
      message: 'Facebook Pages audience channel synced for 2026-04-01 to 2026-04-30; 1 account could not be refreshed.',
    });
  });

  it('rejects unsupported generic integration platforms before building callback URLs', async () => {
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleConnect('meta/../google');
    });

    expect(adPulseApiMock.startIntegration).not.toHaveBeenCalled();
    expect(result.current.error).toBe('Unsupported integration platform');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'integration_connect_start', platform: 'meta/../google' }),
    );
  });

  it('returns early without side effects when an auth token is not available', async () => {
    const { result } = renderHook(() => useTestIntegrationActions(null));

    await act(async () => {
      await result.current.handleConnect('google');
      await result.current.handleStripePaymentsSync();
    });

    expect(adPulseApiMock.startIntegration).not.toHaveBeenCalled();
    expect(adPulseApiMock.syncStripePayments).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalled();
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
  });

  it('sets the access prompt instead of a generic error when the workspace has no access', async () => {
    adPulseApiMock.startIntegration.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleConnect('google');
    });

    expect(result.current.accessPromptPlatform).toBe('google');
    expect(result.current.error).toBeNull();
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalled();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'integration_connect_start', platform: 'google' }),
    );
  });

  it('clears the active platform sync state when account sync fails', async () => {
    adPulseApiMock.syncIntegrationAccounts.mockRejectedValueOnce(new Error('Sync failed'));
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleSync('google');
    });

    expect(result.current.activePlatformSync).toBeNull();
    expect(result.current.error).toBe('Sync failed');
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'integration_sync_accounts', platform: 'google' }),
    );
  });

  it('does not let an older account sync clear a newer platform sync state', async () => {
    const googleSync = createDeferred<void>();
    const tiktokSync = createDeferred<void>();
    adPulseApiMock.syncIntegrationAccounts
      .mockReturnValueOnce(googleSync.promise)
      .mockReturnValueOnce(tiktokSync.promise);
    const { result } = renderHook(() => useTestIntegrationActions());
    let googleAction: Promise<void> | undefined;
    let tiktokAction: Promise<void> | undefined;

    await act(async () => {
      googleAction = result.current.handleSync('google');
    });
    expect(result.current.activePlatformSync).toEqual({
      platform: 'google',
      message: 'Refreshing Google accounts...',
    });

    await act(async () => {
      tiktokAction = result.current.handleSync('tiktok');
    });
    expect(result.current.activePlatformSync).toEqual({
      platform: 'tiktok',
      message: 'Refreshing TikTok accounts...',
    });

    await act(async () => {
      googleSync.resolve(undefined);
      await googleAction;
    });

    expect(result.current.activePlatformSync).toEqual({
      platform: 'tiktok',
      message: 'Refreshing TikTok accounts...',
    });

    await act(async () => {
      tiktokSync.resolve(undefined);
      await tiktokAction;
    });

    expect(result.current.activePlatformSync).toBeNull();
    expect(trackEventMock).toHaveBeenCalledWith('integration_accounts_synced', { platform: 'google' });
    expect(trackEventMock).toHaveBeenCalledWith('integration_accounts_synced', { platform: 'tiktok' });
    expect(result.current.loadIntegrations).toHaveBeenCalledTimes(2);
  });

  it('ignores account sync completion after switching workspaces', async () => {
    const syncRequest = createDeferred<void>();
    adPulseApiMock.syncIntegrationAccounts.mockReturnValueOnce(syncRequest.promise);
    const { result, rerender } = renderHook(
      ({ workspaceId }: { workspaceId: string | null }) => useTestIntegrationActions('token-1', workspaceId),
      { initialProps: { workspaceId: 'workspace-original' } },
    );
    let syncAction: Promise<void> | undefined;

    await act(async () => {
      syncAction = result.current.handleSync('google');
    });
    expect(result.current.activePlatformSync).toEqual({
      platform: 'google',
      message: 'Refreshing Google accounts...',
    });

    await act(async () => {
      rerender({ workspaceId: 'workspace-next' });
    });
    expect(result.current.activePlatformSync).toBeNull();

    await act(async () => {
      syncRequest.resolve(undefined);
      await syncAction;
    });

    expect(result.current.connectionSummary).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalledWith('integration_accounts_synced', expect.anything());
  });

  it('syncs Slack audience sources through the Slack endpoint', async () => {
    const slackSync = createDeferred<void>();
    adPulseApiMock.syncSlack.mockReturnValueOnce(slackSync.promise);
    const { result } = renderHook(() => useTestIntegrationActions());
    let syncAction: Promise<void> | undefined;

    await act(async () => {
      syncAction = result.current.handleAudienceSync('slack', 30);
    });

    expect(result.current.activePlatformSync).toEqual({
      platform: 'slack',
      message: 'Refreshing Slack channels and selected channel sizes...',
    });

    await act(async () => {
      slackSync.resolve(undefined);
      await syncAction;
    });

    expect(adPulseApiMock.syncSlack).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.syncInstagram).not.toHaveBeenCalled();
    expect(result.current.connectionSummary).toEqual(expect.objectContaining({
      platform: 'slack',
      message: 'Slack channels refreshed. Selected channel sizes were updated.',
    }));
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('syncs Instagram audience history through the Instagram endpoint', async () => {
    adPulseApiMock.syncInstagram.mockResolvedValueOnce({ provider: 'instagram', status: 'CONNECTED' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAudienceSync('instagram', 30);
    });

    expect(adPulseApiMock.syncInstagram).toHaveBeenCalledWith('token-1', 30);
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_synced', { platform: 'instagram', days: 30 });
    expect(result.current.connectionSummary).toEqual({
      platform: 'instagram',
      message: 'Instagram audience history and channel metrics synced for the last 30 days.',
    });
    expect(result.current.activePlatformSync).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith();
  });

  it('uses a safe fallback message when audience source selection fails with a non-Error value', async () => {
    adPulseApiMock.selectInstagramSources.mockRejectedValueOnce('source selection timeout');
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAudienceSelect('instagram', ['source-1']);
    });

    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('source selection timeout', {
      area: 'audience_select_sources',
      platform: 'instagram',
      selectedCount: 1,
    });
    expect(result.current.error).toBe('Unable to update selected Instagram sources');
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalledWith('audience_sources_selected', expect.anything());
  });

  it('selects Slack channels through the Slack endpoint', async () => {
    adPulseApiMock.selectSlackChannels.mockResolvedValueOnce({ statuses: [], sources: [] });
    const { result } = renderHook(() => useTestIntegrationActions());
    let saveResult: Awaited<ReturnType<typeof result.current.handleAudienceSelect>> | undefined;

    await act(async () => {
      saveResult = await result.current.handleAudienceSelect('slack', ['channel-1', 'channel-2']);
    });

    expect(saveResult).toEqual({ saved: true, refreshed: true });
    expect(adPulseApiMock.selectSlackChannels).toHaveBeenCalledWith('token-1', ['channel-1', 'channel-2']);
    expect(adPulseApiMock.selectInstagramSources).not.toHaveBeenCalled();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith({ showLoading: false });
  });

  it('reports saved audience selections when only the refresh fails', async () => {
    adPulseApiMock.selectFacebookPages.mockResolvedValueOnce({ statuses: [], sources: [] });
    const { result } = renderHook(() => useTestIntegrationActions());
    result.current.loadIntegrations.mockRejectedValueOnce(new Error('Audience refresh failed'));
    let saveResult: Awaited<ReturnType<typeof result.current.handleAudienceSelect>> | undefined;

    await act(async () => {
      saveResult = await result.current.handleAudienceSelect('facebook-pages', ['page-1']);
    });

    expect(saveResult).toEqual({ saved: true, refreshed: false });
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_selected', { platform: 'facebook-pages', selectedCount: 1 });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'audience_select_sources_refresh', platform: 'facebook-pages', selectedCount: 1 }),
    );
    expect(result.current.error).toBe('Audience refresh failed');
  });

  it('syncs Meta-managed organic social metrics after selecting Meta audience sources', async () => {
    adPulseApiMock.selectFacebookPages.mockResolvedValueOnce({ statuses: [], sources: [] });
    adPulseApiMock.syncOrganicSocialConnection.mockResolvedValueOnce({
      provider: 'facebook_page',
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 1,
    });
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-1'));
    let saveResult: Awaited<ReturnType<typeof result.current.handleAudienceSelect>> | undefined;

    await act(async () => {
      saveResult = await result.current.handleAudienceSelect('facebook-pages', ['page-1']);
    });

    expect(saveResult).toEqual({ saved: true, refreshed: true });
    expect(adPulseApiMock.selectFacebookPages).toHaveBeenCalledWith('token-1', ['page-1'], 'workspace-1');
    expect(adPulseApiMock.syncOrganicSocialConnection).toHaveBeenCalledWith('token-1', 'facebook_page', 30, 'workspace-1');
    expect(trackEventMock).toHaveBeenCalledWith('organic_social_synced_after_audience_selection', {
      provider: 'facebook_page',
      selectedCount: 1,
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 1,
    });
    expect(result.current.connectionSummary).toEqual({
      platform: 'facebook-pages',
      message: 'Facebook Pages sources were selected and recent audience channel metrics synced, but 1 account could not be refreshed.',
    });
    expect(result.current.error).toBeNull();
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('keeps Meta audience source selection saved when the organic social backfill fails', async () => {
    const syncError = new Error('Meta organic insight permission missing');
    adPulseApiMock.selectInstagramSources.mockResolvedValueOnce({ statuses: [], sources: [] });
    adPulseApiMock.syncOrganicSocialConnection.mockRejectedValueOnce(syncError);
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-1'));
    let saveResult: Awaited<ReturnType<typeof result.current.handleAudienceSelect>> | undefined;

    await act(async () => {
      saveResult = await result.current.handleAudienceSelect('instagram', ['ig-1']);
    });

    expect(saveResult).toEqual({ saved: true, refreshed: true });
    expect(adPulseApiMock.selectInstagramSources).toHaveBeenCalledWith('token-1', ['ig-1'], 'workspace-1');
    expect(adPulseApiMock.syncOrganicSocialConnection).toHaveBeenCalledWith('token-1', 'instagram', 30, 'workspace-1');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(syncError, {
      area: 'meta_organic_social_initial_sync_after_audience_selection',
      provider: 'instagram',
      platform: 'instagram',
      selectedCount: 1,
    });
    expect(result.current.connectionSummary).toEqual({
      platform: 'instagram',
      message: 'Instagram sources were selected, but recent audience channel metrics could not sync yet: Meta organic insight permission missing.',
    });
    expect(result.current.error).toBeNull();
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('disconnects Slack audience sources through the Slack endpoint and refreshes state', async () => {
    adPulseApiMock.disconnectSlack.mockResolvedValueOnce({ statuses: [], sources: [] });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleDisconnect('slack');
    });

    expect(adPulseApiMock.disconnectSlack).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.disconnectIntegration).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('integration_disconnected', { platform: 'slack' });
    expect(result.current.loadIntegrations).toHaveBeenCalledWith();
  });

  it('surfaces ad account selection failures without reloading stale integration data', async () => {
    adPulseApiMock.selectIntegrationAccounts.mockRejectedValueOnce(new Error('Selection failed'));
    const { result } = renderHook(() => useTestIntegrationActions());
    let saveResult: Awaited<ReturnType<typeof result.current.handleSelect>> | undefined;

    await act(async () => {
      saveResult = await result.current.handleSelect('google', ['account-1', 'account-2']);
    });

    expect(saveResult).toEqual({ saved: false, refreshed: false });
    expect(adPulseApiMock.selectIntegrationAccounts).toHaveBeenCalledWith('token-1', 'google', ['account-1', 'account-2']);
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'integration_select_accounts', platform: 'google', selectedCount: 2 }),
    );
    expect(result.current.error).toBe('Selection failed');
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalledWith('integration_accounts_selected', expect.anything());
  });

  it('reports saved ad-account selections when only the refresh fails', async () => {
    adPulseApiMock.selectIntegrationAccounts.mockResolvedValueOnce([]);
    const { result } = renderHook(() => useTestIntegrationActions());
    result.current.loadIntegrations.mockRejectedValueOnce(new Error('Refresh failed'));
    let saveResult: Awaited<ReturnType<typeof result.current.handleSelect>> | undefined;

    await act(async () => {
      saveResult = await result.current.handleSelect('google', ['account-1']);
    });

    expect(saveResult).toEqual({ saved: true, refreshed: false });
    expect(trackEventMock).toHaveBeenCalledWith('integration_accounts_selected', { platform: 'google', selectedCount: 1 });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'integration_select_accounts_refresh', platform: 'google', selectedCount: 1 }),
    );
    expect(result.current.error).toBe('Refresh failed');
  });

  it('syncs AppsFlyer attribution and reports imported event and cohort counts', async () => {
    adPulseApiMock.syncAttributionProvider.mockResolvedValueOnce({
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      importedEvents: 25,
      importedCohorts: 7,
    });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAppsFlyerSync();
    });

    expect(adPulseApiMock.syncAttributionProvider).toHaveBeenCalledWith('token-1', 'appsflyer');
    expect(trackEventMock).toHaveBeenCalledWith('attribution_provider_synced', {
      provider: 'appsflyer',
      importedEvents: 25,
      importedCohorts: 7,
    });
    expect(result.current.connectionSummary).toEqual({
      platform: 'appsflyer',
      message: 'AppsFlyer synced for 2026-04-01 to 2026-04-30. Imported 25 events and 7 cohort rows.',
    });
    expect(result.current.activeAttributionProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith({ showLoading: false });
  });

  it('connects AppsFlyer attribution with app-count telemetry and a quiet integration refresh', async () => {
    const input = {
      accountName: 'Mobile growth workspace',
      apiToken: 'af-token',
      webhookSecret: 'af-webhook-secret',
      apps: [
        {
          externalAppId: 'ios-app-1',
          name: 'iOS App',
          appPlatform: 'ios',
          bundleId: 'com.example.ios',
          appStoreId: '123456789',
          isSelected: true,
        },
        {
          externalAppId: 'android-app-1',
          name: 'Android App',
          appPlatform: 'android',
          bundleId: 'com.example.android',
          isSelected: false,
        },
      ],
    } satisfies AttributionConnectionInput;
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAppsFlyerConnect(input);
    });

    expect(adPulseApiMock.connectAttributionProvider).toHaveBeenCalledWith('token-1', 'appsflyer', input);
    expect(trackEventMock).toHaveBeenCalledWith('attribution_provider_connected', { provider: 'appsflyer', appCount: 2 });
    expect(result.current.connectionSummary).toEqual({
      platform: 'appsflyer',
      message: 'AppsFlyer is connected. Run a sync to backfill recent installs, purchases, and cohort data.',
    });
    expect(result.current.activeAttributionProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith({ showLoading: false });
  });

  it('disconnects AppsFlyer attribution and refreshes integrations without the full loading state', async () => {
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAppsFlyerDisconnect();
    });

    expect(adPulseApiMock.disconnectAttributionProvider).toHaveBeenCalledWith('token-1', 'appsflyer');
    expect(trackEventMock).toHaveBeenCalledWith('attribution_provider_disconnected', { provider: 'appsflyer' });
    expect(result.current.activeAttributionProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith({ showLoading: false });
  });

  it('connects Paddle payments and clears the active payment state', async () => {
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handlePaddlePaymentsConnect({
        apiKey: 'pdl_sandbox_1234567890',
        webhookSecret: 'paddle-webhook-secret',
        environment: 'sandbox',
      });
    });

    expect(adPulseApiMock.connectPaddlePayments).toHaveBeenCalledWith('token-1', {
      apiKey: 'pdl_sandbox_1234567890',
      webhookSecret: 'paddle-webhook-secret',
      environment: 'sandbox',
    });
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_connected', { provider: 'paddle', environment: 'sandbox' });
    expect(result.current.connectionSummary).toEqual(expect.objectContaining({ platform: 'paddle' }));
    expect(result.current.activePaymentProvider).toBeNull();
  });

  it('connects mobile store and WayForPay payment providers with provider-specific summaries', async () => {
    const appleInput = {
      appName: 'Example iOS',
      bundleId: 'com.example.ios',
      appAppleId: '123456789',
      issuerId: 'issuer-1',
      keyId: 'key-1',
      privateKey: 'private-key',
      webhookSecret: 'apple-webhook-secret',
      environment: 'production',
    } satisfies AppleIapConnectionInput;
    const googleInput = {
      appName: 'Example Android',
      packageName: 'com.example.android',
      serviceAccountJson: '{"client_email":"service@example.com"}',
      webhookSecret: 'google-webhook-secret',
      productCatalogJson: '[{"productId":"premium"}]',
    } satisfies GooglePlayConnectionInput;
    const wayForPayInput = {
      merchantAccount: 'merchant_demo',
      secretKey: 'wayforpay-secret',
    } satisfies WayForPayConnectionInput;
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAppleIapPaymentsConnect(appleInput);
    });

    expect(adPulseApiMock.connectAppleIapPayments).toHaveBeenCalledWith('token-1', appleInput);
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_connected', { provider: 'apple_iap' });
    expect(result.current.connectionSummary).toEqual({
      platform: 'apple_iap',
      message: 'Apple App Store notifications are connected and ready to verify iOS payments.',
    });

    await act(async () => {
      await result.current.handleGooglePlayPaymentsConnect(googleInput);
    });

    expect(adPulseApiMock.connectGooglePlayPayments).toHaveBeenCalledWith('token-1', googleInput);
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_connected', { provider: 'google_play' });
    expect(result.current.connectionSummary).toEqual({
      platform: 'google_play',
      message: 'Google Play notifications are connected and ready to verify Android payments.',
    });

    await act(async () => {
      await result.current.handleWayForPayPaymentsConnect(wayForPayInput);
    });

    expect(adPulseApiMock.connectWayForPayPayments).toHaveBeenCalledWith('token-1', wayForPayInput);
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_connected', { provider: 'wayforpay' });
    expect(result.current.connectionSummary).toEqual({
      platform: 'wayforpay',
      message: 'WayForPay is connected and AdPulse is syncing your recent payment history for reports and attribution.',
    });
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledTimes(3);
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(1, { showLoading: false });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(2, { showLoading: false });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(3, { showLoading: false });
  });

  it('disconnects payment providers through provider-specific APIs and reloads quietly', async () => {
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleStripePaymentsDisconnect();
      await result.current.handleAppleIapPaymentsDisconnect();
      await result.current.handleGooglePlayPaymentsDisconnect();
      await result.current.handleWayForPayPaymentsDisconnect();
      await result.current.handlePaddlePaymentsDisconnect();
    });

    expect(adPulseApiMock.disconnectStripePayments).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.disconnectAppleIapPayments).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.disconnectGooglePlayPayments).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.disconnectWayForPayPayments).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.disconnectPaddlePayments).toHaveBeenCalledWith('token-1');
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_disconnected', { provider: 'stripe' });
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_disconnected', { provider: 'apple_iap' });
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_disconnected', { provider: 'google_play' });
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_disconnected', { provider: 'wayforpay' });
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_disconnected', { provider: 'paddle' });
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledTimes(5);
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(1, { showLoading: false });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(2, { showLoading: false });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(3, { showLoading: false });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(4, { showLoading: false });
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(5, { showLoading: false });
  });

  it('uses a safe fallback when a payment disconnect fails with a non-Error rejection', async () => {
    adPulseApiMock.disconnectGooglePlayPayments.mockRejectedValueOnce('google revoke timeout');
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleGooglePlayPaymentsDisconnect();
    });

    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('google revoke timeout', { area: 'google_play_payments_disconnect' });
    expect(result.current.error).toBe('Unable to disconnect Google Play payments');
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalledWith('payment_integration_disconnected', { provider: 'google_play' });
  });

  it('starts Shopify payment OAuth with the shop redirect URI and clears the active payment state', async () => {
    adPulseApiMock.startShopifyPayments.mockResolvedValueOnce({ mode: 'oauth', authUrl: '#shopify-oauth', state: 'state-shopify' });
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-original'));

    await act(async () => {
      await result.current.handleShopifyPaymentsConnect('demo-shop.myshopify.com');
    });

    expect(adPulseApiMock.startShopifyPayments).toHaveBeenCalledWith('token-1', {
      shop: 'demo-shop.myshopify.com',
      redirectUri: `${window.location.origin}/app/integrations?platform=shopify`,
    });
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_connect_started', { provider: 'shopify' });
    expect(readIntegrationOAuthWorkspace('shopify')).toBe('workspace-original');
    expect(readIntegrationOAuthWorkspace('shopify', 'state-shopify')).toBe('workspace-original');
    expect(window.location.hash).toBe('#shopify-oauth');
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
  });

  it('starts a Facebook Pages connection through the audience endpoint and refreshes local state', async () => {
    adPulseApiMock.startFacebookPagesConnection.mockResolvedValueOnce({ mode: 'manual' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleConnect('facebook-pages');
    });

    expect(adPulseApiMock.startFacebookPagesConnection).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.startIntegration).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('integration_connect_started', { platform: 'facebook-pages', mode: 'manual' });
    expect(result.current.accessPromptPlatform).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith();
  });

  it('passes the active workspace to Meta audience operations used by organic social', async () => {
    adPulseApiMock.startFacebookPagesConnection.mockResolvedValueOnce({ mode: 'manual' });
    adPulseApiMock.syncFacebookPages.mockResolvedValueOnce({ provider: 'facebook-pages', status: 'CONNECTED' });
    adPulseApiMock.selectInstagramSources.mockResolvedValueOnce({ statuses: [], sources: [] });
    adPulseApiMock.syncOrganicSocialConnection.mockResolvedValueOnce({
      provider: 'instagram',
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 0,
    });
    adPulseApiMock.disconnectFacebookPages.mockResolvedValueOnce({ statuses: [], sources: [] });
    const { result } = renderHook(() => useTestIntegrationActions('token-1', 'workspace-meta'));

    await act(async () => {
      await result.current.handleConnect('facebook-pages');
      await result.current.handleAudienceSync('facebook-pages', 90);
      await result.current.handleAudienceSelect('instagram', ['ig-1']);
      await result.current.handleDisconnect('facebook-pages');
    });

    expect(adPulseApiMock.startFacebookPagesConnection).toHaveBeenCalledWith('token-1', 'workspace-meta');
    expect(adPulseApiMock.syncFacebookPages).toHaveBeenCalledWith('token-1', 90, 'workspace-meta');
    expect(adPulseApiMock.selectInstagramSources).toHaveBeenCalledWith('token-1', ['ig-1'], 'workspace-meta');
    expect(adPulseApiMock.syncOrganicSocialConnection).toHaveBeenCalledWith('token-1', 'instagram', 30, 'workspace-meta');
    expect(adPulseApiMock.disconnectFacebookPages).toHaveBeenCalledWith('token-1', 'workspace-meta');
  });

  it('starts Discord through the audience OAuth endpoint and redirects without a stale reload', async () => {
    adPulseApiMock.startDiscordConnection.mockResolvedValueOnce({ mode: 'oauth', authUrl: '#discord-oauth', state: 'state-discord' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleConnect('discord');
    });

    expect(adPulseApiMock.startDiscordConnection).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.startIntegration).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('integration_connect_started', { platform: 'discord', mode: 'oauth' });
    expect(window.location.hash).toBe('#discord-oauth');
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
  });

  it('starts YouTube through the audience OAuth endpoint and redirects without a stale reload', async () => {
    adPulseApiMock.startYouTubeConnection.mockResolvedValueOnce({ mode: 'oauth', authUrl: '#youtube-oauth', state: 'state-youtube' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleConnect('youtube');
    });

    expect(adPulseApiMock.startYouTubeConnection).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.startIntegration).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('integration_connect_started', { platform: 'youtube', mode: 'oauth' });
    expect(window.location.hash).toBe('#youtube-oauth');
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
  });

  it('syncs Discord audience sources through the Discord endpoint and reports the server-specific result', async () => {
    adPulseApiMock.syncDiscord.mockResolvedValueOnce({ provider: 'discord', status: 'CONNECTED' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAudienceSync('discord', 90);
    });

    expect(adPulseApiMock.syncDiscord).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.syncInstagram).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_synced', { platform: 'discord', days: 90 });
    expect(result.current.connectionSummary).toEqual({
      platform: 'discord',
      message: 'Discord server size refreshed for selected servers.',
    });
    expect(result.current.activePlatformSync).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith();
  });

  it('syncs Facebook Pages audience history with the selected lookback window', async () => {
    adPulseApiMock.syncFacebookPages.mockResolvedValueOnce({ provider: 'facebook-pages', status: 'CONNECTED' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAudienceSync('facebook-pages', 90);
    });

    expect(adPulseApiMock.syncFacebookPages).toHaveBeenCalledWith('token-1', 90);
    expect(adPulseApiMock.syncInstagram).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_synced', { platform: 'facebook-pages', days: 90 });
    expect(result.current.connectionSummary).toEqual({
      platform: 'facebook-pages',
      message: 'Facebook Pages audience history and channel metrics synced for the last 90 days.',
    });
    expect(result.current.activePlatformSync).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith();
  });

  it('selects and disconnects Facebook Pages audience sources through Pages-specific endpoints', async () => {
    adPulseApiMock.selectFacebookPages.mockResolvedValueOnce({ statuses: [], sources: [] });
    adPulseApiMock.disconnectFacebookPages.mockResolvedValueOnce({ statuses: [], sources: [] });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAudienceSelect('facebook-pages', ['page-1', 'page-2']);
      await result.current.handleDisconnect('facebook-pages');
    });

    expect(adPulseApiMock.selectFacebookPages).toHaveBeenCalledWith('token-1', ['page-1', 'page-2']);
    expect(adPulseApiMock.selectInstagramSources).not.toHaveBeenCalled();
    expect(adPulseApiMock.disconnectFacebookPages).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.disconnectIntegration).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_selected', { platform: 'facebook-pages', selectedCount: 2 });
    expect(trackEventMock).toHaveBeenCalledWith('integration_disconnected', { platform: 'facebook-pages' });
    expect(result.current.loadIntegrations).toHaveBeenCalledTimes(2);
    expect(result.current.loadIntegrations).toHaveBeenNthCalledWith(1, { showLoading: false });
  });

  it('selects and disconnects Discord audience sources through Discord-specific endpoints', async () => {
    adPulseApiMock.selectDiscordServers.mockResolvedValueOnce({ statuses: [], sources: [] });
    adPulseApiMock.disconnectDiscord.mockResolvedValueOnce({ statuses: [], sources: [] });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAudienceSelect('discord', ['server-1', 'server-2']);
      await result.current.handleDisconnect('discord');
    });

    expect(adPulseApiMock.selectDiscordServers).toHaveBeenCalledWith('token-1', ['server-1', 'server-2']);
    expect(adPulseApiMock.selectInstagramSources).not.toHaveBeenCalled();
    expect(adPulseApiMock.disconnectDiscord).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.disconnectIntegration).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_selected', { platform: 'discord', selectedCount: 2 });
    expect(trackEventMock).toHaveBeenCalledWith('integration_disconnected', { platform: 'discord' });
    expect(result.current.loadIntegrations).toHaveBeenCalledTimes(2);
  });

  it('syncs, selects, and disconnects YouTube audience sources through YouTube endpoints', async () => {
    adPulseApiMock.syncYouTube.mockResolvedValueOnce({ provider: 'youtube', status: 'CONNECTED' });
    adPulseApiMock.selectYouTubeChannels.mockResolvedValueOnce({ statuses: [], sources: [] });
    adPulseApiMock.disconnectYouTube.mockResolvedValueOnce({ statuses: [], sources: [] });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleAudienceSync('youtube', 90);
    });

    expect(result.current.connectionSummary).toEqual({
      platform: 'youtube',
      message: 'YouTube channel metrics synced for the last 90 days.',
    });

    await act(async () => {
      await result.current.handleAudienceSelect('youtube', ['channel-1']);
      await result.current.handleDisconnect('youtube');
    });

    expect(adPulseApiMock.syncYouTube).toHaveBeenCalledWith('token-1', 90);
    expect(adPulseApiMock.selectYouTubeChannels).toHaveBeenCalledWith('token-1', ['channel-1']);
    expect(adPulseApiMock.disconnectYouTube).toHaveBeenCalledWith('token-1');
    expect(adPulseApiMock.syncInstagram).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_synced', { platform: 'youtube', days: 90 });
    expect(trackEventMock).toHaveBeenCalledWith('audience_sources_selected', { platform: 'youtube', selectedCount: 1 });
    expect(trackEventMock).toHaveBeenCalledWith('integration_disconnected', { platform: 'youtube' });
  });

  it('syncs Stripe payment history, reports the synced range, and reloads quietly', async () => {
    adPulseApiMock.syncStripePayments.mockResolvedValueOnce({ dateFrom: '2026-01-01', dateTo: '2026-04-20' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleStripePaymentsSync();
    });

    expect(adPulseApiMock.syncStripePayments).toHaveBeenCalledWith('token-1');
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_synced', { provider: 'stripe' });
    expect(result.current.connectionSummary).toEqual({
      platform: 'stripe',
      message: 'Stripe payments synced across the available history (2026-01-01 to 2026-04-20).',
    });
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith({ showLoading: false });
  });

  it('does not let an older payment sync clear a newer provider progress state', async () => {
    const stripeSync = createDeferred<{ dateFrom: string; dateTo: string }>();
    const paddleSync = createDeferred<{ dateFrom: string; dateTo: string }>();
    adPulseApiMock.syncStripePayments.mockReturnValueOnce(stripeSync.promise);
    adPulseApiMock.syncPaddlePayments.mockReturnValueOnce(paddleSync.promise);
    const { result } = renderHook(() => useTestIntegrationActions());
    let stripeAction: Promise<void> | undefined;
    let paddleAction: Promise<void> | undefined;

    await act(async () => {
      stripeAction = result.current.handleStripePaymentsSync();
    });
    expect(result.current.activePaymentProvider).toBe('stripe');

    await act(async () => {
      paddleAction = result.current.handlePaddlePaymentsSync();
    });
    expect(result.current.activePaymentProvider).toBe('paddle');

    await act(async () => {
      stripeSync.resolve({ dateFrom: '2026-01-01', dateTo: '2026-04-20' });
      await stripeAction;
    });

    expect(result.current.activePaymentProvider).toBe('paddle');

    await act(async () => {
      paddleSync.resolve({ dateFrom: '2026-02-01', dateTo: '2026-04-22' });
      await paddleAction;
    });

    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.connectionSummary).toEqual({
      platform: 'paddle',
      message: 'Paddle payments synced across the available history (2026-02-01 to 2026-04-22).',
    });
    expect(result.current.loadIntegrations).toHaveBeenCalledTimes(2);
  });

  it('syncs Shopify payment history, reports the synced range, and reloads quietly', async () => {
    adPulseApiMock.syncShopifyPayments.mockResolvedValueOnce({ dateFrom: '2026-02-01', dateTo: '2026-04-22' });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleShopifyPaymentsSync();
    });

    expect(adPulseApiMock.syncShopifyPayments).toHaveBeenCalledWith('token-1');
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_synced', { provider: 'shopify' });
    expect(result.current.connectionSummary).toEqual({
      platform: 'shopify',
      message: 'Shopify orders synced for 2026-02-01 to 2026-04-22.',
    });
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith({ showLoading: false });
  });

  it('disconnects Shopify payments and refreshes integrations without a full loading state', async () => {
    adPulseApiMock.disconnectShopifyPayments.mockResolvedValueOnce({ statuses: [] });
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleShopifyPaymentsDisconnect();
    });

    expect(adPulseApiMock.disconnectShopifyPayments).toHaveBeenCalledWith('token-1');
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_disconnected', { provider: 'shopify' });
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).toHaveBeenCalledWith({ showLoading: false });
  });

  it('surfaces Shopify OAuth start failures without redirecting or reloading stale data', async () => {
    adPulseApiMock.startShopifyPayments.mockRejectedValueOnce(new Error('Shopify OAuth unavailable'));
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handleShopifyPaymentsConnect('demo-shop.myshopify.com');
    });

    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'shopify_payments_connect' }),
    );
    expect(result.current.error).toBe('Shopify OAuth unavailable');
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
  });

  it('surfaces payment sync failures, reports telemetry, and does not reload stale data', async () => {
    adPulseApiMock.syncPaddlePayments.mockRejectedValueOnce(new Error('Paddle API unavailable'));
    const { result } = renderHook(() => useTestIntegrationActions());

    await act(async () => {
      await result.current.handlePaddlePaymentsSync();
    });

    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ area: 'paddle_payments_sync' }),
    );
    expect(result.current.error).toBe('Paddle API unavailable');
    expect(result.current.activePaymentProvider).toBeNull();
    expect(result.current.connectionSummary).toBeNull();
    expect(result.current.loadIntegrations).not.toHaveBeenCalled();
  });
});
