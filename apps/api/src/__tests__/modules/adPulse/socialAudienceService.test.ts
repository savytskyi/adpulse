import axios from 'axios';

const mockConnectSelectedAudienceSources = jest.fn();

const mockPrisma: any = {
  $queryRaw: jest.fn(),
  $transaction: jest.fn((operations: Array<Promise<unknown>> | ((tx: unknown) => Promise<unknown>)): Promise<unknown> =>
    typeof operations === 'function' ? operations(mockPrisma) : Promise.all(operations)),
  socialAudienceConnection: {
    findMany: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  providerSyncCompletion: { createMany: jest.fn() },
  socialAudienceDailyMetric: {
    findMany: jest.fn(),
    upsert: jest.fn(),
  },
  personEvent: {
    findMany: jest.fn(),
  },
  socialAudienceAuthConnection: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    upsert: jest.fn(),
  },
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

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  hasActiveWorkspaceSubscription: jest.fn().mockResolvedValue(true),
  reportProviderSyncCompleted: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/conversations/messagingSubscriptionService', () => ({
  messagingSubscriptionService: {
    connectSelectedAudienceSources: mockConnectSelectedAudienceSources,
  },
}));

jest.mock('../../../modules/adPulse/workspace/workspaceRequestContext', () => ({
  getWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
  requireWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
}));

import {
  buildInstagramAudienceInsightWindow,
  buildMetaAudienceInsightWindow,
  clampAudienceSyncEndDate,
  clampInstagramAudienceSyncEndDate,
} from '../../../modules/adPulse/socialAudience/shared';
import { metaAudienceAuthScopes } from '../../../modules/adPulse/socialAudience/authScopes';
import { hasActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';
import { SocialAudienceService } from '../../../modules/adPulse/socialAudience/socialAudienceService';
import { logger } from '../../../lib/logger';
import {
  extractMetricCount,
  isReconnectRequiredError,
  readAxiosErrorMessage,
  withRetry,
} from '../../../modules/adPulse/socialAudience/shared';
import { MetaAudienceGraphProvider } from '../../../modules/adPulse/socialAudience/metaGraphAdapter';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedLogger = logger as jest.Mocked<typeof logger>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
    return;
  }

  process.env[name] = value;
}

