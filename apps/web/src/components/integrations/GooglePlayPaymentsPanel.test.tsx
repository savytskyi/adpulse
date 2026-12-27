import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PaymentConnectionStatus } from '../../lib/types';
import { GooglePlayPaymentsPanel } from './GooglePlayPaymentsPanel';

function createStatus(overrides: Partial<PaymentConnectionStatus> = {}): PaymentConnectionStatus {
  return {
    provider: 'google_play',
    label: 'Google Play',
    status: 'DISCONNECTED',
    isConfigured: true,
    accountName: null,
    lastSyncedAt: null,
    connectedAt: null,
    ...overrides,
  };
}

function getGooglePlaySection() {
  const section = screen.getByRole('heading', { name: 'Google Play' }).closest('section');

  if (!section) {
    throw new Error('Expected Google Play panel section to be rendered');
  }

  return section as HTMLElement;
}

describe('GooglePlayPaymentsPanel', () => {
  it('submits Android payment credentials with the optional product catalog and clears secret fields', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <GooglePlayPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        status={createStatus()}
      />,
    );

    const section = getGooglePlaySection();
    await user.click(within(section).getByRole('button', { name: 'Expand Google Play' }));

    const connectButton = within(section).getByRole('button', { name: 'Connect Google Play' });
    expect(connectButton).toBeDisabled();

    await user.type(within(section).getByLabelText('Google Play app name'), 'Pulse Android');
    await user.type(within(section).getByLabelText('Google Play package name'), 'com.adpulse.android');
    await user.type(within(section).getByLabelText('Google Play service account JSON'), 'service-account-json');
    await user.type(within(section).getByLabelText('Google Play webhook secret'), 'google-webhook-secret');
    await user.type(within(section).getByLabelText('Google Play product price catalog JSON (optional)'), 'product-catalog-json');

    expect(connectButton).toBeEnabled();
    await user.click(connectButton);

    expect(onConnect).toHaveBeenCalledWith({
      appName: 'Pulse Android',
      packageName: 'com.adpulse.android',
      serviceAccountJson: 'service-account-json',
      webhookSecret: 'google-webhook-secret',
      productCatalogJson: 'product-catalog-json',
    });
    await waitFor(() => expect(within(section).getByLabelText('Google Play service account JSON')).toHaveValue(''));
    expect(within(section).getByLabelText('Google Play webhook secret')).toHaveValue('');
    expect(within(section).getByLabelText('Google Play product price catalog JSON (optional)')).toHaveValue('');
  });

  it('prevents connection while backend webhook configuration is missing', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <GooglePlayPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        status={createStatus({ isConfigured: false })}
      />,
    );

    const section = getGooglePlaySection();
    await user.click(within(section).getByRole('button', { name: 'Expand Google Play' }));

    await user.type(within(section).getByLabelText('Google Play app name'), 'Pulse Android');
    await user.type(within(section).getByLabelText('Google Play package name'), 'com.adpulse.android');
    await user.type(within(section).getByLabelText('Google Play service account JSON'), 'service-account-json');
    await user.type(within(section).getByLabelText('Google Play webhook secret'), 'google-webhook-secret');

    expect(within(section).getByText(/BACKEND_URL must be configured/)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Connect Google Play' })).toBeDisabled();
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('shows webhook auth header guidance without putting secrets in the URL', async () => {
    const user = userEvent.setup();

    render(
      <GooglePlayPaymentsPanel
        isWorking={false}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        status={createStatus({
          status: 'CONNECTED',
          webhookUrl: 'https://api.example.com/api/ad-pulse/payments/google-play/webhook/google-int-1',
          webhookHeaderName: 'x-adpulse-webhook-token',
          hasWebhookSecret: true,
        })}
      />,
    );

    const section = getGooglePlaySection();
    await user.click(within(section).getByRole('button', { name: 'Expand Google Play' }));

    expect(within(section).getByDisplayValue('https://api.example.com/api/ad-pulse/payments/google-play/webhook/google-int-1')).toBeInTheDocument();
    expect(within(section).getByText(/Webhook auth header name:/)).toHaveTextContent('x-adpulse-webhook-token');
    expect(section.textContent).not.toContain('webhookToken=');
  });
});
