import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PaymentConnectionStatus } from '../../lib/types';
import { AppleIapPaymentsPanel } from './AppleIapPaymentsPanel';

function createStatus(overrides: Partial<PaymentConnectionStatus> = {}): PaymentConnectionStatus {
  return {
    provider: 'apple_iap',
    label: 'Apple App Store',
    status: 'DISCONNECTED',
    isConfigured: true,
    accountName: null,
    lastSyncedAt: null,
    connectedAt: null,
    ...overrides,
  };
}

function getAppleSection() {
  const section = screen.getByRole('heading', { name: 'Apple App Store' }).closest('section');

  if (!section) {
    throw new Error('Expected Apple App Store panel section to be rendered');
  }

  return section as HTMLElement;
}

describe('AppleIapPaymentsPanel', () => {
  it('submits required App Store credentials, normalizes a blank Apple app id, and clears secrets after connect', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <AppleIapPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        status={createStatus()}
      />,
    );

    const section = getAppleSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Apple App Store' }));

    const connectButton = within(section).getByRole('button', { name: 'Connect Apple App Store' });
    expect(connectButton).toBeDisabled();

    await user.type(within(section).getByLabelText('Apple app name'), 'Pulse iOS');
    await user.type(within(section).getByLabelText('Apple bundle ID'), 'com.adpulse.ios');
    await user.type(within(section).getByLabelText('Apple issuer ID'), 'issuer-1');
    await user.type(within(section).getByLabelText('Apple key ID'), 'key-1');
    await user.selectOptions(within(section).getByLabelText('App Store environment'), 'sandbox');
    await user.type(within(section).getByLabelText('Apple private key (.p8 contents)'), 'private-key');
    await user.type(within(section).getByLabelText('Apple webhook secret'), 'apple-webhook-secret');

    expect(connectButton).toBeEnabled();
    await user.click(connectButton);

    expect(onConnect).toHaveBeenCalledWith({
      appName: 'Pulse iOS',
      bundleId: 'com.adpulse.ios',
      appAppleId: null,
      issuerId: 'issuer-1',
      keyId: 'key-1',
      privateKey: 'private-key',
      webhookSecret: 'apple-webhook-secret',
      environment: 'sandbox',
    });
    await waitFor(() => expect(within(section).getByLabelText('Apple private key (.p8 contents)')).toHaveValue(''));
    expect(within(section).getByLabelText('Apple webhook secret')).toHaveValue('');
    expect(within(section).getByLabelText('App Store environment')).toHaveValue('sandbox');
  });

  it('shows reconnect metadata and blocks credential submission until backend webhooks are configured', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);
    const onDisconnect = vi.fn().mockResolvedValue(undefined);

    render(
      <AppleIapPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        status={createStatus({
          status: 'RECONNECT_REQUIRED',
          isConfigured: false,
          appName: 'Pulse iOS',
          appIdentifier: 'com.adpulse.ios',
          appIdentifierLabel: 'Bundle ID',
          environment: 'sandbox',
        })}
      />,
    );

    const section = getAppleSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Apple App Store' }));

    expect(within(section).getByText('Connected app: Pulse iOS')).toBeInTheDocument();
    expect(within(section).getByText('Bundle ID: com.adpulse.ios')).toBeInTheDocument();
    expect(within(section).getByText('Environment: sandbox')).toBeInTheDocument();
    expect(within(section).getByText(/BACKEND_URL must be configured/)).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Disconnect' }));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(within(section).getByRole('button', { name: 'Reconnect Apple App Store' })).toBeDisabled();
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('shows webhook auth header guidance without putting secrets in the URL', async () => {
    const user = userEvent.setup();

    render(
      <AppleIapPaymentsPanel
        isWorking={false}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        status={createStatus({
          status: 'CONNECTED',
          webhookUrl: 'https://api.example.com/api/ad-pulse/payments/apple-iap/webhook/apple-int-1',
          webhookHeaderName: 'x-adpulse-webhook-token',
          hasWebhookSecret: true,
        })}
      />,
    );

    const section = getAppleSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Apple App Store' }));

    expect(within(section).getByDisplayValue('https://api.example.com/api/ad-pulse/payments/apple-iap/webhook/apple-int-1')).toBeInTheDocument();
    expect(within(section).getByText(/Webhook auth header name:/)).toHaveTextContent('x-adpulse-webhook-token');
    expect(section.textContent).not.toContain('webhookToken=');
  });
});
