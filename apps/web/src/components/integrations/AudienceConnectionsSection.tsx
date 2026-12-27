import { useState } from 'react';
import { PlatformIcon } from '../PlatformIcon';
import { AccountMultiSelect } from '../filters/AccountMultiSelect';
import { CollapsibleCard, CollapsibleSection } from './CollapsibleIntegrationPanel';
import {
  buildAudienceSourceOptions,
  getAggregateConnectionStatus,
  getAudienceVisibleStatus,
  getNextSelection,
} from '../../lib/integrationsPage';
import { getIntegrationTargetId } from '../../lib/integrationReconnectWarnings';
import { formatRelativeDate } from '../../lib/formatters';
import { getPlatformLabel } from '../../lib/reportTable';
import type {
  AudienceConnectionStatus,
  AudienceSourceItem,
  DiscordTrackedLinkInput,
  OrganicSocialConnectionsOverviewResponse,
  OrganicSocialProvider,
  OrganicSocialProviderStatusResponse,
  SlackTrackedLinkInput,
} from '../../lib/types';

type CommunityTrackedLinkInput = {
  connectionId: string;
  destinationUrl: string;
  campaign?: string | null;
};
type DirectAudienceOrganicProvider = Extract<OrganicSocialProvider, 'x' | 'threads' | 'reddit'>;

const META_AUDIENCE_PERMISSION_COPY = [
  { permission: 'business_management', reason: 'Find Business Manager assets you administer, such as Pages and Instagram professional accounts. AdPulse does not modify business settings or assets.' },
  { permission: 'pages_show_list', reason: 'List Facebook Pages you can manage so you can choose which Pages to connect.' },
  { permission: 'pages_read_engagement', reason: 'Read Page metadata and engagement or audience context used in reporting.' },
  { permission: 'pages_read_user_content', reason: 'Read Page visitor posts, comments, and replies for organic reply analytics. AdPulse does not publish or moderate Page content.' },
  { permission: 'read_insights', reason: 'Read aggregate Page and account insights for reporting and audience growth analysis.' },
  { permission: 'instagram_basic', reason: 'Identify connected Instagram professional accounts and basic profile metadata.' },
  { permission: 'instagram_manage_insights', reason: 'Read Instagram account insights such as follower and audience metrics.' },
  { permission: 'pages_manage_metadata', reason: 'Required by Meta for managed Page metadata access used during discovery and validation.' },
];

const directAudienceOrganicProviders: Array<{
  provider: DirectAudienceOrganicProvider;
  title: string;
  description: string;
}> = [
  {
    provider: 'x',
    title: 'X',
    description: 'Read owned posts, replies, engagement, impressions when your X API tier exposes them, and follower snapshots.',
  },
  {
    provider: 'threads',
    title: 'Threads',
    description: 'Read Threads posts, replies, follower snapshots, and account-level insights available through the Threads Graph API.',
  },
  {
    provider: 'reddit',
    title: 'Reddit',
    description: 'Read submitted posts, comments, comment counts, scores, and leave unavailable view or impression metrics empty.',
  },
];

function formatHandle(username: string | null | undefined) {
  const normalized = username?.trim();
  if (!normalized) {
    return null;
  }

  if (/^[ru]\//i.test(normalized)) {
    return normalized;
  }

  return `@${normalized.replace(/^@+/, '')}`;
}

function MetaAudiencePermissionDisclosure() {
  return (
    <div className="meta-audience-permission-disclosure">
      <p className="muted-text">
        Meta will ask for these permissions because this connection loads audience-reporting sources. AdPulse does not change ads, budgets, posts, Page settings, Instagram content, or Business Manager settings.
      </p>
      <dl aria-label="Meta permissions requested" className="meta-audience-permission-list">
        {META_AUDIENCE_PERMISSION_COPY.map((item) => (
          <div className="meta-audience-permission-list__item" key={item.permission}>
            <dt><code>{item.permission}</code></dt>
            <dd>{item.reason}</dd>
          </div>
        ))}
      </dl>
      <p className="muted-text">
        After connection, choose the accounts to include in audience reporting. Messaging tracking has its own Meta Messaging connection and account selection flow.
      </p>
    </div>
  );
}

function getAudienceProviderCardSubtitle({
  itemLabelPlural,
  itemLabelSingular,
  sources,
  status,
  statusDescription,
}: {
  itemLabelPlural: string;
  itemLabelSingular: string;
  sources: AudienceSourceItem[];
  status: AudienceConnectionStatus | null;
  statusDescription: string;
}) {
  if (status?.status === 'CONNECTED') {
    const sourceCount = status.availableCount || sources.length;

    if (sourceCount === 1) {
      return `1 ${itemLabelSingular} available to review.`;
    }

    if (sourceCount > 1) {
      return `${sourceCount} ${itemLabelPlural} available to review.`;
    }

    return `Connected, but no ${itemLabelPlural} were returned yet.`;
  }

  if (status?.status === 'UNKNOWN') {
    return `${status.label} status is unavailable. Refresh before changing source selections.`;
  }

  if (!status) {
    return 'Connection status is unavailable. Refresh integrations before making changes.';
  }

  return statusDescription;
}

