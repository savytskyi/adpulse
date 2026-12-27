import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PaymentConnectionStatus } from '../../lib/types';
import { ShopifyPaymentsPanel } from './ShopifyPaymentsPanel';

function createStatus(overrides: Partial<PaymentConnectionStatus> = {}): PaymentConnectionStatus {
  return {
    provider: 'shopify',
    label: 'Shopify',
    status: 'DISCONNECTED',
    isConfigured: true,
    accountName: null,
    lastSyncedAt: null,
    connectedAt: null,
    ...overrides,
  };
}

function getShopifySection() {
  const section = screen.getByRole('heading', { name: 'Shopify' }).closest('section');

  if (!section) {
    throw new Error('Expected Shopify panel section to be rendered');
  }

  return section as HTMLElement;
}

describe('ShopifyPaymentsPanel', () => {
  it('blocks OAuth starts until Shopify backend credentials and a shop domain are available', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <ShopifyPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={createStatus({ isConfigured: false })}
      />,
    );

    const section = getShopifySection();
    await user.click(within(section).getByRole('button', { name: 'Expand Shopify' }));

    expect(within(section).getByText(/SHOPIFY_CLIENT_ID/)).toBeInTheDocument();
    await user.type(within(section).getByLabelText('Shopify store domain'), 'demo-shop.myshopify.com');
    expect(within(section).getByRole('button', { name: 'Connect Shopify' })).toBeDisabled();
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('requires a non-empty shop domain and trims it before starting OAuth', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <ShopifyPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
        onSync={vi.fn()}
        status={createStatus()}
      />,
    );

    const section = getShopifySection();
    await user.click(within(section).getByRole('button', { name: 'Expand Shopify' }));

    const connectButton = within(section).getByRole('button', { name: 'Connect Shopify' });
    expect(connectButton).toBeDisabled();

    await user.type(within(section).getByLabelText('Shopify store domain'), '  demo-shop.myshopify.com  ');
    expect(connectButton).toBeEnabled();

    await user.click(connectButton);

    expect(onConnect).toHaveBeenCalledWith('demo-shop.myshopify.com');
  });

  it('shows reconnect controls while preserving sync and disconnect actions for an existing store', async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn().mockResolvedValue(undefined);
    const onDisconnect = vi.fn().mockResolvedValue(undefined);
    const onSync = vi.fn().mockResolvedValue(undefined);

    render(
      <ShopifyPaymentsPanel
        isWorking={false}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        onSync={onSync}
        status={createStatus({
          status: 'RECONNECT_REQUIRED',
          accountName: 'Demo Shop',
          appIdentifier: 'demo-shop.myshopify.com',
          appIdentifierLabel: 'Shop domain',
          webhookUrl: 'https://api.example.com/ad-pulse/webhooks/shopify',
        })}
      />,
    );

    const section = getShopifySection();
    await user.click(within(section).getByRole('button', { name: 'Expand Shopify' }));

    expect(within(section).getByText('Connected store: Demo Shop')).toBeInTheDocument();
    expect(within(section).getByText('Shop domain: demo-shop.myshopify.com')).toBeInTheDocument();
    expect(within(section).getByLabelText('Shopify webhook URL')).toHaveValue('https://api.example.com/ad-pulse/webhooks/shopify');
    expect(within(section).getByText('Last sync: Not yet.')).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Sync orders' }));
    await user.click(within(section).getByRole('button', { name: 'Disconnect' }));
    await user.type(within(section).getByLabelText('Shopify store domain'), 'demo-shop.myshopify.com');
    await user.click(within(section).getByRole('button', { name: 'Reconnect Shopify' }));

    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith('demo-shop.myshopify.com');
  });
});
