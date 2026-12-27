import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MobileAttributionReportResponse, PaymentsReportResponse, TelegramReportResponse } from '../lib/types';
import { useMobileAttributionReport } from './useMobileAttributionReport';
import { usePaymentsReport } from './usePaymentsReport';
import { useTelegramTrackingReport } from './useTelegramTrackingReport';

const { adPulseApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getMobileAttributionReport: vi.fn(),
    getPaymentsReport: vi.fn(),
    getTelegramTrackingReport: vi.fn(),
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

function buildPaymentsResponse(overrides: Partial<PaymentsReportResponse> = {}): PaymentsReportResponse {
  return {
    startDate: '2026-04-01',
    endDate: '2026-04-14',
    currency: 'USD',
    summary: {
      grossReceived: 120,
      refunds: 0,
      netReceived: 120,
      paymentCount: 3,
      uniquePayerCount: 2,
      refundCount: 0,
    },
    points: [],
    providerBreakdown: [],
    sourceBreakdown: [],
    insights: [],
    comparison: null,
    ...overrides,
  } as PaymentsReportResponse;
}

function buildMobileAttributionResponse(overrides: Partial<MobileAttributionReportResponse> = {}): MobileAttributionReportResponse {
  return {
    startDate: '2026-04-01',
    endDate: '2026-04-14',
    currency: 'USD',
    summary: {
      installs: 42,
      cpi: 2.5,
      appRevenue: 180,
      installToPurchaseRate: 0.12,
      roas: 1.7,
      directMatchedInstalls: 30,
      weakMatchedInstalls: 8,
      unmatchedInstalls: 4,
    },
    timeline: [],
    campaigns: [],
    mediaSources: [],
    cohorts: [],
    insights: [],
    ...overrides,
  };
}

function buildTelegramResponse(overrides: Partial<TelegramReportResponse> = {}): TelegramReportResponse {
  return {
    dateFrom: '2026-04-01',
    dateTo: '2026-04-14',
    currency: 'USD',
    summary: {
      newUsers: 18,
      newChannelSubscribers: 12,
      newBotUsers: 6,
      memberCountDelta: 10,
    },
    points: [],
    series: [],
    filters: {
      chats: [],
      sources: [],
      adPlatforms: [],
    },
    ...overrides,
  };
}

describe('report fetch hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('surfaces payment report failures with request context and clears stale data', async () => {
    const initialResponse = buildPaymentsResponse();
    adPulseApiMock.getPaymentsReport.mockResolvedValueOnce(initialResponse);
    const initialProps = {
      endDate: '2026-04-14',
      paymentProviders: ['stripe'],
      startDate: '2026-04-01',
      token: 'token-1',
      workspaceId: 'workspace-1',
    };
    const { result, rerender } = renderHook((props: typeof initialProps) => usePaymentsReport(props), {
      initialProps,
    });

    await waitFor(() => expect(result.current.response).toBe(initialResponse));

    adPulseApiMock.getPaymentsReport.mockRejectedValueOnce(new Error('Gateway offline'));
    rerender({
      ...initialProps,
      endDate: '2026-04-15',
      paymentProviders: ['stripe', 'shopify'],
    });

    await waitFor(() => expect(result.current.error).toBe('Gateway offline'));
    expect(result.current.response).toBeNull();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), {
      area: 'payments_report',
      startDate: '2026-04-01',
      endDate: '2026-04-15',
      paymentProviders: ['stripe', 'shopify'],
      workspaceId: 'workspace-1',
    });
  });

  it('ignores stale payment report rejections after a newer request has won', async () => {
    const staleRequest = deferred<PaymentsReportResponse>();
    const freshRequest = deferred<PaymentsReportResponse>();
    const freshResponse = buildPaymentsResponse({ endDate: '2026-04-15' });
    adPulseApiMock.getPaymentsReport
      .mockReturnValueOnce(staleRequest.promise)
      .mockReturnValueOnce(freshRequest.promise);
    const initialProps = {
      endDate: '2026-04-14',
      paymentProviders: ['stripe'],
      startDate: '2026-04-01',
      token: 'token-1',
      workspaceId: 'workspace-1',
    };
    const { result, rerender } = renderHook((props: typeof initialProps) => usePaymentsReport(props), {
      initialProps,
    });

    rerender({ ...initialProps, endDate: '2026-04-15' });
    await act(async () => {
      freshRequest.resolve(freshResponse);
      await freshRequest.promise;
    });

    await waitFor(() => expect(result.current.response).toBe(freshResponse));

    await act(async () => {
      staleRequest.reject(new Error('stale gateway timeout'));
      await staleRequest.promise.catch(() => undefined);
    });

    expect(result.current.response).toBe(freshResponse);
    expect(result.current.error).toBeNull();
    expect(captureFrontendExceptionMock).not.toHaveBeenCalled();
  });

  it('surfaces mobile attribution failures with the selected attribution filters', async () => {
    adPulseApiMock.getMobileAttributionReport.mockRejectedValueOnce(new Error('AppsFlyer unavailable'));
    const { result } = renderHook(() => useMobileAttributionReport({
      appIds: ['ios-app'],
      campaignIds: ['campaign-1'],
      endDate: '2026-04-14',
      maxRetentionDay: 14,
      mediaSources: ['facebook_ads'],
      providers: ['appsflyer'],
      startDate: '2026-04-01',
      token: 'token-1',
      workspaceId: 'workspace-1',
    }));

    await waitFor(() => expect(result.current.error).toBe('AppsFlyer unavailable'));

    expect(adPulseApiMock.getMobileAttributionReport).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-01',
      endDate: '2026-04-14',
      providers: ['appsflyer'],
      appIds: ['ios-app'],
      mediaSources: ['facebook_ads'],
      campaignIds: ['campaign-1'],
      maxRetentionDay: 14,
    }, 'workspace-1', expect.any(AbortSignal));
    expect(result.current.response).toBeNull();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), {
      area: 'mobile_attribution_report',
      startDate: '2026-04-01',
      endDate: '2026-04-14',
      providers: ['appsflyer'],
      appIds: ['ios-app'],
      mediaSources: ['facebook_ads'],
      campaignIds: ['campaign-1'],
      maxRetentionDay: 14,
      workspaceId: 'workspace-1',
    });
  });

  it('clears mobile attribution state and skips the API when the date range is invalid', async () => {
    adPulseApiMock.getMobileAttributionReport.mockResolvedValueOnce(buildMobileAttributionResponse());
    const initialProps = {
      appIds: ['ios-app'],
      campaignIds: ['campaign-1'],
      endDate: '2026-04-14',
      maxRetentionDay: 7,
      mediaSources: ['facebook_ads'],
      providers: ['appsflyer'],
      startDate: '2026-04-01',
      token: 'token-1',
      workspaceId: 'workspace-1',
    };
    const { result, rerender } = renderHook((props: typeof initialProps) => useMobileAttributionReport(props), {
      initialProps,
    });

    await waitFor(() => expect(result.current.response).not.toBeNull());
    rerender({ ...initialProps, endDate: '' });

    await waitFor(() => expect(result.current.response).toBeNull());
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(adPulseApiMock.getMobileAttributionReport).toHaveBeenCalledTimes(1);
  });

  it('surfaces Telegram tracking failures with request context and the fallback message for non-Error failures', async () => {
    adPulseApiMock.getTelegramTrackingReport.mockRejectedValueOnce('telegram timeout');
    const { result } = renderHook(() => useTelegramTrackingReport({
      adPlatforms: ['google'],
      aggregateChats: true,
      chatConnectionIds: ['chat-1'],
      endDate: '2026-04-14',
      sources: ['newsletter'],
      startDate: '2026-04-01',
      token: 'token-1',
      workspaceId: 'workspace-1',
    }));

    await waitFor(() => expect(result.current.error).toBe('Unable to load Telegram tracking report'));

    expect(adPulseApiMock.getTelegramTrackingReport).toHaveBeenCalledWith('token-1', {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-14',
      chatConnectionIds: ['chat-1'],
      sources: ['newsletter'],
      adPlatforms: ['google'],
      aggregateChats: true,
    }, 'workspace-1', expect.any(AbortSignal));
    expect(result.current.response).toBeNull();
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('telegram timeout', {
      area: 'telegram_tracking_report',
      startDate: '2026-04-01',
      endDate: '2026-04-14',
      chatConnectionIds: ['chat-1'],
      sources: ['newsletter'],
      adPlatforms: ['google'],
      aggregateChats: true,
      workspaceId: 'workspace-1',
    });
  });

  it('does not refetch Telegram tracking when equivalent filter arrays are recreated', async () => {
    const response = buildTelegramResponse();
    adPulseApiMock.getTelegramTrackingReport.mockResolvedValue(response);
    const initialProps = {
      adPlatforms: ['google'],
      aggregateChats: false,
      chatConnectionIds: ['chat-1'],
      endDate: '2026-04-14',
      sources: ['newsletter'],
      startDate: '2026-04-01',
      token: 'token-1',
      workspaceId: 'workspace-1',
    };
    const { result, rerender } = renderHook((props: typeof initialProps) => useTelegramTrackingReport(props), {
      initialProps,
    });

    await waitFor(() => expect(result.current.response).toBe(response));
    rerender({
      ...initialProps,
      adPlatforms: ['google'],
      chatConnectionIds: ['chat-1'],
      sources: ['newsletter'],
    });

    expect(adPulseApiMock.getTelegramTrackingReport).toHaveBeenCalledTimes(1);
  });
});
