import { requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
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
import { socialAudienceProviderSlugToDb, toDateString, toUtcDate } from '../socialAudienceTypes';
import { markSourceReconnectRequired, notDisconnected } from './connectionGuards';
import { getAudienceOverview, getAudienceProviderStatus } from './connectionsOverview';
import {
  isReconnectRequiredError,
  readMetadata,
  toNullableJson,
  withRetry,
} from './shared';
import {
  buildDiscordEventsUrl,
  buildDiscordTrackedRedirectUrl,
  DISCORD_AUTH_PROVIDER,
  DISCORD_EVENT_SIGNATURE_HEADER,
  DISCORD_EVENT_TIMESTAMP_HEADER,
  DISCORD_PROVIDER,
  getDiscordBotPermissions,
  getDiscordBotToken,
  getDiscordEventsSecret,
  getDiscordFrontendIntegrationsUrl,
  getDiscordRedirectUri,
  isDiscordConfigured,
  normalizeHttpUrl,
  normalizeOptionalText,
  signDiscordTrackedLink,
  type DiscordTrackedLinkFields,
  verifyDiscordEventSignature,
  verifyDiscordTrackedLink,
} from './discordUtils';
import { getDiscordClientId, getDiscordClientSecret } from '../providers/discordApp';

type DiscordAuthedRequest = Request & { rawBody?: string };

type DiscordOAuthResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
  guild?: DiscordGuild;
  error?: string;
  error_description?: string;
};

type DiscordUser = {
  id: string;
  username?: string | null;
  global_name?: string | null;
  discriminator?: string | null;
  email?: string | null;
  avatar?: string | null;
};

type DiscordGuild = {
  id: string;
  name: string;
  icon?: string | null;
  owner?: boolean;
  permissions?: string | number | null;
  approximate_member_count?: number | null;
  member_count?: number | null;
};

type DiscordTrackedLinkInput = {
  connectionId: string;
  destinationUrl: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  discordUserId?: string | null;
  email?: string | null;
  anonymousId?: string | null;
  sessionId?: string | null;
};

type DiscordBotEventKind = 'join' | 'leave' | 'verification' | 'role_assigned' | 'role_removed' | 'outbound_click';

const discordAudienceProviderDb = socialAudienceProviderSlugToDb.discord;
const discordOAuthScopes = ['identify', 'guilds', 'bot', 'applications.commands'];
const DISCORD_PERMISSION_ADMINISTRATOR = 0x8n;
const DISCORD_PERMISSION_MANAGE_GUILD = 0x20n;

function requireStoredWorkspaceId(workspaceId: string | null | undefined) {
  if (!workspaceId) {
    throw new Error('Workspace scope is required');
  }

  return workspaceId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function readString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readNumber(value: unknown) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readDiscordPermissionBits(value: unknown) {
  if (typeof value === 'bigint') {
    return value;
  }

  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }

  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }

  return null;
}

function canManageDiscordGuild(guild: DiscordGuild) {
  if (guild.owner === true) {
    return true;
  }

  const permissionBits = readDiscordPermissionBits(guild.permissions);
  if (permissionBits === null) {
    return false;
  }

  return (permissionBits & DISCORD_PERMISSION_ADMINISTRATOR) === DISCORD_PERMISSION_ADMINISTRATOR
    || (permissionBits & DISCORD_PERMISSION_MANAGE_GUILD) === DISCORD_PERMISSION_MANAGE_GUILD;
}

function readQueryText(value: unknown) {
  if (Array.isArray(value)) {
    return readString(value[0]);
  }

  return readString(value);
}

function readNestedString(payload: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const direct = readString(payload[key]);
    if (direct) {
      return direct;
    }
  }

  return null;
}

