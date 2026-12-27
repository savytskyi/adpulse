const mockPrisma = {
  $executeRaw: jest.fn(),
  $queryRaw: jest.fn(),
  $transaction: jest.fn((operations: Array<Promise<unknown>> | ((tx: any) => Promise<unknown>)) => (
    typeof operations === 'function' ? operations(mockPrisma) : Promise.all(operations)
  )),
};

jest.mock('../../../modules/adPulse/lifecycle/providerDisconnect', () => ({
  // The real transaction, revocation and scheduling run in integration/dataLifecycle.test.ts.
  disconnectProviderAccess: jest.fn(async (_workspaceId: string, _provider: string, clear: (tx: unknown) => Promise<unknown>) => {
    const database = jest.requireMock('../../../lib/database');
    await clear(database.default ?? database);
    return [];
  }),
}));
jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/workspaceTransaction', () => ({
  workspaceTransaction: jest.fn(async (_id, task) => mockPrisma.$transaction(task)),
}));
jest.mock('axios');
jest.mock('../../../modules/adPulse/organicSocial/syncService', () => ({
  organicSocialSyncService: { syncProvider: jest.fn().mockResolvedValue({ syncedAccountCount: 0, syncedDays: 0 }) },
}));

import axios from 'axios';
import { createHash } from 'node:crypto';
import { storeOAuthState } from '../../../utils/oauthState';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { OrganicSocialAuthService } from '../../../modules/adPulse/organicSocial/authService';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

