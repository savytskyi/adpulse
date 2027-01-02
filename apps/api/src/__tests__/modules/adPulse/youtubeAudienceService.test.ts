const mockPrisma = {
  $executeRaw: jest.fn(),
  $transaction: jest.fn(),
  socialAudienceAuthConnection: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  socialAudienceConnection: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  socialAudienceDailyMetric: {
    upsert: jest.fn(),
  },
};

const mockAssertActiveSubscription = jest.fn();
const mockGetOverview = jest.fn();
const mockGetProviderStatus = jest.fn();
const mockRandomUUID = jest.fn();

jest.mock('../../../modules/adPulse/lifecycle/providerDisconnect', () => ({
  // The real transaction, revocation and scheduling run in integration/dataLifecycle.test.ts.
  disconnectProviderAccess: jest.fn(async (_workspaceId: string, _provider: string, clear: (tx: unknown) => Promise<unknown>) => {
    const database = jest.requireMock('../../../lib/database');
    await clear(database.default ?? database);
    return [];
  }),
}));
jest.mock('../../../modules/adPulse/workspace/workspaceTransaction', () => ({
  workspaceTransaction: jest.fn(async (_id, task) => mockPrisma.$transaction(task)),
}));
jest.mock('../../../lib/schedulerLock', () => ({
  runWithSchedulerLock: jest.fn(async (_key, task) => ({ executed: true, result: await task(new AbortController().signal) })),
}));

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: mockAssertActiveSubscription,
}));

jest.mock('../../../modules/adPulse/socialAudience/connectionsOverview', () => ({
  getAudienceOverview: mockGetOverview,
  getAudienceProviderStatus: mockGetProviderStatus,
}));

jest.mock('../../../modules/adPulse/workspace/workspaceRequestContext', () => ({
  getWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
  requireWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
}));

jest.mock('node:crypto', () => ({
  ...jest.requireActual('node:crypto'),
  randomUUID: mockRandomUUID,
}));

jest.mock('axios');

import { storeOAuthState } from '../../../utils/oauthState';
import axios from 'axios';
import { YouTubeAudienceService } from '../../../modules/adPulse/socialAudience/youtubeService';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const tokenEncryptionService = new TokenEncryptionService();
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

const envKeys = [
  'ADPULSE_DEPLOYMENT',
  'ADPULSE_YOUTUBE_ENABLED',
  'AD_PULSE_TOKEN_ENCRYPTION_KEY',
  'AD_PULSE_YOUTUBE_CLIENT_ID',
  'AD_PULSE_YOUTUBE_CLIENT_SECRET',
  'AD_PULSE_YOUTUBE_REDIRECT_URI',
  'GOOGLE_CLIENT_ID_WEB',
  'GOOGLE_CLIENT_SECRET',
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

function buildChannelResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: 'channel-1',
    snippet: {
      title: 'Launch Channel',
      customUrl: '@launch',
      thumbnails: {
        default: { url: 'https://img.example/default.jpg' },
        high: { url: 'https://img.example/high.jpg' },
      },
    },
    statistics: {
      subscriberCount: '1234.4',
      hiddenSubscriberCount: false,
      viewCount: '98765',
      videoCount: '42',
    },
    ...overrides,
  };
}

