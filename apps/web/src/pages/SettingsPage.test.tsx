import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as webExtensionModule from '../webExtension';
import { SettingsPage } from './SettingsPage';

const {
  adPulseApiMock,
  authApiMock,
  settingsApiMock,
  workspaceApiMock,
  workspaceContextMock,
  logoutMock,
  refreshProfileMock,
  trackEventMock,
  captureFrontendExceptionMock,
} = vi.hoisted(() => ({
  adPulseApiMock: {
    getReportConfig: vi.fn(),
    getLatestReport: vi.fn(),
    getIntegrations: vi.fn(),
    connectTelegram: vi.fn(),
    testTelegram: vi.fn(),
    updateReportConfig: vi.fn(),
  },
  authApiMock: {
    resendVerificationEmail: vi.fn(),
  },
  settingsApiMock: {
    getProfile: vi.fn(),
    updateProfile: vi.fn(),
    requestEmailUpdate: vi.fn(),
    deleteAccount: vi.fn(),
  },
  workspaceApiMock: {
    acceptInvitation: vi.fn(),
    inviteMember: vi.fn(),
    listMembers: vi.fn(),
    previewInvitation: vi.fn(),
    removeMember: vi.fn(),
    revokeInvitation: vi.fn(),
    updateSettings: vi.fn(),
    listProviderData: vi.fn(),
  },
  workspaceContextMock: {
    canWrite: true,
    refreshWorkspaces: vi.fn(),
    selectedWorkspace: {
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'user-1',
      ownerName: 'Ops',
      ownerEmail: 'ops@example.com',
      role: 'OWNER',
      canWrite: true,
      domainRatingTarget: null as string | null,
      memberCount: 1,
      createdAt: '2026-05-21T00:00:00.000Z',
    },
  },
  logoutMock: vi.fn(),
  refreshProfileMock: vi.fn(),
  trackEventMock: vi.fn(),
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ token: 'token-1', logout: logoutMock, refreshProfile: refreshProfileMock }),
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspace: () => workspaceContextMock,
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
  authApi: authApiMock,
  settingsApi: settingsApiMock,
  workspaceApi: workspaceApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  trackEvent: trackEventMock,
  captureFrontendException: captureFrontendExceptionMock,
}));

function createReportConfig(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cfg-1',
    timezone: 'UTC',
    deliveryTime: '08:00',
    deliveryCadence: 'weekly',
    deliveryWeekday: 1,
    reportPeriod: 'yesterday',
    comparisonMode: 'previousPeriod',
    includedPlatforms: ['meta'],
    includedAccountIds: [],
    deliveryChannels: ['email'],
    isEnabled: true,
    ...overrides,
  };
}

function createProfile(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'ops@example.com',
    phoneNumber: null,
    name: 'Ops',
    bio: null,
    birthdate: null,
    profilePhotoUrl: null,
    emailVerified: true,
    emailDeliveryConfigured: true,
    telegramDeliveryConfigured: true,
    emailVerifiedAt: '2026-04-11T08:00:00.000Z',
    preferredCurrency: 'USD',
    isStaff: true,
    authConnections: { google: false, apple: false, facebook: false, password: true, phone: false },
    attribution: null,
    ...overrides,
  };
}

