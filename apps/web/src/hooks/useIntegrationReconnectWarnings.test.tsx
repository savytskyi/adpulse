import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INTEGRATION_RECONNECT_WARNINGS_EVENT } from '../lib/integrationReconnectWarnings';
import { useIntegrationReconnectWarnings } from './useIntegrationReconnectWarnings';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, reject, resolve };
}

const { adPulseApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getIntegrations: vi.fn(),
    getAudienceConnectionsOverview: vi.fn(),
    getOrganicSocialConnections: vi.fn(),
    getAttributionConnectionsOverview: vi.fn(),
    getPaymentConnectionsOverview: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
}));

describe('useIntegrationReconnectWarnings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getIntegrations.mockResolvedValue([]);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValue({ statuses: [], sources: [] });
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValue({ statuses: [], connections: [] });
    adPulseApiMock.getAttributionConnectionsOverview.mockResolvedValue({ statuses: [], apps: [] });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValue({ statuses: [] });
  });

  it('does not fetch scoped reconnect warnings until a workspace is selected', async () => {
    const { rerender } = renderHook(
      ({ workspaceId }) => useIntegrationReconnectWarnings('token-1', workspaceId),
      { initialProps: { workspaceId: null as string | null } },
    );

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).not.toHaveBeenCalled();
    });

    rerender({ workspaceId: 'workspace-1' });

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    });
    expect(adPulseApiMock.getIntegrations).toHaveBeenCalledWith('token-1', 'workspace-1');
    expect(adPulseApiMock.getOrganicSocialConnections).toHaveBeenCalledWith('token-1', 'workspace-1');
    expect(adPulseApiMock.getPaymentConnectionsOverview).toHaveBeenCalledWith('token-1', 'workspace-1');
  });

  it('includes organic social reconnect warnings in the global list', async () => {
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

    const { result } = renderHook(() => useIntegrationReconnectWarnings('token-1', 'workspace-1'));

    await waitFor(() => {
      expect(result.current).toEqual([
        expect.objectContaining({
          category: 'audience',
          href: '/app/integrations?integrationType=audience&integration=threads#integration-audience-threads',
          key: 'audience:threads',
          provider: 'threads',
        }),
      ]);
    });
  });

  it('ignores global warning refresh events without a selected workspace', async () => {
    renderHook(() => useIntegrationReconnectWarnings('token-1', null));

    act(() => {
      window.dispatchEvent(new CustomEvent(INTEGRATION_RECONNECT_WARNINGS_EVENT));
    });

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).not.toHaveBeenCalled();
    });
  });

  it('ignores workspace warning events for a different workspace', async () => {
    const { result } = renderHook(() => useIntegrationReconnectWarnings('token-1', 'workspace-1'));

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(1);
    });

    act(() => {
      window.dispatchEvent(new CustomEvent(INTEGRATION_RECONNECT_WARNINGS_EVENT, {
        detail: {
          workspaceId: 'workspace-2',
          warnings: [{ category: 'ad', href: '/app/integrations', key: 'ad:meta', label: 'Meta', provider: 'meta' }],
        },
      }));
    });

    expect(result.current).toEqual([]);

    act(() => {
      window.dispatchEvent(new CustomEvent(INTEGRATION_RECONNECT_WARNINGS_EVENT, {
        detail: {
          workspaceId: 'workspace-1',
          warnings: [{ category: 'ad', href: '/app/integrations', key: 'ad:google', label: 'Google', provider: 'google' }],
        },
      }));
    });

    expect(result.current).toEqual([
      { category: 'ad', href: '/app/integrations', key: 'ad:google', label: 'Google', provider: 'google' },
    ]);
  });

  it('does not apply stale warning fetch results after workspace changes', async () => {
    const firstIntegrations = deferred<unknown[]>();
    const secondIntegrations = deferred<unknown[]>();
    adPulseApiMock.getIntegrations
      .mockReturnValueOnce(firstIntegrations.promise)
      .mockReturnValueOnce(secondIntegrations.promise);

    const { result, rerender } = renderHook(
      ({ workspaceId }) => useIntegrationReconnectWarnings('token-1', workspaceId),
      { initialProps: { workspaceId: 'workspace-1' } },
    );

    rerender({ workspaceId: 'workspace-2' });

    await waitFor(() => {
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(2);
    });
    expect(adPulseApiMock.getIntegrations).toHaveBeenNthCalledWith(1, 'token-1', 'workspace-1');
    expect(adPulseApiMock.getIntegrations).toHaveBeenNthCalledWith(2, 'token-1', 'workspace-2');

    expect(result.current).toEqual([]);

    await act(async () => {
      secondIntegrations.resolve([{ platform: 'google', status: 'RECONNECT_REQUIRED' }]);
      await secondIntegrations.promise;
    });

    await waitFor(() => {
      expect(result.current).toEqual([expect.objectContaining({ provider: 'google' })]);
    });

    await act(async () => {
      firstIntegrations.resolve([{ platform: 'meta', status: 'RECONNECT_REQUIRED' }]);
      await firstIntegrations.promise;
    });

    expect(result.current).toEqual([expect.objectContaining({ provider: 'google' })]);
  });

  it('does not report failures from stale warning fetches after workspace changes', async () => {
    const staleAttributionOverview = deferred<unknown>();
    const staleError = Object.assign(new Error('Active workspace selection is required'), {
      name: 'ApiRequestError',
      status: 400,
    });
    adPulseApiMock.getAttributionConnectionsOverview.mockReturnValueOnce(staleAttributionOverview.promise);

    const { rerender } = renderHook(
      ({ workspaceId }) => useIntegrationReconnectWarnings('token-1', workspaceId),
      { initialProps: { workspaceId: 'workspace-1' as string | null } },
    );

    await waitFor(() => {
      expect(adPulseApiMock.getAttributionConnectionsOverview).toHaveBeenCalledTimes(1);
    });

    rerender({ workspaceId: null });

    await act(async () => {
      staleAttributionOverview.reject(staleError);
      await staleAttributionOverview.promise.catch(() => undefined);
      await Promise.resolve();
    });

    expect(captureFrontendExceptionMock).not.toHaveBeenCalled();
  });

  it('reports failures from current workspace warning fetches', async () => {
    const loadError = new Error('Attribution overview failed');
    adPulseApiMock.getAttributionConnectionsOverview.mockRejectedValueOnce(loadError);

    renderHook(() => useIntegrationReconnectWarnings('token-1', 'workspace-1'));

    await waitFor(() => {
      expect(captureFrontendExceptionMock).toHaveBeenCalledWith(loadError, {
        area: 'global_attribution_reconnect_load',
      });
    });
  });
});
