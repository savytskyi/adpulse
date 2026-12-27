import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PaymentConnectionStatus } from '../../lib/types';
import { PaddlePaymentsPanel } from './PaddlePaymentsPanel';

function createStatus(overrides: Partial<PaymentConnectionStatus> = {}): PaymentConnectionStatus {
  return {
    provider: 'paddle',
    label: 'Paddle',
    status: 'DISCONNECTED',
    isConfigured: true,
    accountName: null,
    lastSyncedAt: null,
    connectedAt: null,
    ...overrides,
  };
}

function getPaddleSection() {
  const section = screen.getByRole('heading', { name: 'Paddle' }).closest('section');

  if (!section) {
    throw new Error('Expected Paddle panel section to be rendered');
  }

  return section as HTMLElement;
}

describe('PaddlePaymentsPanel', () => {
  it('trims Paddle credentials, preserves the selected environment, and clears secrets after connect', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <PaddlePaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={createStatus()}
      />,
    );

    const section = getPaddleSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Paddle' }));

    const connectButton = within(section).getByRole('button', { name: 'Connect Paddle' });
    expect(connectButton).toBeDisabled();

    await user.selectOptions(within(section).getByLabelText('Paddle environment'), 'sandbox');
    await user.type(within(section).getByLabelText('Paddle API key'), '  pdl_sandbox_1234567890  ');
    await user.type(within(section).getByLabelText('Paddle webhook secret'), '  paddle-webhook-secret  ');

    expect(connectButton).toBeEnabled();
    await user.click(connectButton);

    expect(onConnect).toHaveBeenCalledWith({
      apiKey: 'pdl_sandbox_1234567890',
      webhookSecret: 'paddle-webhook-secret',
      environment: 'sandbox',
    });
    await waitFor(() => expect(within(section).getByLabelText('Paddle API key')).toHaveValue(''));
    expect(within(section).getByLabelText('Paddle webhook secret')).toHaveValue('');
    expect(within(section).getByLabelText('Paddle environment')).toHaveValue('sandbox');
  });

  it('keeps reconnect sync and disconnect actions available while backend webhook setup blocks credential submission', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);
    const onDisconnect = vi.fn().mockResolvedValue(undefined);
    const onSync = vi.fn().mockResolvedValue(undefined);

    render(
      <PaddlePaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        onSync={onSync}
        status={createStatus({
          status: 'RECONNECT_REQUIRED',
          isConfigured: false,
          accountName: 'SaaS Workspace',
          appIdentifier: 'seller-123',
          appIdentifierLabel: 'Seller ID',
        })}
      />,
    );

    const section = getPaddleSection();
    await user.click(within(section).getByRole('button', { name: 'Expand Paddle' }));

    expect(within(section).getByText('Connected account: SaaS Workspace')).toBeInTheDocument();
    expect(within(section).getByText('Seller ID: seller-123')).toBeInTheDocument();
    expect(within(section).getByText(/BACKEND_URL must be configured/)).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Sync Paddle history' }));
    await user.click(within(section).getByRole('button', { name: 'Disconnect' }));

    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(within(section).getByRole('button', { name: 'Reconnect Paddle' })).toBeDisabled();
    expect(onConnect).not.toHaveBeenCalled();
  });
});
