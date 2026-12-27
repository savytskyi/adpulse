import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReportBreakdown } from './useReportBreakdown';

const { apiMocks, telemetryMocks } = vi.hoisted(() => ({
  apiMocks: {
    getReportBreakdown: vi.fn(),
  },
  telemetryMocks: {
    captureFrontendException: vi.fn(),
  },
}));

vi.mock('../lib/api', () => ({
  adPulseApi: apiMocks,
}));

vi.mock('../lib/telemetry', () => telemetryMocks);

function BreakdownProbe(props: Parameters<typeof useReportBreakdown>[0]) {
  const { breakdownError, breakdownLoading, breakdownResponse } = useReportBreakdown(props);

  return (
    <div>
      <div data-testid="loading">{breakdownLoading ? 'loading' : 'idle'}</div>
      <div data-testid="error">{breakdownError ?? 'none'}</div>
      <div data-testid="rows">{breakdownResponse?.rows.length ?? 0}</div>
    </div>
  );
}

const baseProps = {
  campaignId: 'campaign-1',
  enabled: true,
  entityLevel: 'adset' as const,
  endDate: '2026-04-12',
  selectedAccount: 'google:account-1',
  selectedPlatform: 'all',
  selectedStatus: 'paused' as const,
  attributionModel: 'last_click' as const,
  startDate: '2026-04-10',
  token: 'token-1',
  workspaceId: 'workspace-1',
};

describe('useReportBreakdown', () => {
  beforeEach(() => {
    apiMocks.getReportBreakdown.mockReset();
    telemetryMocks.captureFrontendException.mockReset();
  });

  it('loads breakdown data when the focus is enabled and valid', async () => {
    apiMocks.getReportBreakdown.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      rows: [
        {
          accountId: 'account-1',
          accountName: 'Main account',
          campaignId: 'campaign-1',
          campaignName: 'Brand Search',
          clicks: 10,
          conversions: 2,
          cpa: 20,
          cpc: 4,
          cpm: 12,
          ctr: 0.2,
          entityId: 'adset-1',
          entityLabel: 'ad set',
          entityLevel: 'adset',
          entityName: 'US exact',
          impressions: 100,
          platform: 'google',
          revenue: 150,
          roas: 3.5,
          spend: 40,
          status: 'enabled',
        },
      ],
    });

    render(<BreakdownProbe {...baseProps} />);

    await waitFor(() => expect(screen.getByTestId('rows')).toHaveTextContent('1'));

    expect(apiMocks.getReportBreakdown).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      platform: 'google',
      accountId: 'account-1',
      status: 'paused',
      campaignId: 'campaign-1',
      entityLevel: 'adset',
    }, 'workspace-1', expect.any(AbortSignal));
    expect(screen.getByTestId('loading')).toHaveTextContent('idle');
    expect(screen.getByTestId('error')).toHaveTextContent('none');
  });

  it('clears breakdown state without fetching when the focus is disabled', async () => {
    apiMocks.getReportBreakdown.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      rows: [],
    });

    const { rerender } = render(<BreakdownProbe {...baseProps} />);

    await waitFor(() => expect(apiMocks.getReportBreakdown).toHaveBeenCalledTimes(1));

    rerender(<BreakdownProbe {...baseProps} enabled={false} />);

    expect(screen.getByTestId('loading')).toHaveTextContent('idle');
    expect(screen.getByTestId('error')).toHaveTextContent('none');
    expect(screen.getByTestId('rows')).toHaveTextContent('0');
    expect(apiMocks.getReportBreakdown).toHaveBeenCalledTimes(1);
  });

  it('surfaces breakdown errors and reports them to telemetry', async () => {
    const error = new Error('Breakdown unavailable');
    apiMocks.getReportBreakdown.mockRejectedValue(error);

    render(<BreakdownProbe {...baseProps} />);

    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Breakdown unavailable'));

    expect(telemetryMocks.captureFrontendException).toHaveBeenCalledWith(error, {
      area: 'report_breakdown',
      filters: {
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        platform: 'google',
        accountId: 'account-1',
        status: 'paused',
        campaignId: 'campaign-1',
        entityLevel: 'adset',
      },
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      workspaceId: 'workspace-1',
    });
    expect(screen.getByTestId('loading')).toHaveTextContent('idle');
    expect(screen.getByTestId('rows')).toHaveTextContent('0');
  });
});
