import { useWorkspaceFeatureAccess } from '../context/WorkspaceFeatureAccess';
import { WorkspaceAccessPrompt } from '../components/WorkspaceAccessPrompt';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AdPlatformIntegrationsSection } from '../components/integrations/AdPlatformIntegrationsSection';
import { AudienceConnectionsSection } from '../components/integrations/AudienceConnectionsSection';
import { DisconnectIntegrationDialog } from '../components/integrations/DisconnectIntegrationDialog';
import { MessagingIntegrationsSection } from '../components/integrations/MessagingIntegrationsSection';
import { MobileAttributionSection } from '../components/integrations/MobileAttributionSection';
import { PaymentIntegrationsSection } from '../components/integrations/PaymentIntegrationsSection';
import { TelegramTrackingPanel } from '../components/integrations/TelegramTrackingPanel';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  READ_ONLY_INTEGRATIONS_MESSAGE,
  useIntegrationActionRunner,
  type ActivePlatformSync,
  type ConnectionSummary,
} from '../hooks/useIntegrationActionRunner';
import { useIntegrationActions } from '../hooks/useIntegrationActions';
import { useIntegrationOAuthCallback } from '../hooks/useIntegrationOAuthCallback';
import { useIntegrationsPageData } from '../hooks/useIntegrationsPageData';
import { useMessagingIntegrationActions } from '../hooks/useMessagingIntegrationActions';
import { useSelectionDrafts } from '../hooks/useSelectionDrafts';
import { useTrackedLinkActions } from '../hooks/useTrackedLinkActions';
import { audienceConnections, audiencePlatforms, type AudiencePlatform } from '../lib/audienceConnections';
import { getIntegrationFocusFromSearchParams, getIntegrationTargetId, integrationFocusKey } from '../lib/integrationReconnectWarnings';
import { sortAudienceSources, sortPlatformIntegrations } from '../lib/integrationsPage';
import { isSupportedIntegrationPlatform } from '../lib/platformCatalog';
import { getPlatformLabel } from '../lib/reportTable';
import { webExtension } from '../webExtension';
import type { AudienceSourceItem, IntegrationItem, OrganicSocialProvider, PaymentProvider } from '../lib/types';

const organicSocialFocusProviders = new Set<OrganicSocialProvider>(['x', 'threads', 'facebook_page', 'instagram', 'reddit']);

function isOrganicSocialFocusProvider(provider: string | null | undefined): provider is OrganicSocialProvider {
  return Boolean(provider && organicSocialFocusProviders.has(provider as OrganicSocialProvider));
}

/** Shows the selection that the person made, before the API has confirmed it. */
function withSelectedAccounts(integration: IntegrationItem, selectedIds: string[]): IntegrationItem {
  return {
    ...integration,
    selectedAccountIds: selectedIds,
    accounts: integration.accounts.map((account) => ({ ...account, isSelected: selectedIds.includes(account.id) })),
  };
}

function withSelectedSources(sources: AudienceSourceItem[], selectedIds: string[]) {
  return sources.map((source) => ({ ...source, isSelected: selectedIds.includes(source.id) }));
}

