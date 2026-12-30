const mockPrisma = {
  $executeRaw: jest.fn(),
  $queryRaw: jest.fn(),
  $transaction: jest.fn((operations: Array<Promise<unknown>> | ((tx: any) => Promise<unknown>)) =>
    typeof operations === 'function' ? operations(mockPrisma) : Promise.all(operations)),
  organicSocialConnection: { findUnique: jest.fn() },
  socialAudienceAuthConnection: {
    updateMany: jest.fn(),
  },
  socialAudienceConnection: {
    findMany: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    updateMany: jest.fn(),
  },
};

jest.mock('../../../serverExtension', () => {
  const actual = jest.requireActual<typeof import('../../../serverExtension')>('../../../serverExtension');
  return { ...actual, serverExtension: jest.fn(actual.serverExtension) };
});

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/workspaceTransaction', () => ({
  workspaceTransaction: jest.fn(async (_id, task) => mockPrisma.$transaction(task)),
}));
jest.mock('../../../lib/schedulerLock', () => ({
  runWithSchedulerLock: jest.fn(async (_key, task) => ({ executed: true, result: await task(new AbortController().signal) })),
}));
jest.mock('axios');

import axios from 'axios';
import { OrganicSocialSyncService } from '../../../modules/adPulse/organicSocial/syncService';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import { communityExtension, serverExtension } from '../../../serverExtension';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function mockSelectedMetaConnection(connection: Record<string, unknown>) {
  const storedConnection = { workspaceId: 'workspace-1', ...connection };
  mockPrisma.socialAudienceConnection.findMany.mockResolvedValueOnce([storedConnection]);
  mockPrisma.socialAudienceConnection.findUniqueOrThrow.mockResolvedValue(storedConnection);
}

