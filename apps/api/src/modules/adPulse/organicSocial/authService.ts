import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { disconnectProviderAccess } from '../lifecycle/providerDisconnect';
import { storeOAuthState, matchesOAuthState, publicOAuthError } from '../../../utils/oauthState';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { ProviderConfigurationError } from '../providers';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  getOrganicSocialProviderLabel,
  organicSocialProviderSlugs,
  organicSocialReadOnlyScopes,
  type OrganicSocialConnectionItemResponse,
  type OrganicSocialConnectionsOverviewResponse,
  type OrganicSocialConnectionStatus,
  type OrganicSocialProviderSlug,
  type OrganicSocialProviderStatusResponse,
} from './organicSocialTypes';
import { socialAudienceProviderDbToSlug } from '../socialAudienceTypes';
import { assertAllowedRedirectUri, getIntegrationsPageUrl, getPublicBaseUrl } from '../providers/oauthUrls';
import { safeNumber, withRetry } from '../socialAudience/shared';
import { redactOrganicSocialTokenPayload } from './tokenPayloadRedaction';

type OrganicAuthRow = {
  id: string;
  provider: string;
  externalUserId: string | null;
  encryptedAccessToken: string | null;
  encryptedRefreshToken: string | null;
  tokenExpiresAt: Date | null;
  scopes: Prisma.JsonValue | null;
  status: OrganicSocialConnectionStatus;
  lastSyncedAt: Date | null;
  reconnectRequiredAt: Date | null;
  metadata: Prisma.JsonValue | null;
};

type OrganicConnectionRow = {
  id: string;
  provider: string;
  externalAccountId: string;
  externalAccountName: string;
  status: OrganicSocialConnectionStatus;
  authStatus: OrganicSocialConnectionStatus;
  lastSyncedAt: Date | null;
  metadata: Prisma.JsonValue | null;
};

type MetaOrganicConnectionRow = {
  id: string;
  provider: string;
  externalAccountId: string;
  externalAccountName: string;
  status: OrganicSocialConnectionStatus;
  authStatus: OrganicSocialConnectionStatus;
  metadata: Prisma.JsonValue | null;
};

type LatestOrganicSyncRow = {
  provider: string;
  externalAccountId: string;
  lastSyncedAt: Date | null;
};

type TokenExchangeResult = {
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: Date | null;
  scope: string | null;
  tokenType: string | null;
  rawPayload: Record<string, unknown>;
};

type OrganicProfile = {
  id: string;
  name: string;
  username?: string | null;
  rawPayload: Record<string, unknown>;
};

type DirectOrganicSocialProviderSlug = Extract<OrganicSocialProviderSlug, 'x' | 'threads' | 'reddit'>;

const ORGANIC_SOCIAL_REDIRECT_ERROR = 'Organic social redirect URI is not allowed';
const ORGANIC_SOCIAL_FRONTEND_URL_ERROR = 'Organic social frontend URL is not configured correctly';
const META_MANAGED_ORGANIC_PROVIDER_ERROR = 'Use the Meta audience connection for Facebook Page and Instagram organic social access';
const callbackBasePath = '/api/ad-pulse/integrations/organic-social';

function readEnv(...keys: string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) {
      return value;
    }
  }

  return '';
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readMetadata(value: unknown): Record<string, unknown> {
  return readRecord(value) || {};
}

