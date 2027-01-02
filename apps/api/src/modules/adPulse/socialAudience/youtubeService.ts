import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { holdGoogleGrant } from '../lifecycle/grantRevocation';
import { disconnectProviderAccess } from '../lifecycle/providerDisconnect';
import { runWithSchedulerLock } from '../../../lib/schedulerLock';
import { readProviderCursor, requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
import { storeOAuthState, matchesOAuthState, publicOAuthError } from '../../../utils/oauthState';
import { providerAxios as axios } from '../../../lib/providerRequests';
import { fetchGoogleIdentity, readGoogleIdentity } from '../providers/googleIdentity';
import { Prisma } from '../../../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { isYouTubeEnabled } from '../../../config/deployment';
import { BadRequestError } from '../../../middleware/errorHandler';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { shiftDateString, socialAudienceProviderSlugToDb, toDateString, toUtcDate } from '../socialAudienceTypes';
import { getAudienceOverview, getAudienceProviderStatus } from './connectionsOverview';
import {
  isReconnectRequiredError,
  readMetadata,
  safeNumber,
  toNullableJson,
  withRetry,
} from './shared';
import {
  getYouTubeClientId,
  getYouTubeClientSecret,
  getYouTubeFrontendIntegrationsUrl,
  getYouTubeRedirectUri,
  isYouTubeConfigured,
  YOUTUBE_AUTH_PROVIDER,
} from '../providers/youtubeApp';

type YouTubeOAuthResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
};

type YouTubeChannelInfo = {
  id: string;
  title: string;
  customUrl: string | null;
  thumbnailUrl: string | null;
  subscriberCount: number | null;
  hiddenSubscriberCount: boolean;
  viewCount: number | null;
  videoCount: number | null;
  rawPayload: Record<string, unknown>;
};

type YouTubeAnalyticsRow = {
  date: string;
  subscribersGained: number;
  subscribersLost: number;
  views: number;
  rawPayload: Record<string, unknown>;
};

type YouTubeConnectionWithAuth = Prisma.SocialAudienceConnectionGetPayload<{
  include: { authConnection: true };
}>;

const youtubeAudienceProviderDb = socialAudienceProviderSlugToDb.youtube;
const youtubeOAuthScopes = [
  'openid',
  'profile',
  'email',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
];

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

function readCount(value: unknown) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const count = safeNumber(value);
  return Number.isFinite(count) ? Math.max(0, Math.round(count)) : null;
}

function readBestThumbnailUrl(thumbnails: unknown) {
  if (!isRecord(thumbnails)) {
    return null;
  }

  const preferredKeys = ['high', 'medium', 'default'];
  for (const key of preferredKeys) {
    const candidate = thumbnails[key];
    if (isRecord(candidate)) {
      const url = readString(candidate.url);
      if (url) {
        return url;
      }
    }
  }

  return null;
}

function normalizeYouTubeChannel(raw: Record<string, unknown>): YouTubeChannelInfo | null {
  const id = readString(raw.id);
  if (!id) {
    return null;
  }

  const snippet = isRecord(raw.snippet) ? raw.snippet : {};
  const statistics = isRecord(raw.statistics) ? raw.statistics : {};
  const hiddenSubscriberCount = statistics.hiddenSubscriberCount === true;

  return {
    id,
    title: readString(snippet.title) || id,
    customUrl: readString(snippet.customUrl),
    thumbnailUrl: readBestThumbnailUrl(snippet.thumbnails),
    subscriberCount: hiddenSubscriberCount ? null : readCount(statistics.subscriberCount),
    hiddenSubscriberCount,
    viewCount: readCount(statistics.viewCount),
    videoCount: readCount(statistics.videoCount),
    rawPayload: raw,
  };
}

