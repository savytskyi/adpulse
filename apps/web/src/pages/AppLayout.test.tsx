import { authApi } from '../lib/api';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { lazy, useEffect } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTopNavActionControl, useTopNavAudienceCalculationControl, useTopNavDateRangeControl } from '../context/TopNavContext';
import { AppTopNav } from '../components/AppTopNav';
import type { IntegrationReconnectWarning } from '../lib/integrationReconnectWarnings';
import { THEME_STORAGE_KEY } from '../lib/theme';
import * as webExtensionModule from '../webExtension';
import { useWorkspaceFeatureAccess } from '../context/WorkspaceFeatureAccess';
import { workspaceAccessDeniedEvent } from '../lib/workspaceAccess';
import { AppLayout } from './AppLayout';

/** An edition with one page that only people with write access should see. */
function addPlansPage() {
  vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
    ...webExtensionModule.communityExtension,
    accountMenuItems: [{ label: 'Plans', to: '/app/plans', requiresWrite: true }],
  });
}

const mockUseAuth = vi.fn();
const mockUseIntegrationReconnectWarnings = vi.fn<() => IntegrationReconnectWarning[]>(() => []);
const mockUseWorkspace = vi.fn();
const ownerWorkspace = {
  id: 'workspace-owner',
  name: 'Owner Workspace',
  ownerUserId: 'user-1',
  ownerName: 'Test User',
  ownerEmail: 'test@example.com',
  role: 'OWNER' as const,
  canWrite: true,
  memberCount: 1,
  createdAt: '2026-05-21T00:00:00.000Z',
};

vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../hooks/useIntegrationReconnectWarnings', () => ({
  useIntegrationReconnectWarnings: () => mockUseIntegrationReconnectWarnings(),
}));

vi.mock('../context/WorkspaceContext', () => ({
  WorkspaceProvider: ({ children }: any) => children,
  useWorkspace: () => mockUseWorkspace(),
}));

function buildWorkspaceContext(overrides: Record<string, unknown> = {}) {
  return {
    workspaces: [ownerWorkspace],
    selectedWorkspace: ownerWorkspace,
    selectedWorkspaceId: ownerWorkspace.id,
    loading: false,
    error: null,
    canWrite: true,
    createWorkspace: vi.fn(),
    selectWorkspace: vi.fn(),
    refreshWorkspaces: vi.fn(),
    ...overrides,
  };
}

function stubColorSchemePreference(initialTheme: 'dark' | 'light' = 'dark') {
  let matches = initialTheme === 'light';
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mediaQueryList = {
    media: '(prefers-color-scheme: light)',
    get matches() {
      return matches;
    },
    onchange: null,
    addEventListener: vi.fn((event: string, listener: (event: MediaQueryListEvent) => void) => {
      if (event === 'change') listeners.add(listener);
    }),
    removeEventListener: vi.fn((event: string, listener: (event: MediaQueryListEvent) => void) => {
      if (event === 'change') listeners.delete(listener);
    }),
    addListener: vi.fn((listener: (event: MediaQueryListEvent) => void) => listeners.add(listener)),
    removeListener: vi.fn((listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener)),
    dispatchLightMode(nextMatches: boolean) {
      matches = nextMatches;
      const event = { matches, media: mediaQueryList.media } as MediaQueryListEvent;
      listeners.forEach((listener) => listener(event));
    },
  };

  vi.stubGlobal('matchMedia', vi.fn(() => mediaQueryList));
  return mediaQueryList;
}

