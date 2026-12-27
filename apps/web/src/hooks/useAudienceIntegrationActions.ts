import { endSentence } from '../lib/formatters';
import type { Dispatch, SetStateAction } from 'react';
import { adPulseApi } from '../lib/api';
import { audienceConnections, type AudiencePlatform } from '../lib/audienceConnections';
import { storeIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import { getPlatformLabel } from '../lib/reportTable';
import { captureFrontendException, trackEvent } from '../lib/telemetry';
import type { OrganicSocialProvider } from '../lib/types';
import { clearIfCurrent, workspaceArgs, type ActivePlatformSync, type IntegrationActionRunner } from './useIntegrationActionRunner';
import type { SelectionSaveResult } from './useSelectionDrafts';

function organicPlatform(provider: OrganicSocialProvider) {
  return provider === 'facebook_page' ? 'facebook-pages' : provider;
}

function describeUnavailableAccounts(count: number) {
  return `${count} account${count === 1 ? '' : 's'} could not be refreshed.`;
}

function describeAudienceSync(platform: AudiencePlatform, days: number, organicError: string | null) {
  if (platform === 'slack') return 'Slack channels refreshed. Selected channel sizes were updated.';
  if (platform === 'discord') return 'Discord server size refreshed for selected servers.';
  if (platform === 'youtube') return `YouTube channel metrics synced for the last ${days} days.`;

  const label = getPlatformLabel(platform);
  return organicError
    ? `${label} audience history synced for the last ${days} days, but channel metrics could not sync yet: ${endSentence(organicError)}`
    : `${label} audience history and channel metrics synced for the last ${days} days.`;
}

/** Audience sources (Meta, Discord, Slack, YouTube) and the organic channels that AdPulse connects directly. */
export function useAudienceIntegrationActions({ runner, connectPlatform, disconnectPlatform, setActivePlatformSync, setConnectionSummary }: {
  runner: IntegrationActionRunner;
  connectPlatform: (platform: string) => Promise<void>;
  disconnectPlatform: (platform: string) => Promise<void>;
  setActivePlatformSync: Dispatch<SetStateAction<ActivePlatformSync>>;
  setConnectionSummary: (summary: { platform: string; message: string }) => void;
}) {
  const { isCurrentWorkspace, reload, reportFailure, run } = runner;

  function progress(platform: string, message: string) {
    return {
      start: () => setActivePlatformSync({ platform, message }),
      stop: () => setActivePlatformSync(clearIfCurrent((current) => current.platform === platform)),
    };
  }

  /** The sources stay saved when this fails, so the failure becomes part of the message instead of an error. */
  async function syncOrganicMetrics(token: string, provider: OrganicSocialProvider, days: 30 | 90, workspaceId: string | null, options: {
    event: string;
    eventProperties: Record<string, unknown>;
    fallbackMessage: string;
    failureContext: Record<string, unknown>;
  }) {
    try {
      const result = await adPulseApi.syncOrganicSocialConnection(token, provider, days, ...workspaceArgs(workspaceId));
      const failedAccountCount = result?.failedAccountCount || 0;
      trackEvent(options.event, {
        provider,
        ...options.eventProperties,
        syncedAccountCount: result?.syncedAccountCount || 0,
        syncedDays: result?.syncedDays || 0,
        failedAccountCount,
      });
      return { error: null, failedAccountCount };
    } catch (error) {
      captureFrontendException(error, { ...options.failureContext, provider });
      return { error: error instanceof Error ? error.message : options.fallbackMessage, failedAccountCount: 0 };
    }
  }

  async function handleAudienceSync(platform: AudiencePlatform, days: 30 | 90) {
    const { organicProvider, sync } = audienceConnections[platform];
    const label = getPlatformLabel(platform);

    await run({
      area: 'audience_sync',
      context: { platform, days },
      fallbackMessage: `Unable to sync ${label} audience data`,
      progress: progress(platform, platform === 'slack'
        ? 'Refreshing Slack channels and selected channel sizes...'
        : `Syncing the last ${days} days of ${label} audience history...`),
      request: async (token, workspaceId) => {
        await sync(token, days, ...workspaceArgs(workspaceId));
        return organicProvider ? syncOrganicMetrics(token, organicProvider, days, workspaceId, {
          event: 'organic_social_synced_after_audience_sync',
          eventProperties: { days },
          fallbackMessage: 'Organic channel metrics could not sync yet',
          failureContext: { area: 'meta_organic_social_sync_after_audience_sync', platform, days },
        }) : null;
      },
      onSuccess: async (organic, workspaceId) => {
        trackEvent('audience_sources_synced', { platform, days });
        setConnectionSummary({ platform, message: describeAudienceSync(platform, days, organic?.error || null) });
        await reload(workspaceId);
      },
    });
  }

  async function handleAudienceSelect(platform: AudiencePlatform, sourceIds: string[]): Promise<SelectionSaveResult> {
    const { select } = audienceConnections[platform];
    const organicProvider = sourceIds.length > 0 ? audienceConnections[platform].organicProvider : null;
    const label = getPlatformLabel(platform);
    const context = { platform, selectedCount: sourceIds.length };
    let refreshed = false;

    const saved = await run({
      area: 'audience_select_sources',
      context,
      fallbackMessage: `Unable to update selected ${label} sources`,
      request: async (token, workspaceId) => {
        await select(token, sourceIds, ...workspaceArgs(workspaceId));
        return token;
      },
      onSuccess: async (token, workspaceId) => {
        trackEvent('audience_sources_selected', context);

        let summary: string | null = null;
        if (organicProvider) {
          const organicLabel = getPlatformLabel(organicProvider);
          const organicProgress = progress(platform, `Syncing recent ${organicLabel} audience channel metrics...`);
          organicProgress.start();
          const organic = await syncOrganicMetrics(token, organicProvider, 30, workspaceId, {
            event: 'organic_social_synced_after_audience_selection',
            eventProperties: { selectedCount: sourceIds.length },
            fallbackMessage: 'Initial audience channel sync failed',
            failureContext: { area: 'meta_organic_social_initial_sync_after_audience_selection', ...context },
          });
          if (isCurrentWorkspace(workspaceId)) organicProgress.stop();

          summary = organic.error
            ? `${organicLabel} sources were selected, but recent audience channel metrics could not sync yet: ${endSentence(organic.error)}`
            : organic.failedAccountCount > 0
              ? `${organicLabel} sources were selected and recent audience channel metrics synced, but ${describeUnavailableAccounts(organic.failedAccountCount)}`
              : `${organicLabel} sources were selected and recent audience channel metrics were synced.`;
        }

        try {
          await reload(workspaceId, { showLoading: false });
          refreshed = true;
          if (summary && isCurrentWorkspace(workspaceId)) setConnectionSummary({ platform, message: summary });
        } catch (error) {
          reportFailure(error, workspaceId, {
            area: 'audience_select_sources_refresh',
            context,
            fallbackMessage: `Unable to refresh selected ${label} sources`,
          });
        }
      },
    });

    return { saved, refreshed };
  }

  async function handleOrganicSocialConnect(provider: OrganicSocialProvider) {
    if (provider === 'facebook_page' || provider === 'instagram') {
      await connectPlatform(organicPlatform(provider));
      return;
    }

    await run({
      area: 'organic_social_connect_start',
      context: { provider },
      accessPlatform: provider,
      fallbackMessage: `Unable to connect ${getPlatformLabel(provider)} audience channel`,
      request: (token, workspaceId) => adPulseApi.startOrganicSocialConnection(token, provider, workspaceId),
      onSuccess: (result, workspaceId) => {
        trackEvent('organic_social_connect_started', { provider, mode: result.mode });
        storeIntegrationOAuthWorkspace(`organic-social:${provider}`, workspaceId, result.state);
        window.location.href = result.authUrl;
      },
    });
  }

  async function handleOrganicSocialSync(provider: OrganicSocialProvider, days: 30 | 90) {
    const platform = organicPlatform(provider);
    const label = getPlatformLabel(provider);

    await run({
      area: 'organic_social_sync',
      context: { provider, days },
      fallbackMessage: `Unable to sync ${label} audience channel`,
      progress: provider === 'x' ? undefined : progress(platform, `Syncing the last ${days} days of ${label} audience channel metrics...`),
      // X limits the number of requests, so only the schedule reads it.
      request: async (token, workspaceId) => (provider === 'x' ? null : adPulseApi.syncOrganicSocialConnection(token, provider, days, workspaceId)),
      onSuccess: async (result, workspaceId) => {
        if (!result) {
          trackEvent('organic_social_manual_sync_skipped', { provider, reason: 'scheduled_x_sync_only' });
          setConnectionSummary({
            platform,
            message: 'X audience metrics sync automatically every 6 hours for Pro workspaces. Reports use the latest stored snapshots.',
          });
          return;
        }

        trackEvent('organic_social_synced', { provider, days, syncedAccountCount: result.syncedAccountCount, syncedDays: result.syncedDays });
        const range = `${label} audience channel synced for ${result.dateFrom} to ${result.dateTo}`;
        setConnectionSummary({
          platform,
          message: result.failedAccountCount > 0 ? `${range}; ${describeUnavailableAccounts(result.failedAccountCount)}` : `${range}.`,
        });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function handleOrganicSocialDisconnect(provider: OrganicSocialProvider) {
    if (provider === 'facebook_page' || provider === 'instagram') {
      await disconnectPlatform(organicPlatform(provider));
      return;
    }

    await run({
      area: 'organic_social_disconnect',
      context: { provider },
      fallbackMessage: `Unable to disconnect ${getPlatformLabel(provider)} audience channel`,
      request: (token, workspaceId) => adPulseApi.disconnectOrganicSocialConnection(token, provider, workspaceId),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('organic_social_disconnected', { provider });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  return { handleAudienceSelect, handleAudienceSync, handleOrganicSocialConnect, handleOrganicSocialDisconnect, handleOrganicSocialSync };
}
