import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReportRequest } from './useReportRequest';

const { captureFrontendExceptionMock } = vi.hoisted(() => ({ captureFrontendExceptionMock: vi.fn() }));
vi.mock('../lib/telemetry', () => ({ captureFrontendException: captureFrontendExceptionMock }));

function setup(initialKey: string | null) {
  const requests: Array<{ key: string; signal: AbortSignal; resolve: (value: string) => void; reject: (error: unknown) => void }> = [];
  const loadings: Array<{ key: string | null; response: string | null }> = [];
  const hook = renderHook(({ key }: { key: string | null }) => {
    const state = useReportRequest<string>({
      key,
      load: (signal) => new Promise((resolve, reject) => { requests.push({ key: key!, signal, resolve, reject }); }),
      fallbackError: 'Unavailable',
      context: { area: 'test', key },
    });
    loadings.push({ key, response: state.response });
    return state;
  }, { initialProps: { key: initialKey } });
  return { ...hook, requests, loadings };
}

describe('useReportRequest', () => {
  beforeEach(() => vi.clearAllMocks());

  it('aborts the replaced request, ignores its answer and never renders it under the new key', async () => {
    const { requests, rerender, result, loadings } = setup('a');
    await act(async () => requests[0].resolve('answer a'));
    expect(result.current).toEqual({ error: null, loading: false, response: 'answer a' });

    rerender({ key: 'b' });
    rerender({ key: 'c' });
    expect(requests.map(({ signal }) => signal.aborted)).toEqual([true, true, false]);

    await act(async () => requests[2].resolve('answer c'));
    await act(async () => requests[1].resolve('answer b'));
    expect(result.current.response).toBe('answer c');
    expect(loadings.filter(({ key, response }) => response && response !== `answer ${key}`)).toEqual([]);
  });

  it('aborts on unmount and does not report the abort as a failure', async () => {
    const { requests, unmount } = setup('a');
    unmount();
    expect(requests[0].signal.aborted).toBe(true);
    await act(async () => requests[0].reject(new DOMException('Aborted', 'AbortError')));
    expect(captureFrontendExceptionMock).not.toHaveBeenCalled();
  });

  it('reports a failure once and loads again under a new key', async () => {
    const { requests, rerender, result } = setup('a');
    await act(async () => requests[0].reject('down'));
    expect(result.current).toEqual({ error: 'Unavailable', loading: false, response: null });
    expect(captureFrontendExceptionMock).toHaveBeenCalledExactlyOnceWith('down', { area: 'test', key: 'a' });

    rerender({ key: 'b' });
    expect(result.current).toEqual({ error: null, loading: true, response: null });
    await waitFor(() => expect(requests).toHaveLength(2));
  });

  it('does nothing without a key', () => {
    const { requests, result } = setup(null);
    expect(requests).toEqual([]);
    expect(result.current).toEqual({ error: null, loading: false, response: null });
  });
});