const envKeys = [
  'BACKEND_URL',
  'FRONTEND_URL',
  'AD_PULSE_X_ORGANIC_CLIENT_ID',
  'AD_PULSE_X_ORGANIC_CLIENT_SECRET',
  'AD_PULSE_X_ORGANIC_REDIRECT_URI',
  'AD_PULSE_THREADS_ORGANIC_CLIENT_ID',
  'AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET',
  'AD_PULSE_THREADS_ORGANIC_REDIRECT_URI',
  'AD_PULSE_THREADS_ORGANIC_API_VERSION',
  'AD_PULSE_REDDIT_ORGANIC_CLIENT_ID',
  'AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET',
  'AD_PULSE_REDDIT_ORGANIC_REDIRECT_URI',
  'AD_PULSE_REDDIT_ORGANIC_USER_AGENT',
  'AD_PULSE_META_AUDIENCE_APP_ID',
  'AD_PULSE_META_AUDIENCE_APP_SECRET',
  'AD_PULSE_TOKEN_ENCRYPTION_KEY',
  'TOKEN_ENCRYPTION_KEY',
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

function connectedOverviewRows(provider: string, externalAccountId: string, externalAccountName: string) {
  return [
    [{
      id: 'auth-1',
      provider,
      externalUserId: externalAccountId,
      encryptedAccessToken: 'encrypted-access',
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      scopes: null,
      status: 'CONNECTED',
      lastSyncedAt: null,
      reconnectRequiredAt: null,
      metadata: null,
    }],
    [{
      id: 'connection-1',
      provider,
      externalAccountId,
      externalAccountName,
      status: 'CONNECTED',
      authStatus: 'CONNECTED',
      lastSyncedAt: null,
      metadata: { username: externalAccountName },
    }],
  ];
}

function rawSqlCall(index: number) {
  return Array.from(mockPrisma.$executeRaw.mock.calls[index]?.[0] || []).join(' ');
}

function rawQuerySqlCall(index: number) {
  const sql = mockPrisma.$queryRaw.mock.calls[index]?.[0] as { strings?: unknown } | undefined;
  if (Array.isArray(sql?.strings)) {
    return sql.strings.join(' ');
  }

  return JSON.stringify(sql || '');
}

describe('OrganicSocialAuthService', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    mockPrisma.$queryRaw.mockReset();
    mockedAxios.get.mockReset();
    mockedAxios.post.mockReset();
    process.env.BACKEND_URL = 'https://api.example.com';
    process.env.FRONTEND_URL = 'https://app.example.com';
    process.env.AD_PULSE_X_ORGANIC_CLIENT_ID = 'x-client-id';
    process.env.AD_PULSE_X_ORGANIC_CLIENT_SECRET = 'x-client-secret';
    process.env.AD_PULSE_THREADS_ORGANIC_CLIENT_ID = 'threads-client-id';
    process.env.AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET = 'threads-client-secret';
    process.env.AD_PULSE_THREADS_ORGANIC_API_VERSION = 'v1.0';
    process.env.AD_PULSE_REDDIT_ORGANIC_CLIENT_ID = 'reddit-client-id';
    process.env.AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET = 'reddit-client-secret';
    process.env.AD_PULSE_REDDIT_ORGANIC_USER_AGENT = 'ad-pulse-tests/1.0';
    process.env.AD_PULSE_META_AUDIENCE_APP_ID = 'meta-app-id';
    process.env.AD_PULSE_META_AUDIENCE_APP_SECRET = 'meta-app-secret';
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
  });

  afterEach(() => {
    restoreEnv();
    jest.useRealTimers();
  });

  it('starts X OAuth with PKCE and stores pending state metadata', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([]);

    const result = await new OrganicSocialAuthService().startConnection(testScope, 'x');
    const authUrl = new URL(result.authUrl);

    expect(result).toEqual({ mode: 'oauth', authUrl: expect.any(String), state: expect.any(String) });
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe('https://x.com/i/oauth2/authorize');
    expect(authUrl.searchParams.get('client_id')).toBe('x-client-id');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://api.example.com/api/ad-pulse/integrations/organic-social/x/callback');
    expect(authUrl.searchParams.get('scope')).toBe('tweet.read users.read offline.access');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrl.searchParams.get('code_challenge')).toEqual(expect.any(String));
    expect(authUrl.searchParams.get('state')).toBe(result.state);
    expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    const json = mockPrisma.$executeRaw.mock.calls[0].find(
      (part: unknown) => typeof part === 'string' && part.includes('encryptedCodeVerifier'),
    ) as string;
    const metadata = JSON.parse(json);
    expect(json).not.toContain(result.state);
    expect(metadata.pendingState).toBe(storeOAuthState(result.state));
    expect(metadata).not.toHaveProperty('codeVerifier');
    const verifier = tokenEncryptionService.decrypt(metadata.encryptedCodeVerifier)!;
    const expectedChallenge = createHash('sha256').update(verifier).digest('base64url');
    expect(authUrl.searchParams.get('code_challenge')).toBe(expectedChallenge);
  });

  it('builds a frontend callback redirect for direct organic OAuth providers', () => {
    const redirectUrl = new URL(new OrganicSocialAuthService().buildCallbackRedirectUrl('reddit', {
      code: 'code-1',
      state: 'state-1',
      error: null,
      error_description: null,
    }));

    expect(`${redirectUrl.origin}${redirectUrl.pathname}`).toBe('https://app.example.com/app/integrations');
    expect(redirectUrl.searchParams.get('organicSocialProvider')).toBe('reddit');
    expect(redirectUrl.searchParams.get('code')).toBe('code-1');
    expect(redirectUrl.searchParams.get('state')).toBe('state-1');
    expect(redirectUrl.searchParams.has('organicSocialAuthError')).toBe(false);

    const errorRedirectUrl = new URL(new OrganicSocialAuthService().buildCallbackRedirectUrl('x', {
      code: null,
      state: 'state-2',
      error: 'access_denied',
      error_description: 'User denied access',
    }));

    expect(errorRedirectUrl.searchParams.get('organicSocialProvider')).toBe('x');
    expect(errorRedirectUrl.searchParams.get('state')).toBe('state-2');
    expect(errorRedirectUrl.searchParams.get('organicSocialAuthError')).toBe('access_denied');
    expect(errorRedirectUrl.searchParams.has('code')).toBe(false);
  });

  it('exchanges an X OAuth code with the stored verifier and saves the connected profile', async () => {
    const [authRows, connectionRows] = connectedOverviewRows('x', 'x-user-1', 'brand_x');
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'auth-1', provider: 'x', metadata: { pendingState: storeOAuthState('state-1'), encryptedCodeVerifier: tokenEncryptionService.encrypt('verifier-1') } }])
      .mockResolvedValueOnce([{ id: 'auth-1' }])
      .mockResolvedValueOnce(authRows)
      .mockResolvedValueOnce(connectionRows)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'x-access-token',
        refresh_token: 'x-refresh-token',
        expires_in: 7200,
        scope: 'tweet.read users.read offline.access',
        token_type: 'bearer',
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: {
          id: 'x-user-1',
          username: 'brand_x',
          name: 'Brand X',
        },
      },
    } as any);

    const result = await new OrganicSocialAuthService().completeConnection(testScope, 'x', 'code-1', 'state-1');

    expect(mockedAxios.post).toHaveBeenCalledWith('https://api.x.com/2/oauth2/token', expect.stringContaining('code_verifier=verifier-1'), expect.objectContaining({
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: expect.stringMatching(/^Basic /),
      },
    }));
    const xTokenRequestBody = mockedAxios.post.mock.calls[0][1] as string;
    expect(xTokenRequestBody).not.toContain('client_id=');
    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.x.com/2/users/me', expect.objectContaining({
      headers: { Authorization: 'Bearer x-access-token' },
      params: { 'user.fields': 'id,name,username,profile_image_url,public_metrics' },
    }));
    expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(3);
    expect(rawSqlCall(1)).toContain('AND "externalAccountId" <>');
    expect(result.connections).toEqual([expect.objectContaining({
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'brand_x',
      status: 'CONNECTED',
    })]);
    const databaseWrites = JSON.stringify([
      ...mockPrisma.$executeRaw.mock.calls,
      ...mockPrisma.$queryRaw.mock.calls,
    ]);
    expect(databaseWrites).not.toContain('x-access-token');
    expect(databaseWrites).not.toContain('x-refresh-token');
    expect(databaseWrites).not.toContain('access_token');
  });

  it('uses body client_id instead of Basic auth for public X OAuth clients', async () => {
    delete process.env.AD_PULSE_X_ORGANIC_CLIENT_SECRET;
    const [authRows, connectionRows] = connectedOverviewRows('x', 'x-user-1', 'brand_x');
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'auth-1', provider: 'x', metadata: { pendingState: 'state-1', codeVerifier: 'verifier-1' } }])
      .mockResolvedValueOnce([{ id: 'auth-1' }])
      .mockResolvedValueOnce(authRows)
      .mockResolvedValueOnce(connectionRows)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'x-access-token',
        refresh_token: 'x-refresh-token',
        expires_in: 7200,
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: {
          id: 'x-user-1',
          username: 'brand_x',
          name: 'Brand X',
        },
      },
    } as any);

    await new OrganicSocialAuthService().completeConnection(testScope, 'x', 'code-1', 'state-1');

    expect(mockedAxios.post).toHaveBeenCalledWith('https://api.x.com/2/oauth2/token', expect.stringContaining('client_id=x-client-id'), expect.objectContaining({
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }));
  });

  it('exchanges a Threads code for a long-lived token before fetching the profile', async () => {
    const [authRows, connectionRows] = connectedOverviewRows('threads', 'threads-user-1', 'threads_brand');
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'auth-1', provider: 'threads', metadata: { pendingState: 'state-1' } }])
      .mockResolvedValueOnce([{ id: 'auth-1' }])
      .mockResolvedValueOnce(authRows)
      .mockResolvedValueOnce(connectionRows)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    mockedAxios.post.mockResolvedValueOnce({ data: { access_token: 'threads-short-token', token_type: 'bearer' } } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { access_token: 'threads-long-token', expires_in: 5184000, token_type: 'bearer' } } as any)
      .mockResolvedValueOnce({ data: { id: 'threads-user-1', username: 'threads_brand', name: 'Threads Brand' } } as any);

    await new OrganicSocialAuthService().completeConnection(testScope, 'threads', 'code-1', 'state-1');

    expect(mockedAxios.post).toHaveBeenCalledWith('https://graph.threads.net/oauth/access_token', expect.stringContaining('grant_type=authorization_code'), expect.objectContaining({
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.threads.net/access_token', expect.objectContaining({
      params: {
        grant_type: 'th_exchange_token',
        client_secret: 'threads-client-secret',
        access_token: 'threads-short-token',
      },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.threads.net/v1.0/me', expect.objectContaining({
      params: {
        access_token: 'threads-long-token',
        fields: 'id,username,name,threads_profile_picture_url',
      },
    }));
  });

  it('exchanges a Reddit code with client credentials and fetches the account profile', async () => {
    const [authRows, connectionRows] = connectedOverviewRows('reddit', 'reddit-user-1', 'brandreddit');
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'auth-1', provider: 'reddit', metadata: { pendingState: 'state-1' } }])
      .mockResolvedValueOnce([{ id: 'auth-1' }])
      .mockResolvedValueOnce(authRows)
      .mockResolvedValueOnce(connectionRows)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'reddit-access-token',
        refresh_token: 'reddit-refresh-token',
        expires_in: 3600,
        scope: 'identity history',
        token_type: 'bearer',
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({ data: { id: 'reddit-user-1', name: 'brandreddit' } } as any);

    await new OrganicSocialAuthService().completeConnection(testScope, 'reddit', 'code-1', 'state-1');

    expect(mockedAxios.post).toHaveBeenCalledWith('https://www.reddit.com/api/v1/access_token', expect.stringContaining('grant_type=authorization_code'), expect.objectContaining({
      auth: {
        username: 'reddit-client-id',
        password: 'reddit-client-secret',
      },
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'ad-pulse-tests/1.0',
      },
    }));
    expect(mockedAxios.get).toHaveBeenCalledWith('https://oauth.reddit.com/api/v1/me', expect.objectContaining({
      headers: {
        Authorization: 'Bearer reddit-access-token',
        'User-Agent': 'ad-pulse-tests/1.0',
      },
    }));
  });

  it('rejects invalid OAuth state before exchanging provider tokens', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'auth-1', provider: 'reddit', metadata: { pendingState: 'expected-state' } }]);

    await expect(new OrganicSocialAuthService().completeConnection(testScope, 'reddit', 'code-1', 'wrong-state'))
      .rejects.toThrow('Invalid organic social connection state');

    expect(mockedAxios.post).not.toHaveBeenCalled();
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('does not rewrite internal token encryption failures as provider OAuth errors', async () => {
    delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
    delete process.env.TOKEN_ENCRYPTION_KEY;
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'auth-1', provider: 'reddit', metadata: { pendingState: 'state-1' } }]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'reddit-access-token',
        refresh_token: 'reddit-refresh-token',
        expires_in: 3600,
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({ data: { id: 'reddit-user-1', name: 'brandreddit' } } as any);

    await expect(new OrganicSocialAuthService().completeConnection(testScope, 'reddit', 'code-1', 'state-1'))
      .rejects.toThrow('AD_PULSE_TOKEN_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is required');

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects Meta-owned providers so they stay on the Meta audience flow', async () => {
    await expect(new OrganicSocialAuthService().startConnection(testScope, 'instagram'))
      .rejects.toThrow('Use the Meta audience connection for Facebook Page and Instagram organic social access');

    await expect(new OrganicSocialAuthService().completeConnection(testScope, 'facebook_page', 'code-1', 'state-1'))
      .rejects.toThrow('Use the Meta audience connection for Facebook Page and Instagram organic social access');

    await expect(new OrganicSocialAuthService().disconnectProvider(testScope, 'facebook_page'))
      .rejects.toThrow('Use the Meta audience connection for Facebook Page and Instagram organic social access');

    expect(() => new OrganicSocialAuthService().buildCallbackRedirectUrl('instagram', {
      code: 'code-1',
      state: 'state-1',
    })).toThrow('Use the Meta audience connection for Facebook Page and Instagram organic social access');
  });

  it('clears direct organic sync state and pending OAuth metadata when disconnecting', async () => {
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await new OrganicSocialAuthService().disconnectProvider(testScope, 'reddit');

    const authDisconnectSql = rawSqlCall(0);
    const connectionDisconnectSql = rawSqlCall(1);
    expect(authDisconnectSql).toContain('UPDATE "OrganicSocialAuthConnection"');
    expect(authDisconnectSql).toContain('"lastSyncedAt" = NULL');
    expect(authDisconnectSql).toContain('"metadata" = CASE');
    expect(authDisconnectSql).toContain("ELSE \"metadata\" - 'pendingState' - 'pendingConnectionAttempt' - 'codeVerifier'");
    expect(connectionDisconnectSql).toContain('UPDATE "OrganicSocialConnection"');
    expect(connectionDisconnectSql).toContain('"lastSyncedAt" = NULL');
    expect(mockPrisma.$executeRaw.mock.calls[0]).toEqual(expect.arrayContaining(['user-1', 'reddit']));
    expect(mockPrisma.$executeRaw.mock.calls[1]).toEqual(expect.arrayContaining(['user-1', 'reddit']));
  });

  it('disconnects stale same-provider accounts when OAuth completes for a different profile', async () => {
    const [authRows, connectionRows] = connectedOverviewRows('reddit', 'reddit-user-2', 'newreddit');
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{ id: 'auth-1', provider: 'reddit', metadata: { pendingState: 'state-1' } }])
      .mockResolvedValueOnce([{ id: 'auth-1' }])
      .mockResolvedValueOnce(authRows)
      .mockResolvedValueOnce(connectionRows)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'reddit-access-token-2',
        refresh_token: 'reddit-refresh-token-2',
        expires_in: 3600,
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({ data: { id: 'reddit-user-2', name: 'newreddit' } } as any);

    await new OrganicSocialAuthService().completeConnection(testScope, 'reddit', 'code-1', 'state-1');

    const staleDisconnectSql = rawSqlCall(1);
    expect(staleDisconnectSql).toContain('UPDATE "OrganicSocialConnection"');
    expect(staleDisconnectSql).toContain('"status" =');
    expect(staleDisconnectSql).toContain('"lastSyncedAt" = NULL');
    expect(staleDisconnectSql).toContain('AND "externalAccountId" <>');
    expect(mockPrisma.$executeRaw.mock.calls[1]).toEqual(expect.arrayContaining(['user-1', 'reddit', 'reddit-user-2']));
  });

  it('only shows direct organic connections with matching non-disconnected auth rows', async () => {
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await new OrganicSocialAuthService().getOverview(testScope);

    const directConnectionsSql = rawQuerySqlCall(1);
    expect(directConnectionsSql).toContain('FROM "OrganicSocialConnection" c');
    expect(directConnectionsSql).toContain('JOIN "OrganicSocialAuthConnection" a ON a."id" = c."authConnectionId"');
    expect(directConnectionsSql).toContain('a."status" AS "authStatus"');
    expect(directConnectionsSql).toContain('c."status" <>');
    expect(directConnectionsSql).toContain('a."status" <>');
    expect(directConnectionsSql).toContain('a."externalUserId" = c."externalAccountId"');
  });

  it('marks direct organic connections reconnect-required when the auth row needs reconnect', async () => {
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{
        id: 'auth-1',
        provider: 'x',
        externalUserId: 'x-user-1',
        encryptedAccessToken: 'encrypted-access',
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        scopes: null,
        status: 'RECONNECT_REQUIRED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
        metadata: null,
      }])
      .mockResolvedValueOnce([{
        id: 'connection-1',
        provider: 'x',
        externalAccountId: 'x-user-1',
        externalAccountName: 'Brand X',
        status: 'CONNECTED',
        authStatus: 'RECONNECT_REQUIRED',
        lastSyncedAt: null,
        metadata: null,
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await new OrganicSocialAuthService().getOverview(testScope);

    expect(result.connections).toEqual([expect.objectContaining({
      provider: 'x',
      status: 'RECONNECT_REQUIRED',
    })]);
    expect(result.statuses.find((status) => status.provider === 'x')).toEqual(expect.objectContaining({
      status: 'RECONNECT_REQUIRED',
      connectedAccountCount: 1,
    }));
  });

  it('shows selected Meta audience sources in the organic social overview', async () => {
    const lastSyncedAt = new Date('2026-06-10T12:00:00.000Z');
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: 'page-source-1',
        provider: 'FACEBOOK_PAGE',
        externalAccountId: 'page-1',
        externalAccountName: 'Brand Page',
        status: 'CONNECTED',
        authStatus: 'CONNECTED',
        metadata: { category: 'Software' },
      }])
      .mockResolvedValueOnce([{
        provider: 'facebook_page',
        externalAccountId: 'page-1',
        lastSyncedAt,
      }]);

    const result = await new OrganicSocialAuthService().getOverview(testScope);

    const metaSourcesSql = rawQuerySqlCall(2);
    expect(metaSourcesSql).toContain('AND a."status" <>');
    expect(result.connections).toEqual([expect.objectContaining({
      id: 'page-source-1',
      provider: 'facebook_page',
      externalAccountId: 'page-1',
      externalAccountName: 'Brand Page',
      status: 'CONNECTED',
      lastSyncedAt: lastSyncedAt.toISOString(),
      metadata: expect.objectContaining({ managedBy: 'meta_audience' }),
    })]);
    expect(result.statuses.find((status) => status.provider === 'facebook_page')).toEqual(expect.objectContaining({
      status: 'CONNECTED',
      connectedAccountCount: 1,
      isConfigured: true,
      lastSyncedAt: lastSyncedAt.toISOString(),
    }));
  });
});