function parseYouTubeAnalyticsRows(payload: Record<string, unknown>): YouTubeAnalyticsRow[] {
  const headers = Array.isArray(payload.columnHeaders) ? payload.columnHeaders : [];
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const headerNames = headers.map((header) => (isRecord(header) ? readString(header.name) : null));
  const indexOf = (name: string) => headerNames.indexOf(name);
  const dayIndex = indexOf('day');
  const gainedIndex = indexOf('subscribersGained');
  const lostIndex = indexOf('subscribersLost');
  const viewsIndex = indexOf('views');

  if (dayIndex < 0) {
    throw new Error('YouTube Analytics returned an invalid report header');
  }
  if (payload.rows !== undefined && !Array.isArray(payload.rows)) throw new Error('YouTube Analytics returned malformed rows');

  const parsedRows: YouTubeAnalyticsRow[] = [];
  rows.forEach((row) => {
      if (!Array.isArray(row) || row.length !== headers.length) throw new Error('YouTube Analytics returned a malformed row');
      const date = readString(row[dayIndex]);
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('YouTube Analytics returned an invalid daily date');

      parsedRows.push({
        date,
        subscribersGained: gainedIndex >= 0 ? Math.round(safeNumber(row[gainedIndex])) : 0,
        subscribersLost: lostIndex >= 0 ? Math.round(safeNumber(row[lostIndex])) : 0,
        views: viewsIndex >= 0 ? Math.round(safeNumber(row[viewsIndex])) : 0,
        rawPayload: {
          headers: headerNames,
          row,
        },
      });
    });

  return parsedRows;
}

function buildCompletedAuthMetadata(existingMetadata: unknown, profile: Record<string, unknown> | null, scope: string | null) {
  const metadata: Record<string, unknown> = {
    ...readMetadata(existingMetadata),
    source: 'google_youtube_oauth',
    scope,
    googleProfileName: readString(profile?.name),
    googleProfileEmail: readString(profile?.email),
  };
  delete metadata.pendingState;
  delete metadata.pendingConnectionAttempt;

  return metadata;
}

class StaleYouTubeConnectionError extends BadRequestError {
  constructor() {
    super('The YouTube connection changed while synchronization was in progress');
  }
}

export class YouTubeAudienceService {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  private get clientId() {
    return getYouTubeClientId();
  }

  private get clientSecret() {
    return getYouTubeClientSecret();
  }

  private isConfigured() {
    return isYouTubeConfigured();
  }

