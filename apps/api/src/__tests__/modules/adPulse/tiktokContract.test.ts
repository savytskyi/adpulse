/** Simulated contract: see fixtures/providerContracts/README.md. Nothing here is evidence of a live connection. */
jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn(), isAxiosError: (error: { isAxiosError?: boolean } | null) => Boolean(error?.isAxiosError) },
}));

import axios from 'axios';
import { ProviderReconnectRequiredError } from '../../../modules/adPulse/providers';
import { classifyRecoverableLiveProviderError, getProviderErrorStatus } from '../../../modules/adPulse/providers/providerErrors';
import { TikTokAdsProvider } from '../../../modules/adPulse/providers/tiktok';
import contract from '../../fixtures/providerContracts/tiktok-v1.3.json';

const mocked = jest.mocked(axios);
const originalEnv = { ...process.env };
const account = { accountId: '7000000000000000001', accountName: 'Example shop' };
const connection = {
  userId: 'user-1', platform: 'tiktok' as const, connectionId: 'c1', accessToken: 'token', refreshToken: null, expiresAt: null, metadata: null, isMock: false,
};
const provider = new TikTokAdsProvider();
type Params = Record<string, string>;
const page = (list: unknown[], number = 1, total = 1) => ({ data: { code: 0, message: 'OK', data: { list, page_info: { page: number, total_page: total } } } });

function answer(report: (params: Params) => unknown) {
  mocked.get.mockImplementation(async (url, config) => {
    const params = config!.params as Params;
    if (url.includes('/oauth2/advertiser/get/')) return { data: contract.authorizedAccounts };
    if (url.includes('/advertiser/info/')) return { data: contract.accountDetails };
    if (url.includes('/campaign/get/')) return page([{ campaign_id: '1', campaign_name: 'Launch', operation_status: 'ENABLE' }]);
    if (url.includes('/adgroup/get/')) return page([{ adgroup_id: '11', campaign_id: '1', adgroup_name: 'Group', operation_status: 'ENABLE' }]);
    return report(params);
  });
}
const readReports = () => mocked.get.mock.calls.filter(([url]) => url.includes('/report/integrated/get/')).map(([, config]) => config!.params as Params);
const listDays = ({ start_date: start, end_date: end }: Params) => (Date.parse(end!) - Date.parse(start!)) / 86_400_000 + 1;

beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...originalEnv, AD_PULSE_TIKTOK_APP_ID: 'app', AD_PULSE_TIKTOK_APP_SECRET: 'secret' };
});
afterAll(() => { process.env = originalEnv; });

it('keeps every report inside the published method, dimension, metric and range rules', async () => {
  answer(() => page([]));
  const range = { start: '2026-10-01', end: '2026-11-15' };
  await provider.fetchCampaignInsights(connection, account, range);
  await provider.fetchCampaignInsightsTimeline(connection, account, range);
  await provider.fetchPerformanceRows(connection, account, range);
  await provider.fetchPerformanceRowsTimeline(connection, account, range);
  await provider.fetchCampaignInsightsHourly(connection, account, { start: '2026-11-01', end: '2026-11-03' });
  await provider.fetchConversionBreakdown(connection, account, range);

  expect(mocked.post).not.toHaveBeenCalled();
  const reports = readReports();
  expect(reports).toHaveLength(1 + 2 + 1 + 2 + 3 + 2);
  for (const params of reports) {
    const dimensions = JSON.parse(params.dimensions!) as string[];
    expect(dimensions.filter((name) => contract.report.idDimensions.includes(name))).toHaveLength(1);
    expect((JSON.parse(params.metrics!) as string[]).filter((name) => !contract.report.supportedMetrics.includes(name))).toEqual([]);
    if (dimensions.includes('stat_time_day')) expect(listDays(params)).toBeLessThanOrEqual(contract.report.maxDaysWithDailyRows);
    if (dimensions.includes('stat_time_hour')) expect(listDays(params)).toBe(contract.report.maxDaysWithHourlyRows);
  }
});

it('reads currency and time zone from the account details, because the authorized list has neither', async () => {
  answer(() => page([]));
  expect(await provider.listAdAccounts(connection)).toEqual([{ ...account, currency: 'EUR', timezone: 'Etc/GMT+8', metadata: { status: 'STATUS_ENABLE' } }]);
});

it('lists accounts without details only when the permission is missing', async () => {
  const list = (code: number) => {
    mocked.get.mockImplementation(async (url) => ({ data: url.includes('/advertiser/info/') ? { code, message: 'refused' } : contract.authorizedAccounts }));
    return provider.listAdAccounts(connection);
  };
  expect(await list(40001)).toEqual([expect.objectContaining({ ...account, currency: null, timezone: null })]);
  // A temporary failure must not replace the known currency of a connected account with nothing.
  await expect(list(50000)).rejects.toMatchObject({ response: { status: 503 } });
});

it('finds the campaign of an ad group row and joins pages without dropping or doubling spend', async () => {
  answer(({ page: number }) => page([{ dimensions: { adgroup_id: '11' }, metrics: { spend: Number(number) === 1 ? '5' : '7', impressions: '10', clicks: '1' } }], Number(number), 2));
  const rows = await provider.fetchPerformanceRows(connection, account, { start: '2026-11-01', end: '2026-11-01' });
  expect(rows.map(({ campaignId, campaignName, spend }) => ({ campaignId, campaignName, spend }))).toEqual([
    { campaignId: '1', campaignName: 'Launch', spend: 5 }, { campaignId: '1', campaignName: 'Launch', spend: 7 },
  ]);
});

it('keeps a reported zero apart from a value that TikTok does not report', async () => {
  answer(() => page([{ dimensions: { campaign_id: '1' }, metrics: { spend: '0', impressions: '0', clicks: '0', conversion: '0' } }]));
  expect(await provider.fetchCampaignInsights(connection, account, { start: '2026-11-01', end: '2026-11-01' })).toEqual([
    expect.objectContaining({ spend: 0, conversions: 0, revenue: null, roas: null }),
  ]);
});

describe('return codes inside an HTTP 200', () => {
  const failWith = async (code: number) => {
    answer(() => ({ data: { code, message: 'TikTok says no', data: {} } }));
    return provider.fetchCampaignInsights(connection, account, { start: '2026-11-01', end: '2026-11-01' }).then(() => null, (error: unknown) => error);
  };

  it.each([40016, 40100, 40133])('treats %i as a throttle that the scheduler retries later', async (code) => {
    const error = await failWith(code);
    expect(getProviderErrorStatus(error)).toBe(429);
    expect(classifyRecoverableLiveProviderError(error)).toBe('provider_unavailable');
  });

  it.each([40102, 40103, 40105, 40110])('asks for a reconnect on %i', async (code) => {
    expect(await failWith(code)).toBeInstanceOf(ProviderReconnectRequiredError);
  });

  it.each([50000, 60001])('treats %i as an outage', async (code) => {
    expect(classifyRecoverableLiveProviderError(await failWith(code))).toBe('provider_unavailable');
  });

  it('does not hide a rejected parameter as an outage or a lost authorization', async () => {
    const error = await failWith(40002);
    expect(classifyRecoverableLiveProviderError(error)).toBeNull();
    expect(error).not.toBeInstanceOf(ProviderReconnectRequiredError);
  });
});
