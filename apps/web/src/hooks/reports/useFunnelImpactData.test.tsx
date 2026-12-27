import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudienceGrowthVsSpendResponse, PaymentsReportResponse } from '../../lib/types';
import type { FunnelImpactFilters } from '../../services/reports/funnelImpactModels';
import { useFunnelImpactData } from './useFunnelImpactData';

const { adPulseApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getAudienceGrowthVsSpend: vi.fn(),
    getPaymentsReport: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
}));

function buildFilters(overrides: Partial<FunnelImpactFilters> = {}): FunnelImpactFilters {
  return {
    adAccountIds: ['account-1'],
    aggregateAudience: false,
    aggregateSpend: true,
    audienceMetric: 'growth',
    audienceProviders: ['instagram'],
    audienceScopeMode: 'custom',
    audienceSourceIds: ['audience-1'],
    campaignIds: ['account-1:campaign-1'],
    paymentProviders: ['stripe'],
    spendProviders: ['google_ads'],
    ...overrides,
  };
}

function buildSignalsResponse(): AudienceGrowthVsSpendResponse {
  return {
    dateFrom: '2026-04-01',
    dateTo: '2026-04-03',
    audienceMetric: 'growth',
    currency: 'EUR',
    series: [
      {
        key: 'spend_total',
        label: 'Ad spend',
        type: 'spend',
        data: [
          { date: '2026-04-01', value: 100 },
          { date: '2026-04-02', value: 0 },
          { date: '2026-04-03', value: 50 },
        ],
      },
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        data: [
          { date: '2026-04-01', value: 10, newAudience: 10, audienceLoss: 1, audienceGrowth: 9, audienceSize: 109 },
          { date: '2026-04-02', value: 0, newAudience: 0, audienceLoss: 2, audienceGrowth: -2, audienceSize: 107 },
          { date: '2026-04-03', value: 5, newAudience: 5, audienceLoss: 0, audienceGrowth: 5, audienceSize: 112 },
        ],
      },
    ],
    sources: {
      spend: [
        {
          selectionId: 'account-1',
          provider: 'google_ads',
          providerLabel: 'Google Ads',
          sourceId: 'account-1',
          sourceName: 'Search',
          campaigns: [
            {
              campaignSelectionId: 'account-1:campaign-1',
              campaignId: 'campaign-1',
              campaignName: 'Launch campaign',
            },
          ],
        },
      ],
      audience: [
        {
          selectionId: 'audience-1',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-03T10:00:00.000Z',
          metadata: null,
        },
      ],
      selectedAudience: [
        {
          selectionId: 'audience-1',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-03T10:00:00.000Z',
          metadata: null,
        },
      ],
      payments: [],
    },
  };
}

function buildPaymentsResponse(): PaymentsReportResponse {
  return {
    startDate: '2026-04-01',
    endDate: '2026-04-03',
    currency: 'EUR',
    summary: {
      grossReceived: 425,
      refunds: 25,
      netReceived: 400,
      paymentCount: 8,
      uniquePayerCount: 4, unidentifiedPaymentCount: 0,
      refundCount: 1,
    },
    points: [
      { date: '2026-04-01', grossReceived: 100, refunds: 0, netReceived: 100, paymentCount: 2, uniquePayerCount: 2, unidentifiedPaymentCount: 0, refundCount: 0 },
      { date: '2026-04-02', grossReceived: 200, refunds: 25, netReceived: 175, paymentCount: 3, uniquePayerCount: 2, unidentifiedPaymentCount: 0, refundCount: 1 },
      { date: '2026-04-03', grossReceived: 125, refunds: 0, netReceived: 125, paymentCount: 3, uniquePayerCount: 2, unidentifiedPaymentCount: 0, refundCount: 0 },
    ],
    providerBreakdown: [],
    sourceBreakdown: [],
    insights: [],
    comparison: null,
  };
}

