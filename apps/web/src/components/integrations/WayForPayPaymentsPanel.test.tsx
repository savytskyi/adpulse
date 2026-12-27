import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PaymentConnectionStatus } from '../../lib/types';
import { WayForPayPaymentsPanel } from './WayForPayPaymentsPanel';

function createStatus(overrides: Partial<PaymentConnectionStatus> = {}): PaymentConnectionStatus {
  return {
    provider: 'wayforpay',
    label: 'WayForPay',
    status: 'DISCONNECTED',
    isConfigured: true,
    accountName: null,
    lastSyncedAt: null,
    connectedAt: null,
    ...overrides,
  };
}

function getWayForPaySection() {
  const section = screen.getByRole('heading', { name: 'WayForPay' }).closest('section');

  if (!section) {
    throw new Error('Expected WayForPay panel section to be rendered');
  }

  return section as HTMLElement;
}

describe('WayForPayPaymentsPanel', () => {
  it('trims merchant credentials before connecting and clears the credential form', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <WayForPayPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={createStatus()}
      />,
    );

    const section = getWayForPaySection();
    await user.click(within(section).getByRole('button', { name: 'Expand WayForPay' }));

    const connectButton = within(section).getByRole('button', { name: 'Connect WayForPay' });
    expect(connectButton).toBeDisabled();

    await user.type(within(section).getByLabelText('WayForPay merchant account'), '  growth_store  ');
    await user.type(within(section).getByLabelText('WayForPay secret key'), '  wayforpay-secret  ');

    expect(connectButton).toBeEnabled();
    await user.click(connectButton);

    expect(onConnect).toHaveBeenCalledWith({
      merchantAccount: 'growth_store',
      secretKey: 'wayforpay-secret',
    });
    await waitFor(() => expect(within(section).getByLabelText('WayForPay merchant account')).toHaveValue(''));
    expect(within(section).getByLabelText('WayForPay secret key')).toHaveValue('');
  });

  it('keeps sync, disconnect, and reconnect actions available when credentials need reconnecting', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);
    const onDisconnect = vi.fn().mockResolvedValue(undefined);
    const onSync = vi.fn().mockResolvedValue(undefined);

    render(
      <WayForPayPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        onSync={onSync}
        status={createStatus({
          status: 'RECONNECT_REQUIRED',
          accountName: 'Growth Store',
          appIdentifier: 'growth_store',
          appIdentifierLabel: 'Merchant Account',
        })}
      />,
    );

    const section = getWayForPaySection();
    await user.click(within(section).getByRole('button', { name: 'Expand WayForPay' }));

    expect(within(section).getByText('Connected account: Growth Store')).toBeInTheDocument();
    expect(within(section).getByText('Merchant Account: growth_store')).toBeInTheDocument();
    expect(within(section).getByText('Last sync: Not yet.')).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Sync payment history' }));
    await user.click(within(section).getByRole('button', { name: 'Disconnect' }));
    await user.type(within(section).getByLabelText('WayForPay merchant account'), ' growth_store ');
    await user.type(within(section).getByLabelText('WayForPay secret key'), ' wayforpay-secret ');
    await user.click(within(section).getByRole('button', { name: 'Reconnect WayForPay' }));

    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith({
      merchantAccount: 'growth_store',
      secretKey: 'wayforpay-secret',
    });
  });
});