describe('OrganicSocialSyncService', () => {
  const originalEnv = {
    AD_PULSE_X_ORGANIC_CLIENT_ID: process.env.AD_PULSE_X_ORGANIC_CLIENT_ID,
    AD_PULSE_X_ORGANIC_CLIENT_SECRET: process.env.AD_PULSE_X_ORGANIC_CLIENT_SECRET,
    AD_PULSE_THREADS_ORGANIC_API_VERSION: process.env.AD_PULSE_THREADS_ORGANIC_API_VERSION,
    AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET: process.env.AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET,
    AD_PULSE_THREADS_APP_SECRET: process.env.AD_PULSE_THREADS_APP_SECRET,
    THREADS_CLIENT_SECRET: process.env.THREADS_CLIENT_SECRET,
    AD_PULSE_REDDIT_ORGANIC_CLIENT_ID: process.env.AD_PULSE_REDDIT_ORGANIC_CLIENT_ID,
    AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET: process.env.AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET,
    AD_PULSE_REDDIT_ORGANIC_USER_AGENT: process.env.AD_PULSE_REDDIT_ORGANIC_USER_AGENT,
    AD_PULSE_TOKEN_ENCRYPTION_KEY: process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY,
    TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedAxios.get.mockReset();
    mockedAxios.post.mockReset();
    mockPrisma.socialAudienceConnection.findUniqueOrThrow.mockReset();
    process.env.AD_PULSE_X_ORGANIC_CLIENT_ID = 'x-client-id';
    process.env.AD_PULSE_X_ORGANIC_CLIENT_SECRET = 'x-client-secret';
    process.env.AD_PULSE_THREADS_ORGANIC_API_VERSION = 'v1.0';
    process.env.AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET = 'threads-client-secret';
    delete process.env.AD_PULSE_THREADS_APP_SECRET;
    delete process.env.THREADS_CLIENT_SECRET;
    process.env.AD_PULSE_REDDIT_ORGANIC_CLIENT_ID = 'reddit-client-id';
    process.env.AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET = 'reddit-client-secret';
    process.env.AD_PULSE_REDDIT_ORGANIC_USER_AGENT = 'ad-pulse-tests/1.0';
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockPrisma.$queryRaw.mockReset();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.organicSocialConnection.findUnique.mockImplementation(async ({ where }) => {
      const rows = await mockPrisma.$queryRaw.mock.results[0]?.value;
      const row = rows?.find((value: { id: string }) => value.id === where.id);
      return row && { status: 'CONNECTED', ...row };
    });
    mockPrisma.socialAudienceAuthConnection.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 1 });
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
  });

  afterEach(() => {
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  });

  it('asks the policy of the edition which workspaces get the scheduled X sync', async () => {
    const filterScheduledXSync = jest.fn().mockResolvedValue(new Set(['workspace-1']));
    jest.mocked(serverExtension).mockReturnValueOnce({ entitlements: { ...communityExtension.entitlements, filterScheduledXSync } });
    mockPrisma.$queryRaw.mockResolvedValueOnce(['workspace-1', 'workspace-2'].map((workspaceId) => ({
      id: `connection-${workspaceId}`, userId: 'owner-1', workspaceId, provider: 'x', externalAccountId: `x-${workspaceId}`,
      encryptedAccessToken: new TokenEncryptionService().encrypt(`token-${workspaceId}`), metadata: null,
    })));
    mockedAxios.get.mockResolvedValue({ data: { data: [] } });

    await new OrganicSocialSyncService().syncRecentMetricsForAll(7);

    expect(filterScheduledXSync).toHaveBeenCalledWith([
      { id: 'workspace-1', ownerUserId: 'owner-1' }, { id: 'workspace-2', ownerUserId: 'owner-1' },
    ]);
    const usedTokens = JSON.stringify(mockedAxios.get.mock.calls);
    expect(usedTokens).toContain('token-workspace-1');
    expect(usedTokens).not.toContain('token-workspace-2');
  });

  it('syncs X organic metrics from connected account tokens', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('x-access-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: null,
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'tweet-1',
              created_at: `${today}T10:00:00.000Z`,
              public_metrics: {
                reply_count: 2,
                like_count: 3,
                retweet_count: 1,
                quote_count: 1,
                impression_count: 50,
              },
            },
            {
              id: 'tweet-2',
              created_at: `${today}T11:00:00.000Z`,
              referenced_tweets: [{ type: 'replied_to' }],
              public_metrics: {
                reply_count: 0,
                like_count: 1,
                impression_count: 10,
              },
            },
            {
              id: 'tweet-3',
              created_at: `${today}T12:00:00.000Z`,
              referenced_tweets: [{ type: 'retweeted' }],
              public_metrics: {
                reply_count: 50,
                like_count: 100,
                impression_count: 1000,
              },
            },
          ],
          meta: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: {
            public_metrics: { followers_count: 1234 },
          },
        },
      } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'x', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'x',
      dateFrom: expect.any(String),
      dateTo: today,
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 0,
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
      headers: { Authorization: 'Bearer x-access-token' },
      params: expect.objectContaining({ exclude: 'retweets' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://api.x.com/2/users/me', expect.objectContaining({
      headers: { Authorization: 'Bearer x-access-token' },
    }));
    const todayMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('x-user-1') && call.includes(1234));
    expect(todayMetricWrite).toEqual(expect.arrayContaining([
      'x',
      'x-user-1',
      1,
      1,
      2,
      1234,
      60,
      60,
      null,
      8,
    ]));
    expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(32);
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('skips manual X syncs after the initial backfill has already completed', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('x-access-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      lastSyncedAt: new Date(),
      metadata: { xInitialBackfilledAt: new Date().toISOString() },
    }]);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'x', 90);

    expect(result).toEqual(expect.objectContaining({
      provider: 'x',
      dateTo: today,
      syncedAccountCount: 0,
      syncedDays: 0,
      failedAccountCount: 0,
    }));
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('falls back to public X tweet fields when private organic metrics are unavailable', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('x-access-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: null,
    }]);
    const unsupportedPrivateMetricFieldError = Object.assign(new Error('Unsupported X tweet field'), {
      isAxiosError: true,
      response: {
        status: 400,
        data: {
          error: {
            message: 'The query parameter [tweet.fields] includes organic_metrics which is not available',
          },
        },
      },
    });
    mockedAxios.get.mockImplementation((url: string, config?: any) => {
      if (url === 'https://api.x.com/2/users/x-user-1/tweets' && config?.params?.['tweet.fields'] === 'created_at,referenced_tweets,public_metrics,organic_metrics,non_public_metrics') {
        return Promise.reject(unsupportedPrivateMetricFieldError);
      }

      if (url === 'https://api.x.com/2/users/x-user-1/tweets' && config?.params?.['tweet.fields'] === 'created_at,referenced_tweets,public_metrics') {
        return Promise.resolve({
          data: {
            data: [
              {
                id: 'tweet-1',
                created_at: `${today}T10:00:00.000Z`,
                public_metrics: {
                  reply_count: 1,
                  like_count: 3,
                  retweet_count: 2,
                  quote_count: 1,
                },
              },
            ],
            meta: {},
          },
        } as any);
      }

      if (url === 'https://api.x.com/2/users/me') {
        return Promise.resolve({
          data: {
            data: {
              public_metrics: { followers_count: 1234 },
            },
          },
        } as any);
      }

      return Promise.reject(new Error(`Unexpected GET ${url}`));
    });

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'x', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'x',
      syncedAccountCount: 1,
      failedAccountCount: 0,
    }));
    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
      params: expect.objectContaining({
        'tweet.fields': 'created_at,referenced_tweets,public_metrics,organic_metrics,non_public_metrics',
        exclude: 'retweets',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
      params: expect.objectContaining({
        'tweet.fields': 'created_at,referenced_tweets,public_metrics',
        exclude: 'retweets',
      }),
    }));
    const todayMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('x-user-1') && call.includes(1234));
    expect(todayMetricWrite).toEqual(expect.arrayContaining([
      'x',
      'x-user-1',
      1,
      0,
      1,
      1234,
      null,
      null,
      null,
      7,
    ]));
  });

  it('returns an actionable X billing error when post reads require credits', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('x-access-token');
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: null,
    }]);
    const billingError = Object.assign(new Error('Request failed with status code 402'), {
      isAxiosError: true,
      response: {
        status: 402,
        data: {
          title: 'Payment Required',
          detail: 'Purchase credits before using this endpoint.',
        },
      },
    });
    mockedAxios.get
      .mockRejectedValueOnce(billingError)
      .mockResolvedValueOnce({
        data: {
          data: {
            public_metrics: { followers_count: 1234 },
          },
        },
      } as any);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'x', 30))
      .rejects.toThrow('X API credits are required to sync organic social posts. Add credits or raise the app budget in the X Developer Console, then sync again.');

    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
      params: expect.objectContaining({ 'tweet.fields': 'created_at,referenced_tweets,public_metrics,organic_metrics,non_public_metrics' }),
    }));
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('uses the one-time 30-day X backfill window even when a shorter manual window is requested', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-06-12T00:00:05.000Z'));

    try {
      const encryptedAccessToken = new TokenEncryptionService().encrypt('x-access-token');
      mockPrisma.$queryRaw.mockResolvedValueOnce([{
        id: 'connection-1',
      workspaceId: 'workspace-1',
        authConnectionId: 'auth-1',
        provider: 'x',
        externalAccountId: 'x-user-1',
        externalAccountName: 'Brand X',
        encryptedAccessToken,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        metadata: null,
      }]);
      mockedAxios.get
        .mockResolvedValueOnce({
          data: {
            data: [],
            meta: {},
          },
        } as any)
        .mockResolvedValueOnce({
          data: {
            data: {
              public_metrics: { followers_count: 1234 },
            },
          },
        } as any);

      const result = await new OrganicSocialSyncService().syncProvider(testScope, 'x', 1);

      expect(result).toEqual(expect.objectContaining({
        provider: 'x',
        dateFrom: '2026-05-14',
        dateTo: '2026-06-12',
        syncedAccountCount: 1,
        syncedDays: 30,
        failedAccountCount: 0,
      }));
      expect(mockedAxios.get).toHaveBeenCalledTimes(2);
      expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
        headers: { Authorization: 'Bearer x-access-token' },
      }));
      expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://api.x.com/2/users/me', expect.objectContaining({
        headers: { Authorization: 'Bearer x-access-token' },
      }));
      const todayMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('x-user-1') && call.includes(1234));
      expect(todayMetricWrite).toEqual(expect.arrayContaining([
        'x',
        'x-user-1',
        0,
        0,
        0,
        1234,
      ]));
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects sync before a provider is connected', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([]);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'reddit', 30))
      .rejects.toThrow('Connect this organic social provider before syncing');

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('syncs Reddit submitted posts and comments from connected account tokens', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('reddit-access-token');
    const today = new Date().toISOString().slice(0, 10);
    const todayEpochSeconds = Math.floor(new Date(`${today}T10:00:00.000Z`).getTime() / 1000);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'reddit-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'reddit-auth-1',
      provider: 'reddit',
      externalAccountId: 'reddit-user-1',
      externalAccountName: 'brandreddit',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: { username: 'brandreddit' },
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: {
            children: [
              { kind: 't3', data: { created_utc: todayEpochSeconds, num_comments: 4, score: 8 } },
            ],
            after: null,
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: {
            children: [
              { kind: 't1', data: { created_utc: todayEpochSeconds, score: 3 } },
            ],
            after: null,
          },
        },
      } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'reddit', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'reddit',
      dateTo: today,
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 0,
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://oauth.reddit.com/user/brandreddit/submitted', expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: 'Bearer reddit-access-token',
        'User-Agent': 'ad-pulse-tests/1.0',
      }),
      params: expect.objectContaining({ limit: 100, sort: 'new' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://oauth.reddit.com/user/brandreddit/comments', expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: 'Bearer reddit-access-token',
        'User-Agent': 'ad-pulse-tests/1.0',
      }),
      params: expect.objectContaining({ limit: 100, sort: 'new' }),
    }));
    const todayMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('reddit-user-1') && call.includes(11));
    expect(todayMetricWrite).toEqual(expect.arrayContaining([
      'reddit',
      'reddit-user-1',
      1,
      1,
      4,
      11,
    ]));
  });

  it('refreshes direct organic tokens when expiration is unknown and a refresh token is stored', async () => {
    const encryption = new TokenEncryptionService();
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'reddit-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'reddit-auth-1',
      provider: 'reddit',
      externalAccountId: 'reddit-user-1',
      externalAccountName: 'brandreddit',
      encryptedAccessToken: encryption.encrypt('stale-reddit-access-token'),
      encryptedRefreshToken: encryption.encrypt('reddit-refresh-token'),
      tokenExpiresAt: null,
      metadata: { username: 'brandreddit' },
    }]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'fresh-reddit-access-token',
        expires_in: 3600,
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: {
            children: [],
            after: null,
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: {
            children: [],
            after: null,
          },
        },
      } as any);

    await new OrganicSocialSyncService().syncProvider(testScope, 'reddit', 30);

    expect(mockedAxios.post).toHaveBeenCalledWith('https://www.reddit.com/api/v1/access_token', expect.stringContaining('grant_type=refresh_token'), expect.objectContaining({
      auth: {
        username: 'reddit-client-id',
        password: 'reddit-client-secret',
      },
      headers: expect.objectContaining({
        'User-Agent': 'ad-pulse-tests/1.0',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://oauth.reddit.com/user/brandreddit/submitted', expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: 'Bearer fresh-reddit-access-token',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://oauth.reddit.com/user/brandreddit/comments', expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: 'Bearer fresh-reddit-access-token',
      }),
    }));
    const databaseWrites = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
    expect(databaseWrites).not.toContain('fresh-reddit-access-token');
    expect(databaseWrites).not.toContain('reddit-refresh-token');
    expect(databaseWrites).not.toContain('access_token');
  });

  it('syncs Threads posts, media insights, and follower snapshots', async () => {
    process.env.AD_PULSE_THREADS_ORGANIC_API_VERSION = 'v2.0';
    const encryptedAccessToken = new TokenEncryptionService().encrypt('threads-access-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'threads-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'threads-auth-1',
      provider: 'threads',
      externalAccountId: 'threads-user-1',
      externalAccountName: 'Threads Brand',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: null,
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            { id: 'thread-1', timestamp: `${today}T10:00:00+0000` },
            { id: 'repost-1', timestamp: `${today}T11:00:00+0000`, media_type: 'REPOST_FACADE', reposted_post: { id: 'other-thread' } },
          ],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { id: 'reply-1', timestamp: `${today}T11:00:00+0000`, is_reply: true, replied_to: { id: 'thread-1' } },
          ],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'views', values: [{ value: 100 }] },
            { name: 'likes', values: [{ value: 7 }] },
            { name: 'replies', values: [{ value: 3 }] },
            { name: 'reposts', values: [{ value: 2 }] },
            { name: 'quotes', values: [{ value: 1 }] },
            { name: 'shares', values: [{ value: 4 }] },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'views', values: [{ value: 20 }] },
            { name: 'likes', values: [{ value: 1 }] },
            { name: 'replies', values: [{ value: 0 }] },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'followers_count', total_value: { value: 222 } },
          ],
        },
      } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'threads', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'threads',
      dateTo: today,
      syncedAccountCount: 1,
      syncedDays: 30,
      failedAccountCount: 0,
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.threads.net/v2.0/me/threads', expect.objectContaining({
      params: expect.objectContaining({
        access_token: 'threads-access-token',
        fields: 'id,timestamp,is_quote_post,media_type,reposted_post',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.threads.net/v2.0/me/replies', expect.objectContaining({
      params: expect.objectContaining({
        access_token: 'threads-access-token',
        fields: 'id,timestamp,is_reply,replied_to,root_post,is_quote_post,media_type',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, 'https://graph.threads.net/v2.0/thread-1/insights', expect.objectContaining({
      params: expect.objectContaining({ metric: 'views,likes,replies,reposts,quotes,shares' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(4, 'https://graph.threads.net/v2.0/reply-1/insights', expect.objectContaining({
      params: expect.objectContaining({ metric: 'views,likes,replies,reposts,quotes,shares' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(5, 'https://graph.threads.net/v2.0/threads-user-1/threads_insights', expect.objectContaining({
      params: expect.objectContaining({ metric: 'followers_count' }),
    }));
    const todayMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('threads-user-1') && call.includes(222));
    expect(todayMetricWrite).toEqual(expect.arrayContaining([
      'threads',
      'threads-user-1',
      1,
      1,
      3,
      222,
      120,
      120,
      18,
    ]));
    const emptyThreadsMetricWrites = mockPrisma.$executeRaw.mock.calls.filter((call) => (
      call[4] === 'threads'
      && call[5] === 'threads-user-1'
      && call[9] === 0
      && call[10] === 0
    ));
    expect(emptyThreadsMetricWrites.some((call) => call[11] === 0 && call[18] === 0)).toBe(true);
  });

  it('joins Threads pages, and stores a day whose insights could not be read as unknown instead of zero', async () => {
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'threads-connection-1', workspaceId: 'workspace-1', authConnectionId: 'threads-auth-1', provider: 'threads',
      externalAccountId: 'threads-user-1', externalAccountName: 'Threads Brand',
      encryptedAccessToken: new TokenEncryptionService().encrypt('threads-access-token'), encryptedRefreshToken: null, tokenExpiresAt: null, metadata: null,
    }]);
    const next = 'https://graph.threads.net/v1.0/me/threads?after=page-2';
    const readable = { data: { data: [{ name: 'views', values: [{ value: 100 }] }, { name: 'likes', values: [{ value: 7 }] }] } };
    mockedAxios.get.mockImplementation(async (url) => {
      if (url === next) return { data: { data: [{ id: 'unreadable', timestamp: `${today}T00:00:00+0000` }], paging: {} } };
      if (url.endsWith('/me/threads')) return { data: { data: [{ id: 'readable', timestamp: `${today}T00:00:00+0000` }], paging: { next } } };
      if (url.endsWith('/readable/insights')) return readable;
      if (url.endsWith('/unreadable/insights')) throw Object.assign(new Error('refused'), { isAxiosError: true, response: { status: 400, data: {} } });
      return { data: { data: [], paging: {} } };
    });

    await new OrganicSocialSyncService().syncProvider(testScope, 'threads', 2);

    const [day] = mockPrisma.$executeRaw.mock.calls.filter((call) => call[4] === 'threads' && call[9] === 2);
    // Posts, replies sent, replies received, then impressions, views and engagements.
    expect(day!.slice(9, 12)).toEqual([2, 0, null]);
    expect([day![14], day![15], day![18]]).toEqual([null, null, null]);
  });

  it('keeps Threads same-day syncs from failing before the provider content window opens', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-06-12T00:00:05.000Z'));

    try {
      const encryptedAccessToken = new TokenEncryptionService().encrypt('threads-access-token');
      mockPrisma.$queryRaw.mockResolvedValueOnce([{
        id: 'threads-connection-1',
      workspaceId: 'workspace-1',
        authConnectionId: 'threads-auth-1',
        provider: 'threads',
        externalAccountId: 'threads-user-1',
        externalAccountName: 'Threads Brand',
        encryptedAccessToken,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        metadata: null,
      }]);
      mockedAxios.get.mockResolvedValueOnce({
        data: {
          data: [
            { name: 'followers_count', total_value: { value: 222 } },
          ],
        },
      } as any);

      const result = await new OrganicSocialSyncService().syncProvider(testScope, 'threads', 1);

      expect(result).toEqual(expect.objectContaining({
        provider: 'threads',
        dateFrom: '2026-06-12',
        dateTo: '2026-06-12',
        syncedAccountCount: 1,
        syncedDays: 1,
        failedAccountCount: 0,
      }));
      expect(mockedAxios.get).not.toHaveBeenCalledWith('https://graph.threads.net/v1.0/me/threads', expect.anything());
      expect(mockedAxios.get).not.toHaveBeenCalledWith('https://graph.threads.net/v1.0/me/replies', expect.anything());
      expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.threads.net/v1.0/threads-user-1/threads_insights', expect.objectContaining({
        params: expect.objectContaining({ metric: 'followers_count' }),
      }));
      const todayMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('threads-user-1') && call.includes(222));
      expect(todayMetricWrite).toEqual(expect.arrayContaining([
        'threads',
        'threads-user-1',
        0,
        0,
        0,
        222,
      ]));
    } finally {
      jest.useRealTimers();
    }
  });

  it('refreshes expired Threads tokens without requiring the app secret during scheduled sync', async () => {
    delete process.env.AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET;
    delete process.env.AD_PULSE_THREADS_APP_SECRET;
    delete process.env.THREADS_CLIENT_SECRET;

    const encryption = new TokenEncryptionService();
    const encryptedAccessToken = encryption.encrypt('expired-threads-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'threads-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'threads-auth-1',
      provider: 'threads',
      externalAccountId: 'threads-user-1',
      externalAccountName: 'Threads Brand',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: new Date(Date.now() - 60_000),
      metadata: null,
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          access_token: 'fresh-threads-token',
          expires_in: 3600,
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'followers_count', total_value: { value: 333 } },
          ],
        },
      } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'threads', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'threads',
      dateTo: today,
      syncedAccountCount: 1,
      failedAccountCount: 0,
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.threads.net/refresh_access_token', expect.objectContaining({
      params: {
        grant_type: 'th_refresh_token',
        access_token: 'expired-threads-token',
      },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.threads.net/v1.0/me/threads', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, 'https://graph.threads.net/v1.0/me/replies', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
    const databaseWrites = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
    expect(databaseWrites).not.toContain('fresh-threads-token');
    expect(databaseWrites).not.toContain('access_token');
  });

  it('refreshes unknown-expiry Threads tokens once the long-lived token refresh window is open', async () => {
    delete process.env.AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET;
    delete process.env.AD_PULSE_THREADS_APP_SECRET;
    delete process.env.THREADS_CLIENT_SECRET;

    const encryption = new TokenEncryptionService();
    const encryptedAccessToken = encryption.encrypt('stale-threads-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'threads-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'threads-auth-1',
      provider: 'threads',
      externalAccountId: 'threads-user-1',
      externalAccountName: 'Threads Brand',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      updatedAt: new Date(),
      metadata: null,
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          access_token: 'fresh-threads-token',
          expires_in: 3600,
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'followers_count', total_value: { value: 444 } },
          ],
        },
      } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'threads', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'threads',
      dateTo: today,
      syncedAccountCount: 1,
      failedAccountCount: 0,
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.threads.net/refresh_access_token', expect.objectContaining({
      params: {
        grant_type: 'th_refresh_token',
        access_token: 'stale-threads-token',
      },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.threads.net/v1.0/me/threads', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, 'https://graph.threads.net/v1.0/me/replies', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
    const databaseWrites = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
    expect(databaseWrites).not.toContain('fresh-threads-token');
    expect(databaseWrites).not.toContain('access_token');
  });

  it('does not refresh unknown-expiry Threads tokens before the long-lived token refresh window opens', async () => {
    const encryption = new TokenEncryptionService();
    const encryptedAccessToken = encryption.encrypt('fresh-threads-token');
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'threads-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'threads-auth-1',
      provider: 'threads',
      externalAccountId: 'threads-user-1',
      externalAccountName: 'Threads Brand',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      createdAt: new Date(Date.now() - 60 * 60 * 1000),
      updatedAt: new Date(),
      metadata: null,
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'followers_count', total_value: { value: 555 } },
          ],
        },
      } as any);

    await new OrganicSocialSyncService().syncProvider(testScope, 'threads', 30);

    expect(mockedAxios.get).not.toHaveBeenCalledWith('https://graph.threads.net/refresh_access_token', expect.anything());
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.threads.net/v1.0/me/threads', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.threads.net/v1.0/me/replies', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
  });

  it('uses recent token refresh metadata over legacy row age for unknown-expiry Threads tokens', async () => {
    const encryption = new TokenEncryptionService();
    const encryptedAccessToken = encryption.encrypt('fresh-threads-token');
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'threads-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'threads-auth-1',
      provider: 'threads',
      externalAccountId: 'threads-user-1',
      externalAccountName: 'Threads Brand',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(),
      metadata: {
        refreshedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      },
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'followers_count', total_value: { value: 666 } },
          ],
        },
      } as any);

    await new OrganicSocialSyncService().syncProvider(testScope, 'threads', 30);

    expect(mockedAxios.get).not.toHaveBeenCalledWith('https://graph.threads.net/refresh_access_token', expect.anything());
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.threads.net/v1.0/me/threads', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.threads.net/v1.0/me/replies', expect.objectContaining({
      params: expect.objectContaining({ access_token: 'fresh-threads-token' }),
    }));
  });

  it('refreshes expired X tokens before syncing organic metrics', async () => {
    const encryption = new TokenEncryptionService();
    const encryptedAccessToken = encryption.encrypt('expired-x-token');
    const encryptedRefreshToken = encryption.encrypt('x-refresh-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenExpiresAt: new Date(Date.now() - 60_000),
      metadata: null,
    }]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'fresh-x-token',
        refresh_token: 'fresh-refresh-token',
        expires_in: 7200,
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'tweet-1', created_at: `${today}T10:00:00.000Z`, public_metrics: { like_count: 1 } }],
          meta: {},
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: { public_metrics: { followers_count: 25 } } } } as any);

    await new OrganicSocialSyncService().syncProvider(testScope, 'x', 30);

    expect(mockedAxios.post).toHaveBeenCalledWith('https://api.x.com/2/oauth2/token', expect.stringContaining('grant_type=refresh_token'), expect.objectContaining({
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: expect.stringMatching(/^Basic /),
      },
    }));
    const refreshRequestBody = mockedAxios.post.mock.calls[0][1] as string;
    expect(refreshRequestBody).not.toContain('client_id=');
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
      headers: { Authorization: 'Bearer fresh-x-token' },
    }));
    const databaseWrites = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
    expect(databaseWrites).not.toContain('fresh-x-token');
    expect(databaseWrites).not.toContain('fresh-refresh-token');
    expect(databaseWrites).not.toContain('access_token');
  });

  it('uses body client_id instead of Basic auth when refreshing public X OAuth clients', async () => {
    delete process.env.AD_PULSE_X_ORGANIC_CLIENT_SECRET;
    const encryption = new TokenEncryptionService();
    const encryptedAccessToken = encryption.encrypt('expired-x-token');
    const encryptedRefreshToken = encryption.encrypt('x-refresh-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenExpiresAt: new Date(Date.now() - 60_000),
      metadata: null,
    }]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'fresh-x-token',
        refresh_token: 'fresh-refresh-token',
        expires_in: 7200,
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'tweet-1', created_at: `${today}T10:00:00.000Z`, public_metrics: { like_count: 1 } }],
          meta: {},
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: { public_metrics: { followers_count: 25 } } } } as any);

    await new OrganicSocialSyncService().syncProvider(testScope, 'x', 30);

    expect(mockedAxios.post).toHaveBeenCalledWith('https://api.x.com/2/oauth2/token', expect.stringContaining('client_id=x-client-id'), expect.objectContaining({
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }));
  });

  it('marks an expired connection reconnect-required when refresh credentials are missing', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('reddit-access-token');
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'reddit',
      externalAccountId: 'reddit-user-1',
      externalAccountName: 'brandreddit',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: new Date(Date.now() - 60_000),
      metadata: { username: 'brandreddit' },
    }]);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'reddit', 30))
      .rejects.toThrow('Reconnect Reddit organic social to continue syncing');

    expect(mockedAxios.post).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
  });

  it('does not mark an expired connection reconnect-required when provider refresh configuration is missing', async () => {
    delete process.env.AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET;
    const encryption = new TokenEncryptionService();
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'reddit',
      externalAccountId: 'reddit-user-1',
      externalAccountName: 'brandreddit',
      encryptedAccessToken: encryption.encrypt('reddit-access-token'),
      encryptedRefreshToken: encryption.encrypt('reddit-refresh-token'),
      tokenExpiresAt: new Date(Date.now() - 60_000),
      metadata: { username: 'brandreddit' },
    }]);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'reddit', 30))
      .rejects.toThrow('Reddit organic social connections are not configured');

    expect(mockedAxios.post).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('marks a direct organic connection reconnect-required when the stored token cannot be decrypted', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'reddit',
      externalAccountId: 'reddit-user-1',
      externalAccountName: 'brandreddit',
      encryptedAccessToken: 'not-a-valid-encrypted-token',
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: { username: 'brandreddit' },
    }]);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'reddit', 30))
      .rejects.toThrow('Reconnect Reddit organic social to continue syncing');

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
  });

  it('does not mark a direct organic connection reconnect-required when token encryption is misconfigured', async () => {
    delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
    delete process.env.TOKEN_ENCRYPTION_KEY;
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'reddit',
      externalAccountId: 'reddit-user-1',
      externalAccountName: 'brandreddit',
      encryptedAccessToken: '00:00:00',
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: { username: 'brandreddit' },
    }]);

    let thrown: unknown;
    try {
      await new OrganicSocialSyncService().syncProvider(testScope, 'reddit', 30);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('AD_PULSE_TOKEN_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is required');
    expect((thrown as { statusCode?: number }).statusCode).toBeUndefined();

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('marks direct organic connections reconnect-required when provider scopes are missing', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('x-access-token');
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: null,
    }]);
    const permissionError = Object.assign(new Error('insufficient_scope'), {
      isAxiosError: true,
      response: { status: 403, data: { error: 'insufficient_scope' } },
    });
    mockedAxios.get.mockRejectedValue(permissionError);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'x', 30))
      .rejects.toThrow('Organic social provider synchronization failed');

    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
  });

  it('marks Threads reconnect-required when required insight scopes are missing', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('threads-access-token');
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'threads-connection-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'threads-auth-1',
      provider: 'threads',
      externalAccountId: 'threads-user-1',
      externalAccountName: 'Threads Brand',
      encryptedAccessToken,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      metadata: null,
    }]);
    const permissionError = Object.assign(new Error('Requires threads_manage_insights permission'), {
      isAxiosError: true,
      response: { status: 403, data: { error: { message: 'Requires threads_manage_insights permission' } } },
    });
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'thread-1', timestamp: `${today}T10:00:00+0000` }],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: {},
        },
      } as any)
      .mockRejectedValueOnce(permissionError);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'threads', 30))
      .rejects.toThrow('Organic social provider synchronization failed');

    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
  });

  it('syncs Facebook Page organic metrics from selected Meta audience sources', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('page-access-token');
    const today = new Date().toISOString().slice(0, 10);
    mockSelectedMetaConnection({
      id: 'page-connection-1',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'page-1',
      externalAccountName: 'Brand Page',
      encryptedAccessToken,
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    });
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            id: 'post-1',
            created_time: `${today}T09:00:00+0000`,
            comments: { summary: { total_count: 4 } },
            likes: { summary: { total_count: 7 } },
            shares: { count: 2 },
          }],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'page_impressions', values: [{ end_time: `${new Date(`${today}T00:00:00.000Z`).toISOString()}`, value: 80 }] },
            { name: 'page_impressions_unique', values: [{ end_time: `${new Date(`${today}T00:00:00.000Z`).toISOString()}`, value: 60 }] },
            { name: 'page_post_engagements', values: [{ end_time: `${new Date(`${today}T00:00:00.000Z`).toISOString()}`, value: 13 }] },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { followers_count: 500 } } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'facebook_page', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'facebook_page',
      dateTo: today,
      syncedAccountCount: 1,
      syncedDays: expect.any(Number),
    }));
    expect(result.syncedDays).toBeGreaterThan(0);
    expect(mockPrisma.socialAudienceConnection.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'page-connection-1' },
      include: { authConnection: true },
    });
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, expect.stringContaining('/page-1/posts'), expect.objectContaining({
      params: expect.objectContaining({ access_token: 'page-access-token' }),
    }));
    expect(mockPrisma.$executeRaw).toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'page-connection-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'CONNECTED',
        lastSyncedAt: expect.any(Date),
        reconnectRequiredAt: null,
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'meta-auth-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'CONNECTED',
        lastSyncedAt: expect.any(Date),
        reconnectRequiredAt: null,
      },
    });
  });

  it('returns partial failure counts when a manual Meta organic sync has one bad selected source', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('page-access-token');
    const today = new Date().toISOString().slice(0, 10);
    const badConnection = {
      id: 'bad-page-connection',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'bad-page',
      externalAccountName: 'Broken Page',
      encryptedAccessToken: 'not-a-valid-encrypted-token',
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    };
    const goodConnection = {
      id: 'good-page-connection',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'good-page',
      externalAccountName: 'Healthy Page',
      encryptedAccessToken,
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    };
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValueOnce([badConnection, goodConnection]);
    mockPrisma.socialAudienceConnection.findUniqueOrThrow.mockImplementation(({ where }: { where: { id: string } }) => {
      if (where.id === badConnection.id) {
        return Promise.resolve(badConnection);
      }
      if (where.id === goodConnection.id) {
        return Promise.resolve(goodConnection);
      }
      return Promise.reject(new Error(`Unexpected connection id ${where.id}`));
    });
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            id: 'post-1',
            created_time: `${today}T09:00:00+0000`,
            comments: { summary: { total_count: 2 } },
            likes: { summary: { total_count: 3 } },
          }],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'page_impressions', values: [{ end_time: `${new Date(`${today}T00:00:00.000Z`).toISOString()}`, value: 40 }] },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { followers_count: 200 } } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'facebook_page', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'facebook_page',
      syncedAccountCount: 1,
      failedAccountCount: 1,
      dateTo: today,
    }));
    expect(mockedAxios.get).toHaveBeenCalledWith(expect.stringContaining('/good-page/posts'), expect.objectContaining({
      params: expect.objectContaining({ access_token: 'page-access-token' }),
    }));
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'bad-page-connection', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'good-page-connection', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'CONNECTED' }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'meta-auth-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('syncs Instagram organic metrics from selected Meta audience sources', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('instagram-access-token');
    const today = new Date().toISOString().slice(0, 10);
    const dailyInsightEndTime = new Date(`${today}T00:00:00.000Z`);
    mockSelectedMetaConnection({
      id: 'instagram-connection-1',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'INSTAGRAM',
      externalAccountId: 'ig-1',
      externalAccountName: '@brand',
      encryptedAccessToken,
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    });
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            id: 'media-1',
            timestamp: `${today}T09:00:00+0000`,
            comments_count: 5,
            like_count: 9,
            media_type: 'IMAGE',
          }],
          paging: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'impressions', values: [{ end_time: dailyInsightEndTime.toISOString(), value: 100 }] },
            { name: 'reach', values: [{ end_time: dailyInsightEndTime.toISOString(), value: 80 }] },
            { name: 'profile_views', values: [{ end_time: dailyInsightEndTime.toISOString(), value: 7 }] },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { followers_count: 321 } } as any);

    const result = await new OrganicSocialSyncService().syncProvider(testScope, 'instagram', 30);

    expect(result).toEqual(expect.objectContaining({
      provider: 'instagram',
      dateTo: today,
      syncedAccountCount: 1,
      failedAccountCount: 0,
      syncedDays: expect.any(Number),
    }));
    expect(result.syncedDays).toBeGreaterThan(0);
    expect(mockPrisma.socialAudienceConnection.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'instagram-connection-1' },
      include: { authConnection: true },
    });
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, expect.stringContaining('/ig-1/media'), expect.objectContaining({
      params: expect.objectContaining({ access_token: 'instagram-access-token' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, expect.stringContaining('/ig-1/insights'), expect.objectContaining({
      params: expect.objectContaining({
        access_token: 'instagram-access-token',
        metric: 'impressions,reach,profile_views',
        period: 'day',
        until: today,
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, expect.stringContaining('/ig-1'), expect.objectContaining({
      params: expect.objectContaining({
        access_token: 'instagram-access-token',
        fields: expect.stringContaining('followers_count'),
      }),
    }));
    const todayMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('ig-1') && call.includes(321));
    const [
      ,
      ,
      ,
      ,
      provider,
      externalAccountId,
      sourceName,
      ,
      ,
      postsPublished,
      repliesSent,
      repliesReceived,
      followerCount,
      followerDelta,
      impressions,
      views,
      profileViews,
      reach,
      engagements,
    ] = todayMetricWrite || [];
    expect({
      engagements,
      externalAccountId,
      followerCount,
      followerDelta,
      impressions,
      postsPublished,
      profileViews,
      provider,
      reach,
      repliesReceived,
      repliesSent,
      sourceName,
      views,
    }).toEqual({
      engagements: 14,
      externalAccountId: 'ig-1',
      followerCount: 321,
      followerDelta: null,
      impressions: null,
      postsPublished: 1,
      profileViews: null,
      provider: 'instagram',
      reach: null,
      repliesReceived: 5,
      repliesSent: null,
      sourceName: '@brand',
      views: null,
    });
    const insightMetricWrite = mockPrisma.$executeRaw.mock.calls.find((call) => call.includes('ig-1') && call.includes(100));
    const [
      ,
      ,
      ,
      ,
      insightProvider,
      insightExternalAccountId,
      insightSourceName,
      ,
      ,
      insightPostsPublished,
      insightRepliesSent,
      insightRepliesReceived,
      insightFollowerCount,
      insightFollowerDelta,
      insightImpressions,
      insightViews,
      insightProfileViews,
      insightReach,
      insightEngagements,
    ] = insightMetricWrite || [];
    expect({
      engagements: insightEngagements,
      externalAccountId: insightExternalAccountId,
      followerCount: insightFollowerCount,
      followerDelta: insightFollowerDelta,
      impressions: insightImpressions,
      postsPublished: insightPostsPublished,
      profileViews: insightProfileViews,
      provider: insightProvider,
      reach: insightReach,
      repliesReceived: insightRepliesReceived,
      repliesSent: insightRepliesSent,
      sourceName: insightSourceName,
      views: insightViews,
    }).toEqual({
      engagements: 0,
      externalAccountId: 'ig-1',
      followerCount: null,
      followerDelta: null,
      impressions: 100,
      postsPublished: 0,
      profileViews: 7,
      provider: 'instagram',
      reach: 80,
      repliesReceived: 0,
      repliesSent: null,
      sourceName: '@brand',
      views: null,
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'instagram-connection-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'CONNECTED',
        lastSyncedAt: expect.any(Date),
        reconnectRequiredAt: null,
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'meta-auth-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'CONNECTED',
        lastSyncedAt: expect.any(Date),
        reconnectRequiredAt: null,
      },
    });
  });

  it('marks Meta-managed organic sources reconnect-required when their selected source token is missing', async () => {
    mockSelectedMetaConnection({
      id: 'page-connection-1',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'page-1',
      externalAccountName: 'Brand Page',
      encryptedAccessToken: null,
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    });

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'facebook_page', 30))
      .rejects.toThrow('Reconnect Meta audience sources to sync organic social metrics');

    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'page-connection-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'meta-auth-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('marks Meta-managed organic sources reconnect-required when their selected source token cannot be decrypted', async () => {
    mockSelectedMetaConnection({
      id: 'page-connection-1',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'page-1',
      externalAccountName: 'Brand Page',
      encryptedAccessToken: 'not-a-valid-encrypted-token',
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    });

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'facebook_page', 30))
      .rejects.toThrow('Reconnect Meta audience sources to sync organic social metrics');

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'page-connection-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'meta-auth-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('does not mark Meta-managed organic sources reconnect-required when token encryption is misconfigured', async () => {
    delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
    delete process.env.TOKEN_ENCRYPTION_KEY;
    mockSelectedMetaConnection({
      id: 'page-connection-1',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'page-1',
      externalAccountName: 'Brand Page',
      encryptedAccessToken: '00:00:00',
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    });

    let thrown: unknown;
    try {
      await new OrganicSocialSyncService().syncProvider(testScope, 'facebook_page', 30);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('AD_PULSE_TOKEN_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is required');
    expect((thrown as { statusCode?: number }).statusCode).toBeUndefined();

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalled();
  });

  it('marks Meta-managed organic sources reconnect-required when required insight permissions are missing', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('page-access-token');
    const today = new Date().toISOString().slice(0, 10);
    mockSelectedMetaConnection({
      id: 'page-connection-1',
      userId: 'user-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'page-1',
      externalAccountName: 'Brand Page',
      encryptedAccessToken,
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    });
    const permissionError = Object.assign(new Error('Requires read_insights permission'), {
      isAxiosError: true,
      response: { status: 403, data: { error: { message: 'Requires read_insights permission' } } },
    });
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            id: 'post-1',
            created_time: `${today}T09:00:00+0000`,
            comments: { summary: { total_count: 1 } },
          }],
        },
      } as any)
      .mockRejectedValueOnce(permissionError);

    await expect(new OrganicSocialSyncService().syncProvider(testScope, 'facebook_page', 30))
      .rejects.toThrow('Organic social provider synchronization failed');

    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'page-connection-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'meta-auth-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED' }),
    });
  });

  it('continues scheduled syncs when one organic account fails', async () => {
    const encryption = new TokenEncryptionService();
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 'bad-connection',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-1',
        provider: 'reddit',
        externalAccountId: 'bad-reddit',
        externalAccountName: 'badreddit',
        encryptedAccessToken: encryption.encrypt('bad-token'),
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date(Date.now() - 60_000),
        metadata: { username: 'badreddit' },
      },
      {
        id: 'good-connection',
        userId: 'user-2',
        workspaceId: 'workspace-2',
        authConnectionId: 'auth-2',
        provider: 'x',
        externalAccountId: 'x-user-1',
        externalAccountName: 'Brand X',
        encryptedAccessToken: encryption.encrypt('x-token'),
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        metadata: null,
      },
    ]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValueOnce([]);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [{ id: 'tweet-1', created_at: `${today}T10:00:00.000Z`, public_metrics: { like_count: 1 } }], meta: {} } } as any)
      .mockResolvedValueOnce({ data: { data: { public_metrics: { followers_count: 10 } } } } as any);

    const result = await new OrganicSocialSyncService().syncRecentMetricsForAll(7);

    expect(result).toEqual(['good-connection']);
    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
      headers: { Authorization: 'Bearer x-token' },
    }));
  });

  it('runs scheduled X archive syncs without reading the profile endpoint', async () => {
    const encryption = new TokenEncryptionService();
    const now = new Date();
    const archiveTweetDate = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      id: 'x-connection-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'auth-1',
      provider: 'x',
      externalAccountId: 'x-user-1',
      externalAccountName: 'Brand X',
      encryptedAccessToken: encryption.encrypt('x-token'),
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      lastSyncedAt: now,
      metadata: {
        xInitialBackfilledAt: now.toISOString(),
        xRecentSyncedAt: now.toISOString(),
        xArchiveSyncedAt: new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString(),
      },
    }]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValueOnce([]);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ id: 'tweet-archive-1', created_at: `${archiveTweetDate}T10:00:00.000Z`, public_metrics: { like_count: 1 } }],
        meta: {},
      },
    } as any);

    const result = await new OrganicSocialSyncService().syncRecentMetricsForAll(7);

    expect(result).toEqual(['x-connection-1']);
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.x.com/2/users/x-user-1/tweets', expect.objectContaining({
      headers: { Authorization: 'Bearer x-token' },
    }));
    expect(mockedAxios.get).not.toHaveBeenCalledWith('https://api.x.com/2/users/me', expect.anything());
  });

  it('stops scheduled direct organic syncs between same-provider accounts when the scheduler signal aborts', async () => {
    const encryption = new TokenEncryptionService();
    const today = new Date().toISOString().slice(0, 10);
    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 'x-connection-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-1',
        provider: 'x',
        externalAccountId: 'x-user-1',
        externalAccountName: 'Brand X',
        encryptedAccessToken: encryption.encrypt('x-token-1'),
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        createdAt: new Date(),
        metadata: null,
      },
      {
        id: 'x-connection-2',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-1',
        provider: 'x',
        externalAccountId: 'x-user-2',
        externalAccountName: 'Backup X',
        encryptedAccessToken: encryption.encrypt('x-token-2'),
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        createdAt: new Date(),
        metadata: null,
      },
    ]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValueOnce([]);
    const abortController = new AbortController();
    const abortError = new Error('scheduler lease lost');
    const service = new OrganicSocialSyncService();
    const syncSpy = jest.spyOn(service as any, 'syncOrganicConnection').mockImplementation(async (connection: any, provider: any) => {
      abortController.abort(abortError);
      return [{
        date: today,
        provider,
        externalAccountId: connection.externalAccountId,
        postsPublished: 1,
      }];
    });

    await expect(service.syncRecentMetricsForAll(7, abortController.signal)).rejects.toBe(abortError);

    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'x-connection-1' }),
      'x',
      'x-token-1',
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ includeXProfile: true, xSyncKind: 'recent' }),
    );
  });

  it('includes selected Meta-managed organic sources in scheduled syncs', async () => {
    const encryptedAccessToken = new TokenEncryptionService().encrypt('page-access-token');
    const today = new Date().toISOString().slice(0, 10);
    const metaConnection = {
      id: 'page-connection-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      authConnectionId: 'meta-auth-1',
      provider: 'FACEBOOK_PAGE',
      externalAccountId: 'page-1',
      externalAccountName: 'Brand Page',
      encryptedAccessToken,
      status: 'CONNECTED',
      authConnection: { id: 'meta-auth-1', status: 'CONNECTED' },
    };
    mockPrisma.$queryRaw.mockResolvedValueOnce([]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValueOnce([metaConnection]);
    mockPrisma.socialAudienceConnection.findUniqueOrThrow.mockResolvedValue(metaConnection);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            id: 'post-1',
            created_time: `${today}T09:00:00+0000`,
            comments: { summary: { total_count: 2 } },
            likes: { summary: { total_count: 3 } },
          }],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { name: 'page_impressions', values: [{ end_time: `${new Date(`${today}T00:00:00.000Z`).toISOString()}`, value: 40 }] },
            { name: 'page_impressions_unique', values: [{ end_time: `${new Date(`${today}T00:00:00.000Z`).toISOString()}`, value: 25 }] },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { followers_count: 120 } } as any);

    const result = await new OrganicSocialSyncService().syncRecentMetricsForAll(7);

    expect(result).toEqual(['page-connection-1']);
    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        isSelected: true,
        status: 'CONNECTED',
        authConnection: { status: 'CONNECTED' },
      }),
    }));
    expect(mockedAxios.get).toHaveBeenCalledWith(expect.stringContaining('/page-1/posts'), expect.objectContaining({
      params: expect.objectContaining({ access_token: 'page-access-token' }),
    }));
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'page-connection-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({
        status: 'CONNECTED',
        reconnectRequiredAt: null,
      }),
    });
  });
});
