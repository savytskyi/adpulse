import { PlatformIcon } from '../PlatformIcon';
import { CollapsibleCard, CollapsibleSection } from './CollapsibleIntegrationPanel';
import { getAggregateConnectionStatus, getNextSelection, sortAccounts } from '../../lib/integrationsPage';
import { getIntegrationTargetId } from '../../lib/integrationReconnectWarnings';
import { supportedIntegrationPlatforms } from '../../lib/platformCatalog';
import { getPlatformLabel } from '../../lib/reportTable';
import type { IntegrationItem } from '../../lib/types';

function getPlatformCardSubtitle(integration: IntegrationItem) {
  const platformLabel = getPlatformLabel(integration.platform);

  if (integration.status === 'CONNECTED') {
    if (integration.accountCount === 1) {
      return '1 ad account available to review.';
    }

    return `${integration.accountCount} ad accounts available to review.`;
  }

  if (integration.status === 'RECONNECT_REQUIRED') {
    return `Reconnect ${platformLabel} to restore account access.`;
  }

  if (integration.status === 'UNKNOWN') {
    return `${platformLabel} status is unavailable. Refresh before changing account selections.`;
  }

  return `Connect ${platformLabel} and choose which accounts feed your reports.`;
}

function IntegrationCardSkeleton({ platform }: { platform: string }) {
  const platformLabel = getPlatformLabel(platform);

  return (
    <article aria-hidden="true" className="panel-card integration-card-skeleton">
      <div className="section-header">
        <div>
          <h3>{platformLabel}</h3>
          <div className="integration-card-skeleton__line integration-card-skeleton__line--short" />
        </div>
        <span className="status-badge status-badge--neutral">loading</span>
      </div>
      <div className="button-row">
        <div className="integration-card-skeleton__button" />
        <div className="integration-card-skeleton__button integration-card-skeleton__button--secondary" />
      </div>
      <div className="integration-account-skeleton">
        {[0, 1, 2].map((row) => (
          <div className="integration-account-skeleton__row" key={`${platform}-${row}`}>
            <div className="integration-account-skeleton__check" />
            <div className="integration-account-skeleton__line" />
          </div>
        ))}
      </div>
    </article>
  );
}

