import { useEffect, useRef, useState } from 'react';
import { captureFrontendException } from '../lib/telemetry';

interface ReportRequest<T> {
  /** Everything that identifies the request. Null means there is nothing to load. */
  key: string | null;
  load: (signal: AbortSignal) => Promise<T>;
  fallbackError: string;
  /** Sent with a failure report. */
  context: Record<string, unknown>;
}

/**
 * Loads one report. A response is only returned for the key that requested it, so a filter change
 * never shows old numbers, even for one render. Changing the key or leaving the page aborts the request.
 */
export function useReportRequest<T>({ key, load, fallbackError, context }: ReportRequest<T>) {
  const [result, setResult] = useState<{ key: string; response: T | null; error: string | null } | null>(null);
  const latest = useRef({ load, fallbackError, context });
  latest.current = { load, fallbackError, context };

  useEffect(() => {
    setResult(null);
    if (key === null) return undefined;

    const controller = new AbortController();
    const request = latest.current;

    async function run(requestKey: string) {
      try {
        const response = await request.load(controller.signal);
        if (!controller.signal.aborted) setResult({ key: requestKey, response, error: null });
      } catch (error) {
        if (controller.signal.aborted) return;
        captureFrontendException(error, request.context);
        setResult({ key: requestKey, response: null, error: error instanceof Error ? error.message : request.fallbackError });
      }
    }

    void run(key);
    return () => controller.abort();
  }, [key]);

  const current = key !== null && result?.key === key ? result : null;
  return {
    error: current?.error ?? null,
    loading: key !== null && !current,
    response: current?.response ?? null,
  };
}
