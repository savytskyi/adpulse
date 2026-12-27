jest.mock('axios', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    isAxiosError: (error: { isAxiosError?: boolean }) => Boolean(error?.isAxiosError),
  },
}));
jest.mock('../../lib/logger', () => ({ logger: { warn: jest.fn() } }));

import axios from 'axios';
import { providerAxios, withProviderRetry } from '../../lib/providerRequests';
import { runWithSchedulerLock, SchedulerLockLostError, schedulerLockKeys } from '../../lib/schedulerLock';

const get = jest.mocked(axios.get);

beforeEach(() => {
  jest.clearAllMocks();
  get.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('enforces a deadline even when the provider never settles', async () => {
  jest.useFakeTimers();
  jest.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Deadline reached', 'TimeoutError')), milliseconds);
    return controller.signal;
  });
  get.mockImplementation(() => new Promise(() => {}));

  const result = providerAxios.get('https://provider.test/adaccounts');
  const rejected = expect(result).rejects.toMatchObject({ name: 'TimeoutError' });
  await jest.advanceTimersByTimeAsync(15_000);
  await rejected;
  expect(get.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

test('cancels stalled provider I/O when a scheduler loses its lease', async () => {
  jest.useFakeTimers();
  const lockClient = {
    $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
  };
  get.mockImplementation(() => new Promise(() => {}));
  const persist = jest.fn();
  const finished = jest.fn();

  const run = runWithSchedulerLock(schedulerLockKeys.historySync, async () => {
    try {
      await withProviderRetry(() => providerAxios.get('https://provider.test/page-2'));
      persist();
    } finally {
      finished();
    }
  }, lockClient as any);

  const rejected = expect(run).rejects.toBeInstanceOf(SchedulerLockLostError);
  await jest.runOnlyPendingTimersAsync();
  if (!get.mock.calls[0]?.[1]?.signal?.aborted) await jest.runOnlyPendingTimersAsync();
  await rejected;
  expect(get.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  expect(finished).toHaveBeenCalledTimes(1);
  expect(persist).not.toHaveBeenCalled();
});

test('honors provider retry guidance within the retry budget', async () => {
  jest.useFakeTimers();
  const operation = jest.fn()
    .mockRejectedValueOnce({ isAxiosError: true, response: { status: 429, headers: { 'retry-after': '5' } } })
    .mockResolvedValueOnce('page');
  const request = withProviderRetry(operation);
  await jest.advanceTimersByTimeAsync(4999);
  expect(operation).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  await expect(request).resolves.toBe('page');
  expect(operation).toHaveBeenCalledTimes(2);
});

test('defers long throttles to the next synchronization run', async () => {
  const error = { isAxiosError: true, response: { status: 429, headers: { 'retry-after': '120' } } };
  const operation = jest.fn().mockRejectedValue(error);
  await expect(withProviderRetry(operation)).rejects.toBe(error);
  expect(operation).toHaveBeenCalledTimes(1);
});

test('expires the lease when the database renewal stalls', async () => {
  jest.useFakeTimers();
  const lockClient = {
    $queryRaw: jest.fn().mockResolvedValue([{ acquired: 1 }]),
    $executeRaw: jest.fn().mockImplementation(() => new Promise(() => {})),
  };
  get.mockImplementation(() => new Promise(() => {}));
  const result = runWithSchedulerLock(schedulerLockKeys.historySync,
    () => providerAxios.get('https://provider.test/ad-history'), lockClient as any);

  const finished = expect(result).rejects.toThrow('lease expired');
  await jest.advanceTimersByTimeAsync(30 * 60 * 1000);
  await finished;
  expect(get.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(lockClient.$executeRaw).toHaveBeenCalledTimes(1);
});
