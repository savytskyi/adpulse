import { useEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import { adPulseApi } from '../lib/api';
import { clearIntegrationOAuthWorkspace, readIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import { describeConnectedAccounts } from '../lib/integrationsPage';
import { isSupportedIntegrationPlatform } from '../lib/platformCatalog';
import { getPlatformLabel } from '../lib/reportTable';
import { captureFrontendException, trackEvent } from '../lib/telemetry';
import type { IntegrationItem, MetaMessagingProvider, OrganicSocialProvider } from '../lib/types';

type ActivePlatformSync = { platform: string; message: string } | null;
type ConnectionSummary = { platform: string; message: string } | null;
const audienceAndPaymentCallbackPlatforms = new Set(['instagram', 'facebook-pages', 'slack', 'discord', 'youtube', 'shopify', 'meta-messaging', 'whatsapp-messaging']);
const organicSocialOAuthProviders = new Set<OrganicSocialProvider>(['x', 'threads', 'reddit']);

type OAuthCallbackOptions = {
  activeWorkspaceId?: string | null;
  token: string | null;
  searchParams: URLSearchParams;
  navigate: NavigateFunction;
  loadIntegrations: (options?: { showLoading?: boolean; workspaceId?: string | null }) => Promise<IntegrationItem[]>;
  onWorkspaceChange?: (workspaceId: string) => void;
  setError: (error: string | null) => void;
  setActivePlatformSync: Dispatch<SetStateAction<ActivePlatformSync>>;
  setConnectionSummary: Dispatch<SetStateAction<ConnectionSummary>>;
};

function getOAuthProgressMessage(platform: string) {
  switch (platform) {
    case 'meta-messaging':
      return 'Connecting Meta Messaging and loading selectable accounts...';
    case 'whatsapp-messaging':
      return 'Connecting WhatsApp and loading business phone numbers...';
    case 'shopify':
      return 'Connecting Shopify and syncing recent paid orders...';
    case 'facebook-pages':
      return 'Connecting Facebook Pages and loading managed sources...';
    case 'instagram':
      return 'Connecting Instagram and loading managed sources...';
    case 'slack':
      return 'Connecting Slack and loading available channels...';
    case 'discord':
      return 'Connecting Discord and loading available servers...';
    case 'youtube':
      return 'Connecting YouTube and loading available channels...';
    default:
      return `Connecting ${getPlatformLabel(platform)} and loading available ad accounts...`;
  }
}

function isMetaMessagingProvider(value: string | null): value is MetaMessagingProvider {
  return value === 'instagram_messaging' || value === 'facebook_messenger';
}

function isOrganicSocialProvider(value: string | null): value is OrganicSocialProvider {
  return Boolean(value && organicSocialOAuthProviders.has(value as OrganicSocialProvider));
}

function getOrganicSocialOAuthStorageKey(provider: OrganicSocialProvider) {
  return `organic-social:${provider}`;
}

function isOAuthAccessDenied(error: string) {
  return error === 'access_denied' || error === 'user_denied';
}

export function useIntegrationOAuthCallback({
  activeWorkspaceId,
  token,
  searchParams,
  navigate,
  loadIntegrations,
  onWorkspaceChange,
  setError,
  setActivePlatformSync,
  setConnectionSummary,
}: OAuthCallbackOptions) {
  const processedCallbackRef = useRef<string | null>(null);

  useEffect(() => {
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const platform = searchParams.get('platform');
    const shop = searchParams.get('shop');
    const hmac = searchParams.get('hmac');
    const audienceAuthError = searchParams.get('audienceAuthError');
    const rawOrganicSocialProvider = searchParams.get('organicSocialProvider');
    const organicSocialProvider = isOrganicSocialProvider(rawOrganicSocialProvider) ? rawOrganicSocialProvider : null;
    const organicSocialAuthError = searchParams.get('organicSocialAuthError');
    const messagingAuthError = searchParams.get('messagingAuthError');
    const whatsappAuthError = searchParams.get('whatsappAuthError');
    const messagingProvider = searchParams.get('messagingProvider');
    const metaMessagingProvider = isMetaMessagingProvider(messagingProvider) ? messagingProvider : null;
    const oauthError = searchParams.get('error_description') || searchParams.get('error');

    if (!token) {
      return;
    }

    if (audienceAuthError) {
      platform && clearIntegrationOAuthWorkspace(platform, state);
      setError(isOAuthAccessDenied(audienceAuthError) ? 'Audience connection failed: access denied' : 'Audience connection failed');
      navigate('/app/integrations', { replace: true });
      return;
    }

    if (organicSocialAuthError) {
      if (organicSocialProvider) {
        clearIntegrationOAuthWorkspace(getOrganicSocialOAuthStorageKey(organicSocialProvider), state);
      }
      setError(isOAuthAccessDenied(organicSocialAuthError) ? 'Audience channel connection failed: access denied' : 'Audience channel connection failed');
      navigate('/app/integrations', { replace: true });
      return;
    }

    if (rawOrganicSocialProvider && !organicSocialProvider) {
      setError('Audience channel connection failed: unsupported provider');
      navigate('/app/integrations', { replace: true });
      return;
    }

    if (messagingAuthError) {
      platform && clearIntegrationOAuthWorkspace(platform, state);
      setError(isOAuthAccessDenied(messagingAuthError) ? 'Meta messaging connection failed: access denied' : 'Meta messaging connection failed');
      navigate('/app/integrations', { replace: true });
      return;
    }

    if (whatsappAuthError) {
      platform && clearIntegrationOAuthWorkspace(platform, state);
      setError(isOAuthAccessDenied(whatsappAuthError) ? 'WhatsApp messaging connection failed: access denied' : 'WhatsApp messaging connection failed');
      navigate('/app/integrations', { replace: true });
      return;
    }

    if (oauthError) {
      platform && clearIntegrationOAuthWorkspace(platform, state);
      setError(isOAuthAccessDenied(oauthError) ? 'Connection failed: access denied' : 'Connection failed');
      navigate('/app/integrations', { replace: true });
      return;
    }

    if (organicSocialProvider) {
      const storageKey = getOrganicSocialOAuthStorageKey(organicSocialProvider);
      if (!code) {
        return;
      }

      if (!state) {
        clearIntegrationOAuthWorkspace(storageKey);
        setError('Audience channel connection failed: missing provider state');
        navigate('/app/integrations', { replace: true });
        return;
      }

      const callbackKey = `${storageKey}:${state}:${code}`;
      if (processedCallbackRef.current === callbackKey) {
        return;
      }

      processedCallbackRef.current = callbackKey;
      const callbackWorkspaceId = readIntegrationOAuthWorkspace(storageKey, state);
      const workspaceOverride = callbackWorkspaceId ? [callbackWorkspaceId] as const : [] as const;
      const shouldSwitchWorkspace = Boolean(callbackWorkspaceId && callbackWorkspaceId !== activeWorkspaceId);
      setError(null);
      setConnectionSummary(null);
      setActivePlatformSync({
        platform: organicSocialProvider,
        message: `Connecting ${getPlatformLabel(organicSocialProvider)} audience channel...`,
      });
      if (callbackWorkspaceId && shouldSwitchWorkspace) {
        onWorkspaceChange?.(callbackWorkspaceId);
      }
      navigate('/app/integrations', { replace: true });

      adPulseApi.completeOrganicSocialConnection(token, organicSocialProvider, code, state, ...workspaceOverride)
        .then(async () => {
          let syncErrorMessage: string | null = null;
          let syncResult: Awaited<ReturnType<typeof adPulseApi.syncOrganicSocialConnection>> | null = null;
          try {
            setActivePlatformSync({
              platform: organicSocialProvider,
              message: `Syncing recent ${getPlatformLabel(organicSocialProvider)} audience channel metrics...`,
            });
            syncResult = await adPulseApi.syncOrganicSocialConnection(token, organicSocialProvider, 30, ...workspaceOverride);
          } catch (syncError) {
            syncErrorMessage = syncError instanceof Error ? syncError.message : 'Initial audience channel sync failed';
            captureFrontendException(syncError, { area: 'organic_social_initial_sync', provider: organicSocialProvider });
          }

          await (callbackWorkspaceId ? loadIntegrations({ workspaceId: callbackWorkspaceId }) : loadIntegrations());
          return { syncErrorMessage, syncResult };
        })
        .then(({ syncErrorMessage, syncResult }) => {
          const providerLabel = getPlatformLabel(organicSocialProvider);
          setConnectionSummary({
            platform: organicSocialProvider,
            message: syncErrorMessage
              ? `${providerLabel} audience channel is connected, but recent metrics could not sync yet: ${syncErrorMessage}.`
              : `${providerLabel} audience channel is connected and recent audience metrics were synced.`,
          });
          trackEvent('organic_social_connected', {
            provider: organicSocialProvider,
            initialSyncFailedAccountCount: syncResult?.failedAccountCount || 0,
            initialSyncSyncedAccountCount: syncResult?.syncedAccountCount || 0,
            initialSyncSyncedDays: syncResult?.syncedDays || 0,
            initialSyncStatus: syncErrorMessage ? 'failed' : 'completed',
          });
        })
        .catch((completeError) => {
          captureFrontendException(completeError, { area: 'organic_social_callback', provider: organicSocialProvider });
          setError(completeError instanceof Error ? completeError.message : 'Audience channel connection failed');
        })
        .finally(() => {
          clearIntegrationOAuthWorkspace(storageKey, state);
          setActivePlatformSync((current) => (current?.platform === organicSocialProvider ? null : current));
        });
      return;
    }

    if (!code || !platform) {
      return;
    }

    if (!state) {
      clearIntegrationOAuthWorkspace(platform);
      setError('Connection failed: missing provider state');
      navigate('/app/integrations', { replace: true });
      return;
    }

    if (!isSupportedIntegrationPlatform(platform) && !audienceAndPaymentCallbackPlatforms.has(platform)) {
      clearIntegrationOAuthWorkspace(platform, state);
      setError('Connection failed: unsupported integration platform');
      navigate('/app/integrations', { replace: true });
      return;
    }

    const callbackKey = `${platform}:${state}:${code}`;
    if (processedCallbackRef.current === callbackKey) {
      return;
    }

    processedCallbackRef.current = callbackKey;
    const callbackWorkspaceId = readIntegrationOAuthWorkspace(platform, state);
    const workspaceOverride = callbackWorkspaceId ? [callbackWorkspaceId] as const : [] as const;
    const shouldSwitchWorkspace = Boolean(
      callbackWorkspaceId
      && callbackWorkspaceId !== activeWorkspaceId,
    );
    setError(null);
    setConnectionSummary(null);
    setActivePlatformSync({
      platform,
      message: getOAuthProgressMessage(platform),
    });
    if (callbackWorkspaceId && shouldSwitchWorkspace) {
      onWorkspaceChange?.(callbackWorkspaceId);
    }
    navigate('/app/integrations', { replace: true });

    if (platform === 'shopify' && (!shop || !hmac)) {
      clearIntegrationOAuthWorkspace(platform, state);
      setError('Shopify connection failed: missing signed store callback parameters');
      setActivePlatformSync((current) => (current?.platform === platform ? null : current));
      return;
    }

    if (platform === 'meta-messaging' && !metaMessagingProvider) {
      clearIntegrationOAuthWorkspace(platform, state);
      setError('Meta messaging connection failed: missing messaging provider');
      setActivePlatformSync((current) => (current?.platform === platform ? null : current));
      return;
    }

    const redirectUri = `${window.location.origin}/app/integrations?platform=${encodeURIComponent(platform)}`;
    let completeRequest: Promise<unknown>;
    if (platform === 'instagram') {
      completeRequest = adPulseApi.completeInstagramConnection(token, code, state, ...workspaceOverride);
    } else if (platform === 'facebook-pages') {
      completeRequest = adPulseApi.completeFacebookPagesConnection(token, code, state, ...workspaceOverride);
    } else if (platform === 'slack') {
      completeRequest = adPulseApi.completeSlackConnection(token, code, state, ...workspaceOverride);
    } else if (platform === 'discord') {
      completeRequest = adPulseApi.completeDiscordConnection(token, code, state, ...workspaceOverride);
    } else if (platform === 'youtube') {
      completeRequest = adPulseApi.completeYouTubeConnection(token, code, state, ...workspaceOverride);
    } else if (platform === 'shopify') {
      completeRequest = adPulseApi.completeShopifyPayments(token, {
        code,
        state,
        shop: shop!,
        hmac: hmac!,
        platform: 'shopify',
        host: searchParams.get('host'),
        timestamp: searchParams.get('timestamp'),
      }, ...workspaceOverride);
    } else if (platform === 'meta-messaging') {
      completeRequest = adPulseApi.completeMetaMessagingConnection(token, metaMessagingProvider!, code, state, ...workspaceOverride);
    } else if (platform === 'whatsapp-messaging') {
      completeRequest = adPulseApi.completeWhatsAppMessagingConnection(token, code, state, ...workspaceOverride);
    } else {
      completeRequest = adPulseApi.completeIntegration(token, platform, code, state, redirectUri, ...workspaceOverride);
    }

    Promise.resolve(completeRequest)
      .then(() => (callbackWorkspaceId ? loadIntegrations({ workspaceId: callbackWorkspaceId }) : loadIntegrations()))
      .then((nextIntegrations) => {
        if (platform === 'instagram') {
          setConnectionSummary({
            platform,
            message: 'Instagram accounts are connected and recent audience metrics were synced.',
          });
          trackEvent('integration_connected', { platform });
          return;
        }

        if (platform === 'facebook-pages') {
          setConnectionSummary({
            platform,
            message: 'Facebook Pages are connected and recent audience metrics were synced.',
          });
          trackEvent('integration_connected', { platform });
          return;
        }

        if (platform === 'slack') {
          setConnectionSummary({
            platform,
            message: 'Slack channels are connected and current channel sizes were synced. Events will flow into Audience CRM once Slack Events are enabled.',
          });
          trackEvent('integration_connected', { platform });
          return;
        }

        if (platform === 'discord') {
          setConnectionSummary({
            platform,
            message: 'Discord servers are connected and current server sizes were synced. Forward bot or gateway events to AdPulse for joins, verification, roles, and source-token attribution.',
          });
          trackEvent('integration_connected', { platform });
          return;
        }

        if (platform === 'youtube') {
          setConnectionSummary({
            platform,
            message: 'YouTube channels are connected and recent subscriber metrics were synced. AdPulse stores subscriber gains/losses as aggregate audience signals.',
          });
          trackEvent('integration_connected', { platform });
          return;
        }

        if (platform === 'shopify') {
          setConnectionSummary({
            platform,
            message: 'Shopify is connected. Recent paid orders and refunds are syncing into payment reports.',
          });
          trackEvent('payment_integration_connected', { provider: 'shopify' });
          return;
        }

        if (platform === 'meta-messaging') {
          setConnectionSummary({
            platform,
            message: 'Meta Messaging accounts are ready to select for conversation tracking.',
          });
          trackEvent('meta_messaging_connected', { provider: metaMessagingProvider });
          return;
        }

        if (platform === 'whatsapp-messaging') {
          setConnectionSummary({
            platform,
            message: 'WhatsApp phone numbers are ready to select for conversation tracking.',
          });
          trackEvent('whatsapp_messaging_connected');
          return;
        }

        const connectedIntegration = nextIntegrations.find((item) => item.platform === platform);
        const accountCount = connectedIntegration?.accountCount || 0;

        setConnectionSummary({ platform, message: describeConnectedAccounts(accountCount) });
        trackEvent('integration_connected', { platform, accountCount });
      })
      .catch((completeError) => {
        captureFrontendException(completeError, { area: 'integration_callback', platform });
        setError(completeError instanceof Error ? completeError.message : 'Connection failed');
      })
      .finally(() => {
        clearIntegrationOAuthWorkspace(platform, state);
        setActivePlatformSync((current) => (current?.platform === platform ? null : current));
      });
  }, [activeWorkspaceId, loadIntegrations, navigate, onWorkspaceChange, searchParams, setActivePlatformSync, setConnectionSummary, setError, token]);
}
