import { useState } from 'react';
import { LuPlay } from 'react-icons/lu';
import { CollapsibleCard } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type { GooglePlayConnectionInput, PaymentConnectionStatus } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

export function GooglePlayPaymentsPanel({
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
  onConnect: (input: GooglePlayConnectionInput) => Promise<void>;
  onDisconnect: () => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  status: PaymentConnectionStatus | null;
  targetId?: string;
}) {
  const [form, setForm] = useState<GooglePlayConnectionInput>({
    appName: '',
    packageName: '',
    serviceAccountJson: '',
    webhookSecret: '',
    productCatalogJson: '',
  });
  const isConnected = status?.status === 'CONNECTED';
  const needsReconnect = status?.status === 'RECONNECT_REQUIRED';

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused}
      expandSignal={isFocused ? focusSignal : null}
      id={targetId}
      icon={<LuPlay />}
      status={status?.status || 'UNKNOWN'}
      subtitle="Connect Google Play real-time developer notifications so AdPulse can verify Android payment events and track them as first-party revenue."
      title="Google Play"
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

      <p className="muted-text">AdPulse stores your Google Play service account credentials encrypted and verifies subscription and purchase notifications against the Play Developer API.</p>
      <p className="muted-text">After connecting, configure Google Play RTDN, its Pub/Sub push target, or a webhook relay to send to the generated webhook URL with the auth header shown below.</p>
      <p className="muted-text">Optional product catalog pricing lets AdPulse fill in one-time Android purchase amounts when Google&apos;s purchase verification payload omits price data.</p>
      {status?.appName ? <p className="muted-text">Connected app: {status.appName}</p> : null}
      {status?.appIdentifier && status?.appIdentifierLabel ? <p className="muted-text">{status.appIdentifierLabel}: {status.appIdentifier}</p> : null}
      {status?.lastSyncedAt ? <p className="muted-text">Latest Google Play payment event {formatRelativeDate(status.lastSyncedAt)}.</p> : null}
      {!status?.isConfigured ? (
        <p className="muted-text">BACKEND_URL must be configured on the backend before AdPulse can generate a webhook URL for Google Play.</p>
      ) : null}
      {status?.webhookUrl ? (
        <label>
          Google Play webhook URL
          <input readOnly type="text" value={status.webhookUrl} />
        </label>
      ) : null}
      {status?.webhookHeaderName && status.hasWebhookSecret ? (
        <p className="muted-text">Webhook auth header name: <code>{status.webhookHeaderName}</code>. Use the webhook secret you entered when connecting.</p>
      ) : null}
      {!isConnected ? (
        <ProtectedForm form="google_play">
          <div className="settings-form-stack">
            <label>
              Google Play app name
              <input onChange={(event) => setForm({ ...form, appName: event.target.value })} type="text" value={form.appName} />
            </label>
            <label>
              Google Play package name
              <input onChange={(event) => setForm({ ...form, packageName: event.target.value })} type="text" value={form.packageName} />
            </label>
            <label>
              Google Play service account JSON
              <textarea onChange={(event) => setForm({ ...form, serviceAccountJson: event.target.value })} rows={8} value={form.serviceAccountJson} />
            </label>
            <label>
              Google Play webhook secret
              <input autoComplete="off" onChange={(event) => setForm({ ...form, webhookSecret: event.target.value })} type="password" value={form.webhookSecret} />
            </label>
            <label>
              Google Play product price catalog JSON (optional)
              <textarea
                onChange={(event) => setForm({ ...form, productCatalogJson: event.target.value })}
                placeholder={'{"coins_100":{"amount":4.99,"currency":"USD","label":"100 Coins"}}'}
                rows={5}
                value={form.productCatalogJson || ''}
              />
            </label>
            <div className="button-row">
              <button
                className="primary-button"
                disabled={readOnly || isWorking || !status?.isConfigured || !form.appName.trim() || !form.packageName.trim() || !form.serviceAccountJson.trim() || !form.webhookSecret.trim()}
                onClick={async () => {
                  await onConnect(form);
                  setForm({
                    appName: '',
                    packageName: '',
                    serviceAccountJson: '',
                    webhookSecret: '',
                    productCatalogJson: '',
                  });
                }}
                title={readOnly ? readOnlyMessage : undefined}
                type="button"
              >
                {isWorking ? 'Working...' : needsReconnect ? 'Reconnect Google Play' : 'Connect Google Play'}
              </button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </CollapsibleCard>
  );
}
