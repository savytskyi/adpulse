import type { Dispatch, SetStateAction } from 'react';
import { adPulseApi } from '../lib/api';
import { trackEvent } from '../lib/telemetry';
import type {
  DiscordTrackedLinkInput,
  SlackTrackedLinkInput,
  TelegramTrackedLinkInput,
  TelegramTrackedLinkUpdate,
  TelegramTrackingSettings,
  TelegramTrackingSettingsUpdate,
} from '../lib/types';
import { clearIfCurrent, type ActivePlatformSync, type IntegrationActionRunner } from './useIntegrationActionRunner';

/** Telegram tracking and the signed Slack and Discord links. The forms show their own failures, so these actions throw them. */
export function useTrackedLinkActions({ runner: { reload, run }, applyTelegramTrackingSettings, setActivePlatformSync }: {
  runner: IntegrationActionRunner;
  applyTelegramTrackingSettings: (settings: TelegramTrackingSettings) => void;
  setActivePlatformSync: Dispatch<SetStateAction<ActivePlatformSync>>;
}) {
  async function handleTelegramChannelConnect(channelUsername: string) {
    await run({
      area: 'telegram_channel_connect',
      accessPlatform: 'telegram',
      fallbackMessage: 'Unable to connect Telegram channel',
      throwToForm: true,
      request: (token, workspaceId) => adPulseApi.connectTelegramChannel(token, channelUsername, workspaceId),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('telegram_channel_connected');
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function handleTelegramTrackedLinkCreate(input: TelegramTrackedLinkInput) {
    await run({
      area: 'telegram_tracked_link_create',
      accessPlatform: 'telegram',
      fallbackMessage: 'Unable to create tracked Telegram link',
      throwToForm: true,
      request: (token, workspaceId) => adPulseApi.createTelegramTrackedLink(token, input, workspaceId),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('telegram_tracked_link_created', { destinationType: input.destinationType });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function handleTelegramTrackedLinkUpdate(linkId: string, input: TelegramTrackedLinkUpdate) {
    await run({
      area: 'telegram_tracked_link_update',
      context: { linkId },
      accessPlatform: 'telegram',
      fallbackMessage: 'Unable to update tracked Telegram link',
      throwToForm: true,
      request: (token, workspaceId) => adPulseApi.updateTelegramTrackedLink(token, linkId, input, workspaceId),
      onSuccess: async (_result, workspaceId) => {
        trackEvent('telegram_tracked_link_updated', { linkId });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function handleTelegramTrackingSettingsUpdate(input: TelegramTrackingSettingsUpdate) {
    await run({
      area: 'telegram_tracking_settings_update',
      accessPlatform: 'telegram',
      fallbackMessage: 'Unable to update Telegram customer bot tracking settings',
      throwToForm: true,
      request: (token, workspaceId) => adPulseApi.updateTelegramTrackingSettings(token, input, workspaceId),
      onSuccess: async (settings, workspaceId) => {
        applyTelegramTrackingSettings(settings);
        trackEvent('telegram_tracking_settings_updated', { hasBotUsername: Boolean(input.botUsername.trim()) });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  /** The address is empty when no link was created and the page already says why. */
  async function createCommunityLink(platform: 'discord' | 'slack', name: string, connectionId: string, request: (token: string) => Promise<{ redirectUrl: string }>) {
    let link = { redirectUrl: '' };
    await run({
      area: `${platform}_tracked_link_create`,
      accessPlatform: platform,
      fallbackMessage: `Unable to create ${name} tracked link`,
      throwToForm: true,
      progress: {
        start: () => setActivePlatformSync({ platform, message: `Creating signed ${name} tracking link...` }),
        stop: () => setActivePlatformSync(clearIfCurrent((current) => current.platform === platform)),
      },
      request,
      onSuccess: (result) => {
        trackEvent(`${platform}_tracked_link_created`, { connectionId });
        link = result;
      },
    });
    return link;
  }

  return {
    handleDiscordTrackedLinkCreate: (input: DiscordTrackedLinkInput) => createCommunityLink('discord', 'Discord', input.connectionId,
      (token) => adPulseApi.createDiscordTrackedLink(token, input)),
    handleSlackTrackedLinkCreate: (input: SlackTrackedLinkInput) => createCommunityLink('slack', 'Slack', input.connectionId,
      (token) => adPulseApi.createSlackTrackedLink(token, input)),
    handleTelegramChannelConnect,
    handleTelegramTrackedLinkCreate,
    handleTelegramTrackedLinkUpdate,
    handleTelegramTrackingSettingsUpdate,
  };
}
