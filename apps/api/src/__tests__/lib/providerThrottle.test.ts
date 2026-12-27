jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn(), isAxiosError: (error: any) => Boolean(error?.isAxiosError) },
}));
jest.mock('../../lib/logger', () => ({ logger: { warn: jest.fn() } }));

import axios from 'axios';
import { mapWithConcurrency } from '../../lib/boundedConcurrency';
import { logger } from '../../lib/logger';
import { providerAxios, withProviderSignal, withProviderWorkspace } from '../../lib/providerRequests';
import { getProviderRequestStats, ProviderThrottledError, resetProviderThrottle, resolveProviderTarget } from '../../lib/providerThrottle';

const mocked = jest.mocked(axios);
type Call = { url: string; signal: AbortSignal; answer: (data?: unknown) => void; fail: (error: unknown) => void };
let calls: Call[] = [];
/** Lets queued promise callbacks run. No timer is involved. */
const settle = () => new Promise((resolve) => { jest.requireActual<typeof import('node:timers')>('node:timers').setImmediate(resolve); });
const active = () => calls.map(({ url }) => url.split('/').pop());

beforeEach(() => {
  calls = [];
  resetProviderThrottle();
  jest.clearAllMocks();
  const transport = (url: string, signal: AbortSignal) => new Promise<any>((resolve, reject) => {
    calls.push({ url, signal, answer: (data) => resolve({ data }), fail: reject });
  });
  mocked.get.mockImplementation((url, config) => transport(url, config!.signal as AbortSignal));
  mocked.post.mockImplementation((url, _body, config) => transport(url, config!.signal as AbortSignal));
  process.env.ADPULSE_PROVIDER_CONCURRENCY = '3';
  process.env.ADPULSE_PROVIDER_WORKSPACE_CONCURRENCY = '2';
});
afterEach(async () => {
  calls.forEach(({ answer }) => answer());
  await settle();
  jest.useRealTimers();
  delete process.env.ADPULSE_PROVIDER_CONCURRENCY;
  delete process.env.ADPULSE_PROVIDER_WORKSPACE_CONCURRENCY;
  delete process.env.ADPULSE_PROVIDER_CONCURRENCY_META;
});

const read = (workspace: string, path: string, host = 'graph.facebook.com', config?: object) =>
  withProviderWorkspace(workspace, () => providerAxios.get(`https://${host}/${path}`, config));

describe('provider request limits', () => {
  it('holds the workspace and provider limits and gives the next turn to the workspace with the fewest requests', async () => {
    const all = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2'].map((path) => read(path[0]!, path));
    await settle();
    expect(active()).toEqual(['a1', 'a2', 'b1']);

    calls[2]!.answer();
    await settle();
    // Workspace a waited longer, but it already has two running.
    expect(active()).toEqual(['a1', 'a2', 'b1', 'b2']);

    calls[0]!.answer();
    await settle();
    expect(active().at(-1)).toBe('a3');
    calls.slice(1).forEach(({ answer }) => answer());
    await settle();
    calls.at(-1)!.answer();
    await Promise.all(all);
    expect(getProviderRequestStats()).toMatchObject({ started: 6, active: 0, peakActive: 3 });
  });

  it('limits each provider separately and accepts a limit for one provider', async () => {
    process.env.ADPULSE_PROVIDER_CONCURRENCY_META = '1';
    ['1', '2'].forEach((path) => void read(path, `meta-${path}`));
    ['1', '2'].forEach((path) => void read(path, `reddit-${path}`, 'ads-api.reddit.com'));
    await settle();
    expect(active()).toEqual(['meta-1', 'reddit-1', 'reddit-2']);
    calls[0]!.answer();
    await settle();
    expect(active().at(-1)).toBe('meta-2');
  });

  it('removes a cancelled request from the queue without sending it or losing a turn', async () => {
    void read('a', 'a1');
    void read('a', 'a2');
    const controller = new AbortController();
    const cancelled = withProviderSignal(controller.signal, () => read('a', 'a3'));
    const last = read('a', 'a4');
    await settle();
    controller.abort(new Error('left'));
    await expect(cancelled).rejects.toThrow('left');
    calls[0]!.answer();
    await settle();
    expect(active()).toEqual(['a1', 'a2', 'a4']);
    calls[2]!.answer('done');
    expect(await last).toEqual({ data: 'done' });
  });

  it('recognises providers by host, not by a similar name', () => {
    expect(resolveProviderTarget('https://googleads.googleapis.com/v26')).toMatchObject({ provider: 'google' });
    expect(resolveProviderTarget('https://evil-linkedin.com/')).toMatchObject({ provider: 'other' });
    expect(resolveProviderTarget('https://one.myshopify.com/').bucket).not.toBe(resolveProviderTarget('https://two.myshopify.com/').bucket);
  });
});