export function IntegrationsPage() {
  const { token } = useAuth();
  const { selectedWorkspace, selectWorkspace } = useWorkspace();
  const selectedWorkspaceId = selectedWorkspace?.id || null;
  const isWorkspaceReadOnly = selectedWorkspace?.canWrite !== true;
  const featureAccess = useWorkspaceFeatureAccess();
  const hasFeatureAccess = featureAccess === 'active';
  const canManagePaidIntegrations = (hasFeatureAccess || featureAccess === 'connect') && !isWorkspaceReadOnly;
  const paidIntegrationsReadOnlyMessage = isWorkspaceReadOnly ? READ_ONLY_INTEGRATIONS_MESSAGE : 'Workspace access is required to manage this integration.';
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const focusedIntegration = useMemo(() => getIntegrationFocusFromSearchParams(searchParams), [searchParams]);
  const focusSignal = focusedIntegration ? integrationFocusKey(focusedIntegration) : null;
  const [error, setError] = useState<string | null>(null);
  const { accessPrompt } = webExtension();
  const [accessPromptPlatform, setAccessPromptPlatform] = useState<string | null>(null);
  const [disconnectConfirmationPlatform, setDisconnectConfirmationPlatform] = useState<string | null>(null);
  const [activePlatformSync, setActivePlatformSync] = useState<ActivePlatformSync>(null);
  const [activeAttributionProvider, setActiveAttributionProvider] = useState<string | null>(null);
  const [activePaymentProvider, setActivePaymentProvider] = useState<PaymentProvider | null>(null);
  const [connectionSummary, setConnectionSummary] = useState<ConnectionSummary>(null);
  const {
    integrations,
    audienceOverview,
    attributionOverview,
    messagingOverview,
    organicSocialOverview,
    paymentOverview,
    telegramTrackingSettings,
    telegramTrackedLinks,
    integrationsLoading,
    audienceOverviewError,
    attributionOverviewError,
    messagingOverviewError,
    organicSocialOverviewError,
    paymentOverviewError,
    applyTelegramTrackingSettings,
    loadIntegrations,
  } = useIntegrationsPageData(token, selectedWorkspaceId, hasFeatureAccess);

  const runnerOptions = {
    token,
    workspaceId: selectedWorkspaceId,
    readOnly: isWorkspaceReadOnly,
    loadIntegrations,
    setConnectionSummary,
    setError,
    setAccessPromptPlatform,
  };
  const runner = useIntegrationActionRunner(runnerOptions);
  const actions = useIntegrationActions({ ...runnerOptions, setActiveAttributionProvider, setActivePaymentProvider, setActivePlatformSync });
  const messaging = useMessagingIntegrationActions({ token, workspaceId: selectedWorkspaceId, canWrite: hasFeatureAccess && !isWorkspaceReadOnly, runner, setConnectionSummary });
  const trackedLinks = useTrackedLinkActions({ runner, applyTelegramTrackingSettings, setActivePlatformSync });

  useIntegrationOAuthCallback({
    activeWorkspaceId: selectedWorkspaceId,
    token,
    searchParams,
    navigate,
    loadIntegrations,
    onWorkspaceChange: selectWorkspace,
    setError,
    setActivePlatformSync,
    setConnectionSummary,
  });

  const basePlatformIntegrations = useMemo(
    () => sortPlatformIntegrations(integrations.filter((item) => item.platform !== 'telegram' && isSupportedIntegrationPlatform(item.platform))),
    [integrations],
  );
  const loadedAudienceSources = useMemo(
    () => Object.fromEntries(audiencePlatforms.map((platform) => [
      platform,
      sortAudienceSources((audienceOverview?.sources || []).filter((source) => source.provider === audienceConnections[platform].sourceProvider)),
    ])) as Record<AudiencePlatform, AudienceSourceItem[]>,
    [audienceOverview],
  );

  const adSelection = useSelectionDrafts<string>({
    workspaceId: selectedWorkspaceId,
    getSavedIds: (platform) => basePlatformIntegrations.find((integration) => integration.platform === platform)?.selectedAccountIds || [],
    save: actions.handleSelect,
  });
  const audienceSelection = useSelectionDrafts<AudiencePlatform>({
    workspaceId: selectedWorkspaceId,
    getSavedIds: (platform) => loadedAudienceSources[platform].filter((source) => source.isSelected).map((source) => source.id),
    save: actions.handleAudienceSelect,
  });

  const platformIntegrations = useMemo(
    () => basePlatformIntegrations.map((integration) => {
      const draft = adSelection.drafts[integration.platform];
      return draft ? withSelectedAccounts(integration, draft.selectedIds) : integration;
    }),
    [adSelection.drafts, basePlatformIntegrations],
  );
  const audienceSources = useMemo(
    () => Object.fromEntries(audiencePlatforms.map((platform) => {
      const draft = audienceSelection.drafts[platform];
      return [platform, draft ? withSelectedSources(loadedAudienceSources[platform], draft.selectedIds) : loadedAudienceSources[platform]];
    })) as Record<AudiencePlatform, AudienceSourceItem[]>,
    [audienceSelection.drafts, loadedAudienceSources],
  );

  function audienceStatus(provider: AudienceSourceItem['provider']) {
    return audienceOverview?.statuses.find((status) => status.provider === provider) || null;
  }

  const focusedAdPlatform = focusedIntegration?.category === 'ad' ? focusedIntegration.provider : null;
  const focusedAudienceProvider = focusedIntegration?.category === 'audience'
    ? focusedIntegration.provider
    : focusedIntegration?.category === 'organic-social' && isOrganicSocialFocusProvider(focusedIntegration.provider)
      ? focusedIntegration.provider
      : null;
  const focusedAttributionProvider = focusedIntegration?.category === 'attribution' ? focusedIntegration.provider : null;
  const focusedMessagingProvider = focusedIntegration?.category === 'messaging' ? focusedIntegration.provider : null;
  const focusedPaymentProvider = focusedIntegration?.category === 'payment' ? focusedIntegration.provider : null;

  /** For the controls that do not send a request themselves. The actions check this on their own. */
  function writable<Args extends unknown[]>(change: (...args: Args) => void) {
    return (...args: Args) => (isWorkspaceReadOnly ? setError(READ_ONLY_INTEGRATIONS_MESSAGE) : change(...args));
  }

  const requestDisconnect = writable((platform: string) => {
    if (selectedWorkspace?.role === 'OWNER') setDisconnectConfirmationPlatform(platform);
    else setError('Only the workspace owner can disconnect a provider, because that can delete its data.');
  });

  useEffect(() => {
    if (!selectedWorkspaceId) {
      return;
    }

    loadIntegrations().catch((loadError) => {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load integrations');
    });
  }, [loadIntegrations, selectedWorkspaceId]);

  useEffect(() => {
    if (!focusedIntegration || !focusSignal) {
      return undefined;
    }

    const targetCategory = focusedIntegration.category === 'organic-social' && isOrganicSocialFocusProvider(focusedIntegration.provider)
      ? 'audience'
      : focusedIntegration.category;
    const targetId = getIntegrationTargetId(targetCategory, focusedIntegration.provider);
    const timeoutId = window.setTimeout(() => {
      document.getElementById(targetId)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [focusSignal, focusedIntegration, integrationsLoading]);

  useEffect(() => {
    if (!disconnectConfirmationPlatform) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDisconnectConfirmationPlatform(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [disconnectConfirmationPlatform]);

  async function confirmDisconnect() {
    if (!disconnectConfirmationPlatform) {
      return;
    }

    const platform = disconnectConfirmationPlatform;
    setDisconnectConfirmationPlatform(null);
    await actions.handleDisconnect(platform);
  }

  const showIntegrationSkeletons = integrationsLoading && platformIntegrations.length === 0;
  const disconnectConfirmationLabel = disconnectConfirmationPlatform ? getPlatformLabel(disconnectConfirmationPlatform) : null;

  return (
    <div className="page-stack">
      <section className="panel-card">
        <h2>Integrations</h2>
        <p>Connect ad platforms, audience channels and payment providers, then choose which accounts appear in your reports.</p>
      </section>

      {activePlatformSync ? (
        <section aria-live="polite" className="panel-card integration-progress-card" role="status">
          <strong>{getPlatformLabel(activePlatformSync.platform)} is syncing</strong>
          <p>{activePlatformSync.message}</p>
        </section>
      ) : null}

      {connectionSummary ? (
        <section aria-live="polite" className="panel-card integration-progress-card integration-progress-card--success" role="status">
          <strong>{getPlatformLabel(connectionSummary.platform)} connected</strong>
          <p>{connectionSummary.message}</p>
        </section>
      ) : null}

      {featureAccess === 'inactive' ? <WorkspaceAccessPrompt readOnly={isWorkspaceReadOnly} /> : null}

      {isWorkspaceReadOnly && hasFeatureAccess ? (
        <section className="panel-card integration-progress-card" role="status">
          <strong>Read-only workspace</strong>
          <p>{READ_ONLY_INTEGRATIONS_MESSAGE}</p>
        </section>
      ) : null}

      {error ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Integration error</strong>
          <p>{error}</p>
        </section>
      ) : null}

      <AdPlatformIntegrationsSection
        activePlatformSync={activePlatformSync}
        focusSignal={focusSignal}
        focusedPlatform={focusedAdPlatform}
        integrations={platformIntegrations}
        onConnect={actions.handleConnect}
        onDisconnectRequest={requestDisconnect}
        onSelect={writable(adSelection.changeSelection)}
        onSync={actions.handleSync}
        pendingSelectionIdsByPlatform={adSelection.pendingIdsByPlatform}
        readOnly={!canManagePaidIntegrations}
        readOnlyMessage={paidIntegrationsReadOnlyMessage}
        showIntegrationSkeletons={showIntegrationSkeletons}
      />

      <AudienceConnectionsSection
        activePlatformSync={activePlatformSync}
        audienceOverviewError={audienceOverviewError}
        focusSignal={focusSignal}
        focusedProvider={focusedAudienceProvider}
        discordSources={audienceSources.discord}
        discordStatus={audienceStatus('discord')}
        facebookPageSources={audienceSources['facebook-pages']}
        facebookPagesStatus={audienceStatus('facebook_page')}
        instagramAccountSources={audienceSources.instagram}
        instagramAccountsStatus={audienceStatus('instagram')}
        isDiscordSyncing={activePlatformSync?.platform === 'discord'}
        isFacebookPagesSyncing={activePlatformSync?.platform === 'facebook-pages'}
        isInstagramSyncing={activePlatformSync?.platform === 'instagram'}
        isSlackSyncing={activePlatformSync?.platform === 'slack'}
        isYouTubeSyncing={activePlatformSync?.platform === 'youtube'}
        onConnect={actions.handleConnect}
        onConnectOrganic={actions.handleOrganicSocialConnect}
        onCreateDiscordTrackedLink={trackedLinks.handleDiscordTrackedLinkCreate}
        onCreateSlackTrackedLink={trackedLinks.handleSlackTrackedLinkCreate}
        onDisconnectRequest={requestDisconnect}
        onDisconnectOrganic={actions.handleOrganicSocialDisconnect}
        onSelect={writable(audienceSelection.changeSelection)}
        onSync={actions.handleAudienceSync}
        onSyncOrganic={actions.handleOrganicSocialSync}
        showOrganicProviders={hasFeatureAccess}
        organicSocialOverview={organicSocialOverview}
        organicSocialOverviewError={organicSocialOverviewError}
        pendingSelectionIdsByPlatform={audienceSelection.pendingIdsByPlatform}
        readOnly={isWorkspaceReadOnly}
        readOnlyMessage={READ_ONLY_INTEGRATIONS_MESSAGE}
        slackSources={audienceSources.slack}
        slackStatus={audienceStatus('slack')}
        youtubeSources={audienceSources.youtube}
        youtubeStatus={audienceStatus('youtube')}
      />

      {hasFeatureAccess ? <MessagingIntegrationsSection
        error={messagingOverviewError}
        expandSignal={focusedMessagingProvider && focusedMessagingProvider !== 'telegram' ? focusSignal : null}
        focusedProvider={focusedMessagingProvider === 'telegram' ? null : focusedMessagingProvider}
        metaMessagingAccounts={messaging.metaAccounts}
        metaMessagingAccountsError={messaging.metaAccountsError}
        onDisconnect={messaging.handleMessagingDisconnect}
        onMetaAccountsSelect={messaging.handleMetaAccountsSelect}
        onMetaManualConnect={messaging.handleMetaManualConnect}
        onMetaOAuthConnect={messaging.handleMetaOAuthConnect}
        onWhatsAppAccountsSelect={messaging.handleWhatsAppAccountsSelect}
        onWhatsAppManualConnect={messaging.handleWhatsAppManualConnect}
        onWhatsAppOAuthConnect={messaging.handleWhatsAppOAuthConnect}
        overview={messagingOverview}
        readOnly={isWorkspaceReadOnly}
        readOnlyMessage={READ_ONLY_INTEGRATIONS_MESSAGE}
        whatsAppMessagingAccounts={messaging.whatsAppAccounts}
        whatsAppMessagingAccountsError={messaging.whatsAppAccountsError}
      /> : null}

      {hasFeatureAccess ? <MobileAttributionSection
        actions={actions}
        activeProvider={activeAttributionProvider}
        error={attributionOverviewError}
        focusedProvider={focusedAttributionProvider}
        focusSignal={focusSignal}
        overview={attributionOverview}
        readOnly={isWorkspaceReadOnly}
        readOnlyMessage={READ_ONLY_INTEGRATIONS_MESSAGE}
      /> : null}

      <PaymentIntegrationsSection
        actions={actions}
        activeProvider={activePaymentProvider}
        error={paymentOverviewError}
        focusedProvider={focusedPaymentProvider}
        focusSignal={focusSignal}
        readOnly={!canManagePaidIntegrations}
        readOnlyMessage={paidIntegrationsReadOnlyMessage}
        statuses={paymentOverview?.statuses || []}
      />

      <TelegramTrackingPanel
        expandSignal={focusedMessagingProvider === 'telegram' ? focusSignal : null}
        id={getIntegrationTargetId('messaging', 'telegram')}
        links={telegramTrackedLinks}
        onConnectChannel={trackedLinks.handleTelegramChannelConnect}
        onCreateLink={trackedLinks.handleTelegramTrackedLinkCreate}
        onUpdateSettings={trackedLinks.handleTelegramTrackingSettingsUpdate}
        onUpdateLink={trackedLinks.handleTelegramTrackedLinkUpdate}
        readOnly={isWorkspaceReadOnly}
        readOnlyMessage={READ_ONLY_INTEGRATIONS_MESSAGE}
        settings={telegramTrackingSettings}
      />

      {accessPromptPlatform && !isWorkspaceReadOnly ? (
        <div className="toast-stack" role="status">
          <div className="action-toast">
            <strong>{accessPrompt.title}</strong>
            <p>{accessPrompt.connect(getPlatformLabel(accessPromptPlatform))}</p>
            <div className="button-row toast-actions">
              {accessPrompt.action ? (
                <Link className="primary-button" onClick={() => setAccessPromptPlatform(null)} to={accessPrompt.action.to}>
                  {accessPrompt.action.label}
                </Link>
              ) : null}
              <button className="secondary-button" onClick={() => setAccessPromptPlatform(null)} type="button">
                Later
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <DisconnectIntegrationDialog
        confirmLabel={disconnectConfirmationLabel ? `Disconnect ${disconnectConfirmationLabel}` : ''}
        description={disconnectConfirmationLabel ? `This will remove ${disconnectConfirmationLabel} access from this workspace. Imported data stays unless the provider requires its deletion. Settings shows what is stored and lets you delete it. You can reconnect later.` : ''}
        isOpen={Boolean(disconnectConfirmationPlatform && disconnectConfirmationLabel)}
        onClose={() => setDisconnectConfirmationPlatform(null)}
        onConfirm={confirmDisconnect}
        title={disconnectConfirmationLabel ? `Disconnect ${disconnectConfirmationLabel}?` : ''}
      />
    </div>
  );
}