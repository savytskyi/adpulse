import { useState } from 'react';
import { LuCreditCard } from 'react-icons/lu';
import { CollapsibleCard } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type { PaymentConnectionStatus } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

export function StripePaymentsPanel({
  focusSignal,
  isFocused = false,
  status,
  isWorking,
  onConnect,
  onDisconnect,
  onSync,
  readOnly = false,
  readOnlyMessage,
  targetId,
}: {
  focusSignal?: string | null;
  isFocused?: boolean;
  status: PaymentConnectionStatus | null;
  isWorking: boolean;
  onConnect: (apiKey: string) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSync: () => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  targetId?: string;
}) {
  const [apiKey, setApiKey] = useState('');
  const isConnected = status?.status === 'CONNECTED';
  const needsReconnect = status?.status === 'RECONNECT_REQUIRED';

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused}
      expandSignal={isFocused ? focusSignal : null}
      id={targetId}
      icon={<LuCreditCard />}
      status={status?.status || 'UNKNOWN'}
      subtitle="Connect a Stripe account to sync payments received and refunds into AdPulse."
      title="Stripe"
    >
      {isConnected || needsReconnect ? (
        <div className="button-row integration-card__controls">
          <button
            className="secondary-button integration-card__header-button"
            disabled={readOnly || isWorking}
            onClick={() => void onSync()}
            title={readOnly ? readOnlyMessage : undefined}
            type="button"
          >
            Sync full history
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

      <p className="muted-text">Use a restricted Stripe key and let AdPulse create a dedicated webhook endpoint for this workspace.</p>
      <p className="muted-text">Payments are stored separately from ad-platform-reported revenue so reports can show both funnel activity and first-party payment truth honestly.</p>
      {status?.accountName ? <p className="muted-text">Connected account: {status.accountName}</p> : null}
      {status?.lastSyncedAt ? <p className="muted-text">Latest Stripe sync {formatRelativeDate(status.lastSyncedAt)}.</p> : null}
      {!status?.isConfigured ? (
        <p className="muted-text">BACKEND_URL must be configured on the backend before AdPulse can register a Stripe webhook endpoint.</p>
      ) : null}
      {!isConnected ? (
        <ProtectedForm form="stripe">
          <div className="settings-form-stack">
            <label>
              Restricted API key
              <input
                autoComplete="off"
                disabled={readOnly}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="rk_live_... or rk_test_..."
                type="password"
                value={apiKey}
              />
            </label>
            <div className="button-row">
              <button
                className="primary-button"
                disabled={readOnly || isWorking || !status?.isConfigured || !apiKey.trim()}
                onClick={async () => {
                  await onConnect(apiKey.trim());
                  setApiKey('');
                }}
                title={readOnly ? readOnlyMessage : undefined}
                type="button"
              >
                {isWorking ? 'Working...' : needsReconnect ? 'Reconnect Stripe' : 'Connect Stripe'}
              </button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </CollapsibleCard>
  );
}