function buildPreviousSignalsResponse(): AudienceGrowthVsSpendResponse {
  return {
    ...buildSignalsResponse(),
    dateFrom: '2026-03-29',
    dateTo: '2026-03-31',
    series: [
      {
        key: 'spend_total',
        label: 'Ad spend',
        type: 'spend',
        data: [
          { date: '2026-03-29', value: 80 },
          { date: '2026-03-30', value: 0 },
          { date: '2026-03-31', value: 40 },
        ],
      },
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        data: [
          { date: '2026-03-29', value: 6, newAudience: 6, audienceLoss: 1, audienceGrowth: 5, audienceSize: 105 },
          { date: '2026-03-30', value: 4, newAudience: 4, audienceLoss: 0, audienceGrowth: 4, audienceSize: 109 },
          { date: '2026-03-31', value: 0, newAudience: 0, audienceLoss: 1, audienceGrowth: -1, audienceSize: 108 },
        ],
      },
    ],
  };
}

function buildPreviousPaymentsResponse(): PaymentsReportResponse {
  return {
    ...buildPaymentsResponse(),
    startDate: '2026-03-29',
    endDate: '2026-03-31',
    summary: {
      grossReceived: 200,
      refunds: 0,
      netReceived: 200,
      paymentCount: 4,
      uniquePayerCount: 2, unidentifiedPaymentCount: 0,
      refundCount: 0,
    },
    points: [
      { date: '2026-03-29', grossReceived: 80, refunds: 0, netReceived: 80, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
      { date: '2026-03-30', grossReceived: 60, refunds: 0, netReceived: 60, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
      { date: '2026-03-31', grossReceived: 60, refunds: 0, netReceived: 60, paymentCount: 2, uniquePayerCount: 2, unidentifiedPaymentCount: 0, refundCount: 0 },
    ],
  };
}

function renderFunnelImpactHook({
  endDate = '2026-04-03',
  enabled = true,
  filters = buildFilters(),
  includeComparison = false,
  includeTrendWindow = false,
  token = 'token-1',
  workspaceId = 'workspace-1',
}: {
  endDate?: string;
  enabled?: boolean;
  filters?: FunnelImpactFilters;
  includeComparison?: boolean;
  includeTrendWindow?: boolean;
  token?: string | null;
  workspaceId?: string | null;
} = {}) {
  return renderHook(
    (props: { enabled: boolean; endDate: string; filters: FunnelImpactFilters; includeComparison: boolean; includeTrendWindow: boolean; token: string | null; workspaceId: string | null }) => useFunnelImpactData({
      endDate: props.endDate,
      enabled: props.enabled,
      fallbackCurrency: 'USD',
      filters: props.filters,
      includeComparison: props.includeComparison,
      includeTrendWindow: props.includeTrendWindow,
      startDate: '2026-04-01',
      token: props.token,
      workspaceId: props.workspaceId,
    }),
    { initialProps: { enabled, endDate, filters, includeComparison, includeTrendWindow, token, workspaceId } },
  );
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });

  return { promise, reject, resolve };
}

