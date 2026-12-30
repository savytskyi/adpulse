import { useState } from 'react';
import { LuStore } from 'react-icons/lu';
import { CollapsibleCard } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type { PaymentConnectionStatus } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

export function ShopifyPaymentsPanel({
  focusSignal,
  isFocused = false,
  isWorking,
  onConnect,
  onDisconnect,
  onSync,
  readOnly = false,
  readOnlyMessage,
  status,
  targetId,
}: {
  focusSignal?: string | null;
  isFocused?: boolean;
  isWorking: boolean;
  onConnect: (shop: string) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSync: () => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  status: PaymentConnectionStatus | null;
  targetId?: string;
}) {
  const [shop, setShop] = useState('');
  const isConnected = status?.status === 'CONNECTED';
  const needsReconnect = status?.status === 'RECONNECT_REQUIRED';

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused}
      expandSignal={isFocused ? focusSignal : null}
      id={targetId}
      icon={<LuStore />}
      status={status?.status || 'UNKNOWN'}
      subtitle="Connect Shopify with OAuth so AdPulse can sync paid orders and refunds into first-party revenue reporting."
      title="Shopify"
    >
      {isConnected || needsReconnect ? (
        <div className="button-row integration-card__controls">
          <button className="secondary-button integration-card__header-button" disabled={readOnly || isWorking} onClick={() => void onSync()} title={readOnly ? readOnlyMessage : undefined} type="button">
            Sync orders
          </button>
          <button
            className="secondary-button integration-card__header-button integration-card__disconnect-button"
            disabled={readOnly || isWorking}
            onClick={() => void onDisconnect()}
            title={readOnly ? readOnlyMessage : undefined}
            type="button"
          >
            Disconnect
          </button>
        </div>
      ) : null}

      <p className="muted-text">Enter the store&apos;s myshopify.com domain. Shopify will ask you to approve read-only access to orders, customers, and products.</p>
      <p className="muted-text">AdPulse stores the offline access token encrypted, registers Shopify webhooks, and backfills recent paid orders and refunds after connection.</p>
      {status?.accountName ? <p className="muted-text">Connected store: {status.accountName}</p> : null}
      {status?.appIdentifier && status?.appIdentifierLabel ? <p className="muted-text">{status.appIdentifierLabel}: {status.appIdentifier}</p> : null}
      {isConnected || needsReconnect ? <p className="muted-text">Last sync: {formatRelativeDate(status?.lastSyncedAt ?? null)}.</p> : null}
      {!status?.isConfigured ? (
        <p className="muted-text">BACKEND_URL, SHOPIFY_CLIENT_ID, and SHOPIFY_CLIENT_SECRET must be configured before Shopify can connect.</p>
      ) : null}
      {status?.webhookUrl ? (
        <label>
          Shopify webhook URL
          <input readOnly type="text" value={status.webhookUrl} />
        </label>
      ) : null}
      {!isConnected ? (
        <ProtectedForm form="shopify">
          <div className="settings-form-stack">
            <label>
              Shopify store domain
              <input
                autoComplete="off"
                disabled={readOnly}
                onChange={(event) => setShop(event.target.value)}
                placeholder="mystore.myshopify.com"
                type="text"
                value={shop}
              />
            </label>
            <div className="button-row">
              <button
                className="primary-button"
                disabled={readOnly || isWorking || !status?.isConfigured || !shop.trim()}
                onClick={async () => {
                  await onConnect(shop.trim());
                }}
                title={readOnly ? readOnlyMessage : undefined}
                type="button"
              >
                {isWorking ? 'Working...' : needsReconnect ? 'Reconnect Shopify' : 'Connect Shopify'}
              </button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </CollapsibleCard>
  );
}
