import { storeOAuthState } from '../../../utils/oauthState';
jest.mock('../../../modules/adPulse/lifecycle/providerDisconnect', () => ({
  // The real transaction, revocation and scheduling run in integration/dataLifecycle.test.ts.
  disconnectProviderAccess: jest.fn(async (_workspaceId: string, _provider: string, clear: (tx: unknown) => Promise<unknown>) => {
    const database = jest.requireMock('../../../lib/database');
    await clear(database.default ?? database);
    return [];
  }),
}));
jest.mock('../../../lib/database', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn().mockResolvedValue([{ id: 'workspace-1' }]),
  dailyInsightSnapshot: { deleteMany: jest.fn() },
  adPulseDailySyncState: { findMany: jest.fn().mockResolvedValue([]) },
  subscription: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  subscriptionPlan: {
    findMany: jest.fn(),
  },
  paymentMethod: {
    findMany: jest.fn(),
  },
  transaction: {
    findMany: jest.fn(),
  },
  platformConnection: {
    findMany: jest.fn(),
    upsert: jest.fn(),
    updateMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  adAccount: {
    upsert: jest.fn(),
    count: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    findMany: jest.fn(),
  },
  notificationChannel: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
  workspace: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
  },
  reportConfig: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/providers', () => ({
  getAdsProvider: jest.fn(),
  isProviderReconnectError: jest.fn(() => false),
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
  assertActiveWorkspaceSubscription: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../modules/adPulse/adAccounts/runtimePolicy', () => {
  return {
    isUsableAdPulseConnectionStatus: jest.fn((status: string) => status === 'CONNECTED'),
    getVisibleAdPulseConnectionStatus: jest.fn((status: string) => (status === 'MOCK_CONNECTED' ? 'RECONNECT_REQUIRED' : status)),
  };
});

import prisma from '../../../lib/database';
import { AdAccountsService } from '../../../modules/adPulse/adAccounts/adAccountsService';
import { getAdsProvider, isProviderReconnectError } from '../../../modules/adPulse/providers';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedGetAdsProvider = getAdsProvider as jest.Mock;
const mockedIsProviderReconnectError = isProviderReconnectError as jest.Mock;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

// Model the consumed OAuth attempt being visible to the second transaction.
function mockPendingConnection(platform: 'META' | 'GOOGLE') {
  const initial = {
    ...testScope, id: 'conn-1', platform, status: 'DISCONNECTED',
    metadata: { pendingState: 'state-1' },
  } as const;
  let current = { ...initial } as unknown as Awaited<ReturnType<typeof prisma.platformConnection.findUnique>>;
  mockedPrisma.platformConnection.findUnique.mockImplementation(async () => current);
  mockedPrisma.platformConnection.update.mockImplementation(async ({ data }) => {
    current = { ...current, ...data } as NonNullable<typeof current>;
    return current;
  });
  return () => current;
}

