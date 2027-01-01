import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { authApi } from '../lib/api';
import * as webExtensionModule from '../webExtension';
import { LoginPage, resolvePostLoginPath } from './LoginPage';

const { authContextMocks, telemetryMocks } = vi.hoisted(() => ({
  authContextMocks: {
    login: vi.fn(),
    socialLogin: vi.fn(),
    loading: false,
    loadingMessage: 'Loading workspace...',
    token: null as string | null,
  },
  telemetryMocks: {
    captureFrontendException: vi.fn(),
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => authContextMocks,
}));

vi.mock('../lib/telemetry', () => telemetryMocks);

vi.mock('../components/SocialAuthButtons', () => ({
  SocialAuthButtons: ({ disabled, onAuthenticate }: {
    disabled?: boolean;
    onAuthenticate: (credentials: { provider: 'google' | 'apple'; authToken: string; name?: string }) => void;
  }) => (
    <div>
      <button disabled={disabled} onClick={() => onAuthenticate({ provider: 'google', authToken: 'google-id-token' })} type="button">
        Continue with Google
      </button>
      <button disabled={disabled} onClick={() => onAuthenticate({ provider: 'apple', authToken: 'apple-id-token', name: 'Apple User' })} type="button">
        Continue with Apple
      </button>
    </div>
  ),
}));

function LocationEcho() {
  const location = useLocation();

  return <div>{`${location.pathname}${location.search}${location.hash}`}</div>;
}

function FromStateEcho() {
  const location = useLocation();
  const from = (location.state as { from?: unknown } | null)?.from;

  return <div>{typeof from === 'string' ? from : 'no-from-state'}</div>;
}

describe('LoginPage', () => {
  beforeEach(() => {
    authContextMocks.login.mockReset();
    authContextMocks.socialLogin.mockReset();
    authContextMocks.loading = false;
    authContextMocks.loadingMessage = 'Loading workspace...';
    authContextMocks.token = null;
    telemetryMocks.captureFrontendException.mockReset();
  });

  it('resolves only protected app paths as post-login destinations', () => {
    expect(resolvePostLoginPath('/app/reports?range=last-30-days#summary')).toBe(
      '/app/reports?range=last-30-days#summary',
    );
    expect(resolvePostLoginPath('/app')).toBe('/app');
    expect(resolvePostLoginPath(' /app/billing ')).toBe('/app/billing');
    expect(resolvePostLoginPath('https://evil.example/app/reports')).toBe('/app/insights');
    expect(resolvePostLoginPath('//evil.example/app/reports')).toBe('/app/insights');
    expect(resolvePostLoginPath('/login')).toBe('/app/insights');
    expect(resolvePostLoginPath('/application')).toBe('/app/insights');
  });

  it('also returns to a member page of the edition', () => {
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension, memberRoutes: [{ path: 'shared/:id', element: <div /> }],
    });
    expect(resolvePostLoginPath('/shared/join#code')).toBe('/shared/join#code');
    for (const path of ['//shared/one', '/\\shared/one', 'https://evil.example/shared/one', '/shared', '/shared/one/two']) expect(resolvePostLoginPath(path)).toBe('/app/insights');
    vi.restoreAllMocks();
  });

  it('submits credentials, shows the pending state, and navigates on success', async () => {
    const user = userEvent.setup();
    let resolveLogin!: () => void;
    authContextMocks.login.mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveLogin = resolve;
      }),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route element={<LoginPage />} path="/login" />
          <Route element={<div>Insights screen</div>} path="/app/insights" />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');

    await user.type(screen.getByLabelText('Email'), 'ops@example.com');
    await user.type(screen.getByLabelText('Password'), 'super-secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(authContextMocks.login).toHaveBeenCalledWith('ops@example.com', 'super-secret');
    expect(screen.getByRole('button', { name: 'Signing in...' })).toBeDisabled();

    resolveLogin();

    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    expect(telemetryMocks.captureFrontendException).not.toHaveBeenCalled();
  });

  it('shows the auth bootstrap state before rendering the form', () => {
    authContextMocks.loading = true;
    authContextMocks.loadingMessage = 'Reconnecting to server...';

    render(
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Reconnecting to server...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('submits Google sign-in and navigates on success', async () => {
    const user = userEvent.setup();
    authContextMocks.socialLogin.mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route element={<LoginPage />} path="/login" />
          <Route element={<div>Insights screen</div>} path="/app/insights" />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));

    expect(authContextMocks.socialLogin).toHaveBeenCalledWith('google', 'google-id-token', undefined);
    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    expect(telemetryMocks.captureFrontendException).not.toHaveBeenCalled();
  });

  it('shows a social auth error and reports it to telemetry', async () => {
    const user = userEvent.setup();
    const error = new Error('Token validation failed');
    authContextMocks.socialLogin.mockRejectedValue(error);

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Continue with Apple' }));

    expect(await screen.findByText('Token validation failed')).toBeInTheDocument();
    expect(authContextMocks.socialLogin).toHaveBeenCalledWith('apple', 'apple-id-token', 'Apple User');
    expect(telemetryMocks.captureFrontendException).toHaveBeenCalledWith(error, { area: 'auth_login' });
  });

  it('redirects an existing refreshed session away from login', async () => {
    authContextMocks.token = 'access-1';

    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/app/reports?range=last-30-days#summary' } }]}>
        <Routes>
          <Route element={<LoginPage />} path="/login" />
          <Route element={<LocationEcho />} path="/app/reports" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('/app/reports?range=last-30-days#summary')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('navigates to the requested protected route after login', async () => {
    const user = userEvent.setup();
    authContextMocks.login.mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/app/reports?range=last-30-days#summary' } }]}>
        <Routes>
          <Route element={<LoginPage />} path="/login" />
          <Route element={<LocationEcho />} path="/app/reports" />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Email'), 'ops@example.com');
    await user.type(screen.getByLabelText('Password'), 'super-secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('/app/reports?range=last-30-days#summary')).toBeInTheDocument();
  });

  it('preserves invitation return state when navigating to registration', async () => {
    vi.stubEnv('VITE_ADPULSE_EMAIL_AUTH_ENABLED', 'true');
    vi.spyOn(authApi, 'capabilities').mockResolvedValue({ emailAuth: true });
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/app/settings#workspaceInvite=invite-token' } }]}>
        <Routes>
          <Route element={<LoginPage />} path="/login" />
          <Route element={<FromStateEcho />} path="/register" />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole('link', { name: 'Create an account' }));

    expect(await screen.findByText('/app/settings#workspaceInvite=invite-token')).toBeInTheDocument();
  });

  it('shows the API error and reports it to telemetry when login fails', async () => {
    const user = userEvent.setup();
    const error = new Error('Invalid email or password');
    authContextMocks.login.mockRejectedValue(error);

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Email'), 'ops@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(telemetryMocks.captureFrontendException).toHaveBeenCalledWith(error, { area: 'auth_login' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).not.toBeDisabled());
  });
});
