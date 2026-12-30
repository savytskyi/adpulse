import { readProviderCursor, requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
import { disconnectProviderAccess } from '../lifecycle/providerDisconnect';
import { storeOAuthState, matchesOAuthState, publicOAuthError } from '../../../utils/oauthState';
import { providerAxios as axios } from '../../../lib/providerRequests';
import { Prisma } from '../../../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, ConflictError, NotFoundError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { audienceIngestionService } from '../audience/audienceIngestionService';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import { hasActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { toDateString, toUtcDate } from '../socialAudienceTypes';
import { assertCurrentAuthConnection, markSourceReconnectRequired, notDisconnected } from './connectionGuards';
import { getAudienceOverview, getAudienceProviderStatus } from './connectionsOverview';
import {
  isReconnectRequiredError,
  readMetadata,
  toNullableJson,
  withRetry,
} from './shared';
import {
  buildSlackEventsUrl,
  buildSlackTrackedRedirectUrl,
  getSlackClientId,
  getSlackClientSecret,
  getSlackFrontendIntegrationsUrl,
  getSlackRedirectUri,
  getSlackSigningSecret,
  isSlackConfigured,
  normalizeHttpUrl,
  normalizeOptionalText,
  signSlackTrackedLink,
  SLACK_AUTH_PROVIDER,
  SLACK_PROVIDER,
  type SlackTrackedLinkFields,
  verifySlackRequestSignature,
  verifySlackTrackedLink,
} from './slackUtils';
import { socialAudienceProviderSlugToDb } from '../socialAudienceTypes';

type SlackAuthedRequest = Request & { rawBody?: string };

type SlackOAuthResponse = {
  ok?: boolean;
  access_token?: string;
  bot_user_id?: string;
  authed_user?: {
    id?: string;
  };
  team?: {
    id?: string;
    name?: string;
  };
  error?: string;
};

type SlackChannel = {
  id: string;
  name: string;
  is_private?: boolean;
  is_member?: boolean;
  num_members?: number;
};

type SlackChannelInfo = {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
  memberCount: number | null;
};

type SlackUserInfo = {
  id: string;
  username: string | null;
  displayName: string | null;
  realName: string | null;
  email: string | null;
  avatarUrl: string | null;
};

type SlackEventCallbackPayload = {
  type?: string;
  challenge?: string;
  team_id?: string;
  event_id?: string;
  event_time?: number;
  event?: Record<string, unknown>;
};

type SlackTrackedLinkInput = {
  connectionId: string;
  destinationUrl: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  slackUserId?: string | null;
  email?: string | null;
  anonymousId?: string | null;
  sessionId?: string | null;
};

const slackAudienceProviderDb = socialAudienceProviderSlugToDb.slack;

function requireStoredWorkspaceId(workspaceId: string | null | undefined) {
  if (!workspaceId) {
    throw new Error('Workspace scope is required');
  }

  return workspaceId;
}

const slackOAuthScopes = [
  'channels:read',
  'groups:read',
  'team:read',
  'users:read',
  'users:read.email',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function readString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readNumber(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseSlackEventDate(event: Record<string, unknown>, fallbackTimestamp?: number | null) {
  const timestamp = readNumber(event.event_ts) || readNumber(event.ts) || fallbackTimestamp || null;
  if (!timestamp) {
    return new Date();
  }

  return new Date(timestamp * 1000);
}

function buildSlackDedupeKey(payload: SlackEventCallbackPayload, event: Record<string, unknown>) {
  const eventId = readString(payload.event_id);
  if (eventId) {
    return eventId;
  }

  return [
    readString(payload.team_id) || readString(event.team) || 'unknown-team',
    readString(event.type) || 'unknown-event',
    readString(event.channel) || 'unknown-channel',
    readString(event.user) || 'unknown-user',
    readString(event.event_ts) || String(payload.event_time || Date.now()),
  ].join(':');
}

function normalizeSlackChannel(raw: Record<string, unknown>, fallbackId?: string | null): SlackChannelInfo | null {
  const id = readString(raw.id) || fallbackId;
  if (!id) {
    return null;
  }

  const memberCount = readNumber(raw.num_members);
  return {
    id,
    name: readString(raw.name) || id,
    isPrivate: raw.is_private === true,
    isMember: raw.is_member === true,
    memberCount: memberCount === null ? null : Math.max(0, Math.round(memberCount)),
  };
}

function readQueryText(value: unknown) {
  if (Array.isArray(value)) {
    return readString(value[0]);
  }

  return readString(value);
}

function buildSlackExternalIdentities(teamId: string | null, slackUserId: string | null) {
  if (!slackUserId) {
    return [];
  }

  return [
    { type: 'slack_user_id', value: slackUserId },
    teamId ? { type: 'slack_team_user_id', value: `${teamId}:${slackUserId}` } : null,
  ].filter((identity): identity is { type: string; value: string } => Boolean(identity));
}

export class SlackAudienceService {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  private get clientId() {
    return getSlackClientId();
  }

  private get clientSecret() {
    return getSlackClientSecret();
  }

  private get signingSecret() {
    return getSlackSigningSecret();
  }

  private isConfigured() {
    return isSlackConfigured();
  }

  private buildAuthorizationUrl(state: string) {
    if (!this.isConfigured()) {
      throw new BadRequestError('Slack audience connections are not configured');
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: getSlackRedirectUri(),
      scope: slackOAuthScopes.join(','),
      state,
    });

    return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
  }

  buildCallbackRedirectUrl(query: {
    code?: string | null;
    state?: string | null;
    error?: string | null;
  }) {
    const params = new URLSearchParams({ platform: 'slack' });
    if (query.code) {
      params.set('code', query.code);
    }
    if (query.state) {
      params.set('state', query.state);
    }
    if (query.error) {
      params.set('audienceAuthError', publicOAuthError(query.error));
    }

    return `${getSlackFrontendIntegrationsUrl()}?${params.toString()}`;
  }

  async startConnection(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    const pendingState = randomUUID();
    const existing = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: SLACK_AUTH_PROVIDER,
        },
      },
    });

    await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: SLACK_AUTH_PROVIDER,
        },
      },
      update: {
        metadata: {
          ...readMetadata(existing?.metadata),
          pendingState: storeOAuthState(pendingState),
          eventsUrl: buildSlackEventsUrl(),
        } as Prisma.InputJsonValue,
      },
      create: {
        userId,
        workspaceId,
        provider: SLACK_AUTH_PROVIDER,
        metadata: {
          pendingState: storeOAuthState(pendingState),
          eventsUrl: buildSlackEventsUrl(),
        },
      },
    });

    return {
      mode: 'oauth' as const,
      authUrl: this.buildAuthorizationUrl(pendingState),
      state: pendingState,
    };
  }

  private async exchangeCodeForAccessToken(code: string) {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code,
      redirect_uri: getSlackRedirectUri(),
    });

    const response = await withRetry(() => axios.post<SlackOAuthResponse>('https://slack.com/api/oauth.v2.access', body.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    const data = response.data;

    if (!data.ok || !data.access_token || !data.team?.id) {
      throw new BadRequestError('Slack OAuth failed');
    }

    return {
      accessToken: data.access_token,
      teamId: data.team.id,
      teamName: data.team.name || data.team.id,
      botUserId: data.bot_user_id || null,
      authedUserId: data.authed_user?.id || null,
    };
  }

  private async slackGet<T extends Record<string, unknown>>(accessToken: string, method: string, params?: Record<string, unknown>) {
    const response = await withRetry(() => axios.get<T>(`https://slack.com/api/${method}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params,
    }));
    const data = response.data as Record<string, unknown>;

    if (data.ok !== true) {
      throw new BadRequestError('Slack API request failed');
    }

    return data as T;
  }

  private async listChannels(accessToken: string): Promise<SlackChannelInfo[]> {
    const channels: SlackChannelInfo[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;

    do {
      visitProviderPage(seen, cursor ?? '');
      const data = await this.slackGet<{
        ok: boolean;
        channels?: SlackChannel[];
        response_metadata?: { next_cursor?: string };
      }>(accessToken, 'conversations.list', {
        exclude_archived: true,
        limit: 200,
        types: 'public_channel,private_channel',
        ...(cursor ? { cursor } : {}),
      });

      requireProviderRows(data.channels).forEach((channel) => {
        const normalized = normalizeSlackChannel(channel as unknown as Record<string, unknown>);
        if (normalized) {
          channels.push(normalized);
        }
      });
      cursor = readProviderCursor(data.response_metadata?.next_cursor);
    } while (cursor);

    return channels;
  }

  private async fetchChannelInfo(accessToken: string, channelId: string): Promise<SlackChannelInfo | null> {
    const data = await this.slackGet<{ ok: boolean; channel?: Record<string, unknown> }>(accessToken, 'conversations.info', {
      channel: channelId,
      include_num_members: true,
    });

    return normalizeSlackChannel(data.channel || {}, channelId);
  }

  private async fetchUserInfo(accessToken: string, userId: string): Promise<SlackUserInfo | null> {
    const data = await this.slackGet<{ ok: boolean; user?: Record<string, unknown> }>(accessToken, 'users.info', {
      user: userId,
    });
    const user = isRecord(data.user) ? data.user : null;
    const profile = isRecord(user?.profile) ? user.profile : {};
    if (!user) {
      return null;
    }

    return {
      id: userId,
      username: readString(user.name),
      displayName: readString(profile.display_name) || readString(profile.real_name),
      realName: readString(profile.real_name),
      email: readString(profile.email),
      avatarUrl: readString(profile.image_72) || readString(profile.image_192),
    };
  }

  private async upsertSlackDailyMetric(input: {
    userId: string;
    workspaceId: string;
    connectionId: string;
    channelId: string;
    date: string;
    memberCount: number | null;
    netNewAudienceDelta?: number;
    rawPayload?: Record<string, unknown> | null;
  }) {
    const date = toUtcDate(input.date);
    const existing = input.netNewAudienceDelta !== undefined
      ? await prisma.socialAudienceDailyMetric.findUnique({
          where: {
            workspaceId_provider_externalAccountId_date: {
              workspaceId: input.workspaceId,
              provider: slackAudienceProviderDb,
              externalAccountId: input.channelId,
              date,
            },
          },
          select: { netNewAudience: true },
        })
      : null;
    const updateData: Prisma.SocialAudienceDailyMetricUncheckedUpdateInput = {
      socialAudienceConnectionId: input.connectionId,
      rawMetrics: toNullableJson(input.rawPayload || { source: 'slack' }),
      rawPayload: toNullableJson(input.rawPayload || { source: 'slack' }),
      syncedAt: new Date(),
      ...(input.memberCount !== null ? { audienceCountEndOfDay: input.memberCount } : {}),
      ...(input.netNewAudienceDelta !== undefined
        ? {
            netNewAudience: existing?.netNewAudience === null
              ? input.netNewAudienceDelta
              : { increment: input.netNewAudienceDelta },
          }
        : {}),
    };

    return prisma.socialAudienceDailyMetric.upsert({
      where: {
        workspaceId_provider_externalAccountId_date: {
          workspaceId: input.workspaceId,
          provider: slackAudienceProviderDb,
          externalAccountId: input.channelId,
          date,
        },
      },
      update: updateData,
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        socialAudienceConnectionId: input.connectionId,
        provider: slackAudienceProviderDb,
        externalAccountId: input.channelId,
        date,
        audienceCountEndOfDay: input.memberCount,
        netNewAudience: input.netNewAudienceDelta ?? null,
        rawMetrics: toNullableJson(input.rawPayload || { source: 'slack' }),
        rawPayload: toNullableJson(input.rawPayload || { source: 'slack' }),
      },
    });
  }

  private async upsertChannelConnection(input: {
    userId: string;
    workspaceId: string;
    authConnectionId: string;
    /** The stored token that the channels were read with. */
    encryptedAuthToken: string | null;
    accessToken: string;
    teamId: string;
    teamName: string | null;
    channel: SlackChannelInfo;
    defaultSelected: boolean;
    recordMemberCountMetric?: boolean;
  }) {
    const connection = await workspaceTransaction(input.workspaceId, async (tx) => {
      await assertCurrentAuthConnection(tx, input.authConnectionId, input.encryptedAuthToken);
      const existing = await tx.socialAudienceConnection.findUnique({
        where: {
          workspaceId_provider_externalAccountId: {
            workspaceId: input.workspaceId,
            provider: slackAudienceProviderDb,
            externalAccountId: input.channel.id,
          },
        },
      });
      const metadata = {
        ...readMetadata(existing?.metadata),
        teamId: input.teamId,
        teamName: input.teamName,
        isPrivate: input.channel.isPrivate,
        isMember: input.channel.isMember,
        memberCount: input.channel.memberCount,
        eventsUrl: buildSlackEventsUrl(),
      };

      return tx.socialAudienceConnection.upsert({
        where: {
          workspaceId_provider_externalAccountId: {
            workspaceId: input.workspaceId,
            provider: slackAudienceProviderDb,
            externalAccountId: input.channel.id,
          },
        },
        update: {
          authConnectionId: input.authConnectionId,
          externalAccountName: input.channel.name,
          encryptedAccessToken: this.tokenEncryptionService.encrypt(input.accessToken),
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          status: 'CONNECTED',
          reconnectRequiredAt: null,
          metadata: toNullableJson(metadata),
        },
        create: {
          userId: input.userId,
          workspaceId: input.workspaceId,
          authConnectionId: input.authConnectionId,
          provider: slackAudienceProviderDb,
          externalAccountId: input.channel.id,
          externalAccountName: input.channel.name,
          encryptedAccessToken: this.tokenEncryptionService.encrypt(input.accessToken),
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          isSelected: input.defaultSelected,
          status: 'CONNECTED',
          metadata: toNullableJson(metadata),
        },
      });
    });

    if (input.recordMemberCountMetric !== false && input.channel.memberCount !== null) {
      await this.upsertSlackDailyMetric({
        userId: input.userId,
        workspaceId: input.workspaceId,
        connectionId: connection.id,
        channelId: input.channel.id,
        date: toDateString(new Date()),
        memberCount: input.channel.memberCount,
        rawPayload: { source: 'slack_channel_discovery', teamId: input.teamId },
      });
    }

    return connection;
  }

  private async refreshAvailableChannels(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    const authConnection = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: SLACK_AUTH_PROVIDER,
        },
      },
    });

    if (!authConnection || authConnection.status === 'DISCONNECTED') {
      return 0;
    }

    const accessToken = this.tokenEncryptionService.decrypt(authConnection.encryptedAccessToken);
    if (!accessToken) {
      await prisma.socialAudienceAuthConnection.update({
        where: { id: authConnection.id },
        data: { status: 'RECONNECT_REQUIRED', reconnectRequiredAt: new Date() },
      });
      throw new BadRequestError('Reconnect Slack before refreshing channels');
    }

    const metadata = readMetadata(authConnection.metadata);
    const teamId = normalizeOptionalText(metadata.teamId) || normalizeOptionalText(authConnection.externalUserId);
    if (!teamId) {
      throw new BadRequestError('Reconnect Slack before refreshing channels');
    }

    const channels = await this.listChannels(accessToken);
    await this.upsertDiscoveredChannels({
      userId,
      workspaceId,
      authConnectionId: authConnection.id,
      encryptedAuthToken: authConnection.encryptedAccessToken,
      accessToken,
      teamId,
      teamName: normalizeOptionalText(metadata.teamName),
      channels,
    });

    return channels.length;
  }

  private async upsertDiscoveredChannels(input: {
    userId: string;
    workspaceId: string;
    authConnectionId: string;
    encryptedAuthToken: string | null;
    accessToken: string;
    teamId: string;
    teamName: string | null;
    channels: SlackChannelInfo[];
  }) {
    for (const channel of input.channels) {
      await this.upsertChannelConnection({
        userId: input.userId,
        workspaceId: input.workspaceId,
        authConnectionId: input.authConnectionId,
        encryptedAuthToken: input.encryptedAuthToken,
        accessToken: input.accessToken,
        teamId: input.teamId,
        teamName: input.teamName,
        channel,
        defaultSelected: channel.isMember,
      });
    }
  }

  private async findSingleAuthConnectionForTeam(teamId: string, eventName: string) {
    const authConnections = await prisma.socialAudienceAuthConnection.findMany({
      where: {
        provider: SLACK_AUTH_PROVIDER,
        externalUserId: teamId,
        status: {
          not: 'DISCONNECTED',
        },
      },
      take: 2,
    });

    if (authConnections.length === 0) {
      return null;
    }

    if (authConnections.length > 1) {
      logger.warn('slack_webhook_workspace_resolution_ambiguous', {
        eventName,
        teamId,
        authConnectionIds: authConnections.map((connection) => connection.id),
        workspaceIds: authConnections.map((connection) => connection.workspaceId),
      });
      return null;
    }

    return authConnections[0];
  }

  private async assertSlackTeamAvailableForWorkspace(teamId: string, workspaceId: string) {
    const existing = await prisma.socialAudienceAuthConnection.findFirst({
      where: {
        provider: SLACK_AUTH_PROVIDER,
        externalUserId: teamId,
        workspaceId: { not: workspaceId },
        status: { not: 'DISCONNECTED' },
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictError('This Slack workspace is already connected to another AdPulse workspace');
    }
  }

  async completeConnection(scope: AdPulseTenantScope, code: string, state: string) {
    const { userId, workspaceId } = scope;
    const authConnection = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: SLACK_AUTH_PROVIDER,
        },
      },
    });
    const metadata = readMetadata(authConnection?.metadata);
    const pendingState = String(metadata.pendingState || '');

    if (!matchesOAuthState(pendingState, state)) {
      throw new BadRequestError('Invalid Slack connection state');
    }

    if (!this.isConfigured()) {
      throw new BadRequestError('Slack audience connections are not configured');
    }

    const slackAuth = await this.exchangeCodeForAccessToken(code);
    await this.assertSlackTeamAvailableForWorkspace(slackAuth.teamId, workspaceId);

    const upsertedAuthConnection = await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: SLACK_AUTH_PROVIDER,
        },
      },
      update: {
        externalUserId: slackAuth.teamId,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(slackAuth.accessToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        metadata: {
          teamId: slackAuth.teamId,
          teamName: slackAuth.teamName,
          botUserId: slackAuth.botUserId,
          authedUserId: slackAuth.authedUserId,
          eventsUrl: buildSlackEventsUrl(),
        } as Prisma.InputJsonValue,
      },
      create: {
        userId,
        workspaceId,
        provider: SLACK_AUTH_PROVIDER,
        externalUserId: slackAuth.teamId,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(slackAuth.accessToken),
        status: 'CONNECTED',
        metadata: {
          teamId: slackAuth.teamId,
          teamName: slackAuth.teamName,
          botUserId: slackAuth.botUserId,
          authedUserId: slackAuth.authedUserId,
          eventsUrl: buildSlackEventsUrl(),
        },
      },
    });

    const channels = await this.listChannels(slackAuth.accessToken);
    await this.upsertDiscoveredChannels({
      userId,
      workspaceId,
      authConnectionId: upsertedAuthConnection.id,
      encryptedAuthToken: upsertedAuthConnection.encryptedAccessToken,
      accessToken: slackAuth.accessToken,
      teamId: slackAuth.teamId,
      teamName: slackAuth.teamName,
      channels,
    });

    try {
      const result = await this.syncSelectedSources(scope);
      logger.info('slack_audience_connection_initial_sync_completed', {
        userId,
        workspaceId,
        syncedSourceCount: result.syncedSourceCount,
        syncedDays: result.syncedDays,
        dateFrom: result.dateFrom,
        dateTo: result.dateTo,
      });
    } catch (error) {
      logger.warn('slack_audience_connection_initial_sync_failed', {
        userId,
        workspaceId,
        error,
      });
    }

    return getAudienceOverview(scope);
  }

  async selectSources(scope: AdPulseTenantScope, connectionIds: string[]) {
    const { userId, workspaceId } = scope;
    const existingRows = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: slackAudienceProviderDb,
      },
      select: {
        id: true,
        status: true,
        encryptedAccessToken: true,
      },
    });
    const selectableIds = new Set(existingRows
      .filter((row) => row.status === 'CONNECTED' && Boolean(row.encryptedAccessToken))
      .map((row) => row.id));
    const invalidIds = connectionIds.filter((connectionId) => !selectableIds.has(connectionId));
    if (invalidIds.length > 0) {
      throw new BadRequestError('One or more selected Slack channels are no longer available');
    }

    await prisma.$transaction([
      prisma.socialAudienceConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: slackAudienceProviderDb,
        },
        data: { isSelected: false },
      }),
      ...(connectionIds.length > 0 ? [prisma.socialAudienceConnection.updateMany({
        where: { userId, workspaceId, provider: slackAudienceProviderDb, id: { in: connectionIds } },
        data: {
          isSelected: true,
          status: 'CONNECTED',
        },
      })] : []),
    ]);

    return getAudienceOverview(scope);
  }

  async syncSelectedSources(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    await this.refreshAvailableChannels(scope);

    const connections = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: slackAudienceProviderDb,
        isSelected: true,
        status: {
          not: 'DISCONNECTED',
        },
      },
      include: { authConnection: true },
    });

    if (connections.length === 0) {
      const today = toDateString(new Date());
      return {
        ...(await getAudienceProviderStatus(scope, 'slack')),
        dateFrom: today,
        dateTo: today,
        syncedSourceCount: 0,
        syncedDays: 0,
      };
    }

    const today = toDateString(new Date());
    let syncedDays = 0;

    for (const connection of connections) {
      const accessToken = this.tokenEncryptionService.decrypt(connection.encryptedAccessToken)
        || this.tokenEncryptionService.decrypt(connection.authConnection.encryptedAccessToken);
      if (!accessToken) {
        await markSourceReconnectRequired(connection);
        continue;
      }

      try {
        const channelInfo = await this.fetchChannelInfo(accessToken, connection.externalAccountId);
        if (!channelInfo) {
          continue;
        }

        await Promise.all([
          prisma.socialAudienceConnection.updateMany({
            where: { id: connection.id, ...notDisconnected },
            data: {
              externalAccountName: channelInfo.name,
              status: 'CONNECTED',
              lastSyncedAt: new Date(),
              reconnectRequiredAt: null,
              metadata: toNullableJson({
                ...readMetadata(connection.metadata),
                isPrivate: channelInfo.isPrivate,
                isMember: channelInfo.isMember,
                memberCount: channelInfo.memberCount,
              }),
            },
          }),
          this.upsertSlackDailyMetric({
            userId,
            workspaceId: requireStoredWorkspaceId(connection.workspaceId),
            connectionId: connection.id,
            channelId: connection.externalAccountId,
            date: today,
            memberCount: channelInfo.memberCount,
            rawPayload: { source: 'manual_slack_sync', channelId: connection.externalAccountId },
          }),
        ]);
        syncedDays += 1;
      } catch (error) {
        if (isReconnectRequiredError(error)) {
          await markSourceReconnectRequired(connection);
        }
        logger.warn('slack_audience_sync_failed', {
          userId,
          connectionId: connection.id,
          channelId: connection.externalAccountId,
          error,
        });
      }
    }

    return {
      ...(await getAudienceProviderStatus(scope, 'slack')),
      dateFrom: today,
      dateTo: today,
      syncedSourceCount: connections.length,
      syncedDays,
    };
  }

  async disconnect(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    await disconnectProviderAccess(workspaceId, 'slack', async (tx) => {
      await tx.socialAudienceConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: slackAudienceProviderDb,
        },
        data: {
          isSelected: false,
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          status: 'DISCONNECTED',
          lastSyncedAt: null,
          reconnectRequiredAt: null,
        },
      });

      await tx.socialAudienceAuthConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: SLACK_AUTH_PROVIDER,
        },
        data: {
          externalUserId: null,
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          status: 'DISCONNECTED',
          lastSyncedAt: null,
          reconnectRequiredAt: null,
          metadata: Prisma.JsonNull,
        },
      });
    });

    return getAudienceOverview(scope);
  }

  private async handleSlackAppUninstalled(teamId: string | null) {
    if (!teamId) {
      return;
    }

    const authConnection = await this.findSingleAuthConnectionForTeam(teamId, 'app_uninstalled');
    if (!authConnection) {
      return;
    }
    const workspaceId = requireStoredWorkspaceId(authConnection.workspaceId);

    // Slack ended the authorization itself. Both tokens go, and Slack's deadline for the stored data starts.
    await disconnectProviderAccess(workspaceId, 'slack', async (tx) => {
      const cleared = {
        encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null,
        status: 'DISCONNECTED' as const, lastSyncedAt: null, reconnectRequiredAt: null,
      };
      await tx.socialAudienceAuthConnection.updateMany({
        where: { id: authConnection.id, workspaceId },
        data: { ...cleared, externalUserId: null, metadata: toNullableJson({ disconnectedBySlackEventAt: new Date().toISOString() }) },
      });
      await tx.socialAudienceConnection.updateMany({
        where: { workspaceId, authConnectionId: authConnection.id, provider: slackAudienceProviderDb },
        data: { ...cleared, isSelected: false },
      });
    });
  }

  private async handleSlackMemberEvent(payload: SlackEventCallbackPayload, event: Record<string, unknown>, direction: 'join' | 'leave') {
    const teamId = readString(payload.team_id) || readString(event.team);
    const channelId = readString(event.channel);
    const slackUserId = readString(event.user);
    if (!teamId || !channelId || !slackUserId) {
      return;
    }

    const authConnection = await this.findSingleAuthConnectionForTeam(teamId, direction === 'join' ? 'member_joined_channel' : 'member_left_channel');
    if (!authConnection) {
      return;
    }

    const occurredAt = parseSlackEventDate(event, payload.event_time || null);
    const dedupeKey = buildSlackDedupeKey(payload, event);
    const workspaceId = requireStoredWorkspaceId(authConnection.workspaceId);
    if (!await hasActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: authConnection.userId })) {
      return;
    }

    const accessToken = this.tokenEncryptionService.decrypt(authConnection.encryptedAccessToken);
    if (!accessToken) {
      return;
    }

    let channelInfo: SlackChannelInfo = {
      id: channelId,
      name: channelId,
      isPrivate: false,
      isMember: true,
      memberCount: null,
    };
    let userInfo: SlackUserInfo | null = null;

    try {
      channelInfo = await this.fetchChannelInfo(accessToken, channelId) || channelInfo;
    } catch (error) {
      logger.warn('slack_channel_info_fetch_failed', { teamId, channelId, error });
    }

    const connection = await this.upsertChannelConnection({
      userId: authConnection.userId,
      workspaceId,
      authConnectionId: authConnection.id,
      encryptedAuthToken: authConnection.encryptedAccessToken,
      accessToken,
      teamId,
      teamName: normalizeOptionalText(readMetadata(authConnection.metadata).teamName) || null,
      channel: channelInfo,
      defaultSelected: true,
      recordMemberCountMetric: false,
    });

    if (connection.isSelected === false) {
      return;
    }

    try {
      userInfo = await this.fetchUserInfo(accessToken, slackUserId);
    } catch (error) {
      logger.warn('slack_user_info_fetch_failed', { teamId, slackUserId, error });
    }

    const audienceResult = await audienceIngestionService.ingestPublicEvent({
      projectId: authConnection.userId,
      workspaceId,
      event: direction === 'join' ? 'join' : 'leave',
      externalEventId: dedupeKey,
      provider: SLACK_PROVIDER,
      providerAccountId: teamId,
      providerUserId: slackUserId,
      username: userInfo?.username || null,
      email: userInfo?.email || null,
      name: userInfo?.displayName || userInfo?.realName || userInfo?.username || null,
      avatarUrl: userInfo?.avatarUrl || null,
      sourceId: channelId,
      sourceName: channelInfo.name,
      sourceType: 'slack_channel',
      joinedAt: direction === 'join' ? occurredAt.toISOString() : null,
      leftAt: direction === 'leave' ? occurredAt.toISOString() : null,
      occurredAt: occurredAt.toISOString(),
      properties: {
        teamId,
        channelId,
        channelName: channelInfo.name,
        slackEventType: readString(event.type),
      },
      rawPayload: payload as Record<string, unknown>,
    });

    if (audienceResult.duplicate) {
      return;
    }

    await Promise.all([
      this.upsertSlackDailyMetric({
        userId: authConnection.userId,
        workspaceId,
        connectionId: connection.id,
        channelId,
        date: toDateString(occurredAt),
        memberCount: channelInfo.memberCount,
        netNewAudienceDelta: direction === 'join' ? 1 : -1,
        rawPayload: payload as Record<string, unknown>,
      }),
      adPulseEventStoreService.recordCommunityEvent({
        tenantId: authConnection.userId,
        workspaceId,
        personId: audienceResult.personId,
        email: userInfo?.email || undefined,
        externalIdentities: buildSlackExternalIdentities(teamId, slackUserId),
        occurredAt,
        eventType: direction === 'join' ? 'slack_channel_join' : 'slack_channel_leave',
        sourceApp: 'express',
        sourcePlatform: SLACK_PROVIDER,
        externalSourceId: channelId,
        dedupeKey: `slack:${dedupeKey}`,
        metadata: {
          teamId,
          channelId,
          channelName: channelInfo.name,
          slackUserId,
          audiencePersonId: audienceResult.personId,
        },
        rawPayload: payload as Record<string, unknown>,
        ...(direction === 'join' ? {
          attributionTouch: {
            sourceType: 'slack_join',
            sourcePlatform: SLACK_PROVIDER,
            externalSourceId: channelId,
            source: SLACK_PROVIDER,
            medium: 'community',
            campaign: channelInfo.name,
            metadata: {
              teamId,
              channelId,
              slackUserId,
            },
          },
        } : {}),
      }),
    ]);
  }

  async handleEventsRequest(req: SlackAuthedRequest) {
    verifySlackRequestSignature({
      signingSecret: this.signingSecret,
      timestamp: req.get('x-slack-request-timestamp'),
      signature: req.get('x-slack-signature'),
      rawBody: req.rawBody,
    });

    const payload = isRecord(req.body) ? req.body as SlackEventCallbackPayload : {};
    if (payload.type === 'url_verification') {
      return { challenge: payload.challenge };
    }

    if (payload.type !== 'event_callback' || !isRecord(payload.event)) {
      return { ok: true };
    }

    const eventType = readString(payload.event.type);
    if (eventType === 'member_joined_channel') {
      await this.handleSlackMemberEvent(payload, payload.event, 'join');
    } else if (eventType === 'member_left_channel') {
      await this.handleSlackMemberEvent(payload, payload.event, 'leave');
    } else if (eventType === 'app_uninstalled') {
      await this.handleSlackAppUninstalled(readString(payload.team_id) || readString(payload.event.team));
    }

    return { ok: true };
  }

  async createTrackedLink(scope: AdPulseTenantScope, input: SlackTrackedLinkInput) {
    const { userId, workspaceId } = scope;
    const connection = await prisma.socialAudienceConnection.findFirst({
      where: {
        id: input.connectionId,
        userId,
        workspaceId,
        provider: slackAudienceProviderDb,
        status: {
          not: 'DISCONNECTED',
        },
      },
    });
    if (!connection) {
      throw new NotFoundError('Slack channel source not found');
    }

    const fields: SlackTrackedLinkFields = {
      connectionId: connection.id,
      destinationUrl: normalizeHttpUrl(input.destinationUrl, 'Destination URL'),
      source: normalizeOptionalText(input.source, 150) || SLACK_PROVIDER,
      medium: normalizeOptionalText(input.medium, 150) || 'community',
      campaign: normalizeOptionalText(input.campaign, 255) || connection.externalAccountName,
      content: normalizeOptionalText(input.content, 255),
      term: normalizeOptionalText(input.term, 255),
      slackUserId: normalizeOptionalText(input.slackUserId, 255),
      email: normalizeOptionalText(input.email, 255),
      anonymousId: normalizeOptionalText(input.anonymousId, 255),
      sessionId: normalizeOptionalText(input.sessionId, 255),
    };

    return {
      redirectUrl: buildSlackTrackedRedirectUrl(fields),
    };
  }

  private readTrackedLinkFields(connectionId: string, query: Record<string, unknown>): SlackTrackedLinkFields & { signature: string | null } {
    return {
      connectionId,
      destinationUrl: normalizeHttpUrl(readQueryText(query.url), 'Destination URL'),
      source: normalizeOptionalText(readQueryText(query.source), 150),
      medium: normalizeOptionalText(readQueryText(query.medium), 150),
      campaign: normalizeOptionalText(readQueryText(query.campaign), 255),
      content: normalizeOptionalText(readQueryText(query.content), 255),
      term: normalizeOptionalText(readQueryText(query.term), 255),
      slackUserId: normalizeOptionalText(readQueryText(query.slackUserId), 255),
      email: normalizeOptionalText(readQueryText(query.email), 255),
      anonymousId: normalizeOptionalText(readQueryText(query.anonymousId), 255),
      sessionId: normalizeOptionalText(readQueryText(query.sessionId), 255),
      signature: readQueryText(query.sig),
    };
  }

  async resolveTrackedRedirect(connectionId: string, query: Record<string, unknown>) {
    const { signature, ...fields } = this.readTrackedLinkFields(connectionId, query);
    verifySlackTrackedLink(fields, signature);

    const connection = await prisma.socialAudienceConnection.findFirst({
      where: {
        id: connectionId,
        provider: slackAudienceProviderDb,
        status: {
          not: 'DISCONNECTED',
        },
      },
      include: { authConnection: true },
    });
    if (!connection) {
      throw new NotFoundError('Slack tracked link source not found');
    }

    const teamId = normalizeOptionalText(readMetadata(connection.metadata).teamId) || connection.authConnection.externalUserId;
    const occurredAt = new Date();
    const hasPersonIdentity = Boolean(fields.slackUserId || fields.email || fields.anonymousId || fields.sessionId);
    const clickMetadata = {
      teamId,
      channelId: connection.externalAccountId,
      channelName: connection.externalAccountName,
      destinationUrl: fields.destinationUrl,
      slackUserId: fields.slackUserId || null,
    };

    if (hasPersonIdentity) {
      await adPulseEventStoreService.recordCommunityEvent({
        tenantId: connection.userId,
        workspaceId: requireStoredWorkspaceId(connection.workspaceId),
        email: fields.email || undefined,
        analyticsAnonymousId: fields.anonymousId || undefined,
        analyticsSessionId: fields.sessionId || undefined,
        externalIdentities: buildSlackExternalIdentities(teamId || null, fields.slackUserId || null),
        occurredAt,
        eventType: 'slack_outbound_click',
        sourceApp: 'express',
        sourcePlatform: SLACK_PROVIDER,
        externalSourceId: connection.externalAccountId,
        dedupeKey: `slack-outbound:${connection.id}:${signSlackTrackedLink(fields)}:${occurredAt.getTime()}`,
        metadata: clickMetadata,
        rawPayload: fields,
        attributionTouch: {
          sourceType: 'slack_outbound_click',
          sourcePlatform: SLACK_PROVIDER,
          externalSourceId: connection.externalAccountId,
          source: fields.source || SLACK_PROVIDER,
          medium: fields.medium || 'community',
          campaign: fields.campaign || connection.externalAccountName,
          content: fields.content || null,
          term: fields.term || null,
          landingUrl: fields.destinationUrl,
          metadata: clickMetadata,
        },
      });
    } else {
      await adPulseEventStoreService.recordEvent({
        userId: connection.userId,
        workspaceId: requireStoredWorkspaceId(connection.workspaceId),
        type: 'slack_outbound_click',
        domain: 'community',
        sourceApp: 'express',
        sourcePlatform: SLACK_PROVIDER,
        externalSourceId: connection.externalAccountId,
        occurredAt,
        metadata: clickMetadata,
        rawPayload: fields,
      });
    }

    return fields.destinationUrl;
  }
}

export const slackAudienceService = new SlackAudienceService();
