import { storeOAuthState, matchesOAuthState, publicOAuthError } from '../../../utils/oauthState';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { randomUUID } from 'crypto';
import { Prisma, type PlatformConnectionStatus } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { resolveMetaGraphVersion } from '../providers/metaGraphVersion';
import { ProviderConfigurationError } from '../providers';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import { assertAllowedRedirectUri, getIntegrationsPageUrl, getPublicBaseUrl } from '../providers/oauthUrls';
import { holdMetaGrant } from '../lifecycle/grantRevocation';
import { markAuthReconnectRequired } from '../socialAudience/connectionGuards';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  listManagedAudienceCandidates as listManagedAudienceCandidatesFromMeta,
  type ManagedAudienceCandidate,
  type MetaAudienceDiscoveryLogContext,
} from '../socialAudience/metaAudienceDiscovery';
import {
  isReconnectRequiredError,
  readMetadata,
  safeNumber,
  withRetry,
} from '../socialAudience/shared';
import {
  messagingSubscriptionService,
  type MetaMessagingProvider,
} from './messagingSubscriptionService';

const META_MESSAGING_AUTH_PROVIDER = 'meta_messaging';
const META_MESSAGING_CALLBACK_PATH = '/api/ad-pulse/integrations/meta-messaging/callback';
const META_MESSAGING_REDIRECT_ERROR = 'Meta messaging redirect URI is not allowed';
const META_MESSAGING_FRONTEND_URL_ERROR = 'Meta messaging frontend URL is not configured correctly';
const metaMessagingAuthScopes = [
  'business_management',
  'pages_show_list',
  'pages_manage_metadata',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_manage_messages',
  'pages_messaging',
] as const;

type MetaMessagingSourceProvider = Extract<ManagedAudienceCandidate['provider'], 'instagram' | 'facebook_page'>;
type MetaMessagingAuthConnectionRecord = Awaited<ReturnType<typeof prisma.socialAudienceAuthConnection.findUnique>>;

type StoredMetaMessagingCandidate = {
  displayName: string;
  encryptedAccessToken: string | null;
  id: string;
  metadata: Record<string, unknown> | null;
  provider: MetaMessagingProvider;
  providerAccountId: string;
  sourceProvider: MetaMessagingSourceProvider;
  tokenExpiresAt: string | null;
};

export type MetaMessagingAccountResponse = {
  displayName: string;
  id: string;
  isConnected: boolean;
  lastError: string | null;
  metadata: Record<string, unknown> | null;
  provider: MetaMessagingProvider;
  providerAccountId: string;
  sourceProvider: MetaMessagingSourceProvider;
  status: 'CONNECTED' | 'DISCONNECTED' | 'ERROR';
};

export type MetaMessagingAccountsResponse = {
  accounts: MetaMessagingAccountResponse[];
  authStatus: PlatformConnectionStatus;
  isConfigured: boolean;
  provider: MetaMessagingProvider;
  selectedAccountIds: string[];
};

