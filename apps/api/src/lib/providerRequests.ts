import { AsyncLocalStorage } from 'node:async_hooks';
import axios, { type AxiosRequestConfig } from 'axios';
import {
  acquireProviderPermit, acquireProviderReadPermit, countProviderRequest, parseRetryAfterMs, providerRequestKey,
  recordProviderThrottle, resolveProviderTarget, shareProviderRequest, waitFor,
} from './providerThrottle';

type ProviderScope = { signal?: AbortSignal; workspaceId?: string };

const requestScope = new AsyncLocalStorage<ProviderScope>();
const requestTimeoutMs = 15_000;
const maxRetryDelayMs = 30_000;

export function withProviderSignal<T>(signal: AbortSignal | undefined, operation: () => T): T {
  return signal ? requestScope.run({ ...requestScope.getStore(), signal }, operation) : operation();
}

/** Names the workspace that pays for the requests inside, so one workspace cannot use a provider's whole budget. */
export function withProviderWorkspace<T>(workspaceId: string, operation: () => T): T {
  return requestScope.run({ ...requestScope.getStore(), workspaceId }, operation);
}

export function getProviderSignal() {
  return requestScope.getStore()?.signal;
}

/**
 * Runs related reads a few at a time and returns results in order. The first failure cancels the reads
 * that are still running, because their results can no longer be used.
 */
export async function mapProviderReads<T, R>(items: readonly T[], limit: number, read: (item: T) => Promise<R>): Promise<R[]> {
  const controller = new AbortController();
  const parent = getProviderSignal();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const results = new Array<R>(items.length);
  let next = 0;
  let failure: { error: unknown } | undefined;
  await withProviderSignal(signal, () => Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failure && next < items.length) {
      const index = next++;
      try {
        signal.throwIfAborted();
        results[index] = await read(items[index] as T);
      } catch (error) {
        failure ??= { error };
        controller.abort(error);
      }
    }
  })));
  if (failure) throw failure.error;
  return results;
}

export async function awaitProviderRequest<T>(signal: AbortSignal, operation: () => PromiseLike<T>): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve().then(() => {
      signal.throwIfAborted();
      return operation();
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

type Transport<T> = (config: AxiosRequestConfig) => Promise<T>;
const shareableConfigKeys = new Set(['headers', 'params', 'timeout', 'signal', 'maxRedirects']);
// These POST endpoints only read. Every other POST may have an effect and is always sent.
const readOnlyPosts = [
  /^https:\/\/googleads\.googleapis\.com\/[^?]+\/googleAds:searchStream$/,
  /^https:\/\/business-api\.tiktok\.com\/open_api\/[^/]+\/report\/integrated\/get\/$/,
  /^https:\/\/ads-api\.reddit\.com\/api\/v3\/ad_accounts\/[^/?]+\/reports(?:\?.*)?$/,
];

function request<T>(method: 'get' | 'post' | 'delete', url: string, transport: Transport<T>, config?: AxiosRequestConfig, body?: unknown) {
  const timeout = config?.timeout && config.timeout > 0 ? config.timeout : requestTimeoutMs;
  const parents = [getProviderSignal(), config?.signal].filter((signal): signal is AbortSignal => signal instanceof AbortSignal);
  const parent = parents.length ? AbortSignal.any(parents) : undefined;
  const workspaceId = requestScope.getStore()?.workspaceId;
  const target = resolveProviderTarget(url);
  const isRead = method === 'get' || (method === 'post' && readOnlyPosts.some((pattern) => pattern.test(url)));

  const send = async (signal: AbortSignal) => {
    // Only reads wait for a pause to end. A write is sent or fails under its own caller's rules.
    const release = await (isRead ? acquireProviderReadPermit : acquireProviderPermit)(target, workspaceId, signal, timeout);
    try {
      // The deadline covers the provider's answer, not the wait for a turn.
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
      countProviderRequest();
      return await awaitProviderRequest(deadline, () => transport({ ...config, signal: deadline, timeout, maxRedirects: 0 }));
    } catch (error) {
      recordProviderThrottle(target, workspaceId, error);
      throw error;
    } finally {
      release();
    }
  };

  if (!isRead || Object.keys(config || {}).some((key) => !shareableConfigKeys.has(key))) {
    return send(parent ?? new AbortController().signal);
  }
  const key = providerRequestKey({ method, url, workspaceId, headers: config?.headers, params: config?.params, body });
  return shareProviderRequest(key, parent, send);
}

function createProviderAxios<DefaultResponse>() {
  return {
    get: async <T = DefaultResponse>(url: string, config?: AxiosRequestConfig) =>
      request('get', url, (options) => axios.get<T>(url, options), config),
    post: async <T = DefaultResponse>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
      request('post', url, (options) => axios.post<T>(url, data, options), config, data),
    delete: async <T = DefaultResponse>(url: string, config?: AxiosRequestConfig) =>
      request('delete', url, (options) => axios.delete<T>(url, options), config),
    isAxiosError: axios.isAxiosError,
  };
}

export const providerAxios = createProviderAxios<unknown>();

// Existing adapters can opt in to their previous response type while they still read unchecked fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- explicit compatibility type for existing adapters
type UncheckedProviderResponse = any;
export const legacyProviderAxios: ReturnType<typeof createProviderAxios<UncheckedProviderResponse>> = providerAxios;

export async function withProviderRetry<T>(operation: () => Promise<T>): Promise<T> {
  const signal = getProviderSignal();
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    try {
      const result = await operation();
      signal?.throwIfAborted();
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      const isTransportFailure = axios.isAxiosError(error) && status === undefined
        || error instanceof Error && error.name === 'TimeoutError';
      if (attempt === 2 || (!isTransportFailure && ![408, 429, 500, 502, 503, 504].includes(status ?? 0))) {
        throw error;
      }

      const retryAfter = axios.isAxiosError(error) ? error.response?.headers?.['retry-after'] : undefined;
      const retryAfterMs = parseRetryAfterMs(retryAfter);
      if (retryAfterMs > maxRetryDelayMs) throw error;
      const jitteredDelay = 250 * 2 ** attempt * (1 + Math.random());
      await waitFor(Math.max(jitteredDelay, Number.isFinite(retryAfterMs) ? retryAfterMs : 0), signal);
    }
  }
}
