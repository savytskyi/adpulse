import type { Dispatch, SetStateAction } from 'react';
import { adPulseApi } from '../lib/api';
import { trackEvent } from '../lib/telemetry';
import type { AttributionConnectionInput } from '../lib/types';
import { clearIfCurrent, type IntegrationActionRunner } from './useIntegrationActionRunner';

export function useAppsFlyerActions({ runner: { reload, run }, setActiveAttributionProvider, setConnectionSummary }: {
  runner: IntegrationActionRunner;
  setActiveAttributionProvider: Dispatch<SetStateAction<string | null>>;
  setConnectionSummary: (summary: { platform: string; message: string }) => void;
}) {
  const progress = {
    start: () => setActiveAttributionProvider('appsflyer'),
    stop: () => setActiveAttributionProvider(clearIfCurrent((current) => current === 'appsflyer')),
  };

  async function handleAppsFlyerConnect(input: AttributionConnectionInput) {
    await run({
      area: 'appsflyer_connect',
      accessPlatform: 'appsflyer',
      fallbackMessage: 'Unable to connect AppsFlyer',
      progress,
      request: (token) => adPulseApi.connectAttributionProvider(token, 'appsflyer', input),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('attribution_provider_connected', { provider: 'appsflyer', appCount: input.apps.length });
        setConnectionSummary({
          platform: 'appsflyer',
          message: 'AppsFlyer is connected. Run a sync to backfill recent installs, purchases, and cohort data.',
        });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function handleAppsFlyerSync() {
    await run({
      area: 'appsflyer_sync',
      fallbackMessage: 'Unable to sync AppsFlyer attribution',
      progress,
      request: (token) => adPulseApi.syncAttributionProvider(token, 'appsflyer'),
      onSuccess: async (result, workspaceId) => {
        trackEvent('attribution_provider_synced', {
          provider: 'appsflyer',
          importedEvents: result.importedEvents,
          importedCohorts: result.importedCohorts,
        });
        setConnectionSummary({
          platform: 'appsflyer',
          message: `AppsFlyer synced for ${result.startDate} to ${result.endDate}. Imported ${result.importedEvents} events and ${result.importedCohorts} cohort rows.`,
        });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function handleAppsFlyerDisconnect() {
    await run({
      area: 'appsflyer_disconnect',
      fallbackMessage: 'Unable to disconnect AppsFlyer',
      progress,
      request: (token) => adPulseApi.disconnectAttributionProvider(token, 'appsflyer'),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('attribution_provider_disconnected', { provider: 'appsflyer' });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  return { handleAppsFlyerConnect, handleAppsFlyerDisconnect, handleAppsFlyerSync };
}
