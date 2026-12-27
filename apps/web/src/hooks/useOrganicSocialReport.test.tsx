import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useOrganicSocialReport } from './useOrganicSocialReport';
import type { OrganicSocialReportResponse } from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getOrganicSocialReport: vi.fn(),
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

function buildOrganicReport(postsPublished: number): OrganicSocialReportResponse {
  return {
    dateFrom: '2026-04-01',
    dateTo: '2026-04-07',
    providers: ['x'],
    rows: [],
    totals: {
      postsPublished,
      repliesSent: 0,
      repliesReceived: 0,
      followerDelta: 0,
      followerCountEndOfPeriod: null,
      impressions: 0,
      views: 0,
      profileViews: 0,
      reach: 0,
      engagements: 0,
    },
  };
}

describe('useOrganicSocialReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reloads and clears stale organic social data when the workspace changes', async () => {
    const workspaceA = deferred<OrganicSocialReportResponse>();
    const workspaceB = deferred<OrganicSocialReportResponse>();
    adPulseApiMock.getOrganicSocialReport
      .mockReturnValueOnce(workspaceA.promise)
      .mockReturnValueOnce(workspaceB.promise);

    const { result, rerender } = renderHook(
      ({ workspaceId }) => useOrganicSocialReport({
        enabled: true,
        endDate: '2026-04-07',
        providers: ['x'],
        sourceIds: ['x-account-1'],
        startDate: '2026-04-01',
        token: 'token-1',
        workspaceId,
      }),
      { initialProps: { workspaceId: 'workspace-a' } },
    );

    await act(async () => {
      workspaceA.resolve(buildOrganicReport(3));
      await workspaceA.promise;
    });

    await waitFor(() => expect(result.current.response?.totals.postsPublished).toBe(3));

    rerender({ workspaceId: 'workspace-b' });

    expect(result.current.response).toBeNull();
    expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenCalledTimes(2);
    expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenNthCalledWith(1, 'token-1', {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-07',
      providers: ['x'],
      sourceIds: ['x-account-1'],
    }, 'workspace-a', expect.any(AbortSignal));
    expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenNthCalledWith(2, 'token-1', {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-07',
      providers: ['x'],
      sourceIds: ['x-account-1'],
    }, 'workspace-b', expect.any(AbortSignal));

    await act(async () => {
      workspaceB.resolve(buildOrganicReport(8));
      await workspaceB.promise;
    });

    await waitFor(() => expect(result.current.response?.totals.postsPublished).toBe(8));
  });

  it('surfaces report load failures and records request context', async () => {
    const loadError = new Error('Organic social unavailable');
    adPulseApiMock.getOrganicSocialReport.mockRejectedValueOnce(loadError);

    const { result } = renderHook(() => useOrganicSocialReport({
      endDate: '2026-04-07',
      providers: ['threads', 'instagram'],
      sourceIds: ['ig-1'],
      startDate: '2026-04-01',
      token: 'token-1',
      workspaceId: 'workspace-1',
    }));

    await waitFor(() => expect(result.current.error).toBe('Organic social unavailable'));

    expect(result.current.response).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(loadError, {
      area: 'organic_social_report',
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      providers: ['threads', 'instagram'],
      sourceIds: ['ig-1'],
      workspaceId: 'workspace-1',
    });
  });
});
