import { useState } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIntegrationOAuthCallback } from './useIntegrationOAuthCallback';
import { readIntegrationOAuthWorkspace, storeIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import type { IntegrationItem } from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock, trackEventMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    completeFacebookPagesConnection: vi.fn(),
    completeInstagramConnection: vi.fn(),
    completeIntegration: vi.fn(),
    completeMetaMessagingConnection: vi.fn(),
    completeOrganicSocialConnection: vi.fn(),
    completeWhatsAppMessagingConnection: vi.fn(),
    completeShopifyPayments: vi.fn(),
    completeSlackConnection: vi.fn(),
    completeDiscordConnection: vi.fn(),
    completeYouTubeConnection: vi.fn(),
    syncOrganicSocialConnection: vi.fn(),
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

const navigateMock = vi.fn();
const loadIntegrationsMock = vi.fn<() => Promise<IntegrationItem[]>>();
const onWorkspaceChangeMock = vi.fn();

function createSearchParams(params: Record<string, string>) {
  return new URLSearchParams(params);
}

function useCallbackHarness(
  searchParams: URLSearchParams,
  token: string | null = 'token-1',
  activeWorkspaceId?: string | null,
) {
  const [error, setError] = useState<string | null>(null);
  const [activePlatformSync, setActivePlatformSync] = useState<{ platform: string; message: string } | null>(null);
  const [connectionSummary, setConnectionSummary] = useState<{ platform: string; message: string } | null>(null);

  useIntegrationOAuthCallback({
    activeWorkspaceId,
    token,
    searchParams,
    navigate: navigateMock,
    loadIntegrations: loadIntegrationsMock,
    onWorkspaceChange: onWorkspaceChangeMock,
    setError,
    setActivePlatformSync,
    setConnectionSummary,
  });

  return { activePlatformSync, connectionSummary, error };
}

describe('useIntegrationOAuthCallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    loadIntegrationsMock.mockResolvedValue([]);
    adPulseApiMock.completeFacebookPagesConnection.mockResolvedValue(undefined);
    adPulseApiMock.completeInstagramConnection.mockResolvedValue(undefined);
    adPulseApiMock.completeIntegration.mockResolvedValue(undefined);
    adPulseApiMock.completeMetaMessagingConnection.mockResolvedValue({
      provider: 'instagram_messaging',
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: [],
    });
    adPulseApiMock.completeOrganicSocialConnection.mockResolvedValue({ statuses: [], connections: [] });
    adPulseApiMock.syncOrganicSocialConnection.mockResolvedValue({
      provider: 'x',
      dateFrom: '2026-05-14',
      dateTo: '2026-06-12',
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 0,
    });
    adPulseApiMock.completeWhatsAppMessagingConnection.mockResolvedValue({
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: [],
    });
    adPulseApiMock.completeShopifyPayments.mockResolvedValue(undefined);
    adPulseApiMock.completeSlackConnection.mockResolvedValue(undefined);
    adPulseApiMock.completeDiscordConnection.mockResolvedValue(undefined);
    adPulseApiMock.completeYouTubeConnection.mockResolvedValue(undefined);
  });

  it('surfaces audience authorization errors without submitting an OAuth completion', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({ audienceAuthError: 'Slack access denied' })));

    await waitFor(() => {
      expect(result.current.error).toBe('Audience connection failed');
    });

    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });
    expect(adPulseApiMock.completeIntegration).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
  });

  it('surfaces standard OAuth errors without submitting an OAuth completion', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'youtube',
      error: 'access_denied',
      error_description: 'User denied access',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Connection failed');
    });

    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });
    expect(adPulseApiMock.completeYouTubeConnection).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
  });

  it('surfaces organic social authorization errors without submitting completion', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      organicSocialProvider: 'x',
      organicSocialAuthError: 'access_denied',
      state: 'state-1',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Audience channel connection failed: access denied');
    });

    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });
    expect(adPulseApiMock.completeOrganicSocialConnection).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
  });

  it('blocks callbacks that are missing provider state', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({ platform: 'google', code: 'code-1' })));

    await waitFor(() => {
      expect(result.current.error).toBe('Connection failed: missing provider state');
    });

    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });
    expect(adPulseApiMock.completeIntegration).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
  });

  it('blocks callbacks for unsupported generic integration platforms', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'meta/../google',
      code: 'code-1',
      state: 'state-1',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Connection failed: unsupported integration platform');
    });

    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });
    expect(adPulseApiMock.completeIntegration).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
  });

  it('completes a generic ad platform callback once and summarizes returned accounts', async () => {
    const params = createSearchParams({ platform: 'google', code: 'code-1', state: 'state-1' });
    loadIntegrationsMock.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 3, selectedAccountIds: [], accounts: [] },
    ]);

    const { result, rerender } = renderHook(
      ({ searchParams }) => useCallbackHarness(searchParams),
      { initialProps: { searchParams: params } },
    );

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'google',
        message: '3 ad accounts are now available to review, and recent ad metrics were synced.',
      });
    });

    expect(adPulseApiMock.completeIntegration).toHaveBeenCalledWith(
      'token-1',
      'google',
      'code-1',
      'state-1',
      `${window.location.origin}/app/integrations?platform=google`,
    );
    expect(trackEventMock).toHaveBeenCalledWith('integration_connected', { platform: 'google', accountCount: 3 });
    expect(result.current.activePlatformSync).toBeNull();
    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });

    await act(async () => {
      rerender({ searchParams: createSearchParams({ platform: 'google', code: 'code-1', state: 'state-1' }) });
    });

    expect(adPulseApiMock.completeIntegration).toHaveBeenCalledTimes(1);
    expect(loadIntegrationsMock).toHaveBeenCalledTimes(1);
  });

  it('uses the stored initiating workspace for OAuth completion and clears it after success', async () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-original');
    loadIntegrationsMock.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 2, selectedAccountIds: [], accounts: [] },
    ]);

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'google',
      code: 'code-1',
      state: 'state-1',
    })));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'google',
        message: '2 ad accounts are now available to review, and recent ad metrics were synced.',
      });
    });

    expect(adPulseApiMock.completeIntegration).toHaveBeenCalledWith(
      'token-1',
      'google',
      'code-1',
      'state-1',
      `${window.location.origin}/app/integrations?platform=google`,
      'workspace-original',
    );
    expect(readIntegrationOAuthWorkspace('google')).toBeNull();
  });

  it('completes an organic social callback with namespaced workspace state', async () => {
    storeIntegrationOAuthWorkspace('organic-social:x', 'workspace-original', 'state-1');

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      organicSocialProvider: 'x',
      code: 'organic-code',
      state: 'state-1',
    }), 'token-1', 'workspace-current'));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'x',
        message: 'X audience channel is connected and recent audience metrics were synced.',
      });
    });

    expect(onWorkspaceChangeMock).toHaveBeenCalledWith('workspace-original');
    expect(adPulseApiMock.completeOrganicSocialConnection).toHaveBeenCalledWith(
      'token-1',
      'x',
      'organic-code',
      'state-1',
      'workspace-original',
    );
    expect(adPulseApiMock.syncOrganicSocialConnection).toHaveBeenCalledWith(
      'token-1',
      'x',
      30,
      'workspace-original',
    );
    expect(loadIntegrationsMock).toHaveBeenCalledWith({ workspaceId: 'workspace-original' });
    expect(trackEventMock).toHaveBeenCalledWith('organic_social_connected', {
      provider: 'x',
      initialSyncFailedAccountCount: 0,
      initialSyncSyncedAccountCount: 1,
      initialSyncSyncedDays: 30,
      initialSyncStatus: 'completed',
    });
    expect(readIntegrationOAuthWorkspace('organic-social:x', 'state-1')).toBeNull();
  });

  it('blocks Meta-managed providers from direct organic social OAuth callbacks', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      organicSocialProvider: 'instagram',
      code: 'organic-code',
      state: 'state-1',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Audience channel connection failed: unsupported provider');
    });

    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });
    expect(adPulseApiMock.completeOrganicSocialConnection).not.toHaveBeenCalled();
    expect(adPulseApiMock.syncOrganicSocialConnection).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
  });

  it('keeps an organic social callback connected when the initial metric sync fails', async () => {
    const syncError = new Error('X rate limit reached');
    adPulseApiMock.syncOrganicSocialConnection.mockRejectedValueOnce(syncError);
    storeIntegrationOAuthWorkspace('organic-social:x', 'workspace-original', 'state-1');

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      organicSocialProvider: 'x',
      code: 'organic-code',
      state: 'state-1',
    }), 'token-1', 'workspace-current'));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'x',
        message: 'X audience channel is connected, but recent metrics could not sync yet: X rate limit reached.',
      });
    });

    expect(result.current.error).toBeNull();
    expect(loadIntegrationsMock).toHaveBeenCalledWith({ workspaceId: 'workspace-original' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(syncError, { area: 'organic_social_initial_sync', provider: 'x' });
    expect(trackEventMock).toHaveBeenCalledWith('organic_social_connected', {
      provider: 'x',
      initialSyncFailedAccountCount: 0,
      initialSyncSyncedAccountCount: 0,
      initialSyncSyncedDays: 0,
      initialSyncStatus: 'failed',
    });
    expect(readIntegrationOAuthWorkspace('organic-social:x', 'state-1')).toBeNull();
  });

  it('switches back to the initiating workspace when OAuth returns on a different active workspace', async () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-original', 'state-1');
    loadIntegrationsMock.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 2, selectedAccountIds: [], accounts: [] },
    ]);

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'google',
      code: 'code-1',
      state: 'state-1',
    }), 'token-1', 'workspace-current'));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'google',
        message: '2 ad accounts are now available to review, and recent ad metrics were synced.',
      });
    });

    expect(onWorkspaceChangeMock).toHaveBeenCalledWith('workspace-original');
    expect(adPulseApiMock.completeIntegration).toHaveBeenCalledWith(
      'token-1',
      'google',
      'code-1',
      'state-1',
      `${window.location.origin}/app/integrations?platform=google`,
      'workspace-original',
    );
    expect(loadIntegrationsMock).toHaveBeenCalledWith({ workspaceId: 'workspace-original' });
  });

  it('attempts to select the initiating workspace when no active workspace is selected yet', async () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-original', 'state-1');
    loadIntegrationsMock.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: [], accounts: [] },
    ]);

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'google',
      code: 'code-1',
      state: 'state-1',
    }), 'token-1', null));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'google',
        message: '1 ad account is now available to review, and recent ad metrics were synced.',
      });
    });

    expect(onWorkspaceChangeMock).toHaveBeenCalledWith('workspace-original');
    expect(loadIntegrationsMock).toHaveBeenCalledWith({ workspaceId: 'workspace-original' });
  });

  it('uses the workspace hint matching the OAuth state when flows overlap', async () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-first', 'state-first');
    storeIntegrationOAuthWorkspace('google', 'workspace-second', 'state-second');
    loadIntegrationsMock.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: [], accounts: [] },
    ]);

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'google',
      code: 'code-2',
      state: 'state-second',
    })));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'google',
        message: '1 ad account is now available to review, and recent ad metrics were synced.',
      });
    });

    expect(adPulseApiMock.completeIntegration).toHaveBeenCalledWith(
      'token-1',
      'google',
      'code-2',
      'state-second',
      `${window.location.origin}/app/integrations?platform=google`,
      'workspace-second',
    );
    expect(loadIntegrationsMock).toHaveBeenCalledWith({ workspaceId: 'workspace-second' });
    expect(readIntegrationOAuthWorkspace('google', 'state-first')).toBe('workspace-first');
    expect(readIntegrationOAuthWorkspace('google', 'state-second')).toBeNull();
  });

  it('waits for the auth token before consuming an OAuth callback', async () => {
    const params = createSearchParams({ platform: 'google', code: 'code-1', state: 'state-1' });
    loadIntegrationsMock.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: [], accounts: [] },
    ]);

    const { result, rerender } = renderHook(
      ({ token }) => useCallbackHarness(params, token),
      { initialProps: { token: null as string | null } },
    );

    expect(adPulseApiMock.completeIntegration).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();

    await act(async () => {
      rerender({ token: 'token-1' });
    });

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'google',
        message: '1 ad account is now available to review, and recent ad metrics were synced.',
      });
    });

    expect(adPulseApiMock.completeIntegration).toHaveBeenCalledTimes(1);
    expect(loadIntegrationsMock).toHaveBeenCalledTimes(1);
  });

  it('keeps Slack-specific progress visible until Slack channel loading completes', async () => {
    let resolveSlackConnection: (() => void) | null = null;
    adPulseApiMock.completeSlackConnection.mockReturnValueOnce(new Promise<void>((resolve) => {
      resolveSlackConnection = resolve;
    }));

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'slack',
      code: 'code-slack',
      state: 'state-slack',
    })));

    await waitFor(() => {
      expect(result.current.activePlatformSync).toEqual({
        platform: 'slack',
        message: 'Connecting Slack and loading available channels...',
      });
    });

    expect(adPulseApiMock.completeSlackConnection).toHaveBeenCalledWith('token-1', 'code-slack', 'state-slack');

    await act(async () => {
      if (!resolveSlackConnection) {
        throw new Error('Expected Slack completion resolver to be set');
      }
      resolveSlackConnection();
    });

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'slack',
        message: 'Slack channels are connected and current channel sizes were synced. Events will flow into Audience CRM once Slack Events are enabled.',
      });
    });
    expect(trackEventMock).toHaveBeenCalledWith('integration_connected', { platform: 'slack' });
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('completes YouTube callbacks through the audience endpoint', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'youtube',
      code: 'code-youtube',
      state: 'state-youtube',
    })));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'youtube',
        message: 'YouTube channels are connected and recent subscriber metrics were synced. AdPulse stores subscriber gains/losses as aggregate audience signals.',
      });
    });

    expect(adPulseApiMock.completeYouTubeConnection).toHaveBeenCalledWith('token-1', 'code-youtube', 'state-youtube');
    expect(adPulseApiMock.completeIntegration).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('integration_connected', { platform: 'youtube' });
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('completes Meta messaging callbacks through the messaging endpoint', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'meta-messaging',
      messagingProvider: 'instagram_messaging',
      code: 'code-meta-messaging',
      state: 'instagram_messaging:state-meta',
    })));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'meta-messaging',
        message: 'Meta Messaging accounts are ready to select for conversation tracking.',
      });
    });

    expect(adPulseApiMock.completeMetaMessagingConnection).toHaveBeenCalledWith('token-1', 'instagram_messaging', 'code-meta-messaging', 'instagram_messaging:state-meta');
    expect(adPulseApiMock.completeInstagramConnection).not.toHaveBeenCalled();
    expect(adPulseApiMock.completeFacebookPagesConnection).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('meta_messaging_connected', { provider: 'instagram_messaging' });
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('requires the Meta messaging provider before completing a messaging callback', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'meta-messaging',
      code: 'code-meta-messaging',
      state: 'instagram_messaging:state-meta',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Meta messaging connection failed: missing messaging provider');
    });

    expect(adPulseApiMock.completeMetaMessagingConnection).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('completes WhatsApp messaging callbacks through the WhatsApp messaging endpoint', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'whatsapp-messaging',
      code: 'code-whatsapp',
      state: 'whatsapp_messaging:state-wa',
    })));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'whatsapp-messaging',
        message: 'WhatsApp phone numbers are ready to select for conversation tracking.',
      });
    });

    expect(adPulseApiMock.completeWhatsAppMessagingConnection).toHaveBeenCalledWith('token-1', 'code-whatsapp', 'whatsapp_messaging:state-wa');
    expect(adPulseApiMock.completeMetaMessagingConnection).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith('whatsapp_messaging_connected');
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('surfaces WhatsApp authorization errors without submitting an OAuth completion', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({ whatsappAuthError: 'access_denied' })));

    await waitFor(() => {
      expect(result.current.error).toBe('WhatsApp messaging connection failed: access denied');
    });

    expect(navigateMock).toHaveBeenCalledWith('/app/integrations', { replace: true });
    expect(adPulseApiMock.completeWhatsAppMessagingConnection).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
  });

  it('requires signed Shopify callback parameters before completing a payment connection', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'shopify',
      code: 'code-shopify',
      state: 'state-shopify',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Shopify connection failed: missing signed store callback parameters');
    });

    expect(adPulseApiMock.completeShopifyPayments).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('completes signed Shopify callbacks and records the payment integration connection', async () => {
    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'shopify',
      code: 'code-shopify',
      state: 'state-shopify',
      shop: 'demo-shop.myshopify.com',
      hmac: 'signed-hmac',
      host: 'encoded-host',
      timestamp: '1777291200',
    })));

    await waitFor(() => {
      expect(result.current.connectionSummary).toEqual({
        platform: 'shopify',
        message: 'Shopify is connected. Recent paid orders and refunds are syncing into payment reports.',
      });
    });

    expect(adPulseApiMock.completeShopifyPayments).toHaveBeenCalledWith('token-1', {
      code: 'code-shopify',
      state: 'state-shopify',
      shop: 'demo-shop.myshopify.com',
      hmac: 'signed-hmac',
      platform: 'shopify',
      host: 'encoded-host',
      timestamp: '1777291200',
    });
    expect(adPulseApiMock.completeIntegration).not.toHaveBeenCalled();
    expect(loadIntegrationsMock).toHaveBeenCalledTimes(1);
    expect(trackEventMock).toHaveBeenCalledWith('payment_integration_connected', { provider: 'shopify' });
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('captures provider completion failures and clears the active progress state', async () => {
    const completeError = new Error('Instagram rejected the callback state');
    adPulseApiMock.completeInstagramConnection.mockRejectedValueOnce(completeError);

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'instagram',
      code: 'code-instagram',
      state: 'state-instagram',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Instagram rejected the callback state');
    });

    expect(adPulseApiMock.completeInstagramConnection).toHaveBeenCalledWith('token-1', 'code-instagram', 'state-instagram');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(completeError, {
      area: 'integration_callback',
      platform: 'instagram',
    });
    expect(loadIntegrationsMock).not.toHaveBeenCalled();
    expect(result.current.activePlatformSync).toBeNull();
  });

  it('clears the stored initiating workspace after OAuth completion fails', async () => {
    const completeError = new Error('Instagram rejected the callback state');
    storeIntegrationOAuthWorkspace('instagram', 'workspace-original');
    adPulseApiMock.completeInstagramConnection.mockRejectedValueOnce(completeError);

    const { result } = renderHook(() => useCallbackHarness(createSearchParams({
      platform: 'instagram',
      code: 'code-instagram',
      state: 'state-instagram',
    })));

    await waitFor(() => {
      expect(result.current.error).toBe('Instagram rejected the callback state');
    });

    expect(adPulseApiMock.completeInstagramConnection).toHaveBeenCalledWith(
      'token-1',
      'code-instagram',
      'state-instagram',
      'workspace-original',
    );
    expect(readIntegrationOAuthWorkspace('instagram')).toBeNull();
  });
});
