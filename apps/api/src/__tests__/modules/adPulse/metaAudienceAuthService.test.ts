const mockPrisma: any = {
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
  $executeRaw: jest.fn(),
  socialAudienceAuthConnection: {
    findUnique: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
};

const mockAssertActiveSubscription = jest.fn();
const mockListManagedAudienceCandidates = jest.fn();
const mockUpsertDiscoveredSources = jest.fn();
const mockRandomUUID = jest.fn();
const mockConnectSelectedAudienceSources = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: mockAssertActiveSubscription,
}));

jest.mock('../../../modules/adPulse/socialAudience/metaAudienceDiscovery', () => ({
  listManagedAudienceCandidates: mockListManagedAudienceCandidates,
  upsertDiscoveredSources: mockUpsertDiscoveredSources,
}));

jest.mock('../../../modules/adPulse/conversations/messagingSubscriptionService', () => ({
  messagingSubscriptionService: {
    connectSelectedAudienceSources: mockConnectSelectedAudienceSources,
  },
}));

jest.mock('crypto', () => {
  const actualCrypto = jest.requireActual<typeof import('crypto')>('crypto');
  return {
    ...actualCrypto,
    randomUUID: mockRandomUUID,
  };
});

jest.mock('axios');

import { storeOAuthState } from '../../../utils/oauthState';
import axios from 'axios';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import { MetaAudienceAuthService } from '../../../modules/adPulse/socialAudience/metaAudienceAuthService';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

const envKeys = [
  'AD_PULSE_META_AUDIENCE_APP_ID',
  'AD_PULSE_META_AUDIENCE_APP_SECRET',
  'AD_PULSE_META_AUDIENCE_API_VERSION',
  'AD_PULSE_META_APP_ID',
  'AD_PULSE_META_APP_SECRET',
  'FACEBOOK_APP_ID',
  'FACEBOOK_APP_SECRET',
  'AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI',
  'AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI',
  'BACKEND_URL',
  'FRONTEND_URL',
] as const;

const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

function restoreEnv() {
  envKeys.forEach((key) => {
    const originalValue = originalEnv[key];
    if (originalValue === undefined) {
      delete process.env[key];
      return;
    }

    process.env[key] = originalValue;
  });
}