function AudienceSourceTable({
  disabled = false,
  label,
  onSelect,
  pendingIds = [],
  readOnlyMessage,
  selectedIds,
  sources,
}: {
  disabled?: boolean;
  label: string;
  onSelect: (connectionIds: string[]) => void;
  pendingIds?: string[];
  readOnlyMessage?: string;
  selectedIds: string[];
  sources: AudienceSourceItem[];
}) {
  const selectedIdSet = new Set(selectedIds);
  const pendingIdSet = new Set(pendingIds);

  return (
    <div className="table-shell">
      <table aria-label={label} className="campaign-table integration-account-table">
        <tbody>
          {sources.map((source) => {
            const isSelected = selectedIdSet.has(source.id);
            const isSelectionPending = pendingIdSet.has(source.id);
            const nextSelection = getNextSelection(selectedIds, source.id);

            return (
              <tr
                aria-disabled={disabled || undefined}
                aria-busy={isSelectionPending || undefined}
                className={`integration-account-row${isSelectionPending ? ' integration-account-row--pending' : ''}`}
                key={source.id}
                onClick={disabled ? undefined : () => onSelect(nextSelection)}
              >
                <td className="integration-account-checkbox-cell">
                  <span className="integration-account-checkbox-control">
                    <input
                      aria-label={`Include ${source.sourceName}`}
                      checked={isSelected}
                      disabled={disabled}
                      onClick={(event) => event.stopPropagation()}
                      onChange={() => onSelect(nextSelection)}
                      title={disabled ? readOnlyMessage : undefined}
                      type="checkbox"
                    />
                    {isSelectionPending ? (
                      <span aria-label={`Saving ${source.sourceName} selection`} className="integration-selection-spinner" role="status" />
                    ) : null}
                  </span>
                </td>
                <td className="integration-account-name-cell">{source.sourceName}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CommunityTrackedLinkBuilder({
  helperCopy,
  isWorking,
  onCreate,
  platform,
  readOnly = false,
  readOnlyMessage,
  sources,
  sourceLabel,
  subtitle,
  title,
  trackedUrlLabel,
}: {
  helperCopy: string;
  isWorking: boolean;
  onCreate: (input: CommunityTrackedLinkInput) => Promise<{ redirectUrl: string }>;
  platform: 'discord' | 'slack';
  readOnly?: boolean;
  readOnlyMessage?: string;
  sources: AudienceSourceItem[];
  sourceLabel: string;
  subtitle: string;
  title: string;
  trackedUrlLabel: string;
}) {
  const connectedSources = sources.filter((source) => source.status === 'CONNECTED' || source.status === 'RECONNECT_REQUIRED');
  const [connectionId, setConnectionId] = useState('');
  const [destinationUrl, setDestinationUrl] = useState('');
  const [campaign, setCampaign] = useState('');
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null);
  const selectedConnectionId = connectionId || connectedSources[0]?.id || '';

  if (connectedSources.length === 0) {
    return null;
  }

  return (
    <CollapsibleCard
      icon={<PlatformIcon platform={platform} size={20} />}
      status="TRACKING"
      subtitle={subtitle}
      title={title}
    >
      <p className="muted-text">{helperCopy}</p>
      <div className="settings-form-stack">
        <label>
          {sourceLabel}
          <select disabled={readOnly} onChange={(event) => setConnectionId(event.target.value)} value={selectedConnectionId}>
            {connectedSources.map((source) => (
              <option key={source.id} value={source.id}>{source.sourceName}</option>
            ))}
          </select>
        </label>
        <label>
          Destination URL
          <input
            disabled={readOnly}
            onChange={(event) => setDestinationUrl(event.target.value)}
            placeholder="https://example.com/checkout"
            type="url"
            value={destinationUrl}
          />
        </label>
        <label>
          Campaign label
          <input
            disabled={readOnly}
            onChange={(event) => setCampaign(event.target.value)}
            placeholder="launch-offer"
            type="text"
            value={campaign}
          />
        </label>
        <div className="button-row">
          <button
            className="secondary-button"
            disabled={readOnly || isWorking || !selectedConnectionId || !destinationUrl.trim()}
            onClick={async () => {
              const result = await onCreate({
                connectionId: selectedConnectionId,
                destinationUrl: destinationUrl.trim(),
                campaign: campaign.trim() || null,
              });
              setRedirectUrl(result.redirectUrl);
            }}
            title={readOnly ? readOnlyMessage : undefined}
            type="button"
          >
            {isWorking ? 'Creating...' : 'Create tracked link'}
          </button>
        </div>
        {redirectUrl ? (
          <label>
            {trackedUrlLabel}
            <input readOnly type="text" value={redirectUrl} />
          </label>
        ) : null}
      </div>
    </CollapsibleCard>
  );
}

function AudienceProviderCard({
  cardTitle,
  connectLabel,
  focusSignal,
  focusProvider,
  disconnectedLabel,
  emptyConnectedLabel,
  emptyConnectedWarningOnly = false,
  iconPlatform,
  isSyncing,
  lastSyncedCopy,
  limitationsCopy = 'Campaign-level follower attribution is not available.',
  metaPermissionDisclosure = false,
  itemLabelPlural,
  itemLabelSingular,
  label,
  notConfiguredCopy = 'Meta audience OAuth is not configured on the backend yet. Add the Meta audience env vars and registered callback URL first.',
  onConnect,
  onDisconnect,
  onSelect,
  onSync,
  pendingSelectionIds = [],
  readOnly = false,
  readOnlyMessage,
  reconnectLabel,
  reconnectDescription,
  selectedIds,
  sources,
  sourceSelectionMode = 'table',
  showsConnectButton,
  status,
  statusDescription,
  syncButtons = [
    { days: 30 as const, label: 'Sync last 30 days' },
    { days: 90 as const, label: 'Sync last 90 days' },
  ],
  syncedLabel,
  visibleStatus,
}: {
  cardTitle: string;
  connectLabel: string;
  focusSignal?: string | null;
  focusProvider: string;
  disconnectedLabel: string;
  emptyConnectedLabel: string;
  emptyConnectedWarningOnly?: boolean;
  iconPlatform: string;
  isSyncing: boolean;
  lastSyncedCopy: string | null;
  limitationsCopy?: string;
  metaPermissionDisclosure?: boolean;
  itemLabelPlural: string;
  itemLabelSingular: string;
  label: string;
  notConfiguredCopy?: string;
  onConnect: () => void;
  onDisconnect: () => void;
  onSelect: (connectionIds: string[]) => void;
  onSync: (days: 30 | 90) => void;
  pendingSelectionIds?: string[];
  readOnly?: boolean;
  readOnlyMessage?: string;
  reconnectLabel: string;
  reconnectDescription: string;
  selectedIds: string[];
  sources: AudienceSourceItem[];
  sourceSelectionMode?: 'dropdown' | 'table';
  status: AudienceConnectionStatus | null;
  statusDescription: string;
  syncButtons?: Array<{ days: 30 | 90; label: string }>;
  syncedLabel: string;
  visibleStatus: string;
  showsConnectButton: boolean;
}) {
  const isUnavailable = visibleStatus === 'UNAVAILABLE';
  const hasKnownConnection = status?.status === 'CONNECTED' || status?.status === 'RECONNECT_REQUIRED';
  const isFocused = Boolean(focusSignal);
  const showsMinimalEmptyState = emptyConnectedWarningOnly
    && !isUnavailable
    && !showsConnectButton
    && status?.status === 'CONNECTED'
    && sources.length === 0;

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused}
      expandSignal={focusSignal}
      id={getIntegrationTargetId('audience', focusProvider)}
      icon={<PlatformIcon platform={status?.provider || iconPlatform} size={20} />}
      status={visibleStatus}
      subtitle={getAudienceProviderCardSubtitle({
        itemLabelPlural,
        itemLabelSingular,
        sources,
        status,
        statusDescription,
      })}
      title={cardTitle}
    >
      {!isUnavailable && hasKnownConnection ? (
        <div className="button-row integration-card__controls">
          <button
            className="secondary-button integration-card__header-button integration-card__disconnect-button"
            disabled={readOnly || isSyncing}
            onClick={onDisconnect}
            title={readOnly ? readOnlyMessage : undefined}
            type="button"
          >
            Disconnect
          </button>
        </div>
      ) : null}

      {showsMinimalEmptyState ? null : (
        <>
          <p className="muted-text">{syncedLabel}</p>
          <p className="muted-text">{limitationsCopy}</p>
          {lastSyncedCopy ? <p className="muted-text">{lastSyncedCopy}</p> : null}
        </>
      )}
      {status?.isConfigured === false ? (
        <p className="muted-text">{notConfiguredCopy}</p>
      ) : null}
      {metaPermissionDisclosure && !isUnavailable ? <MetaAudiencePermissionDisclosure /> : null}
      {isUnavailable ? (
        <p className="muted-text integration-account-empty-state">Unable to load connected {itemLabelPlural} right now.</p>
      ) : showsConnectButton ? (
        <div className="button-row">
          <button
            className="primary-button"
            disabled={readOnly || isSyncing || status?.isConfigured === false}
            onClick={onConnect}
            title={readOnly ? readOnlyMessage : undefined}
            type="button"
          >
            {isSyncing ? 'Working...' : status?.status === 'RECONNECT_REQUIRED' ? reconnectLabel : connectLabel}
          </button>
        </div>
      ) : (
        <>
          {sources.length > 0 ? (
            <>
              <p className="muted-text integration-account-help">Select the {itemLabelPlural} you want included in audience reporting.</p>
              {sourceSelectionMode === 'table' ? (
                <AudienceSourceTable
                  disabled={readOnly}
                  label={label}
                  onSelect={onSelect}
                  pendingIds={pendingSelectionIds}
                  readOnlyMessage={readOnlyMessage}
                  selectedIds={selectedIds}
                  sources={sources}
                />
              ) : (
                <AccountMultiSelect
                  itemLabelPlural={itemLabelPlural}
                  itemLabelSingular={itemLabelSingular}
                  label={label}
                  disabled={readOnly}
                  onChange={onSelect}
                  options={buildAudienceSourceOptions(sources)}
                  selectedIds={selectedIds}
                />
              )}
            </>
          ) : showsMinimalEmptyState ? (
            <div className="integration-account-empty-state integration-account-empty-state--warning">
              <span aria-label="Warning" className="integration-account-empty-state__icon" role="img">
                <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
                  <path d="M12 3.25 22 20.5H2L12 3.25Z" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
                  <path d="M12 9v5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
                  <path d="M12 17.5h.01" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="3" />
                </svg>
              </span>
              <p className="muted-text">{emptyConnectedLabel}</p>
            </div>
          ) : (
            <p className="muted-text integration-account-empty-state">{emptyConnectedLabel}</p>
          )}
          {showsMinimalEmptyState ? null : (
            <div className="button-row integration-audience-actions">
              {syncButtons.map((button) => (
                <button className="secondary-button" disabled={readOnly || isSyncing} key={button.label} onClick={() => onSync(button.days)} title={readOnly ? readOnlyMessage : undefined} type="button">
                  {button.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {!isUnavailable && status?.status === 'RECONNECT_REQUIRED' ? <p className="muted-text">{reconnectDescription}</p> : null}
      {!isUnavailable && status?.status === 'DISCONNECTED' ? <p className="muted-text">{disconnectedLabel}</p> : null}
      {!isUnavailable && (!status || status.status === 'UNKNOWN') ? <p className="muted-text">Refresh integrations to confirm this connection before changing it.</p> : null}
    </CollapsibleCard>
  );
}

function getOrganicVisibleStatus(status: OrganicSocialProviderStatusResponse | null, isSyncing: boolean, error: string | null) {
  if (isSyncing) {
    return 'PENDING';
  }

  return status?.status || (error ? 'UNAVAILABLE' : 'UNKNOWN');
}

function getOrganicConnectionStatusLabel(status: string) {
  if (status === 'RECONNECT_REQUIRED') {
    return 'Reconnect required';
  }

  return status === 'CONNECTED' ? 'Connected' : 'Disconnected';
}

function DirectAudienceOrganicProviderCard({
  activePlatformSync,
  error,
  focusSignal,
  onConnect,
  onDisconnect,
  onSync,
  overview,
  provider,
  readOnly,
  readOnlyMessage,
}: {
  activePlatformSync: { platform: string; message: string } | null;
  error: string | null;
  focusSignal?: string | null;
  onConnect: (provider: DirectAudienceOrganicProvider) => Promise<void> | void;
  onDisconnect: (provider: DirectAudienceOrganicProvider) => Promise<void> | void;
  onSync: (provider: DirectAudienceOrganicProvider, days: 30 | 90) => Promise<void> | void;
  overview: OrganicSocialConnectionsOverviewResponse | null;
  provider: typeof directAudienceOrganicProviders[number];
  readOnly?: boolean;
  readOnlyMessage?: string;
}) {
  const status = overview?.statuses.find((item) => item.provider === provider.provider) || null;
  const connections = (overview?.connections || []).filter((connection) => connection.provider === provider.provider);
  const isSyncing = activePlatformSync?.platform === provider.provider;
  const visibleStatus = getOrganicVisibleStatus(status, isSyncing, error);
  const isReconnectRequired = status?.status === 'RECONNECT_REQUIRED';
  const isConnected = status?.status === 'CONNECTED' || isReconnectRequired;
  const canConnect = !error && (!isConnected || isReconnectRequired);
  const canSync = !error && connections.some((connection) => connection.status === 'CONNECTED');
  const isFocused = Boolean(focusSignal);

  return (
    <CollapsibleCard
      className={isFocused ? 'integration-card--focused' : undefined}
      defaultExpanded={isFocused}
      expandSignal={focusSignal}
      id={getIntegrationTargetId('audience', provider.provider)}
      icon={<PlatformIcon platform={provider.provider} size={20} />}
      status={visibleStatus}
      subtitle={isConnected ? `${status?.connectedAccountCount || connections.length} audience channel${(status?.connectedAccountCount || connections.length) === 1 ? '' : 's'} connected.` : provider.description}
      title={provider.title}
    >
      <p className="muted-text">{provider.description}</p>
      {status?.lastSyncedAt ? <p className="muted-text">Latest channel sync {formatRelativeDate(status.lastSyncedAt)}.</p> : null}
      {status?.isConfigured === false ? <p className="muted-text">{getPlatformLabel(provider.provider)} OAuth is not configured on the backend yet.</p> : null}
      {status?.requiredScopes?.length ? (
        <p className="muted-text">
          Read-only scopes: {status.requiredScopes.map((scope, index) => (
            <span key={scope}>{index > 0 ? ', ' : ''}<code>{scope}</code></span>
          ))}
        </p>
      ) : null}
      {connections.length > 0 ? (
        <div className="table-shell">
          <table aria-label={`${provider.title} audience channel accounts`} className="campaign-table integration-account-table">
            <tbody>
              {connections.map((connection) => {
                const handle = formatHandle(connection.externalAccountUsername);

                return (
                  <tr key={connection.id}>
                    <td className="integration-account-name-cell integration-account-name-cell--stacked">
                      <span>{connection.externalAccountName}</span>
                      {handle ? <span className="table-secondary">{handle}</span> : null}
                    </td>
                    <td>{getOrganicConnectionStatusLabel(connection.status)}</td>
                    <td>{connection.lastSyncedAt ? formatRelativeDate(connection.lastSyncedAt) : 'Not synced yet'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : isConnected ? <p className="muted-text integration-account-empty-state">Connected, but no audience channel accounts were returned yet.</p> : null}
      <div className="button-row integration-audience-actions">
        {canConnect ? (
          <button
            className="primary-button"
            disabled={readOnly || isSyncing || status?.isConfigured === false}
            onClick={() => onConnect(provider.provider)}
            title={readOnly ? readOnlyMessage : undefined}
            type="button"
          >
            {isReconnectRequired ? `Reconnect ${provider.title}` : `Connect ${provider.title}`}
          </button>
        ) : null}
        {canSync ? (
          <>
            <button className="secondary-button" disabled={readOnly || isSyncing} onClick={() => onSync(provider.provider, 30)} title={readOnly ? readOnlyMessage : undefined} type="button">
              Sync last 30 days
            </button>
            <button className="secondary-button" disabled={readOnly || isSyncing} onClick={() => onSync(provider.provider, 90)} title={readOnly ? readOnlyMessage : undefined} type="button">
              Sync last 90 days
            </button>
          </>
        ) : null}
        {isConnected ? (
          <button className="secondary-button integration-card__disconnect-button" disabled={readOnly || isSyncing} onClick={() => onDisconnect(provider.provider)} title={readOnly ? readOnlyMessage : undefined} type="button">
            Disconnect
          </button>
        ) : null}
      </div>
      {status?.status === 'RECONNECT_REQUIRED' ? <p className="muted-text">Reconnect this audience channel to resume metrics syncs.</p> : null}
      {!error && status?.status === 'DISCONNECTED' ? <p className="muted-text">Connect {provider.title} to add it to Audience reports.</p> : null}
    </CollapsibleCard>
  );
}

export function AudienceConnectionsSection({
  activePlatformSync,
  audienceOverviewError,
  focusSignal,
  focusedProvider,
  facebookPageSources,
  facebookPagesStatus,
  discordSources,
  discordStatus,
  instagramAccountSources,
  instagramAccountsStatus,
  isDiscordSyncing,
  isFacebookPagesSyncing,
  isInstagramSyncing,
  isSlackSyncing,
  isYouTubeSyncing,
  onConnectOrganic,
  onConnect,
  onDisconnectRequest,
  onDisconnectOrganic,
  onCreateDiscordTrackedLink,
  onCreateSlackTrackedLink,
  onSelect,
  onSyncOrganic,
  onSync,
  organicSocialOverview,
  organicSocialOverviewError,
  pendingSelectionIdsByPlatform = {},
  readOnly = false,
  readOnlyMessage,
  showOrganicProviders = true,
  slackSources,
  slackStatus,
  youtubeSources,
  youtubeStatus,
}: {
  activePlatformSync: { platform: string; message: string } | null;
  audienceOverviewError: string | null;
  focusSignal?: string | null;
  focusedProvider?: string | null;
  facebookPageSources: AudienceSourceItem[];
  facebookPagesStatus: AudienceConnectionStatus | null;
  discordSources: AudienceSourceItem[];
  discordStatus: AudienceConnectionStatus | null;
  instagramAccountSources: AudienceSourceItem[];
  instagramAccountsStatus: AudienceConnectionStatus | null;
  isDiscordSyncing: boolean;
  isFacebookPagesSyncing: boolean;
  isInstagramSyncing: boolean;
  isSlackSyncing: boolean;
  isYouTubeSyncing: boolean;
  onConnect: (platform: 'facebook-pages' | 'instagram' | 'discord' | 'slack' | 'youtube') => Promise<void> | void;
  onConnectOrganic: (provider: DirectAudienceOrganicProvider) => Promise<void> | void;
  onCreateDiscordTrackedLink: (input: DiscordTrackedLinkInput) => Promise<{ redirectUrl: string }>;
  onCreateSlackTrackedLink: (input: SlackTrackedLinkInput) => Promise<{ redirectUrl: string }>;
  onDisconnectRequest: (platform: 'facebook-pages' | 'instagram' | 'discord' | 'slack' | 'youtube') => void;
  onDisconnectOrganic: (provider: DirectAudienceOrganicProvider) => Promise<void> | void;
  onSelect: (platform: 'facebook-pages' | 'instagram' | 'discord' | 'slack' | 'youtube', connectionIds: string[]) => Promise<void> | void;
  onSync: (platform: 'facebook-pages' | 'instagram' | 'discord' | 'slack' | 'youtube', days: 30 | 90) => Promise<void> | void;
  onSyncOrganic: (provider: DirectAudienceOrganicProvider, days: 30 | 90) => Promise<void> | void;
  organicSocialOverview: OrganicSocialConnectionsOverviewResponse | null;
  organicSocialOverviewError: string | null;
  pendingSelectionIdsByPlatform?: Partial<Record<'facebook-pages' | 'instagram' | 'discord' | 'slack' | 'youtube', string[]>>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  showOrganicProviders?: boolean;
  slackSources: AudienceSourceItem[];
  slackStatus: AudienceConnectionStatus | null;
  youtubeSources: AudienceSourceItem[];
  youtubeStatus: AudienceConnectionStatus | null;
}) {
  const facebookPagesVisibleStatus = getAudienceVisibleStatus(facebookPagesStatus, isFacebookPagesSyncing, audienceOverviewError);
  const instagramAccountsVisibleStatus = getAudienceVisibleStatus(instagramAccountsStatus, isInstagramSyncing, audienceOverviewError);
  const discordVisibleStatus = getAudienceVisibleStatus(discordStatus, isDiscordSyncing, audienceOverviewError);
  const slackVisibleStatus = getAudienceVisibleStatus(slackStatus, isSlackSyncing, audienceOverviewError);
  const youtubeVisibleStatus = getAudienceVisibleStatus(youtubeStatus, isYouTubeSyncing, audienceOverviewError);
  const organicStatuses = directAudienceOrganicProviders.map((provider) => organicSocialOverview?.statuses.find((status) => status.provider === provider.provider)?.status);
  const facebookPagesShowsConnectButton = !audienceOverviewError && (!facebookPagesStatus || facebookPagesStatus.status === 'DISCONNECTED' || facebookPagesStatus.status === 'RECONNECT_REQUIRED');
  const instagramAccountsShowsConnectButton = !audienceOverviewError && (!instagramAccountsStatus || instagramAccountsStatus.status === 'DISCONNECTED' || instagramAccountsStatus.status === 'RECONNECT_REQUIRED');
  const discordShowsConnectButton = !audienceOverviewError && (!discordStatus || discordStatus.status === 'DISCONNECTED' || discordStatus.status === 'RECONNECT_REQUIRED');
  const slackShowsConnectButton = !audienceOverviewError && (!slackStatus || slackStatus.status === 'DISCONNECTED' || slackStatus.status === 'RECONNECT_REQUIRED');
  const youtubeShowsConnectButton = !audienceOverviewError && (!youtubeStatus || youtubeStatus.status === 'DISCONNECTED' || youtubeStatus.status === 'RECONNECT_REQUIRED');
  const sectionStatus = audienceOverviewError && organicSocialOverviewError
    ? 'UNAVAILABLE'
    : getAggregateConnectionStatus([facebookPagesStatus?.status, instagramAccountsStatus?.status, discordStatus?.status, slackStatus?.status, youtubeStatus?.status, ...organicStatuses]);

  return (
    <CollapsibleSection
      defaultExpanded={Boolean(focusedProvider)}
      expandSignal={focusedProvider ? focusSignal : null}
      headingId="audience-connections-heading"
      id="integration-section-audience"
      icon={<PlatformIcon platform="facebook_page" size={20} />}
      status={sectionStatus}
      subtitle="Connect audience channels once, then use the same sources for follower, post, reply, impression, and audience-growth reporting."
      title="Audience connections"
    >
      {audienceOverviewError ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Audience connections unavailable</strong>
          <p>{audienceOverviewError}</p>
        </section>
      ) : null}
      {organicSocialOverviewError ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Audience channel metrics unavailable</strong>
          <p>{organicSocialOverviewError}</p>
        </section>
      ) : null}
      <div className="page-grid two-up integration-service-grid">
        <AudienceProviderCard
          cardTitle="Facebook Pages"
          connectLabel="Connect Facebook Pages"
          focusProvider="facebook_page"
          focusSignal={focusedProvider === 'facebook_page' ? focusSignal : null}
          disconnectedLabel="Connect Facebook Pages to load daily Page audience growth for this workspace."
          emptyConnectedLabel="Connected, but no managed Pages were returned yet."
          emptyConnectedWarningOnly
          iconPlatform="facebook_page"
          isSyncing={isFacebookPagesSyncing}
          lastSyncedCopy={facebookPagesStatus?.lastSyncedAt ? `Latest Page sync ${formatRelativeDate(facebookPagesStatus.lastSyncedAt)}.` : null}
          metaPermissionDisclosure
          itemLabelPlural="pages"
          itemLabelSingular="page"
          label="Facebook Pages"
          onConnect={() => onConnect('facebook-pages')}
          onDisconnect={() => onDisconnectRequest('facebook-pages')}
          onSelect={(connectionIds) => onSelect('facebook-pages', connectionIds)}
          onSync={(days) => onSync('facebook-pages', days)}
          pendingSelectionIds={pendingSelectionIdsByPlatform['facebook-pages']}
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          reconnectLabel="Reconnect Facebook Pages"
          reconnectDescription="Reconnect Facebook Pages to resume daily Page audience syncs."
          selectedIds={facebookPageSources.filter((source) => source.isSelected).map((source) => source.id)}
          sources={facebookPageSources}
          sourceSelectionMode="table"
          status={facebookPagesStatus}
          statusDescription="Connect managed Pages and sync daily audience size, posts, replies, and available Page insights."
          syncedLabel="Page growth, posts, replies, and insights are stored by day and compared with ad spend by day."
          visibleStatus={facebookPagesVisibleStatus}
          showsConnectButton={facebookPagesShowsConnectButton}
        />
        <AudienceProviderCard
          cardTitle="Instagram"
          connectLabel="Connect Instagram"
          focusProvider="instagram"
          focusSignal={focusedProvider === 'instagram' ? focusSignal : null}
          disconnectedLabel="Connect Instagram professional accounts to load daily follower growth for this workspace."
          emptyConnectedLabel="Connected, but no professional Instagram accounts were returned yet."
          emptyConnectedWarningOnly
          iconPlatform="instagram"
          isSyncing={isInstagramSyncing}
          lastSyncedCopy={instagramAccountsStatus?.lastSyncedAt ? `Latest Instagram sync ${formatRelativeDate(instagramAccountsStatus.lastSyncedAt)}.` : null}
          metaPermissionDisclosure
          itemLabelPlural="accounts"
          itemLabelSingular="account"
          label="Instagram accounts"
          onConnect={() => onConnect('instagram')}
          onDisconnect={() => onDisconnectRequest('instagram')}
          onSelect={(connectionIds) => onSelect('instagram', connectionIds)}
          onSync={(days) => onSync('instagram', days)}
          pendingSelectionIds={pendingSelectionIdsByPlatform.instagram}
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          reconnectLabel="Reconnect Instagram"
          reconnectDescription="Reconnect Instagram to resume daily follower syncs."
          selectedIds={instagramAccountSources.filter((source) => source.isSelected).map((source) => source.id)}
          sources={instagramAccountSources}
          sourceSelectionMode="table"
          status={instagramAccountsStatus}
          statusDescription="Connect professional accounts discovered through the Meta app."
          syncedLabel="Follower growth, media, comments, and account insights are stored by day and compared with ad spend by day."
          visibleStatus={instagramAccountsVisibleStatus}
          showsConnectButton={instagramAccountsShowsConnectButton}
        />
        <AudienceProviderCard
          cardTitle="Discord"
          connectLabel="Connect Discord"
          focusProvider="discord"
          focusSignal={focusedProvider === 'discord' ? focusSignal : null}
          disconnectedLabel="Connect Discord to ingest server joins, verification milestones, roles, and bot-posted CTA clicks."
          emptyConnectedLabel="Connected, but no Discord servers were returned yet. Install the Discord app into the server you want tracked."
          iconPlatform="discord"
          isSyncing={isDiscordSyncing}
          lastSyncedCopy={discordStatus?.lastSyncedAt ? `Latest Discord sync ${formatRelativeDate(discordStatus.lastSyncedAt)}.` : null}
          limitationsCopy="Plain invite links are weak attribution signals. Use AdPulse tracking links, verification gates, or forwarded bot events to preserve source tokens."
          itemLabelPlural="servers"
          itemLabelSingular="server"
          label="Discord servers"
          notConfiguredCopy="Discord OAuth and bot access are not configured on the backend yet. Add the Discord client ID, client secret, bot token, and callback URL first."
          onConnect={() => onConnect('discord')}
          onDisconnect={() => onDisconnectRequest('discord')}
          onSelect={(connectionIds) => onSelect('discord', connectionIds)}
          onSync={(days) => onSync('discord', days)}
          pendingSelectionIds={pendingSelectionIdsByPlatform.discord}
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          reconnectLabel="Reconnect Discord"
          reconnectDescription="Reconnect Discord to resume server events and member-count syncs."
          selectedIds={discordSources.filter((source) => source.isSelected).map((source) => source.id)}
          sources={discordSources}
          status={discordStatus}
          statusDescription="Track Discord server joins, verification milestones, roles, current size, and signed outbound CTA links."
          syncButtons={[{ days: 30, label: 'Sync current size' }]}
          syncedLabel="Discord bot/app events become audience events; current server size is refreshed when Discord allows it."
          visibleStatus={discordVisibleStatus}
          showsConnectButton={discordShowsConnectButton}
        />
        <AudienceProviderCard
          cardTitle="YouTube"
          connectLabel="Connect YouTube"
          focusProvider="youtube"
          focusSignal={focusedProvider === 'youtube' ? focusSignal : null}
          disconnectedLabel="Connect YouTube to load channel subscriber growth and content audience signals for this workspace."
          emptyConnectedLabel="Connected, but no owned YouTube channels were returned yet."
          iconPlatform="youtube"
          isSyncing={isYouTubeSyncing}
          lastSyncedCopy={youtubeStatus?.lastSyncedAt ? `Latest YouTube sync ${formatRelativeDate(youtubeStatus.lastSyncedAt)}.` : null}
          limitationsCopy="YouTube is an aggregate media signal, not a direct attribution source. Subscriber and view metrics can lag and should be compared with spend directionally."
          itemLabelPlural="channels"
          itemLabelSingular="channel"
          label="YouTube channels"
          notConfiguredCopy="YouTube OAuth is not configured on the backend yet. Add the YouTube client ID, client secret, and callback URL first."
          onConnect={() => onConnect('youtube')}
          onDisconnect={() => onDisconnectRequest('youtube')}
          onSelect={(connectionIds) => onSelect('youtube', connectionIds)}
          onSync={(days) => onSync('youtube', days)}
          pendingSelectionIds={pendingSelectionIdsByPlatform.youtube}
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          reconnectLabel="Reconnect YouTube"
          reconnectDescription="Reconnect YouTube to resume channel metric syncs."
          selectedIds={youtubeSources.filter((source) => source.isSelected).map((source) => source.id)}
          sources={youtubeSources}
          status={youtubeStatus}
          statusDescription="Track owned channel subscriber growth, current subscriber size, and aggregate content signals."
          syncedLabel="Subscriber gains/losses are stored by day; current channel size is refreshed when YouTube exposes it."
          visibleStatus={youtubeVisibleStatus}
          showsConnectButton={youtubeShowsConnectButton}
        />
        {showOrganicProviders && directAudienceOrganicProviders.map((provider) => (
          <DirectAudienceOrganicProviderCard
            activePlatformSync={activePlatformSync}
            error={organicSocialOverviewError}
            focusSignal={focusedProvider === provider.provider ? focusSignal : null}
            key={provider.provider}
            onConnect={onConnectOrganic}
            onDisconnect={onDisconnectOrganic}
            onSync={onSyncOrganic}
            overview={organicSocialOverview}
            provider={provider}
            readOnly={readOnly}
            readOnlyMessage={readOnlyMessage}
          />
        ))}
        <AudienceProviderCard
          cardTitle="Slack"
          connectLabel="Connect Slack"
          focusProvider="slack"
          focusSignal={focusedProvider === 'slack' ? focusSignal : null}
          disconnectedLabel="Connect Slack to ingest channel joins/leaves into Audience CRM and community reporting."
          emptyConnectedLabel="Connected, but no Slack channels were returned yet. Invite the Slack app to channels you want tracked."
          iconPlatform="slack"
          isSyncing={isSlackSyncing}
          lastSyncedCopy={slackStatus?.lastSyncedAt ? `Latest Slack sync ${formatRelativeDate(slackStatus.lastSyncedAt)}.` : null}
          limitationsCopy="Slack does not expose the ad or invite source for every join, so AdPulse tracks channel membership exactly where events are available and uses signed outbound links for click attribution."
          itemLabelPlural="channels"
          itemLabelSingular="channel"
          label="Slack channels"
          notConfiguredCopy="Slack OAuth and Events are not configured on the backend yet. Add the Slack client ID, client secret, signing secret, and callback URL first."
          onConnect={() => onConnect('slack')}
          onDisconnect={() => onDisconnectRequest('slack')}
          onSelect={(connectionIds) => onSelect('slack', connectionIds)}
          onSync={(days) => onSync('slack', days)}
          pendingSelectionIds={pendingSelectionIdsByPlatform.slack}
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          reconnectLabel="Reconnect Slack"
          reconnectDescription="Reconnect Slack to resume channel events and member-count syncs."
          selectedIds={slackSources.filter((source) => source.isSelected).map((source) => source.id)}
          sources={slackSources}
          status={slackStatus}
          statusDescription="Track Slack channel joins, leaves, current size, and signed outbound CTA links."
          syncButtons={[{ days: 30, label: 'Refresh channels' }]}
          syncedLabel="Slack joins and leaves are stored as audience events; current channel size is refreshed when Slack allows it."
          visibleStatus={slackVisibleStatus}
          showsConnectButton={slackShowsConnectButton}
        />
        <CommunityTrackedLinkBuilder
          helperCopy="Use these redirect URLs for offers, checkout links, or onboarding CTAs posted by your Discord bot or moderators. Native invite clicks are not enough for source-aware attribution."
          isWorking={isDiscordSyncing}
          onCreate={onCreateDiscordTrackedLink}
          platform="discord"
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          sources={discordSources}
          sourceLabel="Discord server source"
          subtitle="Create signed links for CTAs posted in Discord. Clicks can become attribution touches when the link includes a Discord user ID, email, or anonymous/session ID."
          title="Discord outbound link tracking"
          trackedUrlLabel="Tracked Discord URL"
        />
        <CommunityTrackedLinkBuilder
          helperCopy="Use these redirect URLs for offers, checkout links, or onboarding CTAs you post inside Slack. Slack does not expose native link-click events, so signed redirect links are the reliable path."
          isWorking={isSlackSyncing}
          onCreate={onCreateSlackTrackedLink}
          platform="slack"
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          sources={slackSources}
          sourceLabel="Slack channel source"
          subtitle="Create signed links for CTAs posted in Slack. Clicks can become attribution touches when the link includes a Slack user ID, email, or anonymous/session ID."
          title="Slack outbound link tracking"
          trackedUrlLabel="Tracked Slack URL"
        />
      </div>
    </CollapsibleSection>
  );
}
