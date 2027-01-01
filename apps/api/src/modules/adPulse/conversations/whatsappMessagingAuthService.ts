import { nextProviderUrl, requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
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
  isReconnectRequiredError,
  readAxiosErrorMessage,
  readMetadata,
  safeNumber,
  withRetry,
} from '../socialAudience/shared';
import { messagingSubscriptionService } from './messagingSubscriptionService';

const WHATSAPP_MESSAGING_AUTH_PROVIDER = 'whatsapp_messaging';
const WHATSAPP_MESSAGING_CALLBACK_PATH = '/api/ad-pulse/integrations/whatsapp-messaging/callback';
const WHATSAPP_MESSAGING_REDIRECT_ERROR = 'WhatsApp messaging redirect URI is not allowed';
const WHATSAPP_MESSAGING_FRONTEND_URL_ERROR = 'WhatsApp messaging frontend URL is not configured correctly';
const whatsappMessagingAuthScopes = [
  'business_management',
  'whatsapp_business_management',
  'whatsapp_business_messaging',
] as const;

type WhatsAppMessagingAuthConnectionRecord = Awaited<ReturnType<typeof prisma.socialAudienceAuthConnection.findUnique>>;

type WhatsAppBusinessAccount = {
  businessId: string;
  businessName: string | null;
  id: string;
  name: string | null;
  sourceEdge: 'owned_whatsapp_business_accounts' | 'client_whatsapp_business_accounts';
};

type StoredWhatsAppMessagingCandidate = {
  displayName: string;
  encryptedAccessToken: string | null;
  id: string;
  metadata: Record<string, unknown> | null;
  phoneNumberId: string;
  tokenExpiresAt: string | null;
  wabaId: string;
};

type WhatsAppMessagingCandidateDiscoveryResult = {
  businessAccountCount: number;
  candidates: StoredWhatsAppMessagingCandidate[];
  error: string | null;
};

export type WhatsAppMessagingAccountResponse = {
  displayName: string;
  id: string;
  isConnected: boolean;
  lastError: string | null;
  metadata: Record<string, unknown> | null;
  phoneNumberId: string;
  status: 'CONNECTED' | 'DISCONNECTED' | 'ERROR';
  wabaId: string;
};

