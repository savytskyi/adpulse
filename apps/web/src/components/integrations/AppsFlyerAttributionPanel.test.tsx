import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppsFlyerAttributionPanel } from './AppsFlyerAttributionPanel';

describe('AppsFlyerAttributionPanel', () => {
  it('requires an API token and complete app identifiers before connecting', async () => {
    const user = userEvent.setup();

    render(
      <AppsFlyerAttributionPanel
        apps={[]}
        isWorking={false}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={null}
      />,
    );

    const section = screen.getByRole('heading', { name: 'AppsFlyer' }).closest('section') as HTMLElement;
    await user.click(within(section).getByRole('button', { name: 'Expand AppsFlyer' }));

    const connectButton = within(section).getByRole('button', { name: 'Connect AppsFlyer' });
    expect(connectButton).toBeDisabled();

    await user.type(within(section).getByLabelText('App name'), 'Pulse iOS');
    await user.type(within(section).getByLabelText('External app ID'), 'pulse-ios');
    expect(connectButton).toBeDisabled();

    await user.type(within(section).getByLabelText('API token'), 'api-token-1234567890');
    expect(connectButton).toBeEnabled();

    await user.clear(within(section).getByLabelText('External app ID'));
    expect(connectButton).toBeDisabled();
  });

  it('submits a connection payload with app configuration', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <AppsFlyerAttributionPanel
        apps={[]}
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={null}
      />,
    );

    const section = screen.getByRole('heading', { name: 'AppsFlyer' }).closest('section') as HTMLElement;
    await user.click(within(section).getByRole('button', { name: 'Expand AppsFlyer' }));
    await user.type(within(section).getByLabelText('Workspace name'), 'Growth Workspace');
    await user.type(within(section).getByLabelText('API token'), 'api-token-1234567890');
    await user.type(within(section).getByLabelText('Webhook secret'), 'webhook-secret');
    await user.type(within(section).getByLabelText('App name'), 'Pulse iOS');
    await user.type(within(section).getByLabelText('External app ID'), 'pulse-ios');
    await user.click(within(section).getByRole('button', { name: 'Connect AppsFlyer' }));

    expect(onConnect).toHaveBeenCalledWith(expect.objectContaining({
      accountName: 'Growth Workspace',
      apiToken: 'api-token-1234567890',
      webhookSecret: 'webhook-secret',
      apps: [expect.objectContaining({
        name: 'Pulse iOS',
        externalAppId: 'pulse-ios',
        appPlatform: 'ios',
      })],
    }));
  });

  it('normalizes multiple app drafts and clears only secret fields after a successful connect', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <AppsFlyerAttributionPanel
        apps={[]}
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={null}
      />,
    );

    const section = screen.getByRole('heading', { name: 'AppsFlyer' }).closest('section') as HTMLElement;
    await user.click(within(section).getByRole('button', { name: 'Expand AppsFlyer' }));
    await user.type(within(section).getByLabelText('Workspace name'), '  Growth Workspace  ');
    await user.type(within(section).getByLabelText('External account ID'), ' workspace-42 ');
    await user.type(within(section).getByLabelText('API token'), ' api-token-1234567890 ');
    await user.type(within(section).getByLabelText('Webhook secret'), ' webhook-secret ');

    await user.type(within(section).getByLabelText('App name'), ' Android App ');
    await user.type(within(section).getByLabelText('External app ID'), ' com.example.android ');
    await user.selectOptions(within(section).getByLabelText('Platform'), 'android');
    await user.type(within(section).getByLabelText('Bundle ID / package name'), ' com.example.android ');
    await user.clear(within(section).getByLabelText('Timezone'));
    await user.clear(within(section).getByLabelText('Currency'));
    await user.type(within(section).getByLabelText('Currency'), 'eur');

    await user.click(within(section).getByRole('button', { name: 'Add another app' }));
    await user.type(within(section).getAllByLabelText('App name')[1], ' Web App ');
    await user.type(within(section).getAllByLabelText('External app ID')[1], ' web-app ');
    await user.selectOptions(within(section).getAllByLabelText('Platform')[1], 'other');
    await user.clear(within(section).getAllByLabelText('Currency')[1]);
    await user.click(within(section).getAllByLabelText('Include this app in attribution reporting')[1]);

    await user.click(within(section).getByRole('button', { name: 'Connect AppsFlyer' }));

    expect(onConnect).toHaveBeenCalledWith({
      accountName: 'Growth Workspace',
      externalAccountId: 'workspace-42',
      apiToken: 'api-token-1234567890',
      webhookSecret: 'webhook-secret',
      apps: [
        {
          externalAppId: 'com.example.android',
          name: 'Android App',
          appPlatform: 'android',
          bundleId: 'com.example.android',
          appStoreId: null,
          timezone: null,
          currency: 'EUR',
          isSelected: true,
        },
        {
          externalAppId: 'web-app',
          name: 'Web App',
          appPlatform: 'other',
          bundleId: null,
          appStoreId: null,
          timezone: 'UTC',
          currency: null,
          isSelected: false,
        },
      ],
    });
    expect((within(section).getByLabelText('API token') as HTMLInputElement).value).toBe('');
    expect((within(section).getByLabelText('Webhook secret') as HTMLInputElement).value).toBe('');
    expect((within(section).getByLabelText('Workspace name') as HTMLInputElement).value).toBe('  Growth Workspace  ');
  });

  it('shows webhook setup without rendering stored secret values', async () => {
    const user = userEvent.setup();

    render(
      <AppsFlyerAttributionPanel
        apps={[]}
        isWorking={false}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={{
          provider: 'appsflyer',
          label: 'AppsFlyer',
          status: 'CONNECTED',
          isConfigured: true,
          accountName: 'Growth Workspace',
          lastSyncedAt: null,
          connectedAt: null,
          appCount: 0,
          selectedAppCount: 0,
          webhookUrl: 'https://api.example.com/webhook',
          webhookHeaderName: 'x-adpulse-webhook-token',
          hasWebhookSecret: true,
        }}
      />,
    );

    const section = screen.getByRole('heading', { name: 'AppsFlyer' }).closest('section') as HTMLElement;
    await user.click(within(section).getByRole('button', { name: 'Expand AppsFlyer' }));

    expect(within(section).getByText(/Webhook auth header name:/)).toBeInTheDocument();
    expect(within(section).getByText('x-adpulse-webhook-token')).toBeInTheDocument();
    expect(screen.queryByText(/webhook-secret/)).not.toBeInTheDocument();
  });

  it('renders connected apps and disables destructive actions while attribution work is running', async () => {
    const user = userEvent.setup();

    render(
      <AppsFlyerAttributionPanel
        apps={[
          {
            id: 'app-1',
            provider: 'appsflyer',
            providerLabel: 'AppsFlyer',
            externalAppId: 'id123456789',
            appName: 'Pulse iOS',
            appPlatform: 'ios',
            isSelected: true,
            metadata: null,
          },
          {
            id: 'app-2',
            provider: 'appsflyer',
            providerLabel: 'AppsFlyer',
            externalAppId: 'com.example.android',
            appName: 'Pulse Android',
            appPlatform: 'android',
            isSelected: false,
            metadata: null,
          },
        ]}
        isWorking
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={{
          provider: 'appsflyer',
          label: 'AppsFlyer',
          status: 'CONNECTED',
          isConfigured: true,
          accountName: 'Growth Workspace',
          lastSyncedAt: null,
          connectedAt: null,
          appCount: 2,
          selectedAppCount: 1,
          webhookUrl: null,
          webhookHeaderName: null,
          hasWebhookSecret: false,
        }}
      />,
    );

    const section = screen.getByRole('heading', { name: 'AppsFlyer' }).closest('section') as HTMLElement;
    await user.click(within(section).getByRole('button', { name: 'Expand AppsFlyer' }));

    expect(within(section).getByText('Connected workspace: Growth Workspace')).toBeInTheDocument();
    expect(within(section).getByText('Pulse iOS')).toBeInTheDocument();
    expect(within(section).getByText('Pulse Android')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Disconnect' })).toBeDisabled();
    expect(within(section).getByRole('button', { name: 'Sync attribution data' })).toBeDisabled();
    expect(within(section).queryByRole('button', { name: 'Connect AppsFlyer' })).not.toBeInTheDocument();
    expect(within(section).getByText('Yes')).toBeInTheDocument();
    expect(within(section).getByText('No')).toBeInTheDocument();
  });
});
