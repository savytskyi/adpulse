import { createHash } from 'node:crypto';
import { logger } from './logger';
import { areProviderLimitsShared, claimSharedPermit, shareProviderPause } from './providerPermits';

/**
 * Limits for outbound provider calls. In production all replicas share them through PostgreSQL
 * (providerPermits.ts); this file keeps the queue of one process. See docs/provider-sync-coverage.md.
 */
export const providerNames = [
  'meta', 'google', 'youtube', 'linkedin', 'tiktok', 'reddit', 'threads', 'x', 'slack', 'discord',
  'shopify', 'paddle', 'wayforpay', 'apple', 'appsflyer', 'frankfurter', 'ahrefs', 'other',
] as const;
export type ProviderName = typeof providerNames[number];

const DEFAULT_PROVIDER_CONCURRENCY = 8;
const DEFAULT_WORKSPACE_CONCURRENCY = 4;
const DEFAULT_COOLDOWN_MS = 1_000;
const META_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 15 * 60_000;
/** A longer pause is reported to the caller instead of being held open. */
const MAX_COOLDOWN_WAIT_MS = 30_000;

const hostSuffixes: Array<[string, ProviderName]> = [
  ['graph.facebook.com', 'meta'], ['graph.instagram.com', 'meta'], ['graph.threads.net', 'threads'],
  ['youtubeanalytics.googleapis.com', 'youtube'], ['www.googleapis.com', 'youtube'], ['googleapis.com', 'google'],
  ['linkedin.com', 'linkedin'], ['tiktok.com', 'tiktok'], ['reddit.com', 'reddit'], ['api.x.com', 'x'],
  ['slack.com', 'slack'], ['discord.com', 'discord'], ['myshopify.com', 'shopify'], ['paddle.com', 'paddle'],
  ['wayforpay.com', 'wayforpay'], ['apple.com', 'apple'], ['appsflyer.com', 'appsflyer'],
  ['frankfurter.dev', 'frankfurter'], ['ahrefs.com', 'ahrefs'],
];

type Target = { provider: ProviderName; bucket: string };

export function resolveProviderTarget(url: string): Target {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    // An invalid URL still fails in the HTTP client, with its own error.
  }
  const provider = hostSuffixes.find(([suffix]) => host === suffix || host.endsWith(`.${suffix}`))?.[1] || 'other';
  // Each shop and each unlisted host is its own service, so they do not share a budget.
  return { provider, bucket: provider === 'shopify' || provider === 'other' ? `${provider}:${host}` : provider };
}

