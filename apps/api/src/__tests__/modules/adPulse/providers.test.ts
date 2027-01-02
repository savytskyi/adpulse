jest.mock('axios', () => {
  const mockedAxios = {
    get: jest.fn(),
    post: jest.fn(),
    isAxiosError: (value: unknown) => Boolean((value as { isAxiosError?: boolean })?.isAxiosError),
  };

  return {
    __esModule: true,
    default: mockedAxios,
    ...mockedAxios,
  };
});

jest.mock('../../../lib/logger', () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

import axios from 'axios';
import { logger } from '../../../lib/logger';
import { linkedInCampaignMetricEntityType } from '../../../modules/adPulse/adMetrics/metricRowSemantics';
import {
  GoogleAdsProvider,
  LinkedInAdsProvider,
  MetaAdsProvider,
  ProviderConfigurationError,
  ProviderReconnectRequiredError,
  RedditAdsProvider,
  TikTokAdsProvider,
} from '../../../modules/adPulse/providers';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedLogger = logger as jest.Mocked<typeof logger>;

/** Reports and objects are both GET requests, so each kind gets its own queue of answers. */
function routeTikTokRequests() {
  const reports = jest.fn();
  const objects = jest.fn();
  mockedAxios.get.mockImplementation((url, config) => (url.includes('/report/integrated/get/') ? reports : objects)(url, config));
  return { reports, objects };
}

describe('ad pulse providers', () => {
  const originalMetaAppId = process.env.AD_PULSE_META_APP_ID;
  const originalMetaAppSecret = process.env.AD_PULSE_META_APP_SECRET;
  const originalMetaApiVersion = process.env.AD_PULSE_META_API_VERSION;
  const originalGoogleClientId = process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID;
  const originalGoogleClientSecret = process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET;
  const originalGoogleDeveloperToken = process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN;
  const originalGoogleApiVersion = process.env.AD_PULSE_GOOGLE_ADS_API_VERSION;
  const originalTikTokAppId = process.env.AD_PULSE_TIKTOK_APP_ID;
  const originalTikTokAppSecret = process.env.AD_PULSE_TIKTOK_APP_SECRET;
  const originalLinkedInClientId = process.env.AD_PULSE_LINKEDIN_CLIENT_ID;
  const originalLinkedInClientSecret = process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET;
  const originalLinkedInApiVersion = process.env.AD_PULSE_LINKEDIN_API_VERSION;
  const originalRedditClientId = process.env.AD_PULSE_REDDIT_CLIENT_ID;
  const originalRedditClientSecret = process.env.AD_PULSE_REDDIT_CLIENT_SECRET;
  const originalRedditUserAgent = process.env.AD_PULSE_REDDIT_USER_AGENT;
  const originalFacebookAppId = process.env.FACEBOOK_APP_ID;
  const originalFacebookAppSecret = process.env.FACEBOOK_APP_SECRET;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedAxios.get.mockReset();
    mockedAxios.post.mockReset();
    mockedAxios.get.mockResolvedValue({ data: { data: [] } } as any);
    process.env.NODE_ENV = 'test';
    delete process.env.AD_PULSE_META_APP_ID;
    delete process.env.AD_PULSE_META_APP_SECRET;
    delete process.env.AD_PULSE_META_API_VERSION;
    delete process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID;
    delete process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET;
    delete process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN;
    delete process.env.AD_PULSE_GOOGLE_ADS_API_VERSION;
    delete process.env.AD_PULSE_TIKTOK_APP_ID;
    delete process.env.AD_PULSE_TIKTOK_APP_SECRET;
    delete process.env.AD_PULSE_LINKEDIN_CLIENT_ID;
    delete process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET;
    delete process.env.AD_PULSE_LINKEDIN_API_VERSION;
    delete process.env.AD_PULSE_REDDIT_CLIENT_ID;
    delete process.env.AD_PULSE_REDDIT_CLIENT_SECRET;
    delete process.env.AD_PULSE_REDDIT_USER_AGENT;
    delete process.env.FACEBOOK_APP_ID;
    delete process.env.FACEBOOK_APP_SECRET;
  });

  afterAll(() => {
    process.env.AD_PULSE_META_APP_ID = originalMetaAppId;
    process.env.AD_PULSE_META_APP_SECRET = originalMetaAppSecret;
    if (originalMetaApiVersion === undefined) {
      delete process.env.AD_PULSE_META_API_VERSION;
    } else {
      process.env.AD_PULSE_META_API_VERSION = originalMetaApiVersion;
    }
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = originalGoogleClientId;
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = originalGoogleClientSecret;
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = originalGoogleDeveloperToken;
    process.env.AD_PULSE_GOOGLE_ADS_API_VERSION = originalGoogleApiVersion;
    process.env.AD_PULSE_TIKTOK_APP_ID = originalTikTokAppId;
    process.env.AD_PULSE_TIKTOK_APP_SECRET = originalTikTokAppSecret;
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = originalLinkedInClientId;
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = originalLinkedInClientSecret;
    process.env.AD_PULSE_LINKEDIN_API_VERSION = originalLinkedInApiVersion;
    process.env.AD_PULSE_REDDIT_CLIENT_ID = originalRedditClientId;
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = originalRedditClientSecret;
    process.env.AD_PULSE_REDDIT_USER_AGENT = originalRedditUserAgent;
    process.env.FACEBOOK_APP_ID = originalFacebookAppId;
    process.env.FACEBOOK_APP_SECRET = originalFacebookAppSecret;
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('returns all Meta ad accounts across continuation pages', async () => {
    process.env.AD_PULSE_META_APP_ID = 'app';
    process.env.AD_PULSE_META_APP_SECRET = 'secret';
    const firstPage = Array.from({ length: 50 }, (_, index) => ({ id: `act_${index + 1}` }));
    const next = 'https://graph.facebook.com/v25.0/me/adaccounts?after=page-two';
    mockedAxios.get.mockResolvedValueOnce({ data: { data: firstPage, paging: { next } } } as any)
      .mockResolvedValueOnce({ data: { data: [{ id: 'act_51' }] } } as any);
    const accounts = await new MetaAdsProvider().listAdAccounts({
      platform: 'meta', userId: 'owner', connectionId: 'connection',
      accessToken: 'test-token', refreshToken: null, expiresAt: null, metadata: null,
    });
    expect(accounts).toHaveLength(51);
    expect(accounts.at(-1)?.accountId).toBe('51');
    expect(mockedAxios.get).toHaveBeenLastCalledWith(next, expect.objectContaining({ maxRedirects: 0 }));
  });

  it.each([
    ['failed page', () => mockedAxios.get.mockRejectedValueOnce(new Error('page unavailable'))],
    ['malformed success', () => mockedAxios.get.mockResolvedValueOnce({ data: {} } as any)],
    ['repeated cursor', (next: string) => mockedAxios.get.mockResolvedValueOnce({ data: { data: [], paging: { next } } } as any)],
  ] as const)('rejects a Meta listing with a %s after valid rows', async (_label, arrangeSecondPage) => {
    process.env.AD_PULSE_META_APP_ID = 'app';
    process.env.AD_PULSE_META_APP_SECRET = 'secret';
    const next = 'https://graph.facebook.com/v25.0/me/adaccounts?after=page-two';
    mockedAxios.get.mockResolvedValueOnce({ data: { data: [{ id: 'act_1' }], paging: { next } } } as any);
    arrangeSecondPage(next);
    await expect(new MetaAdsProvider().listAdAccounts({
      platform: 'meta', userId: 'owner', connectionId: 'connection',
      accessToken: 'test-token', refreshToken: null, expiresAt: null, metadata: null,
    })).rejects.toThrow();
    expect(mockedAxios.get).toHaveBeenCalledTimes(2);
  });

  it('accepts a specifically empty Meta account collection', async () => {
    process.env.AD_PULSE_META_APP_ID = 'app';
    process.env.AD_PULSE_META_APP_SECRET = 'secret';
    mockedAxios.get.mockResolvedValueOnce({ data: { data: [] } } as any);
    await expect(new MetaAdsProvider().listAdAccounts({
      platform: 'meta', userId: 'owner', connectionId: 'connection',
      accessToken: 'test-token', refreshToken: null, expiresAt: null, metadata: null,
    })).resolves.toEqual([]);
  });

  it('rejects Meta connections when credentials are not configured', async () => {
    const provider = new MetaAdsProvider();

    expect(provider.buildAuthorizationUrl('state', 'https://app.example.com')).toBeNull();
    await expect(provider.connect({ code: 'mock', redirectUri: 'https://app.example.com' })).rejects.toThrow(
      'Meta Ads is not configured for live connections',
    );
  });

  it('uses Meta Graph API v25 by default and normalizes configured versions', () => {
    process.env.AD_PULSE_META_APP_ID = 'app-id';
    process.env.AD_PULSE_META_APP_SECRET = 'app-secret';
    const provider = new MetaAdsProvider();

    expect(new URL(provider.buildAuthorizationUrl('state-1', 'https://app.example.com/callback')!).pathname).toBe('/v25.0/dialog/oauth');

    process.env.AD_PULSE_META_API_VERSION = '24.0';

    expect(new URL(provider.buildAuthorizationUrl('state-2', 'https://app.example.com/callback')!).pathname).toBe('/v24.0/dialog/oauth');
  });

  it.each([
    ['meta', () => new MetaAdsProvider()],
    ['google', () => new GoogleAdsProvider()],
    ['tiktok', () => new TikTokAdsProvider()],
    ['linkedin', () => new LinkedInAdsProvider()],
    ['reddit', () => new RedditAdsProvider()],
  ] as const)('returns mock account and report data for %s when the connection is marked as mock', async (_platform, createProvider) => {
    const provider = createProvider();
    const connection = {
      userId: 'user-1',
      platform: _platform,
      connectionId: `conn-${_platform}`,
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      metadata: { source: 'mock' },
    };

    const [account] = await provider.listAdAccounts(connection as any);
    const rows = await provider.fetchCampaignInsights(connection as any, account, {
      start: '2026-04-10',
      end: '2026-04-10',
    });
    const timeline = await provider.fetchCampaignInsightsTimeline(connection as any, account, {
      start: '2026-04-10',
      end: '2026-04-12',
    });
    const hourly = await provider.fetchCampaignInsightsHourly?.(connection as any, account, {
      start: '2026-04-10',
      end: '2026-04-10',
    });
    const breakdown = await provider.fetchConversionBreakdown?.(connection as any, account, {
      start: '2026-04-10',
      end: '2026-04-10',
    });

    expect(account).toEqual(expect.objectContaining({
      accountId: expect.any(String),
      accountName: expect.stringContaining('Demo'),
    }));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.accountId === account.accountId)).toBe(true);
    expect(timeline).toHaveLength(3);
    expect(timeline.every((point) => point.rows.every((row) => row.accountId === account.accountId))).toBe(true);
    expect(hourly?.length).toBeGreaterThan(0);
    expect(hourly?.every((point) => point.rows.every((row) => row.accountId === account.accountId))).toBe(true);
    expect(breakdown?.rows.length).toBeGreaterThan(0);
    expect(breakdown?.rows.every((row) => row.accountId === account.accountId)).toBe(true);
  });

  it('uses seeded account campaign metadata for mock seed reports', async () => {
    const provider = new MetaAdsProvider();
    const connection = {
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-meta',
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      metadata: { source: 'mock_seed' },
    };
    const account = {
      accountId: 'act_880001',
      accountName: 'Northstar Labs Meta Ads',
      currency: 'USD',
      timezone: 'UTC',
      metadata: {
        source: 'local_mock_data',
        seededMock: {
          campaigns: [
            {
              id: 'meta_1_1_instagram',
              name: 'Northstar Labs Prospecting to instagram',
              status: 'PAUSED',
              spendBase: 100,
              impressionBase: 10_000,
              clickBase: 250,
              conversionBase: 4,
              revenueMultiplier: 60,
              instagramFollowsBase: 12,
              instagramProfileVisitsBase: 50,
            },
          ],
        },
      },
    };

    const rows = await provider.fetchCampaignInsights(connection as any, account as any, {
      start: '2026-04-10',
      end: '2026-04-10',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(expect.objectContaining({
      accountId: 'act_880001',
      campaignId: 'meta_1_1_instagram',
      campaignName: 'Northstar Labs Prospecting to instagram',
      status: 'PAUSED',
    }));
    expect(rows[0].instagramFollows).toBeGreaterThan(0);
    expect(rows[0].instagramProfileVisits).toBeGreaterThan(0);
    expect(rows[0].rawPayload).toEqual(expect.objectContaining({ source: 'mock_seed' }));
  });

  it('rejects persisted mock connections in production instead of serving mock data', async () => {
    process.env.NODE_ENV = 'production';
    const provider = new MetaAdsProvider();
    const connection = {
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-meta',
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      metadata: { source: 'mock' },
    };

    await expect(provider.listAdAccounts(connection as any)).rejects.toThrow(
      'Reconnect this ad platform account before using it in production',
    );
    await expect(provider.fetchCampaignInsights(connection as any, {
      accountId: 'meta-demo',
      accountName: 'Meta Demo',
      currency: 'USD',
      timezone: 'UTC',
    } as any, { start: '2026-04-10', end: '2026-04-10' })).rejects.toThrow(
      'Reconnect this ad platform account before using it in production',
    );
  });

  it.each([
    ['meta', () => new MetaAdsProvider()],
    ['google', () => new GoogleAdsProvider()],
    ['tiktok', () => new TikTokAdsProvider()],
    ['linkedin', () => new LinkedInAdsProvider()],
    ['reddit', () => new RedditAdsProvider()],
  ] as const)('never gives synthetic figures to a real %s connection without provider credentials', async (_platform, createProvider) => {
    const provider = createProvider();
    const connection = {
      userId: 'user-1',
      platform: _platform,
      connectionId: `conn-${_platform}`,
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      metadata: null,
    } as any;
    const account = { accountId: 'real-1', accountName: 'Real account', currency: 'EUR', timezone: 'UTC' } as any;
    const range = { start: '2026-04-10', end: '2026-04-10' };

    await expect(provider.listAdAccounts(connection)).rejects.toThrow('is not configured');
    await expect(provider.fetchCampaignInsights(connection, account, range)).rejects.toThrow();
    await expect(provider.fetchCampaignInsightsTimeline(connection, account, range)).rejects.toThrow();
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('keeps missing live provider config errors explicit in production', async () => {
    process.env.NODE_ENV = 'production';
    const provider = new GoogleAdsProvider();

    await expect(provider.listAdAccounts({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-google',
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      metadata: null,
    })).rejects.toThrow('Google Ads is not configured for live account sync');

    await expect(provider.refreshToken({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-google',
      accessToken: null,
      refreshToken: null,
      expiresAt: new Date('2026-04-01T00:00:00.000Z'),
      metadata: null,
    })).rejects.toThrow('Google Ads is not configured for live token refresh');
  });

  it('matches comparison rows by platform, account, and campaign', async () => {
    const provider = new MetaAdsProvider();
    const fetchCampaignInsights = jest.fn()
      .mockResolvedValueOnce([
        {
          platform: 'meta',
          accountId: 'account-a',
          accountName: 'Account A',
          campaignId: 'shared-campaign',
          campaignName: 'Shared Campaign',
          status: 'ACTIVE',
          spend: 100,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 10,
          cpa: 10,
          revenue: 200,
          roas: 2,
          deltas: {},
        },
        {
          platform: 'meta',
          accountId: 'account-b',
          accountName: 'Account B',
          campaignId: 'shared-campaign',
          campaignName: 'Shared Campaign',
          status: 'ACTIVE',
          spend: 200,
          impressions: 2000,
          clicks: 200,
          ctr: 10,
          cpc: 1,
          cpm: 100,
          conversions: 20,
          cpa: 10,
          revenue: 400,
          roas: 2,
          deltas: {},
        },
      ])
      .mockResolvedValueOnce([
        {
          platform: 'meta',
          accountId: 'account-a',
          accountName: 'Account A',
          campaignId: 'shared-campaign',
          campaignName: 'Shared Campaign',
          status: 'ACTIVE',
          spend: 50,
          impressions: 1000,
          clicks: 100,
          ctr: 10,
          cpc: 0.5,
          cpm: 50,
          conversions: 10,
          cpa: 5,
          revenue: 100,
          roas: 2,
          deltas: {},
        },
        {
          platform: 'meta',
          accountId: 'account-b',
          accountName: 'Account B',
          campaignId: 'shared-campaign',
          campaignName: 'Shared Campaign',
          status: 'ACTIVE',
          spend: 100,
          impressions: 2000,
          clicks: 200,
          ctr: 10,
          cpc: 0.5,
          cpm: 50,
          conversions: 20,
          cpa: 5,
          revenue: 200,
          roas: 2,
          deltas: {},
        },
      ]);
    (provider as any).fetchCampaignInsights = fetchCampaignInsights;

    await expect(
      provider.fetchCampaignInsightsWithComparison(
        { isMock: false } as any,
        { accountId: 'ignored', accountName: 'Ignored' },
        { start: '2026-04-10', end: '2026-04-10' },
        { start: '2026-04-09', end: '2026-04-09' },
      ),
    ).resolves.toEqual([
      expect.objectContaining({ accountId: 'account-a', deltas: expect.objectContaining({ spend: 100, revenue: 100, impressions: 0, clicks: 0, cpc: 100 }) }),
      expect.objectContaining({ accountId: 'account-b', deltas: expect.objectContaining({ spend: 100, revenue: 100, impressions: 0, clicks: 0, cpc: 100 }) }),
    ]);
  });

  it('maps live Meta account and insight responses', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({ data: { access_token: 'meta-short-access', expires_in: 3600 } } as any)
      .mockResolvedValueOnce({ data: { access_token: 'meta-long-access', expires_in: 5184000 } } as any)
      .mockResolvedValueOnce({ data: { id: 'person-1' } } as any)
      .mockResolvedValueOnce({ data: { data: [{ id: '111', name: 'Meta Main', currency: 'EUR', timezone_name: 'UTC' }] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '120',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '8' }],
              action_values: [{ action_type: 'purchase', value: '520' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          'camp-1': { id: 'camp-1', status: 'PAUSED', effective_status: 'PAUSED' },
        },
      } as any);

    const provider = new MetaAdsProvider();
    const connection = await provider.connect({ code: 'code', redirectUri: 'https://app.example.com' });
    expect(connection).toMatchObject({ accessToken: 'meta-long-access', externalUserId: 'person-1' });
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, 'https://graph.facebook.com/v25.0/me', expect.objectContaining({ params: { access_token: 'meta-long-access', fields: 'id' } }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.facebook.com/v25.0/oauth/access_token', expect.objectContaining({
      params: expect.objectContaining({
        grant_type: 'fb_exchange_token',
        fb_exchange_token: 'meta-short-access',
      }),
    }));
    const context = {
      userId: 'user-1',
      platform: 'meta' as const,
      connectionId: 'conn-1',
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      expiresAt: connection.expiresAt,
      metadata: connection.metadata,
      isMock: false,
    };

    expect(provider.buildAuthorizationUrl('state', 'https://app.example.com')).toContain('facebook.com');
    await expect(provider.listAdAccounts(context)).resolves.toEqual([
      expect.objectContaining({ accountId: '111', accountName: 'Meta Main' }),
    ]);
    await expect(provider.fetchCampaignInsights(context, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ campaignId: 'camp-1', status: 'PAUSED', conversions: 8, revenue: 520, roas: 4.33 }),
    ]);
  });

  it('does not connect Meta Ads without the id of the person, and adds a missing one with a refresh', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';
    const token = { data: { access_token: 'meta-long-access', expires_in: 5184000 } } as any;
    const provider = new MetaAdsProvider();
    mockedAxios.get.mockResolvedValueOnce(token).mockResolvedValueOnce(token).mockResolvedValueOnce({ data: {} } as any);
    await expect(provider.connect({ code: 'code', redirectUri: 'https://app.example.com' })).rejects.toThrow('identifier');

    const context = { userId: 'user-1', platform: 'meta' as const, connectionId: 'conn-1', accessToken: 'old', refreshToken: null, expiresAt: new Date(), metadata: null };
    mockedAxios.get.mockResolvedValueOnce(token).mockResolvedValueOnce({ data: { id: 'person-1' } } as any);
    await expect(provider.refreshToken(context)).resolves.toMatchObject({ accessToken: 'meta-long-access', externalUserId: 'person-1' });
    mockedAxios.get.mockResolvedValueOnce(token).mockResolvedValueOnce({ data: {} } as any);
    const refreshed = await provider.refreshToken(context);
    expect(refreshed).toMatchObject({ accessToken: 'meta-long-access' });
    expect(refreshed.externalUserId).toBeUndefined();
    mockedAxios.get.mockClear();
    mockedAxios.get.mockResolvedValueOnce(token);
    await provider.refreshToken({ ...context, externalUserId: 'person-1' });
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
  });

  it('keeps Meta reporting usable when optional campaign status lookup is denied', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '120',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '8' }],
              action_values: [{ action_type: 'purchase', value: '520' }],
            },
          ],
        },
      } as any)
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Unsupported get request',
        response: { status: 403, data: { error: { message: 'Unsupported get request' } } },
      });

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ campaignId: 'camp-1', status: 'UNKNOWN', conversions: 8, revenue: 520 }),
    ]);
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_campaign_metadata_fetch_failed', expect.objectContaining({ campaignCount: 1 }));
  });

  it('refreshes Meta tokens with the long-lived token exchange and keeps connection metadata', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';
    mockedAxios.get.mockResolvedValueOnce({ data: { access_token: 'meta-new-access', expires_in: 5184000 } } as any);

    const provider = new MetaAdsProvider();
    const refreshed = await provider.refreshToken({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-old-access',
      refreshToken: null,
      expiresAt: new Date('2026-05-01T00:00:00.000Z'),
      metadata: { source: 'live', profileName: 'Meta User' },
      isMock: false,
    });

    expect(mockedAxios.get).toHaveBeenCalledWith('https://graph.facebook.com/v25.0/oauth/access_token', expect.objectContaining({
      params: expect.objectContaining({
        grant_type: 'fb_exchange_token',
        fb_exchange_token: 'meta-old-access',
      }),
    }));
    expect(refreshed).toEqual({
      accessToken: 'meta-new-access',
      refreshToken: null,
      expiresAt: expect.any(Date),
      metadata: { source: 'live', profileName: 'Meta User' },
    });
    expect(refreshed.expiresAt?.getTime()).toBeGreaterThan(Date.now());
  });

  it('treats missing Meta tokens during refresh as reconnect-required without calling Graph', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    const provider = new MetaAdsProvider();

    await expect(provider.refreshToken({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: null,
      refreshToken: null,
      expiresAt: new Date('2026-05-01T00:00:00.000Z'),
      metadata: { source: 'live' },
      isMock: false,
    })).rejects.toThrow(ProviderReconnectRequiredError);
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('maps live Meta ad set performance rows', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '120',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '8' }],
              action_values: [{ action_type: 'purchase', value: '520' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-7',
              adset_name: 'Warm 30d',
              spend: '120',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '8' }],
              action_values: [{ action_type: 'purchase', value: '520' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({
        data: {
          'camp-1': { id: 'camp-1', status: 'PAUSED', effective_status: 'PAUSED' },
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityLevel: 'subcampaign',
        entityId: 'adset-7',
        entityName: 'Warm 30d',
        entityType: 'meta_ad_set',
        campaignId: 'camp-1',
        status: 'PAUSED',
        conversions: 8,
        revenue: 520,
        roas: 4.33,
      }),
    ]);
  });

  it('maps Meta conversion breakdown rows from conversion-like actions', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              actions: [
                { action_type: 'complete_registration', value: '5' },
                { action_type: 'purchase', value: '2' },
                { action_type: 'link_click', value: '30' },
              ],
              action_values: [{ action_type: 'purchase', value: '120' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({
        data: {
          'camp-1': { id: 'camp-1', status: 'PAUSED', effective_status: 'PAUSED' },
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      completeness: 'complete',
      notes: ['Meta conversion breakdown uses action-type mapping and may not perfectly match Meta\'s aggregate conversions total.'],
      rows: [
        expect.objectContaining({ conversionKey: 'complete_registration', conversionLabel: 'Complete Registration', status: 'PAUSED', count: 5, value: null }),
        expect.objectContaining({ conversionKey: 'purchase', conversionLabel: 'Purchase', status: 'PAUSED', count: 2, value: 120 }),
      ],
    });
  });

  it('maps Meta Instagram follows from an explicit insight field if Meta returns one without requesting it', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              instagram_follows: '7',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      completeness: 'complete',
      notes: [
        'Meta conversion breakdown uses action-type mapping and may not perfectly match Meta\'s aggregate conversions total.',
        'Instagram follows are Meta-reported platform outcomes, not pixel/CAPI conversions, and historical availability can vary by account and API response shape.',
      ],
      rows: [
        expect.objectContaining({
          conversionKey: 'instagram_follows',
          conversionLabel: 'Instagram Follows',
          count: 7,
          entityLevel: 'campaign',
          metadata: expect.objectContaining({ metricSource: 'explicit_field', rawMetricField: 'instagram_follows' }),
        }),
      ],
    });

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          level: 'campaign',
          fields: expect.not.stringContaining('instagram_follows'),
        }),
      }),
    );
  });

  it('maps Meta Instagram profile visits from an explicit insight field and logs returned fields separately from actions', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [
          {
            account_id: '111',
            account_name: 'Meta Main',
            campaign_id: 'camp-1',
            campaign_name: 'Retargeting',
            spend: '44',
            impressions: '4400',
            clicks: '88',
            ctr: '2',
            cpc: '0.5',
            cpm: '10',
            actions: [{ action_type: 'post_save', value: '9' }],
            action_values: [],
            unique_actions: [{ action_type: 'post_reaction', value: '15' }],
            instagram_profile_visits: '11',
          },
        ],
      },
    } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        campaignId: 'camp-1',
        instagramProfileVisits: 11,
        costPerInstagramProfileVisit: 4,
        conversions: null,
        instagramFollows: null,
      }),
    ]);

    expect(mockedAxios.get).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.stringContaining('instagram_profile_visits'),
        }),
      }),
    );
    expect(mockedLogger.info).toHaveBeenCalledWith(
      'meta_insights_response_fields',
      expect.objectContaining({
        accountId: '111',
        returnedFields: expect.arrayContaining(['instagram_profile_visits', 'actions', 'unique_actions']),
        returnedOptionalFields: expect.arrayContaining(['instagram_profile_visits']),
        returnedActionTypes: expect.arrayContaining(['post_reaction', 'post_save']),
      }),
    );
  });

  it('keeps Meta Instagram profile visits safe when the explicit field is omitted from the payload', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [
          {
            account_id: '111',
            account_name: 'Meta Main',
            campaign_id: 'camp-1',
            campaign_name: 'Retargeting',
            spend: '44',
            impressions: '4400',
            clicks: '88',
            ctr: '2',
            cpc: '0.5',
            cpm: '10',
            actions: [{ action_type: 'post_save', value: '9' }],
            action_values: [],
            unique_actions: [],
          },
        ],
      },
    } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        campaignId: 'camp-1',
        instagramProfileVisits: null,
        costPerInstagramProfileVisit: null,
        conversions: null,
        instagramFollows: null,
      }),
    ]);
  });

  it('logs requested Meta insight fields that are omitted from the response', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [
          {
            account_id: '111',
            account_name: 'Meta Main',
            campaign_id: 'camp-1',
            campaign_name: 'Retargeting',
            spend: '44',
            impressions: '4400',
            clicks: '88',
            ctr: '2',
            cpc: '0.5',
            cpm: '10',
            actions: [{ action_type: 'purchase', value: '2' }],
            unique_actions: [],
          },
        ],
      },
    } as any);

    const provider = new MetaAdsProvider();
    const rows = await provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' });

    expect(rows[0]).toEqual(expect.objectContaining({
      conversions: 2,
      revenue: null,
    }));
    expect(mockedLogger.info).toHaveBeenCalledWith(
      'meta_insights_response_fields',
      expect.objectContaining({
        requestedFields: expect.arrayContaining(['action_values']),
        returnedRequestedFields: expect.not.arrayContaining(['action_values']),
        missingRequestedFields: expect.arrayContaining(['action_values']),
      }),
    );
  });

  it('falls back to campaign-level Instagram profile visit totals when lower-level performance rows do not reconcile', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '100',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.25',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '5' }],
              action_values: [{ action_type: 'purchase', value: '250' }],
              instagram_profile_visits: '10',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              spend: '100',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.25',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '5' }],
              action_values: [{ action_type: 'purchase', value: '250' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityLevel: 'campaign',
        entityId: 'camp-1',
        instagramProfileVisits: 10,
        costPerInstagramProfileVisit: 10,
        revenue: 250,
      }),
    ]);
  });

  it('retries Meta insight fetches without instagram_profile_visits when Meta rejects the field param', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          status: 400,
          data: {
            error: {
              message:
                '(#100) instagram_profile_visits is not valid for fields param. please check https://developers.facebook.com/docs/marketing-api/reference/ads-insights/ for all valid values',
            },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '50',
              impressions: '5000',
              clicks: '150',
              ctr: '3',
              cpc: '0.33',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '2' }],
              action_values: [{ action_type: 'purchase', value: '120' }],
              unique_actions: [],
            },
          ],
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        campaignId: 'camp-1',
        spend: 50,
        conversions: 2,
        instagramProfileVisits: null,
      }),
    ]);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      1,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.stringContaining('instagram_profile_visits'),
        }),
      }),
    );
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.not.stringContaining('instagram_profile_visits'),
        }),
      }),
    );
  });

  it('retries Meta insight fetches without unique_actions when Meta rejects the field param', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          status: 400,
          data: {
            error: {
              message: '(#100) unique_actions is not valid for fields param',
            },
          },
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsightsTimeline({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      { date: '2026-04-10', rows: [] },
    ]);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      1,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.stringContaining('unique_actions'),
        }),
      }),
    );
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.not.stringContaining('unique_actions'),
        }),
      }),
    );
  });

  it('keeps retrying Meta insight fetches when optional field rejections omit the field name', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          status: 400,
          data: {
            error: {
              message: '(#100) Requested field is not valid for fields param',
            },
          },
        },
      } as any)
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          status: 400,
          data: {
            error: {
              message: '(#100) Requested field is not valid for fields param',
            },
          },
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([]);

    expect(mockedAxios.get.mock.calls[1]?.[0]).toBe('https://graph.facebook.com/v25.0/act_111/insights');
    const secondRequestFields = String((mockedAxios.get.mock.calls[1]?.[1] as any)?.params?.fields || '');
    expect(secondRequestFields).not.toContain('instagram_profile_visits');
    expect(secondRequestFields).toContain('unique_actions');
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      3,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.not.stringContaining('unique_actions'),
        }),
      }),
    );
    expect(mockedLogger.info).toHaveBeenCalledWith(
      'meta_insights_optional_field_unsupported',
      expect.objectContaining({
        field: 'instagram_profile_visits',
        confidence: 'guessed',
      }),
    );
    expect(mockedLogger.info).toHaveBeenCalledWith(
      'meta_insights_optional_field_unsupported',
      expect.objectContaining({
        field: 'unique_actions',
        confidence: 'guessed',
      }),
    );
  });

  it('maps Meta Instagram follows from actions arrays at campaign and ad set level', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              actions: [{ action_type: 'instagram_profile_follow', value: '5' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              actions: [{ action_type: 'instagram_profile_follow', value: '3' }],
            },
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-2',
              adset_name: 'Cold Audience',
              actions: [{ action_type: 'instagram_profile_follow', value: '2' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      completeness: 'complete',
      notes: [
        'Meta conversion breakdown uses action-type mapping and may not perfectly match Meta\'s aggregate conversions total.',
        'Instagram follows are Meta-reported platform outcomes, not pixel/CAPI conversions, and historical availability can vary by account and API response shape.',
      ],
      rows: [
        expect.objectContaining({
          conversionKey: 'instagram_follows',
          count: 3,
          entityLevel: 'adset',
          entityId: 'adset-1',
          entityName: 'Warm Audience',
          metadata: expect.objectContaining({ metricSource: 'actions', rawActionType: 'instagram_profile_follow' }),
        }),
        expect.objectContaining({
          conversionKey: 'instagram_follows',
          count: 2,
          entityLevel: 'adset',
          entityId: 'adset-2',
          entityName: 'Cold Audience',
        }),
      ],
    });
  });

  it('maps Meta Instagram follows at ad level when ad rows are available', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              actions: [{ action_type: 'instagram_profile_follow', value: '5' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              actions: [{ action_type: 'instagram_profile_follow', value: '5' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              ad_id: 'ad-1',
              ad_name: 'Creator Reel A',
              actions: [{ action_type: 'instagram_profile_follow', value: '2' }],
            },
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              ad_id: 'ad-2',
              ad_name: 'Creator Reel B',
              actions: [{ action_type: 'instagram_profile_follow', value: '3' }],
            },
          ],
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      completeness: 'complete',
      notes: [
        'Meta conversion breakdown uses action-type mapping and may not perfectly match Meta\'s aggregate conversions total.',
        'Instagram follows are Meta-reported platform outcomes, not pixel/CAPI conversions, and historical availability can vary by account and API response shape.',
      ],
      rows: [
        expect.objectContaining({
          conversionKey: 'instagram_follows',
          count: 2,
          entityLevel: 'ad',
          entityId: 'ad-1',
          entityName: 'Creator Reel A',
          adSetId: 'adset-1',
          adSetName: 'Warm Audience',
        }),
        expect.objectContaining({
          conversionKey: 'instagram_follows',
          count: 3,
          entityLevel: 'ad',
          entityId: 'ad-2',
          entityName: 'Creator Reel B',
          adSetId: 'adset-1',
          adSetName: 'Warm Audience',
        }),
      ],
    });
  });

  it('falls back to campaign-level Instagram follow totals when ad set follow coverage is incomplete', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              instagram_follows: '10',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              instagram_follows: '4',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual(expect.objectContaining({
      rows: [
        expect.objectContaining({
          conversionKey: 'instagram_follows',
          entityLevel: 'campaign',
          entityId: 'camp-1',
          count: 10,
        }),
      ],
    }));
  });

  it('keeps lower-level Meta performance rows but clears Instagram follows when campaign totals do not reconcile', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '100',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.25',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '5' }],
              action_values: [{ action_type: 'purchase', value: '250' }],
              instagram_follows: '10',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              spend: '100',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.25',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '5' }],
              action_values: [{ action_type: 'purchase', value: '250' }],
              instagram_follows: '4',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityId: 'adset-1',
        instagramFollows: null,
        costPerInstagramFollow: null,
        revenue: 250,
      }),
    ]);
  });

  it('falls back to ad set Instagram follow totals when ad follow coverage is incomplete', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '60',
              impressions: '6000',
              clicks: '180',
              ctr: '3',
              cpc: '0.33',
              cpm: '10',
              actions: [],
              action_values: [],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              spend: '60',
              impressions: '6000',
              clicks: '180',
              ctr: '3',
              cpc: '0.33',
              cpm: '10',
              instagram_follows: '6',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-1',
              adset_name: 'Warm Audience',
              ad_id: 'ad-1',
              ad_name: 'Creator Reel A',
              spend: '20',
              impressions: '2000',
              clicks: '60',
              ctr: '3',
              cpc: '0.33',
              cpm: '10',
              instagram_follows: '2',
            },
          ],
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityId: 'adset-1',
        entityType: 'meta_ad_set',
        instagramFollows: 6,
        costPerInstagramFollow: 10,
      }),
    ]);
  });

  it('does not request unsupported instagram_follows for Meta performance insights', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '50',
              impressions: '5000',
              clicks: '150',
              ctr: '3',
              cpc: '0.33',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '2' }],
              action_values: [{ action_type: 'purchase', value: '120' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        campaignId: 'camp-1',
        spend: 50,
        conversions: 2,
        revenue: 120,
        instagramFollows: null,
      }),
    ]);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      1,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.not.stringContaining('instagram_follows'),
        }),
      }),
    );
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      3,
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          fields: expect.not.stringContaining('instagram_follows'),
        }),
      }),
    );
  });

  it('keeps Meta conversion breakdown safe when Instagram follows are absent', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              actions: [{ action_type: 'purchase', value: '2' }],
              action_values: [{ action_type: 'purchase', value: '120' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const provider = new MetaAdsProvider();
    const result = await provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' });

    expect(result.rows).toEqual([
      expect.objectContaining({ conversionKey: 'purchase', count: 2, value: 120 }),
    ]);
    expect(result.rows.find((row) => row.conversionKey === 'instagram_follows')).toBeUndefined();
  });

  it('resolves Meta custom conversion names and cleans standard event labels', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              actions: [
                { action_type: 'offsite_conversion.fb_pixel_purchase', value: '2' },
                { action_type: 'offsite_conversion.custom.123', value: '1' },
              ],
              action_values: [
                { action_type: 'offsite_conversion.fb_pixel_purchase', value: '120' },
                { action_type: 'offsite_conversion.custom.123', value: '80' },
              ],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            { id: '123', name: 'Qualified Demo Request', custom_event_type: 'LEAD', is_archived: false },
          ],
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      completeness: 'complete',
      notes: ['Meta conversion breakdown uses action-type mapping and may not perfectly match Meta\'s aggregate conversions total.'],
      rows: [
        expect.objectContaining({
          conversionKey: 'offsite_conversion.fb_pixel_purchase',
          conversionLabel: 'Purchase',
          sourceLabel: 'Meta Pixel',
          count: 2,
          value: 120,
        }),
        expect.objectContaining({
          conversionKey: 'offsite_conversion.custom.123',
          conversionLabel: 'Qualified Demo Request',
          sourceLabel: 'Lead',
          count: 1,
          value: 80,
          metadata: expect.objectContaining({ customConversionId: '123', customEventType: 'LEAD' }),
        }),
      ],
    });
  });

  it('keeps Meta custom conversion rows when custom conversion lookup fails', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              actions: [
                { action_type: 'offsite_conversion.custom.123', value: '1' },
              ],
              action_values: [
                { action_type: 'offsite_conversion.custom.123', value: '80' },
              ],
            },
          ],
        },
      } as any)
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { status: 500, data: { error: { message: 'Temporary error' } } },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      completeness: 'partial',
      notes: ['Meta conversion breakdown uses action-type mapping and may not perfectly match Meta\'s aggregate conversions total.'],
      rows: [
        expect.objectContaining({
          conversionKey: 'offsite_conversion.custom.123',
          conversionLabel: 'Custom Conversion 123',
          sourceLabel: 'Meta Custom Conversion',
          count: 1,
          value: 80,
          metadata: expect.objectContaining({ customConversionId: '123', rawActionType: 'offsite_conversion.custom.123' }),
        }),
      ],
    });
  });

  it('follows Meta campaign insight pagination', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '120',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '8' }],
              action_values: [{ action_type: 'purchase', value: '520' }],
            },
          ],
          paging: { next: 'https://graph.facebook.com/next-campaign-page' },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-2',
              campaign_name: 'Prospecting',
              spend: '80',
              impressions: '7000',
              clicks: '200',
              ctr: '2.86',
              cpc: '0.4',
              cpm: '11.43',
              actions: [{ action_type: 'purchase', value: '2' }],
              action_values: [{ action_type: 'purchase', value: '140' }],
            },
          ],
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ campaignId: 'camp-1', revenue: 520 }),
      expect.objectContaining({ campaignId: 'camp-2', revenue: 140 }),
    ]);

    expect(mockedAxios.get.mock.calls[1]?.[0]).toBe('https://graph.facebook.com/next-campaign-page');
  });

  it('follows Meta performance row pagination', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-7',
              adset_name: 'Warm 30d',
              spend: '120',
              impressions: '10000',
              clicks: '400',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '8' }],
              action_values: [{ action_type: 'purchase', value: '520' }],
            },
          ],
          paging: { next: 'https://graph.facebook.com/next-performance-page' },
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
            {
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              adset_id: 'adset-8',
              adset_name: 'Cold 7d',
              spend: '60',
              impressions: '6000',
              clicks: '150',
              ctr: '2.5',
              cpc: '0.4',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '3' }],
              action_values: [{ action_type: 'purchase', value: '180' }],
            },
          ],
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ entityId: 'adset-7', revenue: 520 }),
      expect.objectContaining({ entityId: 'adset-8', revenue: 180 }),
    ]);

    expect(mockedAxios.get.mock.calls.some((call) => call[0] === 'https://graph.facebook.com/next-performance-page')).toBe(true);
  });

  it('maps live Meta hourly insight responses', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [
          {
            date_start: '2026-04-10',
            hourly_stats_aggregated_by_advertiser_time_zone: '14:00:00 - 14:59:59',
            account_id: '111',
            account_name: 'Meta Main',
            campaign_id: 'camp-1',
            campaign_name: 'Retargeting',
            spend: '24',
            impressions: '2000',
            clicks: '80',
            ctr: '4',
            cpc: '0.3',
            cpm: '12',
            actions: [{ action_type: 'purchase', value: '2' }],
            action_values: [{ action_type: 'purchase', value: '120' }],
          },
        ],
      },
    } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsightsHourly({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ dayOfWeek: 5, hour: 14, rows: [expect.objectContaining({ spend: 24, revenue: 120 })] }),
    ]);

    expect(mockedAxios.get).toHaveBeenCalledWith(
      'https://graph.facebook.com/v25.0/act_111/insights',
      expect.objectContaining({
        params: expect.objectContaining({
          breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone',
          fields: expect.not.stringContaining('hourly_stats_aggregated_by_advertiser_time_zone'),
        }),
      }),
    );
  });

  it('follows Meta daily timeline pagination', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              date_start: '2026-04-10',
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '24',
              impressions: '2000',
              clicks: '80',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '2' }],
              action_values: [{ action_type: 'purchase', value: '120' }],
            },
          ],
          paging: { next: 'https://graph.facebook.com/next-timeline-page' },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              date_start: '2026-04-11',
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '18',
              impressions: '1800',
              clicks: '60',
              ctr: '3.33',
              cpc: '0.3',
              cpm: '10',
              actions: [{ action_type: 'purchase', value: '1' }],
              action_values: [{ action_type: 'purchase', value: '80' }],
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          'camp-1': { id: 'camp-1', status: 'PAUSED', effective_status: 'PAUSED' },
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsightsTimeline({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-11' })).resolves.toEqual([
      expect.objectContaining({ date: '2026-04-10', rows: [expect.objectContaining({ status: 'PAUSED', spend: 24, revenue: 120, rawPayload: expect.objectContaining({ date_start: '2026-04-10', campaign_id: 'camp-1' }) })] }),
      expect.objectContaining({ date: '2026-04-11', rows: [expect.objectContaining({ status: 'PAUSED', spend: 18, revenue: 80, rawPayload: expect.objectContaining({ date_start: '2026-04-11', campaign_id: 'camp-1' }) })] }),
    ]);

    expect(mockedAxios.get.mock.calls[1]?.[0]).toBe('https://graph.facebook.com/next-timeline-page');
  });

  it('follows Meta hourly insight pagination', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              date_start: '2026-04-10',
              hourly_stats_aggregated_by_advertiser_time_zone: '14:00:00 - 14:59:59',
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '24',
              impressions: '2000',
              clicks: '80',
              ctr: '4',
              cpc: '0.3',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '2' }],
              action_values: [{ action_type: 'purchase', value: '120' }],
            },
          ],
          paging: { next: 'https://graph.facebook.com/next-hourly-page' },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              date_start: '2026-04-10',
              hourly_stats_aggregated_by_advertiser_time_zone: '15:00:00 - 15:59:59',
              account_id: '111',
              account_name: 'Meta Main',
              campaign_id: 'camp-1',
              campaign_name: 'Retargeting',
              spend: '18',
              impressions: '1500',
              clicks: '50',
              ctr: '3.33',
              cpc: '0.36',
              cpm: '12',
              actions: [{ action_type: 'purchase', value: '1' }],
              action_values: [{ action_type: 'purchase', value: '80' }],
            },
          ],
        },
      } as any);

    const provider = new MetaAdsProvider();
    await expect(provider.fetchCampaignInsightsHourly({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'conn-1',
      accessToken: 'meta-access',
      refreshToken: null,
      expiresAt: null,
      metadata: null,
      isMock: false,
    }, { accountId: '111', accountName: 'Meta Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ dayOfWeek: 5, hour: 14, rows: [expect.objectContaining({ spend: 24, revenue: 120 })] }),
      expect.objectContaining({ dayOfWeek: 5, hour: 15, rows: [expect.objectContaining({ spend: 18, revenue: 80 })] }),
    ]);

    expect(mockedAxios.get.mock.calls[1]?.[0]).toBe('https://graph.facebook.com/next-hourly-page');
  });

  it('marks Meta reconnect-required errors', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';
    mockedAxios.get.mockRejectedValue({ isAxiosError: true, response: { status: 401, data: { error: 'Invalid OAuth access token' } } });
    const provider = new MetaAdsProvider();

    await expect(
      provider.listAdAccounts({
        userId: 'user-1',
        platform: 'meta',
        connectionId: 'conn-1',
        accessToken: 'expired',
        refreshToken: null,
        expiresAt: null,
        metadata: null,
        isMock: false,
      }),
    ).rejects.toThrow(ProviderReconnectRequiredError);
  });

  it('does not treat generic Meta 403 provider errors as reconnect-required', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';
    const providerError = Object.assign(new Error('Unsupported get request'), {
      isAxiosError: true,
      response: {
        status: 403,
        data: { error: { message: 'Unsupported get request', type: 'GraphMethodException', code: 100 } },
      },
    });
    mockedAxios.get.mockRejectedValue(providerError);
    const provider = new MetaAdsProvider();

    await expect(
      provider.listAdAccounts({
        userId: 'user-1',
        platform: 'meta',
        connectionId: 'conn-1',
        accessToken: 'meta-access',
        refreshToken: null,
        expiresAt: null,
        metadata: null,
        isMock: false,
      }),
    ).rejects.toBe(providerError);
    expect(mockedLogger.warn).not.toHaveBeenCalledWith('provider_reconnect_required_error_classified', expect.anything());
  });

  it('marks Meta OAuth code 190 errors as reconnect-required even without a 401 status', async () => {
    process.env.AD_PULSE_META_APP_ID = 'meta-app';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-secret';
    mockedAxios.get.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 403,
        data: {
          error: {
            message: 'Error validating access token: Session has expired',
            type: 'OAuthException',
            code: 190,
            error_subcode: 463,
          },
        },
      },
    });
    const provider = new MetaAdsProvider();

    await expect(
      provider.listAdAccounts({
        userId: 'user-1',
        platform: 'meta',
        connectionId: 'conn-1',
        accessToken: 'expired',
        refreshToken: null,
        expiresAt: null,
        metadata: null,
        isMock: false,
      }),
    ).rejects.toThrow(ProviderReconnectRequiredError);
    expect(mockedLogger.warn).toHaveBeenCalledWith('provider_reconnect_required_error_classified', expect.objectContaining({
      providerStatusCode: 403,
      providerErrorCode: 190,
      providerErrorSubcode: 463,
      reason: 'meta_oauth_code_190',
    }));
  });

  it('maps live Google Ads responses', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.post
      .mockResolvedValueOnce({ data: { access_token: 'google-access', refresh_token: 'google-refresh', expires_in: 3600 } } as any)
      .mockResolvedValueOnce({
        data: [
          {
            results: [
              {
                customer: {
                  id: '1234567890',
                  resourceName: 'customers/1234567890',
                  descriptiveName: 'Acme Search Account',
                  currencyCode: 'GBP',
                  timeZone: 'Europe/London',
                  manager: false,
                  testAccount: false,
                },
              },
            ],
          },
        ],
      } as any)
      .mockResolvedValueOnce({
        data: [
          {
            results: [
              {
                campaign: { id: 'camp-2', name: 'Brand Search', status: 'ENABLED' },
                metrics: {
                  impressions: 1200,
                  clicks: 140,
                  costMicros: 76000000,
                  ctr: 0.1166666667,
                  averageCpc: 542857,
                  averageCpm: 63333333,
                  conversions: 14,
                  conversionsValue: 320,
                },
              },
            ],
          },
        ],
      } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { sub: 'google-person-1' } } as any)
      .mockResolvedValueOnce({ data: { resourceNames: ['customers/1234567890'] } } as any);

    const provider = new GoogleAdsProvider();
    const connection = await provider.connect({ code: 'code', redirectUri: 'https://app.example.com' });
    expect(connection.externalUserId).toBe('google-person-1');
    const context = {
      userId: 'user-1',
      platform: 'google' as const,
      connectionId: 'conn-2',
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      expiresAt: connection.expiresAt,
      metadata: connection.metadata,
      isMock: false,
    };

    expect(provider.buildAuthorizationUrl('state', 'https://app.example.com')).toContain('accounts.google.com');
    await expect(provider.listAdAccounts(context)).resolves.toEqual([
      {
        accountId: '1234567890',
        accountName: 'Acme Search Account',
        currency: 'GBP',
        timezone: 'Europe/London',
        metadata: {
          resourceName: 'customers/1234567890',
          customer: {
            id: '1234567890',
            resourceName: 'customers/1234567890',
            descriptiveName: 'Acme Search Account',
            currencyCode: 'GBP',
            timeZone: 'Europe/London',
            manager: false,
            testAccount: false,
          },
        },
      },
    ]);
    await expect(provider.fetchCampaignInsights(context, { accountId: '1234567890', accountName: 'Google Ads 1234567890' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ campaignId: 'camp-2', spend: 76, ctr: 11.67, cpc: 0.54, cpm: 63.33, conversions: 14, revenue: 320, roas: 4.21 }),
    ]);
    expect(mockedAxios.get).toHaveBeenCalledWith(
      'https://googleads.googleapis.com/v26/customers:listAccessibleCustomers',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer google-access',
          'developer-token': 'developer-token',
        }),
      }),
    );
    expect(mockedAxios.post).toHaveBeenNthCalledWith(
      2,
      'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:searchStream',
      expect.objectContaining({
        query: expect.stringContaining('customer.descriptive_name'),
      }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer google-access',
          'developer-token': 'developer-token',
        }),
      }),
    );
    expect(mockedAxios.post).toHaveBeenNthCalledWith(
      3,
      'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:searchStream',
      expect.objectContaining({ query: expect.any(String) }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer google-access',
          'developer-token': 'developer-token',
        }),
      }),
    );
    const campaignInsightsQuery = String((mockedAxios.post.mock.calls[2]?.[1] as any)?.query || '');
    expect(campaignInsightsQuery).not.toContain('campaign.start_date');
    expect(campaignInsightsQuery).not.toContain('campaign.end_date');
  });

  it('keeps Google Ads account metadata nullable when customer details are absent', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    delete process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN;
    delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;

    mockedAxios.get.mockResolvedValueOnce({ data: { resourceNames: ['customers/1234567890'] } } as any);
    mockedAxios.post.mockResolvedValueOnce({ data: [{ results: [] }] } as any);

    const provider = new GoogleAdsProvider();

    await expect(provider.listAdAccounts({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    })).resolves.toEqual([
      {
        accountId: '1234567890',
        accountName: '1234567890',
        currency: null,
        timezone: null,
        metadata: {
          resourceName: 'customers/1234567890',
          customer: {},
        },
      },
    ]);
    const headers = mockedAxios.get.mock.calls[0]?.[1]?.headers;
    expect(headers).toEqual({ Authorization: 'Bearer google-access' });
  });

  it('marks Google Ads rows with missing provider status as unknown', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.post.mockResolvedValueOnce({
      data: [
        {
          results: [
            {
              campaign: { id: 'camp-unknown', name: 'Status Missing' },
              metrics: {
                impressions: 100,
                clicks: 10,
                costMicros: 5000000,
                conversions: 1,
                conversionsValue: 25,
              },
            },
          ],
        },
      ],
    } as any);

    const provider = new GoogleAdsProvider();
    const rows = await provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '1234567890', accountName: 'Google Ads 1234567890' }, { start: '2026-04-10', end: '2026-04-10' });

    expect(rows).toEqual([
      expect.objectContaining({
        campaignId: 'camp-unknown',
        status: 'UNKNOWN',
        dataQualityFlags: ['unknown_provider_status'],
      }),
    ]);
  });

  it('marks Google Ads reconnect-required errors while fetching account metadata', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.get.mockResolvedValueOnce({ data: { resourceNames: ['customers/1234567890'] } } as any);
    mockedAxios.post.mockRejectedValueOnce({
      isAxiosError: true,
      message: 'Request failed with status code 401',
      response: { status: 401, data: { error: { message: 'Invalid OAuth access token' } } },
    } as any);

    const provider = new GoogleAdsProvider();

    await expect(provider.listAdAccounts({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'expired',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    })).rejects.toBeInstanceOf(ProviderReconnectRequiredError);
  });

  it('maps live Google Ads ad group performance rows', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.post.mockResolvedValueOnce({
      data: [
        {
          results: [
            {
              campaign: { id: 'camp-2', name: 'Brand Search', status: 'ENABLED' },
              adGroup: { id: 'ag-7', name: 'Brand Ad Group' },
              metrics: {
                impressions: 1200,
                clicks: 140,
                costMicros: 76000000,
                conversions: 14,
                conversionsValue: 320,
              },
            },
          ],
        },
      ],
    } as any);

    const provider = new GoogleAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '1234567890', accountName: 'Google Ads 1234567890' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityLevel: 'subcampaign',
        entityId: 'ag-7',
        entityName: 'Brand Ad Group',
        entityType: 'google_ad_group',
        campaignId: 'camp-2',
        spend: 76,
        cpc: 0.54,
        cpm: 63.33,
        roas: 4.21,
      }),
    ]);

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:searchStream',
      expect.objectContaining({ query: expect.stringContaining('FROM ad_group') }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer google-access',
          'developer-token': 'developer-token',
        }),
      }),
    );
    const performanceQuery = String((mockedAxios.post.mock.calls[0]?.[1] as any)?.query || '');
    expect(performanceQuery).not.toContain('campaign.start_date');
    expect(performanceQuery).not.toContain('campaign.end_date');
  });

  it('maps live Google Ads conversion breakdown rows by conversion action', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.post.mockResolvedValueOnce({
      data: [
        {
          results: [
            {
              campaign: { id: 'camp-2', name: 'Brand Search', status: 'ENABLED' },
              segments: {
                conversionAction: 'customers/1234567890/conversionActions/44',
                conversionActionName: 'signup_success',
                conversionActionCategory: 'SUBMIT_LEAD_FORM',
              },
              metrics: {
                conversions: 8,
                conversionsValue: 0,
              },
            },
            {
              campaign: { id: 'camp-2', name: 'Brand Search', status: 'ENABLED' },
              segments: {
                conversionAction: 'customers/1234567890/conversionActions/99',
                conversionActionName: 'purchase_completed',
                conversionActionCategory: 'PURCHASE',
              },
              metrics: {
                conversions: 2,
                conversionsValue: 320,
              },
            },
          ],
        },
      ],
    } as any);

    const provider = new GoogleAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '1234567890', accountName: 'Google Ads 1234567890' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'available',
      rows: [
        expect.objectContaining({ conversionLabel: 'signup_success', sourceLabel: 'Submit Lead Form', count: 8, value: 0 }),
        expect.objectContaining({ conversionLabel: 'purchase_completed', sourceLabel: 'Purchase', count: 2, value: 320 }),
      ],
    });
  });

  it('maps live Google Ads hourly responses', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.post.mockResolvedValueOnce({
      data: [
        {
          results: [
            {
              campaign: { id: 'camp-2', name: 'Brand Search', status: 'ENABLED' },
              segments: { date: '2026-04-10', dayOfWeek: 'THURSDAY', hour: 14 },
              metrics: {
                impressions: 120,
                clicks: 14,
                costMicros: 7600000,
                conversions: 1,
                conversionsValue: 32,
              },
            },
          ],
        },
      ],
    } as any);

    const provider = new GoogleAdsProvider();
    await expect(provider.fetchCampaignInsightsHourly({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '1234567890', accountName: 'Google Ads 1234567890' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ dayOfWeek: 4, hour: 14, rows: [expect.objectContaining({ spend: 7.6, revenue: 32 })] }),
    ]);
    const hourlyQuery = String((mockedAxios.post.mock.calls[0]?.[1] as any)?.query || '');
    expect(hourlyQuery).not.toContain('campaign.start_date');
    expect(hourlyQuery).not.toContain('campaign.end_date');
  });

  it('preserves raw payloads in Google Ads daily timeline rows', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.post.mockResolvedValueOnce({
      data: [
        {
          results: [
            {
              campaign: { id: 'camp-2', name: 'Brand Search', status: 'ENABLED' },
              segments: { date: '2026-04-10' },
              metrics: {
                impressions: 120,
                clicks: 14,
                costMicros: 7600000,
                conversions: 1,
                conversionsValue: 32,
              },
            },
          ],
        },
      ],
    } as any);

    const provider = new GoogleAdsProvider();
    await expect(provider.fetchCampaignInsightsTimeline({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '1234567890', accountName: 'Google Ads 1234567890' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        date: '2026-04-10',
        rows: [expect.objectContaining({
          campaignId: 'camp-2',
          rawPayload: expect.objectContaining({
            campaign: expect.objectContaining({ id: 'camp-2' }),
            segments: expect.objectContaining({ date: '2026-04-10' }),
          }),
        })],
      }),
    ]);
    const timelineQuery = String((mockedAxios.post.mock.calls[0]?.[1] as any)?.query || '');
    expect(timelineQuery).not.toContain('campaign.start_date');
    expect(timelineQuery).not.toContain('campaign.end_date');
  });

  it('keeps Google Ads hourly points split by date across multiple days', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.post.mockResolvedValueOnce({
      data: [
        {
          results: [
            {
              campaign: { id: 'camp-2', name: 'Brand Search', status: 'ENABLED' },
              segments: { date: '2026-04-10', dayOfWeek: 'THURSDAY', hour: 14 },
              metrics: {
                impressions: 120,
                clicks: 14,
                costMicros: 7600000,
                conversions: 1,
                conversionsValue: 32,
              },
            },
            {
              campaign: { id: 'camp-3', name: 'Competitor', status: 'ENABLED' },
              segments: { date: '2026-04-17', dayOfWeek: 'THURSDAY', hour: 14 },
              metrics: {
                impressions: 80,
                clicks: 8,
                costMicros: 4000000,
                conversions: 1,
                conversionsValue: 20,
              },
            },
          ],
        },
      ],
    } as any);

    const provider = new GoogleAdsProvider();
    await expect(provider.fetchCampaignInsightsHourly({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '1234567890', accountName: 'Google Ads 1234567890' }, { start: '2026-04-10', end: '2026-04-17' })).resolves.toEqual([
      expect.objectContaining({ date: '2026-04-10', dayOfWeek: 4, hour: 14, rows: [expect.objectContaining({ campaignId: 'camp-2' })] }),
      expect.objectContaining({ date: '2026-04-17', dayOfWeek: 4, hour: 14, rows: [expect.objectContaining({ campaignId: 'camp-3' })] }),
    ]);
  });

  it('surfaces Google Ads API disabled errors as configuration issues', async () => {
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = 'google-client';
    process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET = 'google-secret';
    process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN = 'developer-token';

    mockedAxios.get.mockRejectedValueOnce({
      isAxiosError: true,
      message: 'Request failed with status code 403',
      response: {
        status: 403,
        data: {
          error: {
            message: 'Google Ads API has not been used in project 123456789012 before or it is disabled.',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                reason: 'SERVICE_DISABLED',
                metadata: {
                  activationUrl: 'https://console.developers.google.com/apis/api/googleads.googleapis.com/overview?project=123456789012',
                },
              },
            ],
          },
        },
      },
    } as any);

    const provider = new GoogleAdsProvider();

    await expect(provider.listAdAccounts({
      userId: 'user-1',
      platform: 'google',
      connectionId: 'conn-2',
      accessToken: 'google-access',
      refreshToken: 'google-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    })).rejects.toThrow(ProviderConfigurationError);
  });

  it('maps live TikTok Ads responses', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    mockedAxios.post
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            access_token: 'tt-access',
            refresh_token: 'tt-refresh',
            expires_in: 86400,
            refresh_token_expires_in: 31536000,
            advertiser_ids: ['123'],
            open_id: 'tt-user',
          },
        },
      } as any);
    tikTok.reports
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [
              {
                campaign_id: '456',
                spend: '40.5',
                impressions: '1000',
                clicks: '25',
                ctr: '2.5',
                cpc: '1.62',
                cpm: '40.5',
                conversion: '5',
              },
            ],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);
    tikTok.objects
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ advertiser_id: '123', advertiser_name: 'TT Main' }],
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: { code: 0, data: { list: [{ advertiser_id: '123', currency: 'USD', timezone: 'Etc/GMT', status: 'STATUS_ENABLE' }] } },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    const connection = await provider.connect({ code: 'code', redirectUri: 'https://app.example.com' });
    const context = {
      userId: 'user-1',
      platform: 'tiktok' as const,
      connectionId: 'conn-tt',
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      expiresAt: connection.expiresAt,
      metadata: connection.metadata,
      isMock: false,
    };

    expect(provider.buildAuthorizationUrl('state', 'https://app.example.com')).toContain('ads.tiktok.com/marketing_api/auth');
    await expect(provider.listAdAccounts(context)).resolves.toEqual([
      expect.objectContaining({ accountId: '123', accountName: 'TT Main', currency: 'USD' }),
    ]);
    expect(tikTok.objects).toHaveBeenCalledWith('https://business-api.tiktok.com/open_api/v1.3/oauth2/advertiser/get/', expect.objectContaining({
      headers: { 'Access-Token': 'tt-access' },
      params: expect.objectContaining({
        app_id: 'tt-app',
        secret: 'tt-secret',
        access_token: 'tt-access',
      }),
    }));
    await expect(provider.fetchCampaignInsights(context, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ campaignId: '456', spend: 40.5, conversions: 5, revenue: null, roas: null }),
    ]);
    expect(tikTok.objects).toHaveBeenCalledWith('https://business-api.tiktok.com/open_api/v1.3/campaign/get/', expect.objectContaining({
      headers: { 'Access-Token': 'tt-access' },
      params: expect.objectContaining({
        advertiser_id: '123',
        page: 1,
        page_size: 1000,
        fields: JSON.stringify(['campaign_id', 'campaign_name', 'operation_status', 'objective_type', 'budget_mode', 'budget']),
      }),
    }));
  });

  it('marks TikTok rows with missing provider status as unknown', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          list: [{ campaign_id: '456', campaign_name: 'Status Missing' }],
          page_info: { page: 1, total_page: 1 },
        },
      },
    } as any);
    tikTok.reports.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          list: [
            {
              campaign_id: '456',
              spend: '40.5',
              impressions: '1000',
              clicks: '25',
              conversion: '5',
            },
          ],
          page_info: { page: 1, total_page: 1 },
        },
      },
    } as any);

    const provider = new TikTokAdsProvider();
    const rows = await provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' });

    expect(rows).toEqual([
      expect.objectContaining({
        campaignId: '456',
        status: 'UNKNOWN',
        dataQualityFlags: ['unknown_provider_status'],
      }),
    ]);
  });

  it('maps live TikTok hourly responses', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
          page_info: { page: 1, total_page: 1 },
        },
      },
    } as any);
    tikTok.reports.mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [
              {
                campaign_id: '456',
                stat_time_hour: '2026-04-10 14:00:00',
                spend: '12.5',
                impressions: '400',
                clicks: '10',
                ctr: '2.5',
                cpc: '1.25',
                cpm: '31.25',
                conversion: '2',
              },
            ],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    await expect(provider.fetchCampaignInsightsHourly({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ dayOfWeek: 5, hour: 14, rows: [expect.objectContaining({ spend: 12.5, revenue: null })] }),
    ]);
  });

  it('maps live TikTok daily timeline responses and fills missing days', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
          page_info: { page: 1, total_page: 1 },
        },
      },
    } as any);
    tikTok.reports.mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [
              {
                dimensions: {
                  campaign_id: '456',
                  stat_time_day: '2026-04-10',
                },
                metrics: {
                  spend: '18',
                  impressions: '600',
                  clicks: '24',
                  conversion: '3',
                },
              },
            ],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    await expect(provider.fetchCampaignInsightsTimeline({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-11' })).resolves.toEqual([
      expect.objectContaining({ date: '2026-04-10', rows: [expect.objectContaining({ campaignId: '456', spend: 18, revenue: null, rawPayload: expect.objectContaining({ dimensions: expect.objectContaining({ campaign_id: '456', stat_time_day: '2026-04-10' }) }) })] }),
      expect.objectContaining({ date: '2026-04-11', rows: [] }),
    ]);
  });

  it('maps live TikTok ad group performance rows', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ adgroup_id: '789', adgroup_name: 'Retargeting group', campaign_id: '456', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);
    tikTok.reports.mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [
              {
                dimensions: {
                  adgroup_id: '789',
                },
                metrics: {
                  spend: '21.5',
                  impressions: '700',
                  clicks: '14',
                  conversion: '4',
                },
              },
            ],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityLevel: 'subcampaign',
        entityId: '789',
        entityName: 'Retargeting group',
        entityType: 'tiktok_ad_group',
        campaignId: '456',
        spend: 21.5,
        conversions: 4,
        revenue: null,
      }),
    ]);
    expect(tikTok.objects).toHaveBeenCalledWith('https://business-api.tiktok.com/open_api/v1.3/adgroup/get/', expect.objectContaining({
      headers: { 'Access-Token': 'tt-access' },
      params: expect.objectContaining({
        advertiser_id: '123',
        page: 1,
        page_size: 1000,
        fields: JSON.stringify(['adgroup_id', 'campaign_id', 'adgroup_name', 'operation_status', 'optimization_event', 'custom_conversion_id', 'bid_type', 'budget_mode', 'budget', 'schedule_start_time', 'schedule_end_time']),
      }),
    }));
  });

  it('maps TikTok event metrics into a full conversion breakdown', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);
    tikTok.reports
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [
              {
                campaign_id: '456',
                metrics: {
                  total_purchase: '6',
                  total_purchase_value: '150',
                  total_view_content: '4',
                  total_view_content_value: '40',
                  web_event_add_to_cart: '2',
                  value_per_web_event_add_to_cart: '5',
                  offline_place_order_events: '1',
                  offline_place_order_events_value: '25',
                  custom_page_events: '3',
                  custom_page_events_value: '12',
                },
              },
            ],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'available',
      notes: ['TikTok conversion breakdown uses TikTok Ads event-specific reporting metrics. Totals can differ from TikTok\'s generic conversion summary metric when TikTok reports repetitive event totals or source-specific event families separately.'],
      rows: expect.arrayContaining([
        expect.objectContaining({
          campaignId: '456',
          conversionKey: 'total_purchase',
          conversionLabel: 'Purchase',
          sourceLabel: null,
          count: 6,
          value: 150,
          availability: 'full',
        }),
        expect.objectContaining({
          conversionKey: 'total_view_content',
          conversionLabel: 'View Content',
          count: 4,
          value: 40,
          availability: 'full',
        }),
        expect.objectContaining({
          conversionKey: 'web_event_add_to_cart',
          conversionLabel: 'Add To Cart',
          sourceLabel: 'Website',
          count: 2,
          value: 10,
          availability: 'full',
        }),
        expect.objectContaining({
          conversionKey: 'offline_place_order_events',
          conversionLabel: 'Purchase',
          sourceLabel: 'Offline',
          count: 1,
          value: 25,
          availability: 'full',
        }),
        expect.objectContaining({
          conversionKey: 'custom_page_events',
          conversionLabel: 'Custom Event',
          sourceLabel: 'Website',
          count: 3,
          value: 12,
          availability: 'full',
        }),
      ]),
    });
  });

  it('retries TikTok conversion breakdown requests without unsupported metric fields', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    tikTok.reports
      .mockRejectedValueOnce(new Error('Metric offline_total_custom_event_value is invalid for this advertiser'))
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [
              {
                campaign_id: '456',
                metrics: {
                  total_purchase: '2',
                  total_purchase_value: '50',
                },
              },
            ],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    const result = await provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' });

    expect(result.availability).toBe('available');
    expect(result.rows).toEqual([
      expect.objectContaining({ conversionKey: 'total_purchase', count: 2, value: 50 }),
    ]);
    expect(tikTok.reports).toHaveBeenCalledTimes(3);
  });

  it('retries TikTok conversion breakdown requests when the unsupported metric is only present in the provider payload', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    tikTok.reports
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          status: 400,
          data: {
            message: 'Metric offline_total_custom_event_value is invalid for this advertiser',
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [
              {
                campaign_id: '456',
                metrics: {
                  total_purchase: '2',
                  total_purchase_value: '50',
                },
              },
            ],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    const result = await provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' });

    expect(result.rows).toEqual([
      expect.objectContaining({ conversionKey: 'total_purchase', count: 2, value: 50 }),
    ]);
  });

  it('falls back to TikTok optimization-event mapping when event metrics are unavailable for a campaign', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';
    const tikTok = routeTikTokRequests();

    tikTok.objects
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ campaign_id: '456', campaign_name: 'Video Prospects', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ adgroup_id: '789', adgroup_name: 'Retargeting group', campaign_id: '456', optimization_event: 'PURCHASE', operation_status: 'ENABLE' }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    tikTok.reports
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ campaign_id: '456', metrics: {} }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          code: 0,
          data: {
            list: [{ dimensions: { adgroup_id: '789' }, metrics: { conversion: '4' } }],
            page_info: { page: 1, total_page: 1 },
          },
        },
      } as any);

    const provider = new TikTokAdsProvider();
    const result = await provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '123', accountName: 'TT Main' }, { start: '2026-04-10', end: '2026-04-10' });

    expect(result.availability).toBe('available');
    expect(result.completeness).toBe('partial');
    expect(result.rows).toEqual([
      expect.objectContaining({
        entityLevel: 'adset',
        entityId: '789',
        conversionKey: 'PURCHASE',
        conversionLabel: 'Purchase',
        sourceLabel: 'TikTok optimized event',
        count: 4,
        value: null,
      }),
    ]);
  });

  it('treats TikTok auth failures as reconnect-required errors', async () => {
    process.env.AD_PULSE_TIKTOK_APP_ID = 'tt-app';
    process.env.AD_PULSE_TIKTOK_APP_SECRET = 'tt-secret';

    mockedAxios.get.mockRejectedValueOnce({
      isAxiosError: true,
      message: 'Request failed with status code 401',
      response: {
        status: 401,
        data: {
          message: 'Access token is invalid or expired',
        },
      },
    } as any);

    const provider = new TikTokAdsProvider();
    await expect(provider.listAdAccounts({
      userId: 'user-1',
      platform: 'tiktok',
      connectionId: 'conn-tt',
      accessToken: 'tt-access',
      refreshToken: 'tt-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    })).rejects.toThrow(ProviderReconnectRequiredError);
  });

  it('maps live LinkedIn Ads responses', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.post.mockResolvedValueOnce({
      data: {
        access_token: 'linkedin-access',
        refresh_token: 'linkedin-refresh',
        expires_in: 5184000,
        refresh_token_expires_in: 31536000,
        scope: 'r_ads r_ads_reporting',
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              id: 321,
              name: 'LinkedIn Main',
              currency: 'USD',
              status: 'ACTIVE',
              servingStatuses: ['RUNNABLE'],
              type: 'BUSINESS',
            },
          ],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              pivotValues: ['urn:li:sponsoredCampaign:901'],
              impressions: 1000,
              clicks: 40,
              costInLocalCurrency: '120.5',
              externalWebsiteConversions: 3,
              conversionValueInLocalCurrency: '250',
            },
          ],
        },
      } as any);

    const provider = new LinkedInAdsProvider();
    const connection = await provider.connect({ code: 'code', redirectUri: 'https://app.example.com' });
    const context = {
      userId: 'user-1',
      platform: 'linkedin' as const,
      connectionId: 'conn-3',
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      expiresAt: connection.expiresAt,
      metadata: connection.metadata,
      isMock: false,
    };

    expect(provider.buildAuthorizationUrl('state', 'https://app.example.com')).toContain('linkedin.com/oauth/v2/authorization');
    await expect(provider.listAdAccounts(context)).resolves.toEqual([
      expect.objectContaining({ accountId: '321', accountName: 'LinkedIn Main', currency: 'USD' }),
    ]);
    await expect(
      provider.fetchCampaignInsights(context, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-10' }),
    ).resolves.toEqual([
      expect.objectContaining({
        campaignId: '901',
        campaignName: 'Pipeline Push',
        spend: 120.5,
        conversions: 3,
        revenue: 250,
        roas: 2.07,
      }),
    ]);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      'https://api.linkedin.com/rest/adAccounts/321/adCampaigns',
      expect.objectContaining({
        params: expect.objectContaining({
          q: 'search',
          search: expect.stringContaining('status:(values:List('),
          pageSize: 500,
        }),
      }),
    );

    expect(mockedAxios.get).toHaveBeenLastCalledWith(
      'https://api.linkedin.com/rest/adAnalytics',
      expect.objectContaining({
        params: expect.objectContaining({
          pivot: 'CAMPAIGN',
          timeGranularity: 'DAILY',
        }),
      }),
    );
  });

  it('maps live LinkedIn lower-level performance rows', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              pivotValues: ['urn:li:sponsoredCampaign:901', 'urn:li:sponsoredCreative:777'],
              impressions: 1000,
              clicks: 40,
              costInLocalCurrency: '120.5',
              externalWebsiteConversions: 3,
              conversionValueInLocalCurrency: '250',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          results: {
            'urn:li:sponsoredCreative:777': {
              id: 'urn:li:sponsoredCreative:777',
              name: 'LinkedIn Creative Alpha',
            },
          },
        },
      } as any);

    const provider = new LinkedInAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'linkedin',
      connectionId: 'conn-3',
      accessToken: 'linkedin-access',
      refreshToken: 'linkedin-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityLevel: 'subcampaign',
        entityId: '777',
        entityName: 'LinkedIn Creative Alpha',
        entityType: 'linkedin_creative',
        campaignId: '901',
        campaignName: 'Pipeline Push',
        spend: 120.5,
        conversions: 3,
        revenue: 250,
        roas: 2.07,
      }),
    ]);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      'https://api.linkedin.com/rest/adAnalytics',
      expect.objectContaining({
        params: expect.objectContaining({
          pivots: 'List(CAMPAIGN,CREATIVE)',
          timeGranularity: 'DAILY',
        }),
      }),
    );
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      3,
      'https://api.linkedin.com/rest/adAccounts/321/creatives',
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-RestLi-Method': 'BATCH_GET',
        }),
        params: expect.objectContaining({
          ids: 'List(urn:li:sponsoredCreative:777)',
        }),
      }),
    );
  });

  it('keeps LinkedIn lower-level performance rows when creative lookup is denied', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              pivotValues: ['urn:li:sponsoredCampaign:901', 'urn:li:sponsoredCreative:777'],
              impressions: 1000,
              clicks: 40,
              costInLocalCurrency: '120.5',
              externalWebsiteConversions: 3,
              conversionValueInLocalCurrency: '250',
            },
          ],
        },
      } as any)
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { status: 403, data: { message: 'Not enough permissions to access creatives' } },
      } as any);

    const provider = new LinkedInAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'linkedin',
      connectionId: 'conn-3',
      accessToken: 'linkedin-access',
      refreshToken: 'linkedin-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityLevel: 'subcampaign',
        entityId: '777',
        entityName: 'LinkedIn creative 777',
        campaignId: '901',
        revenue: 250,
        roas: 2.07,
      }),
    ]);
  });

  it('keeps multi-day LinkedIn campaign fetches on aggregate granularity', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              pivotValues: ['urn:li:sponsoredCampaign:901'],
              impressions: 1000,
              clicks: 40,
              costInLocalCurrency: '120.5',
              externalWebsiteConversions: 3,
              conversionValueInLocalCurrency: '250',
            },
          ],
        },
      } as any);

    const provider = new LinkedInAdsProvider();
    await provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'linkedin',
      connectionId: 'conn-3',
      accessToken: 'linkedin-access',
      refreshToken: 'linkedin-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-12' });

    expect(mockedAxios.get).toHaveBeenLastCalledWith(
      'https://api.linkedin.com/rest/adAnalytics',
      expect.objectContaining({
        params: expect.objectContaining({
          pivot: 'CAMPAIGN',
          timeGranularity: 'ALL',
        }),
      }),
    );
  });

  it('keeps degraded LinkedIn lower-level rows as best-effort campaign rows', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              pivotValues: ['urn:li:sponsoredCampaign:901'],
              impressions: 1000,
              clicks: 40,
              costInLocalCurrency: '120.5',
              externalWebsiteConversions: 3,
              conversionValueInLocalCurrency: '250',
            },
          ],
        },
      } as any);

    const provider = new LinkedInAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'linkedin',
      connectionId: 'conn-3',
      accessToken: 'linkedin-access',
      refreshToken: 'linkedin-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityLevel: 'campaign',
        entityId: '901',
        entityName: 'Pipeline Push',
        entityType: linkedInCampaignMetricEntityType,
        campaignId: '901',
        campaignName: 'Pipeline Push',
        revenue: 250,
        roas: 2.07,
      }),
    ]);
  });

  it('maps LinkedIn campaign timelines without per-day fallback calls', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              dateRange: {
                start: { year: 2026, month: 4, day: 10 },
                end: { year: 2026, month: 4, day: 10 },
              },
              pivotValues: ['urn:li:sponsoredCampaign:901'],
              impressions: 1000,
              clicks: 40,
              costInLocalCurrency: '120.5',
              externalWebsiteConversions: 3,
              conversionValueInLocalCurrency: '250',
            },
            {
              dateRange: {
                start: { year: 2026, month: 4, day: 11 },
                end: { year: 2026, month: 4, day: 11 },
              },
              pivotValues: ['urn:li:sponsoredCampaign:901'],
              impressions: 900,
              clicks: 30,
              costInLocalCurrency: '90',
              externalWebsiteConversions: 2,
              conversionValueInLocalCurrency: '140',
            },
          ],
        },
      } as any);

    const provider = new LinkedInAdsProvider();
    await expect(provider.fetchCampaignInsightsTimeline({
      userId: 'user-1',
      platform: 'linkedin',
      connectionId: 'conn-3',
      accessToken: 'linkedin-access',
      refreshToken: 'linkedin-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-11' })).resolves.toEqual([
      expect.objectContaining({ date: '2026-04-10', rows: [expect.objectContaining({ spend: 120.5, revenue: 250, roas: 2.07, rawPayload: expect.objectContaining({ dateRange: expect.any(Object), pivotValues: ['urn:li:sponsoredCampaign:901'] }) })] }),
      expect.objectContaining({ date: '2026-04-11', rows: [expect.objectContaining({ spend: 90, revenue: 140, roas: 1.56, rawPayload: expect.objectContaining({ dateRange: expect.any(Object), pivotValues: ['urn:li:sponsoredCampaign:901'] }) })] }),
    ]);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      'https://api.linkedin.com/rest/adAnalytics',
      expect.objectContaining({
        params: expect.objectContaining({
          pivot: 'CAMPAIGN',
          timeGranularity: 'DAILY',
        }),
      }),
    );
  });

  it('maps LinkedIn conversion breakdown rows from the conversion pivot', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              pivotValues: ['urn:li:sponsoredCampaign:901', 'urn:lla:llaPartnerConversion:333'],
              externalWebsiteConversions: 4,
              conversionValueInLocalCurrency: '80',
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          results: {
            '333': {
              id: 333,
              name: 'Start trial',
              type: 'SIGN_UP',
            },
          },
          statuses: {},
          errors: {},
        },
      } as any);

    const provider = new LinkedInAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'linkedin',
      connectionId: 'conn-3',
      accessToken: 'linkedin-access',
      refreshToken: 'linkedin-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'available',
      rows: [
        expect.objectContaining({
          conversionKey: 'urn:lla:llaPartnerConversion:333',
          conversionLabel: 'Start trial',
          sourceLabel: 'Sign Up',
          count: 4,
          value: 80,
          availability: 'full',
          metadata: { conversionType: 'SIGN_UP', conversionUrn: 'urn:lla:llaPartnerConversion:333' },
        }),
      ],
    });
  });

  it('keeps LinkedIn conversion rows when name resolution fails', async () => {
    process.env.AD_PULSE_LINKEDIN_CLIENT_ID = 'linkedin-client';
    process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET = 'linkedin-secret';
    process.env.AD_PULSE_LINKEDIN_API_VERSION = '202611';

    mockedAxios.get.mockReset();
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          elements: [{ id: 901, name: 'Pipeline Push', status: 'ACTIVE' }],
          metadata: {},
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          elements: [
            {
              pivotValues: ['urn:li:sponsoredCampaign:901', 'urn:lla:llaPartnerConversion:333'],
              externalWebsiteConversions: 4,
              conversionValueInLocalCurrency: '80',
            },
          ],
        },
      } as any)
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { status: 500, data: { message: 'Conversion metadata temporarily unavailable' } },
      } as any);

    const provider = new LinkedInAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'linkedin',
      connectionId: 'conn-3',
      accessToken: 'linkedin-access',
      refreshToken: 'linkedin-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: '321', accountName: 'LinkedIn Main' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      notes: ['LinkedIn could not resolve some conversion names for this account, so a few labels may remain technical.'],
      rows: [
        expect.objectContaining({
          conversionKey: 'urn:lla:llaPartnerConversion:333',
          conversionLabel: 'Conversion 333',
          sourceLabel: 'urn:lla:llaPartnerConversion:333',
          count: 4,
          value: 80,
          availability: 'partial',
        }),
      ],
    });
  });

  it('maps live Reddit Ads responses', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.post
      .mockResolvedValueOnce({
        data: {
          access_token: 'reddit-access',
          refresh_token: 'reddit-refresh',
          expires_in: 3600,
          scope: 'adsread identity',
          token_type: 'bearer',
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: {
            metrics: [
              {
                campaign_id: 'camp-9',
                spend: 55_000_000,
                impressions: 2000,
                clicks: 50,
                ctr: 2.5,
                cpc: 1_100_000,
                ecpm: 27_500_000,
                key_conversion_total_count: 4,
                conversion_purchase_total_value: 30_000,
                conversion_roas: 5.45,
              },
            ],
          },
          pagination: { next_url: null },
        },
      } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { name: 'reddit-user' } } as any)
      .mockResolvedValueOnce({ data: { data: [{ id: 'biz-1', name: 'Agency' }], pagination: { next_url: null } } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'act-1', name: 'Reddit Main', currency: 'USD', time_zone_id: 'UTC', status: 'ACTIVE' }],
          pagination: { next_url: null },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' }],
          pagination: { next_url: null },
        },
      } as any);

    const provider = new RedditAdsProvider();
    const connection = await provider.connect({ code: 'code', redirectUri: 'https://app.example.com' });
    const context = {
      userId: 'user-1',
      platform: 'reddit' as const,
      connectionId: 'conn-rd',
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      expiresAt: connection.expiresAt,
      metadata: connection.metadata,
      isMock: false,
    };

    expect(provider.buildAuthorizationUrl('state', 'https://app.example.com')).toContain('reddit.com/api/v1/authorize');
    await expect(provider.listAdAccounts(context)).resolves.toEqual([
      expect.objectContaining({ accountId: 'act-1', accountName: 'Reddit Main', currency: 'USD' }),
    ]);
    await expect(provider.fetchCampaignInsights(context, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ campaignId: 'camp-9', spend: 55, conversions: 4, revenue: 300, roas: 5.45 }),
    ]);
  });

  it('follows Reddit report pagination using the full next_url', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.post
      .mockResolvedValueOnce({
        data: {
          data: {
            metrics: [
              {
                campaign_id: 'camp-9',
                spend: 1_000_000,
                impressions: 100,
                clicks: 5,
                ctr: 5,
                cpc: 200_000,
                ecpm: 10_000_000,
                key_conversion_total_count: 1,
                conversion_purchase_total_value: 1_500,
                conversion_roas: 1.5,
              },
            ],
          },
          pagination: { next_url: '/api/v3/ad_accounts/act-1/reports?page.token=next-1&page.size=100' },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: {
            metrics: [
              {
                campaign_id: 'camp-10',
                spend: 2_000_000,
                impressions: 200,
                clicks: 8,
                ctr: 4,
                cpc: 250_000,
                ecpm: 10_000_000,
                key_conversion_total_count: 2,
                conversion_purchase_total_value: 2_000,
                conversion_roas: 1,
              },
            ],
          },
          pagination: { next_url: null },
        },
      } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [
          { id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' },
          { id: 'camp-10', name: 'Retargeting', effective_status: 'PAUSED' },
        ],
        pagination: { next_url: null },
      },
    } as any);

    const provider = new RedditAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'reddit',
      connectionId: 'conn-rd',
      accessToken: 'reddit-access',
      refreshToken: 'reddit-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({ campaignId: 'camp-9', spend: 1, revenue: 15 }),
      expect.objectContaining({ campaignId: 'camp-10', spend: 2, revenue: 20, status: 'PAUSED' }),
    ]);

    expect(mockedAxios.post).toHaveBeenNthCalledWith(
      2,
      'https://ads-api.reddit.com/api/v3/ad_accounts/act-1/reports?page.token=next-1&page.size=100',
      expect.any(Object),
      expect.objectContaining({
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    );
  });

  it('maps live Reddit daily timeline responses', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.post.mockResolvedValueOnce({
      data: {
        data: {
          metrics: [
            {
              campaign_id: 'camp-9',
              date: '2026-04-10',
              spend: 9_500_000,
              impressions: 600,
              clicks: 15,
              ctr: 2.5,
              cpc: 633_333,
              ecpm: 15_833_333,
              key_conversion_total_count: 2,
              conversion_purchase_total_value: 7_500,
              conversion_roas: 0.79,
            },
            {
              campaign_id: 'camp-9',
              date: '2026-04-11',
              spend: 12_000_000,
              impressions: 900,
              clicks: 18,
              ctr: 2,
              cpc: 666_667,
              ecpm: 13_333_333,
              key_conversion_total_count: 3,
              conversion_purchase_total_value: 9_000,
              conversion_roas: 0.75,
            },
          ],
        },
        pagination: { next_url: null },
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' }],
        pagination: { next_url: null },
      },
    } as any);

    const provider = new RedditAdsProvider();
    await expect(provider.fetchCampaignInsightsTimeline({
      userId: 'user-1',
      platform: 'reddit',
      connectionId: 'conn-rd',
      accessToken: 'reddit-access',
      refreshToken: 'reddit-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-11' })).resolves.toEqual([
      expect.objectContaining({ date: '2026-04-10', rows: [expect.objectContaining({ spend: 9.5, revenue: 75, rawPayload: expect.objectContaining({ campaign_id: 'camp-9', date: '2026-04-10' }) })] }),
      expect.objectContaining({ date: '2026-04-11', rows: [expect.objectContaining({ spend: 12, revenue: 90, rawPayload: expect.objectContaining({ campaign_id: 'camp-9', date: '2026-04-11' }) })] }),
    ]);
  });

  it('maps live Reddit hourly responses and preserves date buckets', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.post.mockResolvedValueOnce({
      data: {
        data: {
          metrics: [
            {
              campaign_id: 'camp-9',
              hour: '2026-04-10T14:00:00Z',
              spend: 9_500_000,
              impressions: 500,
              clicks: 12,
              ctr: 2.4,
              cpc: 791_667,
              ecpm: 19_000_000,
              key_conversion_total_count: 1,
              conversion_purchase_total_value: 4_000,
              conversion_roas: 4.21,
            },
            {
              campaign_id: 'camp-9',
              hour: '2026-04-11T09:00:00Z',
              spend: 4_000_000,
              impressions: 300,
              clicks: 8,
              ctr: 2.67,
              cpc: 500_000,
              ecpm: 13_333_333,
              key_conversion_total_count: 0,
              conversion_purchase_total_value: 0,
              conversion_roas: 0,
            },
          ],
        },
        pagination: { next_url: null },
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' }],
        pagination: { next_url: null },
      },
    } as any);

    const provider = new RedditAdsProvider();
    await expect(provider.fetchCampaignInsightsHourly({
      userId: 'user-1',
      platform: 'reddit',
      connectionId: 'conn-rd',
      accessToken: 'reddit-access',
      refreshToken: 'reddit-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-11' })).resolves.toEqual([
      expect.objectContaining({ date: '2026-04-10', dayOfWeek: 5, hour: 14, rows: [expect.objectContaining({ spend: 9.5, revenue: 40 })] }),
      expect.objectContaining({ date: '2026-04-11', dayOfWeek: 6, hour: 9, rows: [expect.objectContaining({ spend: 4, revenue: 0 })] }),
    ]);
  });

  it('maps live Reddit ad group performance rows', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.post.mockResolvedValueOnce({
      data: {
        data: {
          metrics: [
            {
              campaign_id: 'camp-9',
              ad_group_id: 'adg-1',
              spend: 6_000_000,
              impressions: 400,
              clicks: 10,
              ctr: 2.5,
              cpc: 600_000,
              ecpm: 15_000_000,
              key_conversion_total_count: 2,
              conversion_purchase_total_value: 5_500,
              conversion_roas: 0.92,
            },
          ],
        },
        pagination: { next_url: null },
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' }],
          pagination: { next_url: null },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'adg-1', campaign_id: 'camp-9', name: 'Warm Visitors', effective_status: 'ACTIVE' }],
          pagination: { next_url: null },
        },
      } as any);

    const provider = new RedditAdsProvider();
    await expect(provider.fetchPerformanceRows({
      userId: 'user-1',
      platform: 'reddit',
      connectionId: 'conn-rd',
      accessToken: 'reddit-access',
      refreshToken: 'reddit-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual([
      expect.objectContaining({
        entityId: 'adg-1',
        entityName: 'Warm Visitors',
        entityType: 'reddit_ad_group',
        spend: 6,
        revenue: 55,
        campaignId: 'camp-9',
      }),
    ]);
  });

  it('maps live Reddit conversion breakdown rows from report metrics', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.post.mockResolvedValueOnce({
      data: {
        data: {
          metrics: [
            {
              campaign_id: 'camp-9',
              conversion_purchase_clicks: 3,
              conversion_purchase_views: 1,
              conversion_purchase_total_value: 12_345,
              conversion_purchase_ecpa: 4_500_000,
            },
          ],
        },
        pagination: { next_url: null },
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' }],
        pagination: { next_url: null },
      },
    } as any);

    const provider = new RedditAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'reddit',
      connectionId: 'conn-rd',
      accessToken: 'reddit-access',
      refreshToken: 'reddit-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'available',
      notes: [
        'Reddit conversion breakdown uses Reddit Ads reporting fields. Event rows can combine click-through and view-through conversions when Reddit reports both for the same event.',
      ],
      rows: [
        expect.objectContaining({
          conversionKey: 'reddit_purchase',
          conversionLabel: 'Purchase',
          sourceLabel: 'Click + view-through',
          count: 4,
          value: 123.45,
          attributedCostPerConversion: 4.5,
          availability: 'full',
        }),
      ],
    });
  });

  it('falls back to aggregate Reddit key conversion totals when event rows are missing', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.post.mockResolvedValueOnce({
      data: {
        data: {
          metrics: [
            {
              campaign_id: 'camp-9',
              key_conversion_total_count: 2,
              key_conversion_ecpa: 5_000_000,
            },
          ],
        },
        pagination: { next_url: null },
      },
    } as any);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' }],
        pagination: { next_url: null },
      },
    } as any);

    const provider = new RedditAdsProvider();
    await expect(provider.fetchConversionBreakdown({
      userId: 'user-1',
      platform: 'reddit',
      connectionId: 'conn-rd',
      accessToken: 'reddit-access',
      refreshToken: 'reddit-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-10' })).resolves.toEqual({
      availability: 'partial',
      notes: [
        'Reddit conversion breakdown uses Reddit Ads reporting fields. Event rows can combine click-through and view-through conversions when Reddit reports both for the same event.',
        'Some Reddit scopes only returned aggregate key conversion totals, so event-level detail remains limited.',
      ],
      rows: [
        expect.objectContaining({
          conversionKey: 'reddit_key_conversion',
          conversionLabel: 'Key Conversion',
          sourceLabel: 'Reddit aggregate',
          count: 2,
          attributedCostPerConversion: 5,
          availability: 'partial',
        }),
      ],
    });
  });

  it('reclassifies Reddit report auth failures as reconnect required', async () => {
    process.env.AD_PULSE_REDDIT_CLIENT_ID = 'reddit-client';
    process.env.AD_PULSE_REDDIT_CLIENT_SECRET = 'reddit-secret';
    process.env.AD_PULSE_REDDIT_USER_AGENT = 'ad-pulse-tests';

    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [{ id: 'camp-9', name: 'Community Push', effective_status: 'ACTIVE' }],
        pagination: { next_url: null },
      },
    } as any);
    mockedAxios.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 401, data: { error: { message: 'Bad bearer token provided.' } } },
      message: 'Bad bearer token provided.',
    } as any);

    const provider = new RedditAdsProvider();
    await expect(provider.fetchCampaignInsights({
      userId: 'user-1',
      platform: 'reddit',
      connectionId: 'conn-rd',
      accessToken: 'reddit-access',
      refreshToken: 'reddit-refresh',
      expiresAt: new Date(),
      metadata: null,
      isMock: false,
    }, { accountId: 'act-1', accountName: 'Reddit Main', timezone: 'UTC' }, { start: '2026-04-10', end: '2026-04-10' })).rejects.toBeInstanceOf(ProviderReconnectRequiredError);
  });

  it('rejects TikTok and Reddit connections when credentials are missing', async () => {
    const tiktokProvider = new TikTokAdsProvider();
    const redditProvider = new RedditAdsProvider();

    await expect(tiktokProvider.connect({ code: 'code', redirectUri: 'https://app.example.com' })).rejects.toThrow(
      'TikTok Ads is not configured for live connections',
    );
    await expect(redditProvider.connect({ code: 'code', redirectUri: 'https://app.example.com' })).rejects.toThrow(
      'Reddit Ads is not configured for live connections',
    );
  });
});
