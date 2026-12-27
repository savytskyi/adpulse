import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refreshAcrossTabs } from './sessionRefresh';

/** The rules of navigator.locks.request that the code relies on: one holder, first come first served, abortable waiting. */
function createLockManager() {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request: vi.fn((_name: string, { signal }: { signal: AbortSignal }, task: () => Promise<unknown>) => {
      const previous = tail;
      const result = new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        void previous.then(() => { if (!signal.aborted) task().then(resolve, reject); });
      });
      tail = result.catch(() => undefined);
      return result;
    }),
  };
}

function setLocks(locks: unknown) {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
}

/** One browser cookie and a server that accepts each cookie once, like the real rotation. */
function createServer() {
  let cookie = 1;
  let accepted = 1;
  const running: Array<() => void> = [];
  const state = { requests: 0, rejected: 0, active: 0, peak: 0 };
  return {
    state,
    respond: () => running.shift()?.(),
    pending: () => running.length,
    refresh: async () => {
      const sent = cookie;
      state.requests += 1;
      state.active += 1;
      state.peak = Math.max(state.peak, state.active);
      await new Promise<void>((resolve) => { running.push(resolve); });
      state.active -= 1;
      if (sent !== accepted) {
        state.rejected += 1;
        throw Object.assign(new Error('Session was refreshed by another request'), { status: 409 });
      }
      accepted += 1;
      cookie = accepted;
      return { access: `access-${accepted}` };
    },
  };
}

describe('refreshAcrossTabs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'locks');
  });

  it('lets tabs refresh one after another so that every tab sends the current cookie', async () => {
    setLocks(createLockManager());
    const server = createServer();
    const tabs = [1, 2, 3].map(() => refreshAcrossTabs(server.refresh));

    for (let turn = 0; turn < 3; turn += 1) {
      await vi.waitFor(() => expect(server.pending()).toBe(1));
      server.respond();
    }

    expect(await Promise.all(tabs)).toEqual([{ access: 'access-2' }, { access: 'access-3' }, { access: 'access-4' }]);
    expect(server.state).toMatchObject({ requests: 3, rejected: 0, peak: 1 });
  });

  it('retries with the new cookie when the browser has no locks and another tab won', async () => {
    const server = createServer();
    const tabs = [refreshAcrossTabs(server.refresh), refreshAcrossTabs(server.refresh)];
    expect(server.pending()).toBe(2);
    server.respond();
    server.respond();
    await vi.advanceTimersByTimeAsync(100);
    server.respond();

    expect(await Promise.all(tabs)).toEqual([{ access: 'access-2' }, { access: 'access-3' }]);
    expect(server.state).toMatchObject({ requests: 3, rejected: 1 });
  });

  it('signs in all of six tabs that lose every race together', async () => {
    const server = createServer();
    const tabs = Promise.all(Array.from({ length: 6 }, () => refreshAcrossTabs(server.refresh)));

    for (const delayMs of [0, 100, 300, 900, 1800, 3000]) {
      await vi.advanceTimersByTimeAsync(delayMs);
      while (server.pending()) server.respond();
    }

    expect(await tabs).toHaveLength(6);
  });

  it('gives up after a few lost races and passes other failures on at once', async () => {
    const lost = vi.fn().mockRejectedValue(Object.assign(new Error('taken'), { status: 409 }));
    const result = expect(refreshAcrossTabs(lost)).rejects.toMatchObject({ status: 409 });
    await vi.advanceTimersByTimeAsync(6_100);
    await result;
    expect(lost).toHaveBeenCalledTimes(6);

    setLocks(createLockManager());
    const invalid = vi.fn().mockRejectedValue(Object.assign(new Error('invalid'), { status: 401 }));
    await expect(refreshAcrossTabs(invalid)).rejects.toMatchObject({ status: 401 });
    expect(invalid).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for a tab that never releases the lock', async () => {
    setLocks(createLockManager());
    void refreshAcrossTabs(() => new Promise(() => undefined));
    const refresh = vi.fn().mockResolvedValue({ access: 'access-2' });
    const waiting = refreshAcrossTabs(refresh);

    await vi.advanceTimersByTimeAsync(9_999);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting).toEqual({ access: 'access-2' });
  });
});