describe('AppLayout', () => {
  beforeEach(() => {
    if (vi.isMockFunction(webExtensionModule.webExtension)) vi.mocked(webExtensionModule.webExtension).mockRestore();
    mockUseAuth.mockReset();
    mockUseWorkspace.mockReset();
    mockUseWorkspace.mockReturnValue(buildWorkspaceContext());
    mockUseIntegrationReconnectWarnings.mockReset();
    mockUseIntegrationReconnectWarnings.mockReturnValue([]);
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-theme-preference');
    document.documentElement.style.colorScheme = '';
    stubColorSchemePreference('dark');
  });

  it('waits for access, opens billing for the inactive owner, and mounts the report after reactivation', async () => {
    const user = userEvent.setup();
    const getAccess = vi.fn().mockResolvedValueOnce({ isActive: false })
      .mockResolvedValueOnce({ isActive: false }).mockResolvedValueOnce({ isActive: true });
    const mountReport = vi.fn();
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      getWorkspaceAccess: getAccess,
      accessPrompt: { ...webExtensionModule.communityExtension.accessPrompt, action: { label: 'Go to billing', to: '/app/billing' } },
    });
    mockUseAuth.mockReturnValue({ token: 'token-1' });
    function Reports() {
      useEffect(mountReport, []);
      return <h1>Reports ready</h1>;
    }

    render(
      <MemoryRouter initialEntries={['/app/reports/general']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<Reports />} path="reports/general" />
            <Route element={<Link to="/app/reports/general">Back to reports</Link>} path="billing" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole('link', { name: 'Go to billing' }));
    expect(mountReport).not.toHaveBeenCalled();
    await user.click(screen.getByRole('link', { name: 'Back to reports' }));
    await expect.poll(() => getAccess.mock.calls.length).toBe(3);
    expect(await screen.findByRole('heading', { name: 'Reports ready' })).toBeVisible();
    expect(mountReport).toHaveBeenCalledTimes(1);
  });

  it('rechecks when the server withdraws access and lets the guest check after reactivation', async () => {
    const user = userEvent.setup();
    const getAccess = vi.fn().mockResolvedValueOnce({ isActive: true })
      .mockResolvedValueOnce({ isActive: false }).mockResolvedValueOnce({ isActive: true });
    mockUseAuth.mockReturnValue({ token: 'token-1' });
    mockUseWorkspace.mockReturnValue(buildWorkspaceContext({
      selectedWorkspace: { ...ownerWorkspace, role: 'GUEST', canWrite: false },
    }));
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      getWorkspaceAccess: getAccess,
    });

    render(
      <MemoryRouter initialEntries={['/app/pages']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<h1>Pages ready</h1>} path="pages" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('heading', { name: 'Pages ready' });
    fireEvent(window, new CustomEvent(workspaceAccessDeniedEvent, { detail: 'another-workspace' }));
    expect(getAccess).toHaveBeenCalledTimes(1);
    fireEvent(window, new CustomEvent(workspaceAccessDeniedEvent, { detail: ownerWorkspace.id }));
    const retry = await screen.findByRole('button', { name: 'Check access again' });
    expect(screen.queryByRole('heading', { name: 'Pages ready' })).not.toBeInTheDocument();
    await user.click(retry);
    expect(await screen.findByRole('heading', { name: 'Pages ready' })).toBeVisible();
    expect(getAccess).toHaveBeenCalledTimes(3);
  });

  it('opens Integrations but no report while a workspace may only connect providers, under the notice of the edition', async () => {
    mockUseAuth.mockReturnValue({ token: 'token-1' });
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      getWorkspaceAccess: async () => ({ isActive: false, canConnect: true }),
      WorkspaceNotice: () => <p>Connect a provider to begin.</p>,
    });
    function Access() { return <h1>Access: {useWorkspaceFeatureAccess()}</h1>; }
    const open = (path: string) => render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<Access />} path="integrations" />
            <Route element={<Access />} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const integrations = open('/app/integrations');
    expect(await screen.findByRole('heading', { name: 'Access: connect' })).toBeVisible();
    expect(screen.getByText('Connect a provider to begin.')).toBeVisible();
    integrations.unmount();

    open('/app/insights');
    expect(await screen.findByText('Access required')).toBeVisible();
    expect(screen.getByText('Connect a provider to begin.')).toBeVisible();
    expect(screen.queryByRole('heading', { name: /^Access:/ })).not.toBeInTheDocument();
  });

  it('keeps workspace settings available if the entitlement check fails', async () => {
    mockUseAuth.mockReturnValue({ token: 'token-1' });
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      getWorkspaceAccess: vi.fn().mockRejectedValue(new Error('Entitlement service unavailable')),
    });

    render(
      <MemoryRouter initialEntries={['/app/settings']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<h1>Workspace settings</h1>} path="settings" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to check workspace access.');
    expect(screen.getByRole('heading', { name: 'Workspace settings' })).toBeVisible();
  });

  it('gives an inactive guest one explanation without mounting the restricted page', async () => {
    mockUseAuth.mockReturnValue({ token: 'token-1' });
    mockUseWorkspace.mockReturnValue(buildWorkspaceContext({
      selectedWorkspace: { ...ownerWorkspace, role: 'GUEST', canWrite: false },
    }));
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      getWorkspaceAccess: async () => ({ isActive: false }),
      accessPrompt: { ...webExtensionModule.communityExtension.accessPrompt, guest: 'The workspace owner controls access.', action: { label: 'Go to billing', to: '/app/billing' } },
    });

    render(
      <MemoryRouter initialEntries={['/app/pages']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<h1>Pages ready</h1>} path="pages" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('The workspace owner controls access.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Go to billing' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pages ready' })).not.toBeInTheDocument();
  });

  it('keeps the workspace navigation visible while a protected page loads', async () => {
    let finish!: (module: { default: () => JSX.Element }) => void;
    const SlowPage = lazy(() => new Promise<{ default: () => JSX.Element }>((resolve) => {
      finish = resolve;
    }));
    mockUseAuth.mockReturnValue({ token: 'token-1' });

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<SlowPage />} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Loading page');
    expect(screen.getByRole('link', { name: 'Reports' })).toBeVisible();
    await act(async () => finish({ default: () => <h1>Insights loaded</h1> }));
    expect(screen.getByRole('heading', { name: 'Insights loaded' })).toBeVisible();
  });

  it('keeps the workspace navigation visible after a render failure and retries the page', async () => {
    const user = userEvent.setup();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const suppressExpectedError = (event: ErrorEvent) => {
      if (event.error?.message === 'test route render failure') event.preventDefault();
    };
    window.addEventListener('error', suppressExpectedError);
    let fail = true;
    function FailingPage() {
      if (fail) throw new Error('test route render failure');
      return <h1>Insights recovered</h1>;
    }
    mockUseAuth.mockReturnValue({ token: 'token-1' });

    try {
      render(
        <MemoryRouter initialEntries={['/app/insights']}>
          <Routes>
            <Route element={<AppLayout />} path="/app">
              <Route element={<FailingPage />} path="insights" />
            </Route>
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByRole('alert')).toHaveTextContent('This page could not be displayed.');
      expect(screen.getByRole('link', { name: 'Reports' })).toBeVisible();
      fail = false;
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.getByRole('heading', { name: 'Insights recovered' })).toBeVisible();
    } finally {
      window.removeEventListener('error', suppressExpectedError);
      consoleError.mockRestore();
    }
  });

  it('shows the email verification banner for unverified users', async () => {
    vi.stubEnv('VITE_ADPULSE_EMAIL_AUTH_ENABLED', 'true');
    vi.spyOn(authApi, 'capabilities').mockResolvedValue({ emailAuth: true });
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: false,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Dashboard</div>} index />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Email not yet verified')).toBeInTheDocument();
  });

  it('does not ask for verification on an installation without email', () => {
    vi.stubEnv('VITE_ADPULSE_EMAIL_AUTH_ENABLED', 'false');
    try {
      mockUseAuth.mockReturnValue({
        user: { id: 'user-1', email: 'test@example.com', name: 'Test User', emailVerified: false },
      });

      render(
        <MemoryRouter initialEntries={['/app']}>
          <Routes>
            <Route element={<AppLayout />} path="/app">
              <Route element={<div>Dashboard</div>} index />
            </Route>
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.queryByText('Email not yet verified')).not.toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does not show the banner for verified users', () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Dashboard</div>} index />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Email not yet verified')).not.toBeInTheDocument();
  });

  it('does not render routed content while the selected workspace is loading', () => {
    mockUseWorkspace.mockReturnValue(buildWorkspaceContext({ loading: true, selectedWorkspace: null, selectedWorkspaceId: null, workspaces: [] }));
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Dashboard</div>} index />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('Loading workspace...').length).toBeGreaterThan(0);
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it('does not render routed content without workspace access', () => {
    mockUseWorkspace.mockReturnValue(buildWorkspaceContext({ selectedWorkspace: null, selectedWorkspaceId: null, workspaces: [] }));
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Dashboard</div>} index />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Workspace access is required.')).toBeInTheDocument();
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it('renders settings invitation routes without selected workspace access', () => {
    mockUseWorkspace.mockReturnValue(buildWorkspaceContext({ selectedWorkspace: null, selectedWorkspaceId: null, workspaces: [] }));
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app/settings#workspaceInvite=invite-token']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Invite settings route</div>} path="settings" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Invite settings route')).toBeInTheDocument();
    expect(screen.queryByText('Workspace access is required.')).not.toBeInTheDocument();
  });

  it('remounts routed content when the selected workspace changes', () => {
    const guestWorkspace = {
      ...ownerWorkspace,
      id: 'workspace-guest',
      name: 'Guest Workspace',
      ownerUserId: 'owner-2',
      ownerName: 'Client',
      ownerEmail: 'client@example.com',
      role: 'GUEST' as const,
      canWrite: false,
      memberCount: 2,
    };
    let selectedWorkspace: typeof ownerWorkspace | typeof guestWorkspace = ownerWorkspace;
    let mountCount = 0;

    function RoutedContent() {
      useEffect(() => {
        mountCount += 1;
      }, []);

      return <div>Workspace content</div>;
    }

    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });
    mockUseWorkspace.mockImplementation(() => buildWorkspaceContext({
      workspaces: [ownerWorkspace, guestWorkspace],
      selectedWorkspace,
      selectedWorkspaceId: selectedWorkspace.id,
      canWrite: selectedWorkspace.canWrite,
    }));

    const view = render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<RoutedContent />} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Workspace content')).toBeInTheDocument();
    expect(mountCount).toBe(1);

    selectedWorkspace = guestWorkspace;
    view.rerender(
      <MemoryRouter initialEntries={['/app/insights']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<RoutedContent />} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Workspace content')).toBeInTheDocument();
    expect(mountCount).toBe(2);
  });

  it('shows reconnect warnings below the shared top navigation', () => {
    mockUseAuth.mockReturnValue({
      token: 'token-1',
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });
    mockUseIntegrationReconnectWarnings.mockReturnValue([
      {
        category: 'ad',
        href: '/app/integrations?integrationType=ad&integration=meta#integration-ad-meta',
        key: 'ad:meta',
        label: 'Meta',
        provider: 'meta',
      },
    ]);

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Insights content</div>} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const reconnectBanner = screen.getByRole('alert', { name: 'Integration reconnect required' });
    expect(reconnectBanner).toHaveTextContent('Meta needs to be reconnected.');
    expect(within(reconnectBanner).getByRole('link', { name: 'Open Integrations' })).toHaveAttribute(
      'href',
      '/app/integrations?integrationType=ad&integration=meta#integration-ad-meta',
    );
    expect(screen.getByRole('navigation', { name: 'Primary' }).compareDocumentPosition(reconnectBanner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['initials without a photo', { name: 'Test User' }, 'SPAN', 'TU'],
    ['initials, also when an older server still names Gravatar', { name: 'Test User', gravatarUrl: 'https://gravatar.com/avatar/test-hash' }, 'SPAN', 'TU'],
    ['the first and the last name', { name: ' ольга  maria Šimić ' }, 'SPAN', 'ОŠ'],
    ['one letter of an address', { name: '' }, 'SPAN', 'T'],
    ['the uploaded photo', { name: 'Test User', profilePhotoUrl: 'https://cdn.example.com/test.png' }, 'IMG', ''],
  ])('shows %s (CORE-03)', (_label, person, tag, text) => {
    mockUseAuth.mockReturnValue({ user: { id: 'user-1', email: 'test@example.com', profilePhotoUrl: null, emailVerified: true, ...person } });
    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <Routes><Route element={<AppLayout />} path="/app"><Route element={<div>Insights content</div>} path="insights" /></Route></Routes>
      </MemoryRouter>,
    );
    const avatar = document.querySelector('.adpulse-user-chip__avatar');
    expect([avatar?.tagName, avatar?.textContent]).toEqual([tag, text]);
    expect([...document.querySelectorAll('img')].map(({ src }) => src)).toEqual(tag === 'IMG' ? ['https://cdn.example.com/test.png'] : []);
  });

  it('uses the shared top navigation instead of the sidebar for app pages', async () => {
    const user = userEvent.setup();
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        profilePhotoUrl: null,
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Insights content</div>} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(primaryNav).getByRole('link', { name: 'Insights' })).toHaveAttribute('href', '/app/insights');
    expect(within(primaryNav).getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/app/reports');
    expect(within(primaryNav).getByRole('link', { name: 'Conversations' })).toHaveAttribute('href', '/app/conversations');
    expect(within(primaryNav).queryByRole('link', { name: 'Overview' })).not.toBeInTheDocument();
    expect(within(primaryNav).queryByRole('link', { name: 'Integrations' })).not.toBeInTheDocument();
    expect(within(primaryNav).queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument();
    expect(within(primaryNav).queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
    const avatar = document.querySelector('.adpulse-user-chip__avatar');
    expect(avatar?.tagName).toBe('SPAN');
    expect(avatar).toHaveTextContent(/^TU$/);
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    expect(within(accountMenu).getByText('test@example.com')).toBeInTheDocument();
    expect(within(accountMenu).getByRole('link', { name: 'Integrations' })).toHaveAttribute('href', '/app/integrations');
    expect(within(accountMenu).queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument();
    const settingsItem = within(accountMenu).getByRole('link', { name: 'Settings' });
    expect(settingsItem).toHaveAttribute('href', '/app/settings');
    const themeSwitch = within(accountMenu).getByRole('group', { name: 'Theme' });
    expect(settingsItem.compareDocumentPosition(themeSwitch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(themeSwitch).getByRole('button', { name: 'Light theme' })).toHaveAttribute('title', 'Light');
    expect(within(themeSwitch).getByRole('button', { name: 'Dark theme' })).toHaveAttribute('title', 'Dark');
    expect(within(themeSwitch).getByRole('button', { name: 'Dark theme' })).toHaveClass('is-active');
    expect(within(themeSwitch).getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(themeSwitch).getByRole('button', { name: 'System theme' })).toHaveAttribute('title', 'System');
    expect(within(themeSwitch).queryByText(/Dark|Light|System/)).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    await user.click(screen.getByText('Insights content'));
    expect(screen.queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('shows the pages of the edition to people with write access', async () => {
    const user = userEvent.setup();
    addPlansPage();
    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav selectedWorkspace={ownerWorkspace} user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }} workspaces={[ownerWorkspace]} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));

    const links = within(screen.getByRole('navigation', { name: 'Account links' })).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(['Integrations', 'Plans', 'Settings']);
    vi.restoreAllMocks();
  });

  it.each([[1, false], [2, true]])('with %i workspaces, shows a page for several workspaces: %s', async (count, isShown) => {
    const user = userEvent.setup();
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension, accountMenuItems: [{ label: 'Clients', to: '/app/clients', minWorkspaces: 2 }],
    });
    // A read-only workspace is selected: the condition is about how many there are, not about write access.
    const guestWorkspace = { ...ownerWorkspace, role: 'GUEST' as const, canWrite: false };
    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav selectedWorkspace={guestWorkspace} user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }} workspaces={[guestWorkspace, { ...ownerWorkspace, id: 'second' }].slice(0, count)} />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    expect(screen.queryAllByRole('link', { name: 'Clients' })).toHaveLength(isShown ? 1 : 0);
    vi.restoreAllMocks();
  });

  it.each([['OWNER', undefined, true], ['GUEST', 'HELPER', true], ['GUEST', undefined, false]] as const)('lets the edition decide who sees a page (%s, %s): %s', async (role, grantedRole, isShown) => {
    const user = userEvent.setup();
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      accountMenuItems: [{ label: 'Tasks', to: '/app/tasks', isVisible: (workspace) => workspace.role === 'OWNER' || workspace.grantedRole === 'HELPER' }],
    });
    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav selectedWorkspace={{ ...ownerWorkspace, role, canWrite: false, grantedRole }} user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }} workspaces={[]} />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    expect(screen.queryAllByRole('link', { name: 'Tasks' })).toHaveLength(isShown ? 1 : 0);
    vi.restoreAllMocks();
  });

  it('hides owner-only pages of the edition for read-only workspaces', async () => {
    const user = userEvent.setup();
    addPlansPage();
    const readOnlyWorkspace = {
      id: 'workspace-guest',
      name: 'Client Workspace',
      ownerUserId: 'owner-1',
      ownerName: 'Owner User',
      ownerEmail: 'owner@example.com',
      role: 'GUEST' as const,
      canWrite: false,
      memberCount: 2,
      createdAt: '2026-05-21T00:00:00.000Z',
    };

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav
          selectedWorkspace={readOnlyWorkspace}
          user={{ id: 'guest-1', email: 'guest@example.com', name: 'Guest User' }}
          workspaces={[readOnlyWorkspace]}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));

    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    expect(within(accountMenu).getByRole('link', { name: 'Integrations' })).toHaveAttribute('href', '/app/integrations');
    expect(within(accountMenu).queryByRole('link', { name: 'Plans' })).not.toBeInTheDocument();
    expect(within(accountMenu).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/app/settings');
    vi.restoreAllMocks();
  });

  it('shows report scope counts in the closed account chip when reports are filtered', () => {
    render(
      <MemoryRouter initialEntries={['/app/reports/business']}>
        <AppTopNav
          reportAccountFilterControl={{
            adAccountOptions: [
              { groupValue: 'meta', label: 'Meta Account 1', value: 'meta:account-1' },
              { groupValue: 'meta', label: 'Meta Account 2', value: 'meta:account-2' },
              { groupValue: 'google', label: 'Google Account', value: 'google:account-1' },
            ],
            adAccountScopeValues: ['meta:account-1', 'meta:account-2'],
            adAccountValues: [],
            audienceSourceOptions: [{ label: 'Instagram', value: 'audience-1' }],
            audienceSourceValues: [],
            id: 'reports',
            onAdAccountChange: vi.fn(),
            onAudienceSourceChange: vi.fn(),
            onPaymentProviderChange: vi.fn(),
            paymentProviderOptions: [
              { label: 'Stripe', value: 'stripe' },
              { label: 'WayForPay', value: 'wayforpay' },
            ],
            paymentProviderValues: ['stripe'],
          }}
          selectedWorkspace={ownerWorkspace}
          user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }}
          workspaces={[ownerWorkspace]}
        />
      </MemoryRouter>,
    );

    const scopeBadge = screen.getByText('Ads: 2/3, Aud: All, Pmnt: 1/2');
    expect(scopeBadge).toHaveClass('adpulse-user-chip__scope-badge');
    expect(screen.getByText('Owner Workspace')).toBeInTheDocument();
  });

  it('traps focus inside the account menu and restores focus on Escape', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav
          selectedWorkspace={ownerWorkspace}
          user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }}
          workspaces={[ownerWorkspace]}
        />
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: 'Open account menu' });
    await user.click(trigger);

    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    const closeButton = within(accountMenu).getByRole('button', { name: 'Close account menu' });
    await waitFor(() => expect(closeButton).toHaveFocus());

    const lastFocusableButton = within(within(accountMenu).getByRole('group', { name: 'Theme' }))
      .getByRole('button', { name: 'System theme' });
    lastFocusableButton.focus();
    await user.tab();
    expect(closeButton).toHaveFocus();

    await user.tab({ shift: true });
    expect(lastFocusableButton).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Account menu' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    const reopenedAccountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    const reopenedCloseButton = within(reopenedAccountMenu).getByRole('button', { name: 'Close account menu' });
    await waitFor(() => expect(reopenedCloseButton).toHaveFocus());

    await user.click(reopenedCloseButton);
    expect(screen.queryByRole('dialog', { name: 'Account menu' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('hides owner-only pages of the edition while workspace access is unresolved', async () => {
    const user = userEvent.setup();
    addPlansPage();

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav
          selectedWorkspace={null}
          user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }}
          workspaces={[]}
          workspacesLoading
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));

    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    expect(within(accountMenu).queryByRole('link', { name: 'Plans' })).not.toBeInTheDocument();
    expect(within(accountMenu).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/app/settings');
    vi.restoreAllMocks();
  });

  it('lists owned and invited workspaces and wires switch/create actions', async () => {
    const user = userEvent.setup();
    const guestWorkspace = {
      id: 'workspace-guest',
      name: 'Client Workspace',
      ownerUserId: 'owner-1',
      ownerName: 'Owner User',
      ownerEmail: 'owner@example.com',
      role: 'GUEST' as const,
      canWrite: false,
      memberCount: 2,
      createdAt: '2026-05-21T00:00:00.000Z',
    };
    const onWorkspaceChange = vi.fn();
    const onWorkspaceCreate = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav
          onWorkspaceChange={onWorkspaceChange}
          onWorkspaceCreate={onWorkspaceCreate}
          selectedWorkspace={ownerWorkspace}
          user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }}
          workspaces={[ownerWorkspace, guestWorkspace]}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    const switcher = within(accountMenu).getByRole('combobox', { name: 'Active workspace' });

    expect(within(accountMenu).queryByText('Workspace')).not.toBeInTheDocument();
    expect(within(switcher).getByRole('option', { name: 'Owner Workspace' })).toBeInTheDocument();
    expect(within(switcher).getByRole('option', { name: 'Client Workspace (read-only)' })).toBeInTheDocument();
    expect(within(switcher).getByRole('option', { name: '+ New workspace' })).toBeInTheDocument();
    expect(within(accountMenu).queryByRole('textbox', { name: 'New workspace name' })).not.toBeInTheDocument();

    await user.selectOptions(switcher, guestWorkspace.id);
    expect(onWorkspaceChange).toHaveBeenCalledWith(guestWorkspace.id);

    await user.selectOptions(switcher, within(switcher).getByRole('option', { name: '+ New workspace' }));
    expect(within(accountMenu).queryByText('New workspace')).not.toBeInTheDocument();
    const createWorkspaceButton = within(accountMenu).getByRole('button', { name: 'Create workspace' });
    expect(createWorkspaceButton).toBeDisabled();

    await user.type(within(accountMenu).getByRole('textbox', { name: 'New workspace name' }), 'New Brand');
    await user.click(createWorkspaceButton);

    expect(onWorkspaceCreate).toHaveBeenCalledWith('New Brand');
  });

  it('allows creating a first workspace when no workspace is selected', async () => {
    const user = userEvent.setup();
    const onWorkspaceCreate = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav
          onWorkspaceCreate={onWorkspaceCreate}
          selectedWorkspace={null}
          user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }}
          workspaces={[]}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    const switcher = within(accountMenu).getByRole('combobox', { name: 'Active workspace' });

    expect(switcher).not.toBeDisabled();
    expect(within(switcher).getByRole('option', { name: 'Select workspace' })).toBeDisabled();

    await user.selectOptions(switcher, within(switcher).getByRole('option', { name: '+ New workspace' }));
    await user.type(within(accountMenu).getByRole('textbox', { name: 'New workspace name' }), 'First Brand');
    await user.click(within(accountMenu).getByRole('button', { name: 'Create workspace' }));

    expect(onWorkspaceCreate).toHaveBeenCalledWith('First Brand');
  });

  it('keeps the create form open on workspace create failure and clears it when switching back', async () => {
    const user = userEvent.setup();
    const readOnlyWorkspace = {
      id: 'workspace-guest',
      name: 'Client Workspace',
      ownerUserId: 'owner-1',
      ownerName: 'Owner User',
      ownerEmail: 'owner@example.com',
      role: 'GUEST' as const,
      canWrite: false,
      memberCount: 2,
      createdAt: '2026-05-21T00:00:00.000Z',
    };
    const onWorkspaceChange = vi.fn();
    const onWorkspaceCreate = vi.fn().mockRejectedValue(new Error('Workspace already exists'));

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav
          onWorkspaceChange={onWorkspaceChange}
          onWorkspaceCreate={onWorkspaceCreate}
          selectedWorkspace={readOnlyWorkspace}
          user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }}
          workspaces={[readOnlyWorkspace, ownerWorkspace]}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    const switcher = within(accountMenu).getByRole('combobox', { name: 'Active workspace' });

    expect(within(accountMenu).getByText(/You can view this workspace/)).toBeInTheDocument();

    await user.selectOptions(switcher, within(switcher).getByRole('option', { name: '+ New workspace' }));
    expect(within(accountMenu).queryByText(/You can view this workspace/)).not.toBeInTheDocument();

    const workspaceNameInput = within(accountMenu).getByRole('textbox', { name: 'New workspace name' });
    await user.type(workspaceNameInput, ' Duplicate Brand ');
    await user.click(within(accountMenu).getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => expect(onWorkspaceCreate).toHaveBeenCalledWith('Duplicate Brand'));
    expect(await within(accountMenu).findByText('Workspace already exists')).toBeInTheDocument();
    expect(workspaceNameInput).toHaveValue(' Duplicate Brand ');

    await user.selectOptions(switcher, ownerWorkspace.id);

    expect(onWorkspaceChange).toHaveBeenCalledWith(ownerWorkspace.id);
    expect(within(accountMenu).queryByRole('textbox', { name: 'New workspace name' })).not.toBeInTheDocument();
    expect(within(accountMenu).queryByText('Workspace already exists')).not.toBeInTheDocument();
  });

  it('disambiguates duplicate workspace names in the switcher', async () => {
    const user = userEvent.setup();
    const duplicateOwnedWorkspace = {
      ...ownerWorkspace,
      id: 'workspace-owned-duplicate',
      name: 'Shared Brand',
    };
    const secondDuplicateOwnedWorkspace = {
      ...ownerWorkspace,
      id: 'workspace-owned-duplicate-2',
      name: 'Shared Brand',
    };
    const duplicateGuestWorkspace = {
      id: 'workspace-guest-duplicate',
      name: 'Shared Brand',
      ownerUserId: 'owner-2',
      ownerName: 'Client Owner',
      ownerEmail: 'client@example.com',
      role: 'GUEST' as const,
      canWrite: false,
      memberCount: 2,
      createdAt: '2026-05-21T00:00:00.000Z',
    };

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <AppTopNav
          selectedWorkspace={duplicateOwnedWorkspace}
          user={{ id: 'user-1', email: 'test@example.com', name: 'Test User' }}
          workspaces={[duplicateOwnedWorkspace, secondDuplicateOwnedWorkspace, duplicateGuestWorkspace]}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const switcher = within(screen.getByRole('dialog', { name: 'Account menu' })).getByRole('combobox', { name: 'Active workspace' });

    expect(within(switcher).getByRole('option', { name: 'Shared Brand - owned by you - workspace-owned-duplicate' })).toBeInTheDocument();
    expect(within(switcher).getByRole('option', { name: 'Shared Brand - owned by you - workspace-owned-duplicate-2' })).toBeInTheDocument();
    expect(within(switcher).getByRole('option', { name: 'Shared Brand - client@example.com (read-only)' })).toBeInTheDocument();
  });

  it('switches and persists the app theme from the account menu', async () => {
    const user = userEvent.setup();
    const colorScheme = stubColorSchemePreference('light');
    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app/insights']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<div>Insights content</div>} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.documentElement).toHaveAttribute('data-theme-preference', 'dark');

    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const themeSwitch = screen.getByRole('group', { name: 'Theme' });
    const lightButton = within(themeSwitch).getByRole('button', { name: 'Light theme' });
    const darkButton = within(themeSwitch).getByRole('button', { name: 'Dark theme' });
    const systemButton = within(themeSwitch).getByRole('button', { name: 'System theme' });

    await user.click(lightButton);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(document.documentElement).toHaveAttribute('data-theme-preference', 'light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('"light"');
    expect(lightButton).toHaveAttribute('aria-pressed', 'true');

    await user.click(systemButton);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(document.documentElement).toHaveAttribute('data-theme-preference', 'system');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('"system"');
    expect(systemButton).toHaveAttribute('aria-pressed', 'true');

    act(() => colorScheme.dispatchLightMode(false));
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'dark'));
    expect(document.documentElement).toHaveAttribute('data-theme-preference', 'system');

    await user.click(darkButton);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.documentElement).toHaveAttribute('data-theme-preference', 'dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('"dark"');
    expect(darkButton).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the shared top navigation and global date picker on reports', async () => {
    const user = userEvent.setup();
    const handleAudienceBasisChange = vi.fn();
    const handleApply = vi.fn();
    const handleChangeClick = vi.fn();

    function ReportsContent() {
      useTopNavActionControl({ id: 'reports', label: '+ Change', onClick: handleChangeClick });
      useTopNavDateRangeControl({
        id: 'reports',
        label: 'Global date range',
        onApply: handleApply,
        value: { startDate: '2026-04-01', endDate: '2026-04-14' },
      });
      useTopNavAudienceCalculationControl({
        id: 'reports',
        onChange: handleAudienceBasisChange,
        value: 'new_audience',
      });

      return <div>Reports content</div>;
    }

    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app/reports']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<ReportsContent />} path="reports" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Change' }));
    expect(handleChangeClick).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    expect(screen.getByRole('radio', { name: 'All new follows' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Net-positive follows' }));
    expect(handleAudienceBasisChange).toHaveBeenCalledWith('net_growth');
    await user.click(await screen.findByRole('button', { name: /Global date range:/ }));
    await user.click(screen.getByRole('button', { name: 'Last week' }));
    expect(handleApply).toHaveBeenCalledTimes(1);
  });

  it('does not keep a stale date picker when moving between date-range pages', async () => {
    const user = userEvent.setup();

    function ReportsContent() {
      useTopNavDateRangeControl({
        id: 'reports',
        label: 'Global date range',
        onApply: vi.fn(),
        value: { startDate: '2026-04-01', endDate: '2026-04-14' },
      });

      return <div>Reports content</div>;
    }

    mockUseAuth.mockReturnValue({
      user: {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: true,
      },
    });

    render(
      <MemoryRouter initialEntries={['/app/reports']}>
        <Routes>
          <Route element={<AppLayout />} path="/app">
            <Route element={<ReportsContent />} path="reports" />
            <Route element={<div>Insights content without registered range</div>} path="insights" />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('button', { name: /Global date range:/ })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Insights' }));

    expect(await screen.findByText('Insights content without registered range')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Global date range:/ })).not.toBeInTheDocument();
  });
});
