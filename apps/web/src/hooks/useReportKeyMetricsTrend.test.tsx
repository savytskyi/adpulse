import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReportKeyMetricsTrend } from './useReportKeyMetricsTrend';
import type { CoreFunnelDashboardResponse, ReportTrendResponse } from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getCoreFunnelDashboard: vi.fn(),
    getReportTrend: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
}));

function buildTrendResponse(): ReportTrendResponse {
  return {
    startDate: '2026-04-16',
    endDate: '2026-05-15',
    currency: 'EUR',
    points: [],
    comparison: null,
  };
}

function buildCoreFunnelResponse(): CoreFunnelDashboardResponse {
  return {
    currency: 'EUR',
    dateRange: { start: '2026-04-16', end: '2026-05-15' },
    comparisonRange: { start: '2026-03-17', end: '2026-04-15' },
    stages: [],
    comparisonTimeseries: [],
    timeseries: [],
    flowLinks: [],
    ratios: {},
    insights: [],
  };
}

describe('useReportKeyMetricsTrend', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getReportTrend.mockResolvedValue(buildTrendResponse());
    adPulseApiMock.getCoreFunnelDashboard.mockResolvedValue(buildCoreFunnelResponse());
  });

  it('scopes the separate core funnel trend request to selected report filters', async () => {
    renderHook(() => useReportKeyMetricsTrend({
      comparisonMode: 'previousPeriod',
      coreFunnelFilters: {
        accountIds: ['act_1', 'act_2'],
        audienceProviders: ['instagram'],
        audienceSourceIds: ['ig-1'],
        paymentProviders: ['stripe'],
        platforms: ['meta'],
      },
      enabled: true,
      requestOptions: {
        startDate: '2026-04-16',
        endDate: '2026-05-15',
        accountIds: ['act_1', 'act_2'],
        platforms: ['meta'],
      },
      token: 'token-1',
      trendWindow: {
        startDate: '2026-04-16',
        endDate: '2026-05-15',
        includeComparison: false,
        mode: 'lastMonth',
      },
      workspaceId: 'workspace-1',
    }));

    await waitFor(() => expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalled());

    expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-16',
      endDate: '2026-05-15',
      groupBy: 'day',
      comparisonMode: 'previousPeriod',
      platforms: ['meta'],
      accountIds: ['act_1', 'act_2'],
      audienceProviders: ['instagram'],
      audienceSourceIds: ['ig-1'],
      paymentProviders: ['stripe'],
    }, 'workspace-1', expect.any(AbortSignal));
  });
});
