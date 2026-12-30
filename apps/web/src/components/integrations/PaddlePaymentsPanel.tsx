import { useState } from 'react';
import { LuCreditCard } from 'react-icons/lu';
import { CollapsibleCard } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type { PaddleConnectionInput, PaymentConnectionStatus } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

export function PaddlePaymentsPanel({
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
  onConnect: (input: PaddleConnectionInput) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSync: () => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  status: PaymentConnectionStatus | null;
  targetId?: string;
}) {
  const [form, setForm] = useState<PaddleConnectionInput>({
    apiKey: '',
    webhookSecret: '',
    environment: 'production',
  });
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
      subtitle="Connect Paddle so AdPulse can sync SaaS transactions and refunds as first-party revenue."
      title="Paddle"
    >
      {isConnected || needsReconnect ? (
        <div className="button-row integration-card__controls">
          <button className="secondary-button integration-card__header-button" disabled={readOnly || isWorking} onClick={() => void onSync()} title={readOnly ? readOnlyMessage : undefined} type="button">
            Sync Paddle history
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

      <p className="muted-text">Create a Paddle API key and notification destination secret, then paste both here. AdPulse stores them encrypted and uses the signed webhook URL for new payment events.</p>
      <p className="muted-text">Manual sync reads Paddle transactions and adjustments so historical purchases and refunds appear in revenue reporting.</p>
      {status?.accountName ? <p className="muted-text">Connected account: {status.accountName}</p> : null}
      {status?.appIdentifier && status?.appIdentifierLabel ? <p className="muted-text">{status.appIdentifierLabel}: {status.appIdentifier}</p> : null}
      {isConnected || needsReconnect ? <p className="muted-text">Last sync: {formatRelativeDate(status?.lastSyncedAt ?? null)}.</p> : null}
      {!status?.isConfigured ? (
        <p className="muted-text">BACKEND_URL must be configured before Paddle can receive signed webhooks.</p>
      ) : null}
      {status?.webhookUrl ? (
        <label>
          Paddle webhook URL
          <input readOnly type="text" value={status.webhookUrl} />
        </label>
      ) : null}
      {!isConnected ? (
        <ProtectedForm form="paddle">
          <div className="settings-form-stack">
            <label>
              Paddle environment
              <select
                disabled={readOnly}
                onChange={(event) => setForm({ ...form, environment: event.target.value === 'sandbox' ? 'sandbox' : 'production' })}
                value={form.environment}
              >
                <option value="production">Production</option>
                <option value="sandbox">Sandbox</option>
              </select>
            </label>
            <label>
              Paddle API key
              <input
                autoComplete="off"
                disabled={readOnly}
                onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                placeholder="pdl_live_... or pdl_sandbox_..."
                type="password"
                value={form.apiKey}
              />
            </label>
            <label>
              Paddle webhook secret
              <input
                autoComplete="off"
                disabled={readOnly}
                onChange={(event) => setForm({ ...form, webhookSecret: event.target.value })}
                placeholder="Paste the notification destination secret"
                type="password"
                value={form.webhookSecret}
              />
            </label>
            <div className="button-row">
              <button
                className="primary-button"
                disabled={readOnly || isWorking || !status?.isConfigured || !form.apiKey.trim() || !form.webhookSecret.trim()}
                onClick={async () => {
                  await onConnect({
                    apiKey: form.apiKey.trim(),
                    webhookSecret: form.webhookSecret.trim(),
                    environment: form.environment,
                  });
                  setForm({ apiKey: '', webhookSecret: '', environment: form.environment });
                }}
                title={readOnly ? readOnlyMessage : undefined}
                type="button"
              >
                {isWorking ? 'Working...' : needsReconnect ? 'Reconnect Paddle' : 'Connect Paddle'}
              </button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </CollapsibleCard>
  );
}