  private buildAuthorizationUrl(state: string) {
    if (!this.isConfigured()) {
      throw new BadRequestError('YouTube audience connections are not configured');
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: getYouTubeRedirectUri(),
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      scope: youtubeOAuthScopes.join(' '),
      state,
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  buildCallbackRedirectUrl(query: {
    code?: string | null;
    state?: string | null;
    error?: string | null;
  }) {
    const params = new URLSearchParams({ platform: 'youtube' });
    if (query.code) {
      params.set('code', query.code);
    }
    if (query.state) {
      params.set('state', query.state);
    }
    if (query.error) {
      params.set('audienceAuthError', publicOAuthError(query.error));
    }

    return `${getYouTubeFrontendIntegrationsUrl()}?${params.toString()}`;
  }

  async startConnection(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    const pendingState = randomUUID();
    const authUrl = this.buildAuthorizationUrl(pendingState);
    await workspaceTransaction(workspaceId, async (tx) => {
      const where = { workspaceId_provider: { workspaceId, provider: YOUTUBE_AUTH_PROVIDER } };
      const existing = await tx.socialAudienceAuthConnection.findUnique({ where });
      const metadata = { ...readMetadata(existing?.metadata) };
      delete metadata.pendingConnectionAttempt;
      metadata.pendingState = storeOAuthState(pendingState);
      await tx.socialAudienceAuthConnection.upsert({
        where,
        update: { metadata: toNullableJson(metadata) },
        create: { userId, workspaceId, provider: YOUTUBE_AUTH_PROVIDER, metadata: { pendingState: storeOAuthState(pendingState) } },
      });
    });

    return {
      mode: 'oauth' as const,
      authUrl,
      state: pendingState,
    };
  }

  private async exchangeCodeForTokens(code: string) {
    const body = new URLSearchParams({
      code,
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: getYouTubeRedirectUri(),
      grant_type: 'authorization_code',
    });

    const response = await withRetry(() => axios.post<YouTubeOAuthResponse>('https://oauth2.googleapis.com/token', body.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    const data = response.data;
    if (!data.access_token) {
      throw new BadRequestError('YouTube OAuth failed');
    }

    const expiresIn = safeNumber(data.expires_in);
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      tokenExpiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      tokenType: data.token_type || 'Bearer',
      scope: data.scope || null,
    };
  }

  private async persistCurrentConnection(
    tx: Prisma.TransactionClient,
    connection: YouTubeConnectionWithAuth,
    authData: Prisma.SocialAudienceAuthConnectionUpdateManyMutationInput,
    sourceData: Prisma.SocialAudienceConnectionUpdateManyMutationInput,
    startedAt?: Date,
  ) {
    const auth = await tx.socialAudienceAuthConnection.updateMany({
      where: {
        id: connection.authConnectionId,
        status: { not: 'DISCONNECTED' },
        encryptedAccessToken: connection.authConnection.encryptedAccessToken,
        encryptedRefreshToken: connection.authConnection.encryptedRefreshToken,
      },
      data: authData,
    });
    if (!auth.count) throw new StaleYouTubeConnectionError();

    const source = await tx.socialAudienceConnection.updateMany({
      where: {
        id: connection.id,
        authConnectionId: connection.authConnectionId,
        status: { not: 'DISCONNECTED' },
        encryptedAccessToken: connection.encryptedAccessToken,
        encryptedRefreshToken: connection.encryptedRefreshToken,
        ...(startedAt ? { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: startedAt } }] } : {}),
      },
      data: sourceData,
    });
    if (!source.count) throw new StaleYouTubeConnectionError();
  }

  private async markReconnectRequired(connection: YouTubeConnectionWithAuth) {
    const data = { status: 'RECONNECT_REQUIRED' as const, reconnectRequiredAt: new Date() };
    try {
      await workspaceTransaction(connection.workspaceId, (tx) => this.persistCurrentConnection(tx, connection, data, data));
    } catch (error) {
      if (!(error instanceof StaleYouTubeConnectionError)) throw error;
    }
  }

  private async resolveAccessToken(connection: YouTubeConnectionWithAuth) {
    const accessToken = this.tokenEncryptionService.decrypt(connection.encryptedAccessToken)
      || this.tokenEncryptionService.decrypt(connection.authConnection.encryptedAccessToken);
    const expiresAt = connection.tokenExpiresAt || connection.authConnection.tokenExpiresAt;
    const expiresSoon = expiresAt && expiresAt.getTime() <= Date.now() + (5 * 60 * 1000);
    if (accessToken && !expiresSoon) return accessToken;

    const refreshToken = this.tokenEncryptionService.decrypt(connection.encryptedRefreshToken)
      || this.tokenEncryptionService.decrypt(connection.authConnection.encryptedRefreshToken);
    if (!refreshToken) return accessToken;

    const execution = await runWithSchedulerLock(`youtube-refresh:${connection.authConnectionId}`, async (signal) => {
      const body = new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      });
      const response = await withRetry(() => axios.post<YouTubeOAuthResponse>('https://oauth2.googleapis.com/token', body.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }));
      const refreshed = response.data.access_token;
      if (!refreshed) throw new BadRequestError('YouTube token refresh did not return an access token');

