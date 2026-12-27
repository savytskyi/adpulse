import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { adPulseApi } from '../lib/api';
import { audienceConnections, isAudiencePlatform } from '../lib/audienceConnections';
import { storeIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import { isSupportedIntegrationPlatform } from '../lib/platformCatalog';
import { getPlatformLabel } from '../lib/reportTable';
import { trackEvent } from '../lib/telemetry';
import type { PaymentProvider } from '../lib/types';
import { useAppsFlyerActions } from './useAppsFlyerActions';
import { useAudienceIntegrationActions } from './useAudienceIntegrationActions';
import {
  clearIfCurrent,
  useIntegrationActionRunner,
  workspaceArgs,
  type ActivePlatformSync,
  type IntegrationActionRunnerOptions,
} from './useIntegrationActionRunner';
import { usePaymentIntegrationActions } from './usePaymentIntegrationActions';
import type { SelectionSaveResult } from './useSelectionDrafts';

type UseIntegrationActionsOptions = IntegrationActionRunnerOptions & {
  setActiveAttributionProvider: Dispatch<SetStateAction<string | null>>;
  setActivePaymentProvider: Dispatch<SetStateAction<PaymentProvider | null>>;
  setActivePlatformSync: Dispatch<SetStateAction<ActivePlatformSync>>;
};

/** The ad platform actions, together with those of the payment, attribution and audience sections. */
export function useIntegrationActions({
  setActiveAttributionProvider,
  setActivePaymentProvider,
  setActivePlatformSync,
  ...runnerOptions
}: UseIntegrationActionsOptions) {
  const { setAccessPromptPlatform, setConnectionSummary, setError } = runnerOptions;
  const currentWorkspaceId = runnerOptions.workspaceId ?? null;
  const runner = useIntegrationActionRunner(runnerOptions);
  const { reload, reportFailure, run } = runner;

  useEffect(() => {
    setActiveAttributionProvider(null);
    setActivePaymentProvider(null);
    setActivePlatformSync(null);
    setConnectionSummary(null);
    setError(null);
    setAccessPromptPlatform(null);
  }, [
    currentWorkspaceId,
    setActiveAttributionProvider,
    setActivePaymentProvider,
    setActivePlatformSync,
    setConnectionSummary,
    setError,
    setAccessPromptPlatform,
  ]);

  async function handleConnect(platform: string) {
    await run({
      area: 'integration_connect_start',
      context: { platform },
      accessPlatform: platform,
      fallbackMessage: 'Connection failed',
      request: async (token, workspaceId): Promise<{ mode: string; authUrl?: string; state?: string }> => {
        if (isAudiencePlatform(platform)) return audienceConnections[platform].start(token, ...workspaceArgs(workspaceId));
        if (!isSupportedIntegrationPlatform(platform)) throw new Error('Unsupported integration platform');
        return adPulseApi.startIntegration(token, platform, `${window.location.origin}/app/integrations?platform=${encodeURIComponent(platform)}`);
      },
      onSuccess: async (result, workspaceId) => {
        trackEvent('integration_connect_started', { platform, mode: result.mode });
        if (result.mode === 'oauth' && result.authUrl) {
          storeIntegrationOAuthWorkspace(platform, workspaceId, result.state);
          window.location.href = result.authUrl;
          return;
        }

        await reload(workspaceId);
      },
    });
  }

  async function handleDisconnect(platform: string) {
    await run<unknown>({
      area: 'integration_disconnect',
      context: { platform },
      fallbackMessage: 'Unable to disconnect integration',
      request: (token, workspaceId) => (isAudiencePlatform(platform)
        ? audienceConnections[platform].disconnect(token, ...workspaceArgs(workspaceId))
        : adPulseApi.disconnectIntegration(token, platform)),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('integration_disconnected', { platform });
        await reload(workspaceId);
      },
    });
  }

  async function handleSync(platform: string) {
    await run({
      area: 'integration_sync_accounts',
      context: { platform },
      fallbackMessage: 'Unable to refresh accounts',
      progress: {
        start: () => setActivePlatformSync({ platform, message: `Refreshing ${getPlatformLabel(platform)} accounts...` }),
        stop: () => setActivePlatformSync(clearIfCurrent((current) => current.platform === platform)),
      },
      request: (token) => adPulseApi.syncIntegrationAccounts(token, platform),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('integration_accounts_synced', { platform });
        await reload(workspaceId);
      },
    });
  }

  async function handleSelect(platform: string, accountIds: string[]): Promise<SelectionSaveResult> {
    const context = { platform, selectedCount: accountIds.length };
    let refreshed = false;

    const saved = await run({
      area: 'integration_select_accounts',
      context,
      fallbackMessage: 'Unable to update selected ad accounts',
      request: (token) => adPulseApi.selectIntegrationAccounts(token, platform, accountIds),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('integration_accounts_selected', context);
        try {
          await reload(workspaceId, { showLoading: false });
          refreshed = true;
        } catch (error) {
          reportFailure(error, workspaceId, {
            area: 'integration_select_accounts_refresh',
            context,
            fallbackMessage: 'Unable to refresh selected ad accounts',
          });
        }
      },
    });

    return { saved, refreshed };
  }

  return {
    handleConnect,
    handleDisconnect,
    handleSelect,
    handleSync,
    ...useAudienceIntegrationActions({
      runner,
      connectPlatform: handleConnect,
      disconnectPlatform: handleDisconnect,
      setActivePlatformSync,
      setConnectionSummary,
    }),
    ...useAppsFlyerActions({ runner, setActiveAttributionProvider, setConnectionSummary }),
    ...usePaymentIntegrationActions({ runner, setActivePaymentProvider, setConnectionSummary }),
  };
}