function readLimit(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function providerConcurrency(provider: ProviderName) {
  return readLimit(`ADPULSE_PROVIDER_CONCURRENCY_${provider.toUpperCase()}`,
    readLimit('ADPULSE_PROVIDER_CONCURRENCY', DEFAULT_PROVIDER_CONCURRENCY));
}

export function workspaceProviderConcurrency() {
  return readLimit('ADPULSE_PROVIDER_WORKSPACE_CONCURRENCY', DEFAULT_WORKSPACE_CONCURRENCY);
}

/** Shaped like a 429 from the provider, so existing error handling treats it as one. */
export class ProviderThrottledError extends Error {
  readonly isAxiosError = true;
  readonly response: { status: 429; headers: Record<string, string>; data: null };

  constructor(readonly provider: ProviderName, readonly retryAfterMs: number) {
    super('The provider asked for a pause before more requests');
    this.name = 'ProviderThrottledError';
    this.response = { status: 429, headers: { 'retry-after': String(Math.ceil(retryAfterMs / 1000)) }, data: null };
  }
}

type Waiter = { workspace: string; grant: () => void };
type Bucket = { active: number; byWorkspace: Map<string, number>; waiting: Waiter[] };

const buckets = new Map<string, Bucket>();
const cooldowns = new Map<string, number>();

const emptyStats = () => ({ started: 0, deduplicated: 0, queued: 0, rejectedByCooldown: 0, throttled: 0, active: 0, peakActive: 0 });
let stats = emptyStats();

export function getProviderRequestStats() {
  return { ...stats };
}

/** For tests and measurements. Running requests keep their permits. */
export function resetProviderThrottle() {
  cooldowns.clear();
  stats = { ...emptyStats(), active: stats.active };
}

function admitWaiting(key: string, bucket: Bucket, provider: ProviderName) {
  while (bucket.waiting.length && bucket.active < providerConcurrency(provider)) {
    const limit = workspaceProviderConcurrency();
    // The workspace with the fewest running requests goes first; arrival order breaks a tie.
    let next = -1;
    let fewest = limit;
    bucket.waiting.forEach((waiter, index) => {
      const running = bucket.byWorkspace.get(waiter.workspace) || 0;
      if (running < fewest) {
        fewest = running;
        next = index;
      }
    });
    if (next < 0) return;
    const [waiter] = bucket.waiting.splice(next, 1);
    bucket.active += 1;
    bucket.byWorkspace.set(waiter!.workspace, fewest + 1);
    waiter!.grant();
  }
  if (bucket.active === 0 && bucket.waiting.length === 0) buckets.delete(key);
}

/** Resolves with a release function. An aborted wait leaves the queue without ever holding a permit. */
function acquireLocalPermit({ provider, bucket: key }: Target, workspaceId: string | undefined, signal: AbortSignal) {
  signal.throwIfAborted();
  const workspace = workspaceId || '';
  const bucket: Bucket = buckets.get(key) || { active: 0, byWorkspace: new Map(), waiting: [] };
  buckets.set(key, bucket);

  return new Promise<() => void>((resolve, reject) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      stats.active -= 1;
      bucket.active -= 1;
      const running = (bucket.byWorkspace.get(workspace) || 1) - 1;
      if (running) bucket.byWorkspace.set(workspace, running);
      else bucket.byWorkspace.delete(workspace);
      admitWaiting(key, bucket, provider);
    };
    const waiter: Waiter = {
      workspace,
      grant: () => {
        signal.removeEventListener('abort', onAbort);
        stats.active += 1;
        stats.peakActive = Math.max(stats.peakActive, stats.active);
        resolve(release);
      },
    };
    function onAbort() {
      const index = bucket.waiting.indexOf(waiter);
      if (index < 0) return;
      bucket.waiting.splice(index, 1);
      if (bucket.active === 0 && bucket.waiting.length === 0) buckets.delete(key);
      reject(signal.reason);
    }
    signal.addEventListener('abort', onAbort, { once: true });
    bucket.waiting.push(waiter);
    admitWaiting(key, bucket, provider);
    if (bucket.waiting.includes(waiter)) stats.queued += 1;
  });
}

/** Longer than any request, so only a process that died leaves a permit to expire. */
const permitMarginMs = 15_000;

async function acquirePermit(target: Target, workspaceId: string | undefined, signal: AbortSignal, requestMs: number, pauseKeys: string[]) {
  const releaseLocal = await acquireLocalPermit(target, workspaceId, signal);
  if (!areProviderLimitsShared()) return releaseLocal;
  try {
    const permit = await claimSharedPermit({
      bucket: target.bucket, workspaceId: workspaceId || '', bucketLimit: providerConcurrency(target.provider),
      workspaceLimit: workspaceProviderConcurrency(), ttlMs: requestMs + permitMarginMs, pauseKeys,
    }, signal);
    if ('pausedMs' in permit) {
      // Another replica was told to wait. Remember it here too.
      cooldowns.set(cooldownKey(target.bucket, workspaceId || ''), Date.now() + permit.pausedMs);
      releaseLocal();
      return null;
    }
    // The shared place is free before the next local request asks for it.
    return () => void permit.release().then(releaseLocal);
  } catch (error) {
    releaseLocal();
    throw error;
  }
}

/** For writes: they do not wait for a pause to end. */
export async function acquireProviderPermit(target: Target, workspaceId: string | undefined, signal: AbortSignal, requestMs: number) {
  return (await acquirePermit(target, workspaceId, signal, requestMs, []))!;
}

const cooldownKey = (bucket: string, workspaceId?: string) => workspaceId === undefined ? bucket : `${bucket}|${workspaceId}`;

function remainingCooldownMs(target: Target, workspaceId: string | undefined) {
  const now = Date.now();
  let remaining = 0;
  for (const key of [cooldownKey(target.bucket), cooldownKey(target.bucket, workspaceId || '')]) {
    const until = cooldowns.get(key);
    if (until === undefined) continue;
    if (until <= now) cooldowns.delete(key);
    else remaining = Math.max(remaining, until - now);
  }
  return remaining;
}

/** Waits out a short pause. A long one fails at once, so the caller can retry later and hold nothing open. */
async function awaitProviderCooldown(target: Target, workspaceId: string | undefined, signal: AbortSignal) {
  for (let remaining = remainingCooldownMs(target, workspaceId); remaining > 0; remaining = remainingCooldownMs(target, workspaceId)) {
    if (remaining > MAX_COOLDOWN_WAIT_MS) {
      stats.rejectedByCooldown += 1;
      throw new ProviderThrottledError(target.provider, remaining);
    }
    await waitFor(remaining, signal);
  }
}