describe('AdAccountsService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFrontendUrl = process.env.FRONTEND_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    (mockedPrisma.$transaction as jest.Mock).mockImplementation((operation) => operation(mockedPrisma));
    process.env.NODE_ENV = originalNodeEnv;
    process.env.FRONTEND_URL = 'https://app.example.com';
    mockedPrisma.workspace.findUnique.mockResolvedValue({ ownerUserId: 'owner-1', stripeCustomerId: null } as any);
    mockedPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user-1' } as any);
    mockedPrisma.adAccount.findFirst.mockReset().mockResolvedValue(null);
    mockedPrisma.adAccount.findMany.mockReset().mockResolvedValue([]);
    mockedPrisma.platformConnection.update.mockReset();
    mockedPrisma.platformConnection.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.user.findUnique.mockResolvedValue({ email: 'user@example.com' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
    mockedPrisma.reportConfig.upsert.mockResolvedValue({} as any);
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
      return;
    }

    process.env.FRONTEND_URL = originalFrontendUrl;
  });

  it('starts oauth platform connections when a live auth url is available', async () => {
    const provider = {
      buildAuthorizationUrl: jest.fn().mockReturnValue('https://provider.example.com/oauth'),
    };
    mockedGetAdsProvider.mockReturnValue(provider);
    mockedPrisma.platformConnection.upsert.mockResolvedValue({} as any);

    const service = new AdAccountsService({} as any);
    const result = await service.startPlatformConnection(testScope, 'meta', 'https://app.example.com/app/integrations?platform=meta');

    expect(provider.buildAuthorizationUrl).toHaveBeenCalledWith(expect.any(String), 'https://app.example.com/app/integrations?platform=meta');
    expect(result).toEqual({
      mode: 'oauth',
      authUrl: 'https://provider.example.com/oauth',
      state: expect.any(String),
    });
  });

  it('preserves existing provider metadata when starting an oauth reconnect', async () => {
    mockedGetAdsProvider.mockReturnValue({
      buildAuthorizationUrl: jest.fn().mockReturnValue('https://provider.example.com/oauth'),
    });
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({
      metadata: { source: 'live', tokenType: 'Bearer' },
    } as any);
    mockedPrisma.platformConnection.upsert.mockResolvedValue({} as any);

    const service = new AdAccountsService({} as any);
    const result = await service.startPlatformConnection(testScope, 'google', 'https://app.example.com/app/integrations?platform=google');

    expect(mockedPrisma.platformConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: {
        metadata: {
          source: 'live',
          tokenType: 'Bearer',
          pendingState: storeOAuthState(result.state!),
        },
      },
    }));
  });

  it('falls back to a mock connection outside production when a provider is not configured', async () => {
    const provider = {
      buildAuthorizationUrl: jest.fn().mockReturnValue(null),
      listAdAccounts: jest.fn().mockResolvedValue([
        {
          accountId: 'meta-demo',
          accountName: 'Meta Ads Demo',
          currency: 'USD',
          timezone: 'UTC',
          metadata: { source: 'mock' },
        },
      ]),
    };

    mockedGetAdsProvider.mockReturnValue(provider);
    mockedPrisma.platformConnection.findUnique.mockResolvedValue(null as any);
    mockedPrisma.platformConnection.upsert.mockResolvedValue({
      id: 'conn-mock',
      userId: 'user-1',
      platform: 'META',
      status: 'CONNECTED',
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: { source: 'mock' },
    } as any);
    mockedPrisma.adAccount.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'account-mock-1' } as any);
    mockedPrisma.adAccount.upsert.mockResolvedValue({} as any);
    mockedPrisma.adAccount.count.mockResolvedValue(0 as any);
    mockedPrisma.adAccount.update.mockResolvedValue({} as any);

    const service = new AdAccountsService({} as any);
    const result = await service.startPlatformConnection(testScope, 'meta', 'https://app.example.com/app/integrations?platform=meta');

    expect(result).toEqual({
      mode: 'mock',
      integration: {
        platform: 'meta',
        status: 'CONNECTED',
      },
    });
    expect(provider.listAdAccounts).toHaveBeenCalled();
    expect(mockedPrisma.platformConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({
        status: 'CONNECTED',
        metadata: expect.objectContaining({ source: 'mock' }),
      }),
      create: expect.objectContaining({
        status: 'CONNECTED',
        metadata: expect.objectContaining({ source: 'mock' }),
      }),
    }));
  });

  it('rejects platform connections when a provider is not configured', async () => {
    process.env.NODE_ENV = 'production';
    mockedGetAdsProvider.mockReturnValue({
      buildAuthorizationUrl: jest.fn().mockReturnValue(null),
    });

    const service = new AdAccountsService({} as any);

    await expect(
      service.startPlatformConnection(testScope, 'meta', 'https://app.example.com/app/integrations?platform=meta'),
    ).rejects.toThrow('Meta Ads is not configured for live connections');
    expect(mockedPrisma.platformConnection.upsert).not.toHaveBeenCalled();
  });

  it('rejects oauth redirects outside the frontend integrations callback allowlist', async () => {
    const service = new AdAccountsService({} as any);

    await expect(
      service.startPlatformConnection(testScope, 'meta', 'https://evil.example.com/app/integrations?platform=meta'),
    ).rejects.toThrow('OAuth redirect URI is not allowed');
    expect(mockedGetAdsProvider).not.toHaveBeenCalled();
    expect(mockedPrisma.platformConnection.upsert).not.toHaveBeenCalled();
  });

  it('rejects oauth redirects when the callback platform does not match', async () => {
    const service = new AdAccountsService({} as any);

    await expect(
      service.completePlatformConnection(testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=google', 'state-1'),
    ).rejects.toThrow('OAuth redirect URI is not allowed');
    expect(mockedGetAdsProvider).not.toHaveBeenCalled();
  });

  it('rejects unsupported future-ready platforms for connections', async () => {
    const service = new AdAccountsService({} as any);

    await expect(
      service.startPlatformConnection(testScope, 'snapchat', 'https://app.example.com/app/integrations?platform=snapchat'),
    ).rejects.toThrow('Unsupported platform');
  });

  it('completes a live platform connection and syncs accounts', async () => {
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn().mockResolvedValue({
        accessToken: 'token',
        refreshToken: null,
        expiresAt: null,
        metadata: { source: 'live' },
        mode: 'live',
      }),
      listAdAccounts: jest.fn().mockResolvedValue([
        { accountId: 'external-1', accountName: 'Growth', currency: 'EUR', timezone: 'UTC', metadata: { source: 'live' } },
      ]),
    });
    mockPendingConnection('META');
    mockedPrisma.adAccount.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'account-1' } as any);
    mockedPrisma.adAccount.upsert.mockResolvedValue({} as any);
    mockedPrisma.adAccount.count.mockResolvedValue(0 as any);
    mockedPrisma.adAccount.update.mockResolvedValue({} as any);

    const service = new AdAccountsService({} as any);
    const result = await service.completePlatformConnection(testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=meta', 'state-1');

    expect(result).toEqual({
      mode: 'live',
      integration: {
        platform: 'meta',
        status: 'CONNECTED',
      },
    });
    expect(mockedPrisma.adAccount.upsert).toHaveBeenCalled();
    expect(mockedPrisma.adAccount.update).toHaveBeenCalledWith({ where: { id: 'account-1' }, data: { isSelected: true } });
  });

  it('selects no account of a first connection when the caller asks for a choice', async () => {
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn().mockResolvedValue({ accessToken: 'token', refreshToken: null, expiresAt: null, metadata: { source: 'live' }, mode: 'live' }),
      listAdAccounts: jest.fn().mockResolvedValue([{ accountId: 'external-1', accountName: 'Growth', currency: 'EUR', timezone: 'UTC' }]),
    });
    mockPendingConnection('META');
    mockedPrisma.adAccount.findFirst.mockResolvedValue(null as any);
    mockedPrisma.adAccount.upsert.mockResolvedValue({} as any);
    mockedPrisma.adAccount.count.mockResolvedValue(0 as any);

    await new AdAccountsService({} as any).completePlatformConnection(
      testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=meta', 'state-1', { importsSelectedOnly: true },
    );

    expect(mockedPrisma.adAccount.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ isSelected: false }) }));
    expect(mockedPrisma.adAccount.update).not.toHaveBeenCalled();
  });

  it('preserves unknown provider currency and timezone as null during account sync', async () => {
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn().mockResolvedValue({
        accessToken: 'token',
        refreshToken: null,
        expiresAt: null,
        metadata: { source: 'live' },
        mode: 'live',
      }),
      listAdAccounts: jest.fn().mockResolvedValue([
        { accountId: 'external-1', accountName: 'Growth', currency: null, timezone: null, metadata: { source: 'live' } },
      ]),
    });
    mockPendingConnection('GOOGLE');
    mockedPrisma.adAccount.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'account-1' } as any);
    mockedPrisma.adAccount.upsert.mockResolvedValue({} as any);
    mockedPrisma.adAccount.count.mockResolvedValue(0 as any);
    mockedPrisma.adAccount.update.mockResolvedValue({} as any);

    const service = new AdAccountsService({} as any);
    await service.completePlatformConnection(testScope, 'google', 'code-1', 'https://app.example.com/app/integrations?platform=google', 'state-1');

    expect(mockedPrisma.adAccount.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        currency: null,
        timezone: null,
        metadata: expect.objectContaining({
          currencySource: 'missing',
          timezoneSource: 'missing',
          dataQualityFlags: ['missing_currency', 'missing_timezone'],
        }),
      }),
      update: expect.objectContaining({
        currency: null,
        timezone: null,
        metadata: expect.objectContaining({
          currencySource: 'missing',
          timezoneSource: 'missing',
          dataQualityFlags: ['missing_currency', 'missing_timezone'],
        }),
      }),
    }));
  });

  it('rejects oauth callbacks when the provider state does not match', async () => {
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn(),
      listAdAccounts: jest.fn(),
    });
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({ metadata: { pendingState: 'state-1' } } as any);

    const service = new AdAccountsService({} as any);

    await expect(
      service.completePlatformConnection(testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=meta', 'state-2'),
    ).rejects.toThrow('Invalid provider state');
  });

  it('rejects oauth callbacks when there is no stored pending provider state', async () => {
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn(),
      listAdAccounts: jest.fn(),
    });
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({ metadata: { source: 'live' }, status: 'CONNECTED' } as any);

    const service = new AdAccountsService({} as any);

    await expect(
      service.completePlatformConnection(testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=meta', 'state-1'),
    ).rejects.toThrow('Invalid provider state');
  });

  it('normalizes legacy Meta act-prefixed account ids during sync', async () => {
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn().mockResolvedValue({
        accessToken: 'token',
        refreshToken: null,
        expiresAt: null,
        metadata: { source: 'live' },
        mode: 'live',
      }),
      listAdAccounts: jest.fn().mockResolvedValue([
        { accountId: 'act_111', accountName: 'Growth', currency: 'EUR', timezone: 'UTC', metadata: { source: 'live' } },
      ]),
    });
    mockPendingConnection('META');
    mockedPrisma.adAccount.findFirst.mockResolvedValueOnce({ id: 'legacy-account', externalAccountId: 'act_111' } as any);
    mockedPrisma.adAccount.count.mockResolvedValue(1 as any);
    mockedPrisma.adAccount.update.mockResolvedValue({} as any);

    const service = new AdAccountsService({} as any);
    await service.completePlatformConnection(testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=meta', 'state-1');

    expect(mockedPrisma.adAccount.update).toHaveBeenCalledWith({
      where: { id: 'legacy-account' },
      data: expect.objectContaining({
        externalAccountId: '111',
        name: 'Growth',
      }),
    });
    expect(mockedPrisma.adAccount.upsert).not.toHaveBeenCalled();
  });

  it('disables confirmed missing accounts and leaves account selection to the user', async () => {
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn().mockResolvedValue({
        accessToken: 'token',
        refreshToken: null,
        expiresAt: null,
        metadata: { source: 'live' },
        mode: 'live',
      }),
      listAdAccounts: jest.fn().mockResolvedValue([
        { accountId: '222', accountName: 'New Meta Account', currency: 'USD', timezone: 'UTC', metadata: { source: 'live' } },
      ]),
    });
    mockPendingConnection('META');
    mockedPrisma.adAccount.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'account-new', externalAccountId: '222' } as any);
    mockedPrisma.adAccount.upsert.mockResolvedValue({} as any);
    mockedPrisma.adAccount.count.mockResolvedValue(1 as any);
    mockedPrisma.adAccount.update.mockResolvedValue({} as any);

    const service = new AdAccountsService({} as any);
    await service.completePlatformConnection(testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=meta', 'state-1');

    expect(mockedPrisma.adAccount.updateMany).toHaveBeenCalledWith({
      where: {
        platformConnectionId: 'conn-1',
        externalAccountId: { notIn: ['222'] },
      },
      data: {
        isSelected: false,
        status: 'DISABLED',
      },
    });
    expect(mockedPrisma.adAccount.update).not.toHaveBeenCalled();
  });

  it('does not rewrite report scope or seed reports when the current scope is not report-ready', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-16T14:39:21.000Z'));

    try {
      const reportingService = {
        generateReport: jest.fn().mockResolvedValue({}),
      };

      mockedGetAdsProvider.mockReturnValue({
        connect: jest.fn().mockResolvedValue({
          accessToken: 'token',
          refreshToken: null,
          expiresAt: null,
          metadata: { source: 'live' },
          mode: 'live',
        }),
        listAdAccounts: jest.fn().mockResolvedValue([
          { accountId: 'meta-111', accountName: 'Meta USD', currency: 'USD', timezone: 'UTC', metadata: { source: 'live' } },
        ]),
      });
      mockPendingConnection('META');
      mockedPrisma.adAccount.findFirst
        .mockResolvedValueOnce(null as any)
        .mockResolvedValueOnce({ id: 'account-meta' } as any);
      mockedPrisma.adAccount.upsert.mockResolvedValue({} as any);
      mockedPrisma.adAccount.count.mockResolvedValue(0 as any);
      mockedPrisma.adAccount.update.mockResolvedValue({} as any);
      mockedPrisma.reportConfig.findUnique.mockResolvedValue({
        includedPlatforms: ['META', 'GOOGLE'],
        includedAccountIds: [],
      } as any);
      mockedPrisma.adAccount.findMany.mockResolvedValue([
        {
          id: 'account-meta',
          currency: 'USD',
          platformConnectionId: 'conn-1',
          platformConnection: { platform: 'META', status: 'CONNECTED' },
        },
        {
          id: 'account-google',
          currency: 'EUR',
          platformConnectionId: 'conn-2',
          platformConnection: { platform: 'GOOGLE', status: 'CONNECTED' },
        },
      ] as any);

      const service = new AdAccountsService(reportingService as any);
      await service.completePlatformConnection(testScope, 'meta', 'code-1', 'https://app.example.com/app/integrations?platform=meta', 'state-1');

      expect(mockedPrisma.reportConfig.upsert).not.toHaveBeenCalled();
      expect(reportingService.generateReport).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects a repeated oauth callback when there is no pending provider state', async () => {
    const provider = {
      connect: jest.fn(),
      listAdAccounts: jest.fn(),
    };

    mockedGetAdsProvider.mockReturnValue(provider);
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({
      id: 'conn-1',
      userId: 'user-1',
      platform: 'GOOGLE',
      status: 'CONNECTED',
      metadata: null,
    } as any);

    const service = new AdAccountsService({} as any);
    await expect(
      service.completePlatformConnection(testScope, 'google', 'code-1', 'https://app.example.com/app/integrations?platform=google', 'state-1'),
    ).rejects.toThrow('Invalid provider state');
    expect(provider.connect).not.toHaveBeenCalled();
    expect(mockedPrisma.platformConnection.upsert).not.toHaveBeenCalled();
  });

  it('syncs report scope after selecting integration accounts', async () => {
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({
      id: 'conn-meta',
      userId: 'user-1',
      platform: 'META',
      status: 'CONNECTED',
    } as any);
    mockedPrisma.adAccount.updateMany.mockResolvedValue({ count: 1 } as any);
    mockedPrisma.adAccount.count.mockResolvedValue(2 as any);
    mockedPrisma.adAccount.findMany
      .mockResolvedValueOnce([
        {
          id: 'account-google',
          createdAt: new Date('2026-04-10T00:00:00.000Z'),
          platformConnection: { platform: 'GOOGLE' },
        },
        {
          id: 'account-meta-1',
          createdAt: new Date('2026-04-11T00:00:00.000Z'),
          platformConnection: { platform: 'META' },
        },
        {
          id: 'account-meta-2',
          createdAt: new Date('2026-04-12T00:00:00.000Z'),
          platformConnection: { platform: 'META' },
        },
      ] as any)
      .mockResolvedValueOnce([
        { id: 'account-meta-1', isSelected: true },
        { id: 'account-meta-2', isSelected: true },
      ] as any);

    const service = new AdAccountsService({} as any);
    const result = await service.selectAccounts(testScope, 'meta', ['account-meta-1', 'account-meta-2']);

    expect(mockedPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'workspace-1' },
      update: {
        includedPlatforms: ['GOOGLE', 'META'],
        includedAccountIds: ['account-google', 'account-meta-1', 'account-meta-2'],
      },
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        includedPlatforms: ['GOOGLE', 'META'],
        includedAccountIds: ['account-google', 'account-meta-1', 'account-meta-2'],
        deliveryChannels: ['EMAIL'],
        isEnabled: true,
      }),
    }));
    expect(result).toEqual([
      { id: 'account-meta-1', isSelected: true },
      { id: 'account-meta-2', isSelected: true },
    ]);
    expect(mockedPrisma.adAccount.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({
        platformConnection: expect.objectContaining({
          status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] },
        }),
      }),
    }));
  });

  it('rejects account selection while a platform needs reconnecting', async () => {
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({
      id: 'conn-meta',
      userId: 'user-1',
      platform: 'META',
      status: 'RECONNECT_REQUIRED',
    } as any);

    const service = new AdAccountsService({} as any);

    await expect(service.selectAccounts(testScope, 'meta', ['account-meta-1']))
      .rejects.toThrow('Meta Ads must be reconnected with live credentials');
    expect(mockedPrisma.adAccount.updateMany).not.toHaveBeenCalled();
  });

  it('syncs report scope after refreshing platform accounts', async () => {
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({
      ...testScope,
      id: 'conn-meta',
      credentialRevision: 3,
      accountSyncRevision: 5,
      platform: 'META',
      status: 'CONNECTED',
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: null,
    } as any);
    mockedGetAdsProvider.mockReturnValue({
      listAdAccounts: jest.fn().mockResolvedValue([
        { accountId: 'meta-111', accountName: 'Meta Main', currency: 'USD', timezone: 'UTC', metadata: null },
      ]),
    });
    mockedPrisma.adAccount.findFirst
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'account-meta-1' } as any);
    mockedPrisma.adAccount.upsert.mockResolvedValue({} as any);
    mockedPrisma.adAccount.count.mockResolvedValue(0 as any);
    mockedPrisma.adAccount.update.mockResolvedValue({} as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-google',
        createdAt: new Date('2026-04-10T00:00:00.000Z'),
        platformConnection: { platform: 'GOOGLE' },
      },
      {
        id: 'account-meta-1',
        createdAt: new Date('2026-04-11T00:00:00.000Z'),
        platformConnection: { platform: 'META' },
      },
    ] as any);
    mockedPrisma.platformConnection.update.mockResolvedValue({} as any);
    mockedPrisma.platformConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([] as any);

    const service = new AdAccountsService({} as any);
    await service.syncPlatformAccounts(testScope, 'meta');

    expect(mockedPrisma.platformConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-meta', credentialRevision: 3, accountSyncRevision: 5, status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] } },
      data: { lastSyncedAt: expect.any(Date), accountSyncRevision: { increment: 1 } },
    });
    expect(mockedPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'workspace-1' },
      update: {
        includedPlatforms: ['GOOGLE', 'META'],
        includedAccountIds: ['account-google', 'account-meta-1'],
      },
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        includedPlatforms: ['GOOGLE', 'META'],
        includedAccountIds: ['account-google', 'account-meta-1'],
      }),
    }));
  });

  it('returns integration cards and dashboard onboarding', async () => {
    mockedPrisma.platformConnection.findMany.mockResolvedValue([
      {
        platform: 'META',
        status: 'CONNECTED',
        lastSyncedAt: new Date('2026-04-11T08:00:00.000Z'),
        adAccounts: [
          { id: 'account-1', isSelected: true, status: 'ACTIVE', name: 'Growth', externalAccountId: '1', currency: 'EUR', timezone: 'UTC' },
          { id: 'account-disabled', isSelected: true, status: 'DISABLED', name: 'Old Growth', externalAccountId: 'old-1', currency: 'EUR', timezone: 'UTC' },
        ],
      },
    ] as any);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([{ type: 'TELEGRAM', status: 'CONNECTED', isEnabled: true }] as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue({ address: '999' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({ isEnabled: true } as any);
    const reportingService = { getLatestRun: jest.fn().mockResolvedValue({ id: 'run-1', createdAt: '2026-04-11T08:00:00.000Z', summary: { spend: 100 }, message: 'Preview', isMock: false }) };

    const service = new AdAccountsService(reportingService as any);
    const integrations = await service.listIntegrations(testScope);
    const dashboard = await service.getDashboardOverview(testScope);

    expect(integrations).toEqual(expect.arrayContaining([expect.objectContaining({ platform: 'meta', accountCount: 1 })]));
    expect(integrations.find((item) => item.platform === 'meta')?.accounts).toEqual([
      expect.objectContaining({ id: 'account-1' }),
    ]);
    expect(integrations).toHaveLength(6);
    expect(integrations.find((item) => item.platform === 'tiktok')).toEqual(
      expect.objectContaining({ platform: 'tiktok', status: 'DISCONNECTED' }),
    );
    expect(integrations.find((item) => item.platform === 'linkedin')).toEqual(
      expect.objectContaining({ platform: 'linkedin', status: 'DISCONNECTED' }),
    );
    expect(integrations.find((item) => item.platform === 'reddit')).toEqual(
      expect.objectContaining({ platform: 'reddit', status: 'DISCONNECTED' }),
    );
    expect(dashboard.onboarding).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'meta', completed: true }),
        expect.objectContaining({ id: 'linkedin', completed: false }),
        expect.objectContaining({ id: 'tiktok', completed: false }),
        expect.objectContaining({ id: 'reddit', completed: false }),
        expect.objectContaining({ id: 'telegram', completed: true }),
      ]),
    );
  });

  it('treats stale mock connections as reconnect-required in production', async () => {
    process.env.NODE_ENV = 'production';
    mockedPrisma.platformConnection.findMany.mockResolvedValue([
      {
        platform: 'META',
        status: 'MOCK_CONNECTED',
        lastSyncedAt: new Date('2026-04-11T08:00:00.000Z'),
        adAccounts: [{ id: 'account-1', isSelected: true, name: 'Growth', externalAccountId: '1', currency: 'EUR', timezone: 'UTC' }],
      },
    ] as any);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([] as any);

    const service = new AdAccountsService({} as any);
    const integrations = await service.listIntegrations(testScope);

    expect(integrations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          platform: 'meta',
          status: 'RECONNECT_REQUIRED',
          accountCount: 0,
          selectedAccountIds: [],
          accounts: [],
        }),
      ]),
    );
  });

  it('disconnects a connected platform and clears selections', async () => {
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({
      id: 'conn-1',
      userId: 'user-1',
      platform: 'META',
    } as any);
    mockedPrisma.platformConnection.update.mockResolvedValue({} as any);
    mockedPrisma.adAccount.updateMany.mockResolvedValue({ count: 2 } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'account-google',
        createdAt: new Date('2026-04-10T00:00:00.000Z'),
        platformConnection: { platform: 'GOOGLE' },
      },
    ] as any);
    mockedPrisma.platformConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([] as any);

    const service = new AdAccountsService({} as any);
    await service.disconnectPlatform(testScope, 'meta');

    expect(mockedPrisma.platformConnection.update).toHaveBeenCalledWith({
      where: { id: 'conn-1' },
      data: expect.objectContaining({ status: 'DISCONNECTED', encryptedAccessToken: null }),
    });
    expect(mockedPrisma.adAccount.updateMany).toHaveBeenCalledWith({
      where: { platformConnectionId: 'conn-1' },
      data: { isSelected: false, status: 'DISABLED' },
    });
    expect(mockedPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'workspace-1' },
      update: {
        includedPlatforms: ['GOOGLE'],
        includedAccountIds: ['account-google'],
      },
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        includedPlatforms: ['GOOGLE'],
        includedAccountIds: ['account-google'],
      }),
    }));
  });

  it('leaves valid accounts and report scope untouched on an incomplete refresh', async () => {
    mockedGetAdsProvider.mockReturnValue({ listAdAccounts: jest.fn().mockRejectedValue(new Error('Second page timed out')) });
    mockedPrisma.platformConnection.findUnique.mockResolvedValue({
      id: 'conn-1', platform: 'META', status: 'CONNECTED', userId: 'user-1', workspaceId: 'workspace-1',
    } as any);
    const service = new AdAccountsService({} as any);
    await expect(service.syncPlatformAccounts(testScope, 'meta')).rejects.toThrow('Second page timed out');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockedPrisma.adAccount.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.upsert).not.toHaveBeenCalled();
  });

  it('rolls back the initial platform connection when first account sync fails', async () => {
    const syncError = new Error('Google Ads API is disabled');
    mockedGetAdsProvider.mockReturnValue({
      connect: jest.fn().mockResolvedValue({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        expiresAt: new Date('2026-05-01T00:00:00.000Z'),
        metadata: { source: 'live' },
        mode: 'live',
      }),
      listAdAccounts: jest.fn().mockRejectedValue(syncError),
    });
    const readConnection = mockPendingConnection('GOOGLE');
    mockedIsProviderReconnectError.mockReturnValue(false);

    const service = new AdAccountsService({} as any);

    await expect(service.completePlatformConnection(testScope, 'google', 'code-1', 'https://app.example.com/app/integrations?platform=google', 'state-1')).rejects.toThrow(syncError);
    expect(readConnection()).toMatchObject({
      status: 'DISCONNECTED',
      metadata: { pendingConnectionAttempt: expect.any(String) },
    });
    expect(readConnection()?.metadata).not.toHaveProperty('pendingState');
    expect(mockedPrisma.platformConnection.update).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.adAccount.upsert).not.toHaveBeenCalled();
    expect(mockedPrisma.reportConfig.upsert).not.toHaveBeenCalled();
  });
});
