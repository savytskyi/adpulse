import type { PlatformConnectionStatus } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { buildProviderStatusResponse, buildSourceItemResponse } from './presenters';
import { isMetaAudienceConfigured, META_AUTH_PROVIDER } from './metaAudienceConfig';
import {
  socialAudienceProviderDbToSlug,
  socialAudienceProviderSlugToDb,
  type AudienceConnectionsOverviewResponse,
  type AudienceProviderSlug,
} from '../socialAudienceTypes';
import { DISCORD_AUTH_PROVIDER, isDiscordConfigured } from './discordUtils';
import { isSlackConfigured, SLACK_AUTH_PROVIDER } from './slackUtils';
import { isYouTubeConfigured, YOUTUBE_AUTH_PROVIDER } from '../providers/youtubeApp';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type ManagedAudienceProvider = Extract<AudienceProviderSlug, 'instagram' | 'facebook_page' | 'discord' | 'slack' | 'youtube'>;

const isProviderConfigured: Record<ManagedAudienceProvider, () => boolean> = {
  facebook_page: isMetaAudienceConfigured,
  instagram: isMetaAudienceConfigured,
  discord: isDiscordConfigured,
  slack: isSlackConfigured,
  youtube: isYouTubeConfigured,
};

const authProviders: Record<ManagedAudienceProvider, string> = {
  facebook_page: META_AUTH_PROVIDER,
  instagram: META_AUTH_PROVIDER,
  discord: DISCORD_AUTH_PROVIDER,
  slack: SLACK_AUTH_PROVIDER,
  youtube: YOUTUBE_AUTH_PROVIDER,
};

export async function getAudienceOverview(scope: AdPulseTenantScope): Promise<AudienceConnectionsOverviewResponse> {
  const { userId, workspaceId } = scope;
  const [authConnections, sources] = await Promise.all([
    prisma.socialAudienceAuthConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: {
          in: [META_AUTH_PROVIDER, SLACK_AUTH_PROVIDER, DISCORD_AUTH_PROVIDER, YOUTUBE_AUTH_PROVIDER],
        },
      },
    }),
    prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: {
          in: [
            socialAudienceProviderSlugToDb.facebook_page,
            socialAudienceProviderSlugToDb.instagram,
            socialAudienceProviderSlugToDb.discord,
            socialAudienceProviderSlugToDb.slack,
            socialAudienceProviderSlugToDb.youtube,
          ],
        },
        status: {
          not: 'DISCONNECTED',
        },
        authConnection: {
          status: {
            not: 'DISCONNECTED',
          },
        },
      },
      include: {
        authConnection: {
          select: { status: true },
        },
      },
      orderBy: [
        { provider: 'asc' },
        { isSelected: 'desc' },
        { externalAccountName: 'asc' },
      ],
    }),
  ]);
  const providerStatuses = (['facebook_page', 'instagram', 'discord', 'slack', 'youtube'] as const).map((provider) => {
    const providerRows = sources.filter((source) => socialAudienceProviderDbToSlug[source.provider] === provider);
    const authConnection = authConnections.find((connection) => connection.provider === authProviders[provider]);
    const lastSyncedAt = providerRows.reduce<Date | null>((latest, source) => {
      if (!source.lastSyncedAt) {
        return latest;
      }

      if (!latest || source.lastSyncedAt.getTime() > latest.getTime()) {
        return source.lastSyncedAt;
      }

      return latest;
    }, null);
    const hasReconnectRow = providerRows.some((source) => source.status === 'RECONNECT_REQUIRED');
    const hasConnectedRow = providerRows.some((source) => source.status === 'CONNECTED');
    const isMetaProvider = provider === 'facebook_page' || provider === 'instagram';
    const hasReconnectStatus = (authConnection?.status === 'RECONNECT_REQUIRED' && (!isMetaProvider || providerRows.length > 0)) || hasReconnectRow;
    const hasConnectedStatus = isMetaProvider
      ? hasConnectedRow
      : authConnection?.status === 'CONNECTED' || (!authConnection && hasConnectedRow);
    const status: PlatformConnectionStatus = hasReconnectStatus
      ? 'RECONNECT_REQUIRED'
      : hasConnectedStatus
        ? 'CONNECTED'
        : 'DISCONNECTED';

    return buildProviderStatusResponse({
      provider,
      status,
      isConfigured: isProviderConfigured[provider](),
      availableCount: providerRows.filter((source) => source.status !== 'DISCONNECTED').length,
      selectedCount: providerRows.filter((source) => source.isSelected && source.status !== 'DISCONNECTED').length,
      lastSyncedAt,
    });
  });

  return {
    statuses: providerStatuses,
    sources: sources.map((source) => buildSourceItemResponse({
      ...source,
      status: source.authConnection?.status === 'RECONNECT_REQUIRED' ? 'RECONNECT_REQUIRED' : source.status,
    })),
  };
}

export async function getAudienceProviderStatus(scope: AdPulseTenantScope, provider: ManagedAudienceProvider) {
  const overview = await getAudienceOverview(scope);
  return overview.statuses.find((status) => status.provider === provider)
    || buildProviderStatusResponse({
      provider,
      status: 'DISCONNECTED',
      isConfigured: isProviderConfigured[provider](),
      availableCount: 0,
      selectedCount: 0,
      lastSyncedAt: null,
    });
}

export async function listAudienceProviderSources(scope: AdPulseTenantScope, provider: ManagedAudienceProvider) {
  const overview = await getAudienceOverview(scope);
  return overview.sources.filter((source) => source.provider === provider);
}
