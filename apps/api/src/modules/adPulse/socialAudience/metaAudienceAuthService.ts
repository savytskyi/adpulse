import { isSyntheticConnection } from '../syntheticData/syntheticData';
import { storeOAuthState, matchesOAuthState, publicOAuthError } from '../../../utils/oauthState';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { randomUUID } from 'crypto';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError, ConflictError } from '../../../middleware/errorHandler';
import { ProviderConfigurationError } from '../providers';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import type { AuthorizedAccount, ConfirmChoice } from '../adAccounts/platformAuthorization';
import { holdMetaGrant, revokeProviderGrants } from '../lifecycle/grantRevocation';
import { socialAudienceProviderSlugToDb } from '../socialAudienceTypes';
import { assertAllowedRedirectUri, getIntegrationsPageUrl, getPublicBaseUrl } from '../providers/oauthUrls';
import { metaAudienceAuthScopes } from './authScopes';
import { markAuthReconnectRequired, notDisconnected, StaleAudienceConnectionError } from './connectionGuards';
import {
  type ImportLimits,
  type ManagedAudienceCandidate,
  type MetaAudienceDiscoveryLogContext,
  listManagedAudienceCandidates as listManagedAudienceCandidatesFromMeta,
  storeDiscoveredSources,
  upsertDiscoveredSources,
} from './metaAudienceDiscovery';
import {
  isReconnectRequiredError,
  readMetadata,
  safeNumber,
  withRetry,
} from './shared';
import {
  getMetaAudienceClientId,
  getMetaAudienceClientSecret,
  getMetaAudienceGraphVersion,
  isMetaAudienceConfigured,
  META_AUTH_PROVIDER,
  type MetaAudienceProvider,
} from './metaAudienceConfig';

const META_AUDIENCE_REDIRECT_ERROR = 'Meta audience redirect URI is not allowed';
const META_AUDIENCE_FRONTEND_URL_ERROR = 'Meta audience frontend URL is not configured correctly';
const metaAudienceCallbackPaths = {
  instagram: '/api/ad-pulse/integrations/instagram/callback',
  facebook_page: '/api/ad-pulse/integrations/facebook-pages/callback',
} as const;

/**
 * The accounts that somebody outside the workspace agreed to, for each provider that has such a limit. It is stored with
 * the sign-in that both providers share. A list that cannot be read allows nothing.
 */
function readImportLimits({ importsSelectedOnly: limits }: ReturnType<typeof readMetadata>): ImportLimits {
  if (!limits || typeof limits !== 'object') return {};
  const stored = Array.isArray(limits) ? Object.fromEntries(limits.map((provider) => [String(provider), []])) : limits as Record<string, unknown>;
  return Object.fromEntries((['instagram', 'facebook_page'] as const).filter((provider) => provider in stored).map((provider) => {
    const accountIds = stored[provider];
    return [provider, Array.isArray(accountIds) ? accountIds.filter((id): id is string => typeof id === 'string') : []];
  }));
}

const withImportLimits = (limits: ImportLimits) => (Object.keys(limits).length > 0 ? { importsSelectedOnly: limits } : {});

/** A sign-in that is not connected yet. See `platformAuthorization.ts`, which has the same for ad accounts. */
type AudienceAuthorization = {
  provider: MetaAudienceProvider; externalUserId: string | null; profileName: string | null; accessToken: string; tokenExpiresAt: string | null; candidates: ManagedAudienceCandidate[];
};

type SocialAudienceAuthConnectionRecord = Awaited<ReturnType<typeof prisma.socialAudienceAuthConnection.findUnique>>;

/** Meta sign-in, token refresh, and discovery of the Instagram accounts and Facebook Pages behind a sign-in. */
export class MetaAudienceAuthService {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  private getRedirectUri(provider: MetaAudienceProvider) {
    const configured = provider === 'instagram'
      ? process.env.AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI?.trim()
      : process.env.AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI?.trim();
    return configured || `${getPublicBaseUrl()}${metaAudienceCallbackPaths[provider]}`;
  }

  private getMetaAudienceAuthScopes() {
    return metaAudienceAuthScopes.join(',');
  }

