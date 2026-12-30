import { useState } from 'react';
import { LuWorkflow } from 'react-icons/lu';
import { CollapsibleCard } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type {
  AttributionAppItem,
  AttributionAppPlatform,
  AttributionConnectionInput,
  AttributionConnectionStatus,
} from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

type AppDraft = {
  externalAppId: string;
  name: string;
  appPlatform: AttributionAppPlatform;
  bundleId: string;
  appStoreId: string;
  timezone: string;
  currency: string;
  isSelected: boolean;
};

function createEmptyAppDraft(): AppDraft {
  return {
    externalAppId: '',
    name: '',
    appPlatform: 'ios',
    bundleId: '',
    appStoreId: '',
    timezone: 'UTC',
    currency: 'USD',
    isSelected: true,
  };
}

function normalizeAppDrafts(apps: AppDraft[]): AttributionConnectionInput['apps'] {
  return apps.map((app) => ({
    externalAppId: app.externalAppId.trim(),
    name: app.name.trim(),
    appPlatform: app.appPlatform,
    bundleId: app.bundleId.trim() || null,
    appStoreId: app.appStoreId.trim() || null,
    timezone: app.timezone.trim() || null,
    currency: app.currency.trim().toUpperCase() || null,
    isSelected: app.isSelected,
  }));
}