function normalizeOptionalText(value: unknown, maxLength = 255) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function jsonParam(value: unknown) {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function readStringArrayJson(value: Prisma.JsonValue | null) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function toIso(value: Date | null) {
  return value ? value.toISOString() : null;
}

function readUsernameFromMetadata(metadata: unknown) {
  const username = normalizeOptionalText(readRecord(metadata)?.username);
  return username ? username.replace(/^@+/, '') || null : null;
}

function buildCodeVerifier() {
  return randomBytes(32).toString('base64url');
}

function buildCodeChallenge(codeVerifier: string) {
  return createHash('sha256').update(codeVerifier).digest('base64url');
}

function buildBasicAuthHeader(clientId: string, clientSecret: string) {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

function assertProvider(value: string): OrganicSocialProviderSlug {
  if ((organicSocialProviderSlugs as readonly string[]).includes(value)) {
    return value as OrganicSocialProviderSlug;
  }

  throw new BadRequestError('Unsupported organic social provider');
}

function assertDirectOAuthProvider(value: string): DirectOrganicSocialProviderSlug {
  const provider = assertProvider(value);
  if (provider === 'facebook_page' || provider === 'instagram') {
    throw new BadRequestError(META_MANAGED_ORGANIC_PROVIDER_ERROR);
  }

  return provider;
}

export class OrganicSocialAuthService {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  private get threadsGraphVersion() {
    return readEnv('AD_PULSE_THREADS_ORGANIC_API_VERSION', 'AD_PULSE_THREADS_API_VERSION') || 'v1.0';
  }

  private get redditUserAgent() {
    return readEnv('AD_PULSE_REDDIT_ORGANIC_USER_AGENT', 'AD_PULSE_REDDIT_USER_AGENT') || 'ad-pulse-organic-social/1.0';
  }

  private get metaClientId() {
    return readEnv('AD_PULSE_META_AUDIENCE_APP_ID', 'AD_PULSE_META_APP_ID', 'FACEBOOK_APP_ID');
  }

  private get metaClientSecret() {
    return readEnv('AD_PULSE_META_AUDIENCE_APP_SECRET', 'AD_PULSE_META_APP_SECRET', 'FACEBOOK_APP_SECRET');
  }

  private getClientId(provider: OrganicSocialProviderSlug) {
    switch (provider) {
      case 'x':
        return readEnv('AD_PULSE_X_ORGANIC_CLIENT_ID', 'X_CLIENT_ID', 'TWITTER_CLIENT_ID');
      case 'threads':
        return readEnv('AD_PULSE_THREADS_ORGANIC_CLIENT_ID', 'AD_PULSE_THREADS_APP_ID', 'THREADS_CLIENT_ID');
      case 'reddit':
        return readEnv('AD_PULSE_REDDIT_ORGANIC_CLIENT_ID', 'REDDIT_ORGANIC_CLIENT_ID');
      default:
        return '';
    }
  }

  private getClientSecret(provider: OrganicSocialProviderSlug) {
    switch (provider) {
      case 'x':
        return readEnv('AD_PULSE_X_ORGANIC_CLIENT_SECRET', 'X_CLIENT_SECRET', 'TWITTER_CLIENT_SECRET');
      case 'threads':
        return readEnv('AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET', 'AD_PULSE_THREADS_APP_SECRET', 'THREADS_CLIENT_SECRET');
      case 'reddit':
        return readEnv('AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET', 'REDDIT_ORGANIC_CLIENT_SECRET');
      default:
        return '';
    }
  }

  private getRedirectUri(provider: OrganicSocialProviderSlug) {
    const configured = provider === 'x'
      ? readEnv('AD_PULSE_X_ORGANIC_REDIRECT_URI', 'X_REDIRECT_URI', 'TWITTER_REDIRECT_URI')
      : provider === 'threads'
        ? readEnv('AD_PULSE_THREADS_ORGANIC_REDIRECT_URI', 'THREADS_REDIRECT_URI')
        : readEnv('AD_PULSE_REDDIT_ORGANIC_REDIRECT_URI', 'REDDIT_ORGANIC_REDIRECT_URI');

    return configured || `${getPublicBaseUrl()}${callbackBasePath}/${provider}/callback`;
  }

  isConfigured(provider: OrganicSocialProviderSlug) {
    if (provider === 'facebook_page' || provider === 'instagram') {
      return Boolean(this.metaClientId && this.metaClientSecret);
    }

    const clientId = this.getClientId(provider);
    const clientSecret = this.getClientSecret(provider);
    return provider === 'x' ? Boolean(clientId) : Boolean(clientId && clientSecret);
  }

  buildCallbackRedirectUrl(providerValue: string, query: {
    code?: string | null;
    state?: string | null;
    error?: string | null;
    error_description?: string | null;
  }) {
    const provider = assertDirectOAuthProvider(providerValue);
    const params = new URLSearchParams({ organicSocialProvider: provider });
    if (query.code) {
      params.set('code', query.code);
    }
    if (query.state) {
      params.set('state', query.state);
    }
    const error = query.error_description || query.error;
    if (error) {
      params.set('organicSocialAuthError', publicOAuthError(query.error || error));
    }

    return `${getIntegrationsPageUrl(ORGANIC_SOCIAL_FRONTEND_URL_ERROR)}?${params.toString()}`;
  }

  private buildAuthorizationUrl(provider: DirectOrganicSocialProviderSlug, state: string, codeVerifier?: string | null) {
    if (!this.isConfigured(provider)) {
      throw new ProviderConfigurationError(`${getOrganicSocialProviderLabel(provider)} organic social connections are not configured`);
    }
    assertAllowedRedirectUri(this.getRedirectUri(provider), `${callbackBasePath}/${provider}/callback`, ORGANIC_SOCIAL_REDIRECT_ERROR);

    const clientId = this.getClientId(provider);
    const redirectUri = this.getRedirectUri(provider);
    const scopes = organicSocialReadOnlyScopes[provider];

    if (provider === 'x') {
      if (!codeVerifier) {
        throw new ProviderConfigurationError('X OAuth code verifier was not generated');
      }
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: scopes.join(' '),
        state,
        code_challenge: buildCodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
      });
      return `https://x.com/i/oauth2/authorize?${params.toString()}`;
    }

    if (provider === 'threads') {
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: scopes.join(','),
        state,
      });
      return `https://threads.net/oauth/authorize?${params.toString()}`;
    }

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      state,
      redirect_uri: redirectUri,
      duration: 'permanent',
      scope: scopes.join(' '),
    });
    return `https://www.reddit.com/api/v1/authorize?${params.toString()}`;
  }

  private async findAuthConnection(scope: AdPulseTenantScope, provider: OrganicSocialProviderSlug, tx: Prisma.TransactionClient) {
    const { userId, workspaceId } = scope;
    const rows = await tx.$queryRaw<OrganicAuthRow[]>(Prisma.sql`
      SELECT "id", "provider", "externalUserId", "encryptedAccessToken", "encryptedRefreshToken", "tokenExpiresAt", "scopes", "status", "lastSyncedAt", "reconnectRequiredAt", "metadata"
      FROM "OrganicSocialAuthConnection"
      WHERE "userId" = ${userId} AND "workspaceId" = ${workspaceId} AND "provider" = ${provider}
      LIMIT 1
    `);
    return rows[0] || null;
  }

  async startConnection(scope: AdPulseTenantScope, providerValue: string) {
    const { userId, workspaceId } = scope;
    const provider = assertDirectOAuthProvider(providerValue);

    const pendingState = randomUUID();
    const codeVerifier = provider === 'x' ? buildCodeVerifier() : null;
    const authUrl = this.buildAuthorizationUrl(provider, pendingState, codeVerifier);
    const metadata = {
      pendingState: storeOAuthState(pendingState),
      encryptedCodeVerifier: codeVerifier ? this.tokenEncryptionService.encrypt(codeVerifier) : null,
    };

    await workspaceTransaction(workspaceId, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "OrganicSocialAuthConnection" ("id", "userId", "workspaceId", "provider", "status", "scopes", "metadata", "updatedAt")
        VALUES (${randomUUID()}, ${userId}, ${workspaceId}, ${provider}, ${'DISCONNECTED'}::"PlatformConnectionStatus", ${jsonParam(organicSocialReadOnlyScopes[provider])}::jsonb, ${jsonParam(metadata)}::jsonb, now())
        ON CONFLICT ("workspaceId", "provider") DO UPDATE SET
          "scopes" = EXCLUDED."scopes",
          "metadata" = (COALESCE("OrganicSocialAuthConnection"."metadata", '{}'::jsonb) - 'pendingConnectionAttempt' - 'codeVerifier') || EXCLUDED."metadata",
          "updatedAt" = now()
      `;
    });

    return {
      mode: 'oauth' as const,
      authUrl,
      state: pendingState,
    };
  }

  private async exchangeXCode(code: string, codeVerifier: string): Promise<TokenExchangeResult> {
    const clientId = this.getClientId('x');
    const clientSecret = this.getClientSecret('x');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.getRedirectUri('x'),
      code_verifier: codeVerifier,
    });
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (clientSecret) {
      headers.Authorization = buildBasicAuthHeader(clientId, clientSecret);
    } else {
      body.set('client_id', clientId);
    }
    const response = await withRetry(() => axios.post('https://api.x.com/2/oauth2/token', body.toString(), { headers }));
    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : null,
      refreshToken: typeof response.data?.refresh_token === 'string' ? response.data.refresh_token : null,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      scope: typeof response.data?.scope === 'string' ? response.data.scope : null,
      tokenType: typeof response.data?.token_type === 'string' ? response.data.token_type : null,
      rawPayload: readRecord(response.data) || {},
    };
  }

  private async exchangeThreadsCode(code: string): Promise<TokenExchangeResult> {
    const body = new URLSearchParams({
      client_id: this.getClientId('threads'),
      client_secret: this.getClientSecret('threads'),
      grant_type: 'authorization_code',
      redirect_uri: this.getRedirectUri('threads'),
      code,
    });
    const response = await withRetry(() => axios.post('https://graph.threads.net/oauth/access_token', body.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    const shortLivedToken = typeof response.data?.access_token === 'string' ? response.data.access_token : null;
    if (!shortLivedToken) {
      return {
        accessToken: null,
        refreshToken: null,
        expiresAt: null,
        scope: typeof response.data?.scope === 'string' ? response.data.scope : null,
        tokenType: typeof response.data?.token_type === 'string' ? response.data.token_type : null,
        rawPayload: readRecord(response.data) || {},
      };
    }

    const longLivedResponse = await withRetry(() => axios.get('https://graph.threads.net/access_token', {
      params: {
        grant_type: 'th_exchange_token',
        client_secret: this.getClientSecret('threads'),
        access_token: shortLivedToken,
      },
    }));
    const expiresIn = safeNumber(longLivedResponse.data?.expires_in || response.data?.expires_in);

    return {
      accessToken: typeof longLivedResponse.data?.access_token === 'string' ? longLivedResponse.data.access_token : shortLivedToken,
      refreshToken: null,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      scope: typeof response.data?.scope === 'string' ? response.data.scope : null,
      tokenType: typeof longLivedResponse.data?.token_type === 'string' ? longLivedResponse.data.token_type : typeof response.data?.token_type === 'string' ? response.data.token_type : null,
      rawPayload: {
        shortLived: readRecord(response.data) || {},
        longLived: readRecord(longLivedResponse.data) || {},
      },
    };
  }

  private async exchangeRedditCode(code: string): Promise<TokenExchangeResult> {
    const response = await withRetry(() => axios.post('https://www.reddit.com/api/v1/access_token', new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.getRedirectUri('reddit'),
    }).toString(), {
      auth: {
        username: this.getClientId('reddit'),
        password: this.getClientSecret('reddit'),
      },
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': this.redditUserAgent,
      },
    }));
    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : null,
      refreshToken: typeof response.data?.refresh_token === 'string' ? response.data.refresh_token : null,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      scope: typeof response.data?.scope === 'string' ? response.data.scope : null,
      tokenType: typeof response.data?.token_type === 'string' ? response.data.token_type : null,
      rawPayload: readRecord(response.data) || {},
    };
  }

  private async exchangeCode(provider: DirectOrganicSocialProviderSlug, code: string, metadata: Record<string, unknown>) {
    switch (provider) {
      case 'x': {
        const encryptedCodeVerifier = normalizeOptionalText(metadata.encryptedCodeVerifier, 500);
        const codeVerifier = encryptedCodeVerifier
          ? this.tokenEncryptionService.decrypt(encryptedCodeVerifier)
          : normalizeOptionalText(metadata.codeVerifier, 500);
        if (!codeVerifier) {
          throw new BadRequestError('X OAuth code verifier is missing. Start the connection again.');
        }
        return this.exchangeXCode(code, codeVerifier);
      }
      case 'threads':
        return this.exchangeThreadsCode(code);
      case 'reddit':
        return this.exchangeRedditCode(code);
      default:
        throw new BadRequestError('Unsupported organic social token exchange provider');
    }
  }

  private async fetchXProfile(accessToken: string): Promise<OrganicProfile> {
    const response = await withRetry(() => axios.get('https://api.x.com/2/users/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: { 'user.fields': 'id,name,username,profile_image_url,public_metrics' },
    }));
    const data = readRecord(response.data?.data) || {};
    const id = normalizeOptionalText(data.id);
    if (!id) {
      throw new BadRequestError('X did not return a user id');
    }

    const username = normalizeOptionalText(data.username);
    return {
      id,
      username,
      name: normalizeOptionalText(data.name) || username || id,
      rawPayload: readRecord(response.data) || {},
    };
  }

  private async fetchThreadsProfile(accessToken: string): Promise<OrganicProfile> {
    const response = await withRetry(() => axios.get(`https://graph.threads.net/${this.threadsGraphVersion}/me`, {
      params: {
        access_token: accessToken,
        fields: 'id,username,name,threads_profile_picture_url',
      },
    }));
    const data = readRecord(response.data) || {};
    const id = normalizeOptionalText(data.id);
    if (!id) {
      throw new BadRequestError('Threads did not return a user id');
    }

    const username = normalizeOptionalText(data.username);
    return {
      id,
      username,
      name: normalizeOptionalText(data.name) || username || id,
      rawPayload: data,
    };
  }

  private async fetchRedditProfile(accessToken: string): Promise<OrganicProfile> {
    const response = await withRetry(() => axios.get('https://oauth.reddit.com/api/v1/me', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'User-Agent': this.redditUserAgent,
      },
    }));
    const data = readRecord(response.data) || {};
    const id = normalizeOptionalText(data.id) || normalizeOptionalText(data.name);
    if (!id) {
      throw new BadRequestError('Reddit did not return a user id');
    }

    const username = normalizeOptionalText(data.name);
    return {
      id,
      username,
      name: username || id,
      rawPayload: data,
    };
  }

  private async fetchProfile(provider: DirectOrganicSocialProviderSlug, accessToken: string) {
    switch (provider) {
      case 'x':
        return this.fetchXProfile(accessToken);
      case 'threads':
        return this.fetchThreadsProfile(accessToken);
      case 'reddit':
        return this.fetchRedditProfile(accessToken);
      default:
        throw new BadRequestError('Unsupported organic social profile provider');
    }
  }

  private async upsertCompletedConnection(input: {
    userId: string;
    workspaceId: string;
    provider: DirectOrganicSocialProviderSlug;
    tokens: TokenExchangeResult;
    profile: OrganicProfile;
    attempt: string;
    authId: string;
  }) {
    const encryptedAccessToken = this.tokenEncryptionService.encrypt(input.tokens.accessToken);
    const encryptedRefreshToken = this.tokenEncryptionService.encrypt(input.tokens.refreshToken);
    const tokenStoredAt = new Date().toISOString();
    const connectionId = randomUUID();

    const connectionMetadata = {
      source: 'organic_social_oauth',
      tokenStoredAt,
      username: input.profile.username || null,
      profile: input.profile.rawPayload,
    };

    await workspaceTransaction(input.workspaceId, async (tx) => {
      const authMetadata = {
        source: 'organic_social_oauth',
        tokenStoredAt,
        tokenType: input.tokens.tokenType,
        scope: input.tokens.scope,
        profile: input.profile.rawPayload,
        tokenPayload: redactOrganicSocialTokenPayload(input.tokens.rawPayload),
      };
      const authRows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "OrganicSocialAuthConnection"
        SET "externalUserId" = ${input.profile.id},
            "encryptedAccessToken" = ${encryptedAccessToken},
            "encryptedRefreshToken" = ${encryptedRefreshToken},
            "tokenExpiresAt" = ${input.tokens.expiresAt},
            "scopes" = ${jsonParam(organicSocialReadOnlyScopes[input.provider])}::jsonb,
            "status" = 'CONNECTED',
            "reconnectRequiredAt" = NULL,
            "metadata" = (COALESCE("metadata", '{}'::jsonb) - 'pendingConnectionAttempt' - 'codeVerifier' - 'encryptedCodeVerifier')
              || ${jsonParam(authMetadata)}::jsonb,
            "updatedAt" = now()
        WHERE id = ${input.authId} AND "metadata"->>'pendingConnectionAttempt' = ${input.attempt}
        RETURNING id
      `);
      const storedAuthId = authRows[0]?.id;
      if (!storedAuthId) throw new BadRequestError('The organic social connection changed while authorization was in progress');

      await tx.$executeRaw`
        UPDATE "OrganicSocialConnection"
        SET "encryptedAccessToken" = NULL,
            "encryptedRefreshToken" = NULL,
            "tokenExpiresAt" = NULL,
            "status" = ${'DISCONNECTED'}::"PlatformConnectionStatus",
            "lastSyncedAt" = NULL,
            "reconnectRequiredAt" = NULL,
            "updatedAt" = now()
        WHERE "userId" = ${input.userId}
          AND "workspaceId" = ${input.workspaceId}
          AND "provider" = ${input.provider}
          AND "externalAccountId" <> ${input.profile.id}
      `;

      await tx.$executeRaw`
        INSERT INTO "OrganicSocialConnection" (
          "id", "userId", "workspaceId", "authConnectionId", "provider", "externalAccountId", "externalAccountName", "encryptedAccessToken", "encryptedRefreshToken", "tokenExpiresAt", "scopes", "status", "reconnectRequiredAt", "metadata", "updatedAt"
        ) VALUES (
          ${connectionId}, ${input.userId}, ${input.workspaceId}, ${storedAuthId}, ${input.provider}, ${input.profile.id}, ${input.profile.name}, ${encryptedAccessToken}, ${encryptedRefreshToken}, ${input.tokens.expiresAt},
          ${jsonParam(organicSocialReadOnlyScopes[input.provider])}::jsonb, ${'CONNECTED'}::"PlatformConnectionStatus", NULL, ${jsonParam(connectionMetadata)}::jsonb, now()
        )
        ON CONFLICT ("workspaceId", "provider", "externalAccountId") DO UPDATE SET
          "authConnectionId" = EXCLUDED."authConnectionId",
          "externalAccountName" = EXCLUDED."externalAccountName",
          "encryptedAccessToken" = EXCLUDED."encryptedAccessToken",
          "encryptedRefreshToken" = EXCLUDED."encryptedRefreshToken",
          "tokenExpiresAt" = EXCLUDED."tokenExpiresAt",
          "scopes" = EXCLUDED."scopes",
          "status" = EXCLUDED."status",
          "reconnectRequiredAt" = NULL,
          "metadata" = EXCLUDED."metadata",
          "updatedAt" = now()
      `;
    });
  }

  async completeConnection(scope: AdPulseTenantScope, providerValue: string, code: string, state: string) {
    const { userId, workspaceId } = scope;
    const provider = assertDirectOAuthProvider(providerValue);
    if (!code || !state) {
      throw new BadRequestError('Organic social OAuth code and state are required');
    }

    const attempt = randomUUID();
    const { metadata, authId } = await workspaceTransaction(workspaceId, async (tx) => {
      const auth = await this.findAuthConnection(scope, provider, tx);
      const current = readMetadata(auth?.metadata);
      if (!auth || !matchesOAuthState(current.pendingState, state)) {
        throw new BadRequestError('Invalid organic social connection state');
      }
      await tx.$executeRaw`
        UPDATE "OrganicSocialAuthConnection"
        SET "metadata" = (COALESCE("metadata", '{}'::jsonb) - 'pendingState')
          || ${jsonParam({ pendingConnectionAttempt: attempt })}::jsonb, "updatedAt" = now()
        WHERE id = ${auth.id}
      `;
      return { metadata: current, authId: auth.id };
    });

    try {
      const tokens = await this.exchangeCode(provider, code, metadata);
      if (!tokens.accessToken) {
        throw new BadRequestError(`${getOrganicSocialProviderLabel(provider)} did not return an access token`);
      }
      const profile = await this.fetchProfile(provider, tokens.accessToken);
      await this.upsertCompletedConnection({ userId, workspaceId, provider, tokens, profile, attempt, authId });

      try {
        const { organicSocialSyncService } = await import('./syncService');
        const result = await organicSocialSyncService.syncProvider(scope, provider, 30);
        logger.info('organic_social_connection_initial_sync_completed', {
          userId,
          workspaceId,
          provider,
          syncedAccountCount: result.syncedAccountCount,
          syncedDays: result.syncedDays,
          failedAccountCount: result.failedAccountCount,
          dateFrom: result.dateFrom,
          dateTo: result.dateTo,
        });
      } catch (syncError) {
        logger.warn('organic_social_connection_initial_sync_failed', {
          userId,
          workspaceId,
          provider,
          error: syncError,
        });
      }
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new BadRequestError('Organic social OAuth exchange failed. Reconnect the provider and try again.');
      }

      throw error;
    }

    return this.getOverview(scope);
  }

  async disconnectProvider(scope: AdPulseTenantScope, providerValue: string) {
    const { userId, workspaceId } = scope;
    const provider = assertDirectOAuthProvider(providerValue);

    await disconnectProviderAccess(workspaceId, provider, async (tx) => {
      await tx.$executeRaw`
        UPDATE "OrganicSocialAuthConnection"
        SET "encryptedAccessToken" = NULL,
            "encryptedRefreshToken" = NULL,
            "tokenExpiresAt" = NULL,
            "status" = ${'DISCONNECTED'}::"PlatformConnectionStatus",
            "lastSyncedAt" = NULL,
            "reconnectRequiredAt" = NULL,
            "metadata" = CASE
              WHEN "metadata" IS NULL THEN NULL
              ELSE "metadata" - 'pendingState' - 'pendingConnectionAttempt' - 'codeVerifier' - 'encryptedCodeVerifier'
            END,
            "updatedAt" = now()
        WHERE "userId" = ${userId} AND "workspaceId" = ${workspaceId} AND "provider" = ${provider}
      `;
      await tx.$executeRaw`
        UPDATE "OrganicSocialConnection"
        SET "encryptedAccessToken" = NULL,
            "encryptedRefreshToken" = NULL,
            "tokenExpiresAt" = NULL,
            "status" = ${'DISCONNECTED'}::"PlatformConnectionStatus",
            "lastSyncedAt" = NULL,
            "reconnectRequiredAt" = NULL,
            "updatedAt" = now()
        WHERE "userId" = ${userId} AND "workspaceId" = ${workspaceId} AND "provider" = ${provider}
      `;
    });

    return this.getOverview(scope);
  }

  async getOverview(scope: AdPulseTenantScope): Promise<OrganicSocialConnectionsOverviewResponse> {
    const { userId, workspaceId } = scope;
    const [authRows, connectionRows, metaConnectionRows, latestSyncRows] = await Promise.all([
      prisma.$queryRaw<OrganicAuthRow[]>(Prisma.sql`
        SELECT "id", "provider", "externalUserId", "encryptedAccessToken", "encryptedRefreshToken", "tokenExpiresAt", "scopes", "status", "lastSyncedAt", "reconnectRequiredAt", "metadata"
        FROM "OrganicSocialAuthConnection"
        WHERE "userId" = ${userId} AND "workspaceId" = ${workspaceId}
      `),
      prisma.$queryRaw<OrganicConnectionRow[]>(Prisma.sql`
        SELECT c."id", c."provider", c."externalAccountId", c."externalAccountName", c."status", a."status" AS "authStatus", c."lastSyncedAt", c."metadata"
        FROM "OrganicSocialConnection" c
        JOIN "OrganicSocialAuthConnection" a ON a."id" = c."authConnectionId"
        WHERE c."userId" = ${userId}
          AND c."workspaceId" = ${workspaceId}
          AND c."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."externalUserId" = c."externalAccountId"
        ORDER BY c."provider" ASC, c."externalAccountName" ASC
      `),
      prisma.$queryRaw<MetaOrganicConnectionRow[]>(Prisma.sql`
        SELECT
          c."id",
          c."provider"::text AS "provider",
          c."externalAccountId",
          c."externalAccountName",
          c."status",
          a."status" AS "authStatus",
          c."metadata"
        FROM "SocialAudienceConnection" c
        JOIN "SocialAudienceAuthConnection" a ON a."id" = c."authConnectionId"
        WHERE c."userId" = ${userId}
          AND c."workspaceId" = ${workspaceId}
          AND c."provider"::text IN (${Prisma.join(['FACEBOOK_PAGE', 'INSTAGRAM'])})
          AND c."isSelected" = TRUE
          AND c."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
          AND a."status" <> ${'DISCONNECTED'}::"PlatformConnectionStatus"
        ORDER BY c."provider" ASC, c."externalAccountName" ASC
      `),
      prisma.$queryRaw<LatestOrganicSyncRow[]>(Prisma.sql`
        SELECT "provider", "externalAccountId", MAX("syncedAt") AS "lastSyncedAt"
        FROM "OrganicSocialDailyMetric"
        WHERE "userId" = ${userId} AND "workspaceId" = ${workspaceId}
        GROUP BY "provider", "externalAccountId"
      `),
    ]);
    const latestSyncBySource = new Map(latestSyncRows.map((row) => [`${row.provider}\u0001${row.externalAccountId}`, row.lastSyncedAt]));

    const organicConnections = connectionRows
      .filter((row) => (organicSocialProviderSlugs as readonly string[]).includes(row.provider))
      .map((row): OrganicSocialConnectionItemResponse => {
        const status: OrganicSocialConnectionStatus = row.status === 'RECONNECT_REQUIRED' || row.authStatus === 'RECONNECT_REQUIRED'
          ? 'RECONNECT_REQUIRED'
          : row.status === 'CONNECTED' && row.authStatus === 'CONNECTED'
            ? 'CONNECTED'
            : 'DISCONNECTED';

        return {
          id: row.id,
          provider: row.provider as OrganicSocialProviderSlug,
          providerLabel: getOrganicSocialProviderLabel(row.provider as OrganicSocialProviderSlug),
          externalAccountId: row.externalAccountId,
          externalAccountName: row.externalAccountName,
          externalAccountUsername: readUsernameFromMetadata(row.metadata),
          status,
          lastSyncedAt: toIso(latestSyncBySource.get(`${row.provider}\u0001${row.externalAccountId}`) || row.lastSyncedAt),
          metadata: readRecord(row.metadata),
        };
      });
    const metaConnections = metaConnectionRows.flatMap((row): OrganicSocialConnectionItemResponse[] => {
      const provider = socialAudienceProviderDbToSlug[row.provider as keyof typeof socialAudienceProviderDbToSlug];
      if (provider !== 'facebook_page' && provider !== 'instagram') {
        return [];
      }

      const status: OrganicSocialConnectionStatus = row.status === 'RECONNECT_REQUIRED' || row.authStatus === 'RECONNECT_REQUIRED'
        ? 'RECONNECT_REQUIRED'
        : row.status === 'CONNECTED' && row.authStatus === 'CONNECTED'
          ? 'CONNECTED'
          : 'DISCONNECTED';

      return [{
        id: row.id,
        provider,
        providerLabel: getOrganicSocialProviderLabel(provider),
        externalAccountId: row.externalAccountId,
        externalAccountName: row.externalAccountName,
        externalAccountUsername: readUsernameFromMetadata(row.metadata),
        status,
        lastSyncedAt: toIso(latestSyncBySource.get(`${provider}\u0001${row.externalAccountId}`) || null),
        metadata: {
          ...(readRecord(row.metadata) || {}),
          managedBy: 'meta_audience',
        },
      }];
    });
    const connections = [...organicConnections, ...metaConnections];
    const statuses = organicSocialProviderSlugs.map((provider): OrganicSocialProviderStatusResponse => {
      const providerAuth = authRows.find((row) => row.provider === provider) || null;
      const providerConnections = connections.filter((connection) => connection.provider === provider);
      const hasReconnectConnection = providerConnections.some((connection) => connection.status === 'RECONNECT_REQUIRED');
      const hasConnectedConnection = providerConnections.some((connection) => connection.status === 'CONNECTED');
      const status: OrganicSocialConnectionStatus = hasReconnectConnection || providerAuth?.status === 'RECONNECT_REQUIRED'
        ? 'RECONNECT_REQUIRED'
        : hasConnectedConnection || providerAuth?.status === 'CONNECTED'
          ? 'CONNECTED'
          : 'DISCONNECTED';
      const latestSyncedAt = providerConnections.reduce<Date | null>((latest, connection) => {
        if (!connection.lastSyncedAt) {
          return latest;
        }
        const parsed = new Date(connection.lastSyncedAt);
        return !latest || parsed.getTime() > latest.getTime() ? parsed : latest;
      }, null);

      return {
        provider,
        label: getOrganicSocialProviderLabel(provider),
        status,
        isConfigured: this.isConfigured(provider),
        connectedAccountCount: providerConnections.filter((connection) => connection.status !== 'DISCONNECTED').length,
        lastSyncedAt: toIso(latestSyncedAt || providerAuth?.lastSyncedAt || null),
        requiredScopes: readStringArrayJson(providerAuth?.scopes || null).length > 0
          ? readStringArrayJson(providerAuth?.scopes || null)
          : organicSocialReadOnlyScopes[provider],
      };
    });

    return { statuses, connections };
  }
}

export const organicSocialAuthService = new OrganicSocialAuthService();
