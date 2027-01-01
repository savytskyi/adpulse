const mockPrisma = {
  socialAudienceAuthConnection: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
  },
  messagingConnection: {
    findMany: jest.fn(),
  },
};

const mockAssertActiveSubscription = jest.fn();
const mockListManagedAudienceCandidates = jest.fn();
const mockConnectMetaMessagingAccount = jest.fn();
const mockRandomUUID = jest.fn();
const mockLogger = {
  info: jest.fn(),
  warn: jest.fn(),
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: Object.assign(mockPrisma, { $executeRaw: jest.fn(), $transaction: (work: (tx: unknown) => unknown) => work(mockPrisma) }),
}));

jest.mock('../../../lib/logger', () => ({
  logger: mockLogger,
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: mockAssertActiveSubscription,
  assertActiveWorkspaceSubscription: mockAssertActiveSubscription,
}));

jest.mock('../../../modules/adPulse/socialAudience/metaAudienceDiscovery', () => ({
  listManagedAudienceCandidates: mockListManagedAudienceCandidates,
}));

jest.mock('../../../modules/adPulse/conversations/messagingSubscriptionService', () => ({
  messagingSubscriptionService: {
    connectMetaMessagingAccount: mockConnectMetaMessagingAccount,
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
import { MetaMessagingAuthService } from '../../../modules/adPulse/conversations/metaMessagingAuthService';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

const envKeys = [
  'AD_PULSE_TOKEN_ENCRYPTION_KEY',
  'AD_PULSE_META_MESSAGING_APP_ID',
  'AD_PULSE_META_MESSAGING_APP_SECRET',
  'AD_PULSE_META_MESSAGING_API_VERSION',
  'AD_PULSE_META_MESSAGING_CONFIG_ID',
  'AD_PULSE_META_MESSAGING_REDIRECT_URI',
  'AD_PULSE_INSTAGRAM_MESSAGING_CONFIG_ID',
  'AD_PULSE_META_APP_ID',
  'AD_PULSE_META_APP_SECRET',
  'FACEBOOK_APP_ID',
  'FACEBOOK_APP_SECRET',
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

describe('MetaMessagingAuthService', () => {
  const tokenEncryptionService = new TokenEncryptionService();

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();

    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-encryption-key-for-meta-messaging';
    process.env.AD_PULSE_META_MESSAGING_APP_ID = 'meta-messaging-client-id';
    process.env.AD_PULSE_META_MESSAGING_APP_SECRET = 'meta-messaging-client-secret';
    process.env.AD_PULSE_META_MESSAGING_API_VERSION = '20.0';
    process.env.AD_PULSE_META_MESSAGING_REDIRECT_URI = 'https://api.example.com/api/ad-pulse/integrations/meta-messaging/callback';
    process.env.BACKEND_URL = 'https://api.example.com';
    process.env.FRONTEND_URL = 'https://app.example.com';
    delete process.env.AD_PULSE_META_MESSAGING_CONFIG_ID;
    delete process.env.AD_PULSE_INSTAGRAM_MESSAGING_CONFIG_ID;
    delete process.env.AD_PULSE_META_APP_ID;
    delete process.env.AD_PULSE_META_APP_SECRET;
    delete process.env.FACEBOOK_APP_ID;
    delete process.env.FACEBOOK_APP_SECRET;

    mockRandomUUID.mockReturnValue('state-1');
    mockAssertActiveSubscription.mockResolvedValue(undefined);
    mockListManagedAudienceCandidates.mockResolvedValue([]);
    mockConnectMetaMessagingAccount.mockResolvedValue({ id: 'messaging-connection-1' });
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({ id: 'auth-1' });
    mockPrisma.socialAudienceAuthConnection.update.mockResolvedValue({ id: 'auth-1' });
    mockPrisma.messagingConnection.findMany.mockResolvedValue([]);
    mockedAxios.get.mockReset();
  });

  afterEach(() => {
    restoreEnv();
    jest.useRealTimers();
  });

  it('starts isolated Meta messaging OAuth with messaging scopes', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: { keep: 'value' },
    });

    const result = await new MetaMessagingAuthService().startConnection(testScope, 'instagram_messaging');
    const authUrl = new URL(result.authUrl);

    expect(mockAssertActiveSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(result.state).toBe('instagram_messaging:state-1');
    expect(authUrl.searchParams.get('auth_type')).toBe('rerequest');
    expect(authUrl.searchParams.get('client_id')).toBe('meta-messaging-client-id');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://api.example.com/api/ad-pulse/integrations/meta-messaging/callback');
    expect(authUrl.searchParams.get('scope')).toContain('instagram_manage_messages');
    expect(authUrl.searchParams.get('scope')).toContain('pages_messaging');
    expect(authUrl.searchParams.get('scope')).not.toContain('read_insights');
    expect(authUrl.searchParams.get('config_id')).toBeNull();
    expect(mockPrisma.socialAudienceAuthConnection.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_provider: {
          workspaceId: 'workspace-1',
          provider: 'meta_messaging',
        },
      },
      update: {
        metadata: {
          keep: 'value',
          pendingState: storeOAuthState('instagram_messaging:state-1'),
          requestedProvider: 'instagram_messaging',
        },
      },
      create: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'meta_messaging',
        metadata: {
          pendingState: storeOAuthState('instagram_messaging:state-1'),
          requestedProvider: 'instagram_messaging',
        },
      },
    });
  });

  it('uses a dedicated Meta messaging business login config when configured', async () => {
    process.env.AD_PULSE_META_MESSAGING_CONFIG_ID = 'instagram-business-login-config-1';

    const result = await new MetaMessagingAuthService().startConnection(testScope, 'instagram_messaging');
    const authUrl = new URL(result.authUrl);

    expect(authUrl.searchParams.get('auth_type')).toBe('rerequest');
    expect(authUrl.searchParams.get('config_id')).toBe('instagram-business-login-config-1');
    expect(authUrl.searchParams.get('override_default_response_type')).toBe('true');
    expect(authUrl.searchParams.get('scope')).toBeNull();
    expect(authUrl.searchParams.get('return_scopes')).toBeNull();
  });

  it('builds frontend callback redirects with the messaging provider from state', () => {
    const redirectUrl = new URL(new MetaMessagingAuthService().buildCallbackRedirectUrl({
      code: 'oauth-code',
      state: 'facebook_messenger:state-1',
      error_reason: 'user_denied',
    }));

    expect(`${redirectUrl.origin}${redirectUrl.pathname}`).toBe('https://app.example.com/app/integrations');
    expect(redirectUrl.searchParams.get('platform')).toBe('meta-messaging');
    expect(redirectUrl.searchParams.get('messagingProvider')).toBe('facebook_messenger');
    expect(redirectUrl.searchParams.get('code')).toBe('oauth-code');
    expect(redirectUrl.searchParams.get('state')).toBe('facebook_messenger:state-1');
    expect(redirectUrl.searchParams.get('messagingAuthError')).toBe('user_denied');
  });

  it('completes OAuth and stores selectable messaging candidates without touching audience sources', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-12T12:00:00.000Z'));
    let savedMetadata: Record<string, unknown> | null = null;
    const tokenExpiresAt = new Date('2026-07-11T12:00:00.000Z');

    mockPrisma.socialAudienceAuthConnection.findUnique.mockImplementation(async () => {
      if (!savedMetadata) {
        return {
          id: 'auth-1',
          metadata: {
            pendingState: 'instagram_messaging:state-1',
            requestedProvider: 'instagram_messaging',
            keep: 'preserved',
          },
        };
      }

      return {
        id: 'auth-1',
        status: 'CONNECTED',
        metadata: savedMetadata,
      };
    });
    mockPrisma.socialAudienceAuthConnection.upsert.mockImplementation(async (input: any) => {
      savedMetadata = input.update.metadata;
      return { id: 'auth-1', tokenExpiresAt };
    });
    mockPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      { providerAccountId: 'ig-1', status: 'connected', lastError: null },
    ]);
    mockListManagedAudienceCandidates.mockResolvedValue([
      {
        provider: 'facebook_page',
        externalAccountId: 'page-1',
        externalAccountName: 'Brand Page',
        accessToken: 'page-token-1',
        metadata: { category: 'education' },
      },
      {
        provider: 'instagram',
        externalAccountId: 'ig-1',
        externalAccountName: '@brand',
        accessToken: 'ig-token-1',
        parentExternalAccountId: 'page-1',
        metadata: { linkedPageId: 'page-1' },
      },
    ]);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { access_token: 'short-lived-token', expires_in: 3600 } } as any)
      .mockResolvedValueOnce({ data: { access_token: 'long-lived-token', expires_in: 60 * 24 * 60 * 60 } } as any)
      .mockResolvedValueOnce({ data: { id: 'external-user-1', name: 'Meta Owner' } } as any);

    const result = await new MetaMessagingAuthService().completeConnection(testScope, 'instagram_messaging', 'oauth-code', 'instagram_messaging:state-1');

    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.facebook.com/v20.0/oauth/access_token', expect.objectContaining({
      params: {
        client_id: 'meta-messaging-client-id',
        client_secret: 'meta-messaging-client-secret',
        redirect_uri: 'https://api.example.com/api/ad-pulse/integrations/meta-messaging/callback',
        code: 'oauth-code',
      },
    }));
    expect(mockListManagedAudienceCandidates).toHaveBeenCalledWith('v20.0', 'long-lived-token', {
      userId: 'user-1',
      authConnectionId: 'auth-1',
      externalUserId: 'external-user-1',
      profileName: 'Meta Owner',
    });

    const upsertInput = mockPrisma.socialAudienceAuthConnection.upsert.mock.calls[0][0];
    expect(tokenEncryptionService.decrypt(upsertInput.update.encryptedAccessToken)).toBe('long-lived-token');
    expect(upsertInput.update.status).toBe('CONNECTED');
    expect(savedMetadata).toEqual(expect.objectContaining({
      keep: 'preserved',
      profileName: 'Meta Owner',
      source: 'facebook_login_for_business',
      messagingCandidatesRefreshedAt: '2026-05-12T12:00:00.000Z',
    }));
    expect(savedMetadata?.pendingState).toBeUndefined();
    expect(savedMetadata?.requestedProvider).toBeUndefined();
    const storedCandidates = savedMetadata?.messagingCandidates as Array<Record<string, unknown>>;
    expect(storedCandidates).toHaveLength(2);
    expect(storedCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'facebook_messenger:page-1',
        provider: 'facebook_messenger',
        providerAccountId: 'page-1',
      }),
      expect.objectContaining({
        id: 'instagram_messaging:ig-1',
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
      }),
    ]));
    expect(tokenEncryptionService.decrypt(storedCandidates.find((candidate) => candidate.id === 'instagram_messaging:ig-1')?.encryptedAccessToken as string)).toBe('ig-token-1');
    expect(result).toEqual(expect.objectContaining({
      provider: 'instagram_messaging',
      authStatus: 'CONNECTED',
      selectedAccountIds: ['instagram_messaging:ig-1'],
      accounts: [expect.objectContaining({
        id: 'instagram_messaging:ig-1',
        displayName: '@brand',
        status: 'CONNECTED',
      })],
    }));
  });

  it('connects selected messaging candidates without selecting audience rows', async () => {
    const encryptedAccessToken = tokenEncryptionService.encrypt('ig-token-1');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'CONNECTED',
      metadata: {
        messagingCandidates: [{
          id: 'instagram_messaging:ig-1',
          provider: 'instagram_messaging',
          sourceProvider: 'instagram',
          providerAccountId: 'ig-1',
          displayName: '@brand',
          encryptedAccessToken,
          tokenExpiresAt: '2026-07-11T12:00:00.000Z',
          metadata: { linkedPageId: 'page-1' },
        }],
      },
    });
    mockPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      { providerAccountId: 'ig-1', status: 'connected', lastError: null },
    ]);

    await new MetaMessagingAuthService().selectAccounts(testScope, 'instagram_messaging', ['instagram_messaging:ig-1']);

    expect(mockConnectMetaMessagingAccount).toHaveBeenCalledWith({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      displayName: '@brand',
      encryptedAccessToken,
      tokenExpiresAt: new Date('2026-07-11T12:00:00.000Z'),
      metadata: {
        linkedPageId: 'page-1',
        setupMode: 'meta_messaging_oauth_selection',
        sourceProvider: 'instagram',
        metaMessagingAuthConnectionId: 'auth-1',
      },
      requireSubscriptionToken: true,
    });
    expect(mockPrisma.messagingConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 'user-1',
        provider: 'instagram_messaging',
      }),
    }));
  });

  it('fails Instagram selection when the subscribed account is persisted with an error status', async () => {
    const encryptedCandidateToken = tokenEncryptionService.encrypt('page-token-1');
    const encryptedAuthToken = tokenEncryptionService.encrypt('user-token-1');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'CONNECTED',
      encryptedAccessToken: encryptedAuthToken,
      metadata: {
        messagingCandidates: [{
          id: 'instagram_messaging:ig-1',
          provider: 'instagram_messaging',
          sourceProvider: 'instagram',
          providerAccountId: 'ig-1',
          displayName: '@brand',
          encryptedAccessToken: encryptedCandidateToken,
          tokenExpiresAt: '2026-07-11T12:00:00.000Z',
          metadata: { linkedPageId: 'page-1' },
        }],
      },
    });
    mockConnectMetaMessagingAccount.mockResolvedValueOnce({
      id: 'messaging-connection-1',
      status: 'error',
      lastError: '(#3) Application does not have the granular permission to make this API call.',
    });

    await expect(new MetaMessagingAuthService().selectAccounts(testScope, 'instagram_messaging', ['instagram_messaging:ig-1']))
      .rejects.toThrow('(#3) Application does not have the granular permission to make this API call.');

    expect(mockConnectMetaMessagingAccount).toHaveBeenCalledTimes(1);
    expect(mockConnectMetaMessagingAccount).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      encryptedAccessToken: encryptedCandidateToken,
    }));
    expect(mockConnectMetaMessagingAccount).not.toHaveBeenCalledWith(expect.objectContaining({
      encryptedAccessToken: encryptedAuthToken,
    }));
    expect(mockLogger.warn).toHaveBeenCalledWith('meta_messaging_oauth_selection_failed', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram_messaging',
      accountId: 'instagram_messaging:ig-1',
      providerAccountId: 'ig-1',
      error: '(#3) Application does not have the granular permission to make this API call.',
    }));
    expect(mockLogger.warn).toHaveBeenCalledWith('meta_messaging_oauth_selection_completed', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram_messaging',
      selectedAccountCount: 1,
      succeededAccountCount: 0,
      failedAccountCount: 1,
      failedAccounts: [expect.objectContaining({
        accountId: 'instagram_messaging:ig-1',
        providerAccountId: 'ig-1',
      })],
    }));
  });

  it('continues selected Instagram account setup after one account subscription fails', async () => {
    const encryptedAuthToken = tokenEncryptionService.encrypt('user-token-1');
    const encryptedFirstCandidateToken = tokenEncryptionService.encrypt('page-token-1');
    const encryptedSecondCandidateToken = tokenEncryptionService.encrypt('page-token-2');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'CONNECTED',
      encryptedAccessToken: encryptedAuthToken,
      metadata: {
        messagingCandidates: [
          {
            id: 'instagram_messaging:ig-1',
            provider: 'instagram_messaging',
            sourceProvider: 'instagram',
            providerAccountId: 'ig-1',
            displayName: '@old',
            encryptedAccessToken: encryptedFirstCandidateToken,
            tokenExpiresAt: '2026-07-11T12:00:00.000Z',
            metadata: { linkedPageId: 'page-1' },
          },
          {
            id: 'instagram_messaging:ig-2',
            provider: 'instagram_messaging',
            sourceProvider: 'instagram',
            providerAccountId: 'ig-2',
            displayName: '@active',
            encryptedAccessToken: encryptedSecondCandidateToken,
            tokenExpiresAt: '2026-07-12T12:00:00.000Z',
            metadata: { linkedPageId: 'page-2' },
          },
        ],
      },
    });
    mockConnectMetaMessagingAccount
      .mockResolvedValueOnce({
        id: 'messaging-connection-1',
        status: 'error',
        lastError: '(#3) Application does not have the capability to make this API call.',
      })
      .mockResolvedValueOnce({
        id: 'messaging-connection-2',
        status: 'connected',
        lastError: null,
      });
    mockPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      {
        providerAccountId: 'ig-1',
        status: 'error',
        lastError: '(#3) Application does not have the capability to make this API call.',
      },
      { providerAccountId: 'ig-2', status: 'connected', lastError: null },
    ]);

    const result = await new MetaMessagingAuthService().selectAccounts(testScope, 'instagram_messaging', [
      'instagram_messaging:ig-1',
      'instagram_messaging:ig-2',
    ]);

    expect(mockConnectMetaMessagingAccount).toHaveBeenCalledTimes(2);
    expect(mockConnectMetaMessagingAccount).toHaveBeenNthCalledWith(1, expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      encryptedAccessToken: encryptedFirstCandidateToken,
    }));
    expect(mockConnectMetaMessagingAccount).toHaveBeenNthCalledWith(2, expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-2',
      encryptedAccessToken: encryptedSecondCandidateToken,
    }));
    expect(result.selectedAccountIds).toEqual(['instagram_messaging:ig-1', 'instagram_messaging:ig-2']);
    expect(result.accounts).toEqual([
      expect.objectContaining({
        id: 'instagram_messaging:ig-1',
        status: 'ERROR',
        lastError: '(#3) Application does not have the capability to make this API call.',
      }),
      expect.objectContaining({
        id: 'instagram_messaging:ig-2',
        status: 'CONNECTED',
        lastError: null,
      }),
    ]);
    expect(mockLogger.warn).toHaveBeenCalledWith('meta_messaging_oauth_selection_failed', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram_messaging',
      accountId: 'instagram_messaging:ig-1',
      providerAccountId: 'ig-1',
      error: '(#3) Application does not have the capability to make this API call.',
    }));
    expect(mockLogger.info).toHaveBeenCalledWith('meta_messaging_oauth_selection_account_succeeded', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram_messaging',
      accountId: 'instagram_messaging:ig-2',
      providerAccountId: 'ig-2',
    }));
    expect(mockLogger.warn).toHaveBeenCalledWith('meta_messaging_oauth_selection_completed', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram_messaging',
      selectedAccountCount: 2,
      succeededAccountCount: 1,
      failedAccountCount: 1,
      failedAccounts: [{
        accountId: 'instagram_messaging:ig-1',
        providerAccountId: 'ig-1',
        error: '(#3) Application does not have the capability to make this API call.',
      }],
    }));
  });

  it('attempts every selected Instagram account before failing when none connect', async () => {
    const encryptedAuthToken = tokenEncryptionService.encrypt('user-token-1');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'CONNECTED',
      encryptedAccessToken: encryptedAuthToken,
      metadata: {
        messagingCandidates: [
          {
            id: 'instagram_messaging:ig-1',
            provider: 'instagram_messaging',
            sourceProvider: 'instagram',
            providerAccountId: 'ig-1',
            displayName: '@old',
            encryptedAccessToken: tokenEncryptionService.encrypt('page-token-1'),
            tokenExpiresAt: null,
            metadata: { linkedPageId: 'page-1' },
          },
          {
            id: 'instagram_messaging:ig-2',
            provider: 'instagram_messaging',
            sourceProvider: 'instagram',
            providerAccountId: 'ig-2',
            displayName: '@also-old',
            encryptedAccessToken: tokenEncryptionService.encrypt('page-token-2'),
            tokenExpiresAt: null,
            metadata: { linkedPageId: 'page-2' },
          },
        ],
      },
    });
    mockConnectMetaMessagingAccount
      .mockResolvedValueOnce({
        id: 'messaging-connection-1',
        status: 'error',
        lastError: 'First webhook failed',
      })
      .mockResolvedValueOnce({
        id: 'messaging-connection-2',
        status: 'error',
        lastError: 'Second webhook failed',
      });

    await expect(new MetaMessagingAuthService().selectAccounts(testScope, 'instagram_messaging', [
      'instagram_messaging:ig-1',
      'instagram_messaging:ig-2',
    ])).rejects.toThrow('Unable to connect any selected Instagram Messaging accounts');

    expect(mockConnectMetaMessagingAccount).toHaveBeenCalledTimes(2);
    expect(mockPrisma.messagingConnection.findMany).not.toHaveBeenCalled();
    expect(mockLogger.warn).toHaveBeenCalledWith('meta_messaging_oauth_selection_completed', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram_messaging',
      selectedAccountCount: 2,
      succeededAccountCount: 0,
      failedAccountCount: 2,
      failedAccounts: [
        { accountId: 'instagram_messaging:ig-1', providerAccountId: 'ig-1', error: 'First webhook failed' },
        { accountId: 'instagram_messaging:ig-2', providerAccountId: 'ig-2', error: 'Second webhook failed' },
      ],
    }));
  });

  it('does not pass the OAuth user token when an Instagram candidate has no page token', async () => {
    const encryptedAuthToken = tokenEncryptionService.encrypt('user-token-1');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'CONNECTED',
      encryptedAccessToken: encryptedAuthToken,
      metadata: {
        messagingCandidates: [{
          id: 'instagram_messaging:ig-1',
          provider: 'instagram_messaging',
          sourceProvider: 'instagram',
          providerAccountId: 'ig-1',
          displayName: '@brand',
          encryptedAccessToken: null,
          tokenExpiresAt: null,
          metadata: { linkedPageId: 'page-1' },
        }],
      },
    });

    await new MetaMessagingAuthService().selectAccounts(testScope, 'instagram_messaging', ['instagram_messaging:ig-1']);

    expect(mockConnectMetaMessagingAccount).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      encryptedAccessToken: null,
    }));
    expect(mockConnectMetaMessagingAccount).not.toHaveBeenCalledWith(expect.objectContaining({
      encryptedAccessToken: encryptedAuthToken,
    }));
    expect(mockConnectMetaMessagingAccount.mock.calls[0][0]).not.toHaveProperty('encryptedSubscriptionAccessToken');
  });
});