export function AppsFlyerAttributionPanel({
  apps,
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
  apps: AttributionAppItem[];
  focusSignal?: string | null;
  isFocused?: boolean;
  isWorking: boolean;
  onConnect: (input: AttributionConnectionInput) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSync: () => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  status: AttributionConnectionStatus | null;
  targetId?: string;
}) {
  const [accountName, setAccountName] = useState('');
  const [externalAccountId, setExternalAccountId] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [appDrafts, setAppDrafts] = useState<AppDraft[]>([createEmptyAppDraft()]);
  const isConnected = status?.status === 'CONNECTED';
  const needsReconnect = status?.status === 'RECONNECT_REQUIRED';
  const canSubmit = apiToken.trim() && appDrafts.every((app) => app.externalAppId.trim() && app.name.trim());

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused}
      expandSignal={isFocused ? focusSignal : null}
      id={targetId}
      icon={<LuWorkflow />}
      status={status?.status || 'UNKNOWN'}
      subtitle="Connect a mobile attribution workspace to pull installs, in-app revenue, and cohort data into AdPulse."
      title="AppsFlyer"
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

      <p className="muted-text">AppsFlyer is connected with an API token today, not OAuth. Add the apps you want AdPulse to normalize and match against campaign spend.</p>
      {status?.accountName ? <p className="muted-text">Connected workspace: {status.accountName}</p> : null}
      {status?.lastSyncedAt ? <p className="muted-text">Latest AppsFlyer sync {formatRelativeDate(status.lastSyncedAt)}.</p> : null}
      {status?.webhookUrl ? <p className="muted-text">Configure AppsFlyer or your webhook relay to forward this URL with the auth header below.</p> : null}
      {status?.webhookUrl ? <p className="muted-text">Webhook URL: <code>{status.webhookUrl}</code></p> : null}
      {status?.webhookHeaderName && status.hasWebhookSecret ? <p className="muted-text">Webhook auth header name: <code>{status.webhookHeaderName}</code>. Use the secret you entered when connecting.</p> : null}
      {isConnected || needsReconnect ? (
        <div className="button-row integration-audience-actions">
          <button className="secondary-button" disabled={readOnly || isWorking} onClick={() => void onSync()} title={readOnly ? readOnlyMessage : undefined} type="button">
            Sync attribution data
          </button>
        </div>
      ) : null}

      {apps.length > 0 ? (
        <div className="table-shell">
          <table className="campaign-table">
            <thead>
              <tr>
                <th scope="col">App</th>
                <th scope="col">External ID</th>
                <th scope="col">Platform</th>
                <th scope="col">Selected</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <tr key={app.id}>
                  <td>
                    <div className="table-primary">{app.appName}</div>
                    <div className="table-secondary">{app.providerLabel}</div>
                  </td>
                  <td>{app.externalAppId}</td>
                  <td>{app.appPlatform}</td>
                  <td>{app.isSelected ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {!isConnected ? (
        <ProtectedForm form="appsflyer">
          <div className="settings-form-stack">
            <label>
              Workspace name
              <input onChange={(event) => setAccountName(event.target.value)} placeholder="AppsFlyer workspace" type="text" value={accountName} />
            </label>
            <label>
              External account ID
              <input onChange={(event) => setExternalAccountId(event.target.value)} placeholder="Optional workspace identifier" type="text" value={externalAccountId} />
            </label>
            <label>
              API token
              <input autoComplete="off" onChange={(event) => setApiToken(event.target.value)} placeholder="AppsFlyer API token" type="password" value={apiToken} />
            </label>
            <label>
              Webhook secret
              <input autoComplete="off" onChange={(event) => setWebhookSecret(event.target.value)} placeholder="Used to protect the AppsFlyer webhook" type="password" value={webhookSecret} />
            </label>
            <div className="settings-form-stack">
              {appDrafts.map((app, index) => (
                <div className="panel-card" key={`app-draft-${index}`}>
                  <div className="section-header">
                    <div>
                      <h4>App {index + 1}</h4>
                      <p>Enter the AppsFlyer app identifier AdPulse should sync.</p>
                    </div>
                    {appDrafts.length > 1 ? (
                      <button
                        className="secondary-button"
                        disabled={readOnly}
                        onClick={() => setAppDrafts((current) => current.filter((_, currentIndex) => currentIndex !== index))}
                        title={readOnly ? readOnlyMessage : undefined}
                        type="button"
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                  <div className="settings-form-stack">
                    <label>
                      App name
                      <input
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, name: event.target.value } : item))}
                        placeholder="Pulse iOS"
                        type="text"
                        value={app.name}
                      />
                    </label>
                    <label>
                      External app ID
                      <input
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, externalAppId: event.target.value } : item))}
                        placeholder="id123456789 or com.adpulse.ios"
                        type="text"
                        value={app.externalAppId}
                      />
                    </label>
                    <label>
                      Platform
                      <select
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, appPlatform: event.target.value as AttributionAppPlatform } : item))}
                        value={app.appPlatform}
                      >
                        <option value="ios">iOS</option>
                        <option value="android">Android</option>
                        <option value="other">Other</option>
                      </select>
                    </label>
                    <label>
                      Bundle ID / package name
                      <input
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, bundleId: event.target.value } : item))}
                        placeholder="com.adpulse.ios"
                        type="text"
                        value={app.bundleId}
                      />
                    </label>
                    <label>
                      App Store ID
                      <input
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, appStoreId: event.target.value } : item))}
                        placeholder="123456789"
                        type="text"
                        value={app.appStoreId}
                      />
                    </label>
                    <label>
                      Timezone
                      <input
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, timezone: event.target.value } : item))}
                        placeholder="UTC"
                        type="text"
                        value={app.timezone}
                      />
                    </label>
                    <label>
                      Currency
                      <input
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, currency: event.target.value.toUpperCase() } : item))}
                        placeholder="USD"
                        type="text"
                        value={app.currency}
                      />
                    </label>
                    <label className="report-inline-toggle">
                      <input
                        checked={app.isSelected}
                        onChange={(event) => setAppDrafts((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, isSelected: event.target.checked } : item))}
                        type="checkbox"
                      />
                      <span>Include this app in attribution reporting</span>
                    </label>
                  </div>
                </div>
              ))}
            </div>
            <div className="button-row">
              <button className="secondary-button" disabled={readOnly} onClick={() => setAppDrafts((current) => [...current, createEmptyAppDraft()])} title={readOnly ? readOnlyMessage : undefined} type="button">
                Add another app
              </button>
              <button
                className="primary-button"
                disabled={readOnly || isWorking || !canSubmit}
                onClick={async () => {
                  await onConnect({
                    accountName: accountName.trim() || null,
                    externalAccountId: externalAccountId.trim() || null,
                    apiToken: apiToken.trim(),
                    webhookSecret: webhookSecret.trim() || null,
                    apps: normalizeAppDrafts(appDrafts),
                  });
                  setApiToken('');
                  setWebhookSecret('');
                }}
                title={readOnly ? readOnlyMessage : undefined}
                type="button"
              >
                {isWorking ? 'Working...' : needsReconnect ? 'Reconnect AppsFlyer' : 'Connect AppsFlyer'}
              </button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </CollapsibleCard>
  );
}