export function AdPlatformIntegrationsSection({
  activePlatformSync,
  focusSignal,
  focusedPlatform,
  integrations,
  onConnect,
  onDisconnectRequest,
  onSelect,
  onSync,
  pendingSelectionIdsByPlatform = {},
  readOnly = false,
  readOnlyMessage,
  showIntegrationSkeletons,
}: {
  activePlatformSync: { platform: string; message: string } | null;
  focusSignal?: string | null;
  focusedPlatform?: string | null;
  integrations: IntegrationItem[];
  onConnect: (platform: string) => Promise<void> | void;
  onDisconnectRequest: (platform: string) => void;
  onSelect: (platform: string, accountIds: string[]) => Promise<void> | void;
  onSync: (platform: string) => Promise<void> | void;
  pendingSelectionIdsByPlatform?: Record<string, string[]>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  showIntegrationSkeletons: boolean;
}) {
  const sectionStatus = showIntegrationSkeletons ? 'PENDING' : getAggregateConnectionStatus(integrations.map((integration) => integration.status));

  return (
    <CollapsibleSection
      defaultExpanded={Boolean(focusedPlatform)}
      expandSignal={focusedPlatform ? focusSignal : null}
      headingId="ad-platforms-heading"
      id="integration-section-ad"
      icon={<PlatformIcon platform="meta" size={20} />}
      status={sectionStatus}
      subtitle="Connect ad networks and choose which accounts feed your reports."
      title="Ad platforms"
    >
      <div className="page-grid two-up integration-service-grid">
        {showIntegrationSkeletons
          ? supportedIntegrationPlatforms.map((platform) => <IntegrationCardSkeleton key={platform} platform={platform} />)
          : integrations.map((integration) => {
            const platformLabel = getPlatformLabel(integration.platform);
            const selectedIds = new Set(integration.selectedAccountIds);
            const pendingSelectionIds = new Set(pendingSelectionIdsByPlatform[integration.platform] || []);
            const sortedAccounts = sortAccounts(integration.accounts, selectedIds);
            const isPlatformSyncing = activePlatformSync?.platform === integration.platform;
            const isFocused = focusedPlatform === integration.platform;
            const visibleStatus = isPlatformSyncing ? 'PENDING' : integration.status;
            const hasKnownConnection = integration.status === 'CONNECTED' || integration.status === 'RECONNECT_REQUIRED';
            const showsConnectionButton = integration.status === 'DISCONNECTED' || integration.status === 'RECONNECT_REQUIRED';

            return (
              <CollapsibleCard
                as="article"
                className={isFocused ? 'integration-card--focused' : undefined}
                defaultExpanded={isFocused}
                expandSignal={isFocused ? focusSignal : null}
                id={getIntegrationTargetId('ad', integration.platform)}
                icon={<PlatformIcon platform={integration.platform} size={20} />}
                key={integration.platform}
                status={visibleStatus}
                subtitle={getPlatformCardSubtitle(integration)}
                title={platformLabel}
              >
                {hasKnownConnection ? (
                  <div className="button-row integration-card__controls">
                    <button
                      className="secondary-button integration-card__header-button"
                      disabled={readOnly || isPlatformSyncing}
                      onClick={() => void onSync(integration.platform)}
                      title={readOnly ? readOnlyMessage : undefined}
                      type="button"
                    >
                      Refresh accounts
                    </button>
                    <button
                      className="secondary-button integration-card__header-button integration-card__disconnect-button"
                      disabled={readOnly || isPlatformSyncing}
                      onClick={() => onDisconnectRequest(integration.platform)}
                      title={readOnly ? readOnlyMessage : undefined}
                      type="button"
                    >
                      Disconnect
                    </button>
                  </div>
                ) : null}
                {showsConnectionButton ? (
                  <div className="button-row">
                    <button className="primary-button" disabled={readOnly || isPlatformSyncing} onClick={() => void onConnect(integration.platform)} title={readOnly ? readOnlyMessage : undefined} type="button">
                      {isPlatformSyncing ? 'Working...' : integration.status === 'RECONNECT_REQUIRED' ? `Reconnect ${platformLabel}` : `Connect ${platformLabel}`}
                    </button>
                  </div>
                ) : null}
                {isPlatformSyncing ? (
                  <div className="integration-account-skeleton" aria-hidden="true">
                    {[0, 1, 2].map((row) => (
                      <div className="integration-account-skeleton__row" key={`${integration.platform}-loading-${row}`}>
                        <div className="integration-account-skeleton__check" />
                        <div className="integration-account-skeleton__line" />
                      </div>
                    ))}
                  </div>
                ) : integration.accounts.length ? (
                  <>
                    <p className="muted-text integration-account-help">{integration.selectedAccountIds.length ? 'Select the ad accounts you want included in reports.' : 'Select at least one ad account to include this provider in reports.'}</p>
                    <div className="table-shell">
                      <table aria-label={`${platformLabel} accounts`} className="campaign-table integration-account-table">
                        <tbody>
                          {sortedAccounts.map((account) => {
                            const isSelected = selectedIds.has(account.id);
                            const isSelectionPending = pendingSelectionIds.has(account.id);
                            const coverage = account.historyCoverage;
                            const incompleteDay = coverage?.firstIncompleteDay;
                            const nextSelection = getNextSelection(integration.selectedAccountIds, account.id);

                            return (
                              <tr
                                aria-disabled={readOnly || undefined}
                                aria-busy={isSelectionPending || undefined}
                                className={`integration-account-row${isSelectionPending ? ' integration-account-row--pending' : ''}`}
                                key={account.id}
                                onClick={readOnly ? undefined : () => void onSelect(integration.platform, nextSelection)}
                              >
                                <td className="integration-account-checkbox-cell">
                                  <span className="integration-account-checkbox-control">
                                    <input
                                      checked={isSelected}
                                      disabled={readOnly}
                                      onClick={(event) => event.stopPropagation()}
                                      onChange={() => void onSelect(integration.platform, nextSelection)}
                                      title={readOnly ? readOnlyMessage : undefined}
                                      type="checkbox"
                                    />
                                    {isSelectionPending ? (
                                      <span aria-label={`Saving ${account.name} selection`} className="integration-selection-spinner" role="status" />
                                    ) : null}
                                  </span>
                                </td>
                                <td className="integration-account-name-cell">
                                  {account.name}
                                  {coverage?.verifiedThrough ? (
                                    <div className="muted-text">Ad history verified through {coverage.verifiedThrough}.</div>
                                  ) : coverage?.verifiedFrom ? (
                                    <div className="muted-text">Ad history verification pending.</div>
                                  ) : null}
                                  {incompleteDay ? (
                                    <div className="muted-text">Ad history needs a retry for {incompleteDay.date.slice(0, 10)}.</div>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <p className="muted-text integration-account-empty-state">
                    {integration.status === 'CONNECTED'
                      ? 'Connected, but no ad accounts were returned yet. Try refreshing if this looks incomplete.'
                      : integration.status === 'RECONNECT_REQUIRED'
                        ? 'Reconnect this provider to restore access to its ad accounts.'
                        : integration.status === 'UNKNOWN'
                          ? 'This provider status is unavailable. Refresh integrations before connecting or selecting accounts.'
                          : `Connect ${platformLabel} to load the ad accounts available in your workspace.`}
                  </p>
                )}
              </CollapsibleCard>
            );
          })}
      </div>
    </CollapsibleSection>
  );
}
