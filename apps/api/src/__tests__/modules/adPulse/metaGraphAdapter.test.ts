import axios from 'axios';
import { BadRequestError } from '../../../middleware/errorHandler';
import { MetaAudienceGraphProvider } from '../../../modules/adPulse/socialAudience/metaGraphAdapter';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const tokenEncryptionService = new TokenEncryptionService();

function encryptedAccessToken(value = 'meta-access-token') {
  return tokenEncryptionService.encrypt(value)!;
}

function buildConnection(overrides: Record<string, unknown> = {}) {
  return {
    provider: 'INSTAGRAM',
    externalAccountId: 'ig-1',
    encryptedAccessToken: encryptedAccessToken(),
    ...overrides,
  } as any;
}

function axiosError(status: number, message: string) {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: {
      status,
      data: {
        error: { message },
      },
    },
  });
}

describe('MetaAudienceGraphProvider', () => {
  const originalAdPulseTokenEncryptionKey = process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-meta-graph-token-encryption-key';
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
  });

  afterAll(() => {
    if (originalAdPulseTokenEncryptionKey === undefined) {
      delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = originalAdPulseTokenEncryptionKey;
    }
  });

  it('requires a reconnect when a selected Meta audience source has no usable token', async () => {
    const provider = new MetaAudienceGraphProvider('v20.0');

    await expect(provider.syncMetrics(buildConnection({ encryptedAccessToken: null }), '2026-01-01', '2026-01-02'))
      .rejects.toThrow(BadRequestError);
    await expect(provider.syncMetrics(buildConnection({ encryptedAccessToken: null }), '2026-01-01', '2026-01-02'))
      .rejects.toThrow('Reconnect instagram to continue syncing');
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('fetches Instagram follower snapshots in Meta API chunks and skips malformed values', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [
              { end_time: '2026-01-01T00:00:00.000Z', value: '100.4' },
              { end_time: '2026-01-02T00:00:00.000Z', value: { value: { total: '105.6' } } },
              { end_time: 'not-a-date', value: 130 },
              { end_time: '2026-01-04T00:00:00.000Z', value: { missingCount: true } },
            ],
          }],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [
              { end_time: '2026-01-30T00:00:00.000Z', value: 125 },
              { end_time: '2026-02-01T00:00:00.000Z', value: 141 },
            ],
          }],
        },
      } as any);
    const provider = new MetaAudienceGraphProvider('v20.0');

    const snapshots = await provider.syncMetrics(
      buildConnection({ provider: 'INSTAGRAM', externalAccountId: 'ig-1' }),
      '2026-01-01',
      '2026-02-01',
    );

    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.facebook.com/v20.0/ig-1/insights', expect.objectContaining({
      params: {
        metric: 'follower_count',
        period: 'day',
        since: '2026-01-01',
        until: '2026-01-30',
        access_token: 'meta-access-token',
      },
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.facebook.com/v20.0/ig-1/insights', expect.objectContaining({
      params: expect.objectContaining({
        metric: 'follower_count',
        since: '2026-01-30',
        until: '2026-02-02',
      }),
    }));
    expect(snapshots).toEqual([
      expect.objectContaining({
        date: '2026-01-01',
        audienceCountEndOfDay: null,
        newAudience: 100,
        rawPayload: expect.objectContaining({ metricName: 'follower_count', rawValue: '100.4' }),
      }),
      expect.objectContaining({
        date: '2026-01-02',
        audienceCountEndOfDay: null,
        newAudience: 106,
      }),
      expect.objectContaining({
        date: '2026-01-30',
        audienceCountEndOfDay: null,
        newAudience: 125,
      }),
      expect.objectContaining({
        date: '2026-02-01',
        audienceCountEndOfDay: null,
        newAudience: 141,
      }),
    ]);
  });

  it('merges Instagram follows and unfollows movement into daily snapshots', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [{ end_time: '2026-04-01T00:00:00.000Z', value: 10 }],
          }],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follows_and_unfollows',
            values: [{ end_time: '2026-04-01T00:00:00.000Z', value: { follows: 10, unfollows: 2 } }],
          }],
        },
      } as any);
    const provider = new MetaAudienceGraphProvider('v20.0');

    const snapshots = await provider.syncMetrics(
      buildConnection({ provider: 'INSTAGRAM', externalAccountId: 'ig-1' }),
      '2026-04-01',
      '2026-04-01',
    );

    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.facebook.com/v20.0/ig-1/insights', expect.objectContaining({
      params: expect.objectContaining({
        metric: 'follows_and_unfollows',
        metric_type: 'total_value',
        breakdown: 'follow_type',
      }),
    }));
    expect(snapshots).toEqual([
      expect.objectContaining({
        date: '2026-04-01',
        audienceCountEndOfDay: null,
        newAudience: 10,
        audienceLoss: 2,
        rawPayload: expect.objectContaining({
          movementMetricStatus: 'exact',
          newAudience: 10,
          audienceLoss: 2,
        }),
      }),
    ]);
  });

  it('marks Instagram movement unavailable when Meta returns no follow/unfollow breakdown', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [{ end_time: '2026-04-01T00:00:00.000Z', value: 8 }],
          }],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follows_and_unfollows',
            total_value: { value: 8 },
          }],
        },
      } as any);
    const provider = new MetaAudienceGraphProvider('v20.0');

    const snapshots = await provider.syncMetrics(
      buildConnection({ provider: 'INSTAGRAM', externalAccountId: 'ig-1' }),
      '2026-04-01',
      '2026-04-01',
    );

    expect(snapshots[0]).not.toHaveProperty('audienceLoss');
    expect(snapshots).toEqual([
      expect.objectContaining({
        date: '2026-04-01',
        newAudience: 8,
        rawPayload: expect.objectContaining({
          movementMetricChecked: 'follows_and_unfollows',
          movementMetricStatus: 'unavailable',
        }),
      }),
    ]);
  });

  it('parses Instagram NON_FOLLOWER movement as audience loss', async () => {
    const breakdown = {
      breakdowns: [{
        dimension_keys: ['follow_type'],
        results: [
          { dimension_values: ['FOLLOWER'], value: 6 },
          { dimension_values: ['NON_FOLLOWER'], value: 5 },
        ],
      }],
    };
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [{ end_time: '2026-04-01T00:00:00.000Z', value: 6 }],
          }],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [{ name: 'follows_and_unfollows', total_value: breakdown }] } } as any);
    const provider = new MetaAudienceGraphProvider('v20.0');

    const snapshots = await provider.syncMetrics(
      buildConnection({ provider: 'INSTAGRAM', externalAccountId: 'ig-1' }),
      '2026-04-01',
      '2026-04-01',
    );

    expect(snapshots).toEqual([
      expect.objectContaining({
        date: '2026-04-01',
        newAudience: 6,
        audienceLoss: 5,
      }),
    ]);
  });

  it('falls back to daily Instagram movement requests when Meta returns range-level totals', async () => {
    const breakdown = (follows: number, unfollows: number) => ({
      breakdowns: [{
        dimension_keys: ['follow_type'],
        results: [
          { dimension_values: ['FOLLOWER'], value: follows },
          { dimension_values: ['UNFOLLOWER'], value: unfollows },
        ],
      }],
    });
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [
              { end_time: '2026-04-01T00:00:00.000Z', value: 10 },
              { end_time: '2026-04-02T00:00:00.000Z', value: 5 },
            ],
          }],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [{ name: 'follows_and_unfollows', total_value: breakdown(15, 3) }] } } as any)
      .mockResolvedValueOnce({ data: { data: [{ name: 'follows_and_unfollows', total_value: breakdown(10, 2) }] } } as any)
      .mockResolvedValueOnce({ data: { data: [{ name: 'follows_and_unfollows', total_value: breakdown(5, 1) }] } } as any);
    const provider = new MetaAudienceGraphProvider('v20.0');

    const snapshots = await provider.syncMetrics(
      buildConnection({ provider: 'INSTAGRAM', externalAccountId: 'ig-1' }),
      '2026-04-01',
      '2026-04-02',
    );

    expect(mockedAxios.get).toHaveBeenCalledTimes(4);
    expect(snapshots).toEqual([
      expect.objectContaining({ date: '2026-04-01', newAudience: 10, audienceLoss: 2 }),
      expect.objectContaining({ date: '2026-04-02', newAudience: 5, audienceLoss: 1 }),
    ]);
  });

  it('falls back to daily Instagram movement requests for each aggregate range chunk', async () => {
    const breakdown = (follows: number, unfollows: number) => ({
      breakdowns: [{
        dimension_keys: ['follow_type'],
        results: [
          { dimension_values: ['FOLLOWER'], value: follows },
          { dimension_values: ['UNFOLLOWER'], value: unfollows },
        ],
      }],
    });
    const requestedDates = Array.from({ length: 35 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 3, 1 + index));
      return date.toISOString().slice(0, 10);
    });
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [{ end_time: '2026-04-01T00:00:00.000Z', value: 1 }],
          }],
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follower_count',
            values: [{ end_time: '2026-05-01T00:00:00.000Z', value: 20 }],
          }],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [{ name: 'follows_and_unfollows', total_value: breakdown(1, 0) }] } } as any)
      .mockResolvedValueOnce({ data: { data: [{ name: 'follows_and_unfollows', total_value: breakdown(20, 2) }] } } as any);
    requestedDates.forEach((date) => {
      mockedAxios.get.mockResolvedValueOnce({
        data: {
          data: [{
            name: 'follows_and_unfollows',
            total_value: date === '2026-05-01' ? breakdown(20, 2) : breakdown(0, 0),
          }],
        },
      } as any);
    });
    const provider = new MetaAudienceGraphProvider('v20.0');

    const snapshots = await provider.syncMetrics(
      buildConnection({ provider: 'INSTAGRAM', externalAccountId: 'ig-1' }),
      '2026-04-01',
      '2026-05-05',
    );

    expect(mockedAxios.get).toHaveBeenCalledTimes(39);
    expect(snapshots.find((snapshot) => snapshot.date === '2026-05-01')).toEqual(expect.objectContaining({
      date: '2026-05-01',
      newAudience: 20,
      audienceLoss: 2,
      rawPayload: expect.objectContaining({ movementMetricStatus: 'exact' }),
    }));
  });

  it('falls back from unavailable Facebook page_follows metrics to page_fans snapshots', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [{ name: 'page_follows', values: [] }] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [{
            name: 'page_fans',
            values: [{ end_time: '2026-04-02T00:00:00.000Z', value: { total: '199.8' } }],
          }],
        },
      } as any);
    const provider = new MetaAudienceGraphProvider('v20.0');

    const snapshots = await provider.syncMetrics(
      buildConnection({ provider: 'FACEBOOK_PAGE', externalAccountId: 'page-1' }),
      '2026-04-01',
      '2026-04-01',
    );

    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.facebook.com/v20.0/page-1/insights', expect.objectContaining({
      params: expect.objectContaining({
        metric: 'page_follows',
        since: '2026-03-31',
        until: '2026-04-02',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.facebook.com/v20.0/page-1/insights', expect.objectContaining({
      params: expect.objectContaining({
        metric: 'page_fans',
        since: '2026-03-31',
        until: '2026-04-02',
      }),
    }));
    expect(snapshots).toEqual([
      expect.objectContaining({
        date: '2026-04-01',
        audienceCountEndOfDay: 200,
        rawPayload: expect.objectContaining({ metricName: 'page_fans' }),
      }),
    ]);
  });

  it('propagates reconnect-required Facebook errors without trying fallback metrics', async () => {
    const reconnectError = axiosError(401, 'Expired OAuth access token');
    mockedAxios.get.mockRejectedValueOnce(reconnectError);
    const provider = new MetaAudienceGraphProvider('v20.0');

    await expect(provider.syncMetrics(
      buildConnection({ provider: 'FACEBOOK_PAGE', externalAccountId: 'page-1' }),
      '2026-04-01',
      '2026-04-01',
    )).rejects.toBe(reconnectError);

    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
  });
});