      const expiresIn = safeNumber(response.data.expires_in);
      const data = {
        tokenExpiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(refreshed),
        status: 'CONNECTED' as const,
        reconnectRequiredAt: null,
      };
      // For connections from before the identity was stored, or with the id of a channel in its place.
      const identity = readGoogleIdentity(connection.authConnection.externalUserId) ?? await fetchGoogleIdentity(refreshed);
      await workspaceTransaction(connection.workspaceId, async (tx) => {
        signal.throwIfAborted();
        await this.persistCurrentConnection(tx, connection, { ...data, externalUserId: identity }, data);
      });
      Object.assign(connection, data);
      Object.assign(connection.authConnection, data);
      return refreshed;
    });
    if (!execution.result) throw new StaleYouTubeConnectionError();
    return execution.result;
  }

  private async youtubeGet<T extends Record<string, unknown>>(accessToken: string, url: string, params?: Record<string, unknown>) {
    const response = await withRetry(() => axios.get<T>(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params,
    }));

    return response.data;
  }

  private async fetchGoogleProfile(accessToken: string) {
    try {
      return await this.youtubeGet<Record<string, unknown>>(accessToken, 'https://www.googleapis.com/oauth2/v3/userinfo');
    } catch (error) {
      logger.warn('youtube_profile_fetch_failed', { error });
      return null;
    }
  }

  private async listChannels(accessToken: string): Promise<YouTubeChannelInfo[]> {
    const channels: YouTubeChannelInfo[] = [];
    const seen = new Set<string>();
    let token: string | undefined;
    do {
      visitProviderPage(seen, token ?? '');
      const data = await this.youtubeGet<{ items?: unknown; nextPageToken?: unknown }>(
        accessToken, 'https://www.googleapis.com/youtube/v3/channels', {
          part: 'snippet,statistics,contentDetails',
          mine: true,
          maxResults: 50,
          ...(token ? { pageToken: token } : {}),
        },
      );
      for (const raw of requireProviderRows(data?.items)) {
        const channel = normalizeYouTubeChannel(raw);
        if (!channel) throw new Error('YouTube returned a channel without a valid id');
        channels.push(channel);
      }
      token = readProviderCursor(data.nextPageToken);
    } while (token);
    return channels;
  }

  private async fetchChannelInfo(accessToken: string, channelId: string): Promise<YouTubeChannelInfo | null> {
    const data = await this.youtubeGet<{ items?: Record<string, unknown>[] }>(accessToken, 'https://www.googleapis.com/youtube/v3/channels', {
      part: 'snippet,statistics,contentDetails',
      id: channelId,
      maxResults: 1,
    });

    const [channel] = Array.isArray(data.items) ? data.items : [];
    return channel ? normalizeYouTubeChannel(channel) : null;
  }

  private async fetchAnalyticsRows(accessToken: string, channelId: string, dateFrom: string, dateTo: string) {
    if (dateTo < dateFrom) {
      return [];
    }

    const data = await this.youtubeGet<Record<string, unknown>>(accessToken, 'https://youtubeanalytics.googleapis.com/v2/reports', {
      ids: `channel==${channelId}`,
      startDate: dateFrom,
      endDate: dateTo,
      metrics: 'subscribersGained,subscribersLost,views',
      dimensions: 'day',
      sort: 'day',
    });

    return parseYouTubeAnalyticsRows(data);
  }

  private async upsertYouTubeDailyMetric(input: {
    userId: string;
    workspaceId: string;
    connectionId: string;
    channelId: string;
    date: string;
    subscriberCount?: number | null;
    netNewAudience?: number | null;
    rawPayload?: Record<string, unknown> | null;
  }, tx: Prisma.TransactionClient) {
    const date = toUtcDate(input.date);
    const updateData: Prisma.SocialAudienceDailyMetricUncheckedUpdateInput = {
      socialAudienceConnectionId: input.connectionId,
      rawMetrics: toNullableJson(input.rawPayload || { source: 'youtube' }),
      rawPayload: toNullableJson(input.rawPayload || { source: 'youtube' }),
      syncedAt: new Date(),
      ...(input.subscriberCount !== undefined ? { audienceCountEndOfDay: input.subscriberCount } : {}),
      ...(input.netNewAudience !== undefined ? { netNewAudience: input.netNewAudience } : {}),
    };

    return tx.socialAudienceDailyMetric.upsert({
      where: {
        workspaceId_provider_externalAccountId_date: {
          workspaceId: input.workspaceId,
          provider: youtubeAudienceProviderDb,
          externalAccountId: input.channelId,
          date,
        },
      },
      update: updateData,
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        socialAudienceConnectionId: input.connectionId,
        provider: youtubeAudienceProviderDb,
        externalAccountId: input.channelId,
        date,
        audienceCountEndOfDay: input.subscriberCount ?? null,
        netNewAudience: input.netNewAudience ?? null,
        rawMetrics: toNullableJson(input.rawPayload || { source: 'youtube' }),
        rawPayload: toNullableJson(input.rawPayload || { source: 'youtube' }),
      },
    });
  }

  private async upsertChannelConnection(input: {
    userId: string;
    workspaceId: string;
    authConnectionId: string;
    accessToken: string;
    refreshToken: string | null;
    tokenExpiresAt: Date | null;
    channel: YouTubeChannelInfo;
    defaultSelected: boolean;
  }, tx: Prisma.TransactionClient) {
    const existing = await tx.socialAudienceConnection.findUnique({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId: input.workspaceId,
          provider: youtubeAudienceProviderDb,
          externalAccountId: input.channel.id,
        },
      },
    });
    const metadata = {
      ...readMetadata(existing?.metadata),
      sourceType: 'youtube_channel',
      customUrl: input.channel.customUrl,
      thumbnailUrl: input.channel.thumbnailUrl,
      subscriberCount: input.channel.subscriberCount,
      hiddenSubscriberCount: input.channel.hiddenSubscriberCount,
      viewCount: input.channel.viewCount,
      videoCount: input.channel.videoCount,
    };
    const connection = await tx.socialAudienceConnection.upsert({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId: input.workspaceId,
          provider: youtubeAudienceProviderDb,
          externalAccountId: input.channel.id,
        },
      },
      update: {
        authConnectionId: input.authConnectionId,
        externalAccountName: input.channel.title,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(input.accessToken),
        encryptedRefreshToken: this.tokenEncryptionService.encrypt(input.refreshToken),
        tokenExpiresAt: input.tokenExpiresAt,
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        metadata: toNullableJson(metadata),
      },
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        authConnectionId: input.authConnectionId,
        provider: youtubeAudienceProviderDb,
        externalAccountId: input.channel.id,
        externalAccountName: input.channel.title,
        encryptedAccessToken: this.tokenEncryptionService.encrypt(input.accessToken),
        encryptedRefreshToken: input.refreshToken ? this.tokenEncryptionService.encrypt(input.refreshToken) : null,
        tokenExpiresAt: input.tokenExpiresAt,
        isSelected: input.defaultSelected,
        status: 'CONNECTED',
        metadata: toNullableJson(metadata),
      },
    });

    await this.upsertYouTubeDailyMetric({
      userId: input.userId,
      workspaceId: input.workspaceId,
      connectionId: connection.id,
      channelId: input.channel.id,
      date: toDateString(new Date()),
      subscriberCount: input.channel.subscriberCount,
      rawPayload: { source: 'youtube_channel_discovery', channel: input.channel.rawPayload },
    }, tx);

    return connection;
  }

  async completeConnection(scope: AdPulseTenantScope, code: string, state: string) {
    const { userId, workspaceId } = scope;
    if (!this.isConfigured()) throw new BadRequestError('YouTube audience connections are not configured');
    const where = { workspaceId_provider: { workspaceId, provider: YOUTUBE_AUTH_PROVIDER } };
    const attempt = randomUUID();
    const previous = await workspaceTransaction(workspaceId, async (tx) => {
      const current = await tx.socialAudienceAuthConnection.findUnique({ where });
      const metadata = { ...readMetadata(current?.metadata) };
      if (!current || !matchesOAuthState(metadata.pendingState, state)) {
        throw new BadRequestError('Invalid YouTube connection state');
      }
      delete metadata.pendingState;
      await tx.socialAudienceAuthConnection.update({
        where: { id: current.id },
        data: { metadata: toNullableJson({ ...metadata, pendingConnectionAttempt: attempt }) },
      });
      return current;
    });

    const youtubeAuth = await this.exchangeCodeForTokens(code);
    const [profile, channels] = await Promise.all([
      this.fetchGoogleProfile(youtubeAuth.accessToken),
      this.listChannels(youtubeAuth.accessToken),
    ]);
    const externalUserId = readGoogleIdentity(profile?.sub);
    await workspaceTransaction(workspaceId, async (tx) => {
      await holdGoogleGrant(tx, 'youtube', externalUserId);
      const persistedRefreshToken = youtubeAuth.refreshToken
        || this.tokenEncryptionService.decrypt(previous.encryptedRefreshToken)
        || null;
      const updated = await tx.socialAudienceAuthConnection.updateMany({
        where: { id: previous.id, metadata: { path: ['pendingConnectionAttempt'], equals: attempt } },
        data: {
          externalUserId,
          encryptedAccessToken: this.tokenEncryptionService.encrypt(youtubeAuth.accessToken),
          encryptedRefreshToken: this.tokenEncryptionService.encrypt(persistedRefreshToken),
          tokenExpiresAt: youtubeAuth.tokenExpiresAt,
          status: 'CONNECTED',
          reconnectRequiredAt: null,
          metadata: toNullableJson(buildCompletedAuthMetadata(previous.metadata, profile, youtubeAuth.scope)),
        },
      });
      if (!updated.count) throw new BadRequestError('The YouTube connection changed while authorization was in progress');

      await tx.socialAudienceConnection.updateMany({
        where: { authConnectionId: previous.id, provider: youtubeAudienceProviderDb, externalAccountId: { notIn: channels.map((channel) => channel.id) } },
        data: { status: 'DISCONNECTED', isSelected: false, encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null },
      });
      for (const channel of channels) {
        await this.upsertChannelConnection({
          userId, workspaceId, authConnectionId: previous.id, accessToken: youtubeAuth.accessToken,
          refreshToken: persistedRefreshToken, tokenExpiresAt: youtubeAuth.tokenExpiresAt, channel, defaultSelected: true,
        }, tx);
      }
    });

    try {
      const result = await this.syncSelectedSources(scope, 30);
      logger.info('youtube_audience_connection_initial_sync_completed', {
        userId,
        workspaceId,
        syncedSourceCount: result.syncedSourceCount,
        syncedDays: result.syncedDays,
        dateFrom: result.dateFrom,
        dateTo: result.dateTo,
      });
    } catch (error) {
      logger.warn('youtube_audience_connection_initial_sync_failed', {
        userId,
        workspaceId,
        error,
      });
    }

    return getAudienceOverview(scope);
  }

  async selectSources(scope: AdPulseTenantScope, connectionIds: string[]) {
    const { userId, workspaceId } = scope;
    await workspaceTransaction(workspaceId, async (tx) => {
      const existingRows = await tx.socialAudienceConnection.findMany({
        where: {
          userId,
          workspaceId,
          provider: youtubeAudienceProviderDb,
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
        throw new BadRequestError('One or more selected YouTube channels are no longer available');
      }

      await tx.socialAudienceConnection.updateMany({
        where: { userId, workspaceId, provider: youtubeAudienceProviderDb },
        data: { isSelected: false },
      });
      if (connectionIds.length) {
        await tx.socialAudienceConnection.updateMany({
          where: { userId, workspaceId, provider: youtubeAudienceProviderDb, id: { in: connectionIds } },
          data: { isSelected: true },
        });
      }
    });

    return getAudienceOverview(scope);
  }

  async syncSelectedSources(scope: AdPulseTenantScope, days: 30 | 90 = 30) {
    if (!isYouTubeEnabled()) throw new BadRequestError('YouTube is turned off on this installation');
    const { userId, workspaceId } = scope;
    const connections = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: youtubeAudienceProviderDb,
        isSelected: true,
        status: {
          not: 'DISCONNECTED',
        },
      },
      include: { authConnection: true },
    });

    if (connections.length === 0) {
      throw new BadRequestError('Select at least one YouTube channel before syncing');
    }

    const today = toDateString(new Date());
    const dateFrom = shiftDateString(today, -days);
    const analyticsDateTo = shiftDateString(today, -1);
    let syncedDays = 0;

    for (const connection of connections) {
      try {
        const startedAt = new Date();
        const accessToken = await this.resolveAccessToken(connection);
        if (!accessToken) {
          await this.markReconnectRequired(connection);
          continue;
        }

        const [channelInfo, analyticsRows] = await Promise.all([
          this.fetchChannelInfo(accessToken, connection.externalAccountId),
          this.fetchAnalyticsRows(accessToken, connection.externalAccountId, dateFrom, analyticsDateTo),
        ]);
        if (!channelInfo) {
          await this.markReconnectRequired(connection);
          continue;
        }

        await workspaceTransaction(connection.workspaceId, async (tx) => {
          const synced = { status: 'CONNECTED' as const, lastSyncedAt: startedAt, reconnectRequiredAt: null };
          await this.persistCurrentConnection(tx, connection, synced, {
            ...synced,
            externalAccountName: channelInfo.title,
            metadata: toNullableJson({
              ...readMetadata(connection.metadata),
              customUrl: channelInfo.customUrl,
              thumbnailUrl: channelInfo.thumbnailUrl,
              subscriberCount: channelInfo.subscriberCount,
              hiddenSubscriberCount: channelInfo.hiddenSubscriberCount,
              viewCount: channelInfo.viewCount,
              videoCount: channelInfo.videoCount,
            }),
          }, startedAt);
          const metric = {
            userId,
            workspaceId: requireStoredWorkspaceId(connection.workspaceId),
            connectionId: connection.id,
            channelId: connection.externalAccountId,
          };
          await this.upsertYouTubeDailyMetric({
            ...metric, date: today, subscriberCount: channelInfo.subscriberCount,
            rawPayload: { source: 'manual_youtube_sync', channel: channelInfo.rawPayload },
          }, tx);
          for (const row of analyticsRows) {
            await this.upsertYouTubeDailyMetric({
              ...metric, date: row.date, netNewAudience: row.subscribersGained - row.subscribersLost,
              rawPayload: {
                source: 'youtube_analytics',
                subscribersGained: row.subscribersGained,
                subscribersLost: row.subscribersLost,
                views: row.views,
                analytics: row.rawPayload,
              },
            }, tx);
          }
        });
        syncedDays += analyticsRows.length + (channelInfo.subscriberCount !== null ? 1 : 0);
      } catch (error) {
        if (isReconnectRequiredError(error)) {
          await this.markReconnectRequired(connection);
        }
        logger.warn('youtube_audience_sync_failed', {
          userId,
          connectionId: connection.id,
          channelId: connection.externalAccountId,
          error,
        });
      }
    }

    return {
      ...(await getAudienceProviderStatus(scope, 'youtube')),
      dateFrom,
      dateTo: today,
      syncedSourceCount: connections.length,
      syncedDays,
    };
  }

  async disconnect(scope: AdPulseTenantScope) {
    const { userId, workspaceId } = scope;
    await disconnectProviderAccess(workspaceId, 'youtube', async (tx) => {
      await tx.socialAudienceConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: youtubeAudienceProviderDb,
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
          provider: YOUTUBE_AUTH_PROVIDER,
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
}

export const youtubeAudienceService = new YouTubeAudienceService();
