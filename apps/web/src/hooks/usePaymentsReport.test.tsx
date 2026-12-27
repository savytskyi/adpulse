import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePaymentsReport } from './usePaymentsReport';
import type { PaymentsReportResponse } from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getPaymentsReport: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

function buildPaymentsReport(netReceived: number): PaymentsReportResponse {
  return {
    startDate: '2026-04-01',
    endDate: '2026-04-07',
    currency: 'USD',
    summary: {
      grossReceived: netReceived,
      refunds: 0,
      netReceived,
      paymentCount: 1,
      refundCount: 0,
    },
    points: [],
    providerBreakdown: [],
    sourceBreakdown: [],
    insights: [],
    comparison: null,
  } as PaymentsReportResponse;
}

describe('usePaymentsReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reloads and clears stale payment data when the workspace changes', async () => {
    const workspaceA = deferred<PaymentsReportResponse>();
    const workspaceB = deferred<PaymentsReportResponse>();
    adPulseApiMock.getPaymentsReport
      .mockReturnValueOnce(workspaceA.promise)
      .mockReturnValueOnce(workspaceB.promise);

    const { result, rerender } = renderHook(
      ({ workspaceId }) => usePaymentsReport({
        enabled: true,
        endDate: '2026-04-07',
        startDate: '2026-04-01',
        token: 'token-1',
        workspaceId,
      }),
      { initialProps: { workspaceId: 'workspace-a' } },
    );

    await act(async () => {
      workspaceA.resolve(buildPaymentsReport(100));
      await workspaceA.promise;
    });

    await waitFor(() => expect(result.current.response?.summary?.netReceived).toBe(100));

    rerender({ workspaceId: 'workspace-b' });

    expect(result.current.response).toBeNull();
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenCalledTimes(2);
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenNthCalledWith(1, 'token-1', expect.objectContaining({
      startDate: '2026-04-01',
      endDate: '2026-04-07',
    }), 'workspace-a', expect.any(AbortSignal));
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenNthCalledWith(2, 'token-1', expect.objectContaining({
      startDate: '2026-04-01',
      endDate: '2026-04-07',
    }), 'workspace-b', expect.any(AbortSignal));

    await act(async () => {
      workspaceB.resolve(buildPaymentsReport(250));
      await workspaceB.promise;
    });

    await waitFor(() => expect(result.current.response?.summary?.netReceived).toBe(250));
  });
});
