import { useEffect, useRef, useState } from 'react';
import { adPulseApi } from '../lib/api';
import { storeIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import { captureFrontendException, trackEvent } from '../lib/telemetry';
import type {
  MetaMessagingAccountsResponse,
  MetaMessagingManualConnectInput,
  MetaMessagingProvider,
  WhatsAppMessagingAccountsResponse,
  WhatsAppMessagingManualConnectInput,
} from '../lib/types';
import type { IntegrationActionRunner } from './useIntegrationActionRunner';

/** The accounts that a messaging provider offers. A failed refresh keeps the list that is shown. */
function useMessagingAccounts<Accounts>({ token, workspaceId, load, area, fallbackMessage }: {
  token: string | null;
  workspaceId: string | null;
  load: (token: string) => Promise<Accounts>;
  area: string;
  fallbackMessage: string;
}) {
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workspaceIdRef = useRef(workspaceId);
  workspaceIdRef.current = workspaceId;

  async function refresh({ showErrors = false } = {}) {
    if (!token || !workspaceId) {
      setAccounts(null);
      setError(null);
      return;
    }

    try {
      const nextAccounts = await load(token);
      if (workspaceIdRef.current !== workspaceId) return;
      setAccounts(nextAccounts);
      setError(null);
    } catch (loadError) {
      if (workspaceIdRef.current !== workspaceId) return;
      captureFrontendException(loadError, { area });
      if (showErrors) setError(loadError instanceof Error ? loadError.message : fallbackMessage);
    }
  }

  return { accounts, error, refresh };
}

async function loadMetaAccounts(token: string): Promise<Record<MetaMessagingProvider, MetaMessagingAccountsResponse>> {
  const [instagram, messenger] = await Promise.all([
    adPulseApi.listMetaMessagingAccounts(token, 'instagram_messaging'),
    adPulseApi.listMetaMessagingAccounts(token, 'facebook_messenger'),
  ]);
  return { instagram_messaging: instagram, facebook_messenger: messenger };
}

const loadWhatsAppAccounts = (token: string): Promise<WhatsAppMessagingAccountsResponse> => adPulseApi.listWhatsAppMessagingAccounts(token);

/** Conversation tracking for Meta and WhatsApp. The forms show their own failures, so these actions throw them. */
export function useMessagingIntegrationActions({ token, workspaceId, canWrite, runner: { reload, run }, setConnectionSummary }: {
  token: string | null;
  workspaceId: string | null;
  canWrite: boolean;
  runner: IntegrationActionRunner;
  setConnectionSummary: (summary: { platform: string; message: string }) => void;
}) {
  const meta = useMessagingAccounts({
    token: canWrite ? token : null, workspaceId, load: loadMetaAccounts, area: 'meta_messaging_accounts_load', fallbackMessage: 'Unable to load Meta messaging accounts',
  });
  const whatsApp = useMessagingAccounts({
    token: canWrite ? token : null, workspaceId, load: loadWhatsAppAccounts, area: 'whatsapp_messaging_accounts_load', fallbackMessage: 'Unable to load WhatsApp phone numbers',
  });

  useEffect(() => {
    void meta.refresh();
    void whatsApp.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load discovery once per writable workspace; both loaders are new functions on each render
  }, [canWrite, token, workspaceId]);

  async function handleMetaManualConnect(input: MetaMessagingManualConnectInput) {
    await run({
      area: 'meta_messaging_manual_connect',
      context: { provider: input.provider },
      accessPlatform: input.provider,
      fallbackMessage: 'Unable to connect Meta messaging',
      throwToForm: true,
      request: (requestToken) => adPulseApi.connectMetaMessaging(requestToken, input),
      onSuccess: async (_result, requestWorkspaceId) => {
        trackEvent('meta_messaging_manual_connected', { provider: input.provider, hasAccessToken: Boolean(input.accessToken) });
        await reload(requestWorkspaceId, { showLoading: false });
      },
    });
  }

  async function handleMetaOAuthConnect(provider: MetaMessagingProvider) {
    await run({
      area: 'meta_messaging_connect_start',
      context: { provider },
      accessPlatform: provider,
      fallbackMessage: 'Unable to start Meta messaging connection',
      throwToForm: true,
      request: (requestToken) => adPulseApi.startMetaMessagingConnection(requestToken, provider),
      onSuccess: async (result, requestWorkspaceId) => {
        trackEvent('meta_messaging_connect_started', { provider, mode: result.mode });
        if (result.mode === 'oauth' && result.authUrl) {
          storeIntegrationOAuthWorkspace('meta-messaging', requestWorkspaceId, result.state);
          window.location.href = result.authUrl;
          return;
        }
        await meta.refresh({ showErrors: true });
      },
    });
  }

  async function handleMetaAccountsSelect(provider: MetaMessagingProvider, accountIds: string[]) {
    await run({
      area: 'meta_messaging_accounts_select',
      context: { provider },
      accessPlatform: provider,
      fallbackMessage: 'Unable to connect selected Meta messaging accounts',
      throwToForm: true,
      request: (requestToken) => adPulseApi.selectMetaMessagingAccounts(requestToken, provider, accountIds),
      onSuccess: async (_result, requestWorkspaceId) => {
        trackEvent('meta_messaging_accounts_selected', { provider, accountCount: accountIds.length });
        setConnectionSummary({
          platform: 'meta-messaging',
          message: 'Selected Meta Messaging accounts are connected for conversation tracking.',
        });
        await meta.refresh({ showErrors: true });
        await reload(requestWorkspaceId, { showLoading: false });
      },
    });
  }

  async function handleWhatsAppManualConnect(input: WhatsAppMessagingManualConnectInput) {
    await run({
      area: 'whatsapp_messaging_manual_connect',
      accessPlatform: 'whatsapp_business_messaging',
      fallbackMessage: 'Unable to connect WhatsApp Business Messaging',
      throwToForm: true,
      request: (requestToken) => adPulseApi.connectWhatsAppMessaging(requestToken, input),
      onSuccess: async (_result, requestWorkspaceId) => {
        trackEvent('whatsapp_messaging_manual_connected', { hasWabaId: Boolean(input.wabaId), hasAccessToken: Boolean(input.accessToken) });
        await reload(requestWorkspaceId, { showLoading: false });
      },
    });
  }

  async function handleWhatsAppOAuthConnect() {
    await run({
      area: 'whatsapp_messaging_connect_start',
      accessPlatform: 'whatsapp_business_messaging',
      fallbackMessage: 'Unable to start WhatsApp messaging connection',
      throwToForm: true,
      request: (requestToken) => adPulseApi.startWhatsAppMessagingConnection(requestToken),
      onSuccess: async (result, requestWorkspaceId) => {
        trackEvent('whatsapp_messaging_connect_started', { mode: result.mode });
        if (result.mode === 'oauth' && result.authUrl) {
          storeIntegrationOAuthWorkspace('whatsapp-messaging', requestWorkspaceId, result.state);
          window.location.href = result.authUrl;
          return;
        }
        await whatsApp.refresh({ showErrors: true });
      },
    });
  }

  async function handleWhatsAppAccountsSelect(accountIds: string[]) {
    await run({
      area: 'whatsapp_messaging_accounts_select',
      accessPlatform: 'whatsapp_business_messaging',
      fallbackMessage: 'Unable to connect selected WhatsApp phone numbers',
      throwToForm: true,
      request: (requestToken) => adPulseApi.selectWhatsAppMessagingAccounts(requestToken, accountIds),
      onSuccess: async (_result, requestWorkspaceId) => {
        trackEvent('whatsapp_messaging_accounts_selected', { accountCount: accountIds.length });
        setConnectionSummary({
          platform: 'whatsapp-messaging',
          message: 'Selected WhatsApp phone numbers are connected for conversation tracking.',
        });
        await whatsApp.refresh({ showErrors: true });
        await reload(requestWorkspaceId, { showLoading: false });
      },
    });
  }

  async function handleMessagingDisconnect(provider: string) {
    await run({
      area: 'messaging_disconnect',
      context: { provider },
      accessPlatform: provider,
      fallbackMessage: 'Unable to disconnect messaging',
      throwToForm: true,
      request: (requestToken) => adPulseApi.disconnectMessagingProvider(requestToken, provider),
      onSuccess: async (_result, requestWorkspaceId) => {
        trackEvent('messaging_integration_disconnected', { provider });
        await Promise.all([
          reload(requestWorkspaceId, { showLoading: false }),
          (provider === 'whatsapp_business_messaging' ? whatsApp : meta).refresh({ showErrors: true }),
        ]);
      },
    });
  }

  return {
    handleMessagingDisconnect,
    handleMetaAccountsSelect,
    handleMetaManualConnect,
    handleMetaOAuthConnect,
    handleWhatsAppAccountsSelect,
    handleWhatsAppManualConnect,
    handleWhatsAppOAuthConnect,
    metaAccounts: meta.accounts || {},
    metaAccountsError: meta.error,
    whatsAppAccounts: whatsApp.accounts,
    whatsAppAccountsError: whatsApp.error,
  };
}
