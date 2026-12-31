import { isSyntheticConnection } from '../syntheticData/syntheticData';
import { storeOAuthState, matchesOAuthState, publicOAuthError } from '../../../utils/oauthState';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { randomUUID } from 'crypto';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { ProviderConfigurationError } from '../providers';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { assertAllowedRedirectUri, getIntegrationsPageUrl, getPublicBaseUrl } from '../providers/oauthUrls';
import { metaAudienceAuthScopes } from './authScopes';
import { markAuthReconnectRequired, StaleAudienceConnectionError } from './connectionGuards';
import {
  type MetaAudienceDiscoveryLogContext,
  listManagedAudienceCandidates as listManagedAudienceCandidatesFromMeta,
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

/** Providers whose accounts are imported only after a person has chosen them. Stored with the sign-in that both share. */
const readSelectedOnly = ({ importsSelectedOnly }: ReturnType<typeof readMetadata>): MetaAudienceProvider[] => (
  Array.isArray(importsSelectedOnly) ? (['instagram', 'facebook_page'] as const).filter((provider) => importsSelectedOnly.includes(provider)) : []);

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
      importsSelectedOnly: readSelectedOnly(metadata),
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

  async completeConnection(
    scope: AdPulseTenantScope, provider: MetaAudienceProvider, code: string, state: string,
    /** `importsSelectedOnly` selects no account by itself, now and in every later refresh, until somebody signs in without it. */
    options: { importsSelectedOnly?: boolean } = {},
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
      const redirectUri = this.getRedirectUri(provider);
      assertAllowedRedirectUri(redirectUri, metaAudienceCallbackPaths[provider], META_AUDIENCE_REDIRECT_ERROR);
      const shortLivedToken = await this.exchangeCodeForAccessToken(code, redirectUri);
      if (!shortLivedToken.accessToken) {
        throw new BadRequestError('Meta did not return an access token');
      }

      const longLivedToken = await this.exchangeForLongLivedToken(shortLivedToken.accessToken);
      const profile = await this.fetchMetaProfile(longLivedToken.accessToken);
      const candidates = await this.listManagedAudienceCandidates(longLivedToken.accessToken, {
        userId,
        authConnectionId: authConnection?.id || null,
        externalUserId: profile.externalUserId,
        profileName: profile.name,
      });

      const importsSelectedOnly = [...readSelectedOnly(metadata).filter((entry) => entry !== provider), ...(options.importsSelectedOnly ? [provider] : [])];
      const { importsSelectedOnly: _previousChoice, ...metadataWithoutChoice } = metadata;
      const upsertedAuthConnection = await prisma.socialAudienceAuthConnection.upsert({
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
            ...(importsSelectedOnly.length > 0 ? { importsSelectedOnly } : {}),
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
            ...(importsSelectedOnly.length > 0 ? { importsSelectedOnly } : {}),
          },
        },
      });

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