function renderSettingsPage(initialEntries = ['/app/settings']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <SettingsPage />
    </MemoryRouter>,
  );
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getReportConfig.mockResolvedValue(createReportConfig());
    adPulseApiMock.getLatestReport.mockResolvedValue(null);
    adPulseApiMock.getIntegrations.mockResolvedValue([
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);
    adPulseApiMock.connectTelegram.mockResolvedValue({
      deepLink: 'https://t.me/adpulse_bot?start=token-123',
      status: 'pending',
    });
    adPulseApiMock.testTelegram.mockResolvedValue(undefined);
    adPulseApiMock.updateReportConfig.mockResolvedValue(undefined);
    authApiMock.resendVerificationEmail.mockResolvedValue(undefined);
    settingsApiMock.updateProfile.mockResolvedValue(undefined);
    settingsApiMock.requestEmailUpdate.mockResolvedValue(undefined);
    settingsApiMock.deleteAccount.mockResolvedValue(undefined);
    settingsApiMock.getProfile.mockResolvedValue(createProfile());
    workspaceContextMock.canWrite = true;
    workspaceContextMock.selectedWorkspace = {
      id: 'workspace-1',
      name: 'Workspace',
      ownerUserId: 'user-1',
      ownerName: 'Ops',
      ownerEmail: 'ops@example.com',
      role: 'OWNER',
      canWrite: true,
      domainRatingTarget: null as string | null,
      memberCount: 1,
      createdAt: '2026-05-21T00:00:00.000Z',
    };
    workspaceContextMock.refreshWorkspaces.mockReset();
    workspaceContextMock.refreshWorkspaces.mockResolvedValue(undefined);
    workspaceApiMock.acceptInvitation.mockResolvedValue({ id: 'workspace-2' });
    workspaceApiMock.listProviderData.mockResolvedValue([]);
    workspaceApiMock.inviteMember.mockResolvedValue({ id: 'invite-1' });
    workspaceApiMock.listMembers.mockResolvedValue({
      members: [{ id: 'member-owner', userId: 'user-1', role: 'OWNER', name: 'Ops', email: 'ops@example.com', createdAt: '2026-05-21T00:00:00.000Z' }],
      invitations: [],
    });
    workspaceApiMock.previewInvitation.mockResolvedValue({
      email: 'ops@example.com',
      workspaceName: 'Client workspace',
      invitedByName: 'Client',
      invitedByEmail: 'client@example.com',
      expiresAt: '2026-05-28T00:00:00.000Z',
    });
    workspaceApiMock.removeMember.mockResolvedValue(undefined);
    workspaceApiMock.revokeInvitation.mockResolvedValue(undefined);
    workspaceApiMock.updateSettings.mockResolvedValue({
      id: 'workspace-1',
      name: 'Workspace',
      domainRatingTarget: null,
      updatedAt: '2026-05-21T00:00:00.000Z',
    });
  });

  it('shows the panels of the edition and tells them who is staff', async () => {
    vi.spyOn(webExtensionModule, 'webExtension').mockReturnValue({
      ...webExtensionModule.communityExtension,
      settingsSections: [({ isStaff }) => <p>{isStaff ? 'Staff panel' : 'Member panel'}</p>],
    });
    settingsApiMock.getProfile.mockResolvedValueOnce(createProfile({ isStaff: true }));

    renderSettingsPage();

    expect(await screen.findByText('Staff panel')).toBeInTheDocument();
    expect(screen.queryByText('Sign-in methods')).not.toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('ignores stale settings responses after switching workspaces', async () => {
    const firstProfile = createDeferred<ReturnType<typeof createProfile>>();
    const secondProfile = createDeferred<ReturnType<typeof createProfile>>();

    settingsApiMock.getProfile.mockReset();
    settingsApiMock.getProfile
      .mockReturnValueOnce(firstProfile.promise)
      .mockReturnValueOnce(secondProfile.promise);

    const { rerender } = renderSettingsPage();

    await waitFor(() => expect(settingsApiMock.getProfile).toHaveBeenCalledTimes(1));

    workspaceContextMock.selectedWorkspace = {
      ...workspaceContextMock.selectedWorkspace,
      id: 'workspace-2',
      name: 'Second Workspace',
    };
    rerender(
      <MemoryRouter initialEntries={['/app/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(settingsApiMock.getProfile).toHaveBeenCalledTimes(2));

    await act(async () => {
      firstProfile.resolve(createProfile({ name: 'Old Workspace User', email: 'old@example.com', isStaff: false }));
      await firstProfile.promise;
    });

    expect(screen.queryByDisplayValue('Old Workspace User')).not.toBeInTheDocument();

    await act(async () => {
      secondProfile.resolve(createProfile({ name: 'Second Workspace User', email: 'second@example.com', isStaff: false }));
      await secondProfile.promise;
    });

    expect(await screen.findByDisplayValue('Second Workspace User')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Old Workspace User')).not.toBeInTheDocument();
    expect(screen.getAllByText('second@example.com').length).toBeGreaterThan(0);
  });

  it('shows the current email in the email card even when it is not verified', async () => {
    settingsApiMock.getProfile.mockResolvedValueOnce(createProfile({ emailVerified: false }));

    renderSettingsPage();

    const emailCard = (await screen.findByRole('heading', { name: 'Email' })).closest('article');

    expect(emailCard).not.toBeNull();
    expect(within(emailCard as HTMLElement).getByText('Current email')).toBeInTheDocument();
    expect(within(emailCard as HTMLElement).getByText('ops@example.com')).toBeInTheDocument();
    expect(screen.getByText('Verify your email to improve deliverability and recovery.')).toBeInTheDocument();
  });

  it('names the teammate and workspace, cancels cleanly, and removes only after confirmation', async () => {
    const user = userEvent.setup();
    const guest = { id: 'guest-member', userId: 'guest-user', role: 'GUEST', name: 'Fran Guest', email: 'guest@example.com' };
    workspaceApiMock.listMembers.mockResolvedValueOnce({ members: [guest], invitations: [] });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      renderSettingsPage();
      const remove = await screen.findByRole('button', { name: /^Remove$/ });
      await user.click(remove);
      expect(confirm).toHaveBeenLastCalledWith('Remove Fran Guest from Workspace? They will lose access to this workspace.');
      expect(workspaceApiMock.removeMember).not.toHaveBeenCalled();
      await user.click(remove);
      expect(workspaceApiMock.removeMember).toHaveBeenCalledExactlyOnceWith('token-1', 'guest-member');
      await waitFor(() => expect(screen.queryByText('Fran Guest')).not.toBeInTheDocument());
    } finally {
      confirm.mockRestore();
    }
  });

  it('loads workspace members and sends team invitations', async () => {
    const user = userEvent.setup();
    workspaceApiMock.listMembers.mockResolvedValue({
      members: [{ id: 'member-owner', userId: 'user-1', role: 'OWNER', name: 'Ops', email: 'ops@example.com', createdAt: '2026-05-21T00:00:00.000Z' }],
      invitations: [{ id: 'invite-1', email: 'guest@example.com', role: 'GUEST', status: 'PENDING', expiresAt: '2026-05-28T00:00:00.000Z', createdAt: '2026-05-21T00:00:00.000Z' }],
    });

    renderSettingsPage();

    expect(await screen.findByText('Workspace team')).toBeInTheDocument();
    expect(screen.getByText('guest@example.com')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Invite by email'), 'new@example.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));

    await waitFor(() => {
      expect(workspaceApiMock.inviteMember).toHaveBeenCalledWith('token-1', 'new@example.com');
    });
  });

  it('lets workspace owners rename the current workspace from settings', async () => {
    const user = userEvent.setup();
    workspaceContextMock.selectedWorkspace = {
      ...workspaceContextMock.selectedWorkspace,
      name: 'Original Workspace',
      domainRatingTarget: 'old.example',
    };

    renderSettingsPage();

    const workspaceNameInput = await screen.findByLabelText('Workspace name');
    expect(workspaceNameInput).toHaveValue('Original Workspace');
    expect(screen.getByLabelText('Business domain')).toHaveValue('old.example');

    await user.clear(workspaceNameInput);
    await user.type(workspaceNameInput, 'New Client Workspace');
    await user.clear(screen.getByLabelText('Business domain'));
    await user.type(screen.getByLabelText('Business domain'), 'client.example');
    await user.click(screen.getByRole('button', { name: 'Save workspace' }));

    await waitFor(() => {
      expect(workspaceApiMock.updateSettings).toHaveBeenCalledWith('token-1', {
        name: 'New Client Workspace',
        domainRatingTarget: 'client.example',
      });
    });
    expect(workspaceContextMock.refreshWorkspaces).toHaveBeenCalledWith('workspace-1');
    expect(trackEventMock).toHaveBeenCalledWith('workspace_settings_saved', {
      domainConfigured: true,
      nameChanged: true,
    });
    expect(screen.getByText('Workspace settings saved.')).toBeInTheDocument();
  });

  it('previews and accepts workspace invitations from the settings URL', async () => {
    const user = userEvent.setup();

    renderSettingsPage(['/app/settings#workspaceInvite=invite-token']);

    expect(await screen.findByText('Client invited you to Client workspace.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await waitFor(() => {
      expect(workspaceApiMock.acceptInvitation).toHaveBeenCalledWith('token-1', 'invite-token');
    });
    expect(workspaceContextMock.refreshWorkspaces).toHaveBeenCalledWith('workspace-2');
    expect(screen.getByText('Workspace invitation accepted.')).toBeInTheDocument();
  });

  it('accepts workspace invitations without an active workspace or subscription-gated settings data', async () => {
    const user = userEvent.setup();
    workspaceContextMock.canWrite = false;
    workspaceContextMock.selectedWorkspace = null as any;

    renderSettingsPage(['/app/settings#workspaceInvite=invite-token']);

    expect(await screen.findByText('Client invited you to Client workspace.')).toBeInTheDocument();
    expect(adPulseApiMock.getReportConfig).not.toHaveBeenCalled();
    expect(settingsApiMock.getProfile).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await waitFor(() => {
      expect(workspaceApiMock.acceptInvitation).toHaveBeenCalledWith('token-1', 'invite-token');
    });
    expect(workspaceContextMock.refreshWorkspaces).toHaveBeenCalledWith('workspace-2');
  });

  it('shows the accepted invitation once and not again for another workspace', async () => {
    const user = userEvent.setup();
    const page = (
      <MemoryRouter initialEntries={['/app/settings#workspaceInvite=invite-token']}>
        <SettingsPage />
      </MemoryRouter>
    );
    const { rerender } = render(page);

    await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
    expect(await screen.findByRole('heading', { name: 'Workspace settings' })).toBeInTheDocument();
    expect(screen.getByText('Workspace invitation accepted.')).toBeInTheDocument();

    workspaceContextMock.selectedWorkspace = { ...workspaceContextMock.selectedWorkspace, id: 'workspace-3', name: 'Third Workspace' };
    rerender(
      <MemoryRouter initialEntries={['/app/settings#workspaceInvite=invite-token']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByDisplayValue('Third Workspace')).toBeInTheDocument();
    expect(screen.queryByText('Workspace invitation accepted.')).not.toBeInTheDocument();
  });

  it('asks only for the connection status while a Telegram link waits for confirmation', async () => {
    const telegram = { platform: 'telegram', accountCount: 0, selectedAccountIds: [], accounts: [] };
    adPulseApiMock.getIntegrations.mockResolvedValue([{ ...telegram, status: 'PENDING', enabled: false }]);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderSettingsPage();
    const connect = await screen.findByRole('button', { name: 'Connect Telegram' });

    vi.useFakeTimers();
    try {
      await act(async () => fireEvent.click(connect));
      expect(screen.getByText('Telegram link ready')).toBeInTheDocument();

      adPulseApiMock.getIntegrations.mockResolvedValue([{ ...telegram, status: 'CONNECTED', enabled: true }]);
      await act(async () => vi.advanceTimersByTimeAsync(2500));

      expect(screen.queryByText('Telegram link ready')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send test message' })).toBeEnabled();
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(adPulseApiMock.getIntegrations).toHaveBeenCalledTimes(2);
      expect(settingsApiMock.getProfile).toHaveBeenCalledTimes(1);
      expect(adPulseApiMock.getReportConfig).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      openSpy.mockRestore();
    }
  });

  it('distinguishes accepted invitations from workspace refresh failures', async () => {
    const user = userEvent.setup();
    workspaceContextMock.canWrite = false;
    workspaceContextMock.selectedWorkspace = null as any;
    workspaceContextMock.refreshWorkspaces.mockRejectedValueOnce(new Error('Workspace list failed'));

    renderSettingsPage(['/app/settings#workspaceInvite=invite-token']);

    await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByText('Workspace invitation accepted.')).toBeInTheDocument();
    expect(screen.getByText('Invitation accepted, but workspace access could not be refreshed. Refresh the page to continue.')).toBeInTheDocument();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), { area: 'settings_workspace_invite_refresh' });
    expect(screen.getByRole('button', { name: 'Accept invitation' })).toBeDisabled();
  });

  it('keeps members, details and deletion with the owner when somebody else may write', async () => {
    workspaceContextMock.canWrite = true;
    workspaceContextMock.selectedWorkspace = { ...workspaceContextMock.selectedWorkspace, role: 'GUEST', canWrite: true };

    renderSettingsPage();

    expect(await screen.findByText('You can work in this workspace, but only the owner can invite teammates or change workspace settings.')).toBeInTheDocument();
    expect(screen.getByText('Only the workspace owner can change workspace details.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete workspace/ })).toBeNull();
    expect(workspaceApiMock.listMembers).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Save report settings' })).toBeEnabled();
  });

  it('keeps workspace report settings read-only for guest workspaces', async () => {
    const user = userEvent.setup();
    workspaceContextMock.canWrite = false;
    workspaceContextMock.selectedWorkspace = {
      ...workspaceContextMock.selectedWorkspace,
      role: 'GUEST',
      canWrite: false,
    };

    renderSettingsPage();

    expect(await screen.findByText('Report delivery and integrations are read-only in guest workspaces.')).toBeInTheDocument();
    expect(screen.getByText('You can view this workspace, but only the owner can invite teammates or change workspace settings.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save report settings' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Save report settings' }));

    expect(adPulseApiMock.updateReportConfig).not.toHaveBeenCalled();
    expect(workspaceApiMock.listMembers).not.toHaveBeenCalled();
  });

  it('keeps account and team settings available when an unpaid workspace cannot load report settings', async () => {
    adPulseApiMock.getReportConfig.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));
    adPulseApiMock.getIntegrations.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));

    renderSettingsPage();

    expect(await screen.findByText('Workspace settings')).toBeInTheDocument();
    expect(screen.getByText('Workspace team')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByText('This workspace does not have access to this feature.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save report settings' })).not.toBeInTheDocument();
    expect(screen.queryByText('An active subscription is required for AdPulse')).not.toBeInTheDocument();
    expect(captureFrontendExceptionMock).not.toHaveBeenCalledWith(expect.any(Error), { area: 'settings_telegram_delivery_load' });
  });

  it('does not ask guest workspace members to subscribe or update workspace currency', async () => {
    const user = userEvent.setup();
    workspaceContextMock.canWrite = false;
    workspaceContextMock.selectedWorkspace = {
      ...workspaceContextMock.selectedWorkspace,
      role: 'GUEST',
      canWrite: false,
    };
    adPulseApiMock.getReportConfig.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));
    adPulseApiMock.getIntegrations.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));

    renderSettingsPage();

    expect(await screen.findByText('This workspace does not have access to this feature. Ask its owner.')).toBeInTheDocument();
    expect(screen.queryByText('This workspace does not have access to this feature.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Preferred currency')).toBeDisabled();

    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Guest Viewer');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(settingsApiMock.updateProfile).toHaveBeenCalledWith('token-1', {
        name: 'Guest Viewer',
        bio: '',
        birthdate: null,
      }, 'workspace-1');
    });
  });

  it('offers no Slack delivery, and lets a stored choice be removed (CORE-02)', async () => {
    const user = userEvent.setup();
    const first = renderSettingsPage();
    await screen.findByRole('checkbox', { name: 'Email' });
    expect(screen.queryByText(/Slack/)).not.toBeInTheDocument();
    first.unmount();

    adPulseApiMock.getReportConfig.mockResolvedValueOnce(createReportConfig({ deliveryChannels: ['email', 'slack'] }));
    renderSettingsPage();
    const slack = await screen.findByRole('checkbox', { name: 'Slack' });
    expect(slack).toBeChecked();
    await user.click(slack);
    expect(screen.queryByRole('checkbox', { name: 'Slack' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save report settings' }));
    await waitFor(() => expect(adPulseApiMock.updateReportConfig).toHaveBeenCalledWith('token-1', expect.objectContaining({ deliveryChannels: ['email'] })));
  });

  it('saves report settings while keeping report delivery controls in settings', async () => {
    const user = userEvent.setup();

    adPulseApiMock.getReportConfig.mockResolvedValueOnce(createReportConfig({
      includedPlatforms: ['meta', 'snapchat'],
      primaryKpiMode: 'auto',
      includedAccountIds: ['acct-1'],
      deliveryChannels: ['email', 'telegram'],
    }));
    adPulseApiMock.getIntegrations.mockResolvedValueOnce([
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);

    renderSettingsPage();

    expect(await screen.findByRole('checkbox', { name: 'Enable Telegram delivery' })).toBeChecked();
    expect(screen.queryByText('Platforms')).not.toBeInTheDocument();
    expect(screen.queryByText('Accounts')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Email' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Reconnect Telegram' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send test message' })).toBeInTheDocument();
    expect(screen.getByText('Use reconnect only when you want to generate a fresh Telegram link for this workspace.')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Email' }));
    await user.selectOptions(screen.getByLabelText('Delivery cadence'), 'daily');
    await user.selectOptions(screen.getByLabelText('Funnel type'), 'audienceGrowth');
    expect(screen.getByLabelText('Primary KPI')).toHaveValue('auto');
    expect(screen.getByRole('option', { name: 'Funnel default (Cost per follower)' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Primary KPI'), 'costPerFollower');

    expect(screen.queryByLabelText('Delivery weekday')).not.toBeInTheDocument();
    expect(screen.getByText(/This account is optimized for audience growth, not immediate sales\./)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save report settings' }));

    await waitFor(() => {
      expect(adPulseApiMock.updateReportConfig).toHaveBeenCalledWith('token-1', expect.objectContaining({
        deliveryCadence: 'daily',
        funnelType: 'audienceGrowth',
        primaryKpi: 'costPerFollower',
        includedPlatforms: ['meta'],
        includedAccountIds: ['acct-1'],
        deliveryChannels: ['telegram'],
      }));
    });
    expect(screen.getByText('Report settings saved.')).toBeInTheDocument();
  });

  it('lets workspace owners configure a custom report template with preview and examples', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    renderSettingsPage();

    await user.click(await screen.findByLabelText(/Custom report/));

    const editor = screen.getByLabelText('Editor');
    fireEvent.change(editor, {
      target: {
        value: 'Spend: {summary.spend}\n{for ad in ads:}\n- {ad.name}: {ad.spend}\n{endfor}',
      },
    });

    expect(screen.getByText(/Spend: \$720/)).toBeInTheDocument();
    expect(screen.getByText(/Prospecting/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Template help' }));
    const dialog = screen.getByRole('dialog', { name: 'Custom report codes' });
    expect(within(dialog).getAllByText('{summary.spend}').length).toBeGreaterThan(0);

    await user.click(within(dialog).getAllByRole('button', { name: 'Copy' })[0]);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Daily report'));
    expect(screen.getByText('Example copied. Paste it into the editor and adjust the wording.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Save report settings' }));

    await waitFor(() => {
      expect(adPulseApiMock.updateReportConfig).toHaveBeenCalledWith('token-1', expect.objectContaining({
        reportContentMode: 'custom',
        customReportTemplate: 'Spend: {summary.spend}\n{for ad in ads:}\n- {ad.name}: {ad.spend}\n{endfor}',
      }));
    });
  });

  it('shows template syntax errors in the custom report preview before save', async () => {
    const user = userEvent.setup();

    renderSettingsPage();

    await user.click(await screen.findByLabelText(/Custom report/));
    fireEvent.change(screen.getByLabelText('Editor'), {
      target: { value: '{for ad in ads:}\n{ad.name}' },
    });

    expect(screen.getByText('Template error: Missing {endfor} for a custom report loop')).toBeInTheDocument();
  });

  it('clears workspace-specific status messages when switching workspaces', async () => {
    const user = userEvent.setup();
    const { rerender } = renderSettingsPage();

    await user.click(await screen.findByRole('button', { name: 'Save report settings' }));

    expect(await screen.findByText('Report settings saved.')).toBeInTheDocument();

    workspaceContextMock.selectedWorkspace = {
      ...workspaceContextMock.selectedWorkspace,
      id: 'workspace-2',
      name: 'Second Workspace',
    };
    rerender(
      <MemoryRouter initialEntries={['/app/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.queryByText('Report settings saved.')).not.toBeInTheDocument();
    });
  });

  it('opens the Telegram connect link from report settings', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    adPulseApiMock.getIntegrations.mockResolvedValueOnce([
      { platform: 'telegram', status: 'PENDING', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: false },
    ]);

    try {
      renderSettingsPage();

      await user.click(await screen.findByRole('button', { name: 'Connect Telegram' }));

      expect(adPulseApiMock.connectTelegram).toHaveBeenCalledWith('token-1', 'workspace-1');
      expect(openSpy).toHaveBeenCalledWith('https://t.me/adpulse_bot?start=token-123', '_blank', 'noopener,noreferrer');
      expect(screen.getByText('Telegram link ready')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Open Telegram to connect' })).toHaveAttribute(
        'href',
        'https://t.me/adpulse_bot?start=token-123',
      );
    } finally {
      openSpy.mockRestore();
    }
  });

  it('shows a latest-report helper note when configured purchase goals are mostly engagement-led', async () => {
    adPulseApiMock.getLatestReport.mockResolvedValueOnce({
      id: 'run-1',
      createdAt: '2026-04-11T08:00:00.000Z',
      currency: 'USD',
      summary: {
        spend: 90,
        revenue: 0,
        roas: 0,
        conversions: 15,
        impressions: 12000,
        clicks: 140,
        ctr: 1.17,
        cpc: 0.64,
        cpa: 6,
      },
      conversionBreakdown: {
        totalConversions: 15,
        totalConversionValue: null,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          {
            platform: 'meta',
            accountId: 'account-1',
            accountName: 'Growth Account',
            campaignId: 'campaign-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            conversionKey: 'post_save',
            conversionLabel: 'Post Save',
            sourceLabel: 'Meta Pixel',
            count: 9,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'post_save' },
          },
          {
            platform: 'meta',
            accountId: 'account-1',
            accountName: 'Growth Account',
            campaignId: 'campaign-1',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            conversionKey: 'post_reaction',
            conversionLabel: 'Post Reaction',
            sourceLabel: 'Meta Pixel',
            count: 6,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'post_reaction' },
          },
        ],
      },
      message: 'Latest report',
      rows: [{
        platform: 'meta',
        accountId: 'account-1',
        accountName: 'Growth Account',
        campaignId: 'campaign-1',
        campaignName: 'Retargeting',
        status: 'ACTIVE',
        spend: 90,
        impressions: 12000,
        clicks: 140,
        ctr: 1.17,
        cpc: 0.64,
        cpm: 7.5,
        conversions: 15,
        cpa: 6,
        revenue: 0,
        roas: 0,
        deltas: {},
      }],
      issues: [],
      topCampaigns: [],
      periodStart: '2026-04-10T00:00:00.000Z',
      periodEnd: '2026-04-10T23:59:59.999Z',
      comparisonStart: null,
      comparisonEnd: null,
    });

    renderSettingsPage();

    expect(await screen.findByText('Latest report check: This account is configured for direct response with purchase as the primary KPI, but current tracked outcomes are mostly diagnostic events. Confirm that primary KPI and tracked outcomes reflect your real goal.')).toBeInTheDocument();
  });

  it('keeps unsaved report settings when the profile is saved', async () => {
    const user = userEvent.setup();
    renderSettingsPage();
    const deliveryTime = await screen.findByLabelText('Delivery time');
    await user.clear(deliveryTime);
    await user.type(deliveryTime, '21:45');

    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByText('Profile updated.')).toBeInTheDocument();
    await waitFor(() => expect(settingsApiMock.getProfile).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('Delivery time')).toHaveValue('21:45');
    expect(adPulseApiMock.getReportConfig).toHaveBeenCalledTimes(1);
  });

  it('saves profile changes, reloads the page data, and refreshes the auth profile', async () => {
    const user = userEvent.setup();

    renderSettingsPage();

    await user.clear(await screen.findByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Ops Lead');
    await user.type(screen.getByLabelText('Bio'), 'Daily triage');
    await user.type(screen.getByLabelText('Birthdate'), '2026-04-12');
    await user.selectOptions(screen.getByLabelText('Preferred currency'), 'GBP');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(settingsApiMock.updateProfile).toHaveBeenCalledWith('token-1', {
        name: 'Ops Lead',
        bio: 'Daily triage',
        birthdate: '2026-04-12',
        preferredCurrency: 'GBP',
      }, 'workspace-1');
    });
    await waitFor(() => expect(settingsApiMock.getProfile).toHaveBeenCalledTimes(2));
    expect(refreshProfileMock).toHaveBeenCalledTimes(1);
    expect(trackEventMock).toHaveBeenCalledWith('settings_profile_saved');
    expect(screen.getByText('Profile updated.')).toBeInTheDocument();
  });

  it('surfaces profile-save failures and reports them to telemetry', async () => {
    const user = userEvent.setup();
    settingsApiMock.updateProfile.mockRejectedValueOnce(new Error('Profile is locked'));

    renderSettingsPage();

    await user.click(await screen.findByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), { area: 'settings_profile' });
    });
    expect(screen.getByText('Profile is locked')).toBeInTheDocument();
    expect(refreshProfileMock).not.toHaveBeenCalled();
  });

  it('announces results where they stay visible, and lets the person dismiss them', async () => {
    const user = userEvent.setup();
    settingsApiMock.updateProfile.mockRejectedValueOnce(new Error('Profile is locked'));
    renderSettingsPage();

    await user.click(await screen.findByRole('button', { name: 'Save profile' }));
    const failure = await screen.findByText('Profile is locked');
    expect(failure.closest('[role="alert"]')).not.toBeNull();
    expect(failure.closest('.toast-stack')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Profile is locked')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect((await screen.findByText('Profile updated.')).closest('[role="status"]')).not.toBeNull();
  });

  it('disables everything that needs email or Telegram, with the reason, when the server has neither', async () => {
    settingsApiMock.getProfile.mockResolvedValueOnce(createProfile({ emailVerified: false, emailDeliveryConfigured: false, telegramDeliveryConfigured: false }));
    renderSettingsPage();

    expect(await screen.findByRole('button', { name: 'Resend verification email' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Request email update' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send invite' })).toBeDisabled();
    expect(screen.getByLabelText('Invite by email')).toBeDisabled();
    expect(await screen.findByRole('button', { name: 'Reconnect Telegram' })).toBeDisabled();
    expect(screen.getAllByText(/This server has no email service/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/This server has no Telegram report bot/)).toBeInTheDocument();
  });

  it('requests an email update with trimmed input and clears the field on success', async () => {
    const user = userEvent.setup();

    renderSettingsPage();

    const emailField = await screen.findByLabelText('New email address');
    await user.type(emailField, '  next@example.com  ');
    await user.click(screen.getByRole('button', { name: 'Request email update' }));

    await waitFor(() => expect(settingsApiMock.requestEmailUpdate).toHaveBeenCalledWith('token-1', 'next@example.com'));
    expect(screen.getByText('Check your new inbox for a verification link.')).toBeInTheDocument();
    expect(emailField).toHaveValue('');
  });

  it('resends verification emails for unverified accounts and shows confirmation', async () => {
    const user = userEvent.setup();
    settingsApiMock.getProfile.mockResolvedValueOnce(createProfile({ emailVerified: false }));

    renderSettingsPage();

    await user.click(await screen.findByRole('button', { name: 'Resend verification email' }));

    await waitFor(() => expect(authApiMock.resendVerificationEmail).toHaveBeenCalledWith('token-1'));
    expect(trackEventMock).toHaveBeenCalledWith('settings_email_verification_resent');
    expect(screen.getByText('Verification email sent.')).toBeInTheDocument();
  });

  it('lets the user sign out from the session card', async () => {
    const user = userEvent.setup();

    renderSettingsPage();

    await user.click(await screen.findByRole('button', { name: 'Sign out' }));

    expect(logoutMock).toHaveBeenCalledTimes(1);
  });

  it('requires typed confirmation before account deletion can be submitted', async () => {
    const user = userEvent.setup();

    renderSettingsPage();

    const deleteButton = await screen.findByRole('button', { name: 'Delete account' });

    expect(deleteButton).toBeDisabled();
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'delete');
    expect(deleteButton).toBeDisabled();
    await user.clear(screen.getByLabelText('Type DELETE to confirm'));
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    expect(deleteButton).toBeEnabled();
    expect(settingsApiMock.deleteAccount).not.toHaveBeenCalled();
  });

  it('deletes the account and logs out after a successful request', async () => {
    const user = userEvent.setup();

    renderSettingsPage();

    await user.type(await screen.findByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.type(await screen.findByLabelText('Confirm with password if required'), 'super-secret');
    await user.click(screen.getByRole('button', { name: 'Delete account' }));

    await waitFor(() => expect(settingsApiMock.deleteAccount).toHaveBeenCalledWith('token-1', 'super-secret'));
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });

  it('shows the initial loading error when settings data cannot be loaded', async () => {
    adPulseApiMock.getReportConfig.mockRejectedValueOnce(new Error('Unable to load settings'));

    renderSettingsPage();

    expect(await screen.findByText('Unable to load settings')).toBeInTheDocument();
  });

  it('lists the authorizations that are still open before it signs out', async () => {
    const user = userEvent.setup();
    settingsApiMock.deleteAccount.mockResolvedValueOnce({ revocations: [
      { provider: 'linkedin', label: 'LinkedIn', outcome: 'manual', manualRevocation: 'Open Permitted services.' },
    ] });
    renderSettingsPage();
    await user.type(await screen.findByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(screen.getByRole('button', { name: 'Delete account' }));

    expect(await screen.findByText(/Open Permitted services/)).toBeInTheDocument();
    expect(logoutMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces account-deletion failures without logging out', async () => {
    const user = userEvent.setup();
    settingsApiMock.deleteAccount.mockRejectedValueOnce(new Error('Deletion requires recent login'));

    renderSettingsPage();

    await user.type(await screen.findByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.type(await screen.findByLabelText('Confirm with password if required'), 'super-secret');
    await user.click(screen.getByRole('button', { name: 'Delete account' }));

    await waitFor(() => {
      expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), { area: 'settings_delete_account' });
    });
    expect(screen.getByText('Deletion requires recent login')).toBeInTheDocument();
    expect(logoutMock).not.toHaveBeenCalled();
  });
});
