import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { LuSend } from 'react-icons/lu';
import { CollapsibleCard, CollapsibleSection } from './CollapsibleIntegrationPanel';
import { formatRelativeDate, humanizeStatus } from '../../lib/formatters';
import type { MetaMessagingAccountsResponse, MetaMessagingManualConnectInput, MetaMessagingProvider, MessagingIntegrationsOverview, MessagingIntegrationProviderStatus, WhatsAppMessagingAccountsResponse, WhatsAppMessagingManualConnectInput } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

function getMessagingSectionStatus(overview: MessagingIntegrationsOverview | null, error: string | null) {
  if (error) {
    return 'UNAVAILABLE';
  }

  const providers = (overview?.providers || []).map((provider) => ({
    ...provider,
    status: getMessagingProviderDisplayStatus(provider),
  }));

  if (providers.some((provider) => provider.status === 'ERROR')) {
    return 'ERROR';
  }

  if (providers.some((provider) => provider.status === 'CONNECTED')) {
    return 'CONNECTED';
  }

  if (providers.some((provider) => provider.status === 'NEEDS_REVIEW')) {
    return 'NEEDS_REVIEW';
  }

  return 'DISCONNECTED';
}

function getMessagingProviderDisplayStatus(provider: MessagingIntegrationProviderStatus) {
  if ((provider.provider === 'instagram_messaging' || provider.provider === 'facebook_messenger') && provider.status === 'NEEDS_REVIEW') {
    return 'DISCONNECTED';
  }

  return provider.status;
}

function splitPermissions(value: string) {
  return value
    .split(',')
    .map((permission) => permission.trim())
    .filter(Boolean);
}

function defaultMetaPermissions(provider: MetaMessagingManualConnectInput['provider']) {
  return provider === 'instagram_messaging'
    ? 'instagram_manage_messages, pages_manage_metadata, pages_read_engagement'
    : 'pages_messaging, pages_manage_metadata, pages_read_engagement';
}

const MESSAGING_PERMISSION_REASONS: Record<string, string> = {
  instagram_manage_messages: 'Receive Instagram DM events after a customer messages your Instagram business account. AdPulse stores the user ID and timing for attribution; it does not send messages.',
  pages_messaging: 'Receive Messenger events after a customer messages your Facebook Page. AdPulse stores the sender ID and timing for attribution; it does not send messages.',
  business_management: 'List the Meta businesses the connected user manages so AdPulse can find WhatsApp Business Accounts during Business Login.',
  pages_manage_metadata: 'Required by Meta to subscribe the connected Page, or the Facebook Page linked to an Instagram account, to the AdPulse webhook.',
  pages_read_engagement: 'Read Page metadata needed to validate the connected account and support messaging attribution context.',
  whatsapp_business_messaging: 'Receive WhatsApp conversation events for connected business numbers. AdPulse stores limited identifiers and timing for attribution; it does not send WhatsApp messages.',
  whatsapp_business_management: 'Find and validate WhatsApp Business Accounts and phone numbers you choose to connect.',
};

const DISCONNECTABLE_MESSAGING_PROVIDERS = new Set([
  'whatsapp_business_messaging',
  'instagram_messaging',
  'facebook_messenger',
]);

function canDisconnectMessagingProvider(provider: MessagingIntegrationProviderStatus) {
  return DISCONNECTABLE_MESSAGING_PROVIDERS.has(provider.provider)
    && provider.status !== 'DISCONNECTED'
    && provider.status !== 'COMING_SOON'
    && provider.status !== 'UNKNOWN';
}