describe('identical reads in flight', () => {
  it('sends one request for callers with the same credentials, and nothing is reused afterwards', async () => {
    const headers = { Authorization: 'Bearer one' };
    const both = [read('a', 'same', undefined, { headers }), read('a', 'same', undefined, { headers })];
    await settle();
    expect(calls).toHaveLength(1);
    calls[0]!.answer('shared');
    expect(await Promise.all(both)).toEqual([{ data: 'shared' }, { data: 'shared' }]);
    void read('a', 'same', undefined, { headers });
    await settle();
    expect(calls).toHaveLength(2);
    expect(getProviderRequestStats().deduplicated).toBe(1);
  });

  it('never shares across tokens or workspaces, and always sends a write', async () => {
    process.env.ADPULSE_PROVIDER_CONCURRENCY = '9';
    process.env.ADPULSE_PROVIDER_WORKSPACE_CONCURRENCY = '9';
    void read('a', 'same', undefined, { headers: { Authorization: 'Bearer one' } });
    void read('a', 'same', undefined, { headers: { Authorization: 'Bearer two' } });
    void read('b', 'same', undefined, { headers: { Authorization: 'Bearer one' } });
    void providerAxios.post('https://slack.com/api/chat.postMessage', { text: 'once' });
    void providerAxios.post('https://slack.com/api/chat.postMessage', { text: 'once' });
    await settle();
    expect(calls).toHaveLength(5);
  });

  it('stops the shared request only when its last caller leaves', async () => {
    const callers = [new AbortController(), new AbortController()];
    const reads = callers.map((caller) => withProviderSignal(caller.signal, () => read('a', 'same')));
    reads.forEach((pending) => pending.catch(() => undefined));
    await settle();
    callers[0]!.abort(new Error('first left'));
    await expect(reads[0]).rejects.toThrow('first left');
    expect(calls[0]!.signal.aborted).toBe(false);
    callers[1]!.abort(new Error('second left'));
    await expect(reads[1]).rejects.toThrow('second left');
    await settle();
    expect(calls[0]!.signal.aborted).toBe(true);
    void read('a', 'same');
    await settle();
    expect(calls).toHaveLength(2);
  });
});

describe('provider throttling', () => {
  const throttled = (retryAfter?: string) => ({ isAxiosError: true, response: { status: 429, headers: retryAfter ? { 'retry-after': retryAfter } : {}, data: null } });

  it('holds back queued reads of the throttled workspace and leaves the others alone', async () => {
    jest.useFakeTimers();
    const first = read('a', 'a1');
    first.catch(() => undefined);
    void read('a', 'a2');
    const queued = read('a', 'a3');
    await settle();
    calls[0]!.fail(throttled('5'));
    await expect(first).rejects.toMatchObject({ response: { status: 429 } });
    void read('b', 'b1');
    await settle();
    expect(active()).toEqual(['a1', 'a2', 'b1']);
    await jest.advanceTimersByTimeAsync(4_999);
    expect(active()).toEqual(['a1', 'a2', 'b1']);
    await jest.advanceTimersByTimeAsync(1);
    await settle();
    expect(active().at(-1)).toBe('a3');
    calls.at(-1)!.answer('late');
    expect(await queued).toEqual({ data: 'late' });
    expect(logger.warn).toHaveBeenCalledWith('provider_throttled', { provider: 'meta', errorCode: 'rate_limited', retryAfterMs: 5_000 });
  });

  it('fails at once during a long pause instead of holding the caller open', async () => {
    const first = read('a', 'a1');
    first.catch(() => undefined);
    await settle();
    calls[0]!.fail(throttled('600'));
    await expect(first).rejects.toBeDefined();
    await expect(read('a', 'a2')).rejects.toBeInstanceOf(ProviderThrottledError);
    expect(calls).toHaveLength(1);
    expect(getProviderRequestStats()).toMatchObject({ rejectedByCooldown: 1, throttled: 1 });
  });

  it.each([[4, 'the whole app', 1], [17, 'one account', 2]])('applies Meta code %s to %s', async (code, _scope, expectedCalls) => {
    const first = read('a', 'a1');
    first.catch(() => undefined);
    await settle();
    calls[0]!.fail({ isAxiosError: true, response: { status: 400, headers: {}, data: { error: { type: 'OAuthException', code } } } });
    await expect(first).rejects.toBeDefined();
    const other = read('b', 'b1');
    other.catch(() => undefined);
    await settle();
    expect(calls).toHaveLength(expectedCalls);
  });
});

describe('mapWithConcurrency', () => {
  it('keeps order, starts nothing after a failure and settles only when running tasks have ended', async () => {
    const gates = Array.from({ length: 5 }, () => Promise.withResolvers<number>());
    const started: number[] = [];
    const run = (indexes: number[]) => mapWithConcurrency(indexes, 2, (index) => { started.push(index); return gates[index]!.promise; });

    const ordered = run([0, 1]);
    gates[1]!.resolve(11);
    gates[0]!.resolve(10);
    expect(await ordered).toEqual([10, 11]);

    started.length = 0;
    let settled = false;
    const failing = run([2, 3, 4]).finally(() => { settled = true; });
    failing.catch(() => undefined);
    gates[2]!.reject(new Error('synthetic'));
    await settle();
    expect(started).toEqual([2, 3]);
    expect(settled).toBe(false);
    gates[3]!.resolve(0);
    await expect(failing).rejects.toThrow('synthetic');
    expect(started).toEqual([2, 3]);
  });
});