describe('socialAudienceService auth scopes', () => {
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    FRONTEND_URL: process.env.FRONTEND_URL,
    BACKEND_URL: process.env.BACKEND_URL,
    AD_PULSE_META_AUDIENCE_APP_ID: process.env.AD_PULSE_META_AUDIENCE_APP_ID,
    AD_PULSE_META_AUDIENCE_APP_SECRET: process.env.AD_PULSE_META_AUDIENCE_APP_SECRET,
    AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI: process.env.AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI,
    AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI: process.env.AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI,
  };

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    mockPrisma.socialAudienceConnection.count.mockResolvedValue(0);
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 1 } as any);
    mockPrisma.personEvent.findMany.mockResolvedValue([] as any);
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([] as any);
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(null as any);
    mockPrisma.socialAudienceAuthConnection.updateMany.mockResolvedValue({ count: 1 } as any);
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({ id: 'auth-1' } as any);
    mockedAxios.get.mockReset();
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
    mockConnectSelectedAudienceSources.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    restoreEnv('NODE_ENV', originalEnv.NODE_ENV);
    restoreEnv('FRONTEND_URL', originalEnv.FRONTEND_URL);
    restoreEnv('BACKEND_URL', originalEnv.BACKEND_URL);
    restoreEnv('AD_PULSE_META_AUDIENCE_APP_ID', originalEnv.AD_PULSE_META_AUDIENCE_APP_ID);
    restoreEnv('AD_PULSE_META_AUDIENCE_APP_SECRET', originalEnv.AD_PULSE_META_AUDIENCE_APP_SECRET);
    restoreEnv('AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI', originalEnv.AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI);
    restoreEnv('AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI', originalEnv.AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI);
  });

  it('uses the Facebook-login-compatible Instagram insight scopes', () => {
    expect(metaAudienceAuthScopes).toEqual([
      'business_management',
      'pages_show_list',
      'pages_manage_metadata',
      'pages_read_engagement',
      'pages_read_user_content',
      'read_insights',
      'instagram_basic',
      'instagram_manage_insights',
    ]);
  });

  it('rejects Meta audience redirect URIs outside the backend origin in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.adpulse.io';
    process.env.BACKEND_URL = 'https://api.adpulse.io';
    process.env.AD_PULSE_META_AUDIENCE_APP_ID = 'meta-client-id';
    process.env.AD_PULSE_META_AUDIENCE_APP_SECRET = 'meta-client-secret';
    process.env.AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI = 'https://evil.example/api/ad-pulse/integrations/instagram/callback';

    const service = new SocialAudienceService();

    await expect(service.startConnection(testScope, 'instagram'))
      .rejects.toThrow('Meta audience redirect URI is not allowed');
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('requires BACKEND_URL before accepting configured Meta audience callbacks in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.adpulse.io';
    delete process.env.BACKEND_URL;
    process.env.AD_PULSE_META_AUDIENCE_APP_ID = 'meta-client-id';
    process.env.AD_PULSE_META_AUDIENCE_APP_SECRET = 'meta-client-secret';
    process.env.AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI = 'https://api.adpulse.io/api/ad-pulse/integrations/instagram/callback';

    const service = new SocialAudienceService();

    await expect(service.startConnection(testScope, 'instagram'))
      .rejects.toThrow('Meta audience redirect URI is not allowed');
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
  });

  it('normalizes trailing slashes when building default Meta audience callbacks', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.adpulse.io';
    process.env.BACKEND_URL = 'https://api.adpulse.io/';
    process.env.AD_PULSE_META_AUDIENCE_APP_ID = 'meta-client-id';
    process.env.AD_PULSE_META_AUDIENCE_APP_SECRET = 'meta-client-secret';
    delete process.env.AD_PULSE_META_INSTAGRAM_AUDIENCE_REDIRECT_URI;

    const service = new SocialAudienceService();
    const result = await service.startConnection(testScope, 'instagram');
    const authUrl = new URL(result.authUrl);

    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://api.adpulse.io/api/ad-pulse/integrations/instagram/callback');
    expect(mockPrisma.socialAudienceAuthConnection.upsert).toHaveBeenCalled();
  });

  it('rejects Meta audience token exchanges when the configured callback URI has query or hash data', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.adpulse.io';
    process.env.BACKEND_URL = 'https://api.adpulse.io';
    process.env.AD_PULSE_META_AUDIENCE_APP_ID = 'meta-client-id';
    process.env.AD_PULSE_META_AUDIENCE_APP_SECRET = 'meta-client-secret';
    process.env.AD_PULSE_FACEBOOK_PAGES_REDIRECT_URI = 'https://api.adpulse.io/api/ad-pulse/integrations/facebook-pages/callback?next=https://evil.example';
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        pendingState: 'state-1',
        requestedProvider: 'facebook_page',
      },
    } as any);

    const service = new SocialAudienceService();

    await expect(service.completeConnection(testScope, 'facebook_page', 'code-1', 'state-1'))
      .rejects.toThrow('Meta audience redirect URI is not allowed');
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('rejects unsafe frontend callback redirects for Meta audience auth in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'http://app.adpulse.io';

    const service = new SocialAudienceService();

    expect(() => service.buildCallbackRedirectUrl('instagram', { code: 'code-1', state: 'state-1' }))
      .toThrow('Meta audience frontend URL is not configured correctly');
  });

  it('requests one extra day so the final daily audience snapshot stays in range', () => {
    expect(buildMetaAudienceInsightWindow('2026-04-01', '2026-04-22')).toEqual({
      since: '2026-03-31',
      until: '2026-04-23',
    });
  });

  it('uses an exclusive until boundary for Instagram audience insight requests', () => {
    expect(buildInstagramAudienceInsightWindow('2026-04-01', '2026-04-22')).toEqual({
      since: '2026-04-01',
      until: '2026-04-23',
    });
  });

  it('clamps Instagram follower_count syncs to yesterday and keeps chunked requests within the API limit', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follower_count',
              values: [
                {
                  end_time: '2026-04-22T07:00:00+0000',
                  value: 455,
                },
              ],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follower_count',
              values: [
                {
                  end_time: '2026-04-23T07:00:00+0000',
                  value: 456,
                },
              ],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follows_and_unfollows',
              values: [
                {
                  end_time: '2026-04-22T07:00:00+0000',
                  value: { follows: 455, unfollows: 0 },
                },
              ],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follows_and_unfollows',
              values: [
                {
                  end_time: '2026-04-23T07:00:00+0000',
                  value: { follows: 456, unfollows: 0 },
                },
              ],
            },
          ],
        },
      } as any);

    const provider = new MetaAudienceGraphProvider('v25.0');
    const encryptedAccessToken = new TokenEncryptionService().encrypt('access-token');
    const snapshots = await provider.syncMetrics({
      provider: 'INSTAGRAM',
      externalAccountId: 'ig-1',
      encryptedAccessToken,
    }, '2026-03-25', '2026-04-24');

    expect(mockedAxios.get).toHaveBeenCalledTimes(4);
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.facebook.com/v25.0/ig-1/insights', expect.objectContaining({
      params: expect.objectContaining({
        since: '2026-03-25',
        until: '2026-04-23',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.facebook.com/v25.0/ig-1/insights', expect.objectContaining({
      params: expect.objectContaining({
        metric: 'follower_count',
        since: '2026-04-23',
        until: '2026-04-24',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, 'https://graph.facebook.com/v25.0/ig-1/insights', expect.objectContaining({
      params: expect.objectContaining({
        metric: 'follows_and_unfollows',
        since: '2026-03-25',
        until: '2026-04-23',
      }),
    }));
    expect(snapshots.map((snapshot) => snapshot.date)).toEqual(['2026-04-22', '2026-04-23']);
  });

  it('allows audience syncs to include today while still clamping future dates', () => {
    expect(clampAudienceSyncEndDate('2026-04-23', '2026-04-23')).toBe('2026-04-23');
    expect(clampAudienceSyncEndDate('2026-04-24', '2026-04-23')).toBe('2026-04-23');
  });

  it('clamps Instagram audience syncs to yesterday because current-day follower_count is unsupported', () => {
    expect(clampInstagramAudienceSyncEndDate('2026-04-23', '2026-04-24')).toBe('2026-04-23');
    expect(clampInstagramAudienceSyncEndDate('2026-04-24', '2026-04-24')).toBe('2026-04-23');
    expect(clampInstagramAudienceSyncEndDate('2026-04-25', '2026-04-24')).toBe('2026-04-23');
  });

  it('extracts provider error messages without leaking raw Axios envelopes', () => {
    expect(readAxiosErrorMessage(Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: { data: { error: { message: 'Token expired' } } },
    }))).toBe('Token expired');
    expect(readAxiosErrorMessage(Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: { data: ' Rate limit exceeded ' },
    }))).toBe(' Rate limit exceeded ');
    expect(readAxiosErrorMessage(Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: { data: { title: 'Payment Required', detail: 'Purchase credits before using this endpoint.' } },
    }))).toBe('Purchase credits before using this endpoint.');
    expect(readAxiosErrorMessage(new Error('Local failure'))).toBe('Local failure');
  });

  it('retries retryable audience provider failures but stops immediately on permanent errors', async () => {
    jest.useFakeTimers();
    const operation = jest.fn()
      .mockRejectedValueOnce(Object.assign(new Error('temporary 1'), {
        isAxiosError: true,
        response: { status: 500 },
      }))
      .mockRejectedValueOnce(Object.assign(new Error('temporary 2'), {
        isAxiosError: true,
        response: { status: 429 },
      }))
      .mockResolvedValue('synced');

    const retryPromise = withRetry(operation);
    await Promise.resolve();
    expect(operation).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(500);
    expect(operation).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(1000);
    await expect(retryPromise).resolves.toBe('synced');
    expect(operation).toHaveBeenCalledTimes(3);

    await expect(withRetry(jest.fn().mockRejectedValue(Object.assign(new Error('bad request'), {
      isAxiosError: true,
      response: { status: 400 },
    })))).rejects.toThrow('bad request');
  });

  it('classifies reconnect-required provider failures from status codes and messages', () => {
    expect(isReconnectRequiredError(Object.assign(new Error('Unauthorized'), {
      isAxiosError: true,
      response: { status: 401 },
    }))).toBe(true);
    expect(isReconnectRequiredError(Object.assign(new Error('Unsupported get request'), {
      isAxiosError: true,
      response: { status: 403, data: { error: { message: 'Unsupported get request', code: 100 } } },
    }))).toBe(false);
    expect(isReconnectRequiredError(Object.assign(new Error('OAuthException'), {
      isAxiosError: true,
      response: { status: 403, data: { error: { message: 'Error validating access token: Session has expired', code: 190 } } },
    }))).toBe(true);
    expect(isReconnectRequiredError(Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: { status: 500, data: { error: { message: 'Invalid OAuth access token' } } },
    }))).toBe(true);
    expect(isReconnectRequiredError(Object.assign(new Error('Internal error'), {
      isAxiosError: true,
      response: { status: 500 },
    }))).toBe(false);
    expect(isReconnectRequiredError(new Error('Invalid token'))).toBe(false);
  });

  it('extracts rounded metric counts from nested provider payload shapes', () => {
    expect(extractMetricCount('12.6')).toBe(13);
    expect(extractMetricCount({ value: { total: '98.2' } })).toBe(98);
    expect(extractMetricCount({ value: null, total: undefined, count: '4' })).toBe(4);
    expect(extractMetricCount({ value: { total: Number.NaN } })).toBe(0);
    expect(extractMetricCount({ value: {} })).toBeNull();
  });

  it.each([[{ source: 'mock_seed' }, 0], [{}, 1]])('asks the provider for missing days of an account with metadata %j %i times', async (metadata, calls) => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([{
      id: 'conn-ig-1', userId: 'user-1', workspaceId: 'workspace-1', provider: 'INSTAGRAM', externalAccountId: 'ig-1',
      status: 'CONNECTED', isSelected: true, authConnectionId: 'auth-1', lastSyncedAt: null, authConnection: { status: 'CONNECTED' }, metadata,
    }] as any);
    mockPrisma.socialAudienceDailyMetric.findMany.mockResolvedValue([]);
    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 0 });

    await service.getDailyAudienceRows(testScope, { dateFrom: '2026-04-22', dateTo: '2026-04-23', providers: ['instagram'] });

    expect(syncSpy).toHaveBeenCalledTimes(calls);
  });

  it('does not resync Instagram coverage when movement was checked unavailable', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([
        { date: new Date('2026-04-23T00:00:00.000Z'), rawPayload: { metricName: 'follower_count', movementMetricChecked: 'follows_and_unfollows', movementMetricStatus: 'unavailable', newAudience: 12, audienceLoss: 0 } },
      ] as any)
      .mockResolvedValueOnce([
        {
          date: new Date('2026-04-23T00:00:00.000Z'),
          provider: 'INSTAGRAM',
          audienceCountEndOfDay: null,
          netNewAudience: 12,
          rawPayload: { metricName: 'follower_count', movementMetricChecked: 'follows_and_unfollows', movementMetricStatus: 'unavailable', newAudience: 12, audienceLoss: 0 },
          socialAudienceConnection: {
            externalAccountId: 'ig-1',
            externalAccountName: 'Brand IG',
          },
        },
      ] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 0 });

    const rows = await service.getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-24',
      providers: ['instagram'],
    });

    expect(syncSpy).not.toHaveBeenCalled();
    expect(rows[0]).toEqual(expect.objectContaining({
      date: '2026-04-23',
      provider: 'instagram',
      sourceId: 'ig-1',
      sourceName: 'Brand IG',
      audienceCountEndOfDay: null,
      netNewAudience: null,
    }));
    expect(rows[0]).not.toHaveProperty('newAudience');
    expect(rows[0]).not.toHaveProperty('audienceLoss');
  });

  it('returns saved Meta follows and unfollows separately when raw exact movement is present', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([
        { date: new Date('2026-04-23T00:00:00.000Z'), rawPayload: { movementMetricStatus: 'exact', newAudience: 10, audienceLoss: 2 } },
      ] as any)
      .mockResolvedValueOnce([
        {
          date: new Date('2026-04-23T00:00:00.000Z'),
          provider: 'INSTAGRAM',
          audienceCountEndOfDay: 456,
          netNewAudience: 12,
          rawPayload: { movementMetricStatus: 'exact', newAudience: 10, audienceLoss: 2 },
          socialAudienceConnection: {
            externalAccountId: 'ig-1',
            externalAccountName: 'Brand IG',
          },
        },
      ] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 0 });

    const rows = await service.getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-23',
      providers: ['instagram'],
    });

    expect(syncSpy).not.toHaveBeenCalled();
    expect(rows).toEqual([
      expect.objectContaining({
        date: '2026-04-23',
        provider: 'instagram',
        sourceId: 'ig-1',
        sourceName: 'Brand IG',
        newAudience: 10,
        audienceLoss: 2,
        netNewAudience: 8,
      }),
    ]);
  });

  it('refreshes cached Meta rows that predate exact movement checks', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([
        { date: new Date('2026-04-23T00:00:00.000Z'), rawPayload: { metricName: 'follower_count' } },
      ] as any)
      .mockResolvedValueOnce([] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 1 });

    await service.getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-23',
      providers: ['instagram'],
    });

    expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn-ig-1' }), '2026-04-23', '2026-04-23');
  });

  it('refreshes cached Meta rows with legacy movement check markers but no resolved movement', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([
        { date: new Date('2026-04-23T00:00:00.000Z'), rawPayload: { movementMetricChecked: 'follows_and_unfollows' } },
      ] as any)
      .mockResolvedValueOnce([] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 1 });

    await service.getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-23',
      providers: ['instagram'],
    });

    expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn-ig-1' }), '2026-04-23', '2026-04-23');
  });

  it('refreshes cached Meta rows that have no usable metric despite checked movement', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([
        {
          date: new Date('2026-04-23T00:00:00.000Z'),
          audienceCountEndOfDay: null,
          netNewAudience: null,
          rawPayload: { movementMetricChecked: 'follows_and_unfollows', movementMetricStatus: 'exact' },
        },
      ] as any)
      .mockResolvedValueOnce([] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 1 });

    await service.getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-23',
      providers: ['instagram'],
    });

    expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn-ig-1' }), '2026-04-23', '2026-04-23');
    expect(mockedLogger.info).toHaveBeenCalledWith('social_audience_metric_coverage_checked', expect.objectContaining({
      incompleteMetricDates: ['2026-04-23'],
      partialMetricDates: [],
      needsIncompleteMetricRefresh: true,
    }));
  });

  it('does not refresh cached Instagram rows when unavailable movement was already checked', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([
        { date: new Date('2026-04-23T00:00:00.000Z'), rawPayload: { metricName: 'follower_count', movementMetricChecked: 'follows_and_unfollows', movementMetricStatus: 'unavailable' } },
      ] as any)
      .mockResolvedValueOnce([
        {
          date: new Date('2026-04-23T00:00:00.000Z'),
          provider: 'INSTAGRAM',
          audienceCountEndOfDay: null,
          netNewAudience: 12,
          rawPayload: { metricName: 'follower_count', movementMetricChecked: 'follows_and_unfollows', movementMetricStatus: 'unavailable' },
          socialAudienceConnection: {
            externalAccountId: 'ig-1',
            externalAccountName: 'Brand IG',
          },
        },
      ] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 1 });

    const rows = await service.getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-23',
      providers: ['instagram'],
    });

    expect(syncSpy).not.toHaveBeenCalled();
    expect(rows[0]).toEqual(expect.objectContaining({
      date: '2026-04-23',
      netNewAudience: null,
    }));
  });

  it('still refreshes Instagram coverage when yesterday is missing', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([] as any)
      .mockResolvedValueOnce([] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 1 });

    await service.getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-24',
      providers: ['instagram'],
    });

    expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn-ig-1' }), '2026-04-23', '2026-04-23');
  });

  it('preserves sanitized raw discovery payloads for Meta audience sources', async () => {
    mockedAxios.get.mockResolvedValue({
      data: {
        data: [
          {
            id: 'page-1',
            name: 'Page One',
            access_token: 'page-token',
            category: 'Business',
            followers_count: 321,
            fan_count: 300,
            instagram_business_account: {
              id: 'ig-1',
              username: 'adpulse',
              name: 'AdPulse',
              followers_count: 123,
            },
          },
        ],
      },
    } as any);

    const service = new SocialAudienceService();
    const candidates = await (service as any).auth.listManagedAudienceCandidates('access-token');

    expect(candidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        provider: 'facebook_page',
        metadata: expect.objectContaining({
          rawDiscoveryPayload: expect.objectContaining({
            id: 'page-1',
            followers_count: 321,
          }),
        }),
      }),
      expect.objectContaining({
        provider: 'instagram',
        metadata: expect.objectContaining({
          rawDiscoveryPayload: expect.objectContaining({
            id: 'ig-1',
            username: 'adpulse',
            followers_count: 123,
          }),
        }),
      }),
    ]));
    expect(candidates[0]?.metadata).not.toEqual(expect.objectContaining({
      rawDiscoveryPayload: expect.objectContaining({ access_token: 'page-token' }),
    }));
  });

  it('rejects unavailable audience sources instead of reconnecting disconnected rows by selection', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'source-disconnected',
        isSelected: false,
        status: 'DISCONNECTED',
        encryptedAccessToken: null,
        authConnection: { status: 'CONNECTED' },
      },
      {
        id: 'source-tokenless',
        isSelected: false,
        status: 'CONNECTED',
        encryptedAccessToken: null,
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);

    const service = new SocialAudienceService();

    await expect(service.selectSources(testScope, 'instagram', ['source-disconnected']))
      .rejects.toThrow('One or more selected audience sources are no longer available');
    await expect(service.selectSources(testScope, 'instagram', ['source-tokenless']))
      .rejects.toThrow('One or more selected audience sources are no longer available');
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockConnectSelectedAudienceSources).not.toHaveBeenCalled();
  });

  it('keeps source selection when the initial backfill fails and only backfills newly selected rows', async () => {
    const overview = { statuses: [], sources: [{ id: 'source-new' }] } as any;
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'source-already-selected',
        isSelected: true,
        status: 'CONNECTED',
        encryptedAccessToken: 'encrypted-token-1',
        tokenExpiresAt: null,
        externalAccountId: 'ig-1',
        externalAccountName: '@main',
        metadata: { linkedPageId: 'page-1' },
        authConnection: { status: 'CONNECTED' },
      },
      {
        id: 'source-new',
        isSelected: false,
        status: 'CONNECTED',
        encryptedAccessToken: 'encrypted-token-2',
        tokenExpiresAt: null,
        externalAccountId: 'ig-2',
        externalAccountName: '@backup',
        metadata: null,
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);

    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn(service, 'syncSelectedSources').mockRejectedValue(new Error('Meta temporarily unavailable'));
    jest.spyOn(service, 'getOverview').mockResolvedValue(overview);

    const result = await service.selectSources(testScope, 'instagram', ['source-already-selected', 'source-new']);

    expect(result).toBe(overview);
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(1, {
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'INSTAGRAM',
      },
      data: {
        isSelected: false,
      },
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'INSTAGRAM',
        id: { in: ['source-already-selected', 'source-new'] },
      },
      data: {
        isSelected: true,
        status: 'CONNECTED',
      },
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Array));
    expect(mockConnectSelectedAudienceSources).not.toHaveBeenCalled();
    expect(syncSpy).toHaveBeenCalledWith(testScope, 'instagram', 30, ['source-new']);
    expect(mockedLogger.warn).toHaveBeenCalledWith('social_audience_initial_backfill_failed', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram',
      connectionIds: ['source-new'],
      error: expect.anything(),
    }));
  });

  it('disconnects the shared Meta auth connection when the last managed source is removed', async () => {
    const overview = { statuses: [], sources: [] } as any;
    mockPrisma.socialAudienceConnection.count.mockResolvedValue(0);

    const service = new SocialAudienceService();
    jest.spyOn(service, 'getOverview').mockResolvedValue(overview);

    const result = await service.disconnectProvider(testScope, 'instagram');

    expect(result).toBe(overview);
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'INSTAGRAM',
      },
      data: expect.objectContaining({
        isSelected: false,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'meta',
      },
      data: expect.objectContaining({
        externalUserId: null,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      }),
    });
  });

  it('keeps the shared Meta auth token when another managed source remains connected', async () => {
    mockPrisma.socialAudienceConnection.count.mockResolvedValue(1);

    const service = new SocialAudienceService();
    jest.spyOn(service, 'getOverview').mockResolvedValue({ statuses: [], sources: [] } as any);

    await service.disconnectProvider(testScope, 'facebook_page');

    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ provider: 'FACEBOOK_PAGE' }),
    }));
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalled();
  });

  it('rejects Meta audience callbacks for a different requested provider', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        pendingState: 'state-1',
        requestedProvider: 'instagram',
      },
    } as any);

    const service = new SocialAudienceService();

    await expect(service.completeConnection(testScope, 'facebook_page', 'code-1', 'state-1'))
      .rejects.toThrow('Invalid audience connection provider');
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('skips scheduled audience sources without access and marks reconnect-required failures', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'closed-conn', userId: 'closed-user', workspaceId: 'closed', provider: 'INSTAGRAM' },
      {
        id: 'open-conn',
        workspaceId: 'open',
        userId: 'open-user',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-open',
        authConnectionId: 'auth-open',
      },
      {
        id: 'reconnect-conn',
        workspaceId: 'open',
        userId: 'reconnect-user',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-reconnect',
        authConnectionId: 'auth-reconnect',
        encryptedAccessToken: 'refused-source-token',
        authConnection: { id: 'auth-reconnect', encryptedAccessToken: 'refused-token' },
      },
    ] as any);

    const reconnectError = Object.assign(new Error('Invalid OAuth access token'), {
      isAxiosError: true,
      response: { status: 403, data: { error: { message: 'Invalid OAuth access token' } } },
    });
    const service = new SocialAudienceService();
    jest.spyOn((service as any).metrics, 'ensureUsableSourceConnection').mockImplementation(async (connection) => connection);
    const collectSpy = jest.spyOn((service as any).metrics, 'collectMetrics')
      .mockResolvedValueOnce({ syncedDays: 1 })
      .mockRejectedValueOnce(reconnectError);

    jest.mocked(hasActiveWorkspaceSubscription).mockImplementation(({ id }) => Promise.resolve(id !== 'closed'));
    const processedConnectionIds = await service.syncRecentMetricsForAll(7);

    expect(processedConnectionIds).toEqual(['open-conn']);
    expect(collectSpy).toHaveBeenCalledTimes(2);
    expect(collectSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'open-conn' }), '2026-04-17', '2026-04-24');
    expect(collectSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'reconnect-conn' }), '2026-04-17', '2026-04-24');
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'reconnect-conn', encryptedAccessToken: 'refused-source-token', status: { not: 'DISCONNECTED' } },
      data: expect.objectContaining({
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'auth-reconnect', encryptedAccessToken: 'refused-token', status: { not: 'DISCONNECTED' } },
      data: expect.objectContaining({
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      }),
    });
    expect(mockedLogger.warn).toHaveBeenCalledWith('social_audience_recent_sync_failed', expect.objectContaining({
      userId: 'reconnect-user',
      provider: 'instagram',
      sourceId: 'ig-reconnect',
      dateFrom: '2026-04-17',
      dateTo: '2026-04-24',
      error: expect.anything(),
    }));
  });

  it('does not mark audience connections reconnect-required for generic Meta 403 failures', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'active-conn',
        userId: 'active-user',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-active',
        authConnectionId: 'auth-active',
      },
    ] as any);

    const providerError = Object.assign(new Error('Unsupported get request'), {
      isAxiosError: true,
      response: { status: 403, data: { error: { message: 'Unsupported get request', code: 100 } } },
    });
    const service = new SocialAudienceService();
    jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockRejectedValue(providerError);

    const processedConnectionIds = await service.syncRecentMetricsForAll(7);

    expect(processedConnectionIds).toEqual([]);
    expect(mockPrisma.socialAudienceConnection.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalled();
    expect(mockedLogger.warn).toHaveBeenCalledWith('social_audience_recent_sync_failed', expect.objectContaining({
      userId: 'active-user',
      provider: 'instagram',
      sourceId: 'ig-active',
      error: expect.anything(),
    }));
  });

  it('stops scheduled audience syncs before the next connection when aborted', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        authConnectionId: 'auth-1',
      },
      {
        id: 'conn-2',
        userId: 'user-2',
        workspaceId: 'workspace-2',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-2',
        authConnectionId: 'auth-2',
      },
    ] as any);
    const abortController = new AbortController();
    const abortError = new Error('scheduler lease lost');
    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockImplementation(async () => {
      abortController.abort(abortError);
    });

    await expect(service.syncRecentMetricsForAll(7, abortController.signal)).rejects.toBe(abortError);

    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn-1' }), expect.any(String), expect.any(String));
    expect(mockedLogger.warn).not.toHaveBeenCalledWith('social_audience_recent_sync_failed', expect.anything());
  });

  it('syncs selected sources for the requested range and returns provider status metadata', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        status: 'CONNECTED',
        isSelected: true,
        authConnectionId: 'auth-1',
        encryptedAccessToken: 'encrypted-token',
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);

    const service = new SocialAudienceService();
    jest.spyOn((service as any).metrics, 'syncConnectionForRange').mockResolvedValue({ syncedDays: 3 });
    jest.spyOn(service, 'getProviderStatus').mockResolvedValue({
      provider: 'instagram',
      status: 'CONNECTED',
      isConfigured: true,
      availableCount: 1,
      selectedCount: 1,
      lastSyncedAt: null,
    } as any);

    const result = await service.syncSelectedSources(testScope, 'instagram', 30, ['conn-ig-1']);

    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'INSTAGRAM',
        isSelected: true,
        status: 'CONNECTED',
        authConnection: {
          status: 'CONNECTED',
        },
        id: { in: ['conn-ig-1'] },
      },
      include: {
        authConnection: true,
      },
      orderBy: { updatedAt: 'asc' },
    });
    expect((service as any).metrics.syncConnectionForRange).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conn-ig-1' }),
      '2026-03-25',
      '2026-04-24',
    );
    expect(result).toEqual(expect.objectContaining({
      provider: 'instagram',
      dateFrom: '2026-03-25',
      dateTo: '2026-04-24',
      syncedSourceCount: 1,
      syncedDays: 3,
    }));
  });

  it('persists synced Instagram audience snapshots and derives daily audience growth', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    const encryptedAccessToken = new TokenEncryptionService().encrypt('access-token');
    const connection = {
      id: 'conn-ig-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'INSTAGRAM',
      externalAccountId: 'ig-1',
      externalAccountName: 'Brand IG',
      status: 'CONNECTED',
      isSelected: true,
      authConnectionId: 'auth-1',
      encryptedAccessToken,
      authConnection: {
        id: 'auth-1',
        status: 'CONNECTED',
        tokenExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
      },
    };
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([connection] as any);
    mockPrisma.socialAudienceConnection.findUniqueOrThrow.mockResolvedValue(connection as any);
    mockPrisma.socialAudienceDailyMetric.upsert.mockResolvedValue({} as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follower_count',
              values: [
                {
                  end_time: '2026-04-22T07:00:00+0000',
                  value: 100,
                },
              ],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follower_count',
              values: [
                {
                  end_time: '2026-04-23T07:00:00+0000',
                  value: 112,
                },
              ],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follows_and_unfollows',
              values: [
                {
                  end_time: '2026-04-22T07:00:00+0000',
                  value: { follows: 100, unfollows: 0 },
                },
              ],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              name: 'follows_and_unfollows',
              values: [
                {
                  end_time: '2026-04-23T07:00:00+0000',
                  value: { follows: 112, unfollows: 0 },
                },
              ],
            },
          ],
        },
      } as any);

    const service = new SocialAudienceService();
    jest.spyOn(service, 'getProviderStatus').mockResolvedValue({
      provider: 'instagram',
      status: 'CONNECTED',
      isConfigured: true,
      availableCount: 1,
      selectedCount: 1,
      lastSyncedAt: '2026-04-24T12:00:00.000Z',
    } as any);

    const result = await service.syncSelectedSources(testScope, 'instagram', 30, ['conn-ig-1']);

    expect(mockedAxios.get).toHaveBeenCalledTimes(4);
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledTimes(2);
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: {
        workspaceId_provider_externalAccountId_date: {
          workspaceId: 'workspace-1',
          provider: 'INSTAGRAM',
          externalAccountId: 'ig-1',
          date: new Date('2026-04-22T00:00:00.000Z'),
        },
      },
      update: expect.objectContaining({
        audienceCountEndOfDay: null,
        netNewAudience: 100,
        rawPayload: expect.objectContaining({
          metricName: 'follower_count',
          movementMetricStatus: 'exact',
          newAudience: 100,
          audienceLoss: 0,
        }),
      }),
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        socialAudienceConnectionId: 'conn-ig-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        date: new Date('2026-04-22T00:00:00.000Z'),
        audienceCountEndOfDay: null,
        netNewAudience: 100,
      }),
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: {
        workspaceId_provider_externalAccountId_date: {
          workspaceId: 'workspace-1',
          provider: 'INSTAGRAM',
          externalAccountId: 'ig-1',
          date: new Date('2026-04-23T00:00:00.000Z'),
        },
      },
      update: expect.objectContaining({
        audienceCountEndOfDay: null,
        netNewAudience: 112,
      }),
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        date: new Date('2026-04-23T00:00:00.000Z'),
        audienceCountEndOfDay: null,
        netNewAudience: 112,
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'conn-ig-1', status: { not: 'DISCONNECTED' } },
      data: expect.objectContaining({
        status: 'CONNECTED',
        reconnectRequiredAt: null,
      }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'auth-1', status: { not: 'DISCONNECTED' } },
      data: expect.objectContaining({
        status: 'CONNECTED',
        reconnectRequiredAt: null,
      }),
    });
    expect(result).toEqual(expect.objectContaining({
      provider: 'instagram',
      dateFrom: '2026-03-25',
      dateTo: '2026-04-24',
      syncedSourceCount: 1,
      syncedDays: 2,
    }));
    const preparedLog = mockedLogger.info.mock.calls.find(([event]) => event === 'social_audience_metric_rows_prepared')?.[1] as Record<string, unknown>;
    expect(preparedLog).toEqual(expect.objectContaining({
      snapshotCount: 2,
      snapshotsSampleCount: 2,
      snapshotsSample: expect.any(Array),
      rowsWithDataCount: 2,
      rowsWithDataSampleCount: 2,
      rowsWithDataSample: expect.any(Array),
    }));
    expect(preparedLog).not.toHaveProperty('snapshots');
  });

  it('persists unavailable Instagram movement checks without deriving net growth', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    const encryptedAccessToken = new TokenEncryptionService().encrypt('access-token');
    const connection = {
      id: 'conn-ig-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      provider: 'INSTAGRAM',
      externalAccountId: 'ig-1',
      externalAccountName: 'Brand IG',
      status: 'CONNECTED',
      isSelected: true,
      authConnectionId: 'auth-1',
      encryptedAccessToken,
      authConnection: {
        id: 'auth-1',
        status: 'CONNECTED',
        tokenExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
      },
    };
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([connection] as any);
    mockPrisma.socialAudienceConnection.findUniqueOrThrow.mockResolvedValue(connection as any);
    mockPrisma.socialAudienceDailyMetric.upsert.mockResolvedValue({} as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [{ name: 'follower_count', values: [] }] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [{ end_time: '2026-04-23T07:00:00+0000', value: 0 }],
          }],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [{ name: 'follows_and_unfollows', values: [] }] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follows_and_unfollows',
            total_value: { breakdowns: [{ dimension_keys: ['follow_type'] }] },
          }],
        },
      } as any);

    const service = new SocialAudienceService();
    jest.spyOn(service, 'getProviderStatus').mockResolvedValue({
      provider: 'instagram',
      status: 'CONNECTED',
      isConfigured: true,
      availableCount: 1,
      selectedCount: 1,
      lastSyncedAt: '2026-04-24T12:00:00.000Z',
    } as any);

    const result = await service.syncSelectedSources(testScope, 'instagram', 30, ['conn-ig-1']);

    expect(result).toEqual(expect.objectContaining({ syncedDays: 1 }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledTimes(1);
    const upsertInput = mockPrisma.socialAudienceDailyMetric.upsert.mock.calls[0][0] as any;
    expect(upsertInput.update.netNewAudience).toBeNull();
    expect(upsertInput.update.rawPayload).toEqual(expect.objectContaining({
      metricName: 'follower_count',
      movementMetricChecked: 'follows_and_unfollows',
      movementMetricStatus: 'unavailable',
    }));
    expect(upsertInput.update.rawPayload).not.toHaveProperty('newAudience');
    expect(upsertInput.update.rawPayload).not.toHaveProperty('audienceLoss');
  });

  it('rejects selected-source syncs when no matching selected source is available', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([] as any);
    const service = new SocialAudienceService();
    const syncSpy = jest.spyOn((service as any).metrics, 'syncConnectionForRange');

    await expect(service.syncSelectedSources(testScope, 'instagram', 30, ['missing-source']))
      .rejects.toThrow('Select at least one instagram source before syncing');
    expect(syncSpy).not.toHaveBeenCalled();
  });

  it('maps selected source metadata with provider filters and nullable metadata', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-ig-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: 'Brand IG',
        isSelected: false,
        status: 'CONNECTED',
        lastSyncedAt: new Date('2026-04-22T08:30:00.000Z'),
        metadata: { followerCount: 1234 },
        authConnection: { status: 'CONNECTED' },
      },
      {
        id: 'conn-ig-2',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-2',
        externalAccountName: 'Empty Metadata IG',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
        authConnection: { status: 'CONNECTED' },
      },
      {
        id: 'conn-ig-stale',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-stale',
        externalAccountName: 'Stale IG',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
        authConnection: { status: 'DISCONNECTED' },
      },
    ] as any);

    const service = new SocialAudienceService();
    const result = await service.getSelectedSourceMetadata(testScope, {
      providers: ['instagram'],
      connectionIds: ['conn-ig-1', 'conn-ig-2'],
      includeUnselected: true,
    });

    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: { in: ['INSTAGRAM'] },
        status: 'CONNECTED',
        authConnection: {
          status: 'CONNECTED',
        },
        id: { in: ['conn-ig-1', 'conn-ig-2'] },
      },
      include: {
        authConnection: {
          select: { status: true },
        },
      },
      orderBy: [
        { provider: 'asc' },
        { externalAccountName: 'asc' },
      ],
    });
    expect(result).toEqual([
      {
        selectionId: 'conn-ig-1',
        provider: 'instagram',
        providerLabel: 'Instagram',
        sourceId: 'ig-1',
        sourceName: 'Brand IG',
        isSelected: false,
        status: 'CONNECTED',
        lastSyncedAt: '2026-04-22T08:30:00.000Z',
        metadata: { followerCount: 1234 },
      },
      {
        selectionId: 'conn-ig-2',
        provider: 'instagram',
        providerLabel: 'Instagram',
        sourceId: 'ig-2',
        sourceName: 'Empty Metadata IG',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
      },
    ]);
  });

  it('does not read stored metrics for stale selected audience sources', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-24T12:00:00.000Z'));
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-active',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-active',
        externalAccountName: 'Active IG',
        status: 'CONNECTED',
        isSelected: true,
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
      {
        id: 'conn-disconnected',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-disconnected',
        externalAccountName: 'Disconnected IG',
        status: 'DISCONNECTED',
        isSelected: true,
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
      {
        id: 'conn-stale-auth',
        userId: 'user-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-stale-auth',
        externalAccountName: 'Stale Auth IG',
        status: 'CONNECTED',
        isSelected: true,
        lastSyncedAt: new Date('2026-04-24T09:00:00.000Z'),
        authConnection: { status: 'DISCONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany
      .mockResolvedValueOnce([
        { date: new Date('2026-04-23T00:00:00.000Z'), rawPayload: { movementMetricChecked: 'follows_and_unfollows', movementMetricStatus: 'unavailable' } },
      ] as any)
      .mockResolvedValueOnce([
        {
          date: new Date('2026-04-23T00:00:00.000Z'),
          provider: 'INSTAGRAM',
          audienceCountEndOfDay: 456,
          netNewAudience: 12,
          socialAudienceConnection: {
            externalAccountId: 'ig-active',
            externalAccountName: 'Active IG',
          },
        },
      ] as any);

    const rows = await new SocialAudienceService().getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-23',
      dateTo: '2026-04-23',
      providers: ['instagram'],
    });

    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        isSelected: true,
        status: 'CONNECTED',
        provider: { in: ['INSTAGRAM'] },
        authConnection: {
          status: 'CONNECTED',
        },
      },
      include: {
        authConnection: true,
      },
      orderBy: { externalAccountName: 'asc' },
    });
    expect(mockPrisma.socialAudienceDailyMetric.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        socialAudienceConnectionId: { in: ['conn-active'] },
      }),
    }));
    expect(rows).toEqual([
      expect.objectContaining({
        provider: 'instagram',
        sourceId: 'ig-active',
        sourceName: 'Active IG',
      }),
    ]);
  });

  it.each([
    ['match it', 8, 10, 2],
    ['miss a member who joined', 11, 13, 2],
    ['miss a member who left', 7, 10, 3],
    ['are the only source', null, 10, 2],
  ])('splits the change of the member count into joins and leaves when the events %s', async (_case, netChange, newAudience, audienceLoss) => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-slack-1',
        userId: 'user-1',
        provider: 'SLACK',
        externalAccountId: 'C-general',
        externalAccountName: 'general',
        status: 'CONNECTED',
        isSelected: true,
        lastSyncedAt: new Date('2026-04-02T09:00:00.000Z'),
        authConnection: { status: 'CONNECTED' },
      },
    ] as any);
    mockPrisma.socialAudienceDailyMetric.findMany.mockResolvedValueOnce([
      {
        date: new Date('2026-04-01T00:00:00.000Z'),
        provider: 'SLACK',
        audienceCountEndOfDay: 108,
        netNewAudience: netChange,
        rawPayload: null,
        socialAudienceConnection: {
          externalAccountId: 'C-general',
          externalAccountName: 'general',
        },
      },
    ] as any);
    mockPrisma.personEvent.findMany.mockResolvedValue([
      ...Array.from({ length: 10 }, () => ({
        eventType: 'joined_community',
        occurredAt: new Date('2026-04-01T12:00:00.000Z'),
        audienceSource: { provider: 'slack', externalSourceId: 'C-general' },
      })),
      ...Array.from({ length: 2 }, () => ({
        eventType: 'left_community',
        occurredAt: new Date('2026-04-01T18:00:00.000Z'),
        audienceSource: { provider: 'slack', externalSourceId: 'C-general' },
      })),
    ] as any);

    const rows = await new SocialAudienceService().getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      providers: ['slack'],
    });

    expect(mockPrisma.personEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        eventType: { in: ['joined_community', 'left_community'] },
        audienceSource: {
          is: expect.objectContaining({
            provider: { in: ['slack'] },
            externalSourceId: { in: ['C-general'] },
          }),
        },
      }),
    }));
    expect(rows).toEqual([
      expect.objectContaining({
        provider: 'slack',
        sourceId: 'C-general',
        sourceName: 'general',
        newAudience,
        audienceLoss,
        netNewAudience: netChange ?? 8,
      }),
    ]);
  });

  it('returns no daily audience rows when the user has no selected sources', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([] as any);

    const rows = await new SocialAudienceService().getDailyAudienceRows(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-07',
      providers: ['instagram'],
    });

    expect(rows).toEqual([]);
    expect(mockPrisma.socialAudienceDailyMetric.findMany).not.toHaveBeenCalled();
  });

  it('stores the raw metric snapshot payload for Meta audience syncs', async () => {
    mockedAxios.get.mockResolvedValue({
      data: {
        data: [
          {
            name: 'follower_count',
            values: [
              {
                end_time: '2026-04-10T07:00:00+0000',
                value: 456,
                extra_field: 'kept',
              },
            ],
          },
        ],
      },
    } as any);

    const provider = new MetaAudienceGraphProvider('v25.0');
    const encryptedAccessToken = new TokenEncryptionService().encrypt('access-token');
    const snapshots = await provider.syncMetrics({
      provider: 'INSTAGRAM',
      externalAccountId: 'ig-1',
      encryptedAccessToken,
    }, '2026-04-10', '2026-04-10');

    expect(snapshots).toEqual([
      expect.objectContaining({
        date: '2026-04-10',
        audienceCountEndOfDay: null,
        newAudience: 456,
        rawPayload: expect.objectContaining({
          rawSnapshot: expect.objectContaining({
            end_time: '2026-04-10T07:00:00+0000',
            extra_field: 'kept',
          }),
        }),
      }),
    ]);
  });
});
