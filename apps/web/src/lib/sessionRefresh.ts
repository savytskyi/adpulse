import type { AuthTokensResponse } from './types';

const REFRESH_LOCK_NAME = 'ad-pulse-session-refresh';
/** A tab that hangs must not keep the others signed out. The server still lets only one rotation win. */
const REFRESH_LOCK_WAIT_MS = 10_000;
// Without browser locks, each round of tabs has one winner, so the last of N tabs needs N attempts.
const PARALLEL_REFRESH_RETRY_DELAYS_MS = [100, 300, 900, 1800, 3000];

function getStatus(error: unknown) {
  return error && typeof error === 'object' ? Reflect.get(error, 'status') : null;
}

const wait = (delayMs: number) => new Promise<void>((resolve) => { setTimeout(resolve, delayMs); });

/** The server answers 409 when another request has just exchanged the same cookie for a new one. */
async function refreshUntilSettled(refresh: () => Promise<AuthTokensResponse | null>) {
  for (const delayMs of PARALLEL_REFRESH_RETRY_DELAYS_MS) {
    try {
      return await refresh();
    } catch (error) {
      if (getStatus(error) !== 409) throw error;
      // Tabs that lost together must not all return at the same moment.
      await wait(delayMs * (1 + Math.random()));
    }
  }

  return refresh();
}

/**
 * All tabs share one refresh cookie, and each refresh replaces it. The lock makes the tabs take turns, so
 * each of them sends the cookie that the previous one received. No token leaves its own tab.
 */
export async function refreshAcrossTabs(refresh: () => Promise<AuthTokensResponse | null>) {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return refreshUntilSettled(refresh);

  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), REFRESH_LOCK_WAIT_MS);
  let hasLock = false;

  try {
    return await locks.request(REFRESH_LOCK_NAME, { signal: waiting.signal }, () => {
      hasLock = true;
      clearTimeout(timer);
      return refreshUntilSettled(refresh);
    });
  } catch (error) {
    if (hasLock) throw error;
    return await refreshUntilSettled(refresh);
  } finally {
    clearTimeout(timer);
  }
}