  private async clearPendingState(workspaceId: string) {
    const authConnection = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: META_AUTH_PROVIDER,
        },
      },
    });

    if (!authConnection) {
      return;
    }

    const metadata = readMetadata(authConnection.metadata);
    delete metadata.pendingState;
    delete metadata.requestedProvider;

    await prisma.socialAudienceAuthConnection.update({
      where: { id: authConnection.id },
      data: {
        metadata: Object.keys(metadata).length > 0 ? (metadata as Prisma.InputJsonValue) : Prisma.JsonNull,
      },
    });
  }

  private buildAuthorizationUrl(provider: MetaAudienceProvider, state: string, redirectUri: string) {
    if (!isMetaAudienceConfigured()) {
      throw new ProviderConfigurationError('Meta audience connections are not configured');
    }

    assertAllowedRedirectUri(redirectUri, metaAudienceCallbackPaths[provider], META_AUDIENCE_REDIRECT_ERROR);

    const params = new URLSearchParams({
      auth_type: 'reauthenticate',
      client_id: getMetaAudienceClientId(),
      redirect_uri: redirectUri,
      response_type: 'code',
      return_scopes: 'true',
      scope: this.getMetaAudienceAuthScopes(),
      state,
    });

    return `https://www.facebook.com/${getMetaAudienceGraphVersion()}/dialog/oauth?${params.toString()}`;
  }

  buildCallbackRedirectUrl(provider: MetaAudienceProvider, query: {
    code?: string | null;
    state?: string | null;
    error?: string | null;
    error_reason?: string | null;
  }) {
    const params = new URLSearchParams({ platform: provider === 'instagram' ? 'instagram' : 'facebook-pages' });

    if (query.code) {
      params.set('code', query.code);
    }

    if (query.state) {
      params.set('state', query.state);
    }

    const providerError = query.error || query.error_reason;
    if (providerError) {
      params.set('audienceAuthError', publicOAuthError(providerError));
    }

    return `${getIntegrationsPageUrl(META_AUDIENCE_FRONTEND_URL_ERROR)}?${params.toString()}`;
  }

  private async exchangeCodeForAccessToken(code: string, redirectUri: string) {
    const response = await withRetry(() => axios.get(`https://graph.facebook.com/${getMetaAudienceGraphVersion()}/oauth/access_token`, {
      params: {
        client_id: getMetaAudienceClientId(),
        client_secret: getMetaAudienceClientSecret(),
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
    const response = await withRetry(() => axios.get(`https://graph.facebook.com/${getMetaAudienceGraphVersion()}/oauth/access_token`, {
      params: {
        grant_type: 'fb_exchange_token',
        client_id: getMetaAudienceClientId(),
        client_secret: getMetaAudienceClientSecret(),
        fb_exchange_token: accessToken,
      },
    }));

    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : accessToken,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
    };
  }

  private async refreshAuthToken(authConnection: NonNullable<SocialAudienceAuthConnectionRecord>) {
    const accessToken = this.tokenEncryptionService.decrypt(authConnection.encryptedAccessToken);
    if (!accessToken) {
      throw new BadRequestError('Reconnect Meta audience sources to continue');
    }

    const refreshed = await this.exchangeForLongLivedToken(accessToken);

    // A disconnect or a newer token in the meantime wins, and this result is dropped.
    return workspaceTransaction(authConnection.workspaceId, async (tx) => {
      await tx.socialAudienceAuthConnection.updateMany({
        where: {
          id: authConnection.id,
          status: authConnection.status,
          encryptedAccessToken: authConnection.encryptedAccessToken,
        },
        data: {
          encryptedAccessToken: this.tokenEncryptionService.encrypt(refreshed.accessToken),
          tokenExpiresAt: refreshed.expiresAt,
          status: 'CONNECTED',
          reconnectRequiredAt: null,
        },
      });
      const current = await tx.socialAudienceAuthConnection.findUnique({ where: { id: authConnection.id } });
      if (current?.status !== 'CONNECTED' || !current.encryptedAccessToken) throw new StaleAudienceConnectionError();
      return current;
    });
  }

  private async ensureUsableAuthConnection(authConnection: NonNullable<SocialAudienceAuthConnectionRecord>) {
    if (!authConnection.encryptedAccessToken || authConnection.status === 'DISCONNECTED') {
      throw new BadRequestError('Connect Meta audience sources before requesting audience data');
    }

    const expiresSoon = authConnection.tokenExpiresAt && authConnection.tokenExpiresAt.getTime() <= Date.now() + (24 * 60 * 60 * 1000);
    if (!expiresSoon) {
      return authConnection;
    }

    try {
      return await this.refreshAuthToken(authConnection);
    } catch (error) {
      if (isReconnectRequiredError(error)) {
        await markAuthReconnectRequired(authConnection);
        throw new BadRequestError('Reconnect Meta audience sources to continue');
      }

      throw error;
    }
  }

  private async fetchMetaProfile(accessToken: string) {
    const response = await withRetry(() => axios.get(`https://graph.facebook.com/${getMetaAudienceGraphVersion()}/me`, {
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

  private listManagedAudienceCandidates(accessToken: string, logContext: MetaAudienceDiscoveryLogContext = {}) {
    return listManagedAudienceCandidatesFromMeta(getMetaAudienceGraphVersion(), accessToken, logContext);
  }

  async refreshManagedSources(authConnection: NonNullable<SocialAudienceAuthConnectionRecord>, provider?: MetaAudienceProvider) {
    if (isSyntheticConnection(authConnection)) {
      throw new BadRequestError('Synthetic audience sources use saved demo data');
    }
    const usableAuthConnection = await this.ensureUsableAuthConnection(authConnection);
    if (!usableAuthConnection.workspaceId) {
      throw new BadRequestError('Reconnect Meta audience sources to continue');
    }

    const accessToken = this.tokenEncryptionService.decrypt(usableAuthConnection.encryptedAccessToken);
    if (!accessToken) {
      throw new BadRequestError('Reconnect Meta audience sources to continue');
    }

    const metadata = readMetadata(usableAuthConnection.metadata);
    const candidates = await this.listManagedAudienceCandidates(accessToken, {
      userId: usableAuthConnection.userId,
      workspaceId: usableAuthConnection.workspaceId,
      authConnectionId: usableAuthConnection.id,
      externalUserId: usableAuthConnection.externalUserId,
      profileName: typeof metadata.profileName === 'string' ? metadata.profileName : null,
    }).catch(async (error: unknown) => {
      if (isReconnectRequiredError(error)) await markAuthReconnectRequired(usableAuthConnection);
      throw error;
    });
    await upsertDiscoveredSources({
      userId: usableAuthConnection.userId,
      workspaceId: usableAuthConnection.workspaceId,
      authConnectionId: usableAuthConnection.id,
      encryptedAuthToken: usableAuthConnection.encryptedAccessToken,
      refresh: true,
      importsSelectedOnly: readImportLimits(metadata),
      candidates,
      providers: provider ? [provider] : undefined,
      tokenExpiresAt: usableAuthConnection.tokenExpiresAt,
      tokenEncryptionService: this.tokenEncryptionService,
    });

    return prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: usableAuthConnection.id } });
  }

  async startConnection(scope: AdPulseTenantScope, provider: MetaAudienceProvider) {
    const { userId, workspaceId } = scope;
    const pendingState = randomUUID();
    const redirectUri = this.getRedirectUri(provider);
    const authUrl = this.buildAuthorizationUrl(provider, pendingState, redirectUri);
    const existingAuthConnection = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: META_AUTH_PROVIDER,
        },
      },
    });

    await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: META_AUTH_PROVIDER,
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
        provider: META_AUTH_PROVIDER,
        metadata: {
          pendingState: storeOAuthState(pendingState),
          requestedProvider: provider,
        },
      },
    });

    return {
      mode: 'oauth' as const,
      authUrl,
      state: pendingState,
    };
  }

  /** The exchange with Meta. It writes nothing. */
  private async signIn(provider: MetaAudienceProvider, code: string, logContext: MetaAudienceDiscoveryLogContext) {
    const redirectUri = this.getRedirectUri(provider);
    assertAllowedRedirectUri(redirectUri, metaAudienceCallbackPaths[provider], META_AUDIENCE_REDIRECT_ERROR);
    const shortLivedToken = await this.exchangeCodeForAccessToken(code, redirectUri);
    if (!shortLivedToken.accessToken) {
      throw new BadRequestError('Meta did not return an access token');
    }

    const longLivedToken = await this.exchangeForLongLivedToken(shortLivedToken.accessToken);
    const profile = await this.fetchMetaProfile(longLivedToken.accessToken);
    const candidates = await this.listManagedAudienceCandidates(longLivedToken.accessToken, {
      ...logContext, externalUserId: profile.externalUserId, profileName: profile.name,
    });
    return { longLivedToken, profile, candidates };
  }

  /** For somebody outside the workspace: only the address. The caller keeps the state. */
  startAuthorization(provider: MetaAudienceProvider) {
    const state = randomUUID();
    return { authUrl: this.buildAuthorizationUrl(provider, state, this.getRedirectUri(provider)), state };
  }

  /** One encrypted value that the caller keeps until accounts are chosen. The workspace knows nothing of it. */
  async authorize(scope: AdPulseTenantScope, provider: MetaAudienceProvider, code: string): Promise<string> {
    const { longLivedToken, profile, candidates } = await this.signIn(provider, code, { userId: scope.userId });
    const authorization: AudienceAuthorization = {
      provider, externalUserId: profile.externalUserId, profileName: profile.name, accessToken: longLivedToken.accessToken,
      tokenExpiresAt: longLivedToken.expiresAt?.toISOString() ?? null, candidates: candidates.filter((candidate) => candidate.provider === provider),
    };
    return this.tokenEncryptionService.encrypt(JSON.stringify(authorization))!;
  }

  private openAuthorization(authorization: string) {
    return JSON.parse(this.tokenEncryptionService.decrypt(authorization)!) as AudienceAuthorization;
  }

  listAuthorizedAccounts(authorization: string): AuthorizedAccount[] {
    return this.openAuthorization(authorization).candidates.map(({ externalAccountId, externalAccountName }) => ({ id: externalAccountId, name: externalAccountName || externalAccountId }));
  }

  /** Ends a sign-in at Meta that nobody connected. A live connection of the same person keeps the permission alive. */
  async revokeAuthorization(scope: AdPulseTenantScope, authorization: string) {
    const { externalUserId, accessToken } = this.openAuthorization(authorization);
    return revokeProviderGrants([{
      provider: 'meta_pages', appId: `meta:${getMetaAudienceClientId()}`, userId: scope.userId, externalUserId, accountIds: [],
      encryptedAccessToken: this.tokenEncryptionService.encrypt(accessToken), encryptedRefreshToken: null,
    }]);
  }

  /** Stores the sign-in together with the chosen accounts, and nothing about the others. It never replaces a working one. */
  async connectAuthorized({ userId, workspaceId }: AdPulseTenantScope, authorization: string, accountIds: string[], confirm: ConfirmChoice) {
    const { provider, candidates, ...signIn } = this.openAuthorization(authorization);
    if (accountIds.length === 0 || accountIds.some((id) => !candidates.some(({ externalAccountId }) => externalAccountId === id))) throw new BadRequestError('Choose from the listed accounts');
    const dbProvider = socialAudienceProviderSlugToDb[provider];
    const where = { workspaceId_provider: { workspaceId, provider: META_AUTH_PROVIDER } };
    await workspaceTransaction(workspaceId, async (tx) => {
      const current = await tx.socialAudienceAuthConnection.findUnique({ where, include: { socialAudienceConnections: { where: notDisconnected, select: { provider: true, status: true } } } });
      const sources = current && current.status !== 'DISCONNECTED' ? current.socialAudienceConnections : [];
      if (sources.some((source) => source.provider !== dbProvider)) throw new ConflictError('This workspace already uses another Meta sign-in');
      if (current?.status === 'CONNECTED' && sources.length > 0 && sources.every(({ status }) => status === 'CONNECTED')) throw new ConflictError('This provider is already connected');
      await confirm(tx);
      await holdMetaGrant(tx, 'meta', signIn.externalUserId);
      const importsSelectedOnly = { [provider]: [...new Set(accountIds)] };
      const data = {
        externalUserId: signIn.externalUserId, encryptedAccessToken: this.tokenEncryptionService.encrypt(signIn.accessToken), encryptedRefreshToken: null,
        tokenExpiresAt: signIn.tokenExpiresAt ? new Date(signIn.tokenExpiresAt) : null, status: 'CONNECTED' as const, reconnectRequiredAt: null,
        metadata: { source: 'facebook_login_for_business', profileName: signIn.profileName, ...withImportLimits(importsSelectedOnly) },
      };
      const auth = await tx.socialAudienceAuthConnection.upsert({ where, update: data, create: { userId, workspaceId, provider: META_AUTH_PROVIDER, ...data } });
      await storeDiscoveredSources(tx, {
        userId, workspaceId, authConnectionId: auth.id, encryptedAuthToken: auth.encryptedAccessToken, candidates, importsSelectedOnly, providers: [provider],
        tokenExpiresAt: auth.tokenExpiresAt, tokenEncryptionService: this.tokenEncryptionService,
      });
      await tx.socialAudienceConnection.updateMany({ where: { workspaceId, provider: dbProvider, externalAccountId: { in: accountIds } }, data: { isSelected: true } });
    });
    return provider;
  }

  async completeConnection(
    scope: AdPulseTenantScope, provider: MetaAudienceProvider, code: string, state: string,
  ) {
    const { userId, workspaceId } = scope;
    const authConnection = await prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: META_AUTH_PROVIDER,
        },
      },
    });
    const metadata = readMetadata(authConnection?.metadata);
    const pendingState = String(metadata.pendingState || '');
    const requestedProvider = typeof metadata.requestedProvider === 'string' ? metadata.requestedProvider : null;

    if (!matchesOAuthState(pendingState, state)) {
      throw new BadRequestError('Invalid audience connection state');
    }

    if (requestedProvider && requestedProvider !== provider) {
      throw new BadRequestError('Invalid audience connection provider');
    }

    if (!isMetaAudienceConfigured()) {
      throw new ProviderConfigurationError('Meta audience connections are not configured');
    }

    try {
      const { longLivedToken, profile, candidates } = await this.signIn(provider, code, { userId, authConnectionId: authConnection?.id || null });

      // Whoever works in the workspace signed in, so the limit of this provider is over. The one of the other provider stays.
      const { [provider]: _ended, ...importsSelectedOnly } = readImportLimits(metadata);
      const { importsSelectedOnly: _previousLimits, ...metadataWithoutChoice } = metadata;
      const upsertedAuthConnection = await prisma.$transaction(async (tx) => {
        await holdMetaGrant(tx, 'meta', profile.externalUserId);
        return tx.socialAudienceAuthConnection.upsert({
          where: {
            workspaceId_provider: {
              workspaceId,
              provider: META_AUTH_PROVIDER,
            },
          },
          update: {
            externalUserId: profile.externalUserId,
            encryptedAccessToken: this.tokenEncryptionService.encrypt(longLivedToken.accessToken),
            encryptedRefreshToken: null,
            tokenExpiresAt: longLivedToken.expiresAt,
            status: 'CONNECTED',
            reconnectRequiredAt: null,
            metadata: {
              ...metadataWithoutChoice,
              source: 'facebook_login_for_business',
              profileName: profile.name,
              ...withImportLimits(importsSelectedOnly),
            } as Prisma.InputJsonValue,
          },
          create: {
            userId,
            workspaceId,
            provider: META_AUTH_PROVIDER,
            externalUserId: profile.externalUserId,
            encryptedAccessToken: this.tokenEncryptionService.encrypt(longLivedToken.accessToken),
            encryptedRefreshToken: null,
            tokenExpiresAt: longLivedToken.expiresAt,
            status: 'CONNECTED',
            metadata: {
              source: 'facebook_login_for_business',
              profileName: profile.name,
              ...withImportLimits(importsSelectedOnly),
            },
          },
        });
      }, { timeout: 30_000 });

      await this.clearPendingState(workspaceId);
      await upsertDiscoveredSources({
        userId,
        workspaceId,
        authConnectionId: upsertedAuthConnection.id,
        encryptedAuthToken: upsertedAuthConnection.encryptedAccessToken,
        candidates,
        importsSelectedOnly,
        providers: [provider],
        tokenExpiresAt: upsertedAuthConnection.tokenExpiresAt,
        tokenEncryptionService: this.tokenEncryptionService,
      });

    } catch (error) {
      if (authConnection?.id && isReconnectRequiredError(error)) {
        await markAuthReconnectRequired(authConnection);
      }

      throw error;
    }
  }
}