export type WhatsAppMessagingAccountsResponse = {
  accounts: WhatsAppMessagingAccountResponse[];
  authStatus: PlatformConnectionStatus;
  isConfigured: boolean;
  lastError: string | null;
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

function buildCandidateId(wabaId: string, phoneNumberId: string) {
  return `whatsapp_business:${wabaId}:${phoneNumberId}`;
}

function parseStoredCandidate(value: unknown): StoredWhatsAppMessagingCandidate | null {
  const record = asRecord(value);
  const wabaId = normalizeOptionalText(record?.wabaId, 255);
  const phoneNumberId = normalizeOptionalText(record?.phoneNumberId, 255);
  const displayName = normalizeOptionalText(record?.displayName, 255);
  const id = normalizeOptionalText(record?.id, 512) || (wabaId && phoneNumberId ? buildCandidateId(wabaId, phoneNumberId) : null);

  if (!record || !id || !wabaId || !phoneNumberId || !displayName) {
    return null;
  }

  return {
    id,
    wabaId,
    phoneNumberId,
    displayName,
    encryptedAccessToken: normalizeOptionalText(record.encryptedAccessToken, 4096),
    tokenExpiresAt: normalizeOptionalText(record.tokenExpiresAt, 80),
    metadata: asRecord(record.metadata),
  };
}

function readStoredCandidates(metadata: Record<string, unknown>) {
  const rows = Array.isArray(metadata.whatsappMessagingCandidates) ? metadata.whatsappMessagingCandidates : [];
  return rows
    .map(parseStoredCandidate)
    .filter((candidate): candidate is StoredWhatsAppMessagingCandidate => Boolean(candidate));
}

function toConnectionStatus(status: string | null | undefined): WhatsAppMessagingAccountResponse['status'] {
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

function dedupeBusinessAccounts(accounts: WhatsAppBusinessAccount[]) {
  const byId = new Map<string, WhatsAppBusinessAccount>();
  accounts.forEach((account) => {
    if (!byId.has(account.id)) {
      byId.set(account.id, account);
    }
  });

  return Array.from(byId.values());
}

export class WhatsAppMessagingAuthService {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  private get clientId() {
    return process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_ID?.trim()
      || process.env.AD_PULSE_META_MESSAGING_APP_ID?.trim()
      || process.env.AD_PULSE_META_APP_ID?.trim()
      || process.env.FACEBOOK_APP_ID?.trim()
      || '';
  }

  private get clientSecret() {
    return process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET?.trim()
      || process.env.AD_PULSE_META_MESSAGING_APP_SECRET?.trim()
      || process.env.AD_PULSE_META_APP_SECRET?.trim()
      || process.env.FACEBOOK_APP_SECRET?.trim()
      || '';
  }

  private get graphVersion() {
    return resolveMetaGraphVersion(
      process.env.AD_PULSE_WHATSAPP_MESSAGING_API_VERSION,
      process.env.AD_PULSE_META_MESSAGING_API_VERSION,
      process.env.AD_PULSE_META_API_VERSION,
    );
  }

  private get loginConfigurationId() {
    return process.env.AD_PULSE_WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID?.trim()
      || process.env.AD_PULSE_WHATSAPP_MESSAGING_CONFIG_ID?.trim()
      || process.env.AD_PULSE_META_BUSINESS_LOGIN_CONFIG_ID?.trim()
      || '';
  }

  private get redirectUri() {
    return process.env.AD_PULSE_WHATSAPP_MESSAGING_REDIRECT_URI?.trim()
      || `${getPublicBaseUrl()}${WHATSAPP_MESSAGING_CALLBACK_PATH}`;
  }

  private isConfigured() {
    return Boolean(this.clientId && this.clientSecret);
  }

  private getAuthScopes() {
    return whatsappMessagingAuthScopes.join(',');
  }

  private buildAuthorizationUrl(state: string, redirectUri: string) {
    if (!this.isConfigured()) {
      throw new ProviderConfigurationError('WhatsApp messaging connections are not configured');
    }

    assertAllowedRedirectUri(redirectUri, WHATSAPP_MESSAGING_CALLBACK_PATH, WHATSAPP_MESSAGING_REDIRECT_ERROR);

    const params = new URLSearchParams({
      auth_type: 'rerequest',
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      return_scopes: 'true',
      scope: this.getAuthScopes(),
      state,
    });

    if (this.loginConfigurationId) {
      params.set('config_id', this.loginConfigurationId);
      params.set('override_default_response_type', 'true');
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

  private async listGraphCollection(path: string, accessToken: string, params: Record<string, unknown> = {}) {
    const rows: Array<Record<string, unknown>> = [];
    let requestCount = 0;
    let nextUrl: string | null = `https://graph.facebook.com/${this.graphVersion}/${path.replace(/^\/+/, '')}`;
    let nextParams: Record<string, unknown> | undefined = {
      access_token: accessToken,
      limit: 100,
      ...params,
    };

    const seen = new Set<string>();
    while (nextUrl && requestCount < 50) {
      visitProviderPage(seen, nextUrl);
      requestCount += 1;
      const response = await withRetry(() => axios.get(nextUrl as string, { params: nextParams, maxRedirects: 0 }));
      rows.push(...requireProviderRows(response.data?.data));

      nextUrl = nextProviderUrl(response.data?.paging?.next, 'https://graph.facebook.com');
      nextParams = undefined;
    }
    if (nextUrl) throw new Error('Provider discovery exceeded its page limit');

    return rows;
  }

  private async listBusinesses(accessToken: string) {
    const rows = await this.listGraphCollection('me/businesses', accessToken, { fields: 'id,name' });
    return rows.map((row) => ({
      id: normalizeOptionalText(row.id, 255),
      name: normalizeOptionalText(row.name, 255),
    })).filter((business): business is { id: string; name: string | null } => Boolean(business.id));
  }

  private async listWhatsAppBusinessAccountsForBusiness(input: {
    accessToken: string;
    businessId: string;
    businessName: string | null;
    sourceEdge: WhatsAppBusinessAccount['sourceEdge'];
  }) {
    const rows = await this.listGraphCollection(`${input.businessId}/${input.sourceEdge}`, input.accessToken, {
      fields: 'id,name,currency,timezone_id',
    });

    return rows.map((row) => ({
      id: normalizeOptionalText(row.id, 255),
      name: normalizeOptionalText(row.name, 255),
      businessId: input.businessId,
      businessName: input.businessName,
      sourceEdge: input.sourceEdge,
    })).filter((account): account is WhatsAppBusinessAccount => Boolean(account.id));
  }

  private async listWhatsAppBusinessAccounts(accessToken: string, userId: string) {
    const businesses = await this.listBusinesses(accessToken);
    const accounts: WhatsAppBusinessAccount[] = [];

    logger.info('whatsapp_messaging_businesses_discovered', {
      userId,
      businessCount: businesses.length,
    });

    for (const business of businesses) {
      for (const sourceEdge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts'] as const) {
        try {
          accounts.push(...await this.listWhatsAppBusinessAccountsForBusiness({
            accessToken,
            businessId: business.id,
            businessName: business.name,
            sourceEdge,
          }));
        } catch (error) {
          logger.warn('whatsapp_messaging_waba_discovery_edge_failed', {
            userId,
            businessId: business.id,
            sourceEdge,
            error,
          });
        }
      }
    }

    const dedupedAccounts = dedupeBusinessAccounts(accounts);
    logger.info('whatsapp_messaging_wabas_discovered', {
      userId,
      businessCount: businesses.length,
      wabaCount: dedupedAccounts.length,
      ownedWabaCount: dedupedAccounts.filter((account) => account.sourceEdge === 'owned_whatsapp_business_accounts').length,
      clientWabaCount: dedupedAccounts.filter((account) => account.sourceEdge === 'client_whatsapp_business_accounts').length,
    });

    return dedupedAccounts;
  }

  private async buildStoredCandidates(input: {
    accessToken: string;
    tokenExpiresAt: Date | null;
    userId: string;
  }): Promise<WhatsAppMessagingCandidateDiscoveryResult> {
    let businessAccounts: WhatsAppBusinessAccount[] = [];
    try {
      logger.info('whatsapp_messaging_candidate_discovery_started', { userId: input.userId });
      businessAccounts = await this.listWhatsAppBusinessAccounts(input.accessToken, input.userId);
    } catch (error) {
      const message = readAxiosErrorMessage(error);
      logger.warn('whatsapp_messaging_business_discovery_failed', {
        userId: input.userId,
        error: message,
      });
      return {
        businessAccountCount: 0,
        candidates: [],
        error: `Meta could not list WhatsApp Business Accounts: ${message}`,
      };
    }

    const candidates: StoredWhatsAppMessagingCandidate[] = [];
    let phoneNumberDiscoveryError: string | null = null;

    for (const businessAccount of businessAccounts) {
      try {
        const phoneNumbers = await messagingSubscriptionService.listWhatsAppPhoneNumbers(businessAccount.id, input.accessToken);
        phoneNumbers.forEach((phoneNumber) => {
          candidates.push({
            id: buildCandidateId(businessAccount.id, phoneNumber.id),
            wabaId: businessAccount.id,
            phoneNumberId: phoneNumber.id,
            displayName: phoneNumber.displayName || businessAccount.name || `WhatsApp ${phoneNumber.id}`,
            encryptedAccessToken: this.tokenEncryptionService.encrypt(input.accessToken),
            tokenExpiresAt: input.tokenExpiresAt ? input.tokenExpiresAt.toISOString() : null,
            metadata: {
              ...phoneNumber.metadata,
              businessId: businessAccount.businessId,
              businessName: businessAccount.businessName,
              wabaName: businessAccount.name,
              sourceEdge: businessAccount.sourceEdge,
            },
          });
        });
      } catch (error) {
        phoneNumberDiscoveryError = readAxiosErrorMessage(error);
        logger.warn('whatsapp_messaging_phone_number_discovery_failed', {
          userId: input.userId,
          wabaId: businessAccount.id,
          error: phoneNumberDiscoveryError,
        });
      }
    }

    const error = candidates.length === 0 && phoneNumberDiscoveryError
      ? `Meta could not list WhatsApp phone numbers: ${phoneNumberDiscoveryError}`
      : null;
    logger.info('whatsapp_messaging_candidate_discovery_completed', {
      userId: input.userId,
      businessAccountCount: businessAccounts.length,
      candidateCount: candidates.length,
      hadError: Boolean(error),
    });

    return {
      businessAccountCount: businessAccounts.length,
      candidates,
      error,
    };
  }

  private async getAuthConnection(workspaceId: string): Promise<WhatsAppMessagingAuthConnectionRecord> {
    return prisma.socialAudienceAuthConnection.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: WHATSAPP_MESSAGING_AUTH_PROVIDER,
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
    const params = new URLSearchParams({ platform: 'whatsapp-messaging' });

    if (query.code) {
      params.set('code', query.code);
    }

    if (query.state) {
      params.set('state', query.state);
    }

    const providerError = query.error || query.error_reason;
    if (providerError) {
      params.set('whatsappAuthError', publicOAuthError(providerError));
    }

    return `${getIntegrationsPageUrl(WHATSAPP_MESSAGING_FRONTEND_URL_ERROR)}?${params.toString()}`;
  }

  async startConnection(scope: AdPulseTenantScope) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const pendingState = `whatsapp_messaging:${randomUUID()}`;
    const redirectUri = this.redirectUri;
    const authUrl = this.buildAuthorizationUrl(pendingState, redirectUri);
    const existingAuthConnection = await this.getAuthConnection(workspaceId);

    await prisma.socialAudienceAuthConnection.upsert({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: WHATSAPP_MESSAGING_AUTH_PROVIDER,
        },
      },
      update: {
        metadata: {
          ...readMetadata(existingAuthConnection?.metadata),
          pendingState: storeOAuthState(pendingState),
          requestedProvider: 'whatsapp_messaging',
          requestedScopes: Array.from(whatsappMessagingAuthScopes),
        } as Prisma.InputJsonValue,
      },
      create: {
        userId,
        workspaceId,
        provider: WHATSAPP_MESSAGING_AUTH_PROVIDER,
        metadata: {
          pendingState: storeOAuthState(pendingState),
          requestedProvider: 'whatsapp_messaging',
          requestedScopes: Array.from(whatsappMessagingAuthScopes),
        },
      },
    });

    return {
      mode: 'oauth' as const,
      authUrl,
      state: pendingState,
    };
  }

  async completeConnection(scope: AdPulseTenantScope, code: string, state: string) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const authConnection = await this.getAuthConnection(workspaceId);
    const existingMetadata = readMetadata(authConnection?.metadata);
    const pendingState = String(existingMetadata.pendingState || '');
    const requestedProvider = typeof existingMetadata.requestedProvider === 'string' ? existingMetadata.requestedProvider : null;

    if (!matchesOAuthState(pendingState, state)) {
      throw new BadRequestError('Invalid WhatsApp messaging connection state');
    }

    if (requestedProvider && requestedProvider !== 'whatsapp_messaging') {
      throw new BadRequestError('Invalid WhatsApp messaging connection provider');
    }

    if (!this.isConfigured()) {
      throw new ProviderConfigurationError('WhatsApp messaging connections are not configured');
    }

    try {
      const redirectUri = this.redirectUri;
      assertAllowedRedirectUri(redirectUri, WHATSAPP_MESSAGING_CALLBACK_PATH, WHATSAPP_MESSAGING_REDIRECT_ERROR);
      logger.info('whatsapp_messaging_oauth_complete_started', {
        userId,
        authConnectionId: authConnection?.id || null,
        graphVersion: this.graphVersion,
        hasBusinessLoginConfig: Boolean(this.loginConfigurationId),
      });
      const shortLivedToken = await this.exchangeCodeForAccessToken(code, redirectUri);
      if (!shortLivedToken.accessToken) {
        throw new BadRequestError('Meta did not return a WhatsApp access token');
      }

      const longLivedToken = await this.exchangeForLongLivedToken(shortLivedToken.accessToken);
      logger.info('whatsapp_messaging_oauth_token_exchanged', {
        userId,
        authConnectionId: authConnection?.id || null,
        hasTokenExpiresAt: Boolean(longLivedToken.expiresAt),
        tokenExpiresAt: longLivedToken.expiresAt ? longLivedToken.expiresAt.toISOString() : null,
      });
      const profile = await this.fetchMetaProfile(longLivedToken.accessToken);
      const discoveryResult = await this.buildStoredCandidates({
        accessToken: longLivedToken.accessToken,
        tokenExpiresAt: longLivedToken.expiresAt,
        userId,
      });
      const nextMetadata: Record<string, unknown> = {
        ...existingMetadata,
        source: this.loginConfigurationId ? 'whatsapp_embedded_signup' : 'facebook_login_for_whatsapp_business',
        profileName: profile.name,
        whatsappMessagingCandidates: discoveryResult.candidates,
        whatsappMessagingCandidatesRefreshedAt: new Date().toISOString(),
        whatsappMessagingBusinessAccountCount: discoveryResult.businessAccountCount,
      };
      delete nextMetadata.pendingState;
      delete nextMetadata.requestedProvider;
      if (discoveryResult.error) {
        nextMetadata.whatsappMessagingDiscoveryError = 'WhatsApp account discovery failed';
        nextMetadata.whatsappMessagingDiscoveryErrorAt = new Date().toISOString();
      } else {
        delete nextMetadata.whatsappMessagingDiscoveryError;
        delete nextMetadata.whatsappMessagingDiscoveryErrorAt;
      }

      await prisma.$transaction(async (tx) => {
        await holdMetaGrant(tx, 'whatsapp_messaging', profile.externalUserId);
        return tx.socialAudienceAuthConnection.upsert({
          where: {
            workspaceId_provider: {
              workspaceId,
              provider: WHATSAPP_MESSAGING_AUTH_PROVIDER,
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
            provider: WHATSAPP_MESSAGING_AUTH_PROVIDER,
            externalUserId: profile.externalUserId,
            encryptedAccessToken: this.tokenEncryptionService.encrypt(longLivedToken.accessToken),
            encryptedRefreshToken: null,
            tokenExpiresAt: longLivedToken.expiresAt,
            status: 'CONNECTED',
            metadata: nextMetadata as Prisma.InputJsonValue,
          },
        });
      }, { timeout: 30_000 });

      logger.info('whatsapp_messaging_oauth_complete_persisted', {
        userId,
        authConnectionId: authConnection?.id || null,
        candidateCount: discoveryResult.candidates.length,
        businessAccountCount: discoveryResult.businessAccountCount,
        hadDiscoveryError: Boolean(discoveryResult.error),
      });

      if (discoveryResult.error) {
        throw new BadRequestError('WhatsApp messaging connection failed during account discovery');
      }
    } catch (error) {
      logger.warn('whatsapp_messaging_oauth_complete_failed', {
        userId,
        authConnectionId: authConnection?.id || null,
        error,
      });

      if (authConnection?.id && isReconnectRequiredError(error)) {
        await markAuthReconnectRequired(authConnection);
      }

      if (axios.isAxiosError(error)) {
        throw new BadRequestError('WhatsApp messaging connection failed');
      }

      throw error;
    }

    return this.listAvailableAccounts(scope);
  }

  async listAvailableAccounts(scope: AdPulseTenantScope): Promise<WhatsAppMessagingAccountsResponse> {
    const { userId, workspaceId } = scope;
    const authConnection = await this.getAuthConnection(workspaceId);
    const authStatus = authConnection?.status || 'DISCONNECTED';
    const metadata = readMetadata(authConnection?.metadata);
    const candidates = readStoredCandidates(metadata);
    const lastError = normalizeOptionalText(metadata.whatsappMessagingDiscoveryError, 1000);
    const phoneNumberIds = candidates.map((candidate) => candidate.phoneNumberId);
    const existingConnections = phoneNumberIds.length > 0
      ? await prisma.messagingConnection.findMany({
          where: {
            userId,
            workspaceId,
            provider: 'whatsapp_business',
            providerAccountId: { in: phoneNumberIds },
          },
          select: {
            providerAccountId: true,
            status: true,
            lastError: true,
          },
        })
      : [];
    const connectionByPhoneNumberId = new Map(existingConnections
      .filter((connection) => connection.providerAccountId)
      .map((connection) => [connection.providerAccountId as string, connection]));
    const accounts = candidates.map((candidate) => {
      const connection = connectionByPhoneNumberId.get(candidate.phoneNumberId);
      const status = toConnectionStatus(connection?.status);

      return {
        id: candidate.id,
        wabaId: candidate.wabaId,
        phoneNumberId: candidate.phoneNumberId,
        displayName: candidate.displayName,
        metadata: candidate.metadata,
        isConnected: status === 'CONNECTED' || status === 'ERROR',
        status,
        lastError: connection?.lastError || null,
      };
    });

    logger.info('whatsapp_messaging_available_accounts_loaded', {
      userId,
      authStatus,
      accountCount: accounts.length,
      selectedAccountCount: accounts.filter((account) => account.isConnected).length,
      hasLastError: Boolean(lastError),
    });

    return {
      isConfigured: this.isConfigured(),
      authStatus,
      accounts,
      lastError,
      selectedAccountIds: accounts.filter((account) => account.isConnected).map((account) => account.id),
    };
  }

  async selectAccounts(scope: AdPulseTenantScope, accountIds: string[]) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });

    const { userId, workspaceId } = scope;
    const authConnection = await this.getAuthConnection(workspaceId);
    if (!authConnection || authConnection.status !== 'CONNECTED') {
      throw new BadRequestError('Connect WhatsApp messaging before selecting phone numbers');
    }

    const candidates = readStoredCandidates(readMetadata(authConnection.metadata));
    const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const selectedIds = Array.from(new Set(accountIds));
    const invalidIds = selectedIds.filter((accountId) => !candidateById.has(accountId));
    if (invalidIds.length > 0) {
      throw new BadRequestError('One or more selected WhatsApp phone numbers are no longer available');
    }

    logger.info('whatsapp_messaging_accounts_selection_started', {
      userId,
      selectedAccountCount: selectedIds.length,
      availableCandidateCount: candidates.length,
    });

    for (const accountId of selectedIds) {
      const candidate = candidateById.get(accountId)!;
      try {
        await messagingSubscriptionService.connectWhatsAppMessagingAccounts({
          userId,
          workspaceId,
          wabaId: candidate.wabaId,
          phoneNumberId: candidate.phoneNumberId,
          displayName: candidate.displayName,
          encryptedAccessToken: candidate.encryptedAccessToken,
          tokenExpiresAt: parseJsonDate(candidate.tokenExpiresAt),
          permissions: Array.from(whatsappMessagingAuthScopes),
          metadata: {
            ...(candidate.metadata || {}),
            setupMode: 'whatsapp_messaging_oauth_selection',
            whatsappMessagingAuthConnectionId: authConnection.id,
          },
          requireSubscriptionToken: true,
          discoverPhoneNumbers: false,
        });
      } catch (error) {
        logger.warn('whatsapp_messaging_oauth_selection_failed', {
          userId,
          wabaId: candidate.wabaId,
          phoneNumberId: candidate.phoneNumberId,
          error,
        });
        throw error;
      }
    }

    logger.info('whatsapp_messaging_accounts_selection_completed', {
      userId,
      selectedAccountCount: selectedIds.length,
    });

    return this.listAvailableAccounts(scope);
  }
}

export const whatsappMessagingAuthService = new WhatsAppMessagingAuthService();