function parseDate(value: unknown, fallback = new Date()) {
  const normalized = readString(value);
  if (!normalized) {
    return fallback;
  }

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function normalizeDiscordEventType(value: unknown) {
  return (readString(value) || '').toLowerCase().replace(/[\s.-]+/g, '_');
}

function mapDiscordBotEventType(eventType: string): DiscordBotEventKind | null {
  switch (eventType) {
    case 'guild_member_add':
    case 'member_join':
    case 'member_joined':
    case 'join':
      return 'join';
    case 'guild_member_remove':
    case 'member_remove':
    case 'member_left':
    case 'leave':
      return 'leave';
    case 'verification_completed':
    case 'member_verified':
    case 'verified':
      return 'verification';
    case 'role_assigned':
    case 'role_added':
    case 'guild_member_role_add':
      return 'role_assigned';
    case 'role_removed':
    case 'role_deleted':
    case 'guild_member_role_remove':
      return 'role_removed';
    case 'message_cta_click':
    case 'outbound_click':
    case 'cta_click':
      return 'outbound_click';
    default:
      return null;
  }
}

function normalizeDiscordGuild(raw: Record<string, unknown>): DiscordGuild | null {
  const id = readString(raw.id);
  if (!id) {
    return null;
  }

  return {
    id,
    name: readString(raw.name) || id,
    icon: readString(raw.icon),
    owner: raw.owner === true,
    permissions: readString(raw.permissions) || readNumber(raw.permissions),
    approximate_member_count: readNumber(raw.approximate_member_count),
    member_count: readNumber(raw.member_count),
  };
}

function readMemberCount(raw: Record<string, unknown>) {
  const count = readNumber(raw.member_count) || readNumber(raw.approximate_member_count);
  return count === null ? null : Math.max(0, Math.round(count));
}

function buildDiscordDisplayName(user: DiscordUser | null) {
  if (!user) {
    return null;
  }

  return normalizeOptionalText(user.global_name, 255)
    || normalizeOptionalText(user.username, 255)
    || user.id;
}

function buildDiscordAvatarUrl(user: DiscordUser | null) {
  if (!user?.id || !user.avatar) {
    return null;
  }

  const extension = user.avatar.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${extension}`;
}

function readDiscordUser(payload: Record<string, unknown>): DiscordUser | null {
  const member = isRecord(payload.member) ? payload.member : null;
  const rawUser = isRecord(payload.user)
    ? payload.user
    : isRecord(member?.user)
      ? member.user as Record<string, unknown>
      : payload;
  const id = readString(rawUser.id) || readNestedString(payload, 'user_id', 'userId', 'discord_user_id', 'discordUserId');
  if (!id) {
    return null;
  }

  return {
    id,
    username: readString(rawUser.username) || readString(rawUser.name),
    global_name: readString(rawUser.global_name) || readString(rawUser.globalName) || readString(rawUser.displayName),
    discriminator: readString(rawUser.discriminator),
    email: readString(rawUser.email) || readString(payload.email),
    avatar: readString(rawUser.avatar),
  };
}

function buildDiscordExternalIdentities(guildId: string | null, discordUserId: string | null) {
  if (!discordUserId) {
    return [];
  }

  return [
    { type: 'discord_user_id', value: discordUserId },
    guildId ? { type: 'discord_guild_user_id', value: `${guildId}:${discordUserId}` } : null,
  ].filter((identity): identity is { type: string; value: string } => Boolean(identity));
}

function buildDiscordEventDedupeKey(input: {
  payload: Record<string, unknown>;
  guildId: string;
  eventType: string;
  discordUserId: string | null;
  occurredAt: Date;
  roleId: string | null;
  sourceToken: string | null;
}) {
  const explicitId = readNestedString(input.payload, 'id', 'event_id', 'eventId', 'externalEventId');
  if (explicitId) {
    return explicitId;
  }

  return [
    input.guildId,
    input.eventType,
    input.discordUserId || 'unknown-user',
    input.roleId || input.sourceToken || 'all',
    input.occurredAt.toISOString(),
  ].join(':');
}

function eventKindToAudienceInput(kind: DiscordBotEventKind) {
  if (kind === 'join') return { event: 'join' as const, customEventType: null };
  if (kind === 'leave') return { event: 'leave' as const, customEventType: null };
  if (kind === 'outbound_click') return { event: 'click' as const, customEventType: null };
  return {
    event: 'custom' as const,
    customEventType: kind === 'verification' ? 'discord_verification_completed' : `discord_${kind}`,
  };
}

function eventKindToCommunityEventType(kind: DiscordBotEventKind) {
  switch (kind) {
    case 'join':
      return 'discord_server_join';
    case 'leave':
      return 'discord_server_leave';
    case 'verification':
      return 'discord_verification_completed';
    case 'role_assigned':
      return 'discord_role_assigned';
    case 'role_removed':
      return 'discord_role_removed';
    case 'outbound_click':
      return 'discord_outbound_click';
  }
}

export class DiscordAudienceService {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  private get clientId() {
    return getDiscordClientId();
  }

  private get clientSecret() {
    return getDiscordClientSecret();
  }

  private get botToken() {
    return getDiscordBotToken();
  }

  private get eventsSecret() {
    return getDiscordEventsSecret();
  }

  private isConfigured() {
    return isDiscordConfigured();
  }

  private buildAuthorizationUrl(state: string) {
    if (!this.isConfigured()) {
      throw new BadRequestError('Discord audience connections are not configured');
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: getDiscordRedirectUri(),
      response_type: 'code',
      scope: discordOAuthScopes.join(' '),
      permissions: getDiscordBotPermissions(),
      state,
      prompt: 'consent',
    });

    return `https://discord.com/oauth2/authorize?${params.toString()}`;
  }

  buildCallbackRedirectUrl(query: {
    code?: string | null;
    state?: string | null;
    error?: string | null;
  }) {
    const params = new URLSearchParams({ platform: 'discord' });
    if (query.code) {
      params.set('code', query.code);
    }
    if (query.state) {
      params.set('state', query.state);
    }
    if (query.error) {
      params.set('audienceAuthError', publicOAuthError(query.error));
    }

    return `${getDiscordFrontendIntegrationsUrl()}?${params.toString()}`;
  }

  async startConnection(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    const pendingState = randomUUID();
    const existing = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: DISCORD_AUTH_PROVIDER,
        },
      },
    });

    await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: DISCORD_AUTH_PROVIDER,
        },
      },
      update: {
        metadata: {
          ...readMetadata(existing?.metadata),
          pendingState: storeOAuthState(pendingState),
          eventsUrl: buildDiscordEventsUrl(),
        } as Prisma.InputJsonValue,
      },
      create: {
        userId,
        workspaceId,
        provider: DISCORD_AUTH_PROVIDER,
        metadata: {
          pendingState: storeOAuthState(pendingState),
          eventsUrl: buildDiscordEventsUrl(),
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
      grant_type: 'authorization_code',
      code,
      redirect_uri: getDiscordRedirectUri(),
    });

    const response = await withRetry(() => axios.post<DiscordOAuthResponse>('https://discord.com/api/v10/oauth2/token', body.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    const data = response.data;

    if (!data.access_token) {
      throw new BadRequestError('Discord OAuth failed');
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      tokenExpiresAt: typeof data.expires_in === 'number' ? new Date(Date.now() + data.expires_in * 1000) : null,
      tokenType: data.token_type || 'Bearer',
      scope: data.scope || null,
      guild: data.guild ? normalizeDiscordGuild(data.guild as unknown as Record<string, unknown>) : null,
    };
  }

  private async discordGet<T>(token: string, method: string, tokenType: 'Bearer' | 'Bot' = 'Bearer', params?: Record<string, unknown>) {
    const response = await withRetry(() => axios.get<T>(`https://discord.com/api/v10/${method}`, {
      headers: { Authorization: `${tokenType} ${token}` },
      params,
    }));

    return response.data;
  }

  private async fetchCurrentUser(accessToken: string) {
    return this.discordGet<DiscordUser>(accessToken, 'users/@me');
  }

  private async listGuilds(token: string, tokenType: 'Bearer' | 'Bot') {
    const guilds: DiscordGuild[] = [];
    const seen = new Set<string>();
    let after: string | undefined;
    const limit = 200;
    do {
      visitProviderPage(seen, after ?? '');
      const result = await this.discordGet<unknown>(token, 'users/@me/guilds', tokenType, {
        limit, ...(after ? { after } : {}),
      });
      const page = requireProviderRows(result).map((raw) => {
        const guild = normalizeDiscordGuild(raw);
        if (!guild) throw new Error('Discord returned a guild without a valid id');
        return guild;
      });
      guilds.push(...page);
      after = page.length >= limit ? page.at(-1)?.id : undefined;
    } while (after);
    return guilds;
  }

  private async fetchUserGuilds(accessToken: string) {
    return this.listGuilds(accessToken, 'Bearer');
  }

  private async fetchBotGuilds() {
    return this.listGuilds(this.botToken, 'Bot');
  }

  private async fetchGuildInfo(guildId: string, botToken = this.botToken) {
    const guild = await this.discordGet<DiscordGuild>(botToken, `guilds/${encodeURIComponent(guildId)}`, 'Bot', { with_counts: true });
    return normalizeDiscordGuild(guild as unknown as Record<string, unknown>);
  }

  private async upsertDiscordDailyMetric(input: {
    userId: string;
    workspaceId: string;
    connectionId: string;
    guildId: string;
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
              provider: discordAudienceProviderDb,
              externalAccountId: input.guildId,
              date,
            },
          },
          select: { netNewAudience: true },
        })
      : null;
    const updateData: Prisma.SocialAudienceDailyMetricUncheckedUpdateInput = {
      socialAudienceConnectionId: input.connectionId,
      rawMetrics: toNullableJson(input.rawPayload || { source: 'discord' }),
      rawPayload: toNullableJson(input.rawPayload || { source: 'discord' }),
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
          provider: discordAudienceProviderDb,
          externalAccountId: input.guildId,
          date,
        },
      },
      update: updateData,
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        socialAudienceConnectionId: input.connectionId,
        provider: discordAudienceProviderDb,
        externalAccountId: input.guildId,
        date,
        audienceCountEndOfDay: input.memberCount,
        netNewAudience: input.netNewAudienceDelta ?? null,
        rawMetrics: toNullableJson(input.rawPayload || { source: 'discord' }),
        rawPayload: toNullableJson(input.rawPayload || { source: 'discord' }),
      },
    });
  }

  private async upsertGuildConnection(input: {
    userId: string;
    workspaceId: string;
    authConnectionId: string;
    guild: DiscordGuild;
    botIsPresent: boolean;
    defaultSelected: boolean;
  }) {
    const existing = await prisma.socialAudienceConnection.findUnique({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId: input.workspaceId,
          provider: discordAudienceProviderDb,
          externalAccountId: input.guild.id,
        },
      },
    });
    const memberCount = readMemberCount(input.guild as unknown as Record<string, unknown>);
    const metadata = {
      ...readMetadata(existing?.metadata),
      sourceType: 'discord_server',
      icon: input.guild.icon || null,
      owner: input.guild.owner === true,
      permissions: input.guild.permissions || null,
      botIsPresent: input.botIsPresent,
      memberCount,
      eventsUrl: buildDiscordEventsUrl(),
    };

    const connection = await prisma.socialAudienceConnection.upsert({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId: input.workspaceId,
          provider: discordAudienceProviderDb,
          externalAccountId: input.guild.id,
        },
      },
      update: {
        authConnectionId: input.authConnectionId,
        externalAccountName: input.guild.name,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(this.botToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: input.botIsPresent ? 'CONNECTED' : 'RECONNECT_REQUIRED',
        reconnectRequiredAt: input.botIsPresent ? null : new Date(),
        metadata: toNullableJson(metadata),
      },
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        authConnectionId: input.authConnectionId,
        provider: discordAudienceProviderDb,
        externalAccountId: input.guild.id,
        externalAccountName: input.guild.name,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(this.botToken),
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        isSelected: input.defaultSelected,
        status: input.botIsPresent ? 'CONNECTED' : 'RECONNECT_REQUIRED',
        reconnectRequiredAt: input.botIsPresent ? null : new Date(),
        metadata: toNullableJson(metadata),
      },
    });

    if (memberCount !== null) {
      await this.upsertDiscordDailyMetric({
        userId: input.userId,
        workspaceId: input.workspaceId,
        connectionId: connection.id,
        guildId: input.guild.id,
        date: toDateString(new Date()),
        memberCount,
        rawPayload: { source: 'discord_guild_discovery', guildId: input.guild.id },
      });
    }

    return connection;
  }

  private async discoverConnectableGuilds(input: {
    userGuilds: DiscordGuild[];
    botGuilds: DiscordGuild[];
    oauthGuild: DiscordGuild | null;
  }) {
    const userGuildsById = new Map(input.userGuilds.map((guild) => [guild.id, guild]));
    const botGuildsById = new Map(input.botGuilds.map((guild) => [guild.id, guild]));
    const oauthGuildId = input.oauthGuild?.id || null;
    if (input.oauthGuild) {
      userGuildsById.set(input.oauthGuild.id, userGuildsById.get(input.oauthGuild.id) || input.oauthGuild);
      botGuildsById.set(input.oauthGuild.id, input.oauthGuild);
    }

    const connectableGuilds: Array<{ guild: DiscordGuild; botIsPresent: boolean }> = [];
    for (const [guildId, guild] of userGuildsById.entries()) {
      const botGuild = botGuildsById.get(guildId) || null;
      if (!botGuild) {
        continue;
      }
      if (guildId !== oauthGuildId && !canManageDiscordGuild(guild)) {
        continue;
      }

      let enrichedGuild = botGuild;
      try {
        enrichedGuild = await this.fetchGuildInfo(guildId) || botGuild;
      } catch (error) {
        logger.warn('discord_guild_info_fetch_failed', { guildId, error });
      }

      connectableGuilds.push({
        guild: {
          ...guild,
          ...enrichedGuild,
          name: enrichedGuild.name || guild.name,
        },
        botIsPresent: true,
      });
    }

    return connectableGuilds;
  }

  private async findSingleConnectionForGuild(guildId: string, eventName: string) {
    const connections = await prisma.socialAudienceConnection.findMany({
      where: {
        provider: discordAudienceProviderDb,
        externalAccountId: guildId,
        status: {
          not: 'DISCONNECTED',
        },
      },
      include: { authConnection: true },
      take: 2,
    });

    if (connections.length === 0) {
      return null;
    }

    if (connections.length > 1) {
      logger.warn('discord_webhook_workspace_resolution_ambiguous', {
        eventName,
        guildId,
        connectionIds: connections.map((connection) => connection.id),
        workspaceIds: connections.map((connection) => connection.workspaceId),
      });
      return null;
    }

    return connections[0];
  }

  private async assertDiscordGuildsAvailableForWorkspace(guilds: DiscordGuild[], workspaceId: string) {
    const guildIds = guilds.map((guild) => guild.id);
    if (guildIds.length === 0) {
      return;
    }

    const existing = await prisma.socialAudienceConnection.findFirst({
      where: {
        provider: discordAudienceProviderDb,
        externalAccountId: { in: guildIds },
        workspaceId: { not: workspaceId },
        status: { not: 'DISCONNECTED' },
      },
      select: { externalAccountId: true },
    });

    if (existing) {
      throw new ConflictError('This Discord server is already connected to another AdPulse workspace');
    }
  }

  async completeConnection(scope: AdPulseTenantScope, code: string, state: string) {
    const { userId, workspaceId } = scope;
    const authConnection = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: DISCORD_AUTH_PROVIDER,
        },
      },
    });
    const metadata = readMetadata(authConnection?.metadata);
    const pendingState = String(metadata.pendingState || '');

    if (!matchesOAuthState(pendingState, state)) {
      throw new BadRequestError('Invalid Discord connection state');
    }

    if (!this.isConfigured()) {
      throw new BadRequestError('Discord audience connections are not configured');
    }

    const discordAuth = await this.exchangeCodeForAccessToken(code);
    const [user, userGuilds, botGuilds] = await Promise.all([
      this.fetchCurrentUser(discordAuth.accessToken),
      this.fetchUserGuilds(discordAuth.accessToken),
      this.fetchBotGuilds(),
    ]);
    const connectableGuilds = await this.discoverConnectableGuilds({
      userGuilds,
      botGuilds,
      oauthGuild: discordAuth.guild,
    });
    await this.assertDiscordGuildsAvailableForWorkspace(connectableGuilds.map(({ guild }) => guild), workspaceId);

    const upsertedAuthConnection = await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: DISCORD_AUTH_PROVIDER,
        },
      },
      update: {
        externalUserId: user.id,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(discordAuth.accessToken),
        encryptedRefreshToken: discordAuth.refreshToken ? this.tokenEncryptionService.encrypt(discordAuth.refreshToken) : null,
        tokenExpiresAt: discordAuth.tokenExpiresAt,
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        metadata: {
          discordUserId: user.id,
          username: user.username || null,
          displayName: buildDiscordDisplayName(user),
          scope: discordAuth.scope,
          tokenType: discordAuth.tokenType,
          eventsUrl: buildDiscordEventsUrl(),
        } as Prisma.InputJsonValue,
      },
      create: {
        userId,
        workspaceId,
        provider: DISCORD_AUTH_PROVIDER,
        externalUserId: user.id,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(discordAuth.accessToken),
        encryptedRefreshToken: discordAuth.refreshToken ? this.tokenEncryptionService.encrypt(discordAuth.refreshToken) : null,
        tokenExpiresAt: discordAuth.tokenExpiresAt,
        status: 'CONNECTED',
        metadata: {
          discordUserId: user.id,
          username: user.username || null,
          displayName: buildDiscordDisplayName(user),
          scope: discordAuth.scope,
          tokenType: discordAuth.tokenType,
          eventsUrl: buildDiscordEventsUrl(),
        },
      },
    });

    for (const { guild, botIsPresent } of connectableGuilds) {
      await this.upsertGuildConnection({
        userId,
        workspaceId,
        authConnectionId: upsertedAuthConnection.id,
        guild,
        botIsPresent,
        defaultSelected: botIsPresent,
      });
    }

    try {
      const result = await this.syncSelectedSources(scope);
      logger.info('discord_audience_connection_initial_sync_completed', {
        userId,
        workspaceId,
        syncedSourceCount: result.syncedSourceCount,
        syncedDays: result.syncedDays,
        dateFrom: result.dateFrom,
        dateTo: result.dateTo,
      });
    } catch (error) {
      logger.warn('discord_audience_connection_initial_sync_failed', {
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
        provider: discordAudienceProviderDb,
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
      throw new BadRequestError('One or more selected Discord servers are no longer available');
    }

    await prisma.$transaction([
      prisma.socialAudienceConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: discordAudienceProviderDb,
        },
        data: { isSelected: false },
      }),
      ...(connectionIds.length > 0 ? [prisma.socialAudienceConnection.updateMany({
        where: { userId, workspaceId, provider: discordAudienceProviderDb, id: { in: connectionIds } },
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
    const connections = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: discordAudienceProviderDb,
        isSelected: true,
        status: {
          not: 'DISCONNECTED',
        },
      },
      include: { authConnection: true },
    });

    if (connections.length === 0) {
      throw new BadRequestError('Select at least one Discord server before syncing');
    }

    const today = toDateString(new Date());
    let syncedDays = 0;

    for (const connection of connections) {
      const accessToken = this.tokenEncryptionService.decrypt(connection.encryptedAccessToken) || this.botToken;
      if (!accessToken) {
        await markSourceReconnectRequired(connection);
        continue;
      }

      try {
        const guildInfo = await this.fetchGuildInfo(connection.externalAccountId, accessToken);
        if (!guildInfo) {
          continue;
        }
        const memberCount = readMemberCount(guildInfo as unknown as Record<string, unknown>);

        await Promise.all([
          prisma.socialAudienceConnection.updateMany({
            where: { id: connection.id, ...notDisconnected },
            data: {
              externalAccountName: guildInfo.name,
              status: 'CONNECTED',
              lastSyncedAt: new Date(),
              reconnectRequiredAt: null,
              metadata: toNullableJson({
                ...readMetadata(connection.metadata),
                memberCount,
                botIsPresent: true,
              }),
            },
          }),
          this.upsertDiscordDailyMetric({
            userId,
            workspaceId: requireStoredWorkspaceId(connection.workspaceId),
            connectionId: connection.id,
            guildId: connection.externalAccountId,
            date: today,
            memberCount,
            rawPayload: { source: 'manual_discord_sync', guildId: connection.externalAccountId },
          }),
        ]);
        syncedDays += 1;
      } catch (error) {
        if (isReconnectRequiredError(error)) {
          await markSourceReconnectRequired(connection);
        }
        logger.warn('discord_audience_sync_failed', {
          userId,
          connectionId: connection.id,
          guildId: connection.externalAccountId,
          error,
        });
      }
    }

    return {
      ...(await getAudienceProviderStatus(scope, 'discord')),
      dateFrom: today,
      dateTo: today,
      syncedSourceCount: connections.length,
      syncedDays,
    };
  }

  async disconnect(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    await disconnectProviderAccess(workspaceId, 'discord', async (tx) => {
      await tx.socialAudienceConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: discordAudienceProviderDb,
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
          provider: DISCORD_AUTH_PROVIDER,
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

  private async handleDiscordBotEvent(payload: Record<string, unknown>) {
    const rawEventType = normalizeDiscordEventType(payload.type) || normalizeDiscordEventType(payload.event);
    const eventKind = mapDiscordBotEventType(rawEventType);
    if (!eventKind) {
      return;
    }

    const guildPayload = isRecord(payload.guild) ? payload.guild : {};
    const guildId = readNestedString(payload, 'guild_id', 'guildId') || readString(guildPayload.id);
    if (!guildId) {
      return;
    }

    const user = readDiscordUser(payload);
    const discordUserId = user?.id || null;
    const memberPayload = isRecord(payload.member) ? payload.member : {};
    const rolePayload = isRecord(payload.role) ? payload.role : {};
    const sourceToken = readNestedString(payload, 'source_token', 'sourceToken', 'tracking_token', 'trackingToken');
    const invitePayload = isRecord(payload.invite) ? payload.invite : {};
    const inviteCode = readNestedString(payload, 'invite_code', 'inviteCode') || readString(invitePayload.code);
    const roleId = readNestedString(payload, 'role_id', 'roleId') || readString(rolePayload.id);
    const roleName = readNestedString(payload, 'role_name', 'roleName') || readString(rolePayload.name);
    const occurredAt = parseDate(
      payload.occurred_at || payload.occurredAt || payload.timestamp || memberPayload.joined_at || memberPayload.joinedAt,
    );
    const memberCount = readNumber(payload.member_count)
      || readNumber(payload.approximate_member_count)
      || readNumber(guildPayload.member_count)
      || readNumber(guildPayload.approximate_member_count);
    const guildName = readNestedString(payload, 'guild_name', 'guildName') || readString(guildPayload.name);
    const dedupeKey = buildDiscordEventDedupeKey({
      payload,
      guildId,
      eventType: rawEventType || eventKind,
      discordUserId,
      occurredAt,
      roleId,
      sourceToken,
    });

    const connection = await this.findSingleConnectionForGuild(guildId, rawEventType || eventKind);
    if (!connection) {
      return;
    }

    const workspaceId = requireStoredWorkspaceId(connection.workspaceId);
    if (!await hasActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: connection.userId })) {
      return;
    }
    const sourceName = guildName || connection.externalAccountName || guildId;
    const audienceEvent = eventKindToAudienceInput(eventKind);
    const properties = {
      guildId,
      guildName: sourceName,
      discordEventType: rawEventType,
      sourceToken,
      inviteCode,
      roleId,
      roleName,
    };
    const audienceResult = await audienceIngestionService.ingestPublicEvent({
      projectId: connection.userId,
      workspaceId,
      event: audienceEvent.event,
      customEventType: audienceEvent.customEventType,
      externalEventId: dedupeKey,
      provider: DISCORD_PROVIDER,
      providerAccountId: guildId,
      providerUserId: discordUserId,
      username: user?.username || null,
      email: user?.email || null,
      name: buildDiscordDisplayName(user),
      avatarUrl: buildDiscordAvatarUrl(user),
      sourceId: guildId,
      sourceName,
      sourceType: 'discord_server',
      joinedAt: eventKind === 'join' ? occurredAt.toISOString() : null,
      leftAt: eventKind === 'leave' ? occurredAt.toISOString() : null,
      occurredAt: occurredAt.toISOString(),
      properties,
      rawPayload: payload,
    });

    if (audienceResult.duplicate) {
      return;
    }

    await Promise.all([
      eventKind === 'join' || eventKind === 'leave'
        ? this.upsertDiscordDailyMetric({
            userId: connection.userId,
            workspaceId,
            connectionId: connection.id,
            guildId,
            date: toDateString(occurredAt),
            memberCount: memberCount === null ? null : Math.max(0, Math.round(memberCount)),
            netNewAudienceDelta: eventKind === 'join' ? 1 : -1,
            rawPayload: payload,
          })
        : Promise.resolve(null),
      adPulseEventStoreService.recordCommunityEvent({
        tenantId: connection.userId,
        workspaceId,
        personId: audienceResult.personId,
        email: user?.email || undefined,
        externalIdentities: buildDiscordExternalIdentities(guildId, discordUserId),
        occurredAt,
        eventType: eventKindToCommunityEventType(eventKind),
        sourceApp: 'express',
        sourcePlatform: DISCORD_PROVIDER,
        externalSourceId: guildId,
        dedupeKey: `discord:${dedupeKey}`,
        metadata: {
          ...properties,
          discordUserId,
          audiencePersonId: audienceResult.personId,
        },
        rawPayload: payload,
        ...(eventKind === 'join' ? {
          attributionTouch: {
            sourceType: 'discord_join',
            sourcePlatform: DISCORD_PROVIDER,
            externalSourceId: guildId,
            source: sourceToken || inviteCode || DISCORD_PROVIDER,
            medium: 'community',
            campaign: sourceName,
            content: roleName || null,
            metadata: {
              guildId,
              guildName: sourceName,
              discordUserId,
              sourceToken,
              inviteCode,
            },
          },
        } : {}),
      }),
    ]);
  }

  async handleEventsRequest(req: DiscordAuthedRequest) {
    verifyDiscordEventSignature({
      eventsSecret: this.eventsSecret,
      timestamp: req.get(DISCORD_EVENT_TIMESTAMP_HEADER),
      signature: req.get(DISCORD_EVENT_SIGNATURE_HEADER),
      rawBody: req.rawBody,
    });

    const payload = isRecord(req.body) ? req.body : {};
    const eventPayload = isRecord(payload.event)
      ? { ...payload, ...payload.event, rawEnvelope: payload }
      : isRecord(payload.d)
        ? { ...payload, ...payload.d, type: payload.t, rawEnvelope: payload }
      : payload;
    await this.handleDiscordBotEvent(eventPayload);
    return { ok: true };
  }

  async createTrackedLink(scope: AdPulseTenantScope, input: DiscordTrackedLinkInput) {
    const { userId, workspaceId } = scope;
    const connection = await prisma.socialAudienceConnection.findFirst({
      where: {
        id: input.connectionId,
        userId,
        workspaceId,
        provider: discordAudienceProviderDb,
        status: {
          not: 'DISCONNECTED',
        },
      },
    });
    if (!connection) {
      throw new NotFoundError('Discord server source not found');
    }

    const fields: DiscordTrackedLinkFields = {
      connectionId: connection.id,
      destinationUrl: normalizeHttpUrl(input.destinationUrl, 'Destination URL'),
      source: normalizeOptionalText(input.source, 150) || DISCORD_PROVIDER,
      medium: normalizeOptionalText(input.medium, 150) || 'community',
      campaign: normalizeOptionalText(input.campaign, 255) || connection.externalAccountName,
      content: normalizeOptionalText(input.content, 255),
      term: normalizeOptionalText(input.term, 255),
      discordUserId: normalizeOptionalText(input.discordUserId, 255),
      email: normalizeOptionalText(input.email, 255),
      anonymousId: normalizeOptionalText(input.anonymousId, 255),
      sessionId: normalizeOptionalText(input.sessionId, 255),
    };

    return {
      redirectUrl: buildDiscordTrackedRedirectUrl(fields),
    };
  }

  private readTrackedLinkFields(connectionId: string, query: Record<string, unknown>): DiscordTrackedLinkFields & { signature: string | null } {
    return {
      connectionId,
      destinationUrl: normalizeHttpUrl(readQueryText(query.url), 'Destination URL'),
      source: normalizeOptionalText(readQueryText(query.source), 150),
      medium: normalizeOptionalText(readQueryText(query.medium), 150),
      campaign: normalizeOptionalText(readQueryText(query.campaign), 255),
      content: normalizeOptionalText(readQueryText(query.content), 255),
      term: normalizeOptionalText(readQueryText(query.term), 255),
      discordUserId: normalizeOptionalText(readQueryText(query.discordUserId), 255),
      email: normalizeOptionalText(readQueryText(query.email), 255),
      anonymousId: normalizeOptionalText(readQueryText(query.anonymousId), 255),
      sessionId: normalizeOptionalText(readQueryText(query.sessionId), 255),
      signature: readQueryText(query.sig),
    };
  }

  async resolveTrackedRedirect(connectionId: string, query: Record<string, unknown>) {
    const { signature, ...fields } = this.readTrackedLinkFields(connectionId, query);
    verifyDiscordTrackedLink(fields, signature);

    const connection = await prisma.socialAudienceConnection.findFirst({
      where: {
        id: connectionId,
        provider: discordAudienceProviderDb,
        status: {
          not: 'DISCONNECTED',
        },
      },
      include: { authConnection: true },
    });
    if (!connection) {
      throw new NotFoundError('Discord tracked link source not found');
    }

    const guildId = connection.externalAccountId;
    const occurredAt = new Date();
    const hasPersonIdentity = Boolean(fields.discordUserId || fields.email || fields.anonymousId || fields.sessionId);
    const clickMetadata = {
      guildId,
      guildName: connection.externalAccountName,
      destinationUrl: fields.destinationUrl,
      discordUserId: fields.discordUserId || null,
    };

    if (hasPersonIdentity) {
      await adPulseEventStoreService.recordCommunityEvent({
        tenantId: connection.userId,
        workspaceId: requireStoredWorkspaceId(connection.workspaceId),
        email: fields.email || undefined,
        analyticsAnonymousId: fields.anonymousId || undefined,
        analyticsSessionId: fields.sessionId || undefined,
        externalIdentities: buildDiscordExternalIdentities(guildId, fields.discordUserId || null),
        occurredAt,
        eventType: 'discord_outbound_click',
        sourceApp: 'express',
        sourcePlatform: DISCORD_PROVIDER,
        externalSourceId: guildId,
        dedupeKey: `discord-outbound:${connection.id}:${signDiscordTrackedLink(fields)}:${occurredAt.getTime()}`,
        metadata: clickMetadata,
        rawPayload: fields,
        attributionTouch: {
          sourceType: 'discord_outbound_click',
          sourcePlatform: DISCORD_PROVIDER,
          externalSourceId: guildId,
          source: fields.source || DISCORD_PROVIDER,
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
        tenantId: connection.userId,
        workspaceId: requireStoredWorkspaceId(connection.workspaceId),
        type: 'discord_outbound_click',
        domain: 'community',
        sourceApp: 'express',
        sourcePlatform: DISCORD_PROVIDER,
        externalSourceId: guildId,
        occurredAt,
        metadata: clickMetadata,
        rawPayload: fields,
      });
    }

    return fields.destinationUrl;
  }
}

export const discordAudienceService = new DiscordAudienceService();
