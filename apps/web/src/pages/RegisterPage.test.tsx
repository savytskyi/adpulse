import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RegisterPage } from './RegisterPage';

const { authContextMocks, telemetryMocks } = vi.hoisted(() => ({
  authContextMocks: {
    register: vi.fn(),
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

function FromStateEcho() {
  const location = useLocation();
  const from = (location.state as { from?: unknown } | null)?.from;

  return <div>{typeof from === 'string' ? from : 'no-from-state'}</div>;
}

describe('RegisterPage', () => {
  beforeEach(() => {
    authContextMocks.register.mockReset();
    authContextMocks.socialLogin.mockReset();
    authContextMocks.loading = false;
    authContextMocks.loadingMessage = 'Loading workspace...';
    authContextMocks.token = null;
    telemetryMocks.captureFrontendException.mockReset();
  });

  it('submits registration details, shows the pending state, and navigates on success', async () => {
    const user = userEvent.setup();
    let resolveRegister!: () => void;
    authContextMocks.register.mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveRegister = resolve;
      }),
    );

    render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route element={<RegisterPage />} path="/register" />
          <Route element={<div>Insights screen</div>} path="/app/insights" />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Name')).toHaveAttribute('autocomplete', 'name');
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password');

    await user.type(screen.getByLabelText('Name'), 'Growth Operator');
    await user.type(screen.getByLabelText('Email'), 'ops@example.com');
    await user.type(screen.getByLabelText('Password'), 'super-secret');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(authContextMocks.register).toHaveBeenCalledWith('Growth Operator', 'ops@example.com', 'super-secret');
    expect(screen.getByRole('button', { name: 'Creating account...' })).toBeDisabled();

    resolveRegister();

    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    expect(telemetryMocks.captureFrontendException).not.toHaveBeenCalled();
  });

  it('returns new invited users to the invitation URL after registration', async () => {
    const user = userEvent.setup();
    authContextMocks.register.mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={[{ pathname: '/register', state: { from: '/app/settings#workspaceInvite=invite-token' } }]}>
        <Routes>
          <Route element={<RegisterPage />} path="/register" />
          <Route element={<div>Invitation settings screen</div>} path="/app/settings" />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Name'), 'Invited User');
    await user.type(screen.getByLabelText('Email'), 'guest@example.com');
    await user.type(screen.getByLabelText('Password'), 'super-secret');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Invitation settings screen')).toBeInTheDocument();
  });

  it('preserves invitation return state when navigating to login', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={[{ pathname: '/register', state: { from: '/app/settings#workspaceInvite=invite-token' } }]}>
        <Routes>
          <Route element={<RegisterPage />} path="/register" />
          <Route element={<FromStateEcho />} path="/login" />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('link', { name: 'Sign in' }));

    expect(await screen.findByText('/app/settings#workspaceInvite=invite-token')).toBeInTheDocument();
  });

  it('shows the auth bootstrap state before rendering the form', () => {
    authContextMocks.loading = true;
    authContextMocks.loadingMessage = 'Reconnecting to server...';

    render(
      <MemoryRouter initialEntries={['/register']}>
        <RegisterPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Reconnecting to server...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument();
  });

  it('submits Apple signup and navigates on success', async () => {
    const user = userEvent.setup();
    authContextMocks.socialLogin.mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route element={<RegisterPage />} path="/register" />
          <Route element={<div>Insights screen</div>} path="/app/insights" />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Continue with Apple' }));

    expect(authContextMocks.socialLogin).toHaveBeenCalledWith('apple', 'apple-id-token', 'Apple User');
    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    expect(telemetryMocks.captureFrontendException).not.toHaveBeenCalled();
  });

  it('shows a social signup error and reports it to telemetry', async () => {
    const user = userEvent.setup();
    const error = new Error('Token validation failed');
    authContextMocks.socialLogin.mockRejectedValue(error);

    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));

    expect(await screen.findByText('Token validation failed')).toBeInTheDocument();
    expect(authContextMocks.socialLogin).toHaveBeenCalledWith('google', 'google-id-token', undefined);
    expect(telemetryMocks.captureFrontendException).toHaveBeenCalledWith(error, { area: 'auth_register' });
  });

  it('redirects an existing refreshed session away from registration', async () => {
    authContextMocks.token = 'access-1';

    render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route element={<RegisterPage />} path="/register" />
          <Route element={<div>Insights screen</div>} path="/app/insights" />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument();
  });

  it('shows the API error and reports it to telemetry when registration fails', async () => {
    const user = userEvent.setup();
    const error = new Error('Email already in use');
    authContextMocks.register.mockRejectedValue(error);

    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Name'), 'Growth Operator');
    await user.type(screen.getByLabelText('Email'), 'ops@example.com');
    await user.type(screen.getByLabelText('Password'), 'super-secret');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Email already in use')).toBeInTheDocument();
    expect(telemetryMocks.captureFrontendException).toHaveBeenCalledWith(error, { area: 'auth_register' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create account' })).not.toBeDisabled());
  });
});
