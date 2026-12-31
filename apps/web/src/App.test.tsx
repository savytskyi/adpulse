import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { authApi } from './lib/api';
import * as webExtensionModule from './webExtension';

const mockUseAuth = vi.fn();
const mockAuthProvider = vi.fn(({ children }: { children: ReactNode }) => <>{children}</>);

vi.mock('./context/AuthContext', () => ({
  AuthProvider: (props: { children: ReactNode }) => mockAuthProvider(props),
  useAuth: () => mockUseAuth(),
}));

vi.mock('./context/WorkspaceContext', () => ({
  WorkspaceProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useWorkspace: () => ({
    canWrite: true,
    error: null,
    loading: false,
    refreshWorkspaces: vi.fn(),
    selectWorkspace: vi.fn(),
    selectedWorkspace: {
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'user-1',
      ownerName: 'Operator',
      ownerEmail: 'ops@example.com',
      role: 'OWNER',
      canWrite: true,
      memberCount: 1,
      createdAt: '2026-05-21T00:00:00.000Z',
    },
    selectedWorkspaceId: 'workspace-1',
    workspaces: [],
  }),
}));

vi.mock('./lib/telemetry', () => ({
  trackPageView: vi.fn(),
}));

vi.mock('./hooks/useIntegrationReconnectWarnings', () => ({
  useIntegrationReconnectWarnings: () => [],
}));

vi.mock('./pages/InsightsPage', () => ({
  InsightsPage: () => <div>Insights screen</div>,
}));

vi.mock('./pages/IntegrationsPage', () => ({
  IntegrationsPage: () => <div>Integrations screen</div>,
}));

vi.mock('./pages/LoginPage', async () => {
  const router = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');

  return {
    LoginPage: () => {
      const location = router.useLocation();
      const state = location.state as { from?: unknown } | null;
      const from = typeof state?.from === 'string' ? state.from : null;

      return (
        <div>
          Login screen
          {from ? <span>Requested route: {from}</span> : null}
        </div>
      );
    },
  };
});

vi.mock('./pages/NotFoundPage', () => ({
  NotFoundPage: () => <div>Not found screen</div>,
}));

vi.mock('./pages/PublicSmartLinkPage', () => ({
  PublicSmartLinkPage: () => <div>Public smart link page</div>,
}));

vi.mock('./pages/RegisterPage', () => ({
  RegisterPage: () => <div>Register screen</div>,
}));

vi.mock('./pages/ForgotPasswordPage', () => ({
  ForgotPasswordPage: () => <div>Forgot password screen</div>,
}));

vi.mock('./pages/ResetPasswordPage', () => ({
  ResetPasswordPage: () => <div>Reset password screen</div>,
}));

vi.mock('./pages/ReportsPage', () => ({
  ReportsPage: () => <div>Reports screen</div>,
}));

vi.mock('./pages/SmartLinkPagesPage', () => ({
  SmartLinkPagesPage: () => <div>Pages screen</div>,
}));

vi.mock('./pages/SettingsPage', () => ({
  SettingsPage: () => <div>Settings screen</div>,
}));