describe('MetaAudienceAuthService', () => {
  const tokenEncryptionService = new TokenEncryptionService();

  beforeEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
    // The races that the row lock decides run in integration/concurrencyWorkflows.test.ts.
    mockPrisma.$transaction.mockImplementation((operation: (tx: unknown) => unknown) => operation(mockPrisma));
    mockPrisma.socialAudienceAuthConnection.updateMany.mockResolvedValue({ count: 1 });

    process.env.AD_PULSE_META_AUDIENCE_APP_ID = 'meta-client-id';
    process.env.AD_PULSE_META_AUDIENCE_APP_SECRET = 'meta-client-secret';
    process.env.AD_PULSE_META_AUDIENCE_API_VERSION = '20.0';
    delete process.env.AD_PULSE_META_APP_ID;
    delete process.env.AD_PULSE_META_APP_SECRET;
    delete process.env.FACEBOOK_APP_ID;
    delete process.env.FACEBOOK_APP_SECRET;
    process.env.AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI = 'https://api.example.com/api/ad-pulse/integrations/instagram/callback';
    process.env.AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI = 'https://api.example.com/api/ad-pulse/integrations/facebook-pages/callback';
    process.env.BACKEND_URL = 'https://api.example.com';
    process.env.FRONTEND_URL = 'https://app.example.com';

    mockRandomUUID.mockReturnValue('state-1');
    mockAssertActiveSubscription.mockResolvedValue(undefined);
    mockListManagedAudienceCandidates.mockResolvedValue([]);
    mockUpsertDiscoveredSources.mockResolvedValue(undefined);
    mockConnectSelectedAudienceSources.mockResolvedValue(undefined);
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceAuthConnection.findUniqueOrThrow.mockResolvedValue({ id: 'auth-1' });
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({
      id: 'auth-1',
      userId: 'user-1',
      tokenExpiresAt: null,
    });
    mockPrisma.socialAudienceAuthConnection.update.mockResolvedValue({ id: 'auth-1' });
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
  });

  afterEach(() => {
    restoreEnv();
    jest.useRealTimers();
  });

  it('starts Meta audience OAuth with a signed state and preserves existing auth metadata', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        keep: 'value',
        pendingState: 'old-state',
        requestedProvider: 'facebook_page',
      },
    });

    const result = await new MetaAudienceAuthService().startConnection(testScope, 'instagram');
    const authUrl = new URL(result.authUrl);

    expect(result).toEqual({
      mode: 'oauth',
      authUrl: expect.any(String),
      state: 'state-1',
    });
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe('https://www.facebook.com/v20.0/dialog/oauth');
    expect(authUrl.searchParams.get('auth_type')).toBe('reauthenticate');
    expect(authUrl.searchParams.get('client_id')).toBe('meta-client-id');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://api.example.com/api/ad-pulse/integrations/instagram/callback');
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('return_scopes')).toBe('true');
    expect(authUrl.searchParams.get('scope')).toContain('business_management');
    expect(authUrl.searchParams.get('scope')).toContain('instagram_basic');
    expect(authUrl.searchParams.get('scope')).toContain('pages_read_user_content');
    expect(authUrl.searchParams.get('scope')).not.toContain('pages_messaging');
    expect(authUrl.searchParams.get('scope')).not.toContain('instagram_manage_messages');
    expect(authUrl.searchParams.get('state')).toBe('state-1');
    expect(mockPrisma.socialAudienceAuthConnection.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_provider: {
          workspaceId: 'workspace-1',
          provider: 'meta',
        },
      },
      update: {
        metadata: {
          keep: 'value',
          pendingState: storeOAuthState('state-1'),
          requestedProvider: 'instagram',
        },
      },
      create: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'meta',
        metadata: {
          pendingState: storeOAuthState('state-1'),
          requestedProvider: 'instagram',
        },
      },
    });
  });

  it('fails before persisting OAuth state when Meta audience credentials are missing', async () => {
    delete process.env.AD_PULSE_META_AUDIENCE_APP_ID;
    delete process.env.AD_PULSE_META_AUDIENCE_APP_SECRET;
    delete process.env.AD_PULSE_META_APP_ID;
    delete process.env.AD_PULSE_META_APP_SECRET;
    delete process.env.FACEBOOK_APP_ID;
    delete process.env.FACEBOOK_APP_SECRET;

    await expect(new MetaAudienceAuthService().startConnection(testScope, 'instagram'))
      .rejects.toThrow('Meta audience connections are not configured');

    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
  });

  it('builds frontend callback redirects with provider-specific platform and error details', () => {
    const service = new MetaAudienceAuthService();

    const redirectUrl = new URL(service.buildCallbackRedirectUrl('facebook_page', {
      code: 'oauth-code',
      state: 'state-1',
      error_reason: 'user_denied',
    }));

    expect(`${redirectUrl.origin}${redirectUrl.pathname}`).toBe('https://app.example.com/app/integrations');
    expect(redirectUrl.searchParams.get('platform')).toBe('facebook-pages');
    expect(redirectUrl.searchParams.get('code')).toBe('oauth-code');
    expect(redirectUrl.searchParams.get('state')).toBe('state-1');
    expect(redirectUrl.searchParams.get('audienceAuthError')).toBe('user_denied');
  });

  it('rejects callback completion when the returned state does not match the pending OAuth state', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        pendingState: 'expected-state',
        requestedProvider: 'instagram',
      },
    });

    await expect(new MetaAudienceAuthService().completeConnection(testScope, 'instagram', 'oauth-code', 'wrong-state'))
      .rejects.toThrow('Invalid audience connection state');

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
    expect(mockUpsertDiscoveredSources).not.toHaveBeenCalled();
  });

  it('rejects callback completion when the requested provider changes during OAuth', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        pendingState: 'state-1',
        requestedProvider: 'instagram',
      },
    });

    await expect(new MetaAudienceAuthService().completeConnection(testScope, 'facebook_page', 'oauth-code', 'state-1'))
      .rejects.toThrow('Invalid audience connection provider');

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
    expect(mockUpsertDiscoveredSources).not.toHaveBeenCalled();
  });

  it('rejects callback completion when Meta omits the access token', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        pendingState: 'state-1',
        requestedProvider: 'instagram',
      },
    });
    mockedAxios.get.mockResolvedValueOnce({ data: { expires_in: 3600 } } as any);

    await expect(new MetaAudienceAuthService().completeConnection(testScope, 'instagram', 'oauth-code', 'state-1'))
      .rejects.toThrow('Meta did not return an access token');

    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
    expect(mockUpsertDiscoveredSources).not.toHaveBeenCalled();
  });

  it('marks the pending auth connection for reconnect when Meta rejects callback token exchange', async () => {
    const providerError = Object.assign(new Error('Invalid OAuth access token'), {
      isAxiosError: true,
      response: {
        status: 401,
        data: { error: { message: 'Invalid OAuth access token' } },
      },
    });
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        pendingState: 'state-1',
        requestedProvider: 'instagram',
      },
    });
    mockedAxios.get.mockRejectedValue(providerError);

    await expect(new MetaAudienceAuthService().completeConnection(testScope, 'instagram', 'oauth-code', 'state-1'))
      .rejects.toThrow('Invalid OAuth access token');

    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'auth-1', status: { not: 'DISCONNECTED' } },
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
    expect(mockUpsertDiscoveredSources).not.toHaveBeenCalled();
  });

  it('exchanges a valid callback code, stores encrypted long-lived credentials, and imports managed sources', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-27T12:00:00.000Z'));

    const tokenExpiresAt = new Date('2026-06-26T12:00:00.000Z');
    const candidates = [
      {
        provider: 'facebook_page' as const,
        externalAccountId: 'page-1',
        externalAccountName: 'Brand Page',
        accessToken: 'page-token',
        metadata: { fanCount: 1200 },
      },
    ];
    const service = new MetaAudienceAuthService();

    mockPrisma.socialAudienceAuthConnection.findUnique
      .mockResolvedValueOnce({
        id: 'auth-1',
        metadata: {
          pendingState: 'state-1',
          requestedProvider: 'facebook_page',
          keep: 'preserved',
        },
      })
      .mockResolvedValueOnce({
        id: 'auth-1',
        metadata: {
          pendingState: 'state-1',
          requestedProvider: 'facebook_page',
          keep: 'preserved',
          source: 'facebook_login_for_business',
          profileName: 'Meta Owner',
        },
      });
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({
      id: 'auth-1',
      userId: 'user-1',
      tokenExpiresAt,
    });
    mockListManagedAudienceCandidates.mockResolvedValue(candidates);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { access_token: 'short-lived-token', expires_in: 3600 } } as any)
      .mockResolvedValueOnce({ data: { access_token: 'long-lived-token', expires_in: 60 * 24 * 60 * 60 } } as any)
      .mockResolvedValueOnce({ data: { id: 'external-user-1', name: 'Meta Owner' } } as any);

    await expect(service.completeConnection(testScope, 'facebook_page', 'oauth-code', 'state-1'))
      .resolves.toBeUndefined();

    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.facebook.com/v20.0/oauth/access_token', expect.objectContaining({
      params: {
        client_id: 'meta-client-id',
        client_secret: 'meta-client-secret',
        redirect_uri: 'https://api.example.com/api/ad-pulse/integrations/facebook-pages/callback',
        code: 'oauth-code',
      },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.facebook.com/v20.0/oauth/access_token', expect.objectContaining({
      params: {
        grant_type: 'fb_exchange_token',
        client_id: 'meta-client-id',
        client_secret: 'meta-client-secret',
        fb_exchange_token: 'short-lived-token',
      },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, 'https://graph.facebook.com/v20.0/me', expect.objectContaining({
      params: {
        access_token: 'long-lived-token',
        fields: 'id,name',
      },
    }));
    expect(mockListManagedAudienceCandidates).toHaveBeenCalledWith('v20.0', 'long-lived-token', {
      userId: 'user-1',
      authConnectionId: 'auth-1',
      externalUserId: 'external-user-1',
      profileName: 'Meta Owner',
    });

    const upsertInput = mockPrisma.socialAudienceAuthConnection.upsert.mock.calls[0][0];
    expect(upsertInput.update).toEqual(expect.objectContaining({
      externalUserId: 'external-user-1',
      encryptedRefreshToken: null,
      tokenExpiresAt,
      status: 'CONNECTED',
      reconnectRequiredAt: null,
      metadata: expect.objectContaining({
        keep: 'preserved',
        source: 'facebook_login_for_business',
        profileName: 'Meta Owner',
      }),
    }));
    expect(upsertInput.update.encryptedAccessToken).not.toBe('long-lived-token');
    expect(tokenEncryptionService.decrypt(upsertInput.update.encryptedAccessToken)).toBe('long-lived-token');
    expect(mockPrisma.socialAudienceAuthConnection.update).toHaveBeenCalledWith({
      where: { id: 'auth-1' },
      data: {
        metadata: {
          keep: 'preserved',
          source: 'facebook_login_for_business',
          profileName: 'Meta Owner',
        },
      },
    });
    expect(mockUpsertDiscoveredSources).toHaveBeenCalledWith({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      candidates,
      importsSelectedOnly: {},
      providers: ['facebook_page'],
      tokenExpiresAt,
      tokenEncryptionService: expect.any(TokenEncryptionService),
    });
    expect(mockConnectSelectedAudienceSources).not.toHaveBeenCalled();
  });

  it('refreshes expiring auth tokens before returning a usable connection', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-27T12:00:00.000Z'));

    const updatedAuthConnection = {
      id: 'auth-1',
      status: 'CONNECTED',
      encryptedAccessToken: 'stored-refreshed-token',
      tokenExpiresAt: new Date('2026-04-27T14:00:00.000Z'),
    };
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(updatedAuthConnection);
    mockedAxios.get.mockResolvedValue({ data: { access_token: 'refreshed-token', expires_in: 7200 } } as any);

    const result = await (new MetaAudienceAuthService() as any).ensureUsableAuthConnection({
      id: 'auth-1',
      encryptedAccessToken: tokenEncryptionService.encrypt('old-token'),
      status: 'CONNECTED',
      tokenExpiresAt: new Date('2026-04-27T12:30:00.000Z'),
    });

    expect(result).toBe(updatedAuthConnection);
    expect(mockedAxios.get).toHaveBeenCalledWith('https://graph.facebook.com/v20.0/oauth/access_token', expect.objectContaining({
      params: {
        grant_type: 'fb_exchange_token',
        client_id: 'meta-client-id',
        client_secret: 'meta-client-secret',
        fb_exchange_token: 'old-token',
      },
    }));
    const updateInput = mockPrisma.socialAudienceAuthConnection.updateMany.mock.calls[0][0];
    expect(updateInput).toEqual(expect.objectContaining({
      where: { id: 'auth-1', status: 'CONNECTED', encryptedAccessToken: expect.any(String) },
      data: expect.objectContaining({
        tokenExpiresAt: new Date('2026-04-27T14:00:00.000Z'),
        status: 'CONNECTED',
        reconnectRequiredAt: null,
      }),
    }));
    expect(tokenEncryptionService.decrypt(updateInput.data.encryptedAccessToken)).toBe('refreshed-token');
  });

  it('returns a connected auth connection unchanged when the token is still fresh', async () => {
    const authConnection = {
      id: 'auth-1',
      encryptedAccessToken: tokenEncryptionService.encrypt('fresh-token'),
      status: 'CONNECTED',
      tokenExpiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
    };

    await expect((new MetaAudienceAuthService() as any).ensureUsableAuthConnection(authConnection))
      .resolves.toBe(authConnection);

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalled();
  });

  it('refreshes managed source discovery with the stored auth token and reloads the connection', async () => {
    const tokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const authConnection = {
      id: 'auth-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      encryptedAccessToken: tokenEncryptionService.encrypt('managed-source-token'),
      status: 'CONNECTED',
      tokenExpiresAt,
    };
    const reloadedConnection = { ...authConnection, metadata: { sourceCount: 1 } };
    const candidates = [
      {
        provider: 'instagram' as const,
        externalAccountId: 'ig-1',
        externalAccountName: '@brand',
        accessToken: 'ig-token',
        metadata: { followers: 1200 },
      },
    ];
    mockListManagedAudienceCandidates.mockResolvedValue(candidates);
    mockPrisma.socialAudienceAuthConnection.findUniqueOrThrow.mockResolvedValue(reloadedConnection);

    await expect(new MetaAudienceAuthService().refreshManagedSources(authConnection as any, 'instagram'))
      .resolves.toBe(reloadedConnection);

    expect(mockListManagedAudienceCandidates).toHaveBeenCalledWith('v20.0', 'managed-source-token', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      externalUserId: undefined,
      profileName: null,
    });
    expect(mockUpsertDiscoveredSources).toHaveBeenCalledWith({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      encryptedAuthToken: authConnection.encryptedAccessToken,
      refresh: true,
      candidates,
      importsSelectedOnly: {},
      providers: ['instagram'],
      tokenExpiresAt,
      tokenEncryptionService: expect.any(TokenEncryptionService),
    });
    expect(mockConnectSelectedAudienceSources).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceAuthConnection.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: 'auth-1' } });
  });

  it('marks the auth connection for reconnect when a token refresh is rejected by Meta', async () => {
    const providerError = Object.assign(new Error('Forbidden'), {
      isAxiosError: true,
      response: {
        status: 403,
        data: { error: { message: 'Invalid OAuth access token' } },
      },
    });
    mockedAxios.get.mockRejectedValue(providerError);

    await expect((new MetaAudienceAuthService() as any).ensureUsableAuthConnection({
      id: 'auth-1',
      encryptedAccessToken: tokenEncryptionService.encrypt('expired-token'),
      status: 'CONNECTED',
      tokenExpiresAt: new Date('2020-01-01T00:00:00.000Z'),
    })).rejects.toThrow('Reconnect Meta audience sources to continue');

    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'auth-1', encryptedAccessToken: expect.any(String), status: { not: 'DISCONNECTED' } },
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
  });
});
