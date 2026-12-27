import { adPulseApi } from './api';
import type { AudienceSourceItem, OrganicSocialProvider } from './types';

export type AudiencePlatform = 'facebook-pages' | 'instagram' | 'discord' | 'slack' | 'youtube';
type ConnectionStart = { mode: string; authUrl?: string; state?: string };
/** Empty when no workspace is known. */
type WorkspaceArgs = [workspaceId?: string];

/** The requests of each audience platform. Only the Meta ones take a workspace; the others use the selected one. */
export const audienceConnections: Record<AudiencePlatform, {
  sourceProvider: AudienceSourceItem['provider'];
  /** Meta sources also feed the organic channel metrics, which are synced after the sources change. */
  organicProvider: Extract<OrganicSocialProvider, 'facebook_page' | 'instagram'> | null;
  start: (token: string, ...workspace: WorkspaceArgs) => Promise<ConnectionStart>;
  disconnect: (token: string, ...workspace: WorkspaceArgs) => Promise<unknown>;
  sync: (token: string, days: 30 | 90, ...workspace: WorkspaceArgs) => Promise<unknown>;
  select: (token: string, sourceIds: string[], ...workspace: WorkspaceArgs) => Promise<unknown>;
}> = {
  'facebook-pages': {
    sourceProvider: 'facebook_page',
    organicProvider: 'facebook_page',
    start: (token, ...workspace) => adPulseApi.startFacebookPagesConnection(token, ...workspace),
    disconnect: (token, ...workspace) => adPulseApi.disconnectFacebookPages(token, ...workspace),
    sync: (token, days, ...workspace) => adPulseApi.syncFacebookPages(token, days, ...workspace),
    select: (token, sourceIds, ...workspace) => adPulseApi.selectFacebookPages(token, sourceIds, ...workspace),
  },
  instagram: {
    sourceProvider: 'instagram',
    organicProvider: 'instagram',
    start: (token, ...workspace) => adPulseApi.startInstagramConnection(token, ...workspace),
    disconnect: (token, ...workspace) => adPulseApi.disconnectInstagram(token, ...workspace),
    sync: (token, days, ...workspace) => adPulseApi.syncInstagram(token, days, ...workspace),
    select: (token, sourceIds, ...workspace) => adPulseApi.selectInstagramSources(token, sourceIds, ...workspace),
  },
  discord: {
    sourceProvider: 'discord',
    organicProvider: null,
    start: (token) => adPulseApi.startDiscordConnection(token),
    disconnect: (token) => adPulseApi.disconnectDiscord(token),
    sync: (token) => adPulseApi.syncDiscord(token),
    select: (token, sourceIds) => adPulseApi.selectDiscordServers(token, sourceIds),
  },
  slack: {
    sourceProvider: 'slack',
    organicProvider: null,
    start: (token) => adPulseApi.startSlackConnection(token),
    disconnect: (token) => adPulseApi.disconnectSlack(token),
    sync: (token) => adPulseApi.syncSlack(token),
    select: (token, sourceIds) => adPulseApi.selectSlackChannels(token, sourceIds),
  },
  youtube: {
    sourceProvider: 'youtube',
    organicProvider: null,
    start: (token) => adPulseApi.startYouTubeConnection(token),
    disconnect: (token) => adPulseApi.disconnectYouTube(token),
    sync: (token, days) => adPulseApi.syncYouTube(token, days),
    select: (token, sourceIds) => adPulseApi.selectYouTubeChannels(token, sourceIds),
  },
};

export const audiencePlatforms = Object.keys(audienceConnections) as AudiencePlatform[];

export function isAudiencePlatform(platform: string): platform is AudiencePlatform {
  return audiencePlatforms.some((item) => item === platform);
}