describe('App routing', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();
    mockAuthProvider.mockClear();
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({
      token: 'token-1',
      loading: false,
      loadingMessage: 'Loading...',
      user: {
        id: 'user-1',
        name: 'Operator',
        email: 'ops@example.com',
        emailVerified: true,
      },
      logout: vi.fn(),
    });
  });

  it('redirects /app to /app/insights for signed-in users', async () => {
    window.history.replaceState({}, '', '/app');

    render(<App />);

    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/app/insights'));
  });

  it('redirects legacy overview links to insights', async () => {
    window.history.replaceState({}, '', '/app/overview');

    render(<App />);

    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/app/insights'));
  });

  it('redirects base reports links to the tab route while preserving filters', async () => {
    window.history.replaceState({}, '', '/app/reports?tab=ads&range=last-30-days#summary');

    render(<App />);

    expect(await screen.findByText('Reports screen')).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/app/reports/ads');
      expect(window.location.search).toBe('?range=last-30-days');
      expect(window.location.hash).toBe('#summary');
    });
  });

  it('redirects base reports links to the General tab by default', async () => {
    window.history.replaceState({}, '', '/app/reports?range=last-30-days#summary');

    render(<App />);

    expect(await screen.findByText('Reports screen')).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/app/reports/general');
      expect(window.location.search).toBe('?range=last-30-days');
      expect(window.location.hash).toBe('#summary');
    });
  });

  it('redirects / to /app/insights for signed-in users', async () => {
    window.history.replaceState({}, '', '/');

    render(<App />);

    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/app/insights'));
  });

  it('redirects signed-out users to /login from protected routes', async () => {
    mockUseAuth.mockReturnValue({
      token: null,
      loading: false,
      loadingMessage: 'Loading...',
      user: null,
      logout: vi.fn(),
    });
    window.history.replaceState({}, '', '/app');

    render(<App />);

    expect(await screen.findByText('Login screen')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });

  it('preserves the requested protected deep link when redirecting to login', async () => {
    mockUseAuth.mockReturnValue({
      token: null,
      loading: false,
      loadingMessage: 'Loading...',
      user: null,
      logout: vi.fn(),
    });
    window.history.replaceState({}, '', '/app/reports?range=last-30-days#summary');

    render(<App />);

    expect(await screen.findByText('Login screen')).toBeInTheDocument();
    expect(await screen.findByText('Requested route: /app/reports?range=last-30-days#summary')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });

  it('redirects signed-out users from the root route to /login', async () => {
    mockUseAuth.mockReturnValue({
      token: null,
      loading: false,
      loadingMessage: 'Loading...',
      user: null,
      logout: vi.fn(),
    });
    window.history.replaceState({}, '', '/');

    render(<App />);

    expect(await screen.findByText('Login screen')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });

  it('shows the auth loading message while bootstrapping', () => {
    mockUseAuth.mockReturnValue({
      token: null,
      loading: true,
      loadingMessage: 'Reconnecting to server...',
      user: null,
      logout: vi.fn(),
    });
    window.history.replaceState({}, '', '/app');

    render(<App />);

    expect(screen.getByText('Reconnecting to server...')).toBeInTheDocument();
  });

  it('scrolls to the top when navigating to a different page', async () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

    window.history.replaceState({}, '', '/app/insights');

    render(<App />);

    expect(await screen.findByText('Insights screen')).toBeInTheDocument();
    scrollToSpy.mockClear();

    await act(async () => {
      window.history.pushState({}, '', '/app/reports');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(await screen.findByText('Reports screen')).toBeInTheDocument();
    expect(scrollToSpy).toHaveBeenCalledWith({ left: 0, top: 0 });
  });

  it('does not scroll to the top when only the query string changes', async () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

    window.history.replaceState({}, '', '/app/reports/business');

    render(<App />);

    expect(await screen.findByText('Reports screen')).toBeInTheDocument();
    scrollToSpy.mockClear();

    await act(async () => {
      window.history.pushState({}, '', '/app/reports/business?range=last-30-days');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await waitFor(() => expect(window.location.search).toBe('?range=last-30-days'));
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('renders the catch-all route for unknown paths', async () => {
    window.history.replaceState({}, '', '/totally-missing');

    render(<App />);

    expect(await screen.findByText('Not found screen')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/totally-missing'));
  });

  it('renders the public smart link page route without requiring auth', async () => {
    mockUseAuth.mockReturnValue({
      token: null,
      loading: false,
      loadingMessage: 'Loading...',
      user: null,
      logout: vi.fn(),
    });
    window.history.replaceState({}, '', '/p/demo-page');

    render(<App />);

    expect(await screen.findByText('Public smart link page')).toBeInTheDocument();
    expect(mockAuthProvider).not.toHaveBeenCalled();
    expect(mockUseAuth).not.toHaveBeenCalled();
  });

  it('keeps malformed public smart link paths outside auth bootstrap', async () => {
    mockUseAuth.mockReturnValue({
      token: null,
      loading: false,
      loadingMessage: 'Loading...',
      user: null,
      logout: vi.fn(),
    });
    window.history.replaceState({}, '', '/p');

    render(<App />);

    expect(await screen.findByText('Public smart link page')).toBeInTheDocument();
    expect(mockAuthProvider).not.toHaveBeenCalled();
    expect(mockUseAuth).not.toHaveBeenCalled();
  });

  it('opens the member pages of an edition without the app around them, and asks for a sign-in first', async () => {
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension, memberRoutes: [{ path: 'shared/:id', element: <div>Member screen</div> }],
    });
    window.history.replaceState({}, '', '/shared/one');
    const { unmount } = render(<App />);
    expect(await screen.findByText('Member screen')).toBeInTheDocument();
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    unmount();

    mockUseAuth.mockReturnValue({ token: null, loading: false, loadingMessage: 'Loading...', user: null });
    window.history.replaceState({}, '', '/shared/join#code');
    render(<App />);
    expect(await screen.findByText('Requested route: /shared/join#code')).toBeInTheDocument();
  });

  it('has no billing page, and adds the pages of an edition for signed-in people', async () => {
    mockUseAuth.mockReturnValue({ token: 'token-1', loading: false, loadingMessage: '', user: { id: 'user-1', name: 'Operator' } });
    window.history.pushState({}, '', '/app/billing');
    const { unmount } = render(<App />);
    expect(await screen.findByText('Not found screen')).toBeInTheDocument();
    unmount();

    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension, appRoutes: [{ path: 'billing', element: <p>Edition page</p> }],
    });
    render(<App />);
    expect(await screen.findByText('Edition page')).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('hands a provider callback to the edition that started it, and all others to the integrations page', async () => {
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      appRoutes: [{ path: 'connect', element: <p>Edition page</p> }],
      resolveIntegrationCallback: (params) => (params.get('state') === 'own' ? '/app/connect?state=own' : null),
    });
    mockUseAuth.mockReturnValue({ token: 'token', user: { id: 'user-1' }, loading: false });
    window.history.replaceState({}, '', '/app/integrations?platform=meta&code=a&state=other');
    const { unmount } = render(<App />);
    expect(await screen.findByText('Integrations screen')).toBeInTheDocument();
    unmount();

    window.history.replaceState({}, '', '/app/integrations?platform=meta&code=a&state=own');
    render(<App />);
    expect(await screen.findByText('Edition page')).toBeInTheDocument();
    expect(screen.queryByText('Integrations screen')).not.toBeInTheDocument();
    expect(window.location.search).toBe('?state=own');
    vi.restoreAllMocks();
  });

  it.each([
    ['/register', 'Registration unavailable', 'Register screen'],
    ['/forgot-password', 'Password reset unavailable', 'Forgot password screen'],
    ['/auth/reset-password/fixture/expired', 'Password reset unavailable', 'Reset password screen'],
    ['/reset-password/fixture/expired', 'Password reset unavailable', 'Reset password screen'],
  ])('explains unavailable email auth at %s even with the UI flag enabled', async (path, title, form) => {
    vi.stubEnv('VITE_ADPULSE_EMAIL_AUTH_ENABLED', 'true');
    vi.spyOn(authApi, 'capabilities').mockResolvedValue({ emailAuth: false });
    window.history.replaceState({}, '', path);
    try {
      render(<App />);
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
      expect(screen.queryByText(form)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
    } finally {
      vi.unstubAllEnvs();
    }
  });

});
