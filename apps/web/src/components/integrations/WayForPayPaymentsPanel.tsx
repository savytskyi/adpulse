import { useState } from 'react';
import { LuWallet } from 'react-icons/lu';
import { CollapsibleCard } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type { PaymentConnectionStatus, WayForPayConnectionInput } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

export function WayForPayPaymentsPanel({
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
  onConnect: (input: WayForPayConnectionInput) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSync: () => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  status: PaymentConnectionStatus | null;
  targetId?: string;
}) {
  const [form, setForm] = useState<WayForPayConnectionInput>({
    merchantAccount: '',
    secretKey: '',
  });
  const isConnected = status?.status === 'CONNECTED';
  const needsReconnect = status?.status === 'RECONNECT_REQUIRED';

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused}
      expandSignal={isFocused ? focusSignal : null}
      id={targetId}
      icon={<LuWallet />}
      status={status?.status || 'UNKNOWN'}
      subtitle="Connect your WayForPay merchant account so AdPulse can backfill received payments, keep polling for new ones, and include them in revenue attribution and reporting."
      title="WayForPay"
    >
      {isConnected || needsReconnect ? (
        <div className="button-row integration-card__controls">
          <button className="secondary-button integration-card__header-button" disabled={readOnly || isWorking} onClick={() => void onSync()} title={readOnly ? readOnlyMessage : undefined} type="button">
            Sync payment history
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

      <p className="muted-text">In WayForPay, open your merchant cabinet, choose the store that receives your customer payments, then copy the <strong>Merchant Account</strong> and <strong>Secret Key</strong> from that store&apos;s technical or API settings.</p>
      <p className="muted-text">AdPulse stores the secret key encrypted, syncs the last 365 days of payment history automatically as soon as you connect, and keeps refreshing recent transactions so new revenue reaches reports and attribution. Use <strong>Sync payment history</strong> only when you want to run another manual sync.</p>
      {status?.accountName ? <p className="muted-text">Connected account: {status.accountName}</p> : null}
      {status?.appIdentifier && status?.appIdentifierLabel ? <p className="muted-text">{status.appIdentifierLabel}: {status.appIdentifier}</p> : null}
      {isConnected || needsReconnect ? <p className="muted-text">Last sync: {formatRelativeDate(status?.lastSyncedAt ?? null)}.</p> : null}
      {!isConnected ? (
        <ProtectedForm form="wayforpay">
          <div className="settings-form-stack">
            <label>
              WayForPay merchant account
              <input
                autoComplete="off"
                onChange={(event) => setForm({ ...form, merchantAccount: event.target.value })}
                placeholder="your_store_account"
                type="text"
                value={form.merchantAccount}
              />
            </label>
            <label>
              WayForPay secret key
              <input
                autoComplete="off"
                onChange={(event) => setForm({ ...form, secretKey: event.target.value })}
                placeholder="Paste the store secret key"
                type="password"
                value={form.secretKey}
              />
            </label>
            <div className="button-row">
              <button
                className="primary-button"
                disabled={readOnly || isWorking || !form.merchantAccount.trim() || !form.secretKey.trim()}
                onClick={async () => {
                  await onConnect({
                    merchantAccount: form.merchantAccount.trim(),
                    secretKey: form.secretKey.trim(),
                  });
                  setForm({ merchantAccount: '', secretKey: '' });
                }}
                title={readOnly ? readOnlyMessage : undefined}
                type="button"
              >
                {isWorking ? 'Working...' : needsReconnect ? 'Reconnect WayForPay' : 'Connect WayForPay'}
              </button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </CollapsibleCard>
  );
}