describe('useFunnelImpactData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getAudienceGrowthVsSpend.mockResolvedValue(buildSignalsResponse());
    adPulseApiMock.getPaymentsReport.mockResolvedValue(buildPaymentsResponse());
  });

  it('requests signal and payment layers with the selected filters and builds business impact totals', async () => {
    const filters = buildFilters();
    const { result } = renderFunnelImpactHook({ filters });

    await waitFor(() => expect(result.current.response).not.toBeNull());

    expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledWith('token-1', {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      spendProviders: ['google_ads'],
      adAccountIds: ['account-1'],
      campaignIds: ['account-1:campaign-1'],
      audienceProviders: ['instagram'],
      audienceSourceIds: ['audience-1'],
      paymentProviders: ['stripe'],
      audienceMetric: 'growth',
      audienceScopeMode: 'custom',
      groupBy: 'day',
      aggregateSpend: true,
      aggregateAudience: false,
    }, 'workspace-1', expect.any(AbortSignal));
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-01',
      endDate: '2026-04-03',
      paymentProviders: ['stripe'],
    }, 'workspace-1', expect.any(AbortSignal));
    expect(result.current.loading).toBe(false);
    expect(result.current.errorMessages).toEqual([]);
    expect(result.current.response?.totals).toEqual(expect.objectContaining({
      spend: 150,
      newAudience: 15,
      audienceLoss: 3,
      netAudienceChange: 12,
      paymentsCount: 8,
      uniquePayers: 4,
      grossRevenue: 425,
      refunds: 25,
      netRevenue: 400,
      // Every side has its own filter here, so the ratios would mix populations.
      cashToSpend: null,
      costPerAudienceMember: null,
      costPerPayer: null,
    }));
  });

  it('clears stale funnel impact data while changed filters are loading', async () => {
    const { result, rerender } = renderFunnelImpactHook();

    await waitFor(() => expect(result.current.response).not.toBeNull());

    const signalsRequest = createDeferred<AudienceGrowthVsSpendResponse>();
    const paymentsRequest = createDeferred<PaymentsReportResponse>();
    adPulseApiMock.getAudienceGrowthVsSpend.mockReturnValueOnce(signalsRequest.promise);
    adPulseApiMock.getPaymentsReport.mockReturnValueOnce(paymentsRequest.promise);

    rerender({
      enabled: true,
      endDate: '2026-04-03',
      filters: buildFilters({ audienceProviders: ['facebook_page'], audienceSourceIds: ['unused-page'] }),
      includeComparison: false,
      includeTrendWindow: false,
      token: 'token-1',
      workspaceId: 'workspace-1',
    });

    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.response).toBeNull();
    expect(result.current.signalsResponse).toBeNull();
    expect(result.current.comparisonSignalsResponse).toBeNull();
    expect(result.current.paymentsResponse).toBeNull();

    await act(async () => {
      signalsRequest.resolve(buildSignalsResponse());
      paymentsRequest.resolve(buildPaymentsResponse());
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.response).not.toBeNull();
  });

  it('builds a previous-plus-current trend window without enabling comparison totals', async () => {
    adPulseApiMock.getAudienceGrowthVsSpend
      .mockResolvedValueOnce(buildSignalsResponse())
      .mockResolvedValueOnce(buildPreviousSignalsResponse());
    adPulseApiMock.getPaymentsReport
      .mockResolvedValueOnce(buildPaymentsResponse())
      .mockResolvedValueOnce(buildPreviousPaymentsResponse());

    const { result } = renderFunnelImpactHook({ includeTrendWindow: true });

    await waitFor(() => expect(result.current.response?.trendDaily).toHaveLength(6));

    expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenNthCalledWith(2, 'token-1', expect.objectContaining({
      dateFrom: '2026-03-29',
      dateTo: '2026-03-31',
    }), 'workspace-1', expect.any(AbortSignal));
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenNthCalledWith(2, 'token-1', expect.objectContaining({
      startDate: '2026-03-29',
      endDate: '2026-03-31',
    }), 'workspace-1', expect.any(AbortSignal));
    expect(result.current.response?.comparison).toBeUndefined();
    expect(result.current.response?.totals).toEqual(expect.objectContaining({
      spend: 150,
      netRevenue: 400,
    }));
    expect(result.current.response?.trendDaily?.map((row) => row.date)).toEqual([
      '2026-03-29',
      '2026-03-30',
      '2026-03-31',
      '2026-04-01',
      '2026-04-02',
      '2026-04-03',
    ]);
    expect(result.current.response?.trendDaily?.map((row) => row.spend)).toEqual([80, 0, 40, 100, 0, 50]);
  });

  it('keeps current funnel impact data when previous trend window requests fail', async () => {
    const signalsError = new Error('Previous signals unavailable');
    const paymentsError = new Error('Previous payments unavailable');
    adPulseApiMock.getAudienceGrowthVsSpend
      .mockResolvedValueOnce(buildSignalsResponse())
      .mockRejectedValueOnce(signalsError);
    adPulseApiMock.getPaymentsReport
      .mockResolvedValueOnce(buildPaymentsResponse())
      .mockRejectedValueOnce(paymentsError);

    const { result } = renderFunnelImpactHook({ includeTrendWindow: true });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.response?.totals).toEqual(expect.objectContaining({
      spend: 150,
      netRevenue: 400,
    }));
    expect(result.current.response?.trendDaily).toBeUndefined();
    expect(result.current.errorMessages).toEqual([]);
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(signalsError, expect.objectContaining({
      area: 'funnel_impact_trend_signals',
      startDate: '2026-03-29',
      endDate: '2026-03-31',
    }));
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(paymentsError, expect.objectContaining({
      area: 'funnel_impact_trend_payments',
      startDate: '2026-03-29',
      endDate: '2026-03-31',
    }));
  });

  it('does not build a partial trend window when one previous trend layer fails', async () => {
    const paymentsError = new Error('Previous payments unavailable');
    adPulseApiMock.getAudienceGrowthVsSpend
      .mockResolvedValueOnce(buildSignalsResponse())
      .mockResolvedValueOnce(buildPreviousSignalsResponse());
    adPulseApiMock.getPaymentsReport
      .mockResolvedValueOnce(buildPaymentsResponse())
      .mockRejectedValueOnce(paymentsError);

    const { result } = renderFunnelImpactHook({ includeTrendWindow: true });

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.response?.totals).toEqual(expect.objectContaining({
      spend: 150,
      netRevenue: 400,
    }));
    expect(result.current.response?.trendDaily).toBeUndefined();
    expect(result.current.errorMessages).toEqual([]);
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(paymentsError, expect.objectContaining({
      area: 'funnel_impact_trend_payments',
      startDate: '2026-03-29',
      endDate: '2026-03-31',
    }));
  });

  it('reuses loaded funnel data across inactive tab switches when request inputs are unchanged', async () => {
    adPulseApiMock.getAudienceGrowthVsSpend
      .mockResolvedValueOnce(buildSignalsResponse())
      .mockResolvedValueOnce(buildPreviousSignalsResponse());
    adPulseApiMock.getPaymentsReport
      .mockResolvedValueOnce(buildPaymentsResponse())
      .mockResolvedValueOnce(buildPreviousPaymentsResponse());

    const { result, rerender } = renderFunnelImpactHook({ includeComparison: true, includeTrendWindow: true });

    await waitFor(() => expect(result.current.response?.trendDaily).toHaveLength(6));

    adPulseApiMock.getAudienceGrowthVsSpend.mockClear();
    adPulseApiMock.getPaymentsReport.mockClear();
    rerender({ enabled: false, endDate: '2026-04-03', filters: buildFilters(), includeComparison: true, includeTrendWindow: true, token: 'token-1', workspaceId: 'workspace-1' });

    expect(result.current.response?.daily.map((row) => row.date)).toEqual(['2026-04-01', '2026-04-02', '2026-04-03']);

    rerender({ enabled: true, endDate: '2026-04-03', filters: buildFilters(), includeComparison: true, includeTrendWindow: false, token: 'token-1', workspaceId: 'workspace-1' });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(adPulseApiMock.getAudienceGrowthVsSpend).not.toHaveBeenCalled();
    expect(adPulseApiMock.getPaymentsReport).not.toHaveBeenCalled();
    expect(result.current.response?.daily.map((row) => row.newAudience)).toEqual([10, 0, 5]);
  });

  it('keeps loaded current data while adding a slower trend window', async () => {
    const { result, rerender } = renderFunnelImpactHook();

    await waitFor(() => expect(result.current.response?.totals.netRevenue).toBe(400));

    const currentSignalsRequest = createDeferred<AudienceGrowthVsSpendResponse>();
    const currentPaymentsRequest = createDeferred<PaymentsReportResponse>();
    const trendSignalsRequest = createDeferred<AudienceGrowthVsSpendResponse>();
    const trendPaymentsRequest = createDeferred<PaymentsReportResponse>();
    adPulseApiMock.getAudienceGrowthVsSpend
      .mockReturnValueOnce(currentSignalsRequest.promise)
      .mockReturnValueOnce(trendSignalsRequest.promise);
    adPulseApiMock.getPaymentsReport
      .mockReturnValueOnce(currentPaymentsRequest.promise)
      .mockReturnValueOnce(trendPaymentsRequest.promise);

    rerender({ enabled: true, endDate: '2026-04-03', filters: buildFilters(), includeComparison: false, includeTrendWindow: true, token: 'token-1', workspaceId: 'workspace-1' });

    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.paymentsResponse?.summary?.netReceived).toBe(400);

    await act(async () => {
      currentSignalsRequest.resolve(buildSignalsResponse());
    });

    await waitFor(() => expect(result.current.response?.totals.spend).toBe(150));
    expect(result.current.paymentsResponse?.summary?.netReceived).toBe(400);
    expect(result.current.response?.totals.netRevenue).toBe(400);

    await act(async () => {
      currentPaymentsRequest.resolve(buildPaymentsResponse());
      trendSignalsRequest.resolve(buildPreviousSignalsResponse());
      trendPaymentsRequest.resolve(buildPreviousPaymentsResponse());
    });

    await waitFor(() => expect(result.current.response?.trendDaily).toHaveLength(6));
  });

  it('builds comparison totals from the previous period when comparison is enabled', async () => {
    adPulseApiMock.getAudienceGrowthVsSpend
      .mockResolvedValueOnce(buildSignalsResponse())
      .mockResolvedValueOnce(buildPreviousSignalsResponse());
    adPulseApiMock.getPaymentsReport
      .mockResolvedValueOnce(buildPaymentsResponse())
      .mockResolvedValueOnce(buildPreviousPaymentsResponse());

    const { result } = renderFunnelImpactHook({ includeComparison: true });

    await waitFor(() => expect(result.current.response?.comparison).not.toBeUndefined());

    expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenNthCalledWith(2, 'token-1', expect.objectContaining({
      dateFrom: '2026-03-29',
      dateTo: '2026-03-31',
    }), 'workspace-1', expect.any(AbortSignal));
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenNthCalledWith(2, 'token-1', expect.objectContaining({
      startDate: '2026-03-29',
      endDate: '2026-03-31',
    }), 'workspace-1', expect.any(AbortSignal));
    expect(result.current.response?.comparison?.totals).toEqual(expect.objectContaining({
      spend: 120,
      newAudience: 10,
      audienceLoss: 2,
      netAudienceChange: 8,
      netRevenue: 200,
      paymentsCount: 4,
      uniquePayers: 2,
      costPerAudienceMember: null,
      costPerPayer: null,
    }));
    expect(result.current.comparisonSignalsResponse?.dateFrom).toBe('2026-03-29');
  });

  it('publishes current funnel data before slower comparison requests finish', async () => {
    const currentSignalsRequest = createDeferred<AudienceGrowthVsSpendResponse>();
    const currentPaymentsRequest = createDeferred<PaymentsReportResponse>();
    const comparisonSignalsRequest = createDeferred<AudienceGrowthVsSpendResponse>();
    const comparisonPaymentsRequest = createDeferred<PaymentsReportResponse>();
    adPulseApiMock.getAudienceGrowthVsSpend
      .mockReturnValueOnce(currentSignalsRequest.promise)
      .mockReturnValueOnce(comparisonSignalsRequest.promise);
    adPulseApiMock.getPaymentsReport
      .mockReturnValueOnce(currentPaymentsRequest.promise)
      .mockReturnValueOnce(comparisonPaymentsRequest.promise);

    const { result } = renderFunnelImpactHook({ includeComparison: true });

    await act(async () => {
      currentSignalsRequest.resolve(buildSignalsResponse());
      currentPaymentsRequest.resolve(buildPaymentsResponse());
    });

    await waitFor(() => expect(result.current.response?.totals.newAudience).toBe(15));
    expect(result.current.loading).toBe(true);
    expect(result.current.response?.comparison).toBeUndefined();
    expect(result.current.comparisonSignalsResponse).toBeNull();

    await act(async () => {
      comparisonSignalsRequest.resolve(buildPreviousSignalsResponse());
      comparisonPaymentsRequest.resolve(buildPreviousPaymentsResponse());
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.response?.comparison?.totals.netRevenue).toBe(200);
    expect(result.current.comparisonSignalsResponse?.dateFrom).toBe('2026-03-29');
  });

  it('publishes signal-backed business impact data before slower payments finish', async () => {
    const currentSignalsRequest = createDeferred<AudienceGrowthVsSpendResponse>();
    const currentPaymentsRequest = createDeferred<PaymentsReportResponse>();
    adPulseApiMock.getAudienceGrowthVsSpend.mockReturnValueOnce(currentSignalsRequest.promise);
    adPulseApiMock.getPaymentsReport.mockReturnValueOnce(currentPaymentsRequest.promise);

    const { result } = renderFunnelImpactHook();

    await act(async () => {
      currentSignalsRequest.resolve(buildSignalsResponse());
    });

    await waitFor(() => expect(result.current.response?.totals.spend).toBe(150));
    expect(result.current.loading).toBe(true);
    expect(result.current.signalsResponse).not.toBeNull();
    expect(result.current.paymentsResponse).toBeNull();
    expect(result.current.response?.totals).toEqual(expect.objectContaining({
      newAudience: 15,
      netAudienceChange: 12,
      netRevenue: 0,
      paymentsCount: 0,
    }));
  });

  it('keeps the available signal layer when payments fail and reports the payment error', async () => {
    adPulseApiMock.getPaymentsReport.mockRejectedValueOnce(new Error('Payments API unavailable'));
    const { result } = renderFunnelImpactHook();

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.signalsResponse).not.toBeNull();
    expect(result.current.paymentsResponse).toBeNull();
    expect(result.current.signalsError).toBeNull();
    expect(result.current.paymentsError).toBe('Payments API unavailable');
    expect(result.current.errorMessages).toEqual(['Payments API unavailable']);
    expect(result.current.response?.totals).toEqual(expect.objectContaining({
      spend: 150,
      newAudience: 15,
      netRevenue: 0,
      paymentsCount: 0,
      cashToSpend: null,
    }));
    expect(result.current.response?.dataQuality.notes).toContain('Payment data is unavailable for this period.');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({
      area: 'funnel_impact_payments',
      startDate: '2026-04-01',
      endDate: '2026-04-03',
    }));
  });

  it('does not request data and clears stale state when the date range becomes invalid', async () => {
    const { result, rerender } = renderFunnelImpactHook();
    await waitFor(() => expect(result.current.response).not.toBeNull());

    adPulseApiMock.getAudienceGrowthVsSpend.mockClear();
    adPulseApiMock.getPaymentsReport.mockClear();
    rerender({ enabled: true, endDate: '2026-03-31', filters: buildFilters(), includeComparison: false, includeTrendWindow: false, token: 'token-1', workspaceId: 'workspace-1' });

    await waitFor(() => expect(result.current.response).toBeNull());

    expect(adPulseApiMock.getAudienceGrowthVsSpend).not.toHaveBeenCalled();
    expect(adPulseApiMock.getPaymentsReport).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(result.current.errorMessages).toEqual([]);
    expect(result.current.signalsError).toBeNull();
    expect(result.current.paymentsError).toBeNull();
    expect(result.current.signalsResponse).toBeNull();
    expect(result.current.comparisonSignalsResponse).toBeNull();
    expect(result.current.paymentsResponse).toBeNull();
  });
});