/** A pause can start while a read waits for its turn, so it is checked again before the read is sent. */
export async function acquireProviderReadPermit(target: Target, workspaceId: string | undefined, signal: AbortSignal, requestMs: number) {
  const pauseKeys = [cooldownKey(target.bucket), cooldownKey(target.bucket, workspaceId || '')];
  for (;;) {
    await awaitProviderCooldown(target, workspaceId, signal);
    const release = await acquirePermit(target, workspaceId, signal, requestMs, pauseKeys);
    if (!release) continue;
    if (remainingCooldownMs(target, workspaceId) === 0) return release;
    release();
  }
}

export function parseRetryAfterMs(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return NaN;
  return /^\d+(?:\.\d+)?$/.test(String(value)) ? Number(value) * 1000 : Date.parse(String(value)) - Date.now();
}

export function waitFor(milliseconds: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, milliseconds);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Remembers a throttle answer, so requests that are already queued do not repeat it. */
export function recordProviderThrottle(target: Target, workspaceId: string | undefined, error: unknown) {
  const response = (error as { response?: { status?: unknown; headers?: Record<string, unknown>; data?: { error?: { type?: unknown; code?: unknown } } } } | null)?.response;
  const metaCode = target.provider === 'meta' && response?.data?.error?.type === 'OAuthException'
    ? Number(response.data.error.code) : 0;
  const isMetaThrottle = [4, 17, 32, 613].includes(metaCode);
  if (response?.status !== 429 && !isMetaThrottle) return;

  const suggested = parseRetryAfterMs(response?.headers?.['retry-after']);
  const pauseMs = Math.min(MAX_COOLDOWN_MS, suggested > 0 ? suggested : isMetaThrottle ? META_COOLDOWN_MS : DEFAULT_COOLDOWN_MS);
  // Meta code 4 is the limit of the whole app. The others belong to the caller's own account or token.
  const key = metaCode === 4 ? cooldownKey(target.bucket) : cooldownKey(target.bucket, workspaceId || '');
  cooldowns.set(key, Math.max(cooldowns.get(key) || 0, Date.now() + pauseMs));
  stats.throttled += 1;
  if (areProviderLimitsShared()) void shareProviderPause(key, pauseMs);
  logger.warn('provider_throttled', { provider: target.provider, errorCode: 'rate_limited', retryAfterMs: Math.round(pauseMs) });
}

type SharedRequest = { promise: Promise<unknown>; controller: AbortController; subscribers: number };
const inFlight = new Map<string, SharedRequest>();

function stable(value: unknown): unknown {
  if (value instanceof URLSearchParams) return value.toString();
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])]);
  }
  return value;
}

/** Credentials are part of the identity, so a response never crosses to a caller with another token. */
export function providerRequestKey(parts: { method: string; url: string; workspaceId?: string; headers?: unknown; params?: unknown; body?: unknown }) {
  return createHash('sha256').update(JSON.stringify(stable(parts)) || '').digest('hex');
}

/**
 * Joins an identical read that is still running. It keeps no result afterwards. The read is cancelled
 * only when every caller has gone.
 */
export function shareProviderRequest<T>(key: string, signal: AbortSignal | undefined, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  let shared = inFlight.get(key);
  if (shared) {
    stats.deduplicated += 1;
  } else {
    const controller = new AbortController();
    const created: SharedRequest = { controller, subscribers: 0, promise: Promise.resolve() };
    created.promise = start(controller.signal).finally(() => {
      if (inFlight.get(key) === created) inFlight.delete(key);
    });
    // Each caller handles its own copy of a failure.
    created.promise.catch(() => undefined);
    inFlight.set(key, created);
    shared = created;
  }

  const joined = shared;
  joined.subscribers += 1;
  return new Promise<T>((resolve, reject) => {
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      signal?.removeEventListener('abort', onAbort);
      joined.subscribers -= 1;
    };
    function onAbort() {
      leave();
      if (joined.subscribers === 0) {
        // A new caller must not join a read that is being cancelled.
        if (inFlight.get(key) === joined) inFlight.delete(key);
        joined.controller.abort(signal!.reason);
      }
      reject(signal!.reason);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    joined.promise.then((value) => { leave(); resolve(value as T); }, (error) => { leave(); reject(error); });
  });
}

export function countProviderRequest() {
  stats.started += 1;
}
