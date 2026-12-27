import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext';
import type { AttributionContext, AttributionData } from '../lib/types';

const authApiMocks = vi.hoisted(() => ({
  getProfile: vi.fn(),
  refresh: vi.fn(),
  login: vi.fn(),
  socialLogin: vi.fn(),
  logout: vi.fn(),
  registerWithAttribution: vi.fn(),
  registerApiTokenRefresh: vi.fn(),
}));

const telemetryMocks = vi.hoisted(() => ({
  clearTelemetryUser: vi.fn(),
  identifyUserInTelemetry: vi.fn(),
  trackEvent: vi.fn(),
}));

const attributionMocks = vi.hoisted(() => ({
  getStoredAttributionContext: vi.fn<() => AttributionContext | null>(() => null),
}));

vi.mock('../lib/api', () => ({
  authApi: authApiMocks,
  registerApiTokenRefresh: authApiMocks.registerApiTokenRefresh,
}));

vi.mock('../lib/attribution', () => attributionMocks);

vi.mock('../lib/telemetry', () => telemetryMocks);

let latestAuth: ReturnType<typeof useAuth> | null = null;
const loadingStates: boolean[] = [];

function SessionProbe() {
  latestAuth = useAuth();
  const { loading, loadingMessage, token, user } = latestAuth;
  loadingStates.push(loading);

  return (
    <div>
      <div data-testid="loading">{loading ? 'loading' : 'ready'}</div>
      <div data-testid="message">{loadingMessage}</div>
      <div data-testid="token">{token ?? 'none'}</div>
      <div data-testid="user">{user?.name ?? 'none'}</div>
    </div>
  );
}

