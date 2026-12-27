jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), isAxiosError: (error: any) => Boolean(error?.isAxiosError) },
}));
jest.mock('../../../lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

import axios from 'axios';
import { PartialProviderResponseError } from '../../../lib/providerPagination';
import { getProviderSignal, withProviderSignal } from '../../../lib/providerRequests';
import { GoogleAdsProvider, LinkedInAdsProvider, MetaAdsProvider, RedditAdsProvider, TikTokAdsProvider } from '../../../modules/adPulse/providers';
import { fetchPerformanceTimelinePoints } from '../../../modules/adPulse/providers/reportProviderTimeline';
import { createSyntheticAdProviders, syntheticCredentials } from '../../helpers/syntheticAdProviders';

const mocked = jest.mocked(axios);
const context: any = { accessToken: 'fixture-token', refreshToken: null, expiresAt: null, metadata: null };
const account: any = { accountId: '12345', accountName: 'Synthetic', currency: 'EUR', timezone: 'UTC' };
const month = { start: '2026-03-01', end: '2026-03-30' };
const originalEnv = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(process.env, syntheticCredentials);
  const synthetic = createSyntheticAdProviders({ campaigns: 3, adGroupsPerCampaign: 2 });
  mocked.get.mockImplementation(async (url, config) => ({ data: synthetic.get(url, config as any) }));
  mocked.post.mockImplementation(async (url, body) => ({ data: synthetic.post(url, body) }));
});
afterAll(() => { process.env = originalEnv; });

const requests = () => mocked.get.mock.calls.length + mocked.post.mock.calls.length;

describe('daily performance from one ranged report', () => {
  it.each([
    ['meta', () => new MetaAdsProvider(), 5],
    ['google', () => new GoogleAdsProvider(), 1],
    ['linkedin', () => new LinkedInAdsProvider(), 3],
    ['tiktok', () => new TikTokAdsProvider(), 3],
    ['reddit', () => new RedditAdsProvider(), 4],
  ])('%s returns the same rows as one report per day, with fewer requests', async (_name, create, maxRequests) => {
    const ranged = await fetchPerformanceTimelinePoints(create() as any, context, account, month);
    const rangedRequests = requests();
    mocked.get.mockClear();
    mocked.post.mockClear();

    const provider = create();
    const daily = [];
    for (const { date } of ranged) daily.push({ date, rows: await provider.fetchPerformanceRows!(context, account, { start: date, end: date }) });

    // The raw payload keeps the provider's own row, which names its date only in a daily report.
    const comparable = (points: Array<{ date: string; rows: any[] }>) => points.map(({ date, rows }) => ({
      date, rows: rows.map(({ rawPayload: _raw, ...row }) => row).sort((left, right) => String(left.entityId).localeCompare(String(right.entityId))),
    }));
    expect(ranged).toHaveLength(30);
    expect(comparable(ranged)).toEqual(comparable(daily));
    expect(ranged.filter(({ rows }) => rows.length === 0).map(({ date }) => date)).toEqual(['05', '10', '15', '20', '25', '30'].map((day) => `2026-03-${day}`));
    expect(rangedRequests).toBeLessThanOrEqual(maxRequests);
    expect(requests()).toBeGreaterThanOrEqual(30);
  });
});

describe('range splitting', () => {
  const build = (ranged: (range: { start: string; end: string }) => Promise<any>) => {
    const ranges: string[] = [];
    return {
      ranges,
      provider: {
        fetchCampaignInsights: jest.fn(),
        fetchPerformanceRows: jest.fn(async () => []),
        fetchPerformanceRowsTimeline: jest.fn(async (_context: any, _account: any, range: { start: string; end: string }) => {
          ranges.push(`${range.start.slice(5)}..${range.end.slice(5)}`);
          return ranged(range);
        }),
      },
    };
  };
  const points = ({ start, end }: { start: string; end: string }) => {
    const list = [];
    for (let day = Number(start.slice(8)); day <= Number(end.slice(8)); day += 1) list.push({ date: `${start.slice(0, 8)}${String(day).padStart(2, '0')}`, rows: [] });
    return list;
  };

  it('halves a range that the provider cannot answer and keeps every day once', async () => {
    const { provider, ranges } = build(async (range) => {
      if (Number(range.end.slice(8)) - Number(range.start.slice(8)) >= 4) {
        throw Object.assign(new Error('large'), { isAxiosError: true, response: { status: 400, data: { error: { message: 'Please reduce the amount of data you are asking for' } } } });
      }
      return points(range);
    });
    const result = await fetchPerformanceTimelinePoints(provider as any, context, account, { start: '2026-03-01', end: '2026-03-08' });
    expect(result.map(({ date }) => date.slice(8))).toEqual(['01', '02', '03', '04', '05', '06', '07', '08']);
    expect(ranges).toEqual(['03-01..03-08', '03-01..03-04', '03-05..03-08']);
  });

  it.each([
    ['a throttle', Object.assign(new Error('busy'), { isAxiosError: true, response: { status: 429 } })],
    ['missing access', Object.assign(new Error('denied'), { isAxiosError: true, response: { status: 403 } })],
    ['a partial answer', new PartialProviderResponseError('partial')],
  ])('does not repeat smaller ranges after %s', async (_case, error) => {
    const { provider, ranges } = build(async () => { throw error; });
    await expect(fetchPerformanceTimelinePoints(provider as any, context, account, { start: '2026-03-01', end: '2026-03-08' })).rejects.toBe(error);
    expect(ranges).toHaveLength(1);
  });

  it('asks for long periods in windows of 30 days, two at a time', async () => {
    const gates: Array<() => void> = [];
    const { provider, ranges } = build(async ({ start, end }) => {
      await new Promise<void>((resolve) => { gates.push(resolve); });
      return [{ date: start, rows: [] }, { date: end, rows: [] }];
    });
    const reading = fetchPerformanceTimelinePoints(provider as any, context, account, { start: '2026-01-01', end: '2026-03-31' });
    expect(ranges).toEqual(['01-01..01-30', '01-31..03-01']);
    gates[1]!();
    await new Promise(setImmediate);
    expect(ranges).toEqual(['01-01..01-30', '01-31..03-01', '03-02..03-31']);
    gates[2]!();
    gates[0]!();
    expect((await reading).map(({ date }) => date)).toEqual(['2026-01-01', '2026-01-30', '2026-01-31', '2026-03-01', '2026-03-02', '2026-03-31']);
  });

  it('cancels the other window when one fails, and starts nothing after the caller leaves', async () => {
    const failure = new Error('synthetic');
    let sibling: AbortSignal | undefined;
    const { provider, ranges } = build(({ start }) => start === '2026-01-01'
      ? Promise.reject(failure)
      : new Promise((_resolve, reject) => {
        sibling = getProviderSignal();
        sibling!.addEventListener('abort', () => reject(sibling!.reason));
      }));
    await expect(fetchPerformanceTimelinePoints(provider as any, context, account, { start: '2026-01-01', end: '2026-06-30' })).rejects.toBe(failure);
    expect(sibling?.aborted).toBe(true);
    expect(ranges).toHaveLength(2);

    const controller = new AbortController();
    controller.abort(new Error('left'));
    await expect(withProviderSignal(controller.signal, () => fetchPerformanceTimelinePoints(provider as any, context, account, month))).rejects.toThrow('left');
    expect(ranges).toHaveLength(2);
  });
});