describe('YouTubeAudienceService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();

    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-encryption-key';
    process.env.AD_PULSE_YOUTUBE_CLIENT_ID = 'youtube-client-id';
    process.env.AD_PULSE_YOUTUBE_CLIENT_SECRET = 'youtube-client-secret';
    process.env.AD_PULSE_YOUTUBE_REDIRECT_URI = 'https://api.example.test/api/ad-pulse/integrations/youtube/callback';
    process.env.BACKEND_URL = 'https://api.example.test';
    process.env.FRONTEND_URL = 'https://app.example.test';
    delete process.env.GOOGLE_CLIENT_ID_WEB;
    delete process.env.GOOGLE_CLIENT_SECRET;

    mockAssertActiveSubscription.mockResolvedValue(undefined);
    mockGetOverview.mockResolvedValue({ statuses: [], sources: [] });
    mockGetProviderStatus.mockResolvedValue({
      provider: 'youtube',
      label: 'YouTube',
      status: 'CONNECTED',
      isConfigured: true,
      availableCount: 1,
      selectedCount: 1,
      lastSyncedAt: null,
    });
    mockRandomUUID.mockReturnValue('state-1');
    mockPrisma.$executeRaw.mockResolvedValue(0);
    mockPrisma.$transaction.mockImplementation((task: (tx: typeof mockPrisma) => Promise<unknown>) => task(mockPrisma));
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({ id: 'auth-youtube-1' });
    mockPrisma.socialAudienceAuthConnection.update.mockResolvedValue({ id: 'auth-youtube-1' });
    mockPrisma.socialAudienceAuthConnection.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.socialAudienceConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceConnection.upsert.mockResolvedValue({ id: 'youtube-connection-1' });
    mockPrisma.socialAudienceConnection.update.mockResolvedValue({ id: 'youtube-connection-1' });
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.socialAudienceDailyMetric.upsert.mockResolvedValue({ id: 'metric-1' });
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
  });

  afterEach(() => {
    restoreEnv();
    jest.useRealTimers();
  });

  it('starts OAuth with YouTube scopes and preserves existing auth metadata', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-youtube-1',
      metadata: {
        keep: 'value',
        pendingState: 'old-state',
      },
    });

    const result = await new YouTubeAudienceService().startConnection(testScope);
    const authUrl = new URL(result.authUrl);

    expect(result).toEqual({
      mode: 'oauth',
      authUrl: expect.any(String),
      state: 'state-1',
    });
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(authUrl.searchParams.get('client_id')).toBe('youtube-client-id');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://api.example.test/api/ad-pulse/integrations/youtube/callback');
    expect(authUrl.searchParams.get('access_type')).toBe('offline');
    expect(authUrl.searchParams.get('prompt')).toBe('consent');
    expect(authUrl.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/youtube.readonly');
    expect(authUrl.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/yt-analytics.readonly');
    expect(mockPrisma.socialAudienceAuthConnection.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_provider: {
          workspaceId: 'workspace-1',
          provider: 'youtube',
        },
      },
      update: {
        metadata: {
          keep: 'value',
          pendingState: storeOAuthState('state-1'),
        },
      },
      create: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'youtube',
        metadata: { pendingState: storeOAuthState('state-1') },
      },
    });
  });

  it('completes OAuth, stores encrypted tokens, discovers channels, and captures initial subscriber counts', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-27T12:00:00.000Z'));
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-youtube-1',
      encryptedRefreshToken: tokenEncryptionService.encrypt('old-refresh-token'),
      metadata: {
        pendingState: 'state-1',
        keep: 'metadata',
      },
    });
    mockedAxios.post.mockResolvedValue({
      data: {
        access_token: 'new-access-token',
        refresh_token: 'new-refresh-token',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'openid profile https://www.googleapis.com/auth/youtube.readonly',
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { sub: 'google-user-1', name: 'Ada Creator', email: 'ada@example.test' } } as any)
      .mockResolvedValueOnce({ data: { items: [buildChannelResponse()] } } as any);

    const result = await new YouTubeAudienceService().completeConnection(testScope, 'oauth-code', 'state-1');

    expect(result).toEqual({ statuses: [], sources: [] });
    expect(mockedAxios.post).toHaveBeenCalledWith('https://oauth2.googleapis.com/token', expect.stringContaining('code=oauth-code'), expect.objectContaining({
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://www.googleapis.com/oauth2/v3/userinfo', expect.objectContaining({
      headers: { Authorization: 'Bearer new-access-token' },
      params: undefined,
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://www.googleapis.com/youtube/v3/channels', expect.objectContaining({
      headers: { Authorization: 'Bearer new-access-token' },
      params: {
        part: 'snippet,statistics,contentDetails',
        mine: true,
        maxResults: 50,
      },
    }));

    const authUpdateInput = mockPrisma.socialAudienceAuthConnection.updateMany.mock.calls[0][0];
    expect(authUpdateInput.data).toEqual(expect.objectContaining({
      externalUserId: 'google-user-1',
      tokenExpiresAt: new Date('2026-04-27T13:00:00.000Z'),
      status: 'CONNECTED',
      reconnectRequiredAt: null,
      metadata: {
        keep: 'metadata',
        source: 'google_youtube_oauth',
        scope: 'openid profile https://www.googleapis.com/auth/youtube.readonly',
        googleProfileName: 'Ada Creator',
        googleProfileEmail: 'ada@example.test',
      },
    }));
    expect(authUpdateInput.data.encryptedAccessToken).not.toBe('new-access-token');
    expect(tokenEncryptionService.decrypt(authUpdateInput.data.encryptedAccessToken)).toBe('new-access-token');
    expect(tokenEncryptionService.decrypt(authUpdateInput.data.encryptedRefreshToken)).toBe('new-refresh-token');
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-youtube-1',
        provider: 'YOUTUBE',
        externalAccountId: 'channel-1',
        externalAccountName: 'Launch Channel',
        isSelected: true,
        status: 'CONNECTED',
        metadata: expect.objectContaining({
          sourceType: 'youtube_channel',
          customUrl: '@launch',
          thumbnailUrl: 'https://img.example/high.jpg',
          subscriberCount: 1234,
          hiddenSubscriberCount: false,
          viewCount: 98765,
          videoCount: 42,
        }),
      }),
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId_provider_externalAccountId_date: {
          workspaceId: 'workspace-1',
          provider: 'YOUTUBE',
          externalAccountId: 'channel-1',
          date: new Date('2026-04-27T00:00:00.000Z'),
        },
      },
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        socialAudienceConnectionId: 'youtube-connection-1',
        audienceCountEndOfDay: 1234,
        netNewAudience: null,
        rawPayload: expect.objectContaining({ source: 'youtube_channel_discovery' }),
      }),
    }));
    expect(mockGetOverview).toHaveBeenCalledWith(testScope);
  });

  it('rejects selection of unavailable or tokenless YouTube channels', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'disconnected-channel', status: 'DISCONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('token') },
      { id: 'tokenless-channel', status: 'CONNECTED', encryptedAccessToken: null },
    ]);

    await expect(new YouTubeAudienceService().selectSources(testScope, ['disconnected-channel']))
      .rejects.toThrow('One or more selected YouTube channels are no longer available');
    await expect(new YouTubeAudienceService().selectSources(testScope, ['tokenless-channel']))
      .rejects.toThrow('One or more selected YouTube channels are no longer available');

    expect(mockPrisma.socialAudienceConnection.updateMany).not.toHaveBeenCalled();
  });

  it('scopes YouTube channel selection updates to the workspace owner and provider', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'youtube-channel-1', status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('token') },
      { id: 'youtube-channel-2', status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('token') },
    ]);

    await new YouTubeAudienceService().selectSources(testScope, ['youtube-channel-1']);

    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(1, {
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'YOUTUBE' },
      data: { isSelected: false },
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(2, {
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'YOUTUBE', id: { in: ['youtube-channel-1'] } },
      data: { isSelected: true },
    });
  });

  it('syncs selected channels into subscriber snapshots and daily net audience changes', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-27T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'youtube-connection-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-youtube-1',
        externalAccountId: 'channel-1',
        externalAccountName: 'Old Channel Name',
        encryptedAccessToken: tokenEncryptionService.encrypt('access-token'),
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date('2026-04-27T13:00:00.000Z'),
        metadata: { keep: 'metadata' },
        authConnection: {
          id: 'auth-youtube-1',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
        },
      },
    ]);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { items: [buildChannelResponse({ statistics: { subscriberCount: '1300', hiddenSubscriberCount: false, viewCount: '99000', videoCount: '43' } })] } } as any)
      .mockResolvedValueOnce({
        data: {
          columnHeaders: [
            { name: 'day' },
            { name: 'subscribersGained' },
            { name: 'subscribersLost' },
            { name: 'views' },
          ],
          rows: [
            ['2026-04-25', 12.4, 2.2, 500],
          ],
        },
      } as any);

    const result = await new YouTubeAudienceService().syncSelectedSources(testScope, 30);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://www.googleapis.com/youtube/v3/channels', expect.objectContaining({
      headers: { Authorization: 'Bearer access-token' },
      params: expect.objectContaining({ id: 'channel-1' }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://youtubeanalytics.googleapis.com/v2/reports', expect.objectContaining({
      headers: { Authorization: 'Bearer access-token' },
      params: expect.objectContaining({
        ids: 'channel==channel-1',
        startDate: '2026-03-28',
        endDate: '2026-04-26',
        metrics: 'subscribersGained,subscribersLost,views',
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'youtube-connection-1', status: { not: 'DISCONNECTED' } }),
      data: expect.objectContaining({
        externalAccountName: 'Launch Channel',
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        metadata: expect.objectContaining({
          keep: 'metadata',
          subscriberCount: 1300,
          viewCount: 99000,
          videoCount: 43,
        }),
      }),
    });
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenNthCalledWith(1, expect.objectContaining({
      create: expect.objectContaining({
        date: new Date('2026-04-27T00:00:00.000Z'),
        audienceCountEndOfDay: 1300,
        netNewAudience: null,
      }),
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenNthCalledWith(2, expect.objectContaining({
      create: expect.objectContaining({
        date: new Date('2026-04-25T00:00:00.000Z'),
        audienceCountEndOfDay: null,
        netNewAudience: 10,
        rawPayload: expect.objectContaining({
          source: 'youtube_analytics',
          subscribersGained: 12,
          subscribersLost: 2,
          views: 500,
        }),
      }),
    }));
    expect(result).toEqual(expect.objectContaining({
      provider: 'youtube',
      dateFrom: '2026-03-28',
      dateTo: '2026-04-27',
      syncedSourceCount: 1,
      syncedDays: 2,
    }));
  });

  it('refreshes expiring YouTube tokens before syncing selected channels', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-27T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'youtube-connection-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-youtube-1',
        externalAccountId: 'channel-1',
        externalAccountName: 'Old Channel Name',
        encryptedAccessToken: tokenEncryptionService.encrypt('expiring-access-token'),
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date('2026-04-27T12:02:00.000Z'),
        metadata: null,
        authConnection: {
          id: 'auth-youtube-1',
          encryptedAccessToken: null,
          encryptedRefreshToken: tokenEncryptionService.encrypt('auth-refresh-token'),
          tokenExpiresAt: null,
        },
      },
    ]);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'fresh-access-token',
        expires_in: 900,
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { sub: 'google-user-1' } } as any)
      .mockResolvedValueOnce({
        data: {
          items: [buildChannelResponse({
            statistics: {
              subscriberCount: '9999',
              hiddenSubscriberCount: true,
              viewCount: '100000',
              videoCount: '50',
            },
          })],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          columnHeaders: [
            { name: 'day' },
            { name: 'subscribersGained' },
            { name: 'subscribersLost' },
            { name: 'views' },
          ],
          rows: [],
        },
      } as any);

    const result = await new YouTubeAudienceService().syncSelectedSources(testScope, 30);

    expect(mockedAxios.post).toHaveBeenCalledWith('https://oauth2.googleapis.com/token', expect.stringContaining('refresh_token=auth-refresh-token'), expect.objectContaining({
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://www.googleapis.com/youtube/v3/channels', expect.objectContaining({
      headers: { Authorization: 'Bearer fresh-access-token' },
      params: expect.objectContaining({ id: 'channel-1' }),
    }));

    const authRefreshUpdate = mockPrisma.socialAudienceAuthConnection.updateMany.mock.calls.find(([input]) => input.data.encryptedAccessToken)?.[0] as any;
    const connectionRefreshUpdate = mockPrisma.socialAudienceConnection.updateMany.mock.calls.find(([input]) => input.data.encryptedAccessToken)?.[0] as any;
    expect(tokenEncryptionService.decrypt(authRefreshUpdate.data.encryptedAccessToken)).toBe('fresh-access-token');
    expect(authRefreshUpdate.data.tokenExpiresAt).toEqual(new Date('2026-04-27T12:15:00.000Z'));
    expect(authRefreshUpdate.data.externalUserId).toBe('google-user-1');
    expect(connectionRefreshUpdate.data).not.toHaveProperty('externalUserId');
    expect(tokenEncryptionService.decrypt(connectionRefreshUpdate.data.encryptedAccessToken)).toBe('fresh-access-token');
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        audienceCountEndOfDay: null,
        rawPayload: expect.objectContaining({ source: 'manual_youtube_sync' }),
      }),
    }));
    expect(result).toEqual(expect.objectContaining({
      syncedSourceCount: 1,
      syncedDays: 0,
    }));
  });

  it('marks selected channels reconnect-required when no access or refresh token is available', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'youtube-connection-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-youtube-1',
        externalAccountId: 'channel-1',
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        authConnection: {
          id: 'auth-youtube-1',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
        },
      },
    ]);

    const result = await new YouTubeAudienceService().syncSelectedSources(testScope, 30);

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'youtube-connection-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'auth-youtube-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(result).toEqual(expect.objectContaining({
      syncedSourceCount: 1,
      syncedDays: 0,
    }));
  });

  it('marks selected channels reconnect-required when the refresh token is revoked', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'youtube-connection-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-youtube-1',
        externalAccountId: 'channel-1',
        encryptedAccessToken: tokenEncryptionService.encrypt('expired-access-token'),
        encryptedRefreshToken: tokenEncryptionService.encrypt('revoked-refresh-token'),
        tokenExpiresAt: new Date('2026-04-26T12:00:00.000Z'),
        authConnection: {
          id: 'auth-youtube-1',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
        },
      },
    ]);
    mockedAxios.post.mockRejectedValueOnce({
      isAxiosError: true,
      message: 'Request failed with status code 400',
      response: {
        status: 400,
        data: {
          error: 'invalid_grant',
          error_description: 'Token has been expired or revoked.',
        },
      },
    });

    const result = await new YouTubeAudienceService().syncSelectedSources(testScope, 30);

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'youtube-connection-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'auth-youtube-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(result).toEqual(expect.objectContaining({
      syncedSourceCount: 1,
      syncedDays: 0,
    }));
  });

  it('marks selected channels reconnect-required when YouTube no longer returns the channel', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'youtube-connection-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-youtube-1',
        externalAccountId: 'channel-1',
        encryptedAccessToken: tokenEncryptionService.encrypt('access-token'),
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date('2026-04-27T13:00:00.000Z'),
        authConnection: {
          id: 'auth-youtube-1',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
        },
      },
    ]);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { items: [] } } as any)
      .mockResolvedValueOnce({ data: { columnHeaders: [{ name: 'day' }], rows: [['2026-04-25']] } } as any);

    const result = await new YouTubeAudienceService().syncSelectedSources(testScope, 30);

    expect(mockPrisma.socialAudienceDailyMetric.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'youtube-connection-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'auth-youtube-1', status: { not: 'DISCONNECTED' } }),
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
    expect(result).toEqual(expect.objectContaining({
      syncedSourceCount: 1,
      syncedDays: 0,
    }));
  });

  it('disconnects YouTube audience sources by clearing channel and auth credentials', async () => {
    const result = await new YouTubeAudienceService().disconnect(testScope);

    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'YOUTUBE',
      },
      data: {
        isSelected: false,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'youtube',
      },
      data: expect.objectContaining({
        externalUserId: null,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
      }),
    });
    expect(mockGetOverview).toHaveBeenCalledWith(testScope);
    expect(result).toEqual({ statuses: [], sources: [] });
  });
});