async function flushAsyncWork() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('AuthProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    latestAuth = null;

    authApiMocks.getProfile.mockReset();
    authApiMocks.refresh.mockReset();
    authApiMocks.login.mockReset();
    authApiMocks.socialLogin.mockReset();
    authApiMocks.logout.mockReset();
    authApiMocks.registerWithAttribution.mockReset();
    authApiMocks.registerApiTokenRefresh.mockReset();

    attributionMocks.getStoredAttributionContext.mockReset();
    attributionMocks.getStoredAttributionContext.mockReturnValue(null);

    telemetryMocks.clearTelemetryUser.mockReset();
    telemetryMocks.identifyUserInTelemetry.mockReset();
    telemetryMocks.trackEvent.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('becomes ready when the refresh bootstrap fails', async () => {
    authApiMocks.refresh.mockRejectedValueOnce(new Error('No session'));

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    expect(screen.getByTestId('message')).toHaveTextContent('Loading workspace...');
    expect(screen.getByTestId('token')).toHaveTextContent('none');
    expect(screen.getByTestId('user')).toHaveTextContent('none');
    expect(authApiMocks.refresh).toHaveBeenCalledTimes(1);
    expect(telemetryMocks.clearTelemetryUser).toHaveBeenCalled();
    expect(authApiMocks.registerApiTokenRefresh).toHaveBeenCalledWith(expect.any(Function));
  });

  it('becomes ready when the refresh bootstrap finds no existing session', async () => {
    authApiMocks.refresh.mockResolvedValueOnce(null);

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    expect(screen.getByTestId('token')).toHaveTextContent('none');
    expect(screen.getByTestId('user')).toHaveTextContent('none');
    expect(authApiMocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('becomes ready when a StrictMode bootstrap finds no existing session', async () => {
    authApiMocks.refresh.mockResolvedValueOnce(null);

    render(
      <StrictMode>
        <AuthProvider>
          <SessionProbe />
        </AuthProvider>
      </StrictMode>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    expect(screen.getByTestId('token')).toHaveTextContent('none');
    expect(authApiMocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the app loading while the initial session refresh is pending', async () => {
    let resolveRefresh!: (value: { access: string }) => void;
    authApiMocks.refresh.mockImplementationOnce(
      () => new Promise<{ access: string }>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    authApiMocks.getProfile.mockResolvedValueOnce({
      id: 'user-1',
      email: 'user@example.com',
      name: 'Restored User',
    });

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await flushAsyncWork();

    expect(screen.getByTestId('loading')).toHaveTextContent('loading');
    expect(screen.getByTestId('token')).toHaveTextContent('none');

    await act(async () => {
      resolveRefresh({ access: 'access-1' });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
      expect(screen.getByTestId('user')).toHaveTextContent('Restored User');
    });
  });

  it('does not wipe stored browser state when bootstrap refresh fails', async () => {
    window.localStorage.setItem('ad-pulse-insights-view', JSON.stringify({ selectedAccountIds: ['account-1'] }));
    authApiMocks.refresh.mockRejectedValueOnce(new Error('No session'));

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    expect(window.localStorage.getItem('ad-pulse-insights-view')).toBe(JSON.stringify({ selectedAccountIds: ['account-1'] }));
  });

  it('keeps the refreshed session while retrying after a transient startup failure', async () => {
    vi.useFakeTimers();

    authApiMocks.refresh.mockResolvedValueOnce({
      access: 'access-1',
    });

    authApiMocks.getProfile
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'user@example.com',
        name: 'Recovering User',
      });

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await flushAsyncWork();

    expect(screen.getByTestId('message')).toHaveTextContent('Reconnecting to server...');

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    expect(screen.getByTestId('user')).toHaveTextContent('Recovering User');

    expect(screen.getByTestId('token')).toHaveTextContent('access-1');
    expect(authApiMocks.refresh).toHaveBeenCalledTimes(1);
    expect(authApiMocks.getProfile).toHaveBeenCalledTimes(2);
  });

  it('refreshes the session when startup hits an unauthorized response', async () => {
    authApiMocks.refresh
      .mockResolvedValueOnce({ access: 'access-1' })
      .mockResolvedValueOnce({ access: 'access-2' });

    authApiMocks.getProfile
      .mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }))
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'user@example.com',
        name: 'Refreshed User',
      });
    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await flushAsyncWork();
    await flushAsyncWork();
    await flushAsyncWork();

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
      expect(screen.getByTestId('user')).toHaveTextContent('Refreshed User');
    });

    expect(authApiMocks.refresh).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('token')).toHaveTextContent('access-2');
  });

  it('clears the session when the refresh request fails during startup', async () => {
    authApiMocks.refresh.mockRejectedValueOnce(new Error('Refresh failed'));

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    expect(screen.getByTestId('token')).toHaveTextContent('none');
    expect(screen.getByTestId('user')).toHaveTextContent('none');
  });

  it('logs in, stores the session in memory, and tracks telemetry', async () => {
    authApiMocks.refresh.mockRejectedValueOnce(new Error('No session'));
    authApiMocks.getProfile.mockResolvedValueOnce({
      id: 'user-1',
      email: 'user@example.com',
      name: 'Logged In User',
    });
    authApiMocks.login.mockResolvedValueOnce({
      access: 'access-1',
      user: {
        id: 'user-1',
        email: 'user@example.com',
        name: 'Logged In User',
      },
    });

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    await act(async () => {
      await latestAuth?.login('user@example.com', 'secret');
    });

    await waitFor(() => {
      expect(screen.getByTestId('user')).toHaveTextContent('Logged In User');
    });

    expect(authApiMocks.login).toHaveBeenCalledWith('user@example.com', 'secret', null, null);
    expect(screen.getByTestId('token')).toHaveTextContent('access-1');
    expect(screen.getByTestId('user')).toHaveTextContent('Logged In User');
    expect(window.localStorage.getItem('ad-pulse-token')).toBeNull();
    expect(window.localStorage.getItem('ad-pulse-refresh-token')).toBeNull();
    expect(telemetryMocks.identifyUserInTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-1' }),
    );
    expect(telemetryMocks.trackEvent).toHaveBeenCalledWith('auth_login', { method: 'password' });
  });

  it('registers with stored attribution and tracks the signup source', async () => {
    authApiMocks.refresh.mockRejectedValueOnce(new Error('No session'));
    const attribution: AttributionData = {
      source: 'google',
      medium: 'cpc',
      campaign: 'spring-launch',
      content: null,
      term: null,
      referrer: null,
      landingPath: '/register',
      landingUrl: 'https://example.com/register',
      gclid: null,
      fbclid: null,
      ttclid: null,
      msclkid: null,
      adId: null,
      adSetId: null,
      externalCampaignId: null,
      rawParams: null,
      firstSeenAt: '2026-04-16T00:00:00.000Z',
    };

    const attributionContext = {
      firstTouch: attribution,
      latestTouch: attribution,
      touches: [attribution],
    };

    attributionMocks.getStoredAttributionContext.mockReturnValue(attributionContext);
    authApiMocks.getProfile.mockResolvedValueOnce({
      id: 'user-2',
      email: 'new@example.com',
      name: 'New User',
    });
    authApiMocks.registerWithAttribution.mockResolvedValueOnce({
      access: 'access-1',
      user: {
        id: 'user-2',
        email: 'new@example.com',
        name: 'New User',
      },
    });

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    await act(async () => {
      await latestAuth?.register('New User', 'new@example.com', 'secret');
    });

    await waitFor(() => {
      expect(screen.getByTestId('user')).toHaveTextContent('New User');
    });

    expect(authApiMocks.registerWithAttribution).toHaveBeenCalledWith('New User', 'new@example.com', 'secret', attribution, attributionContext);
    expect(screen.getByTestId('token')).toHaveTextContent('access-1');
    expect(screen.getByTestId('user')).toHaveTextContent('New User');
    expect(telemetryMocks.identifyUserInTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-2' }),
    );
    expect(telemetryMocks.trackEvent).toHaveBeenCalledWith('auth_register', {
      method: 'password',
      source: 'google',
      medium: 'cpc',
      campaign: 'spring-launch',
    });
  });

  it('completes social auth with stored attribution and tracks new users as registrations', async () => {
    authApiMocks.refresh.mockRejectedValueOnce(new Error('No session'));
    const attribution: AttributionData = {
      source: 'google',
      medium: 'organic',
      campaign: 'brand',
      content: null,
      term: null,
      referrer: null,
      landingPath: '/login',
      landingUrl: 'https://example.com/login',
      gclid: null,
      fbclid: null,
      ttclid: null,
      msclkid: null,
      adId: null,
      adSetId: null,
      externalCampaignId: null,
      rawParams: null,
      firstSeenAt: '2026-04-16T00:00:00.000Z',
    };
    const attributionContext = {
      firstTouch: attribution,
      latestTouch: attribution,
      touches: [attribution],
    };

    attributionMocks.getStoredAttributionContext.mockReturnValue(attributionContext);
    authApiMocks.getProfile.mockResolvedValueOnce({
      id: 'user-social',
      email: 'social@example.com',
      name: 'Social User',
    });
    authApiMocks.socialLogin.mockResolvedValueOnce({
      access: 'access-social',
      isNewUser: true,
      user: {
        id: 'user-social',
        email: 'social@example.com',
        name: 'Social User',
      },
    });

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    await act(async () => {
      await latestAuth?.socialLogin('google', 'google-id-token', 'Social User');
    });

    expect(authApiMocks.socialLogin).toHaveBeenCalledWith('google', 'google-id-token', 'Social User', attribution, attributionContext);
    expect(screen.getByTestId('token')).toHaveTextContent('access-social');
    expect(screen.getByTestId('user')).toHaveTextContent('Social User');
    expect(telemetryMocks.identifyUserInTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-social' }),
    );
    expect(telemetryMocks.trackEvent).toHaveBeenCalledWith('auth_register', {
      method: 'google',
      source: 'google',
      medium: 'organic',
      campaign: 'brand',
    });
  });

  it('logs out, clears local state, and only removes AdPulse browser data', async () => {
    window.localStorage.setItem('ad-pulse-insights-view', JSON.stringify({ selectedAccountIds: ['account-1'] }));
    window.localStorage.setItem('shared-dashboard-preference', 'keep-me');
    window.sessionStorage.setItem('ad-pulse-temporary-state', 'temp-1');
    window.sessionStorage.setItem('shared-session-preference', 'keep-me-too');

    authApiMocks.refresh.mockRejectedValueOnce(new Error('No session'));
    authApiMocks.login.mockResolvedValueOnce({
      access: 'access-1',
      user: {
        id: 'user-1',
        email: 'user@example.com',
        name: 'Existing User',
      },
    });
    authApiMocks.logout.mockResolvedValueOnce(undefined);

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    await act(async () => {
      await latestAuth?.login('user@example.com', 'secret');
    });

    await waitFor(() => {
      expect(screen.getByTestId('token')).toHaveTextContent('access-1');
    });

    await act(async () => {
      await latestAuth?.logout();
    });

    expect(screen.getByTestId('token')).toHaveTextContent('none');
    expect(screen.getByTestId('user')).toHaveTextContent('none');
    expect(screen.getByTestId('message')).toHaveTextContent('Loading workspace...');
    expect(authApiMocks.logout).toHaveBeenCalledWith('access-1');
    expect(window.localStorage.getItem('ad-pulse-insights-view')).toBeNull();
    expect(window.sessionStorage.getItem('ad-pulse-temporary-state')).toBeNull();
    expect(window.localStorage.getItem('shared-dashboard-preference')).toBe('keep-me');
    expect(window.sessionStorage.getItem('shared-session-preference')).toBe('keep-me-too');
    expect(telemetryMocks.clearTelemetryUser).toHaveBeenCalled();
  });

  it('refreshProfile is a no-op without an active token', async () => {
    authApiMocks.refresh.mockRejectedValueOnce(new Error('No session'));

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('ready');
    });

    await act(async () => {
      await latestAuth?.refreshProfile();
    });

    expect(authApiMocks.getProfile).not.toHaveBeenCalled();
    expect(authApiMocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes the profile with a new access token after an unauthorized response', async () => {
    authApiMocks.refresh
      .mockResolvedValueOnce({ access: 'access-1' })
      .mockResolvedValueOnce({ access: 'access-2' });

    authApiMocks.getProfile
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'user@example.com',
        name: 'Existing User',
      })
      .mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }))
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'user@example.com',
        name: 'Updated User',
      })
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'user@example.com',
        name: 'Updated User',
      });

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user')).toHaveTextContent('Existing User');
    });

    loadingStates.length = 0;
    await act(async () => {
      await latestAuth?.refreshProfile();
    });

    await waitFor(() => {
      expect(screen.getByTestId('user')).toHaveTextContent('Updated User');
    });

    // A loading state would unmount the open page and lose unsaved input.
    expect(loadingStates).not.toContain(true);
    expect(authApiMocks.refresh).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem('ad-pulse-token')).toBeNull();
    expect(window.localStorage.getItem('ad-pulse-refresh-token')).toBeNull();
    expect(screen.getByTestId('token')).toHaveTextContent('access-2');
    expect(screen.getByTestId('user')).toHaveTextContent('Updated User');
  });

  it('rethrows refreshProfile errors that are not authorization failures', async () => {
    authApiMocks.refresh.mockResolvedValueOnce({ access: 'access-1' });

    authApiMocks.getProfile
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'user@example.com',
        name: 'Existing User',
      })
      .mockRejectedValueOnce(Object.assign(new Error('Profile unavailable'), { status: 500 }));

    render(
      <AuthProvider>
        <SessionProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user')).toHaveTextContent('Existing User');
    });

    await expect(latestAuth?.refreshProfile()).rejects.toThrow('Profile unavailable');
    expect(authApiMocks.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('useAuth', () => {
  it.each([
    ['keeps the open session when the refresh fails for a temporary reason', { status: 503 }, 'access-1', 'Test User'],
    ['ends the session when the server rejects it', { status: 401 }, 'none', 'none'],
  ])('%s', async (_case, failure, expectedToken, expectedUser) => {
    authApiMocks.refresh.mockResolvedValueOnce({ access: 'access-1' });
    authApiMocks.getProfile.mockResolvedValue({ id: 'user-1', email: 'test@example.com', name: 'Test User' });
    render(<AuthProvider><SessionProbe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('Test User'));

    authApiMocks.refresh.mockRejectedValueOnce(Object.assign(new Error('failed'), failure));
    const refreshToken = authApiMocks.registerApiTokenRefresh.mock.calls.map(([handler]) => handler).filter(Boolean).pop();
    await act(async () => { expect(await refreshToken('access-1')).toBeNull(); });

    expect(screen.getByTestId('token')).toHaveTextContent(expectedToken);
    expect(screen.getByTestId('user')).toHaveTextContent(expectedUser);
  });

  it('throws when used outside the provider', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    function OrphanProbe() {
      useAuth();
      return null;
    }

    expect(() => render(<OrphanProbe />)).toThrow('useAuth must be used within AuthProvider');

    consoleErrorSpy.mockRestore();
  });
});