function normalizeOptionalText(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function messagingProviderFromSourceProvider(provider: MetaMessagingSourceProvider): MetaMessagingProvider {
  return provider === 'instagram' ? 'instagram_messaging' : 'facebook_messenger';
}

function sourceProviderFromMessagingProvider(provider: MetaMessagingProvider): MetaMessagingSourceProvider {
  return provider === 'instagram_messaging' ? 'instagram' : 'facebook_page';
}

function buildCandidateId(provider: MetaMessagingProvider, providerAccountId: string) {
  return `${provider}:${providerAccountId}`;
}

function parseStoredCandidate(value: unknown): StoredMetaMessagingCandidate | null {
  const record = asRecord(value);
  const provider = normalizeOptionalText(record?.provider) as MetaMessagingProvider | null;
  const sourceProvider = normalizeOptionalText(record?.sourceProvider) as MetaMessagingSourceProvider | null;
  const providerAccountId = normalizeOptionalText(record?.providerAccountId, 255);
  const displayName = normalizeOptionalText(record?.displayName, 255);
  const id = normalizeOptionalText(record?.id, 512) || (provider && providerAccountId ? buildCandidateId(provider, providerAccountId) : null);

  if (!record || !id || !providerAccountId || !displayName) {
    return null;
  }

  if (provider !== 'instagram_messaging' && provider !== 'facebook_messenger') {
    return null;
  }

  if (sourceProvider !== 'instagram' && sourceProvider !== 'facebook_page') {
    return null;
  }

  return {
    id,
    provider,
    sourceProvider,
    providerAccountId,
    displayName,
    encryptedAccessToken: normalizeOptionalText(record.encryptedAccessToken, 4096),
    tokenExpiresAt: normalizeOptionalText(record.tokenExpiresAt, 80),
    metadata: asRecord(record.metadata),
  };
}

function readStoredCandidates(metadata: Record<string, unknown>) {
  const rows = Array.isArray(metadata.messagingCandidates) ? metadata.messagingCandidates : [];
  return rows
    .map(parseStoredCandidate)
    .filter((candidate): candidate is StoredMetaMessagingCandidate => Boolean(candidate));
}

function normalizeMetaMessagingProvider(value: string): MetaMessagingProvider {
  if (value === 'instagram_messaging' || value === 'facebook_messenger') {
    return value;
  }

  throw new BadRequestError('Invalid Meta messaging provider');
}

function readProviderFromState(state: string | null | undefined): MetaMessagingProvider | null {
  const prefix = state?.split(':', 1)[0];
  return prefix === 'instagram_messaging' || prefix === 'facebook_messenger' ? prefix : null;
}

function toConnectionStatus(status: string | null | undefined): MetaMessagingAccountResponse['status'] {
  if (status === 'connected') {
    return 'CONNECTED';
  }

  if (status === 'error') {
    return 'ERROR';
  }

  return 'DISCONNECTED';
}

function parseJsonDate(value: string | null) {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function providerLabel(provider: MetaMessagingProvider) {
  return provider === 'instagram_messaging' ? 'Instagram Messaging' : 'Facebook Messenger';
}

export class MetaMessagingAuthService {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  private get clientId() {
    return process.env.AD_PULSE_META_MESSAGING_APP_ID?.trim()
      || process.env.AD_PULSE_META_APP_ID?.trim()
      || process.env.FACEBOOK_APP_ID?.trim()
      || '';
  }

  private get clientSecret() {
    return process.env.AD_PULSE_META_MESSAGING_APP_SECRET?.trim()
      || process.env.AD_PULSE_META_APP_SECRET?.trim()
      || process.env.FACEBOOK_APP_SECRET?.trim()
      || '';
  }

  private get graphVersion() {
    return resolveMetaGraphVersion(process.env.AD_PULSE_META_MESSAGING_API_VERSION, process.env.AD_PULSE_META_API_VERSION);
  }

  private get loginConfigurationId() {
    return process.env.AD_PULSE_META_MESSAGING_CONFIG_ID?.trim()
      || process.env.AD_PULSE_INSTAGRAM_MESSAGING_CONFIG_ID?.trim()
      || '';
  }

  private get redirectUri() {
    return process.env.AD_PULSE_META_MESSAGING_REDIRECT_URI?.trim()
      || `${getPublicBaseUrl()}${META_MESSAGING_CALLBACK_PATH}`;
  }

  private isConfigured() {
    return Boolean(this.clientId && this.clientSecret);
  }

  private getAuthScopes() {
    return metaMessagingAuthScopes.join(',');
  }

  private buildAuthorizationUrl(state: string, redirectUri: string) {
    if (!this.isConfigured()) {
      throw new ProviderConfigurationError('Meta messaging connections are not configured');
    }

    assertAllowedRedirectUri(redirectUri, META_MESSAGING_CALLBACK_PATH, META_MESSAGING_REDIRECT_ERROR);

    const params = new URLSearchParams({
      auth_type: 'rerequest',
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
    });

    if (this.loginConfigurationId) {
      params.set('config_id', this.loginConfigurationId);
      params.set('override_default_response_type', 'true');
    } else {
      params.set('return_scopes', 'true');
      params.set('scope', this.getAuthScopes());
    }

    return `https://www.facebook.com/${this.graphVersion}/dialog/oauth?${params.toString()}`;
  }

  private async exchangeCodeForAccessToken(code: string, redirectUri: string) {
    const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/oauth/access_token`, {
      params: {
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: redirectUri,
        code,
      },
    }));

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : null,
      expiresAt: response.data?.expires_in ? new Date(Date.now() + safeNumber(response.data.expires_in) * 1000) : null,
    };
  }

  private async exchangeForLongLivedToken(accessToken: string) {
    const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/oauth/access_token`, {
      params: {
        grant_type: 'fb_exchange_token',
        client_id: this.clientId,
        client_secret: this.clientSecret,
        fb_exchange_token: accessToken,
      },
    }));

    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : accessToken,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
    };
  }

  private async fetchMetaProfile(accessToken: string) {
    const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/me`, {
      params: {
        access_token: accessToken,
        fields: 'id,name',
      },
    }));

    return {
      externalUserId: response.data?.id ? String(response.data.id) : null,
      name: typeof response.data?.name === 'string' ? response.data.name : null,
    };
  }

  private listManagedMessagingCandidates(accessToken: string, logContext: MetaAudienceDiscoveryLogContext = {}) {
    return listManagedAudienceCandidatesFromMeta(this.graphVersion, accessToken, logContext);
  }

  private buildStoredCandidates(candidates: ManagedAudienceCandidate[], tokenExpiresAt: Date | null): StoredMetaMessagingCandidate[] {
    return candidates
      .filter((candidate): candidate is ManagedAudienceCandidate & { provider: MetaMessagingSourceProvider } => (
        candidate.provider === 'instagram' || candidate.provider === 'facebook_page'
      ))
      .map((candidate) => {
        const provider = messagingProviderFromSourceProvider(candidate.provider);
        const providerAccountId = candidate.externalAccountId;

        return {
          id: buildCandidateId(provider, providerAccountId),
          provider,
          sourceProvider: candidate.provider,
          providerAccountId,
          displayName: candidate.externalAccountName,
          encryptedAccessToken: this.tokenEncryptionService.encrypt(candidate.accessToken),
          tokenExpiresAt: tokenExpiresAt ? tokenExpiresAt.toISOString() : null,
          metadata: candidate.metadata,
        };
      });
  }

  private async getAuthConnection(workspaceId: string): Promise<MetaMessagingAuthConnectionRecord> {
    return prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: META_MESSAGING_AUTH_PROVIDER,
        },
      },
    });
  }

  buildCallbackRedirectUrl(query: {
    code?: string | null;
    error?: string | null;
    error_reason?: string | null;
    state?: string | null;
  }) {
    const params = new URLSearchParams({ platform: 'meta-messaging' });

    if (query.code) {
      params.set('code', query.code);
    }

    if (query.state) {
      params.set('state', query.state);
    }

    const provider = readProviderFromState(query.state);
    if (provider) {
      params.set('messagingProvider', provider);
    }

    const providerError = query.error || query.error_reason;
    if (providerError) {
      params.set('messagingAuthError', publicOAuthError(providerError));
    }

    return `${getIntegrationsPageUrl(META_MESSAGING_FRONTEND_URL_ERROR)}?${params.toString()}`;
  }

  async startConnection(scope: AdPulseTenantScope, providerInput: string) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const provider = normalizeMetaMessagingProvider(providerInput);
    logger.info('meta_messaging_oauth_start_requested', { userId, provider });
    const pendingState = `${provider}:${randomUUID()}`;
    const redirectUri = this.redirectUri;
    const authUrl = this.buildAuthorizationUrl(pendingState, redirectUri);
    const existingAuthConnection = await this.getAuthConnection(workspaceId);

    const authConnection = await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: META_MESSAGING_AUTH_PROVIDER,
        },
      },
      update: {
        metadata: {
          ...readMetadata(existingAuthConnection?.metadata),
          pendingState: storeOAuthState(pendingState),
          requestedProvider: provider,
        } as Prisma.InputJsonValue,
      },
      create: {
        userId,
        workspaceId,
        provider: META_MESSAGING_AUTH_PROVIDER,
        metadata: {
          pendingState: storeOAuthState(pendingState),
          requestedProvider: provider,
        },
      },
    });

    logger.info('meta_messaging_oauth_start_succeeded', {
      userId,
      provider,
      authConnectionId: authConnection.id,
      hasLoginConfiguration: Boolean(this.loginConfigurationId),
    });

    return {
      mode: 'oauth' as const,
      authUrl,
      state: pendingState,
    };
  }

  async completeConnection(scope: AdPulseTenantScope, providerInput: string, code: string, state: string) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const provider = normalizeMetaMessagingProvider(providerInput);
    const authConnection = await this.getAuthConnection(workspaceId);
    const existingMetadata = readMetadata(authConnection?.metadata);
    const pendingState = String(existingMetadata.pendingState || '');
    const requestedProvider = typeof existingMetadata.requestedProvider === 'string' ? existingMetadata.requestedProvider : null;

    logger.info('meta_messaging_oauth_complete_started', {
      userId,
      provider,
      authConnectionId: authConnection?.id || null,
      requestedProvider,
    });

    if (!matchesOAuthState(pendingState, state)) {
      logger.warn('meta_messaging_oauth_complete_rejected', {
        userId,
        provider,
        authConnectionId: authConnection?.id || null,
        reason: 'invalid_state',
      });
      throw new BadRequestError('Invalid Meta messaging connection state');
    }

    if (requestedProvider && requestedProvider !== provider) {
      logger.warn('meta_messaging_oauth_complete_rejected', {
        userId,
        provider,
        authConnectionId: authConnection?.id || null,
        requestedProvider,
        reason: 'provider_mismatch',
      });
      throw new BadRequestError('Invalid Meta messaging connection provider');
    }

    if (!this.isConfigured()) {
      logger.warn('meta_messaging_oauth_complete_rejected', {
        userId,
        provider,
        authConnectionId: authConnection?.id || null,
        reason: 'app_not_configured',
      });
      throw new ProviderConfigurationError('Meta messaging connections are not configured');
    }

    try {
      const redirectUri = this.redirectUri;
      assertAllowedRedirectUri(redirectUri, META_MESSAGING_CALLBACK_PATH, META_MESSAGING_REDIRECT_ERROR);
      const shortLivedToken = await this.exchangeCodeForAccessToken(code, redirectUri);
      if (!shortLivedToken.accessToken) {
        throw new BadRequestError('Meta did not return an access token');
      }

      const longLivedToken = await this.exchangeForLongLivedToken(shortLivedToken.accessToken);
      const profile = await this.fetchMetaProfile(longLivedToken.accessToken);
      const candidates = await this.listManagedMessagingCandidates(longLivedToken.accessToken, {
        userId,
        authConnectionId: authConnection?.id || null,
        externalUserId: profile.externalUserId,
        profileName: profile.name,
      });
      const storedCandidates = this.buildStoredCandidates(candidates, longLivedToken.expiresAt);
      const nextMetadata: Record<string, unknown> = {
        ...existingMetadata,
        source: 'facebook_login_for_business',
        profileName: profile.name,
        messagingCandidates: storedCandidates,
        messagingCandidatesRefreshedAt: new Date().toISOString(),
      };
      delete nextMetadata.pendingState;
      delete nextMetadata.requestedProvider;

      await prisma.$transaction(async (tx) => {
        await holdMetaGrant(tx, 'meta_messaging', profile.externalUserId);
        return tx.socialAudienceAuthConnection.upsert({
          where: {
            workspaceId_provider: {
              workspaceId,
              provider: META_MESSAGING_AUTH_PROVIDER,
            },
          },
          update: {
            externalUserId: profile.externalUserId,
            encryptedAccessToken: this.tokenEncryptionService.encrypt(longLivedToken.accessToken),
            encryptedRefreshToken: null,
            tokenExpiresAt: longLivedToken.expiresAt,
            status: 'CONNECTED',
            reconnectRequiredAt: null,
            metadata: nextMetadata as Prisma.InputJsonValue,
          },
          create: {
            userId,
            workspaceId,
            provider: META_MESSAGING_AUTH_PROVIDER,
            externalUserId: profile.externalUserId,
            encryptedAccessToken: this.tokenEncryptionService.encrypt(longLivedToken.accessToken),
            encryptedRefreshToken: null,
            tokenExpiresAt: longLivedToken.expiresAt,
            status: 'CONNECTED',
            metadata: nextMetadata as Prisma.InputJsonValue,
          },
        });
      }, { timeout: 30_000 });

      logger.info('meta_messaging_oauth_complete_succeeded', {
        userId,
        provider,
        authConnectionId: authConnection?.id || null,
        externalUserId: profile.externalUserId,
        candidateCount: storedCandidates.length,
        instagramCandidateCount: storedCandidates.filter((candidate) => candidate.provider === 'instagram_messaging').length,
        facebookMessengerCandidateCount: storedCandidates.filter((candidate) => candidate.provider === 'facebook_messenger').length,
      });
    } catch (error) {
      if (authConnection?.id && isReconnectRequiredError(error)) {
        await markAuthReconnectRequired(authConnection);
      }

      logger.warn('meta_messaging_oauth_complete_failed', {
        userId,
        provider,
        authConnectionId: authConnection?.id || null,
        error,
      });

      throw error;
    }

    return this.listAvailableAccounts(scope, provider);
  }

  async listAvailableAccounts(scope: AdPulseTenantScope, providerInput: string): Promise<MetaMessagingAccountsResponse> {
    const { userId, workspaceId } = scope;
    const provider = normalizeMetaMessagingProvider(providerInput);
    const authConnection = await this.getAuthConnection(workspaceId);
    const authStatus = authConnection?.status || 'DISCONNECTED';
    const metadata = readMetadata(authConnection?.metadata);
    const sourceProvider = sourceProviderFromMessagingProvider(provider);
    const candidates = readStoredCandidates(metadata)
      .filter((candidate) => candidate.provider === provider && candidate.sourceProvider === sourceProvider);
    const providerAccountIds = candidates.map((candidate) => candidate.providerAccountId);
    const existingConnections = providerAccountIds.length > 0
      ? await prisma.messagingConnection.findMany({
          where: {
            userId,
            workspaceId,
            provider,
            providerAccountId: { in: providerAccountIds },
          },
          select: {
            providerAccountId: true,
            status: true,
            lastError: true,
          },
        })
      : [];
    const connectionByAccountId = new Map(existingConnections
      .filter((connection) => connection.providerAccountId)
      .map((connection) => [connection.providerAccountId as string, connection]));
    const accounts = candidates.map((candidate) => {
      const connection = connectionByAccountId.get(candidate.providerAccountId);
      const status = toConnectionStatus(connection?.status);

      return {
        id: candidate.id,
        provider: candidate.provider,
        sourceProvider: candidate.sourceProvider,
        providerAccountId: candidate.providerAccountId,
        displayName: candidate.displayName,
        metadata: candidate.metadata,
        isConnected: status === 'CONNECTED' || status === 'ERROR',
        status,
        lastError: connection?.lastError || null,
      };
    });

    return {
      provider,
      isConfigured: this.isConfigured(),
      authStatus,
      accounts,
      selectedAccountIds: accounts.filter((account) => account.isConnected).map((account) => account.id),
    };
  }

  async selectAccounts(scope: AdPulseTenantScope, providerInput: string, accountIds: string[]) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const provider = normalizeMetaMessagingProvider(providerInput);
    const authConnection = await this.getAuthConnection(workspaceId);
    if (!authConnection || authConnection.status !== 'CONNECTED') {
      throw new BadRequestError('Connect Meta messaging before selecting accounts');
    }

    const candidates = readStoredCandidates(readMetadata(authConnection.metadata))
      .filter((candidate) => candidate.provider === provider);
    const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const selectedIds = Array.from(new Set(accountIds));
    logger.info('meta_messaging_oauth_selection_started', {
      userId,
      provider,
      authConnectionId: authConnection.id,
      selectedAccountCount: selectedIds.length,
      availableCandidateCount: candidates.length,
      selectedAccountIds: selectedIds,
    });
    const invalidIds = selectedIds.filter((accountId) => !candidateById.has(accountId));
    if (invalidIds.length > 0) {
      logger.warn('meta_messaging_oauth_selection_invalid_accounts', {
        userId,
        provider,
        authConnectionId: authConnection.id,
        invalidAccountIds: invalidIds,
      });
      throw new BadRequestError('One or more selected Meta messaging accounts are no longer available');
    }

    const failedSelections: Array<{ accountId: string; providerAccountId: string; error: string }> = [];
    let succeededSelectionCount = 0;

    for (const accountId of selectedIds) {
      const candidate = candidateById.get(accountId)!;
      try {
        logger.info('meta_messaging_oauth_selection_account_started', {
          userId,
          provider,
          authConnectionId: authConnection.id,
          accountId: candidate.id,
          providerAccountId: candidate.providerAccountId,
          sourceProvider: candidate.sourceProvider,
          linkedPageIdPresent: Boolean(normalizeOptionalText(candidate.metadata?.linkedPageId, 255)),
          credentialPresent: Boolean(candidate.encryptedAccessToken),
        });
        const connection = await messagingSubscriptionService.connectMetaMessagingAccount({
          userId,
          workspaceId,
          provider,
          providerAccountId: candidate.providerAccountId,
          displayName: candidate.displayName,
          encryptedAccessToken: candidate.encryptedAccessToken,
          tokenExpiresAt: parseJsonDate(candidate.tokenExpiresAt),
          metadata: {
            ...(candidate.metadata || {}),
            setupMode: 'meta_messaging_oauth_selection',
            sourceProvider: candidate.sourceProvider,
            metaMessagingAuthConnectionId: authConnection.id,
          },
          requireSubscriptionToken: true,
        });
        if (connection.status === 'error') {
          const error = connection.lastError || `${providerLabel(provider)} account subscription failed`;
          failedSelections.push({
            accountId: candidate.id,
            providerAccountId: candidate.providerAccountId,
            error,
          });
          logger.warn('meta_messaging_oauth_selection_failed', {
            userId,
            provider,
            authConnectionId: authConnection.id,
            accountId: candidate.id,
            providerAccountId: candidate.providerAccountId,
            error,
          });
          continue;
        }
        succeededSelectionCount += 1;
        logger.info('meta_messaging_oauth_selection_account_succeeded', {
          userId,
          provider,
          authConnectionId: authConnection.id,
          accountId: candidate.id,
          providerAccountId: candidate.providerAccountId,
          connectionId: connection.id,
          status: connection.status,
        });
      } catch (error) {
        logger.warn('meta_messaging_oauth_selection_failed', {
          userId,
          provider,
          authConnectionId: authConnection.id,
          accountId: candidate.id,
          providerAccountId: candidate.providerAccountId,
          error,
        });
        throw error;
      }
    }

    const completionContext = {
      userId,
      provider,
      authConnectionId: authConnection.id,
      selectedAccountCount: selectedIds.length,
      succeededAccountCount: succeededSelectionCount,
      failedAccountCount: failedSelections.length,
      failedAccounts: failedSelections,
    };

    if (failedSelections.length > 0) {
      logger.warn('meta_messaging_oauth_selection_completed', completionContext);
    } else {
      logger.info('meta_messaging_oauth_selection_completed', completionContext);
    }

    if (selectedIds.length > 0 && succeededSelectionCount === 0 && failedSelections.length > 0) {
      throw new BadRequestError(failedSelections.length === 1
        ? failedSelections[0].error
        : `Unable to connect any selected ${providerLabel(provider)} accounts`);
    }

    return this.listAvailableAccounts(scope, provider);
  }
}

export const metaMessagingAuthService = new MetaMessagingAuthService();
export type { MetaMessagingProvider };
