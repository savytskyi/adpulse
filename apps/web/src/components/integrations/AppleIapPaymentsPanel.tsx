import { useState } from 'react';
import { LuApple } from 'react-icons/lu';
import { CollapsibleCard } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type { AppleIapConnectionInput, PaymentConnectionStatus } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

export function AppleIapPaymentsPanel({
  focusSignal,
  isFocused = false,
  isWorking,
  onConnect,
  onDisconnect,
  readOnly = false,
  readOnlyMessage,
  status,
  targetId,
}: {
  focusSignal?: string | null;
  isFocused?: boolean;
  isWorking: boolean;
  onConnect: (input: AppleIapConnectionInput) => Promise<void>;
  onDisconnect: () => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  status: PaymentConnectionStatus | null;
  targetId?: string;
}) {
  const [form, setForm] = useState<AppleIapConnectionInput>({
    appName: '',
    bundleId: '',
    appAppleId: '',
    issuerId: '',
    keyId: '',
    privateKey: '',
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
      icon={<LuApple />}
      status={status?.status || 'UNKNOWN'}
      subtitle="Connect App Store Server Notifications so AdPulse can verify iOS payments server-side and track them as first-party revenue."
      title="Apple App Store"
    >
      {isConnected || needsReconnect ? (
        <div className="button-row integration-card__controls">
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

      <p className="muted-text">AdPulse stores your App Store key material encrypted and uses Apple&apos;s transaction API to verify revenue before it appears in reporting.</p>
      <p className="muted-text">After connecting, configure App Store Server Notifications or a webhook relay to send to the generated webhook URL with the auth header shown below.</p>
      {status?.appName ? <p className="muted-text">Connected app: {status.appName}</p> : null}
      {status?.appIdentifier && status?.appIdentifierLabel ? <p className="muted-text">{status.appIdentifierLabel}: {status.appIdentifier}</p> : null}
      {status?.environment ? <p className="muted-text">Environment: {status.environment}</p> : null}
      {status?.lastSyncedAt ? <p className="muted-text">Latest Apple payment event {formatRelativeDate(status.lastSyncedAt)}.</p> : null}
      {!status?.isConfigured ? (
        <p className="muted-text">BACKEND_URL must be configured on the backend before AdPulse can generate a webhook URL for Apple.</p>
      ) : null}
      {status?.webhookUrl ? (
        <label>
          Apple webhook URL
          <input readOnly type="text" value={status.webhookUrl} />
        </label>
      ) : null}
      {status?.webhookHeaderName && status.hasWebhookSecret ? (
        <p className="muted-text">Webhook auth header name: <code>{status.webhookHeaderName}</code>. Use the webhook secret you entered when connecting.</p>
      ) : null}
      {!isConnected ? (
        <ProtectedForm form="apple_iap">
          <div className="settings-form-stack">
            <label>
              Apple app name
              <input onChange={(event) => setForm({ ...form, appName: event.target.value })} type="text" value={form.appName} />
            </label>
            <label>
              Apple bundle ID
              <input onChange={(event) => setForm({ ...form, bundleId: event.target.value })} type="text" value={form.bundleId} />
            </label>
            <label>
              Apple app ID
              <input onChange={(event) => setForm({ ...form, appAppleId: event.target.value })} type="text" value={form.appAppleId || ''} />
            </label>
            <label>
              Apple issuer ID
              <input onChange={(event) => setForm({ ...form, issuerId: event.target.value })} type="text" value={form.issuerId} />
            </label>
            <label>
              Apple key ID
              <input onChange={(event) => setForm({ ...form, keyId: event.target.value })} type="text" value={form.keyId} />
            </label>
            <label>
              App Store environment
              <select onChange={(event) => setForm({ ...form, environment: event.target.value as 'sandbox' | 'production' })} value={form.environment}>
                <option value="production">Production</option>
                <option value="sandbox">Sandbox</option>
              </select>
            </label>
            <label>
              Apple private key (.p8 contents)
              <textarea onChange={(event) => setForm({ ...form, privateKey: event.target.value })} rows={6} value={form.privateKey} />
            </label>
            <label>
              Apple webhook secret
              <input autoComplete="off" onChange={(event) => setForm({ ...form, webhookSecret: event.target.value })} type="password" value={form.webhookSecret} />
            </label>
            <div className="button-row">
              <button
                className="primary-button"
                disabled={readOnly || isWorking || !status?.isConfigured || !form.appName.trim() || !form.bundleId.trim() || !form.issuerId.trim() || !form.keyId.trim() || !form.privateKey.trim() || !form.webhookSecret.trim()}
                onClick={async () => {
                  await onConnect({
                    ...form,
                    appAppleId: form.appAppleId?.trim() || null,
                  });
                  setForm({
                    appName: '',
                    bundleId: '',
                    appAppleId: '',
                    issuerId: '',
                    keyId: '',
                    privateKey: '',
                    webhookSecret: '',
                    environment: form.environment,
                  });
                }}
                title={readOnly ? readOnlyMessage : undefined}
                type="button"
              >
                {isWorking ? 'Working...' : needsReconnect ? 'Reconnect Apple App Store' : 'Connect Apple App Store'}
              </button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </CollapsibleCard>
  );
}