function PermissionReasonList({ permissions }: { permissions?: string[] | null }) {
  const visiblePermissions = permissions?.filter(Boolean) || [];
  if (visiblePermissions.length === 0) {
    return null;
  }

  return (
    <div className="table-shell">
      <table aria-label="Messaging permissions requested" className="campaign-table integration-account-table">
        <tbody>
          {visiblePermissions.map((permission) => (
            <tr className="integration-account-row" key={permission}>
              <td className="integration-account-name-cell"><code>{permission}</code></td>
              <td>{MESSAGING_PERMISSION_REASONS[permission] || 'Required by the connected messaging provider for this setup.'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function messagingProviderCardId(provider: string) {
  if (provider === 'telegram_messaging') {
    return 'integration-messaging-telegram';
  }

  return `integration-messaging-${provider.replace(/_/g, '-').replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '')}`;
}

function WhatsAppManualConnectForm({
  isWorking,
  onConnect,
  readOnly = false,
  readOnlyMessage,
}: {
  isWorking: boolean;
  onConnect?: (input: WhatsAppMessagingManualConnectInput) => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
}) {
  const [displayName, setDisplayName] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [webhookVerifyToken, setWebhookVerifyToken] = useState('');
  const [permissions, setPermissions] = useState('business_management, whatsapp_business_management, whatsapp_business_messaging');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || !onConnect || !phoneNumberId.trim()) {
      return;
    }

    try {
      await onConnect({
        wabaId: wabaId.trim() || null,
        phoneNumberId: phoneNumberId.trim(),
        displayName: displayName.trim() || null,
        accessToken: accessToken.trim() || null,
        webhookVerifyToken: webhookVerifyToken.trim() || null,
        permissions: splitPermissions(permissions),
        metadata: { setupSource: 'integrations_page' },
      });
    } finally {
      setAccessToken('');
      setWebhookVerifyToken('');
    }
  }

  return (
    <form className="page-stack" onSubmit={(event) => void handleSubmit(event)}>
      <div className="page-grid report-filters">
        <label>Display name
          <input disabled={readOnly} onChange={(event) => setDisplayName(event.target.value)} placeholder="Main WhatsApp line" value={displayName} />
        </label>
        <label>WABA ID
          <input disabled={readOnly} onChange={(event) => setWabaId(event.target.value)} placeholder="Optional business account id" value={wabaId} />
        </label>
        <label>Phone number ID
          <input disabled={readOnly} onChange={(event) => setPhoneNumberId(event.target.value)} placeholder="Required Meta phone number id" required value={phoneNumberId} />
        </label>
        <label>Webhook verify token
          <input disabled={readOnly} onChange={(event) => setWebhookVerifyToken(event.target.value)} placeholder="Token configured in Meta" value={webhookVerifyToken} />
        </label>
        <label>Access token
          <input disabled={readOnly} onChange={(event) => setAccessToken(event.target.value)} placeholder="Optional, encrypted if supplied" type="password" value={accessToken} />
        </label>
        <label>Permissions
          <input disabled={readOnly} onChange={(event) => setPermissions(event.target.value)} value={permissions} />
        </label>
      </div>
      <div className="button-row integration-audience-actions">
        <button className="primary-button" disabled={readOnly || !phoneNumberId.trim() || isWorking || !onConnect} title={readOnly ? readOnlyMessage : undefined} type="submit">
          {isWorking ? 'Saving WhatsApp setup...' : 'Save WhatsApp setup'}
        </button>
      </div>
    </form>
  );
}

function MetaMessagingManualConnectForm({
  isWorking,
  onConnect,
  provider,
  providerLabel,
  readOnly = false,
  readOnlyMessage,
}: {
  isWorking: boolean;
  onConnect?: (input: MetaMessagingManualConnectInput) => Promise<void>;
  provider: MetaMessagingManualConnectInput['provider'];
  providerLabel: string;
  readOnly?: boolean;
  readOnlyMessage?: string;
}) {
  const [displayName, setDisplayName] = useState('');
  const [providerAccountId, setProviderAccountId] = useState('');
  const [linkedPageId, setLinkedPageId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [webhookVerifyToken, setWebhookVerifyToken] = useState('');
  const [permissions, setPermissions] = useState(defaultMetaPermissions(provider));
  const isInstagram = provider === 'instagram_messaging';

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || !onConnect || !providerAccountId.trim()) {
      return;
    }

    try {
      await onConnect({
        provider,
        providerAccountId: providerAccountId.trim(),
        displayName: displayName.trim() || null,
        accessToken: accessToken.trim() || null,
        webhookVerifyToken: webhookVerifyToken.trim() || null,
        permissions: splitPermissions(permissions),
        metadata: {
          setupSource: 'integrations_page',
          ...(isInstagram && linkedPageId.trim() ? { linkedPageId: linkedPageId.trim() } : {}),
        },
      });
    } finally {
      setAccessToken('');
      setWebhookVerifyToken('');
    }
  }

  return (
    <form className="page-stack" onSubmit={(event) => void handleSubmit(event)}>
      <div className="page-grid report-filters">
        <label>Display name
          <input disabled={readOnly} onChange={(event) => setDisplayName(event.target.value)} placeholder={`${providerLabel} sales channel`} value={displayName} />
        </label>
        <label>Provider account ID
          <input disabled={readOnly} onChange={(event) => setProviderAccountId(event.target.value)} placeholder="Required Page or Instagram account id" required value={providerAccountId} />
        </label>
        {isInstagram ? (
          <label>Linked Facebook Page ID
            <input disabled={readOnly} onChange={(event) => setLinkedPageId(event.target.value)} placeholder="Required for Instagram webhook subscription" required value={linkedPageId} />
          </label>
        ) : null}
        <label>Webhook verify token
          <input disabled={readOnly} onChange={(event) => setWebhookVerifyToken(event.target.value)} placeholder="Optional app webhook token" value={webhookVerifyToken} />
        </label>
        <label>Access token
          <input disabled={readOnly} onChange={(event) => setAccessToken(event.target.value)} placeholder="Optional, encrypted if supplied" type="password" value={accessToken} />
        </label>
        <label>Permissions
          <input disabled={readOnly} onChange={(event) => setPermissions(event.target.value)} value={permissions} />
        </label>
      </div>
      <div className="button-row integration-audience-actions">
        <button className="primary-button" disabled={readOnly || !providerAccountId.trim() || (isInstagram && !linkedPageId.trim()) || isWorking || !onConnect} title={readOnly ? readOnlyMessage : undefined} type="submit">
          {isWorking ? `Saving ${providerLabel} setup...` : `Save ${providerLabel} setup`}
        </button>
      </div>
    </form>
  );
}

function MetaMessagingAccountSelection({
  accountsResponse,
  isWorking,
  onSelect,
  provider,
  providerLabel,
  readOnly = false,
  readOnlyMessage,
}: {
  accountsResponse?: MetaMessagingAccountsResponse | null;
  isWorking: boolean;
  onSelect?: (provider: MetaMessagingProvider, accountIds: string[]) => Promise<void> | void;
  provider: MetaMessagingProvider;
  providerLabel: string;
  readOnly?: boolean;
  readOnlyMessage?: string;
}) {
  const selectedAccountKey = accountsResponse?.selectedAccountIds.join('|') || '';
  const [selectedIds, setSelectedIds] = useState<string[]>(accountsResponse?.selectedAccountIds || []);

  useEffect(() => {
    setSelectedIds(accountsResponse?.selectedAccountIds || []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a refresh that returns the same accounts must not discard an unsaved selection
  }, [accountsResponse?.provider, selectedAccountKey]);

  if (!accountsResponse) {
    return <p className="muted-text">Connect with Facebook to load selectable {providerLabel} accounts for this workspace.</p>;
  }

  if (!accountsResponse.isConfigured) {
    return <p className="muted-text">Meta messaging OAuth is not configured on the backend yet. Add the Meta messaging app credentials and callback URL first.</p>;
  }

  if (accountsResponse.authStatus !== 'CONNECTED') {
    return <p className="muted-text">Connect with Facebook to load selectable {providerLabel} accounts.</p>;
  }

  if (accountsResponse.accounts.length === 0) {
    return <p className="muted-text integration-account-empty-state">Connected, but Meta did not return any selectable {providerLabel} accounts yet.</p>;
  }

  const selectedIdSet = new Set(selectedIds);
  function toggleAccount(accountId: string) {
    if (readOnly) {
      return;
    }

    setSelectedIds((currentIds) => (
      currentIds.includes(accountId)
        ? currentIds.filter((id) => id !== accountId)
        : [...currentIds, accountId]
    ));
  }

  return (
    <div className="page-stack">
      <p className="muted-text integration-account-help">Select the {providerLabel} accounts that should receive conversation webhooks. Deselecting here does not remove existing messaging connections.</p>
      <div className="table-shell">
        <table aria-label={`${providerLabel} messaging accounts`} className="campaign-table integration-account-table">
          <tbody>
            {accountsResponse.accounts.map((account) => (
              <tr aria-disabled={readOnly || undefined} className="integration-account-row" key={account.id} onClick={() => toggleAccount(account.id)}>
                <td className="integration-account-checkbox-cell">
                  <input
                    aria-label={`Connect ${account.displayName}`}
                    checked={selectedIdSet.has(account.id)}
                    disabled={readOnly}
                    onChange={() => toggleAccount(account.id)}
                    onClick={(event) => event.stopPropagation()}
                    title={readOnly ? readOnlyMessage : undefined}
                    type="checkbox"
                  />
                </td>
                <td className="integration-account-name-cell">
                  <div>{account.displayName}</div>
                  <div className="table-secondary">{account.providerAccountId}</div>
                </td>
                <td>{humanizeStatus(account.status)}</td>
                <td>{account.lastError ? <span className="error-text">{account.lastError}</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="button-row integration-audience-actions">
        <button
          className="secondary-button"
          disabled={readOnly || !onSelect || isWorking || selectedIds.length === 0}
          onClick={() => void onSelect?.(provider, selectedIds)}
          title={readOnly ? readOnlyMessage : undefined}
          type="button"
        >
          {isWorking ? `Connecting ${providerLabel}...` : `Connect selected ${providerLabel}`}
        </button>
      </div>
    </div>
  );
}

function WhatsAppMessagingAccountSelection({
  accountsResponse,
  isWorking,
  onSelect,
  readOnly = false,
  readOnlyMessage,
}: {
  accountsResponse?: WhatsAppMessagingAccountsResponse | null;
  isWorking: boolean;
  onSelect?: (accountIds: string[]) => Promise<void> | void;
  readOnly?: boolean;
  readOnlyMessage?: string;
}) {
  const selectedAccountKey = accountsResponse?.selectedAccountIds.join('|') || '';
  const [selectedIds, setSelectedIds] = useState<string[]>(accountsResponse?.selectedAccountIds || []);

  useEffect(() => {
    setSelectedIds(accountsResponse?.selectedAccountIds || []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a refresh that returns the same accounts must not discard an unsaved selection
  }, [selectedAccountKey]);

  if (!accountsResponse) {
    return <p className="muted-text">Connect WhatsApp to load selectable business phone numbers for this workspace.</p>;
  }

  if (!accountsResponse.isConfigured) {
    return <p className="muted-text">WhatsApp messaging OAuth is not configured on the backend yet. Add the Meta app credentials, WhatsApp redirect URL, and optional Embedded Signup configuration ID first.</p>;
  }

  if (accountsResponse.authStatus !== 'CONNECTED') {
    return <p className="muted-text">{accountsResponse.lastError ? `WhatsApp connection needs attention: ${accountsResponse.lastError}` : 'Connect WhatsApp to load selectable business phone numbers.'}</p>;
  }

  if (accountsResponse.accounts.length === 0) {
    if (accountsResponse.lastError) {
      return <p className="muted-text integration-account-empty-state">WhatsApp connected, but phone-number discovery failed: {accountsResponse.lastError}</p>;
    }

    return <p className="muted-text integration-account-empty-state">Connected, but Meta did not return any WhatsApp Business phone numbers yet. Confirm the Meta user manages a WABA with a registered phone number.</p>;
  }

  const selectedIdSet = new Set(selectedIds);
  function toggleAccount(accountId: string) {
    if (readOnly) {
      return;
    }

    setSelectedIds((currentIds) => (
      currentIds.includes(accountId)
        ? currentIds.filter((id) => id !== accountId)
        : [...currentIds, accountId]
    ));
  }

  return (
    <div className="page-stack">
      <p className="muted-text integration-account-help">Select the WhatsApp Business phone numbers that should receive conversation webhooks. AdPulse stores phone identifiers hashed or redacted at ingestion.</p>
      <div className="table-shell">
        <table aria-label="WhatsApp Business phone numbers" className="campaign-table integration-account-table">
          <tbody>
            {accountsResponse.accounts.map((account) => {
              const wabaName = typeof account.metadata?.wabaName === 'string' ? account.metadata.wabaName : account.wabaId;
              return (
                <tr aria-disabled={readOnly || undefined} className="integration-account-row" key={account.id} onClick={() => toggleAccount(account.id)}>
                  <td className="integration-account-checkbox-cell">
                    <input
                      aria-label={`Connect ${account.displayName}`}
                      checked={selectedIdSet.has(account.id)}
                      disabled={readOnly}
                      onChange={() => toggleAccount(account.id)}
                      onClick={(event) => event.stopPropagation()}
                      title={readOnly ? readOnlyMessage : undefined}
                      type="checkbox"
                    />
                  </td>
                  <td className="integration-account-name-cell">
                    <div>{account.displayName}</div>
                    <div className="table-secondary">Phone number ID {account.phoneNumberId}</div>
                  </td>
                  <td>{wabaName}</td>
                  <td>{humanizeStatus(account.status)}</td>
                  <td>{account.lastError ? <span className="error-text">{account.lastError}</span> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="button-row integration-audience-actions">
        <button
          className="secondary-button"
          disabled={readOnly || !onSelect || isWorking || selectedIds.length === 0}
          onClick={() => void onSelect?.(selectedIds)}
          title={readOnly ? readOnlyMessage : undefined}
          type="button"
        >
          {isWorking ? 'Connecting WhatsApp numbers...' : 'Connect selected WhatsApp numbers'}
        </button>
      </div>
    </div>
  );
}

function MessagingProviderCard({
  focusSignal,
  isFocused = false,
  isDisconnecting,
  isMetaWorking,
  isWhatsAppWorking,
  metaMessagingAccounts,
  onDisconnect,
  onMetaOAuthConnect,
  onMetaAccountsSelect,
  onMetaManualConnect,
  onWhatsAppAccountsSelect,
  onWhatsAppManualConnect,
  onWhatsAppOAuthConnect,
  provider,
  readOnly = false,
  readOnlyMessage,
  whatsAppMessagingAccounts,
}: {
  focusSignal?: string | null;
  isFocused?: boolean;
  isDisconnecting: boolean;
  isMetaWorking: boolean;
  isWhatsAppWorking: boolean;
  metaMessagingAccounts?: Partial<Record<MetaMessagingProvider, MetaMessagingAccountsResponse>>;
  onDisconnect?: (provider: MessagingIntegrationProviderStatus) => Promise<void> | void;
  onMetaAccountsSelect?: (provider: MetaMessagingProvider, accountIds: string[]) => Promise<void> | void;
  onMetaOAuthConnect?: (provider: MetaMessagingManualConnectInput['provider']) => Promise<void> | void;
  onMetaManualConnect?: (input: MetaMessagingManualConnectInput) => Promise<void>;
  onWhatsAppAccountsSelect?: (accountIds: string[]) => Promise<void> | void;
  onWhatsAppManualConnect?: (input: WhatsAppMessagingManualConnectInput) => Promise<void>;
  onWhatsAppOAuthConnect?: () => Promise<void> | void;
  provider: MessagingIntegrationProviderStatus;
  readOnly?: boolean;
  readOnlyMessage?: string;
  whatsAppMessagingAccounts?: WhatsAppMessagingAccountsResponse | null;
}) {
  const isWhatsAppCard = provider.provider === 'whatsapp_business_messaging';
  const isMetaMessagingCard = provider.provider === 'instagram_messaging' || provider.provider === 'facebook_messenger';
  const metaMessagingProvider = isMetaMessagingCard ? provider.provider as MetaMessagingManualConnectInput['provider'] : null;
  const showDisconnect = canDisconnectMessagingProvider(provider);
  const displayStatus = getMessagingProviderDisplayStatus(provider);

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused || provider.status === 'CONNECTED'}
      expandSignal={isFocused ? focusSignal : null}
      icon={<LuSend />}
      id={messagingProviderCardId(provider.provider)}
      status={displayStatus}
      subtitle={provider.tracks}
      title={provider.label}
    >
      <p className="muted-text">{provider.permissionStatus}</p>
      {provider.lastEventReceivedAt ? (
        <p className="muted-text">Latest conversation event {formatRelativeDate(provider.lastEventReceivedAt)}.</p>
      ) : (
        <p className="muted-text">No conversation event received yet.</p>
      )}
      {provider.webhookStatus ? <p className="muted-text">Webhook: {humanizeStatus(provider.webhookStatus)}</p> : null}
      {provider.webhookUrl ? <p className="muted-text">Webhook URL: <code>{provider.webhookUrl}</code></p> : null}
      {provider.requiredPermissions?.length ? (
        <>
          <p className="muted-text">Permissions requested for this messaging setup:</p>
          <PermissionReasonList permissions={provider.requiredPermissions} />
        </>
      ) : null}
      {provider.lastError ? <p className="error-text">Last error: {provider.lastError}</p> : null}
      {isWhatsAppCard ? (
        <>
          <p className="muted-text">Use Meta Business Login for WhatsApp to grant WhatsApp Business permissions, load WABAs and phone numbers, and subscribe selected WABAs to the AdPulse webhook. This is the approval-ready customer flow for App Review.</p>
          <p className="muted-text">Request <code>business_management</code>, <code>whatsapp_business_management</code>, and <code>whatsapp_business_messaging</code>. In App Review, show this button, the phone-number selection table, and a test inbound WhatsApp message appearing in conversation reports.</p>
          <div className="button-row integration-audience-actions">
            <button
              className="primary-button"
              disabled={readOnly || !onWhatsAppOAuthConnect || isWhatsAppWorking}
              onClick={() => onWhatsAppOAuthConnect?.()}
              title={readOnly ? readOnlyMessage : undefined}
              type="button"
            >
              {isWhatsAppWorking ? 'Starting WhatsApp connection...' : 'Connect WhatsApp'}
            </button>
          </div>
          <WhatsAppMessagingAccountSelection
            accountsResponse={whatsAppMessagingAccounts}
            isWorking={isWhatsAppWorking}
            onSelect={onWhatsAppAccountsSelect}
            readOnly={readOnly}
            readOnlyMessage={readOnlyMessage}
          />
          <p className="muted-text">Manual setup remains available for development, test workspaces, or Meta reviewer troubleshooting. If you provide a WABA ID and access token, AdPulse will subscribe that WhatsApp Business Account to the AdPulse webhook so Meta can send conversation events.</p>
          <ProtectedForm form="whatsapp_business_messaging">
            <WhatsAppManualConnectForm isWorking={isWhatsAppWorking} onConnect={onWhatsAppManualConnect} readOnly={readOnly} readOnlyMessage={readOnlyMessage} />
          </ProtectedForm>
        </>
      ) : null}
      {isMetaMessagingCard ? (
        <>
          <p className="muted-text">Use Facebook Login to grant messaging access for accounts you manage. After connection, AdPulse subscribes connected Pages or Instagram accounts to the AdPulse Meta webhook where Meta allows it. This is how AdPulse records when a customer writes to your business, saves the platform user ID and timestamp, and later measures time from first conversation to purchase.</p>
          <p className="muted-text">App admins, developers, and testers can test before App Review; production customer accounts still require approved Meta permissions.</p>
          <div className="button-row integration-audience-actions">
            <button
              className="primary-button"
              disabled={readOnly || !onMetaOAuthConnect || isMetaWorking}
              onClick={() => metaMessagingProvider ? onMetaOAuthConnect?.(metaMessagingProvider) : undefined}
              title={readOnly ? readOnlyMessage : undefined}
              type="button"
            >
              {isMetaWorking ? 'Starting Facebook Login...' : 'Connect with Facebook'}
            </button>
          </div>
          <MetaMessagingAccountSelection
            accountsResponse={metaMessagingProvider ? metaMessagingAccounts?.[metaMessagingProvider] : null}
            isWorking={isMetaWorking}
            onSelect={onMetaAccountsSelect}
            provider={metaMessagingProvider!}
            providerLabel={provider.label}
            readOnly={readOnly}
            readOnlyMessage={readOnlyMessage}
          />
          <p className="muted-text">Manual setup is still available if you already have the Page or Instagram account ID and a token.</p>
          <ProtectedForm form={metaMessagingProvider!}>
            <MetaMessagingManualConnectForm
              isWorking={isMetaWorking}
              onConnect={onMetaManualConnect}
              provider={metaMessagingProvider!}
              providerLabel={provider.label}
              readOnly={readOnly}
              readOnlyMessage={readOnlyMessage}
            />
          </ProtectedForm>
        </>
      ) : null}
      <div className="button-row integration-audience-actions">
        {provider.setupPath && provider.isActionable ? (
          <Link className="secondary-button" to={provider.setupPath}>Open setup</Link>
        ) : null}
        {showDisconnect ? (
          <button
            className="secondary-button"
            disabled={readOnly || !onDisconnect || isDisconnecting}
            onClick={() => void onDisconnect?.(provider)}
            title={readOnly ? readOnlyMessage : undefined}
            type="button"
          >
            {isDisconnecting ? 'Disconnecting...' : 'Disconnect'}
          </button>
        ) : null}
        <span className="muted-text">Status: {humanizeStatus(displayStatus)}</span>
      </div>
    </CollapsibleCard>
  );
}

export function MessagingIntegrationsSection({
  error,
  expandSignal,
  focusedProvider,
  metaMessagingAccounts,
  metaMessagingAccountsError,
  onDisconnect,
  onMetaAccountsSelect,
  onMetaManualConnect,
  onMetaOAuthConnect,
  onWhatsAppAccountsSelect,
  onWhatsAppManualConnect,
  onWhatsAppOAuthConnect,
  overview,
  readOnly = false,
  readOnlyMessage,
  whatsAppMessagingAccounts,
  whatsAppMessagingAccountsError,
}: {
  error: string | null;
  expandSignal?: string | null;
  focusedProvider?: string | null;
  metaMessagingAccounts?: Partial<Record<MetaMessagingProvider, MetaMessagingAccountsResponse>>;
  metaMessagingAccountsError?: string | null;
  onDisconnect?: (provider: string) => Promise<void> | void;
  onMetaAccountsSelect?: (provider: MetaMessagingProvider, accountIds: string[]) => Promise<void> | void;
  onMetaManualConnect?: (input: MetaMessagingManualConnectInput) => Promise<void>;
  onMetaOAuthConnect?: (provider: MetaMessagingManualConnectInput['provider']) => Promise<void> | void;
  onWhatsAppAccountsSelect?: (accountIds: string[]) => Promise<void> | void;
  onWhatsAppManualConnect?: (input: WhatsAppMessagingManualConnectInput) => Promise<void>;
  onWhatsAppOAuthConnect?: () => Promise<void> | void;
  overview: MessagingIntegrationsOverview | null;
  readOnly?: boolean;
  readOnlyMessage?: string;
  whatsAppMessagingAccounts?: WhatsAppMessagingAccountsResponse | null;
  whatsAppMessagingAccountsError?: string | null;
}) {
  const providers = overview?.providers || [];
  const [metaSetupError, setMetaSetupError] = useState<string | null>(null);
  const [metaSetupSuccess, setMetaSetupSuccess] = useState<string | null>(null);
  const [activeMetaSetupProvider, setActiveMetaSetupProvider] = useState<string | null>(null);
  const [whatsAppSetupError, setWhatsAppSetupError] = useState<string | null>(null);
  const [whatsAppSetupSuccess, setWhatsAppSetupSuccess] = useState<string | null>(null);
  const [isWhatsAppWorking, setIsWhatsAppWorking] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [disconnectSuccess, setDisconnectSuccess] = useState<string | null>(null);
  const [activeDisconnectProvider, setActiveDisconnectProvider] = useState<string | null>(null);

  async function handleMetaOAuthConnect(provider: MetaMessagingProvider) {
    if (!onMetaOAuthConnect) {
      return;
    }

    setMetaSetupError(null);
    setMetaSetupSuccess(null);
    setActiveMetaSetupProvider(provider);
    try {
      await onMetaOAuthConnect(provider);
    } catch (connectError) {
      setMetaSetupError(connectError instanceof Error ? connectError.message : 'Unable to start Meta messaging connection');
    } finally {
      setActiveMetaSetupProvider(null);
    }
  }

  async function handleMetaAccountsSelect(provider: MetaMessagingProvider, accountIds: string[]) {
    if (!onMetaAccountsSelect) {
      return;
    }

    setMetaSetupError(null);
    setMetaSetupSuccess(null);
    setActiveMetaSetupProvider(provider);
    try {
      await onMetaAccountsSelect(provider, accountIds);
      setMetaSetupSuccess(`${provider === 'instagram_messaging' ? 'Instagram Messaging' : 'Facebook Messenger'} accounts connected for conversation tracking.`);
    } catch (connectError) {
      setMetaSetupError(connectError instanceof Error ? connectError.message : 'Unable to connect selected Meta messaging accounts');
    } finally {
      setActiveMetaSetupProvider(null);
    }
  }

  async function handleMetaManualConnect(input: MetaMessagingManualConnectInput) {
    if (!onMetaManualConnect) {
      return;
    }

    setMetaSetupError(null);
    setMetaSetupSuccess(null);
    setActiveMetaSetupProvider(input.provider);
    try {
      await onMetaManualConnect(input);
      setMetaSetupSuccess(`${input.provider === 'instagram_messaging' ? 'Instagram Messaging' : 'Facebook Messenger'} setup saved. Configure the Meta messaging webhook to start receiving events.`);
    } catch (connectError) {
      setMetaSetupError(connectError instanceof Error ? connectError.message : 'Unable to save Meta messaging setup');
    } finally {
      setActiveMetaSetupProvider(null);
    }
  }

  async function handleWhatsAppManualConnect(input: WhatsAppMessagingManualConnectInput) {
    if (!onWhatsAppManualConnect) {
      return;
    }

    setWhatsAppSetupError(null);
    setWhatsAppSetupSuccess(null);
    setIsWhatsAppWorking(true);
    try {
      await onWhatsAppManualConnect(input);
      setWhatsAppSetupSuccess('WhatsApp Business Messaging setup saved. Configure the webhook URL in Meta to start receiving events.');
    } catch (connectError) {
      setWhatsAppSetupError(connectError instanceof Error ? connectError.message : 'Unable to save WhatsApp setup');
    } finally {
      setIsWhatsAppWorking(false);
    }
  }

  async function handleWhatsAppOAuthConnect() {
    if (!onWhatsAppOAuthConnect) {
      return;
    }

    setWhatsAppSetupError(null);
    setWhatsAppSetupSuccess(null);
    setIsWhatsAppWorking(true);
    try {
      await onWhatsAppOAuthConnect();
    } catch (connectError) {
      setWhatsAppSetupError(connectError instanceof Error ? connectError.message : 'Unable to start WhatsApp connection');
    } finally {
      setIsWhatsAppWorking(false);
    }
  }

  async function handleWhatsAppAccountsSelect(accountIds: string[]) {
    if (!onWhatsAppAccountsSelect) {
      return;
    }

    setWhatsAppSetupError(null);
    setWhatsAppSetupSuccess(null);
    setIsWhatsAppWorking(true);
    try {
      await onWhatsAppAccountsSelect(accountIds);
      setWhatsAppSetupSuccess('WhatsApp Business phone numbers connected for conversation tracking. Send a test WhatsApp message to confirm webhook delivery.');
    } catch (connectError) {
      setWhatsAppSetupError(connectError instanceof Error ? connectError.message : 'Unable to connect selected WhatsApp phone numbers');
    } finally {
      setIsWhatsAppWorking(false);
    }
  }

  async function handleDisconnect(provider: MessagingIntegrationProviderStatus) {
    if (!onDisconnect) {
      return;
    }

    setDisconnectError(null);
    setDisconnectSuccess(null);
    setActiveDisconnectProvider(provider.provider);
    try {
      await onDisconnect(provider.provider);
      setDisconnectSuccess(`${provider.label} disconnected. AdPulse also requested removal of the provider webhook subscription.`);
    } catch (disconnectProviderError) {
      setDisconnectError(disconnectProviderError instanceof Error ? disconnectProviderError.message : `Unable to disconnect ${provider.label}`);
    } finally {
      setActiveDisconnectProvider(null);
    }
  }

  return (
    <CollapsibleSection
      defaultExpanded={providers.some((provider) => provider.status === 'CONNECTED')}
      expandSignal={expandSignal}
      headingId="messaging-integrations-heading"
      id="integration-section-messaging"
      icon={<LuSend />}
      status={getMessagingSectionStatus(overview, error)}
      subtitle="Track customer conversation starts and first replies separately from audience joins and payment truth."
      title="Messaging"
    >
      {error ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Messaging integration error</strong>
          <p>{error}</p>
        </section>
      ) : null}
      {whatsAppSetupError ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>WhatsApp setup error</strong>
          <p>{whatsAppSetupError}</p>
        </section>
      ) : null}
      {metaSetupError ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Meta messaging setup error</strong>
          <p>{metaSetupError}</p>
        </section>
      ) : null}
      {metaMessagingAccountsError ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Meta messaging accounts unavailable</strong>
          <p>{metaMessagingAccountsError}</p>
        </section>
      ) : null}
      {disconnectError ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Messaging disconnect error</strong>
          <p>{disconnectError}</p>
        </section>
      ) : null}
      {whatsAppMessagingAccountsError ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>WhatsApp phone numbers unavailable</strong>
          <p>{whatsAppMessagingAccountsError}</p>
        </section>
      ) : null}
      {whatsAppSetupSuccess ? (
        <section aria-live="polite" className="panel-card integration-progress-card integration-progress-card--success" role="status">
          <strong>WhatsApp setup saved</strong>
          <p>{whatsAppSetupSuccess}</p>
        </section>
      ) : null}
      {metaSetupSuccess ? (
        <section aria-live="polite" className="panel-card integration-progress-card integration-progress-card--success" role="status">
          <strong>Meta messaging setup saved</strong>
          <p>{metaSetupSuccess}</p>
        </section>
      ) : null}
      {disconnectSuccess ? (
        <section aria-live="polite" className="panel-card integration-progress-card integration-progress-card--success" role="status">
          <strong>Messaging disconnected</strong>
          <p>{disconnectSuccess}</p>
        </section>
      ) : null}
      {providers.length > 0 ? (
        <div className="page-grid two-up integration-service-grid">
          {providers.map((provider) => (
            <MessagingProviderCard
              focusSignal={focusedProvider === provider.provider ? expandSignal : null}
              isFocused={focusedProvider === provider.provider}
              isDisconnecting={activeDisconnectProvider === provider.provider}
              isMetaWorking={activeMetaSetupProvider === provider.provider}
              isWhatsAppWorking={isWhatsAppWorking}
              key={provider.provider}
              metaMessagingAccounts={metaMessagingAccounts}
              onDisconnect={handleDisconnect}
              onMetaAccountsSelect={handleMetaAccountsSelect}
              onMetaManualConnect={handleMetaManualConnect}
              onMetaOAuthConnect={handleMetaOAuthConnect}
              onWhatsAppAccountsSelect={handleWhatsAppAccountsSelect}
              onWhatsAppManualConnect={handleWhatsAppManualConnect}
              onWhatsAppOAuthConnect={handleWhatsAppOAuthConnect}
              provider={provider}
              readOnly={readOnly}
              readOnlyMessage={readOnlyMessage}
              whatsAppMessagingAccounts={whatsAppMessagingAccounts}
            />
          ))}
        </div>
      ) : (
        <section className="panel-card">
          <p className="muted-text">Messaging providers will appear here after the overview endpoint responds.</p>
        </section>
      )}
    </CollapsibleSection>
  );
}
