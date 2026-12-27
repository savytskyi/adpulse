import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PaymentConnectionStatus } from '../../lib/types';
import { StripePaymentsPanel } from './StripePaymentsPanel';

function createStatus(overrides: Partial<PaymentConnectionStatus> = {}): PaymentConnectionStatus {
  return {
    provider: 'stripe',
    label: 'Stripe',
    status: 'DISCONNECTED',
    isConfigured: true,
    accountName: null,
    lastSyncedAt: null,
    connectedAt: null,
    ...overrides,
  };
}

function getStripeSection() {
  const section = screen.getByRole('heading', { name: 'Stripe' }).closest('section');

  if (!section) {
    throw new Error('Expected Stripe panel section to be rendered');
  }

  return section as HTMLElement;
}

describe('StripePaymentsPanel', () => {
  it('renders a missing Stripe status as needs attention instead of disconnected', async () => {
    const user = userEvent.setup();

    render(
      <StripePaymentsPanel
        isWorking={false}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={null}
      />,
    );

    const section = getStripeSection();
    expect(within(section).getByText('Needs attention')).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Expand Stripe' }));
    expect(within(section).getByRole('button', { name: 'Connect Stripe' })).toBeDisabled();
  });

  it('blocks restricted-key submission until the backend webhook base URL and a key are available', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <StripePaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={createStatus({ isConfigured: false })}
      />,
    );

    const section = getStripeSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Stripe' }));

    expect(within(section).getByText(/BACKEND_URL must be configured/)).toBeInTheDocument();
    await user.type(within(section).getByLabelText('Restricted API key'), 'rk_test_123');
    expect(within(section).getByRole('button', { name: 'Connect Stripe' })).toBeDisabled();
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('trims the restricted key before connecting and clears the secret after success', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <StripePaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={createStatus()}
      />,
    );

    const section = getStripeSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Stripe' }));

    const restrictedKeyInput = within(section).getByLabelText('Restricted API key');
    const connectButton = within(section).getByRole('button', { name: 'Connect Stripe' });
    expect(connectButton).toBeDisabled();

    await user.type(restrictedKeyInput, '  rk_live_secret  ');
    expect(connectButton).toBeEnabled();
    await user.click(connectButton);

    expect(onConnect).toHaveBeenCalledWith('rk_live_secret');
    await waitFor(() => expect(restrictedKeyInput).toHaveValue(''));
  });

  it('keeps sync and disconnect actions available while reconnecting a known Stripe account', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);
    const onDisconnect = vi.fn().mockResolvedValue(undefined);
    const onSync = vi.fn().mockResolvedValue(undefined);

    render(
      <StripePaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        onSync={onSync}
        status={createStatus({
          status: 'RECONNECT_REQUIRED',
          accountName: 'Stripe Demo LLC',
          lastSyncedAt: '2026-04-20T12:00:00.000Z',
        })}
      />,
    );

    const section = getStripeSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Stripe' }));

    expect(within(section).getByText('Connected account: Stripe Demo LLC')).toBeInTheDocument();
    expect(within(section).getByText(/Latest Stripe sync/)).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Sync full history' }));
    await user.click(within(section).getByRole('button', { name: 'Disconnect' }));
    await user.type(within(section).getByLabelText('Restricted API key'), 'rk_test_reconnect');
    await user.click(within(section).getByRole('button', { name: 'Reconnect Stripe' }));

    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith('rk_test_reconnect');
  });
});
